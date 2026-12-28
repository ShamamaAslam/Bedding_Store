const express = require('express');
const router = express.Router();
const rateLimiter = require('../Middleware/rateLimiter');
const sendEmail = require('../Utils/sendEmail');
const { createSupportTicket } = require('../Services/supportService');

const contactLimiter = rateLimiter({ windowMs: 15 * 60 * 1000, max: 5, message: 'Too many messages sent. Please wait 15 minutes before trying again.' });

router.post('/', contactLimiter, async (req, res) => {
  try {
    const { name, email, subject, message, phone, orderId } = req.body;

    if (!name || !email || !subject || !message) {
      return res.status(400).json({ success: false, message: 'All fields are required.' });
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
    }

    // Persist every contact/complaint submission in MongoDB and alert owner on WhatsApp + email
    const ticket = await createSupportTicket({
      source: 'contact_form',
      customerName: name,
      customerPhone: phone || '',
      customerEmail: email,
      orderId: orderId || '',
      subject,
      message
    });

    // Send acknowledgement to customer (non-blocking if mail provider fails)
    sendEmail({
      email,
      subject: `We received your message (${ticket.ticketNumber}) — Wajahat Fabrics`,
      message: `Dear ${name},\n\nThank you for reaching out to Wajahat Fabrics. We have logged your request as Ticket ${ticket.ticketNumber} and our team will get back to you within 24 hours.\n\nYour message:\n"${message}"\n\nBest Regards,\nWajahat Fabrics Team\n+92 327 6354709`
    }).catch((err) => {
      console.warn('Contact acknowledgement email failed:', err.message);
    });

    res.json({
      success: true,
      ticketNumber: ticket.ticketNumber,
      message: `Your message has been received! Ticket ID: ${ticket.ticketNumber}`
    });
  } catch (error) {
    console.error('Contact form error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to send message. Please try again or call +92 327 6354709.' });
  }
});

module.exports = router;
