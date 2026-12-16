const axios = require('axios');
const nodemailer = require('nodemailer');

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const getSenderConfig = () => {
  const email = (process.env.BREVO_SENDER_EMAIL || process.env.FROM_EMAIL || process.env.SMTP_EMAIL || '').trim();
  const name = (process.env.BREVO_SENDER_NAME || process.env.FROM_NAME || 'Wajahat Fabrics').trim();
  return { email, name };
};

const sendViaBrevoSmtp = async ({ to, subject, text, html, replyTo, pass }) => {
  const sender = getSenderConfig();
  const smtpUser = (process.env.BREVO_SMTP_LOGIN || sender.email || '').trim();
  if (!smtpUser || !pass) {
    throw new Error('BREVO_SENDER_EMAIL (or BREVO_SMTP_LOGIN) is required for Brevo SMTP.');
  }

  const transporter = nodemailer.createTransport({
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    auth: { user: smtpUser, pass }
  });

  const info = await transporter.sendMail({
    from: `${sender.name} <${sender.email || smtpUser}>`,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    text,
    html,
    replyTo
  });

  return { provider: 'brevo-smtp', messageId: info.messageId };
};

const sendViaBrevoApi = async ({ to, subject, text, html, replyTo }) => {
  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  if (!apiKey) return null;

  // If the user pasted a Brevo SMTP key (xsmtpsib-...) into BREVO_API_KEY, route via Brevo SMTP relay automatically
  if (apiKey.startsWith('xsmtpsib-')) {
    return await sendViaBrevoSmtp({ to, subject, text, html, replyTo, pass: apiKey });
  }

  const sender = getSenderConfig();
  if (!sender.email) {
    throw new Error('BREVO_SENDER_EMAIL or FROM_EMAIL is required to send via Brevo.');
  }

  const recipients = (Array.isArray(to) ? to : [to])
    .filter(Boolean)
    .map((entry) => (typeof entry === 'string' ? { email: entry.trim() } : entry));

  const payload = {
    sender: { name: sender.name, email: sender.email },
    to: recipients,
    subject,
    htmlContent: html || `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap;">${escapeHtml(text || '')}</pre>`
  };

  if (text && String(text).trim()) {
    payload.textContent = String(text);
  }

  if (replyTo) {
    payload.replyTo = typeof replyTo === 'string' ? { email: replyTo } : replyTo;
  }

  const response = await axios.post('https://api.brevo.com/v3/smtp/email', payload, {
    headers: {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json'
    },
    timeout: 15000
  });

  return { provider: 'brevo-api', messageId: response.data?.messageId };
};

const sendViaSmtp = async ({ to, subject, text, html, replyTo }) => {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_EMAIL || '').trim();
  const pass = (process.env.SMTP_PASSWORD || '').trim();

  if (!host || !user || !pass) {
    throw new Error('Neither BREVO_API_KEY nor SMTP credentials are configured.');
  }

  const sender = getSenderConfig();
  const port = Number(process.env.SMTP_PORT || 587);

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass }
  });

  const info = await transporter.sendMail({
    from: `${sender.name} <${sender.email || user}>`,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    text,
    html,
    replyTo
  });

  return { provider: 'smtp', messageId: info.messageId };
};

const sendEmail = async (options) => {
  const to = options.email || options.to;
  const subject = options.subject;
  const text = options.message || options.text || '';
  const html = options.html || '';
  const replyTo = options.replyTo;

  if (process.env.BREVO_API_KEY && process.env.BREVO_API_KEY.trim()) {
    try {
      const res = await sendViaBrevoApi({ to, subject, text, html, replyTo });
      console.log('Brevo API email sent:', res.messageId);
      return res;
    } catch (brevoErr) {
      const detail = brevoErr.response?.data ? JSON.stringify(brevoErr.response.data) : brevoErr.message;
      console.warn('Brevo API failed, checking SMTP fallback:', detail);
      if (process.env.SMTP_HOST && process.env.SMTP_EMAIL && process.env.SMTP_PASSWORD) {
        return await sendViaSmtp({ to, subject, text, html, replyTo });
      }
      throw new Error(`Brevo email failed: ${detail}`);
    }
  }

  const smtpRes = await sendViaSmtp({ to, subject, text, html, replyTo });
  console.log('SMTP email sent:', smtpRes.messageId);
  return smtpRes;
};

const wrapBrandedHtml = ({ preheader = '', heading, bodyHtml, footerNote = '' }) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background:#f7f2ea;font-family:'Segoe UI',Arial,sans-serif;color:#1f1a16;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ea;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #eadfce;box-shadow:0 12px 32px rgba(31,26,22,0.08);">
          <tr>
            <td style="background:linear-gradient(135deg,#0f3f3a 0%,#0e7a6d 100%);padding:26px 32px;text-align:center;">
              <div style="font-size:11px;letter-spacing:2.4px;text-transform:uppercase;color:#d8efe9;font-weight:700;">Wajahat Fabrics & Bedding Store</div>
              <h1 style="margin:8px 0 0;font-size:24px;line-height:1.25;color:#ffffff;font-family:Georgia,serif;">${escapeHtml(heading)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:30px 32px;font-size:15px;line-height:1.65;color:#2e2620;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#fbf8f3;padding:18px 32px;border-top:1px solid #efe6d8;font-size:12px;color:#7a6f64;text-align:center;">
              <div>Wajahat Fabrics • Plot 23-C, Sector G, LDA Scheme, Lahore • +92 327 6354709</div>
              ${footerNote ? `<div style="margin-top:8px;">${footerNote}</div>` : ''}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

const buildVerificationEmailHtml = ({ name, verifyUrl }) =>
  wrapBrandedHtml({
    preheader: 'Verify your email address to activate your Wajahat Fabrics account.',
    heading: 'Verify Your Email Address',
    bodyHtml: `
      <p style="margin-top:0;">Assalam-o-Alaikum <strong>${escapeHtml(name || 'Valued Customer')}</strong>,</p>
      <p>Thank you for joining <strong>Wajahat Fabrics & Bedding Store</strong>. Please confirm your email address to activate your account, track orders, and unlock exclusive member offers.</p>
      <div style="text-align:center;margin:28px 0;">
        <a href="${escapeHtml(verifyUrl)}" style="display:inline-block;padding:14px 28px;background:#0e7a6d;color:#ffffff;text-decoration:none;font-weight:700;border-radius:10px;font-size:15px;">
          Verify Email Now
        </a>
      </div>
      <p style="font-size:13px;color:#6e6257;">Or copy and paste this link in your browser:</p>
      <p style="font-size:12px;word-break:break-all;background:#f7f2ea;padding:10px 12px;border-radius:8px;color:#0e7a6d;">${escapeHtml(verifyUrl)}</p>
      <p style="font-size:13px;color:#6e6257;margin-bottom:0;">This link expires in 24 hours. If you didn't create this account, you can safely ignore this email.</p>
    `
  });

const buildWelcomeEmailHtml = ({ name, shopUrl }) =>
  wrapBrandedHtml({
    preheader: 'Your Wajahat Fabrics account is verified! Enjoy SAVE10 on your next order.',
    heading: 'Welcome to Wajahat Fabrics',
    bodyHtml: `
      <p style="margin-top:0;">Hi <strong>${escapeHtml(name || 'Friend')}</strong>,</p>
      <p>Your email is now verified and your account is ready! Explore luxury bedsheets, velvet curtains, comforters, and home textiles crafted for modern homes.</p>
      <div style="background:#f3fbf9;border:1px dashed #0e7a6d;border-radius:12px;padding:16px;text-align:center;margin:22px 0;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:1.4px;color:#0e7a6d;font-weight:700;">Welcome Gift</div>
        <div style="font-size:22px;font-weight:800;color:#143e39;margin:4px 0;">SAVE10</div>
        <div style="font-size:13px;color:#4f5f5c;">Use this code at checkout for special savings.</div>
      </div>
      <div style="text-align:center;margin:24px 0 8px;">
        <a href="${escapeHtml(shopUrl)}" style="display:inline-block;padding:13px 26px;background:#1f1a16;color:#ffffff;text-decoration:none;font-weight:700;border-radius:10px;">Browse Collection</a>
      </div>
    `
  });

const buildPasswordResetEmailHtml = ({ name, resetUrl }) =>
  wrapBrandedHtml({
    preheader: 'Reset your Wajahat Fabrics account password.',
    heading: 'Reset Your Password',
    bodyHtml: `
      <p style="margin-top:0;">Hi <strong>${escapeHtml(name || 'Customer')}</strong>,</p>
      <p>We received a request to reset your password. Click the button below to choose a new password:</p>
      <div style="text-align:center;margin:26px 0;">
        <a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:13px 26px;background:#0e7a6d;color:#ffffff;text-decoration:none;font-weight:700;border-radius:10px;">Reset Password</a>
      </div>
      <p style="font-size:12px;word-break:break-all;background:#f7f2ea;padding:10px 12px;border-radius:8px;color:#0e7a6d;">${escapeHtml(resetUrl)}</p>
      <p style="font-size:13px;color:#6e6257;margin-bottom:0;">This link is valid for 10 minutes. If you didn't request this, ignore this email.</p>
    `
  });

const buildOfferCampaignEmailHtml = ({
  headline,
  message,
  promoCode = '',
  discountText = '',
  ctaLabel = 'Shop Now',
  ctaUrl = '',
  unsubscribeUrl = ''
}) =>
  wrapBrandedHtml({
    preheader: discountText || headline,
    heading: headline || 'Special Offer from Wajahat Fabrics',
    bodyHtml: `
      ${discountText ? `<div style="display:inline-block;background:#fff1eb;color:#c24124;padding:6px 12px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:14px;">${escapeHtml(discountText)}</div>` : ''}
      <div style="white-space:pre-line;font-size:15px;line-height:1.7;color:#2e2620;">${escapeHtml(message)}</div>
      ${promoCode ? `
      <div style="background:#f3fbf9;border:1px dashed #0e7a6d;border-radius:12px;padding:16px;text-align:center;margin:22px 0;">
        <div style="font-size:12px;text-transform:uppercase;letter-spacing:1.4px;color:#0e7a6d;font-weight:700;">Exclusive Offer Code</div>
        <div style="font-size:24px;font-weight:800;color:#143e39;margin:6px 0;letter-spacing:1.5px;">${escapeHtml(promoCode)}</div>
      </div>` : ''}
      ${ctaUrl ? `
      <div style="text-align:center;margin:26px 0 6px;">
        <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:14px 28px;background:#0e7a6d;color:#ffffff;text-decoration:none;font-weight:700;border-radius:10px;">${escapeHtml(ctaLabel || 'Shop Offer')}</a>
      </div>` : ''}
    `,
    footerNote: unsubscribeUrl
      ? `Don't want offer emails? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0e7a6d;">Unsubscribe here</a>.`
      : ''
  });

module.exports = sendEmail;
module.exports.sendEmail = sendEmail;
module.exports.buildVerificationEmailHtml = buildVerificationEmailHtml;
module.exports.buildWelcomeEmailHtml = buildWelcomeEmailHtml;
module.exports.buildPasswordResetEmailHtml = buildPasswordResetEmailHtml;
module.exports.buildOfferCampaignEmailHtml = buildOfferCampaignEmailHtml;
