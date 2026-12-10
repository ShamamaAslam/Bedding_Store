const User = require('../Models/User');
const Subscriber = require('../Models/Subscriber');
const sendEmail = require('../Utils/sendEmail');
const { buildOfferCampaignEmailHtml, buildWelcomeEmailHtml } = require('../Utils/sendEmail');

const getFrontendBaseUrl = () => {
  const raw = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',')[0].trim();
  return raw.replace(/\/$/, '');
};

const getBackendBaseUrl = (req) => {
  const configured = (process.env.BACKEND_URL || '').trim().replace(/\/$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
};

const subscribeNewsletter = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const name = String(req.body.name || '').trim();
    const source = String(req.body.source || 'footer').trim();

    if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const subscriber = await Subscriber.findOneAndUpdate(
      { email },
      { email, name, isSubscribed: true, source },
      { upsert: true, new: true }
    );

    await User.updateOne({ email }, { $set: { marketingOptIn: true } }).catch(() => {});

    const shopUrl = `${getFrontendBaseUrl()}/products`;
    sendEmail({
      email,
      subject: 'Welcome to Wajahat Fabrics VIP Offers!',
      message: `Thank you for subscribing to Wajahat Fabrics! Use code SAVE10 at ${shopUrl}.`,
      html: buildWelcomeEmailHtml({ name: name || 'Subscriber', shopUrl })
    }).catch((err) => console.warn('Newsletter welcome email failed:', err.message));

    res.status(201).json({
      success: true,
      message: 'Subscribed! Watch your inbox for exclusive offers and new arrivals.',
      subscriber
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const unsubscribeNewsletter = async (req, res) => {
  try {
    const email = String(req.query.email || req.body?.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).send('Email is required to unsubscribe.');
    }

    await Subscriber.updateOne({ email }, { $set: { isSubscribed: false } });
    await User.updateOne({ email }, { $set: { marketingOptIn: false } });

    res.send(`
      <html>
        <body style="font-family:Arial,sans-serif;background:#f7f2ea;padding:40px;text-align:center;">
          <div style="max-width:480px;margin:0 auto;background:#fff;padding:30px;border-radius:16px;border:1px solid #eadfce;">
            <h2 style="color:#0e7a6d;margin-top:0;">Unsubscribed</h2>
            <p>${email} has been unsubscribed from Wajahat Fabrics promotional emails.</p>
          </div>
        </body>
      </html>
    `);
  } catch (error) {
    res.status(500).send('Unable to process unsubscribe request.');
  }
};

const getAudienceStats = async (req, res) => {
  try {
    const [allOptedInUsers, verifiedOptedInUsers, activeSubscribers] = await Promise.all([
      User.find({ isActive: { $ne: false }, marketingOptIn: { $ne: false } })
        .select('name email isVerified createdAt')
        .sort('-createdAt')
        .lean(),
      User.find({ isVerified: true, isActive: { $ne: false }, marketingOptIn: { $ne: false } })
        .select('name email createdAt')
        .sort('-createdAt')
        .lean(),
      Subscriber.find({ isSubscribed: true }).select('name email source createdAt').sort('-createdAt').lean()
    ]);

    const combinedMap = new Map();
    for (const u of allOptedInUsers) {
      combinedMap.set(u.email, { email: u.email, name: u.name, type: u.isVerified ? 'verified_customer' : 'customer' });
    }
    for (const s of activeSubscribers) {
      if (!combinedMap.has(s.email)) {
        combinedMap.set(s.email, { email: s.email, name: s.name, type: 'subscriber' });
      }
    }

    res.json({
      success: true,
      counts: {
        allCustomers: allOptedInUsers.length,
        verifiedCustomers: verifiedOptedInUsers.length,
        newsletterSubscribers: activeSubscribers.length,
        totalUniqueAudience: combinedMap.size
      },
      subscribers: Array.from(combinedMap.values())
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const sendOfferCampaign = async (req, res) => {
  try {
    const {
      audience = 'all_active',
      testEmail = '',
      manualEmails = '',
      subject,
      headline,
      message,
      promoCode = '',
      discountText = '',
      ctaLabel = 'Shop Now',
      ctaPath = '/products'
    } = req.body || {};

    if (!subject || !message) {
      return res.status(400).json({ success: false, message: 'Subject and offer message are required.' });
    }

    let recipients = [];

    if (audience === 'test_email') {
      const clean = String(testEmail || '').trim().toLowerCase();
      if (!clean || !/^\S+@\S+\.\S+$/.test(clean)) {
        return res.status(400).json({ success: false, message: 'Valid test email is required.' });
      }
      recipients = [{ email: clean, name: 'Test Recipient' }];
    } else if (audience === 'manual_emails') {
      const parsed = String(manualEmails || '')
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => /^\S+@\S+\.\S+$/.test(e));
      recipients = Array.from(new Set(parsed)).map((email) => ({ email, name: 'Valued Customer' }));
    } else {
      const recipientMap = new Map();

      if (audience === 'all_active' || audience === 'all_opted_in' || audience === 'verified_customers') {
        const userFilter = {
          isActive: { $ne: false },
          marketingOptIn: { $ne: false },
          ...(audience === 'verified_customers' ? { isVerified: true } : {})
        };
        const users = await User.find(userFilter).select('email name').lean();
        for (const u of users) {
          recipientMap.set(u.email, { email: u.email, name: u.name || 'Valued Customer' });
        }
      }

      if (audience === 'all_active' || audience === 'all_opted_in' || audience === 'newsletter_subscribers') {
        const subs = await Subscriber.find({ isSubscribed: true }).select('email name').lean();
        for (const s of subs) {
          if (!recipientMap.has(s.email)) {
            recipientMap.set(s.email, { email: s.email, name: s.name || 'Valued Subscriber' });
          }
        }
      }

      recipients = Array.from(recipientMap.values());
    }

    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No opted-in recipients found for the selected audience. Try "All Active Customers & Subscribers" or "Send Single Test Email".'
      });
    }

    const frontendUrl = getFrontendBaseUrl();
    const backendUrl = getBackendBaseUrl(req);
    const cleanPath = String(ctaPath || '/products').startsWith('http')
      ? ctaPath
      : `${frontendUrl}${String(ctaPath || '/products').startsWith('/') ? '' : '/'}${ctaPath || 'products'}`;

    let sent = 0;
    const deliveredEmails = [];
    const failed = [];

    for (const recipient of recipients) {
      const unsubscribeUrl = `${backendUrl}/api/marketing/unsubscribe?email=${encodeURIComponent(recipient.email)}`;
      const html = buildOfferCampaignEmailHtml({
        headline: headline || subject,
        message,
        promoCode,
        discountText,
        ctaLabel,
        ctaUrl: cleanPath,
        unsubscribeUrl
      });

      try {
        await sendEmail({
          email: recipient.email,
          subject,
          message: `${headline || subject}\n\n${message}${promoCode ? `\n\nOffer Code: ${promoCode}` : ''}\n\nShop now: ${cleanPath}`,
          html
        });
        sent += 1;
        deliveredEmails.push(recipient.email);
      } catch (err) {
        failed.push({ email: recipient.email, error: err.message });
      }
    }

    res.json({
      success: sent > 0,
      message: sent > 0
        ? `Campaign sent: ${sent} delivered (${deliveredEmails.join(', ')})${failed.length ? `, ${failed.length} failed (${failed[0]?.error || ''})` : ''}.`
        : `Campaign failed to send (${failed[0]?.error || 'Check Brevo configuration in Diagnostics above'}).`,
      sent,
      deliveredEmails,
      failedCount: failed.length,
      failed: failed.slice(0, 10)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getEmailServiceStatus = async (req, res) => {
  const hasBrevoKey = Boolean((process.env.BREVO_API_KEY || '').trim());
  const senderEmail = (process.env.BREVO_SENDER_EMAIL || process.env.FROM_EMAIL || process.env.SMTP_EMAIL || '').trim();
  const senderName = (process.env.BREVO_SENDER_NAME || process.env.FROM_NAME || 'Wajahat Fabrics').trim();
  const hasSmtp = Boolean((process.env.SMTP_HOST || '').trim() && (process.env.SMTP_EMAIL || '').trim() && (process.env.SMTP_PASSWORD || '').trim());

  res.json({
    success: true,
    status: {
      provider: hasBrevoKey ? 'brevo-api' : (hasSmtp ? 'smtp' : 'none'),
      hasBrevoKey,
      hasSmtp,
      senderEmail,
      senderName,
      frontendUrl: getFrontendBaseUrl()
    }
  });
};

const sendTestEmail = async (req, res) => {
  try {
    const targetEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!targetEmail || !/^\S+@\S+\.\S+$/.test(targetEmail)) {
      return res.status(400).json({ success: false, message: 'Valid recipient email is required.' });
    }

    const result = await sendEmail({
      email: targetEmail,
      subject: 'Brevo Test Email — Wajahat Fabrics',
      message: 'Your Wajahat Fabrics email delivery is working properly!',
      html: buildOfferCampaignEmailHtml({
        headline: 'Email Delivery Connected!',
        message: 'Your Wajahat Fabrics store email configuration (verification + promotional campaigns) is working properly.',
        discountText: 'SYSTEM TEST',
        ctaLabel: 'Open Store',
        ctaUrl: getFrontendBaseUrl()
      })
    });

    res.json({
      success: true,
      message: `Test email sent successfully via ${result?.provider || 'email service'}!`,
      provider: result?.provider,
      messageId: result?.messageId
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to send test email.'
    });
  }
};

module.exports = {
  subscribeNewsletter,
  unsubscribeNewsletter,
  getAudienceStats,
  sendOfferCampaign,
  getEmailServiceStatus,
  sendTestEmail
};
