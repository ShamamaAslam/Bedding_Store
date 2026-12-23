import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { loginUser, resendVerification } from '../services/api';

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const { cartItems } = useCart();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const redirectParam = searchParams.get('redirect');
  const nextPath = redirectParam && redirectParam.startsWith('/') ? redirectParam : '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setUnverifiedEmail('');
    setLoading(true);

    try {
      const res = await loginUser({ email: email.trim(), password });
      if (res.data.success) {
        login(res.data.user);
        navigate(nextPath);
      } else {
        setError(res.data.message || 'Login failed');
      }
    } catch (err) {
      const errData = err.response?.data;
      if (errData?.emailNotVerified) {
        setUnverifiedEmail(errData.email || email);
      }
      setError(errData?.message || 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    const targetEmail = (unverifiedEmail || email).trim();
    if (!targetEmail) return;
    setResending(true);
    setInfoMsg('');
    try {
      const res = await resendVerification({ email: targetEmail });
      setError('');
      setInfoMsg(res.data?.message || 'Verification email sent! Please check your inbox.');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not resend verification email.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div style={styles.container}>
      <div style={styles.card} className="premium-glass premium-card">
        <div style={styles.badgeRow}>WAJAHAT FABRICS ACCOUNT</div>
        <h2 style={styles.title}>Welcome Back</h2>
        <p style={styles.subtitle}>Sign in to view saved wishlist, orders & express details</p>

        {(cartItems.length > 0 || nextPath === '/checkout') && (
          <div style={styles.guestBanner}>
            <div style={styles.guestText}>
              <strong>Want to order quickly?</strong>
              <span>No account or sign-in needed to place an order.</span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/checkout')}
              style={styles.guestBtn}
            >
              Continue as Guest →
            </button>
          </div>
        )}

        {error && (
          <div style={styles.error}>
            <div>{error}</div>
            {unverifiedEmail && (
              <button
                type="button"
                onClick={handleResendVerification}
                style={styles.resendBtn}
                disabled={resending}
              >
                {resending ? 'Sending verification link...' : 'Resend Verification Email'}
              </button>
            )}
          </div>
        )}

        {infoMsg && <div style={styles.successBox}>{infoMsg}</div>}

        <form onSubmit={handleSubmit} style={styles.form}>
          <div style={styles.inputGroup}>
            <label style={styles.label}>Email Address</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={styles.input}
              className="premium-input"
              placeholder="your@email.com"
              autoComplete="email"
              required
            />
          </div>

          <div style={styles.inputGroup}>
            <div style={styles.labelRow}>
              <label style={styles.label}>Password</label>
              <Link to="/forgotpassword" style={styles.forgotInline}>Forgot Password?</Link>
            </div>
            <div style={styles.passwordWrap}>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ ...styles.input, width: '100%', paddingRight: '46px', boxSizing: 'border-box' }}
                className="premium-input"
                placeholder="Enter your password"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                style={styles.eyeBtn}
              >
                {showPassword ? '🙈' : '👁️'}
              </button>
            </div>
          </div>

          <button type="submit" style={styles.button} className="premium-button" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div style={styles.dividerRow}>
          <span style={styles.dividerLine} />
          <span style={styles.dividerText}>OR</span>
          <span style={styles.dividerLine} />
        </div>

        <Link
          to={cartItems.length > 0 ? '/checkout' : '/products'}
          style={styles.altActionBtn}
        >
          {cartItems.length > 0 ? `Checkout as Guest (${cartItems.length} item${cartItems.length > 1 ? 's' : ''})` : 'Browse & Order Without Signing In'}
        </Link>

        <p style={styles.footer}>
          New to Wajahat Fabrics? <Link to="/register" style={styles.link}>Create an Account</Link>
        </p>
      </div>
    </div>
  );
};

const styles = {
  container: {
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: '84vh',
    background:
      'radial-gradient(circle at 16% 18%, rgba(14,122,109,0.22), transparent 34%), radial-gradient(circle at 86% 8%, rgba(217,92,65,0.2), transparent 36%), linear-gradient(170deg, #fffdf7 0%, #f3ebde 55%, #efe4d3 100%)',
    padding: '28px 16px'
  },
  card: {
    background: 'linear-gradient(180deg, rgba(255,255,255,0.96), rgba(255,250,242,0.92))',
    backdropFilter: 'blur(10px)',
    padding: '36px 32px',
    borderRadius: '26px',
    boxShadow: '0 28px 60px rgba(35, 26, 19, 0.14)',
    border: '1px solid rgba(214, 190, 165, 0.55)',
    width: '100%',
    maxWidth: '450px'
  },
  badgeRow: {
    textAlign: 'center',
    fontSize: '11px',
    fontWeight: 800,
    letterSpacing: '2px',
    color: '#0e7a6d',
    marginBottom: '6px'
  },
  title: {
    fontSize: 'clamp(28px, 4vw, 38px)',
    fontFamily: 'Playfair Display, serif',
    color: '#1b2b2f',
    margin: '0 0 6px',
    textAlign: 'center'
  },
  subtitle: {
    color: '#67584d',
    textAlign: 'center',
    margin: '0 0 22px',
    fontSize: '14px'
  },
  guestBanner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
    padding: '12px 14px',
    borderRadius: '14px',
    background: '#f2fbf8',
    border: '1px solid #bce4d8',
    marginBottom: '18px'
  },
  guestText: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    fontSize: '12.5px',
    color: '#1b473f',
    flex: '1 1 180px'
  },
  guestBtn: {
    background: '#0e7a6d',
    color: '#fff',
    border: 'none',
    padding: '9px 14px',
    borderRadius: '10px',
    fontSize: '13px',
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap'
  },
  error: {
    backgroundColor: '#ffe9e7',
    color: '#7c2e25',
    padding: '12px',
    borderRadius: '10px',
    border: '1px solid #efc5bf',
    marginBottom: '16px',
    fontSize: '14px'
  },
  successBox: {
    backgroundColor: '#e7f7ef',
    color: '#0e5a47',
    padding: '12px',
    borderRadius: '10px',
    border: '1px solid #b5e4ce',
    marginBottom: '16px',
    fontSize: '14px'
  },
  resendBtn: {
    marginTop: '10px',
    background: '#0e7a6d',
    color: '#fff',
    border: 'none',
    padding: '8px 14px',
    borderRadius: '8px',
    fontSize: '13px',
    fontWeight: 700,
    cursor: 'pointer'
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '18px'
  },
  inputGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '7px'
  },
  labelRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center'
  },
  label: {
    fontWeight: 700,
    color: '#473d36',
    fontSize: '12.5px',
    textTransform: 'uppercase',
    letterSpacing: '0.8px'
  },
  forgotInline: {
    fontSize: '12.5px',
    color: '#0e7a6d',
    fontWeight: 600,
    textDecoration: 'none'
  },
  passwordWrap: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center'
  },
  input: {
    padding: '12px 14px',
    border: '1px solid #dbc7b2',
    borderRadius: '12px',
    fontSize: '15px',
    outline: 'none',
    backgroundColor: 'rgba(255,255,255,0.95)',
    transition: 'border-color 0.3s, box-shadow 0.3s'
  },
  eyeBtn: {
    position: 'absolute',
    right: '12px',
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontSize: '16px',
    padding: '4px',
    lineHeight: 1
  },
  button: {
    background: 'linear-gradient(135deg, #0e7a6d, #0a564d)',
    color: 'white',
    border: 'none',
    padding: '13px',
    borderRadius: '12px',
    fontSize: '15.5px',
    fontWeight: 700,
    letterSpacing: '0.3px',
    cursor: 'pointer',
    marginTop: '4px',
    boxShadow: '0 14px 26px rgba(14, 122, 109, 0.24)'
  },
  dividerRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    margin: '18px 0 14px'
  },
  dividerLine: {
    flex: 1,
    height: '1px',
    background: '#e5d8c8'
  },
  dividerText: {
    fontSize: '11.5px',
    fontWeight: 700,
    color: '#8f7d6d'
  },
  altActionBtn: {
    display: 'block',
    textAlign: 'center',
    padding: '11px 14px',
    borderRadius: '12px',
    border: '1.5px solid #0e7a6d',
    color: '#0e7a6d',
    fontWeight: 700,
    fontSize: '14px',
    textDecoration: 'none',
    backgroundColor: '#f8fdfb'
  },
  footer: {
    textAlign: 'center',
    marginTop: '18px',
    marginBottom: 0,
    color: '#66564b',
    fontSize: '14px'
  },
  link: {
    color: '#0f6e62',
    fontWeight: 700,
    textDecoration: 'none'
  }
};

export default Login;
