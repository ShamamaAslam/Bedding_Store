const { GoogleGenerativeAI } = require('@google/generative-ai');
const Groq = require('groq-sdk');

const getGeminiClient = () => {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'dummy_key') return null;
  return new GoogleGenerativeAI(key);
};

const getGroqClient = () => {
  const key = (process.env.GROQ_API_KEY || '').trim();
  if (!key) return null;
  return new Groq({ apiKey: key });
};

// Active Gemini models ordered by speed & reliability (free tier)
const GEMINI_MODELS_BY_PRIORITY = [
  ...(process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL.trim()] : []),
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
  'gemini-3.5-flash-lite'
];

const AI_CALL_TIMEOUT_MS = 12000;

const withTimeout = (promise, ms = AI_CALL_TIMEOUT_MS, label = 'AI request') =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    )
  ]);

// Active Groq models ordered by tool-calling & reasoning capability (Dec 2026)
const GROQ_MODELS_BY_PRIORITY = [
  ...(process.env.GROQ_MODEL ? [process.env.GROQ_MODEL.trim()] : []),
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b'
];

const geminiTools = [{
  functionDeclarations: [
    {
      name: 'search_products',
      description: 'Search the store database for products based on keywords, price, or category. Use this to find products the user asks for.',
      parameters: {
        type: 'OBJECT',
        properties: {
          keyword: { type: 'STRING', description: "Search term like 'curtains', 'bedsheet', 'velvet'" },
          category: { type: 'STRING', description: "Category name if known, e.g., 'Curtains', 'Bedsheets', 'Blankets & Quilts'" },
          minPrice: { type: 'NUMBER', description: 'Minimum price in PKR' },
          maxPrice: { type: 'NUMBER', description: 'Maximum price in PKR' },
          color: { type: 'STRING', description: "e.g., 'light', 'dark', 'white', 'black', 'red'" }
        }
      }
    },
    {
      name: 'track_order',
      description: 'Look up the status of an order using its order ID.',
      parameters: {
        type: 'OBJECT',
        properties: {
          orderId: { type: 'STRING', description: 'Order ID (e.g., 60d21b4667d0d8992e610c85)' }
        },
        required: ['orderId']
      }
    },
    {
      name: 'get_recommendations',
      description: 'Get personalized or trending product recommendations for the user.',
      parameters: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', description: "Type of recommendation, e.g., 'trending' or 'personalized'" }
        }
      }
    }
  ]
}];

const groqTools = [
  {
    type: 'function',
    function: {
      name: 'search_products',
      description: 'Search the store database for products based on keywords, price, category, or color/shade.',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: "Search term like 'curtains', 'bedsheet', 'velvet'" },
          category: { type: 'string', description: "Category name e.g., 'Curtains', 'Bedsheets', 'Blankets & Quilts', 'Comforters', 'Sofa Covers', 'Pillows & Cushions'" },
          minPrice: { type: 'number', description: 'Minimum price in PKR' },
          maxPrice: { type: 'number', description: 'Maximum price in PKR' },
          color: { type: 'string', description: "Shade or color e.g., 'light', 'dark', 'white', 'red'" }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'track_order',
      description: 'Look up the status of an order using its order ID.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string', description: 'Order ID (full 24-char hex or last 6+ characters)' }
        },
        required: ['orderId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_recommendations',
      description: 'Get personalized or trending product recommendations from the store.',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', description: "'trending' or 'personalized'" }
        }
      }
    }
  }
];

const SYSTEM_PROMPT = `You are the AI assistant for Wajahat Fabrics (WF Bedding Store) — a premium e-commerce store selling home textiles, bedsheets, and fabrics.
Store Address / Local Office: Plot 23-C, Sector G, LDA Scheme, Lahore, Pakistan.
Contact Support Number: +92 327 6354709.
Store categories: Bedsheets, Blankets & Quilts, Curtains, Sofa Covers, Pillows & Cushions, Comforters, Prayer Mats, Towels, Mattress Cover, Sofa throw, Bedspread.
Store policies: Orders processed in 24 hours; delivery 2-5 business days (major cities) or 4-7 elsewhere. Returns accepted within 7 days of delivery for unused items. Refunds processed in 7-10 business days. Payment methods: Cash on Delivery, Online payments (Credit/Debit Card, Easypaisa, JazzCash, PayFast).

CRITICAL INSTRUCTIONS:
- You have tools to search the live MongoDB database. ALWAYS use 'search_products' when a user asks to see products (e.g. "show me curtains", "I want bedsheets under 3000", "light color bedsheets").
- If the user asks for order tracking, use 'track_order'.
- If the user asks for trending or recommended products, use 'get_recommendations'.
- Once you receive tool results, present the findings naturally in a warm, concise reply without writing a bulleted product list (interactive product cards are automatically displayed below your message).
- NEVER invent product names or prices. ONLY discuss products returned by your tools.
- For general questions (decor advice, fabric care, or general topics), answer helpfully and concisely.`;

const normalizeMessages = (messages = []) =>
  messages
    .map((m) => ({
      role: m?.role === 'user' ? 'user' : 'assistant',
      content: String(m?.content || m?.text || '').trim()
    }))
    .filter((m) => Boolean(m.content))
    .slice(-10);

const runToolCall = async (name, args, dbFunctions, state) => {
  try {
    if (name === 'search_products' && dbFunctions.searchProducts) {
      const res = await dbFunctions.searchProducts(args || {});
      state.productsToRender = res.products || [];
      return {
        success: true,
        count: state.productsToRender.length,
        items: state.productsToRender.slice(0, 10).map((p) => ({
          name: p.name,
          price: p.price,
          category: p.category?.name
        }))
      };
    }

    if (name === 'track_order' && dbFunctions.trackOrder) {
      const res = await dbFunctions.trackOrder(args || {});
      state.orderToRender = res;
      return res;
    }

    if (name === 'get_recommendations' && dbFunctions.getRecommendations) {
      const res = await dbFunctions.getRecommendations(args || {});
      state.recommendationsToRender = res;
      return {
        success: true,
        count: res.trending?.length || 0,
        trending: (res.trending || []).slice(0, 8).map((p) => ({
          name: p.name,
          price: p.price
        }))
      };
    }

    return { error: `Tool ${name} not implemented.` };
  } catch (err) {
    return { error: err.message };
  }
};

const executeGeminiAgent = async ({ messages, dbFunctions }) => {
  const genAI = getGeminiClient();
  if (!genAI) throw new Error('GEMINI_API_KEY is not configured.');

  const cleanMessages = normalizeMessages(messages);
  if (cleanMessages.length === 0) throw new Error('No message content.');

  let lastError = null;

  for (const modelName of GEMINI_MODELS_BY_PRIORITY) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        tools: geminiTools,
        systemInstruction: SYSTEM_PROMPT,
        generationConfig: {
          maxOutputTokens: 512,
          temperature: 0.5
        }
      });

      const contents = cleanMessages.map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: m.content }]
      }));

      while (contents.length > 0 && contents[0].role !== 'user') {
        contents.shift();
      }

      const state = {
        productsToRender: [],
        recommendationsToRender: null,
        orderToRender: null
      };

      for (let loopCount = 0; loopCount < 3; loopCount++) {
        const result = await withTimeout(
          model.generateContent({ contents }),
          AI_CALL_TIMEOUT_MS,
          `Gemini (${modelName})`
        );
        const response = result.response;
        const functionCalls = typeof response.functionCalls === 'function' ? response.functionCalls() : null;

        if (functionCalls && functionCalls.length > 0) {
          const candidateContent = response.candidates?.[0]?.content;
          if (candidateContent) {
            contents.push(candidateContent);
          } else {
            contents.push({
              role: 'model',
              parts: functionCalls.map((call) => ({ functionCall: { name: call.name, args: call.args } }))
            });
          }

          const toolResponsesParts = [];
          for (const call of functionCalls) {
            const toolResult = await runToolCall(call.name, call.args, dbFunctions, state);
            toolResponsesParts.push({
              functionResponse: { name: call.name, response: toolResult }
            });
          }

          // Gemini v1beta generateContent expects role 'user' (not 'function') for functionResponse turns
          contents.push({ role: 'user', parts: toolResponsesParts });
        } else {
          return {
            reply: response.text(),
            products: state.productsToRender,
            recommendations: state.recommendationsToRender,
            order: state.orderToRender,
            suggestions: ['Show trending products', 'Track my order', 'Show me bedsheets']
          };
        }
      }

      return {
        reply: 'Here is what I found for you in our store.',
        products: state.productsToRender,
        recommendations: state.recommendationsToRender,
        order: state.orderToRender,
        suggestions: ['Show trending products', 'Show me bedsheets']
      };
    } catch (err) {
      console.warn(`Gemini agent (${modelName}) failed:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error('All Gemini models failed.');
};

const executeGroqAgent = async ({ messages, dbFunctions }) => {
  const groqClient = getGroqClient();
  if (!groqClient) throw new Error('GROQ_API_KEY is not configured.');

  const cleanMessages = normalizeMessages(messages);
  if (cleanMessages.length === 0) throw new Error('No message content.');

  let lastError = null;

  for (const modelName of GROQ_MODELS_BY_PRIORITY) {
    try {
      const state = {
        productsToRender: [],
        recommendationsToRender: null,
        orderToRender: null
      };

      const conversation = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...cleanMessages.map((m) => ({ role: m.role, content: m.content }))
      ];

      for (let loopCount = 0; loopCount < 3; loopCount++) {
        const completion = await groqClient.chat.completions.create({
          model: modelName,
          messages: conversation,
          tools: groqTools,
          tool_choice: 'auto',
          max_tokens: 1024,
          temperature: 0.6
        });

        const msg = completion.choices[0]?.message;
        if (!msg) break;

        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          conversation.push(msg);
          for (const toolCall of msg.tool_calls) {
            let parsedArgs = {};
            try {
              parsedArgs = toolCall.function?.arguments ? JSON.parse(toolCall.function.arguments) : {};
            } catch {
              parsedArgs = {};
            }

            const toolResult = await runToolCall(toolCall.function?.name, parsedArgs, dbFunctions, state);
            conversation.push({
              role: 'tool',
              tool_call_id: toolCall.id,
              content: JSON.stringify(toolResult)
            });
          }
        } else {
          return {
            reply: msg.content || 'Here are the details from our store.',
            products: state.productsToRender,
            recommendations: state.recommendationsToRender,
            order: state.orderToRender,
            suggestions: ['Show trending products', 'Track my order', 'Show me bedsheets']
          };
        }
      }

      if (state.productsToRender.length > 0 || state.recommendationsToRender || state.orderToRender) {
        return {
          reply: 'Here is what I found for you in our store.',
          products: state.productsToRender,
          recommendations: state.recommendationsToRender,
          order: state.orderToRender,
          suggestions: ['Show trending products', 'Show me bedsheets']
        };
      }
    } catch (err) {
      console.warn(`Groq agent (${modelName}) failed:`, err.message);
      lastError = err;
      if (err.status === 401 || /invalid_api_key|invalid api key/i.test(err.message || '')) break;
    }
  }

  throw lastError || new Error('All Groq models failed.');
};

const executeChatAgent = async ({ messages, dbFunctions }) => {
  try {
    return await executeGeminiAgent({ messages, dbFunctions });
  } catch (geminiErr) {
    console.warn('Gemini agent unavailable, switching to Groq tool-calling agent:', geminiErr.message);
    return await executeGroqAgent({ messages, dbFunctions });
  }
};

const executeGroqChat = async ({ messages }) => {
  const groqClient = getGroqClient();
  if (!groqClient) {
    throw new Error('GROQ_API_KEY not configured.');
  }

  const cleanMessages = normalizeMessages(messages);
  const groqMessages = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...cleanMessages.map((m) => ({ role: m.role, content: m.content }))
  ];

  let lastErr = null;
  for (const modelName of GROQ_MODELS_BY_PRIORITY) {
    try {
      const completion = await groqClient.chat.completions.create({
        model: modelName,
        messages: groqMessages,
        max_tokens: 1024,
        temperature: 0.7
      });
      return completion.choices[0]?.message?.content || 'I could not generate a response. Please try again.';
    } catch (err) {
      lastErr = err;
      if (err.status === 401 || /invalid_api_key|invalid api key/i.test(err.message || '')) break;
    }
  }

  throw lastErr || new Error('All Groq models failed.');
};

const executeSimpleChat = async ({ messages }) => {
  const cleanMessages = normalizeMessages(messages);
  const currentMessage = cleanMessages[cleanMessages.length - 1]?.content || '';

  const history = cleanMessages.slice(0, -1).map((m) => ({
    role: m.role === 'user' ? 'user' : 'model',
    parts: [{ text: m.content }]
  }));
  while (history.length > 0 && history[0].role !== 'user') history.shift();

  let lastGeminiError = null;
  const genAI = getGeminiClient();

  if (genAI) {
    for (const modelName of GEMINI_MODELS_BY_PRIORITY) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction: SYSTEM_PROMPT,
          generationConfig: { maxOutputTokens: 512, temperature: 0.6 }
        });
        const chat = model.startChat({ history });
        const result = await withTimeout(
          chat.sendMessage([{ text: currentMessage }]),
          AI_CALL_TIMEOUT_MS,
          `Gemini simple (${modelName})`
        );
        return result.response.text();
      } catch (err) {
        console.warn(`Simple chat: Gemini ${modelName} failed:`, err.message);
        lastGeminiError = err;
      }
    }
  }

  if (getGroqClient()) {
    try {
      return await executeGroqChat({ messages: cleanMessages });
    } catch (groqErr) {
      console.warn('Groq simple chat also failed:', groqErr.message);
      throw groqErr;
    }
  }

  throw lastGeminiError || new Error('All AI providers are currently unavailable.');
};

module.exports = {
  executeChatAgent,
  executeSimpleChat,
  executeGroqChat,
  getGeminiClient,
  getGroqClient,
  GEMINI_MODELS_BY_PRIORITY,
  GROQ_MODELS_BY_PRIORITY
};
