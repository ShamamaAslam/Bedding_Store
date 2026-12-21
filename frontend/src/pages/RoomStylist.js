import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { analyzeRoomPhoto, getProducts, getRoomStylistConfig } from '../services/api';
import { useCart } from '../context/CartContext';
import { getProductImage } from '../utils/productImage';
import { getEffectivePrice } from '../utils/pricing';

const DEFAULT_ROOM_TYPES = ['Auto-detect', 'Bedroom', 'Living Room', 'Guest Room', 'Lounge', 'Prayer Corner'];
const DEFAULT_STYLE_PRESETS = ['Luxury Modern', 'Warm Neutral', 'Royal Classic', 'Minimalist Cozy', 'Soft Pastel'];

const inferLayerPreset = (product) => {
  const cat = String(product?.category?.name || '').toLowerCase();
  if (cat.includes('curtain')) {
    return { x: 76, y: 34, widthPct: 26, scaleY: 1.15, rotate: 0, opacity: 0.92, blendMode: 'normal', radius: 10 };
  }
  if (cat.includes('pillow') || cat.includes('cushion')) {
    return { x: 50, y: 48, widthPct: 20, scaleY: 0.95, rotate: -6, opacity: 0.96, blendMode: 'normal', radius: 14 };
  }
  if (cat.includes('sofa') || cat.includes('throw')) {
    return { x: 52, y: 60, widthPct: 44, scaleY: 0.8, rotate: 0, opacity: 0.9, blendMode: 'multiply', radius: 14 };
  }
  // Default: Bedsheet / Comforter / Blanket / Quilt placed across bed area
  return { x: 50, y: 62, widthPct: 48, scaleY: 0.72, rotate: -2, opacity: 0.9, blendMode: 'normal', radius: 16 };
};

const createLayerFromProduct = (product, existingCount = 0) => {
  const preset = inferLayerPreset(product);
  const offset = (existingCount % 4) * 4;
  return {
    layerId: `layer-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
    product,
    imageUrl: getProductImage(product),
    x: Math.min(82, preset.x + offset),
    y: Math.min(82, preset.y + (offset % 6)),
    widthPct: preset.widthPct,
    scaleY: preset.scaleY,
    rotate: preset.rotate,
    opacity: preset.opacity,
    blendMode: preset.blendMode,
    radius: preset.radius
  };
};

const loadCorsImage = async (src) => {
  if (!src) return null;
  if (src.startsWith('data:') || src.startsWith('blob:')) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  try {
    const resp = await fetch(src, { mode: 'cors' });
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    return await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ img, objUrl });
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    });
  } catch {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve({ img, objUrl: null });
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
};

const RoomStylist = () => {
  const { addToCart } = useCart();
  const [stylistConfig, setStylistConfig] = useState({
    isEnabled: true,
    roomTypes: DEFAULT_ROOM_TYPES,
    stylePresets: DEFAULT_STYLE_PRESETS
  });
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewSrc, setPreviewSrc] = useState('');
  const [roomType, setRoomType] = useState('Auto-detect');
  const [stylePreference, setStylePreference] = useState('Luxury Modern');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [addedIds, setAddedIds] = useState({});
  const [bundleAdded, setBundleAdded] = useState(false);
  const [demoImgFailed, setDemoImgFailed] = useState(false);

  // Interactive Upgrade States
  const [previewTab, setPreviewTab] = useState('split'); // 'split' | 'placer' | 'side'
  const [splitPos, setSplitPos] = useState(50);
  const [placedLayers, setPlacedLayers] = useState([]);
  const [selectedLayerId, setSelectedLayerId] = useState(null);
  const [exportingPng, setExportingPng] = useState(false);
  const [storeCatalog, setStoreCatalog] = useState([]);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [showCatalogDrawer, setShowCatalogDrawer] = useState(false);

  const splitBoxRef = useRef(null);
  const isSlidingRef = useRef(false);
  const placerBoxRef = useRef(null);
  const dragStateRef = useRef(null);

  useEffect(() => {
    let active = true;
    getRoomStylistConfig()
      .then((res) => {
        if (!active || !res.data?.config) return;
        const cfg = res.data.config;
        const nextRooms = Array.isArray(cfg.roomTypes) && cfg.roomTypes.length > 0 ? cfg.roomTypes : DEFAULT_ROOM_TYPES;
        const nextStyles = Array.isArray(cfg.stylePresets) && cfg.stylePresets.length > 0 ? cfg.stylePresets : DEFAULT_STYLE_PRESETS;
        setStylistConfig({
          isEnabled: cfg.isEnabled !== false,
          roomTypes: nextRooms,
          stylePresets: nextStyles
        });
        setRoomType((prev) => (nextRooms.includes(prev) ? prev : nextRooms[0]));
        setStylePreference((prev) => (nextStyles.includes(prev) ? prev : nextStyles[0]));
      })
      .catch(() => {});

    getProducts()
      .then((res) => {
        if (active && Array.isArray(res.data?.products)) {
          setStoreCatalog(res.data.products.filter((p) => getProductImage(p)));
        }
      })
      .catch(() => {});

    return () => { active = false; };
  }, []);

  const handleFileChange = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please upload a valid image file (JPG, PNG, WEBP).');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setError('Image size must be under 6 MB.');
      return;
    }

    setError('');
    setResult(null);
    setPlacedLayers([]);
    setSelectedLayerId(null);
    setDemoImgFailed(false);
    setSelectedFile(file);

    const reader = new FileReader();
    reader.onload = () => setPreviewSrc(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please upload a photo of your room or house first.');
      return;
    }

    setLoading(true);
    setError('');
    setDemoImgFailed(false);

    try {
      const formData = new FormData();
      formData.append('roomImage', selectedFile);
      formData.append('roomType', roomType === 'Auto-detect' ? '' : roomType);
      formData.append('stylePreference', stylePreference);
      formData.append('notes', notes.trim());

      const res = await analyzeRoomPhoto(formData);
      if (res.data?.success) {
        setResult(res.data);
        const recs = Array.isArray(res.data.recommendations) ? res.data.recommendations : [];
        const initialLayers = recs
          .slice(0, 2)
          .filter((r) => r?.product && getProductImage(r.product))
          .map((r, idx) => createLayerFromProduct(r.product, idx));
        setPlacedLayers(initialLayers);
        setSelectedLayerId(initialLayers[0]?.layerId || null);

        const hasAiImg = Boolean(res.data.demoPreview?.imageDataUrl || res.data.demoPreview?.fallbackRemoteUrl);
        setPreviewTab(hasAiImg ? 'split' : 'placer');
        setSplitPos(52);
      } else {
        setError(res.data?.message || 'Unable to style your room right now.');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Could not process your room photo. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleAddProduct = (product) => {
    addToCart({
      ...product,
      quantity: 1,
      selectedSize: product?.sizes?.[0] || 'Standard',
      selectedColor: product?.colors?.[0] || ''
    });
    setAddedIds((prev) => ({ ...prev, [product._id]: true }));
    setTimeout(() => {
      setAddedIds((prev) => ({ ...prev, [product._id]: false }));
    }, 1800);
  };

  const handleAddAllRecommended = () => {
    const recs = result?.recommendations || [];
    if (recs.length === 0) return;
    recs.forEach((rec) => {
      if (rec?.product && Number(rec.product.stock ?? 1) > 0) {
        addToCart({
          ...rec.product,
          quantity: 1,
          selectedSize: rec.product?.sizes?.[0] || 'Standard',
          selectedColor: rec.product?.colors?.[0] || ''
        });
      }
    });
    setBundleAdded(true);
    setTimeout(() => setBundleAdded(false), 2200);
  };

  const handlePlaceProductInRoom = (product) => {
    if (!getProductImage(product)) return;
    const layer = createLayerFromProduct(product, placedLayers.length);
    setPlacedLayers((prev) => [...prev, layer]);
    setSelectedLayerId(layer.layerId);
    setPreviewTab('placer');
  };

  const updateSelectedLayer = (patch) => {
    if (!selectedLayerId) return;
    setPlacedLayers((prev) =>
      prev.map((layer) => (layer.layerId === selectedLayerId ? { ...layer, ...patch } : layer))
    );
  };

  const removeLayer = (layerId) => {
    setPlacedLayers((prev) => {
      const next = prev.filter((l) => l.layerId !== layerId);
      if (selectedLayerId === layerId) {
        setSelectedLayerId(next[next.length - 1]?.layerId || null);
      }
      return next;
    });
  };

  const applyPresetToSelected = (presetType) => {
    if (!selectedLayerId) return;
    if (presetType === 'bed') {
      updateSelectedLayer({ x: 50, y: 65, widthPct: 50, scaleY: 0.7, rotate: -2, opacity: 0.9, blendMode: 'normal', radius: 16 });
    } else if (presetType === 'curtain') {
      updateSelectedLayer({ x: 78, y: 36, widthPct: 24, scaleY: 1.2, rotate: 0, opacity: 0.94, blendMode: 'normal', radius: 8 });
    } else if (presetType === 'cushion') {
      updateSelectedLayer({ x: 48, y: 48, widthPct: 18, scaleY: 0.95, rotate: -6, opacity: 0.97, blendMode: 'normal', radius: 14 });
    } else if (presetType === 'blend') {
      updateSelectedLayer({ blendMode: 'multiply', opacity: 0.85 });
    }
  };

  // Split Slider Drag Handlers
  const updateSplitFromClientX = (clientX) => {
    const rect = splitBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.max(4, Math.min(96, ((clientX - rect.left) / rect.width) * 100));
    setSplitPos(Math.round(pct));
  };

  // Interactive Placer Layer Drag Handlers
  const handleLayerPointerDown = (e, layer) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedLayerId(layer.layerId);
    const rect = placerBoxRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStateRef.current = {
      layerId: layer.layerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: layer.x,
      origY: layer.y,
      rectWidth: rect.width,
      rectHeight: rect.height
    };
  };

  useEffect(() => {
    const onPointerMove = (e) => {
      if (isSlidingRef.current) {
        updateSplitFromClientX(e.clientX);
      }
      if (dragStateRef.current) {
        const d = dragStateRef.current;
        const dxPct = ((e.clientX - d.startX) / d.rectWidth) * 100;
        const dyPct = ((e.clientY - d.startY) / d.rectHeight) * 100;
        const nextX = Math.max(5, Math.min(95, d.origX + dxPct));
        const nextY = Math.max(5, Math.min(95, d.origY + dyPct));
        setPlacedLayers((prev) =>
          prev.map((layer) => (layer.layerId === d.layerId ? { ...layer, x: nextX, y: nextY } : layer))
        );
      }
    };

    const onPointerUp = () => {
      isSlidingRef.current = false;
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const handleDownloadComposite = async () => {
    if (!previewSrc) return;
    setExportingPng(true);
    const objectUrlsToRevoke = [];

    try {
      const baseRes = await loadCorsImage(previewSrc);
      const baseImg = baseRes?.img || baseRes;
      if (!baseImg) throw new Error('Could not load base room image.');

      const canvas = document.createElement('canvas');
      canvas.width = baseImg.naturalWidth || 1200;
      canvas.height = baseImg.naturalHeight || 800;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);

      for (const layer of placedLayers) {
        const loaded = await loadCorsImage(layer.imageUrl);
        const layerImg = loaded?.img || loaded;
        if (loaded?.objUrl) objectUrlsToRevoke.push(loaded.objUrl);
        if (!layerImg) continue;

        const targetW = (layer.widthPct / 100) * canvas.width;
        const aspect = layerImg.naturalHeight && layerImg.naturalWidth
          ? layerImg.naturalHeight / layerImg.naturalWidth
          : 0.75;
        const targetH = targetW * aspect * (layer.scaleY || 1);
        const cx = (layer.x / 100) * canvas.width;
        const cy = (layer.y / 100) * canvas.height;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(((layer.rotate || 0) * Math.PI) / 180);
        ctx.globalAlpha = layer.opacity ?? 0.92;
        ctx.globalCompositeOperation = layer.blendMode === 'multiply' ? 'multiply' : 'source-over';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 8;

        const r = Math.min(layer.radius || 12, targetW / 4, targetH / 4);
        const x0 = -targetW / 2;
        const y0 = -targetH / 2;
        ctx.beginPath();
        ctx.moveTo(x0 + r, y0);
        ctx.lineTo(x0 + targetW - r, y0);
        ctx.quadraticCurveTo(x0 + targetW, y0, x0 + targetW, y0 + r);
        ctx.lineTo(x0 + targetW, y0 + targetH - r);
        ctx.quadraticCurveTo(x0 + targetW, y0 + targetH, x0 + targetW - r, y0 + targetH);
        ctx.lineTo(x0 + r, y0 + targetH);
        ctx.quadraticCurveTo(x0, y0 + targetH, x0, y0 + targetH - r);
        ctx.lineTo(x0, y0 + r);
        ctx.quadraticCurveTo(x0, y0, x0 + r, y0);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(layerImg, x0, y0, targetW, targetH);
        ctx.restore();
      }

      // Subtle Wajahat Fabrics studio watermark
      ctx.save();
      ctx.fillStyle = 'rgba(15, 31, 32, 0.72)';
      ctx.fillRect(18, canvas.height - 46, 268, 30);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px Segoe UI, sans-serif';
      ctx.fillText('Styled by Wajahat Fabrics AI Studio', 30, canvas.height - 26);
      ctx.restore();

      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `wajahat-fabrics-room-look-${Date.now()}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      setError('Could not export image directly due to browser CORS restriction on an external image.');
    } finally {
      objectUrlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
      setExportingPng(false);
    }
  };

  const demoSrc = result?.demoPreview?.imageDataUrl || (!demoImgFailed ? result?.demoPreview?.fallbackRemoteUrl : '');
  const selectedLayer = useMemo(
    () => placedLayers.find((l) => l.layerId === selectedLayerId) || null,
    [placedLayers, selectedLayerId]
  );

  const bundleTotal = useMemo(
    () => (result?.recommendations || []).reduce((sum, rec) => sum + Number(getEffectivePrice(rec.product) || 0), 0),
    [result]
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return storeCatalog.slice(0, 12);
    return storeCatalog
      .filter((p) =>
        (p.name || '').toLowerCase().includes(q)
        || (p.category?.name || '').toLowerCase().includes(q)
        || (p.fabricType || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [storeCatalog, catalogSearch]);

  return (
    <div style={styles.page}>
      <div style={styles.hero}>
        <span style={styles.kicker}>AI ROOM STYLIST & INTERACTIVE TRY-ON STUDIO</span>
        <h1 style={styles.title}>Upload Your Room, Design the Elevated Look</h1>
        <p style={styles.subtitle}>
          Upload a photo of your bedroom or lounge. Our AI analyzes your lighting & palette, curates real Wajahat Fabrics products,
          and lets you compare Before/After or place our bedsheets, curtains & cushions directly onto your room photo.
        </p>
      </div>

      <div style={styles.container}>
        {stylistConfig.isEnabled === false ? (
          <div style={{ ...styles.uploadCard, textAlign: 'center', padding: '44px 24px' }}>
            <div style={{ fontSize: '42px', marginBottom: '12px' }}>🛠️</div>
            <h2 style={{ margin: '0 0 8px', color: '#1b2b2f' }}>AI Room Stylist is Temporarily Paused</h2>
            <p style={{ margin: '0 0 20px', color: '#5c4e43' }}>
              Our store team is updating our AI styling presets. Please browse our full collection in the meantime!
            </p>
            <Link to="/products" style={{ ...styles.submitBtn, textDecoration: 'none', display: 'inline-block' }}>
              Browse Store Products
            </Link>
          </div>
        ) : (
        <form onSubmit={handleSubmit} style={styles.uploadCard}>
          <div style={styles.uploadGrid}>
            <label
              style={styles.dropzone}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleFileChange(e.dataTransfer?.files?.[0]);
              }}
            >
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => handleFileChange(e.target.files?.[0])}
              />
              {previewSrc ? (
                <img src={previewSrc} alt="Your uploaded room" style={styles.uploadedThumb} />
              ) : (
                <div style={styles.dropPrompt}>
                  <div style={{ fontSize: '44px', marginBottom: '10px' }}>🏠</div>
                  <div style={{ fontWeight: 700, fontSize: '16px', color: '#1b2b2f' }}>
                    Click or drag your room photo here
                  </div>
                  <div style={{ fontSize: '13px', color: '#6c5d50', marginTop: '6px' }}>
                    Supports JPG, PNG, WEBP up to 6 MB
                  </div>
                </div>
              )}
            </label>

            <div style={styles.controlsCol}>
              <div>
                <label style={styles.label}>Room Type</label>
                <div style={styles.chipWrap}>
                  {stylistConfig.roomTypes.map((rt) => (
                    <button
                      key={rt}
                      type="button"
                      onClick={() => setRoomType(rt)}
                      style={{ ...styles.chip, ...(roomType === rt ? styles.chipActive : {}) }}
                    >
                      {rt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={styles.label}>Desired Look</label>
                <div style={styles.chipWrap}>
                  {stylistConfig.stylePresets.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStylePreference(st)}
                      style={{ ...styles.chip, ...(stylePreference === st ? styles.chipActive : {}) }}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label style={styles.label}>Optional Styling Notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Want brighter curtains, breathable cotton bedsheets, or warm accent cushions..."
                  style={styles.textarea}
                />
              </div>

              {error && <div style={styles.errorBox}>{error}</div>}

              <button type="submit" style={styles.submitBtn} disabled={loading}>
                {loading ? '✨ Analyzing Room & Generating Interactive Studio...' : '✨ Style My Room & Open Preview Studio'}
              </button>
            </div>
          </div>
        </form>
        )}

        {result && (
          <div style={styles.resultsSection}>
            {/* Analysis Summary */}
            <div style={styles.analysisCard}>
              <div style={styles.analysisHeader}>
                <div>
                  <div style={styles.badge}>AI ROOM ANALYSIS</div>
                  <h2 style={styles.sectionTitle}>{result.roomAnalysis?.detectedRoomType || 'Your Space'}</h2>
                </div>
                <span style={styles.providerTag}>Store Catalog Verified</span>
              </div>

              <p style={styles.summaryText}>{result.roomAnalysis?.summary}</p>

              <div style={styles.analysisMetaGrid}>
                <div style={styles.metaTile}>
                  <div style={styles.metaLabel}>Current Palette</div>
                  <div style={styles.metaValue}>{result.roomAnalysis?.currentPalette}</div>
                </div>
                <div style={styles.metaTile}>
                  <div style={styles.metaLabel}>Lighting</div>
                  <div style={styles.metaValue}>{result.roomAnalysis?.lighting}</div>
                </div>
                <div style={styles.metaTile}>
                  <div style={styles.metaLabel}>Elevation Plan</div>
                  <div style={styles.metaValue}>{result.roomAnalysis?.designOpportunity}</div>
                </div>
              </div>
            </div>

            {/* Interactive Preview Studio */}
            <div style={styles.previewCard}>
              <div style={styles.studioHeaderRow}>
                <div>
                  <h2 style={styles.sectionTitle}>Interactive Room Makeover Studio</h2>
                  <p style={{ margin: '4px 0 0', color: '#63564b', fontSize: '14px' }}>
                    Compare Before/After with the split slider, or drag & fit real Wajahat Fabrics products directly on your room!
                  </p>
                </div>

                <div style={styles.modeTabs}>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('split')}
                    style={{ ...styles.modeBtn, ...(previewTab === 'split' ? styles.modeBtnActive : {}) }}
                  >
                    ↔️ Split Slider
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('placer')}
                    style={{ ...styles.modeBtn, ...(previewTab === 'placer' ? styles.modeBtnActive : {}) }}
                  >
                    🛏️ Try On My Room ({placedLayers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('side')}
                    style={{ ...styles.modeBtn, ...(previewTab === 'side' ? styles.modeBtnActive : {}) }}
                  >
                    🖼️ Side-by-Side
                  </button>
                </div>
              </div>

              {/* VIEW 1: BEFORE / AFTER SPLIT SLIDER */}
              {previewTab === 'split' && (
                <div>
                  {demoSrc ? (
                    <div
                      ref={splitBoxRef}
                      style={styles.splitContainer}
                      onPointerDown={(e) => {
                        isSlidingRef.current = true;
                        updateSplitFromClientX(e.clientX);
                      }}
                    >
                      <img src={demoSrc} alt="AI Styled Room" style={styles.splitImgFull} />
                      <div style={{ ...styles.splitBeforeWrap, width: `${splitPos}%` }}>
                        <img
                          src={previewSrc}
                          alt="Original Room"
                          style={{
                            ...styles.splitImgFull,
                            width: splitBoxRef.current ? `${splitBoxRef.current.offsetWidth}px` : '100%',
                            maxWidth: 'none'
                          }}
                        />
                      </div>

                      <div style={{ ...styles.compareLabel, left: '14px' }}>Your Original Room</div>
                      <div style={{ ...styles.compareLabel, left: 'auto', right: '14px', background: '#0e7a6d', color: '#fff' }}>
                        AI Elevated Look
                      </div>

                      <div style={{ ...styles.splitDivider, left: `${splitPos}%` }}>
                        <div style={styles.splitHandle}>↔</div>
                      </div>
                    </div>
                  ) : (
                    <div style={{ padding: '24px', borderRadius: '14px', background: '#fbf7f0', textAlign: 'center', color: '#5c4e43' }}>
                      AI concept render is unavailable right now—use the <b>🛏️ Try On My Room</b> tab to place exact Wajahat Fabrics products directly on your bed and room photo!
                    </div>
                  )}
                </div>
              )}

              {/* VIEW 2: INTERACTIVE ROOM PLACER ("TRY ON MY BED / ROOM") */}
              {previewTab === 'placer' && (
                <div style={styles.placerGrid}>
                  <div>
                    <div
                      ref={placerBoxRef}
                      style={styles.placerCanvas}
                      onPointerDown={() => setSelectedLayerId(null)}
                    >
                      <img src={previewSrc} alt="Your Room Base" style={styles.placerBaseImg} draggable={false} />

                      {placedLayers.map((layer) => {
                        const isSelected = layer.layerId === selectedLayerId;
                        return (
                          <div
                            key={layer.layerId}
                            onPointerDown={(e) => handleLayerPointerDown(e, layer)}
                            style={{
                              position: 'absolute',
                              left: `${layer.x}%`,
                              top: `${layer.y}%`,
                              width: `${layer.widthPct}%`,
                              transform: `translate(-50%, -50%) rotate(${layer.rotate}deg) scaleY(${layer.scaleY})`,
                              opacity: layer.opacity,
                              mixBlendMode: layer.blendMode,
                              borderRadius: `${layer.radius}px`,
                              overflow: 'hidden',
                              cursor: 'grab',
                              boxShadow: isSelected
                                ? '0 0 0 3px #0e7a6d, 0 14px 32px rgba(0,0,0,0.4)'
                                : '0 10px 26px rgba(0,0,0,0.28)',
                              userSelect: 'none',
                              touchAction: 'none',
                              zIndex: isSelected ? 20 : 10
                            }}
                          >
                            <img
                              src={layer.imageUrl}
                              alt={layer.product?.name}
                              style={{ width: '100%', height: 'auto', display: 'block', pointerEvents: 'none' }}
                              draggable={false}
                            />
                            {isSelected && (
                              <div style={styles.layerTag}>{layer.product?.name}</div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div style={styles.placerFooterRow}>
                      <span style={{ fontSize: '12.5px', color: '#63564b' }}>
                        Tip: Drag any product on your photo, select it to resize/tilt onto your bed or window, then download!
                      </span>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => setShowCatalogDrawer((v) => !v)}
                          style={styles.secondaryBtn}
                        >
                          {showCatalogDrawer ? 'Close Store Picker' : '+ Pick Any Store Product'}
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadComposite}
                          disabled={exportingPng}
                          style={styles.downloadBtn}
                        >
                          {exportingPng ? 'Rendering PNG...' : '📸 Download Styled Room'}
                        </button>
                      </div>
                    </div>

                    {showCatalogDrawer && (
                      <div style={styles.catalogDrawer}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>
                          <strong style={{ color: '#1b2b2f', fontSize: '14px' }}>Try Any Product From Wajahat Fabrics</strong>
                          <input
                            type="text"
                            value={catalogSearch}
                            onChange={(e) => setCatalogSearch(e.target.value)}
                            placeholder="Search bedsheet, curtain, cushion..."
                            style={styles.drawerSearch}
                          />
                        </div>
                        <div style={styles.drawerGrid}>
                          {filteredCatalog.map((prod) => (
                            <button
                              key={prod._id}
                              type="button"
                              onClick={() => handlePlaceProductInRoom(prod)}
                              style={styles.drawerItem}
                            >
                              <img src={getProductImage(prod)} alt={prod.name} style={styles.drawerThumb} />
                              <div style={{ textAlign: 'left', minWidth: 0 }}>
                                <div style={{ fontSize: '12px', fontWeight: 700, color: '#1b2b2f', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {prod.name}
                                </div>
                                <div style={{ fontSize: '11px', color: '#0e7a6d', fontWeight: 700 }}>
                                  + Place in Room
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Layer Inspector Sidebar */}
                  <div style={styles.inspectorPanel}>
                    <h3 style={{ margin: '0 0 10px', fontSize: '16px', color: '#1b2b2f' }}>Layer Controls</h3>

                    {placedLayers.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' }}>
                        {placedLayers.map((l, idx) => (
                          <button
                            key={l.layerId}
                            type="button"
                            onClick={() => setSelectedLayerId(l.layerId)}
                            style={{
                              ...styles.layerPill,
                              ...(l.layerId === selectedLayerId ? styles.layerPillActive : {})
                            }}
                          >
                            {idx + 1}. {(l.product?.name || 'Item').slice(0, 16)}
                          </button>
                        ))}
                      </div>
                    )}

                    {selectedLayer ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0e7a6d' }}>
                          Editing: {selectedLayer.product?.name}
                        </div>

                        <div>
                          <div style={styles.subLabel}>1-Click Smart Fit</div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                            <button type="button" style={styles.presetBtn} onClick={() => applyPresetToSelected('bed')}>🛏️ Fit on Bed</button>
                            <button type="button" style={styles.presetBtn} onClick={() => applyPresetToSelected('curtain')}>🪟 Fit Curtain</button>
                            <button type="button" style={styles.presetBtn} onClick={() => applyPresetToSelected('cushion')}>🛋️ Cushion</button>
                            <button type="button" style={styles.presetBtn} onClick={() => applyPresetToSelected('blend')}>✨ Soft Blend</button>
                          </div>
                        </div>

                        <label style={styles.rangeRow}>
                          <span>Width: {Math.round(selectedLayer.widthPct)}%</span>
                          <input
                            type="range"
                            min="12"
                            max="85"
                            value={selectedLayer.widthPct}
                            onChange={(e) => updateSelectedLayer({ widthPct: Number(e.target.value) })}
                          />
                        </label>

                        <label style={styles.rangeRow}>
                          <span>Bed Tilt / Perspective: {selectedLayer.scaleY.toFixed(2)}</span>
                          <input
                            type="range"
                            min="0.45"
                            max="1.25"
                            step="0.05"
                            value={selectedLayer.scaleY}
                            onChange={(e) => updateSelectedLayer({ scaleY: Number(e.target.value) })}
                          />
                        </label>

                        <label style={styles.rangeRow}>
                          <span>Rotation: {selectedLayer.rotate}°</span>
                          <input
                            type="range"
                            min="-45"
                            max="45"
                            value={selectedLayer.rotate}
                            onChange={(e) => updateSelectedLayer({ rotate: Number(e.target.value) })}
                          />
                        </label>

                        <label style={styles.rangeRow}>
                          <span>Opacity: {Math.round(selectedLayer.opacity * 100)}%</span>
                          <input
                            type="range"
                            min="0.35"
                            max="1"
                            step="0.05"
                            value={selectedLayer.opacity}
                            onChange={(e) => updateSelectedLayer({ opacity: Number(e.target.value) })}
                          />
                        </label>

                        <div>
                          <div style={styles.subLabel}>Lighting Blend</div>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              type="button"
                              onClick={() => updateSelectedLayer({ blendMode: 'normal' })}
                              style={{ ...styles.presetBtn, flex: 1, background: selectedLayer.blendMode === 'normal' ? '#0e7a6d' : '#fff', color: selectedLayer.blendMode === 'normal' ? '#fff' : '#1b2b2f' }}
                            >
                              Normal
                            </button>
                            <button
                              type="button"
                              onClick={() => updateSelectedLayer({ blendMode: 'multiply' })}
                              style={{ ...styles.presetBtn, flex: 1, background: selectedLayer.blendMode === 'multiply' ? '#0e7a6d' : '#fff', color: selectedLayer.blendMode === 'multiply' ? '#fff' : '#1b2b2f' }}
                            >
                              Room Shadow Blend
                            </button>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeLayer(selectedLayer.layerId)}
                          style={styles.removeLayerBtn}
                        >
                          🗑️ Remove Layer
                        </button>
                      </div>
                    ) : (
                      <div style={{ fontSize: '13px', color: '#6b5d52', lineHeight: 1.55 }}>
                        Click any placed item on your room photo to resize, tilt, or blend it — or click <b>"+ Place in Room"</b> on any product card below!
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* VIEW 3: SIDE-BY-SIDE */}
              {previewTab === 'side' && (
                <div style={styles.compareGrid}>
                  <div style={styles.compareBox}>
                    <div style={styles.compareLabel}>Your Original Room</div>
                    <img src={previewSrc} alt="Original room" style={styles.compareImg} />
                  </div>

                  <div style={styles.compareBox}>
                    <div style={{ ...styles.compareLabel, background: '#0e7a6d', color: '#fff' }}>
                      AI Styled Demo Preview
                    </div>
                    {demoSrc ? (
                      <img
                        src={demoSrc}
                        alt="AI styled room demo preview"
                        style={styles.compareImg}
                        onError={() => setDemoImgFailed(true)}
                      />
                    ) : (
                      <div style={styles.moodboardWrap}>
                        <img src={previewSrc} alt="Room base" style={styles.moodboardBase} />
                        <div style={styles.moodboardOverlay}>
                          <div style={styles.moodboardTitle}>Styled Product Overlay Preview</div>
                          <div style={styles.moodboardItems}>
                            {(result.recommendations || []).slice(0, 4).map((rec) => {
                              const thumb = getProductImage(rec.product);
                              return (
                                <div key={rec.product._id} style={styles.moodboardChip}>
                                  {thumb && <img src={thumb} alt={rec.product.name} style={styles.moodboardThumb} />}
                                  <div style={{ fontSize: '11px', fontWeight: 700, color: '#1b2b2f' }}>{rec.product.name}</div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Platform Products Recommended */}
            <div style={styles.productsSection}>
              <div style={styles.recHeaderRow}>
                <div>
                  <h2 style={styles.sectionTitle}>Recommended From Wajahat Fabrics ({result.recommendations?.length || 0})</h2>
                  <p style={{ margin: '4px 0 0', color: '#63564b', fontSize: '14px' }}>
                    Every item below is directly from our live store catalog—place it in your room or add to cart!
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddAllRecommended}
                  style={{ ...styles.bundleBtn, background: bundleAdded ? '#157347' : '#1b2b2f' }}
                >
                  {bundleAdded
                    ? '✓ Complete Look Added to Cart!'
                    : `🛒 Add Complete Look (Rs. ${bundleTotal.toLocaleString()})`}
                </button>
              </div>

              <div style={styles.recGrid}>
                {(result.recommendations || []).map((rec) => {
                  const p = rec.product;
                  const imgUrl = getProductImage(p);
                  const price = getEffectivePrice(p);
                  const isAdded = Boolean(addedIds[p._id]);

                  return (
                    <div key={p._id} style={styles.recCard}>
                      <Link to={`/products/${p.slug || p._id}`} style={styles.recImgLink}>
                        {imgUrl ? (
                          <img src={imgUrl} alt={p.name} style={styles.recImg} />
                        ) : (
                          <div style={styles.noImg}>🛏️</div>
                        )}
                      </Link>
                      <div style={styles.recBody}>
                        <div style={styles.catLabel}>{p.category?.name || 'Home Textiles'}</div>
                        <Link to={`/products/${p._id}`} style={styles.recName}>{p.name}</Link>
                        <div style={styles.recPrice}>Rs. {Number(price || 0).toLocaleString()}</div>
                        <p style={styles.recReason}>{rec.reason}</p>
                        <div style={styles.tipBox}>
                          <strong>Styling tip:</strong> {rec.placementTip}
                        </div>
                        <div style={styles.recActions}>
                          <button
                            type="button"
                            onClick={() => handleAddProduct(p)}
                            style={{ ...styles.cartBtn, background: isAdded ? '#157347' : '#0e7a6d' }}
                          >
                            {isAdded ? '✓ Added' : 'Add to Cart'}
                          </button>
                          {imgUrl && (
                            <button
                              type="button"
                              onClick={() => handlePlaceProductInRoom(p)}
                              style={styles.placeBtn}
                            >
                              🛏️ Try in Room
                            </button>
                          )}
                          <Link to={`/products/${p.slug || p._id}`} style={styles.viewBtn}>
                            View
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const styles = {
  page: {
    minHeight: '85vh',
    background: 'linear-gradient(180deg, #fffdf8 0%, #f5ede1 100%)',
    paddingBottom: '70px'
  },
  hero: {
    textAlign: 'center',
    padding: '44px 20px 28px',
    maxWidth: '840px',
    margin: '0 auto'
  },
  kicker: {
    display: 'inline-block',
    padding: '6px 14px',
    borderRadius: '999px',
    background: 'rgba(14, 122, 109, 0.12)',
    color: '#0e7a6d',
    fontWeight: 700,
    fontSize: '12px',
    letterSpacing: '1.2px',
    marginBottom: '12px'
  },
  title: {
    margin: '0 0 12px',
    fontSize: 'clamp(28px, 4.2vw, 44px)',
    fontFamily: 'Playfair Display, serif',
    color: '#1b2b2f'
  },
  subtitle: {
    margin: 0,
    fontSize: '16px',
    lineHeight: 1.6,
    color: '#5c4e43'
  },
  container: {
    maxWidth: '1240px',
    margin: '0 auto',
    padding: '0 20px'
  },
  uploadCard: {
    background: 'rgba(255, 255, 255, 0.94)',
    borderRadius: '24px',
    padding: '28px',
    border: '1px solid #e6dac9',
    boxShadow: '0 20px 48px rgba(35, 26, 19, 0.08)'
  },
  uploadGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: '26px',
    alignItems: 'stretch'
  },
  dropzone: {
    minHeight: '300px',
    borderRadius: '18px',
    border: '2px dashed #b9a58f',
    background: '#fbf7f0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    overflow: 'hidden',
    padding: '12px'
  },
  uploadedThumb: {
    width: '100%',
    height: '100%',
    maxHeight: '340px',
    objectFit: 'cover',
    borderRadius: '12px'
  },
  dropPrompt: {
    textAlign: 'center',
    padding: '20px'
  },
  controlsCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    justifyContent: 'space-between'
  },
  label: {
    display: 'block',
    fontSize: '12px',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.8px',
    color: '#4f4338',
    marginBottom: '8px'
  },
  chipWrap: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  },
  chip: {
    padding: '7px 13px',
    borderRadius: '999px',
    border: '1px solid #d7c7b4',
    background: '#fff',
    color: '#3f352d',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer'
  },
  chipActive: {
    background: '#0e7a6d',
    borderColor: '#0e7a6d',
    color: '#ffffff'
  },
  textarea: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: '76px',
    padding: '11px 13px',
    borderRadius: '12px',
    border: '1px solid #d7c7b4',
    fontSize: '14px',
    fontFamily: 'inherit',
    resize: 'vertical'
  },
  errorBox: {
    background: '#ffe9e7',
    color: '#842b22',
    border: '1px solid #efb9b2',
    borderRadius: '10px',
    padding: '10px 12px',
    fontSize: '13.5px'
  },
  submitBtn: {
    padding: '14px 20px',
    borderRadius: '999px',
    border: 'none',
    background: 'linear-gradient(135deg, #0f8c7d, #0b6358 60%, #b86224)',
    color: '#ffffff',
    fontSize: '15.5px',
    fontWeight: 700,
    cursor: 'pointer',
    boxShadow: '0 14px 28px rgba(14, 122, 109, 0.25)'
  },
  resultsSection: {
    marginTop: '34px',
    display: 'flex',
    flexDirection: 'column',
    gap: '26px'
  },
  analysisCard: {
    background: '#fff',
    borderRadius: '20px',
    padding: '24px 28px',
    border: '1px solid #e6dac9'
  },
  analysisHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: '12px'
  },
  badge: {
    fontSize: '11px',
    fontWeight: 700,
    color: '#0e7a6d',
    letterSpacing: '1.2px',
    marginBottom: '4px'
  },
  sectionTitle: {
    margin: 0,
    fontSize: '24px',
    fontFamily: 'Playfair Display, serif',
    color: '#1b2b2f'
  },
  providerTag: {
    background: '#edf8f6',
    color: '#0e7a6d',
    padding: '5px 12px',
    borderRadius: '999px',
    fontSize: '12px',
    fontWeight: 700
  },
  summaryText: {
    margin: '12px 0 18px',
    fontSize: '15.5px',
    lineHeight: 1.6,
    color: '#3c322a'
  },
  analysisMetaGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '14px'
  },
  metaTile: {
    background: '#fbf7f0',
    borderRadius: '14px',
    padding: '14px 16px',
    border: '1px solid #ede2d4'
  },
  metaLabel: {
    fontSize: '11px',
    fontWeight: 700,
    textTransform: 'uppercase',
    color: '#7a6b5c',
    marginBottom: '6px'
  },
  metaValue: {
    fontSize: '13.5px',
    color: '#2d251e',
    lineHeight: 1.5
  },
  previewCard: {
    background: '#fff',
    borderRadius: '20px',
    padding: '24px 28px',
    border: '1px solid #e6dac9'
  },
  studioHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    flexWrap: 'wrap',
    gap: '14px',
    marginBottom: '20px'
  },
  modeTabs: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '8px'
  },
  modeBtn: {
    padding: '9px 14px',
    borderRadius: '999px',
    border: '1px solid #d7c7b4',
    background: '#fbf7f0',
    color: '#3c322a',
    fontSize: '13px',
    fontWeight: 700,
    cursor: 'pointer'
  },
  modeBtnActive: {
    background: '#1b2b2f',
    borderColor: '#1b2b2f',
    color: '#ffffff'
  },
  splitContainer: {
    position: 'relative',
    width: '100%',
    height: '460px',
    borderRadius: '18px',
    overflow: 'hidden',
    border: '1px solid #e4d7c7',
    cursor: 'ew-resize',
    userSelect: 'none',
    touchAction: 'none',
    background: '#1b2b2f'
  },
  splitBeforeWrap: {
    position: 'absolute',
    inset: 0,
    overflow: 'hidden'
  },
  splitImgFull: {
    width: '100%',
    height: '460px',
    objectFit: 'cover',
    display: 'block',
    pointerEvents: 'none'
  },
  splitDivider: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '3px',
    background: '#ffffff',
    boxShadow: '0 0 12px rgba(0,0,0,0.45)',
    transform: 'translateX(-50%)',
    zIndex: 5
  },
  splitHandle: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    width: '40px',
    height: '40px',
    borderRadius: '50%',
    background: '#0e7a6d',
    color: '#ffffff',
    border: '3px solid #ffffff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 800,
    fontSize: '15px',
    boxShadow: '0 6px 18px rgba(0,0,0,0.35)'
  },
  placerGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 2.2fr) minmax(260px, 1fr)',
    gap: '20px',
    alignItems: 'start'
  },
  placerCanvas: {
    position: 'relative',
    width: '100%',
    height: '460px',
    borderRadius: '18px',
    overflow: 'hidden',
    border: '1px solid #e4d7c7',
    background: '#192223',
    userSelect: 'none'
  },
  placerBaseImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
    pointerEvents: 'none'
  },
  layerTag: {
    position: 'absolute',
    bottom: '6px',
    left: '6px',
    right: '6px',
    background: 'rgba(15, 31, 32, 0.85)',
    color: '#fff',
    fontSize: '11px',
    fontWeight: 700,
    padding: '3px 7px',
    borderRadius: '6px',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis'
  },
  placerFooterRow: {
    marginTop: '12px',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px'
  },
  secondaryBtn: {
    padding: '9px 14px',
    borderRadius: '10px',
    border: '1px solid #d5c5b1',
    background: '#fff',
    color: '#1b2b2f',
    fontWeight: 700,
    fontSize: '13px',
    cursor: 'pointer'
  },
  downloadBtn: {
    padding: '9px 16px',
    borderRadius: '10px',
    border: 'none',
    background: '#0e7a6d',
    color: '#fff',
    fontWeight: 700,
    fontSize: '13px',
    cursor: 'pointer'
  },
  catalogDrawer: {
    marginTop: '14px',
    padding: '14px',
    borderRadius: '14px',
    background: '#fbf7f0',
    border: '1px solid #e6dac9'
  },
  drawerSearch: {
    padding: '7px 11px',
    borderRadius: '8px',
    border: '1px solid #d5c5b1',
    fontSize: '13px',
    minWidth: '210px'
  },
  drawerGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))',
    gap: '8px',
    maxHeight: '210px',
    overflowY: 'auto'
  },
  drawerItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px',
    borderRadius: '10px',
    border: '1px solid #e6dac9',
    background: '#fff',
    cursor: 'pointer'
  },
  drawerThumb: {
    width: '40px',
    height: '40px',
    borderRadius: '6px',
    objectFit: 'cover',
    flexShrink: 0
  },
  inspectorPanel: {
    background: '#fbf7f0',
    border: '1px solid #e6dac9',
    borderRadius: '18px',
    padding: '16px'
  },
  layerPill: {
    padding: '5px 10px',
    borderRadius: '999px',
    border: '1px solid #d5c5b1',
    background: '#fff',
    fontSize: '11.5px',
    fontWeight: 700,
    color: '#3c322a',
    cursor: 'pointer'
  },
  layerPillActive: {
    background: '#0e7a6d',
    borderColor: '#0e7a6d',
    color: '#fff'
  },
  subLabel: {
    fontSize: '11px',
    fontWeight: 700,
    textTransform: 'uppercase',
    color: '#6b5d52',
    marginBottom: '6px'
  },
  presetBtn: {
    padding: '7px 9px',
    borderRadius: '8px',
    border: '1px solid #d7c7b4',
    background: '#fff',
    color: '#1b2b2f',
    fontSize: '12px',
    fontWeight: 700,
    cursor: 'pointer'
  },
  rangeRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    fontSize: '12.5px',
    fontWeight: 600,
    color: '#3c322a'
  },
  removeLayerBtn: {
    marginTop: '4px',
    padding: '9px 12px',
    borderRadius: '8px',
    border: 'none',
    background: '#ffe5e5',
    color: '#9b2226',
    fontWeight: 700,
    fontSize: '12.5px',
    cursor: 'pointer'
  },
  compareGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
    gap: '20px'
  },
  compareBox: {
    position: 'relative',
    borderRadius: '16px',
    overflow: 'hidden',
    border: '1px solid #e4d7c7',
    background: '#f7f2ea'
  },
  compareLabel: {
    position: 'absolute',
    top: '12px',
    left: '12px',
    zIndex: 4,
    padding: '5px 12px',
    borderRadius: '999px',
    background: 'rgba(255,255,255,0.92)',
    color: '#1b2b2f',
    fontSize: '12px',
    fontWeight: 700
  },
  compareImg: {
    width: '100%',
    height: '340px',
    objectFit: 'cover',
    display: 'block'
  },
  moodboardWrap: {
    position: 'relative',
    height: '340px',
    overflow: 'hidden'
  },
  moodboardBase: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    filter: 'brightness(0.75) saturate(1.1)'
  },
  moodboardOverlay: {
    position: 'absolute',
    inset: 0,
    padding: '48px 16px 16px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-end',
    background: 'linear-gradient(180deg, transparent 20%, rgba(18,28,30,0.8) 100%)'
  },
  moodboardTitle: {
    color: '#fff',
    fontWeight: 700,
    fontSize: '13px',
    marginBottom: '10px'
  },
  moodboardItems: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '8px'
  },
  moodboardChip: {
    background: 'rgba(255,255,255,0.95)',
    borderRadius: '10px',
    padding: '6px',
    display: 'flex',
    alignItems: 'center',
    gap: '8px'
  },
  moodboardThumb: {
    width: '38px',
    height: '38px',
    borderRadius: '6px',
    objectFit: 'cover',
    flexShrink: 0
  },
  productsSection: {
    background: '#fff',
    borderRadius: '20px',
    padding: '24px 28px',
    border: '1px solid #e6dac9'
  },
  recHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '14px',
    marginBottom: '20px'
  },
  bundleBtn: {
    padding: '12px 18px',
    borderRadius: '999px',
    border: 'none',
    color: '#fff',
    fontWeight: 700,
    fontSize: '13.5px',
    cursor: 'pointer'
  },
  recGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: '20px'
  },
  recCard: {
    borderRadius: '16px',
    border: '1px solid #eae0d2',
    overflow: 'hidden',
    background: '#fffcf7',
    display: 'flex',
    flexDirection: 'column'
  },
  recImgLink: {
    display: 'block',
    height: '200px',
    background: '#f2ece2'
  },
  recImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover'
  },
  noImg: {
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '42px'
  },
  recBody: {
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    flex: 1
  },
  catLabel: {
    fontSize: '11px',
    fontWeight: 700,
    textTransform: 'uppercase',
    color: '#0e7a6d'
  },
  recName: {
    fontSize: '17px',
    fontWeight: 700,
    color: '#1b2b2f',
    textDecoration: 'none'
  },
  recPrice: {
    fontSize: '16px',
    fontWeight: 800,
    color: '#b86224'
  },
  recReason: {
    margin: 0,
    fontSize: '13.5px',
    lineHeight: 1.5,
    color: '#4c4036'
  },
  tipBox: {
    fontSize: '12.5px',
    background: '#f3fbf9',
    border: '1px solid #cdeae3',
    borderRadius: '10px',
    padding: '8px 10px',
    color: '#1b4741'
  },
  recActions: {
    marginTop: 'auto',
    paddingTop: '8px',
    display: 'flex',
    gap: '6px',
    flexWrap: 'wrap'
  },
  cartBtn: {
    flex: 1,
    padding: '9px 10px',
    borderRadius: '10px',
    border: 'none',
    color: '#fff',
    fontWeight: 700,
    fontSize: '12.5px',
    cursor: 'pointer'
  },
  placeBtn: {
    padding: '9px 10px',
    borderRadius: '10px',
    border: '1px solid #0e7a6d',
    background: '#edf8f6',
    color: '#0e7a6d',
    fontWeight: 700,
    fontSize: '12.5px',
    cursor: 'pointer'
  },
  viewBtn: {
    padding: '9px 12px',
    borderRadius: '10px',
    border: '1px solid #d5c5b1',
    color: '#1b2b2f',
    fontWeight: 700,
    fontSize: '12.5px',
    textDecoration: 'none'
  }
};

export default RoomStylist;
