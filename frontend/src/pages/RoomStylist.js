import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { analyzeRoomPhoto, getRoomStylistConfig } from '../services/api';
import { useCart } from '../context/CartContext';
import { getProductImage } from '../utils/productImage';
import { getEffectivePrice } from '../utils/pricing';

const DEFAULT_ROOM_TYPES = ['Auto-detect', 'Bedroom', 'Living Room', 'Guest Room', 'Lounge', 'Prayer Corner'];
const DEFAULT_STYLE_PRESETS = ['Luxury Modern', 'Warm Neutral', 'Royal Classic', 'Minimalist Cozy', 'Soft Pastel'];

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
  const [demoImgFailed, setDemoImgFailed] = useState(false);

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

  const demoSrc = result?.demoPreview?.imageDataUrl || (!demoImgFailed ? result?.demoPreview?.fallbackRemoteUrl : '');

  return (
    <div style={styles.page}>
      <div style={styles.hero}>
        <span style={styles.kicker}>FREE AI INTERIOR TEXTILE STYLIST</span>
        <h1 style={styles.title}>Upload Your Room, See the Makeover</h1>
        <p style={styles.subtitle}>
          Upload a photo of your bedroom, lounge, or home space. Our AI inspects your colors and lighting,
          recommends real Wajahat Fabrics products from our catalog, and renders a styled demo preview.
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
                  <div style={{ fontSize: '42px', marginBottom: '10px' }}>🏠</div>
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
                {loading ? '✨ Analyzing Room & Generating Demo Preview...' : '✨ Style My Room & Generate Demo'}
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

            {/* Before & Demo Preview Comparison */}
            <div style={styles.previewCard}>
              <h2 style={styles.sectionTitle}>Before vs. Styled Demo Preview</h2>
              <p style={{ margin: '4px 0 18px', color: '#63564b', fontSize: '14px' }}>
                Visual demonstration showing how the recommended Wajahat Fabrics pieces elevate your room.
              </p>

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
            </div>

            {/* Platform Products Recommended */}
            <div style={styles.productsSection}>
              <h2 style={styles.sectionTitle}>Recommended From Wajahat Fabrics ({result.recommendations?.length || 0})</h2>
              <p style={{ margin: '4px 0 20px', color: '#63564b', fontSize: '14px' }}>
                Every item below is directly from our live store catalog—ready to view or add to your cart.
              </p>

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
                            {isAdded ? '✓ Added to Cart' : 'Add to Cart'}
                          </button>
                          <Link to={`/products/${p.slug || p._id}`} style={styles.viewBtn}>
                            View Item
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
    maxWidth: '820px',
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
    maxWidth: '1220px',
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
    zIndex: 2,
    padding: '5px 12px',
    borderRadius: '999px',
    background: 'rgba(255,255,255,0.92)',
    color: '#1b2b2f',
    fontSize: '12px',
    fontWeight: 700
  },
  compareImg: {
    width: '100%',
    height: '320px',
    objectFit: 'cover',
    display: 'block'
  },
  moodboardWrap: {
    position: 'relative',
    height: '320px',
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
    gap: '8px'
  },
  cartBtn: {
    flex: 1,
    padding: '10px 12px',
    borderRadius: '10px',
    border: 'none',
    color: '#fff',
    fontWeight: 700,
    fontSize: '13px',
    cursor: 'pointer'
  },
  viewBtn: {
    padding: '10px 14px',
    borderRadius: '10px',
    border: '1px solid #d5c5b1',
    color: '#1b2b2f',
    fontWeight: 700,
    fontSize: '13px',
    textDecoration: 'none'
  }
};

export default RoomStylist;
