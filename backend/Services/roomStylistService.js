const { getGeminiClient, GEMINI_MODELS_BY_PRIORITY } = require('./aiService');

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

const buildStylistPrompt = ({ catalog, roomType, stylePreference, notes, maxRecommendations = 4, customInstructions = '' }) => `You are an expert interior textile stylist and spatial vision detector for Wajahat Fabrics (WF Bedding Store).
Analyze the user's uploaded room photograph carefully:
1. Detect the EXACT physical areas visible in the photo (do NOT invent furniture that is not there):
   - Window (if visible): center xPct (0-100), center yPct (0-100), widthPct (8-55), heightPct (12-70), and wall perspective rotateYDeg (-35 to +35; positive if window is on the left wall angled toward center, negative if on the right wall).
   - Bed (if a real bed is visible): center xPct, center yPct, widthPct, scaleY (0.5-1.1), rotateDeg (-20 to +20).
   - Sofa (if a sofa/couch is visible): center xPct, center yPct, widthPct, rotateYDeg (-30 to +30).
   - Floor / empty center area (visible floor/carpet where a rug, prayer mat, floor cushions, or featured bedding preview fits naturally): center xPct, center yPct, widthPct.
2. Recommend ${Math.max(1, Math.min(8, maxRecommendations))} REAL products strictly from our STORE CATALOG below that actually fit the room's walls, carpet, lighting, and detected spaces (for example: if there is a window, include Curtains placed on the window; if there is a bed, include Bedsheets/Comforters/Pillows placed on the bed; if it is an empty room with carpet and a window, include Curtains for the window plus coordinating floor/bedding accents).

User preferences:
- Room type hint: ${roomType || 'Auto-detect from photo'}
- Style preference: ${stylePreference || 'Elevated Cozy Luxury'}
- Extra notes: ${notes || 'None'}
${customInstructions ? `- Store Stylist Guidelines: ${customInstructions}` : ''}

STORE CATALOG (ONLY choose product IDs from this exact JSON list):
${JSON.stringify(catalog)}

Return ONLY valid JSON (no markdown fences, no commentary) matching this exact schema:
{
  "roomAnalysis": {
    "detectedRoomType": "e.g., Empty Bedroom / Master Bedroom / Living Room",
    "currentPalette": "describe exact wall, floor, and furniture colors seen in the photo",
    "lighting": "describe natural/artificial lighting in the photo",
    "designOpportunity": "1-2 sentences on what Wajahat Fabrics textiles will elevate this exact space",
    "summary": "2-3 warm, accurate sentences describing what is actually in the photo and how these store items elevate it",
    "detectedZones": {
      "hasBed": false,
      "hasWindow": true,
      "hasSofa": false,
      "lightingBrightness": 1.0
    }
  },
  "recommendedProducts": [
    {
      "productId": "exact id string from STORE CATALOG",
      "reason": "specific explanation referencing the real walls/window/bed/floor in the photo",
      "placementTip": "where and how to style it in this room",
      "placement": {
        "targetZone": "window | bed | sofa | floor",
        "xPct": 24,
        "yPct": 42,
        "widthPct": 22,
        "scaleY": 1.0,
        "rotateDeg": 0,
        "rotateYDeg": 22,
        "rotateXDeg": 0,
        "opacity": 0.94,
        "blendMode": "normal"
      }
    }
  ]
}`;

const extractJsonObject = (rawText = '') => {
  const cleaned = String(rawText || '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI response did not contain valid JSON.');
  return JSON.parse(match[0]);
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

const defaultPlacementForProduct = (product, index = 0, detectedZones = {}) => {
  const cat = String(product?.category?.name || '').toLowerCase();

  if (cat.includes('curtain')) {
    return {
      targetZone: 'window',
      xPct: 24,
      yPct: 43,
      widthPct: 20,
      scaleY: 1.12,
      rotateDeg: 0,
      rotateYDeg: 18,
      rotateXDeg: 0,
      opacity: 0.94,
      blendMode: 'normal'
    };
  }

  if (cat.includes('pillow') || cat.includes('cushion')) {
    return {
      targetZone: detectedZones.hasBed ? 'bed' : 'floor',
      xPct: 48 + (index % 2) * 8,
      yPct: detectedZones.hasBed ? 48 : 68,
      widthPct: 16,
      scaleY: 0.95,
      rotateDeg: -5,
      rotateYDeg: 0,
      rotateXDeg: 8,
      opacity: 0.96,
      blendMode: 'normal'
    };
  }

  if (cat.includes('prayer') || cat.includes('mat') || cat.includes('rug')) {
    return {
      targetZone: 'floor',
      xPct: 50,
      yPct: 77,
      widthPct: 38,
      scaleY: 0.62,
      rotateDeg: -4,
      rotateYDeg: 0,
      rotateXDeg: 35,
      opacity: 0.92,
      blendMode: 'multiply'
    };
  }

  if (cat.includes('sofa') || cat.includes('throw')) {
    return {
      targetZone: detectedZones.hasSofa ? 'sofa' : 'floor',
      xPct: 56,
      yPct: 68,
      widthPct: 32,
      scaleY: 0.78,
      rotateDeg: 0,
      rotateYDeg: 0,
      rotateXDeg: 18,
      opacity: 0.93,
      blendMode: 'normal'
    };
  }

  // Bedsheets / Comforters / Blankets / Bedspreads
  return {
    targetZone: detectedZones.hasBed ? 'bed' : 'floor',
    xPct: 55,
    yPct: detectedZones.hasBed ? 62 : 70,
    widthPct: detectedZones.hasBed ? 44 : 34,
    scaleY: detectedZones.hasBed ? 0.74 : 0.68,
    rotateDeg: -2,
    rotateYDeg: 0,
    rotateXDeg: detectedZones.hasBed ? 18 : 28,
    opacity: 0.93,
    blendMode: 'normal'
  };
};

const clamp = (num, min, max, fallback) => {
  const n = Number(num);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

const sanitizePlacement = (rawPlacement, product, index, detectedZones) => {
  const defaults = defaultPlacementForProduct(product, index, detectedZones);
  if (!rawPlacement || typeof rawPlacement !== 'object') return defaults;

  const allowedZones = new Set(['window', 'bed', 'sofa', 'floor']);
  const targetZone = allowedZones.has(rawPlacement.targetZone) ? rawPlacement.targetZone : defaults.targetZone;

  return {
    targetZone,
    xPct: clamp(rawPlacement.xPct, 8, 92, defaults.xPct),
    yPct: clamp(rawPlacement.yPct, 12, 88, defaults.yPct),
    widthPct: clamp(rawPlacement.widthPct, 10, 75, defaults.widthPct),
    scaleY: clamp(rawPlacement.scaleY, 0.45, 1.35, defaults.scaleY),
    rotateDeg: clamp(rawPlacement.rotateDeg, -45, 45, defaults.rotateDeg),
    rotateYDeg: clamp(rawPlacement.rotateYDeg, -45, 45, defaults.rotateYDeg),
    rotateXDeg: clamp(rawPlacement.rotateXDeg, -45, 45, defaults.rotateXDeg),
    opacity: clamp(rawPlacement.opacity, 0.4, 1, defaults.opacity),
    blendMode: rawPlacement.blendMode === 'multiply' ? 'multiply' : 'normal'
  };
};

const buildHeuristicRecommendations = ({ products, roomType = '', stylePreference = '' }) => {
  const room = roomType.toLowerCase();
  const preferredCategories = room.includes('living') || room.includes('lounge')
    ? ['curtains', 'sofa covers', 'pillows & cushions', 'sofa throw', 'blankets & quilts']
    : ['curtains', 'bedsheets', 'comforters', 'pillows & cushions', 'bedspread', 'blankets & quilts'];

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
        placementTip: `Position ${prod.name} as a focal textile layer balanced against your room walls and light.`,
        placement: defaultPlacementForProduct(prod, picked.length, { hasBed: false, hasWindow: true })
      });
    }
    if (picked.length >= 4) break;
  }

  return {
    roomAnalysis: {
      detectedRoomType: roomType || 'Room Space',
      currentPalette: 'Balanced neutral tones',
      lighting: 'Ambient indoor lighting',
      designOpportunity: 'Layering coordinated curtains, cushions, and textured bedding transforms your exact room immediately.',
      summary: `We selected ${picked.length} real pieces from Wajahat Fabrics and positioned them onto your uploaded room photo.`,
      detectedZones: { hasBed: false, hasWindow: true, hasSofa: false, lightingBrightness: 1.0 }
    },
    recommendedProducts: picked
  };
};

const analyzeAndStyleRoom = async ({
  imageBuffer,
  mimeType,
  products,
  roomType,
  stylePreference,
  notes,
  maxRecommendations = 4,
  customInstructions = ''
}) => {
  const targetCount = Math.max(1, Math.min(8, Number(maxRecommendations) || 4));
  const base64Image = imageBuffer.toString('base64');
  const catalog = buildCatalogContext(products);
  const prompt = buildStylistPrompt({ catalog, roomType, stylePreference, notes, maxRecommendations: targetCount, customInstructions });

  let aiOutput = null;
  let aiProvider = 'catalog-matcher';

  try {
    aiOutput = await analyzeWithGeminiVision({ base64Image, mimeType, prompt });
    aiProvider = 'gemini-vision';
  } catch (geminiErr) {
    console.warn('Room Stylist Gemini vision unavailable, using smart catalog matcher:', geminiErr.message);
    aiOutput = buildHeuristicRecommendations({ products, roomType, stylePreference });
  }

  const detectedZones = aiOutput?.roomAnalysis?.detectedZones || {};
  const productMap = new Map(products.map((p) => [String(p._id), p]));
  const rawRecs = Array.isArray(aiOutput?.recommendedProducts) ? aiOutput.recommendedProducts : [];

  const validatedRecs = [];
  const usedIds = new Set();

  for (const rec of rawRecs) {
    if (validatedRecs.length >= targetCount) break;
    const pid = String(rec?.productId || '').trim();
    const productDoc = productMap.get(pid);
    if (productDoc && !usedIds.has(pid)) {
      usedIds.add(pid);
      validatedRecs.push({
        product: productDoc,
        reason: String(rec.reason || `Matches your room palette and elevates the ${roomType || 'space'}.`).trim(),
        placementTip: String(rec.placementTip || 'Style as a focal textile layer in your room.').trim(),
        placement: sanitizePlacement(rec.placement, productDoc, validatedRecs.length, detectedZones)
      });
    }
  }

  if (validatedRecs.length < Math.min(3, targetCount)) {
    const fallback = buildHeuristicRecommendations({ products, roomType, stylePreference });
    for (const rec of fallback.recommendedProducts) {
      if (validatedRecs.length >= targetCount) break;
      const pid = String(rec.productId);
      const productDoc = productMap.get(pid);
      if (productDoc && !usedIds.has(pid)) {
        usedIds.add(pid);
        validatedRecs.push({
          product: productDoc,
          reason: rec.reason,
          placementTip: rec.placementTip,
          placement: sanitizePlacement(rec.placement, productDoc, validatedRecs.length, detectedZones)
        });
      }
    }
  }

  return {
    provider: aiProvider,
    roomAnalysis: aiOutput?.roomAnalysis || {
      detectedRoomType: roomType || 'Living / Bedroom Space',
      currentPalette: 'Natural tones',
      lighting: 'Balanced ambient lighting',
      designOpportunity: 'Adding coordinated Wajahat Fabrics textiles will give your exact room a polished designer finish.',
      summary: 'Here are handpicked pieces from our store placed directly onto your room photo.',
      detectedZones
    },
    recommendations: validatedRecs,
    demoPreview: {
      mode: 'exact-room-compositor',
      preservesOriginalRoom: true
    }
  };
};

module.exports = { analyzeAndStyleRoom };
