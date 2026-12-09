import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAdminAuth } from '../context/AdminAuthContext';
import { adminLoginRequest } from '../services/adminApi';

const AdminLogin = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { admin, loginAdmin } = useAdminAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (admin?.token) {
      navigate('/admin', { replace: true });
    }
  }, [admin, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await adminLoginRequest({ username: username.trim(), password });
      if (res.data?.success && res.data?.admin) {
        loginAdmin(res.data.admin);
        navigate('/admin', { replace: true });
      } else {
        setError(res.data?.message || 'Admin login failed.');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to verify admin credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.card}>
        <div style={styles.badge}>SECURE ADMIN PORTAL</div>
        <h1 style={styles.title}>Wajahat Fabrics Admin</h1>
        <p style={styles.subtitle}>
          Isolated store management console. Sign in with your administrator username and password.
        </p>

        {error && <div style={styles.error}>{error}</div>}

        <form onSubmit={handleSubmit} style={styles.form} autoComplete="off">
          <div style={styles.field}>
            <label style={styles.label}>Admin Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Enter admin username"
              style={styles.input}
              autoComplete="username"
              required
            />
          </div>

          <div style={{ ...styles.field, position: 'relative' }}>
            <label style={styles.label}>Password</label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              style={{ ...styles.input, paddingRight: '46px' }}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              style={styles.eyeBtn}
              aria-label="Toggle password visibility"
            >
              {showPassword ? '🙈' : '👁️'}
            </button>
          </div>

          <button type="submit" style={styles.submitBtn} disabled={loading}>
            {loading ? 'Authenticating...' : 'Sign In to Admin Console'}
          </button>
        </form>

        <div style={styles.securityNote}>
          Protected by rate-limiting, 5-attempt account lockout, and isolated admin session tokens.
        </div>
      </div>
    </div>
  );
};

const styles = {
  page: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    background: 'radial-gradient(circle at 20% 20%, rgba(14,122,109,0.28), transparent 42%), radial-gradient(circle at 80% 80%, rgba(184,147,109,0.18), transparent 45%), #0c1415'
  },
  card: {
    width: '100%',
    maxWidth: '430px',
    background: 'rgba(18, 28, 30, 0.94)',
    border: '1px solid rgba(255, 255, 255, 0.12)',
    borderRadius: '22px',
    padding: '38px 32px',
    boxShadow: '0 28px 64px rgba(0, 0, 0, 0.48)',
    color: '#f5f1ea'
  },
  badge: {
    display: 'inline-block',
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '1.6px',
    padding: '5px 10px',
    borderRadius: '999px',
    background: 'rgba(14, 122, 109, 0.25)',
    border: '1px solid rgba(74, 210, 191, 0.35)',
    color: '#7fe3d4',
    marginBottom: '12px'
  },
  title: {
    margin: '0 0 6px',
    fontSize: '28px',
    fontFamily: 'Playfair Display, serif',
    color: '#ffffff'
  },
  subtitle: {
    margin: '0 0 24px',
    fontSize: '13.5px',
    lineHeight: 1.5,
    color: '#b4c0be'
  },
  error: {
    background: 'rgba(231, 76, 60, 0.16)',
    border: '1px solid rgba(231, 76, 60, 0.45)',
    color: '#ffb4ac',
    padding: '11px 14px',
    borderRadius: '10px',
    fontSize: '13px',
    marginBottom: '18px'
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px'
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: '7px'
  },
  label: {
    fontSize: '12.5px',
    fontWeight: 600,
    color: '#d8e0de'
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px',
    borderRadius: '10px',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    background: 'rgba(255, 255, 255, 0.06)',
    color: '#ffffff',
    fontSize: '14px',
    outline: 'none'
  },
  eyeBtn: {
    position: 'absolute',
    right: '12px',
    top: '34px',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontSize: '16px'
  },
  submitBtn: {
    marginTop: '8px',
    padding: '13px 18px',
    borderRadius: '10px',
    border: 'none',
    background: 'linear-gradient(135deg, #0e7a6d, #119988)',
    color: '#ffffff',
    fontSize: '15px',
    fontWeight: 700,
    cursor: 'pointer'
  },
  securityNote: {
    marginTop: '20px',
    paddingTop: '16px',
    borderTop: '1px solid rgba(255, 255, 255, 0.08)',
    fontSize: '11.5px',
    color: '#8fa09d',
    textAlign: 'center',
    lineHeight: 1.45
  }
};

export default AdminLogin;
