const rateLimiter = ({ windowMs = 15 * 60 * 1000, max = 100, message = 'Too many requests, please try again later.' } = {}) => {
  const rateLimitStore = new Map();

  return (req, res, next) => {
    const forwarded = req.headers['x-forwarded-for'];
    const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
    const ip = forwardedIp || req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();

    const timestamps = (rateLimitStore.get(ip) || []).filter((ts) => now - ts < windowMs);

    if (timestamps.length >= max) {
      rateLimitStore.set(ip, timestamps);
      return res.status(429).json({ success: false, message });
    }

    timestamps.push(now);
    rateLimitStore.set(ip, timestamps);
    next();
  };
};

module.exports = rateLimiter;
