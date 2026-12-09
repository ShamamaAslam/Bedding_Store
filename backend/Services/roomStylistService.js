const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { getGeminiClient, getGroqClient, GEMINI_MODELS_BY_PRIORITY } = require('./aiService');

const GROQ_VISION_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct'
];

const ROOM_INPUTS_DIR = path.join(__dirname, '..', 'uploads', 'room-inputs');

const ensureRoomInputsDir = () => {
  if (!fs.existsSync(ROOM_INPUTS_DIR)) {
    fs.mkdirSync(ROOM_INPUTS_DIR, { recursive: true });
  }
};

const cleanupOldRoomInputs = () => {
  try {
    ensureRoomInputsDir();
    const now = Date.now();
    const maxAgeMs = 60 * 60 * 1000;
    for (const file of fs.readdirSync(ROOM_INPUTS_DIR)) {
      const fullPath = path.join(ROOM_INPUTS_DIR, file);
      const stat = fs.statSync(fullPath);
      if (now - stat.mtimeMs > maxAgeMs) {
        fs.unlinkSync(fullPath);
      }
    }
  } catch {
    // Non-critical cleanup
  }
};

const buildCatalogContext = (products = []) =>
  products.slice(0, 60).map((p) => ({
    id: String(p._id),
    name: p.name,
    category: p.category?.name || 'Bedding',
    price: p.discountPrice || p.price,
    fabric: p.fabricType || 'Cotton',
    colors: Array.isArray(p.colors) && p.colors.length > 0 ? p.colors : (p.shadeCategories || []),
    shades: p.shadeCategories || []
  }));

const buildStylistPrompt = ({ catalog, roomType, stylePreference, notes }) => `You are an expert interior textile stylist for Wajahat Fabrics (WF Bedding Store).
Analyze the user's uploaded room/house photograph carefully and recommend 3 to 5 REAL products strictly from our store catalog below that will elevate the room's look.

User preferences:
- Room type hint: ${roomType || 'Auto-detect from photo'}
- Style preference: ${stylePreference || 'Elevated Cozy Luxury'}
- Extra notes: ${notes || 'None'}

STORE CATALOG (ONLY choose product IDs from this exact JSON list):
${JSON.stringify(catalog)}

Return ONLY valid JSON (no markdown fences, no commentary) matching this exact schema:
{
  "roomAnalysis": {
    "detectedRoomType": "e.g., Master Bedroom / Living Room / Guest Bedroom",
    "currentPalette": "describe wall, floor, and furniture colors seen in the photo",
    "lighting": "describe natural/artificial lighting in the photo",
    "designOpportunity": "1-2 sentences on what textiles/colors will elevate this exact space",
    "summary": "2-3 warm, specific sentences addressing the user about their room photo"
  },
  "recommendedProducts": [
    {
      "productId": "exact id string from STORE CATALOG",
      "reason": "specific explanation of why this item matches the room's walls/furniture/lighting",
      "placementTip": "where and how to style it in this room"
    }
  ],
  "demoImagePrompt": "Detailed photorealistic interior photography prompt recreating this exact room layout, wall color, window position, lighting, and furniture from the photo, now styled with the recommended products (describe the exact colors, fabric textures, bedding, curtains, cushions, or throws in place). Keep it under 450 characters, no text or watermarks."
}`;

const extractJsonObject = (rawText = '') => {
  const cleaned = String(rawText || '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI response did not contain valid JSON.');
  return JSON.parse(match[0]);
};

const analyzeWithGroqVision = async ({ base64Image, mimeType, prompt }) => {
  const groq = getGroqClient();
  if (!groq) throw new Error('GROQ_API_KEY not configured.');

  const dataUrl = `data:${mimeType};base64,${base64Image}`;
  let lastError = null;

  for (const model of GROQ_VISION_MODELS) {
    try {
      const response = await groq.chat.completions.create({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ],
        max_tokens: 1400,
        temperature: 0.4
      });
      const text = response.choices[0]?.message?.content;
      return extractJsonObject(text);
    } catch (err) {
      console.warn(`Room Stylist Groq vision (${model}) failed:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error('Groq vision failed.');
};

const analyzeWithGeminiVision = async ({ base64Image, mimeType, prompt }) => {
  const genAI = getGeminiClient();
  if (!genAI) throw new Error('GEMINI_API_KEY not configured.');

  let lastError = null;
  for (const modelName of GEMINI_MODELS_BY_PRIORITY) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent([
        { text: prompt },
        { inlineData: { mimeType, data: base64Image } }
      ]);
      const text = result.response.text();
      return extractJsonObject(text);
    } catch (err) {
      console.warn(`Room Stylist Gemini vision (${modelName}) failed:`, err.message);
      lastError = err;
    }
  }

  throw lastError || new Error('Gemini vision failed.');
};

const buildHeuristicRecommendations = ({ products, roomType = '', stylePreference = '' }) => {
  const room = roomType.toLowerCase();
  const preferredCategories = room.includes('living') || room.includes('lounge')
    ? ['curtains', 'sofa covers', 'pillows & cushions', 'sofa throw', 'blankets & quilts']
    : ['bedsheets', 'comforters', 'curtains', 'pillows & cushions', 'bedspread', 'blankets & quilts'];

  const ranked = [...products].sort((a, b) => {
    const aCat = (a.category?.name || '').toLowerCase();
    const bCat = (b.category?.name || '').toLowerCase();
    const aIdx = preferredCategories.findIndex((c) => aCat.includes(c) || c.includes(aCat));
    const bIdx = preferredCategories.findIndex((c) => bCat.includes(c) || c.includes(bCat));
    const aScore = (aIdx === -1 ? 20 : aIdx) - ((a.purchases || 0) * 0.01);
    const bScore = (bIdx === -1 ? 20 : bIdx) - ((b.purchases || 0) * 0.01);
    return aScore - bScore;
  });

  const picked = [];
  const seenCats = new Set();
  for (const prod of ranked) {
    const cat = prod.category?.name || 'Other';
    if (!seenCats.has(cat) || picked.length < 4) {
      seenCats.add(cat);
      picked.push({
        productId: String(prod._id),
        reason: `Curated ${cat.toLowerCase()} piece in ${prod.fabricType || 'premium fabric'} that elevates your ${roomType || 'room'} with a ${stylePreference || 'refined'} look.`,
        placementTip: `Pair this ${prod.name} with contrasting neutral textures for balanced depth.`
      });
    }
    if (picked.length >= 4) break;
  }

  const productNames = picked
    .map((item) => products.find((p) => String(p._id) === item.productId)?.name)
    .filter(Boolean)
    .join(', ');

  return {
    roomAnalysis: {
      detectedRoomType: roomType || 'Bedroom / Living Space',
      currentPalette: 'Balanced interior tones',
      lighting: 'Ambient indoor lighting',
      designOpportunity: 'Layering coordinated curtains, plush cushions, and crisp bedding transforms the room immediately.',
      summary: `We selected ${picked.length} coordinating pieces from Wajahat Fabrics to bring a cohesive, boutique finish to your space.`
    },
    recommendedProducts: picked,
    demoImagePrompt: `Photorealistic interior photo of a ${roomType || 'modern luxury bedroom'}, ${stylePreference || 'warm neutral luxury'} style, decorated with ${productNames || 'luxury cotton bedsheets, layered cushions, and flowing curtains'}, soft natural sunlight, architectural digest photography`
  };
};

const fetchImageWithRetry = async (url, retries = 2) => {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 28000,
        headers: { Accept: 'image/*' }
      });

      const contentType = String(response.headers['content-type'] || '');
      if (contentType.startsWith('image/') && response.data?.byteLength > 1000) {
        const base64 = Buffer.from(response.data).toString('base64');
        return `data:${contentType.split(';')[0]};base64,${base64}`;
      }
    } catch (err) {
      const status = err.response?.status;
      if ((status === 429 || status === 503) && attempt < retries) {
        const retryAfter = Number(err.response?.headers?.['retry-after'] || 3);
        await new Promise((r) => setTimeout(r, Math.min(retryAfter, 5) * 1000));
        continue;
      }
      console.warn(`Preview generation attempt ${attempt + 1} failed:`, err.message);
    }
  }
  return null;
};

const generateDemoPreviewImage = async ({ prompt, uploadedBuffer, uploadedMimeType, publicBaseUrl }) => {
  const cleanPrompt = String(prompt || 'Photorealistic luxury bedroom makeover with layered cotton bedding, velvet curtains, and cushions, warm daylight')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 480);

  const seed = Math.floor(Math.random() * 1000000);
  let tempInputFile = null;

  try {
    // 1. If publicly hosted (e.g., Render HTTPS), save temp input & try free Pollinations image-to-image first
    const isPublicHost = publicBaseUrl && /^https:\/\/(?!localhost|127\.0\.0\.1)/i.test(publicBaseUrl);
    if (isPublicHost && uploadedBuffer) {
      cleanupOldRoomInputs();
      ensureRoomInputsDir();
      const ext = uploadedMimeType === 'image/png' ? 'png' : (uploadedMimeType === 'image/webp' ? 'webp' : 'jpg');
      const fileName = `room-${Date.now()}-${Math.round(Math.random() * 1e6)}.${ext}`;
      tempInputFile = path.join(ROOM_INPUTS_DIR, fileName);
      fs.writeFileSync(tempInputFile, uploadedBuffer);

      const publicInputUrl = `${publicBaseUrl}/uploads/room-inputs/${fileName}`;
      const img2ImgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?model=microsoft/mai-image-2.7-flash&width=1024&height=680&seed=${seed}&image=${encodeURIComponent(publicInputUrl)}`;
      const editedDataUrl = await fetchImageWithRetry(img2ImgUrl, 1);
      if (editedDataUrl) {
        return { previewImage: editedDataUrl, previewMode: 'ai-image-to-image' };
      }
    }

    // 2. Free Pollinations text-to-image styled directly from the vision analysis of the user's room + store items
    const txt2ImgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1024&height=680&nologo=true&seed=${seed}`;
    const generatedDataUrl = await fetchImageWithRetry(txt2ImgUrl, 2);
    if (generatedDataUrl) {
      return { previewImage: generatedDataUrl, previewMode: 'ai-room-render' };
    }

    // 3. Fallback URL so browser can still attempt lazy load if server hit timeout
    return {
      previewImage: null,
      fallbackRemoteUrl: txt2ImgUrl,
      previewMode: 'moodboard-fallback'
    };
  } finally {
    if (tempInputFile && fs.existsSync(tempInputFile)) {
      setTimeout(() => {
        try {
          if (fs.existsSync(tempInputFile)) fs.unlinkSync(tempInputFile);
        } catch {
          // ignore cleanup failure
        }
      }, 15000);
    }
  }
};

const analyzeAndStyleRoom = async ({
  imageBuffer,
  mimeType,
  products,
  roomType,
  stylePreference,
  notes,
  publicBaseUrl
}) => {
  const base64Image = imageBuffer.toString('base64');
  const catalog = buildCatalogContext(products);
  const prompt = buildStylistPrompt({ catalog, roomType, stylePreference, notes });

  let aiOutput = null;
  let aiProvider = 'catalog-matcher';

  try {
    aiOutput = await analyzeWithGroqVision({ base64Image, mimeType, prompt });
    aiProvider = 'groq-vision';
  } catch (groqErr) {
    console.warn('Room Stylist Groq vision unavailable, trying Gemini:', groqErr.message);
    try {
      aiOutput = await analyzeWithGeminiVision({ base64Image, mimeType, prompt });
      aiProvider = 'gemini-vision';
    } catch (geminiErr) {
      console.warn('Room Stylist Gemini vision unavailable, using smart catalog matcher:', geminiErr.message);
      aiOutput = buildHeuristicRecommendations({ products, roomType, stylePreference });
    }
  }

  // Strictly validate recommended product IDs against real MongoDB catalog
  const productMap = new Map(products.map((p) => [String(p._id), p]));
  const rawRecs = Array.isArray(aiOutput?.recommendedProducts) ? aiOutput.recommendedProducts : [];

  const validatedRecs = [];
  const usedIds = new Set();

  for (const rec of rawRecs) {
    const pid = String(rec?.productId || '').trim();
    const productDoc = productMap.get(pid);
    if (productDoc && !usedIds.has(pid)) {
      usedIds.add(pid);
      validatedRecs.push({
        product: productDoc,
        reason: String(rec.reason || `Matches your room palette and elevates the ${roomType || 'space'}.`).trim(),
        placementTip: String(rec.placementTip || 'Style as a focal textile layer in your room.').trim()
      });
    }
  }

  // Ensure at least 3 real catalog products if AI picked fewer valid IDs
  if (validatedRecs.length < 3) {
    const fallback = buildHeuristicRecommendations({ products, roomType, stylePreference });
    for (const rec of fallback.recommendedProducts) {
      if (validatedRecs.length >= 4) break;
      const pid = String(rec.productId);
      const productDoc = productMap.get(pid);
      if (productDoc && !usedIds.has(pid)) {
        usedIds.add(pid);
        validatedRecs.push({
          product: productDoc,
          reason: rec.reason,
          placementTip: rec.placementTip
        });
      }
    }
  }

  const productNamesList = validatedRecs.map((r) => r.product.name).join(', ');
  const finalPrompt = aiOutput?.demoImagePrompt
    ? `${aiOutput.demoImagePrompt} Featuring ${productNamesList}.`
    : `Photorealistic interior makeover of this ${roomType || 'room'} styled with ${productNamesList}, cozy luxury home textiles, natural lighting.`;

  const previewResult = await generateDemoPreviewImage({
    prompt: finalPrompt,
    uploadedBuffer: imageBuffer,
    uploadedMimeType: mimeType,
    publicBaseUrl
  });

  return {
    provider: aiProvider,
    roomAnalysis: aiOutput?.roomAnalysis || {
      detectedRoomType: roomType || 'Living / Bedroom Space',
      currentPalette: 'Natural tones',
      lighting: 'Balanced ambient lighting',
      designOpportunity: 'Adding coordinated Wajahat Fabrics textiles will give this room a polished designer finish.',
      summary: 'Here are handpicked pieces from our store tailored to your room photo.'
    },
    recommendations: validatedRecs,
    demoPreview: {
      imageDataUrl: previewResult.previewImage,
      fallbackRemoteUrl: previewResult.fallbackRemoteUrl || null,
      mode: previewResult.previewMode,
      promptUsed: finalPrompt
    }
  };
};

module.exports = { analyzeAndStyleRoom };
