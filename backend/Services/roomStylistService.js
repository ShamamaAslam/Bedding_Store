const { getGeminiClient, GEMINI_MODELS_BY_PRIORITY } = require('./aiService');

const ROOM_CATEGORY_RULES = {
  bedroom: {
    allow: ['bedsheet', 'comforter', 'blanket', 'quilt', 'bedspread', 'curtain', 'pillow', 'cushion', 'mattress'],
    exclude: ['prayer', 'towel', 'sofa']
  },
  living: {
    allow: ['sofa', 'throw', 'curtain', 'pillow', 'cushion', 'blanket', 'quilt'],
    exclude: ['bedsheet', 'comforter', 'bedspread', 'mattress', 'prayer', 'towel']
  },
  prayer: {
    allow: ['prayer', 'mat', 'curtain', 'pillow', 'cushion'],
    exclude: ['bedsheet', 'comforter', 'bedspread', 'mattress', 'sofa', 'towel']
  },
  auto: {
    allow: [],
    exclude: ['prayer', 'towel']
  }
};

const resolveRoomRuleKey = (roomType = '', notes = '') => {
  const combined = `${roomType} ${notes}`.toLowerCase();
  if (/prayer|namaz|janamaz|masjid/.test(combined)) return 'prayer';
  if (/living|lounge|drawing|hall|sitting|sofa/.test(combined)) return 'living';
  if (/bed|master|guest|kids/.test(combined)) return 'bedroom';
  return 'auto';
};

const filterProductsForRoom = (products = [], roomType = '', notes = '') => {
  const ruleKey = resolveRoomRuleKey(roomType, notes);
  const rule = ROOM_CATEGORY_RULES[ruleKey] || ROOM_CATEGORY_RULES.auto;
  const notesLower = String(notes || '').toLowerCase();

  const filtered = products.filter((p) => {
    const catName = `${p.category?.name || ''} ${p.name || ''}`.toLowerCase();

    // Never hide prayer mats if user explicitly mentioned prayer/namaz in notes
    const explicitlyWantsExcluded = rule.exclude.some((ex) => notesLower.includes(ex));
    if (!explicitlyWantsExcluded && rule.exclude.some((ex) => catName.includes(ex))) {
      return false;
    }

    if (rule.allow.length > 0) {
      return rule.allow.some((kw) => catName.includes(kw));
    }

    return true;
  });

  if (filtered.length > 0) return filtered;

  // Fallback: keep everything except hard-excluded prayer/towel unless no other products exist
  const softFiltered = products.filter((p) => {
    const catName = `${p.category?.name || ''} ${p.name || ''}`.toLowerCase();
    return !rule.exclude.some((ex) => catName.includes(ex));
  });
  return softFiltered.length > 0 ? softFiltered : products;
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

const buildStylistPrompt = ({ catalog, roomType, stylePreference, notes, maxRecommendations = 4, customInstructions = '' }) => `You are an expert interior textile stylist and spatial vision detector for Wajahat Fabrics (WF Bedding Store).
Analyze the user's uploaded room photograph carefully:
1. Detect ONLY the real physical structures and furniture actually visible in the photo (do NOT invent furniture):
   - Window (if visible): exact center xPct (0-100), center yPct (0-100), widthPct (10-55), heightPct (18-75, covering from just above top window trim down toward the floor), and wall perspective rotateYDeg (-35 to +35; positive if window is on a left angled wall, negative if on a right angled wall).
   - Bed (ONLY if a real bed is visible): center xPct, center yPct, widthPct, heightPct, scaleY (0.5-1.1), rotateDeg (-20 to +20).
   - Sofa (ONLY if a real sofa/couch is visible): center xPct, center yPct, widthPct, heightPct, rotateYDeg (-30 to +30).
2. Recommend ${Math.max(1, Math.min(8, maxRecommendations))} REAL products strictly from our STORE CATALOG below that fit the selected room type (${roomType || 'detected room'}) and photo palette:
   - Strictly respect room type! For a Bedroom: ONLY recommend Bedroom items (Curtains, Bedsheets, Comforters, Blankets & Quilts, Bedspread, Pillows & Cushions, Mattress Cover). NEVER recommend Prayer Mats or Sofa Covers in a Bedroom!
   - If a window is visible, ALWAYS include at least 1 Curtain from the catalog fitted directly onto the window (placeInScene: true).
   - Set "placeInScene": true ONLY when the product has a real surface visible in the photo (e.g. Curtain -> visible window; Bedsheet/Comforter/Pillows -> visible bed; Sofa Cover/Throw -> visible sofa; Prayer Mat -> visible floor ONLY in a Prayer Corner).
   - If the photo is an EMPTY room without a bed or sofa (hasBed: false, hasSofa: false), set "placeInScene": false for bedsheets/pillows/comforters so we don't paste floating square cards onto an empty carpet, while still recommending them in the product list below!

User preferences:
- Room type: ${roomType || 'Auto-detect from photo'}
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
      "placeInScene": true,
      "placement": {
        "targetZone": "window | bed | sofa | floor",
        "xPct": 22,
        "yPct": 44,
        "widthPct": 24,
        "heightPct": 46,
        "scaleY": 1.0,
        "rotateDeg": 0,
        "rotateYDeg": 22,
        "rotateXDeg": 0,
        "opacity": 0.92,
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

const shouldPlaceInScene = (product, placement, detectedZones = {}, roomType = '', notes = '') => {
  const cat = String(product?.category?.name || '').toLowerCase();
  const zone = placement?.targetZone;
  const ruleKey = resolveRoomRuleKey(roomType, notes);

  if (cat.includes('curtain') || zone === 'window') {
    return detectedZones.hasWindow !== false;
  }
  if (cat.includes('prayer') || cat.includes('mat')) {
    return ruleKey === 'prayer';
  }
  if (cat.includes('sofa') || cat.includes('throw')) {
    return Boolean(detectedZones.hasSofa);
  }
  if (cat.includes('pillow') || cat.includes('cushion')) {
    return Boolean(detectedZones.hasBed || detectedZones.hasSofa);
  }
  // Bedsheets / Comforters / Blankets / Bedspreads only auto-overlay when a real bed is visible
  return Boolean(detectedZones.hasBed);
};

const defaultPlacementForProduct = (product, index = 0, detectedZones = {}) => {
  const cat = String(product?.category?.name || '').toLowerCase();

  if (cat.includes('curtain')) {
    return {
      targetZone: 'window',
      xPct: 22,
      yPct: 44,
      widthPct: 24,
      heightPct: 46,
      scaleY: 1.0,
      rotateDeg: 0,
      rotateYDeg: 20,
      rotateXDeg: 0,
      opacity: 0.92,
      blendMode: 'normal'
    };
  }

  if (cat.includes('pillow') || cat.includes('cushion')) {
    return {
      targetZone: detectedZones.hasBed ? 'bed' : 'sofa',
      xPct: 48 + (index % 2) * 8,
      yPct: 48,
      widthPct: 14,
      heightPct: 16,
      scaleY: 0.95,
      rotateDeg: -4,
      rotateYDeg: 0,
      rotateXDeg: 10,
      opacity: 0.94,
      blendMode: 'normal'
    };
  }

  if (cat.includes('prayer') || cat.includes('mat') || cat.includes('rug')) {
    return {
      targetZone: 'floor',
      xPct: 50,
      yPct: 76,
      widthPct: 38,
      heightPct: 26,
      scaleY: 0.72,
      rotateDeg: -4,
      rotateYDeg: 0,
      rotateXDeg: 35,
      opacity: 0.9,
      blendMode: 'multiply'
    };
  }

  if (cat.includes('sofa') || cat.includes('throw')) {
    return {
      targetZone: 'sofa',
      xPct: 54,
      yPct: 64,
      widthPct: 36,
      heightPct: 26,
      scaleY: 0.85,
      rotateDeg: 0,
      rotateYDeg: 0,
      rotateXDeg: 16,
      opacity: 0.92,
      blendMode: 'normal'
    };
  }

  // Bedsheets / Comforters / Blankets / Bedspreads
  return {
    targetZone: 'bed',
    xPct: 54,
    yPct: 62,
    widthPct: 44,
    heightPct: 32,
    scaleY: 0.82,
    rotateDeg: -2,
    rotateYDeg: 0,
    rotateXDeg: 18,
    opacity: 0.92,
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
    heightPct: clamp(rawPlacement.heightPct, 12, 80, defaults.heightPct),
    scaleY: clamp(rawPlacement.scaleY, 0.5, 1.35, defaults.scaleY),
    rotateDeg: clamp(rawPlacement.rotateDeg, -45, 45, defaults.rotateDeg),
    rotateYDeg: clamp(rawPlacement.rotateYDeg, -45, 45, defaults.rotateYDeg),
    rotateXDeg: clamp(rawPlacement.rotateXDeg, -45, 45, defaults.rotateXDeg),
    opacity: clamp(rawPlacement.opacity, 0.4, 1, defaults.opacity),
    blendMode: rawPlacement.blendMode === 'multiply' ? 'multiply' : 'normal'
  };
};

const buildHeuristicRecommendations = ({ products, roomType = '', stylePreference = '', notes = '' }) => {
  const ruleKey = resolveRoomRuleKey(roomType, notes);
  const preferredCategories = ruleKey === 'living'
    ? ['curtains', 'sofa covers', 'pillows & cushions', 'sofa throw', 'blankets & quilts']
    : ruleKey === 'prayer'
      ? ['prayer mats', 'curtains', 'pillows & cushions']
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
      const placement = defaultPlacementForProduct(prod, picked.length, { hasBed: false, hasWindow: true });
      picked.push({
        productId: String(prod._id),
        reason: `Curated ${cat.toLowerCase()} piece in ${prod.fabricType || 'premium fabric'} that elevates your ${roomType || 'room'} with a ${stylePreference || 'refined'} look.`,
        placementTip: `Position ${prod.name} as a focal textile layer balanced against your room walls and light.`,
        placeInScene: shouldPlaceInScene(prod, placement, { hasBed: false, hasWindow: true }, roomType, notes),
        placement
      });
    }
    if (picked.length >= 4) break;
  }

  return {
    roomAnalysis: {
      detectedRoomType: roomType || 'Room Space',
      currentPalette: 'Balanced neutral tones',
      lighting: 'Ambient indoor lighting',
      designOpportunity: 'Layering coordinated curtains and bedroom textiles transforms your exact room immediately.',
      summary: `We selected ${picked.length} room-matched pieces from Wajahat Fabrics for your uploaded photo.`,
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
  const roomProducts = filterProductsForRoom(products, roomType, notes);
  const base64Image = imageBuffer.toString('base64');
  const catalog = buildCatalogContext(roomProducts);
  const prompt = buildStylistPrompt({ catalog, roomType, stylePreference, notes, maxRecommendations: targetCount, customInstructions });

  let aiOutput = null;
  let aiProvider = 'catalog-matcher';

  try {
    aiOutput = await analyzeWithGeminiVision({ base64Image, mimeType, prompt });
    aiProvider = 'gemini-vision';
  } catch (geminiErr) {
    console.warn('Room Stylist Gemini vision unavailable, using smart catalog matcher:', geminiErr.message);
    aiOutput = buildHeuristicRecommendations({ products: roomProducts, roomType, stylePreference, notes });
  }

  const detectedZones = aiOutput?.roomAnalysis?.detectedZones || {};
  const productMap = new Map(roomProducts.map((p) => [String(p._id), p]));
  const rawRecs = Array.isArray(aiOutput?.recommendedProducts) ? aiOutput.recommendedProducts : [];

  const validatedRecs = [];
  const usedIds = new Set();

  for (const rec of rawRecs) {
    if (validatedRecs.length >= targetCount) break;
    const pid = String(rec?.productId || '').trim();
    const productDoc = productMap.get(pid);
    if (productDoc && !usedIds.has(pid)) {
      usedIds.add(pid);
      const placement = sanitizePlacement(rec.placement, productDoc, validatedRecs.length, detectedZones);
      const autoPlace = rec.placeInScene === false
        ? false
        : shouldPlaceInScene(productDoc, placement, detectedZones, roomType, notes);
      validatedRecs.push({
        product: productDoc,
        reason: String(rec.reason || `Matches your room palette and elevates the ${roomType || 'space'}.`).trim(),
        placementTip: String(rec.placementTip || 'Style as a focal textile layer in your room.').trim(),
        placeInScene: autoPlace,
        placement
      });
    }
  }

  if (validatedRecs.length < Math.min(3, targetCount)) {
    const fallback = buildHeuristicRecommendations({ products: roomProducts, roomType, stylePreference, notes });
    for (const rec of fallback.recommendedProducts) {
      if (validatedRecs.length >= targetCount) break;
      const pid = String(rec.productId);
      const productDoc = productMap.get(pid);
      if (productDoc && !usedIds.has(pid)) {
        usedIds.add(pid);
        const placement = sanitizePlacement(rec.placement, productDoc, validatedRecs.length, detectedZones);
        validatedRecs.push({
          product: productDoc,
          reason: rec.reason,
          placementTip: rec.placementTip,
          placeInScene: shouldPlaceInScene(productDoc, placement, detectedZones, roomType, notes),
          placement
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
