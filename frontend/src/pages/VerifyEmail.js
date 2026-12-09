import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { resendVerification, verifyEmailToken } from '../services/api';

const VerifyEmail = () => {
  const { token } = useParams();
  const navigate = useNavigate();
  const { login } = useAuth();
  const [status, setStatus] = useState('verifying'); // verifying | success | error
  const [message, setMessage] = useState('Verifying your email address...');
  const [resendEmail, setResendEmail] = useState('');
  const [resendFeedback, setResendFeedback] = useState('');
  const [resending, setResending] = useState(false);

  useEffect(() => {
    let mounted = true;
    const runVerify = async () => {
      try {
        const res = await verifyEmailToken(token);
        if (!mounted) return;
        if (res.data?.success) {
          setStatus('success');
          setMessage(res.data.message || 'Email verified successfully!');
          if (res.data.user) {
            login(res.data.user);
          }
          setTimeout(() => navigate('/'), 2200);
        } else {
          setStatus('error');
          setMessage(res.data?.message || 'Verification failed.');
        }
      } catch (err) {
        if (!mounted) return;
        setStatus('error');
        setMessage(err.response?.data?.message || 'Verification link is invalid or expired.');
      }
    };
    runVerify();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleResend = async (e) => {
    e.preventDefault();
    if (!resendEmail.trim()) return;
    setResending(true);
    setResendFeedback('');
    try {
      const res = await resendVerification({ email: resendEmail.trim() });
      setResendFeedback(res.data?.message || 'New verification email sent!');
    } catch (err) {
      setResendFeedback(err.response?.data?.message || 'Unable to resend email.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <div style={{ fontSize: '42px', marginBottom: '12px' }}>
          {status === 'verifying' ? '⏳' : status === 'success' ? '✅' : '⚠️'}
        </div>
        <h2 style={styles.title}>
          {status === 'verifying'
            ? 'Verifying Email'
            : status === 'success'
            ? 'Email Verified!'
            : 'Verification Failed'}
        </h2>
        <p style={styles.msg}>{message}</p>

        {status === 'success' && (
          <Link to="/" style={styles.btn}>Continue Shopping</Link>
        )}

        {status === 'error' && (
          <form onSubmit={handleResend} style={styles.form}>
            <input
              type="email"
              value={resendEmail}
              onChange={(e) => setResendEmail(e.target.value)}
              placeholder="Enter your email to resend link"
              style={styles.input}
              required
            />
            <button type="submit" style={styles.btn} disabled={resending}>
              {resending ? 'Sending...' : 'Resend Verification Email'}
            </button>
            {resendFeedback && <p style={{ fontSize: '13px', color: '#0e7a6d', marginTop: '8px' }}>{resendFeedback}</p>}
          </form>
        )}
      </div>
    </div>
  );
};

const styles = {
  container: {
    minHeight: '75vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
    background: 'linear-gradient(170deg, #fffdf7 0%, #f3ebde 100%)'
  },
  card: {
    width: '100%',
    maxWidth: '440px',
    background: '#ffffff',
    borderRadius: '24px',
    padding: '38px 30px',
    textAlign: 'center',
    border: '1px solid #eadfce',
    boxShadow: '0 22px 48px rgba(31, 26, 22, 0.1)'
  },
  title: {
    margin: '0 0 10px',
    fontFamily: 'Playfair Display, serif',
    color: '#1b2b2f',
    fontSize: '28px'
  },
  msg: {
    color: '#5c4e43',
    fontSize: '15px',
    lineHeight: 1.55,
    marginBottom: '22px'
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px'
  },
  input: {
    padding: '12px 14px',
    borderRadius: '12px',
    border: '1px solid #dbc7b2',
    fontSize: '14px'
  },
  btn: {
    display: 'inline-block',
    padding: '12px 24px',
    borderRadius: '999px',
    border: 'none',
    background: '#0e7a6d',
    color: '#ffffff',
    fontWeight: 700,
    textDecoration: 'none',
    cursor: 'pointer',
    fontSize: '14px'
  }
};

export default VerifyEmail;
