const express = require('express');
const router = express.Router();
const SupportTicket = require('../Models/SupportTicket');
const WhatsappSession = require('../Models/WhatsappSession');
const { adminProtect } = require('../Middleware/AdminMiddleware');
const { isConfigured, sendText, normalizePhone } = require('../Services/whatsappService');

const ALLOWED_STATUSES = new Set(['Open', 'In Progress', 'Resolved']);
const ALLOWED_SEVERITIES = new Set(['low', 'medium', 'high']);

const resumeSessionForTicket = async (ticket) => {
  if (!ticket) return false;
  const query = ticket.chatId
    ? { chatId: ticket.chatId }
    : { activeTicketId: ticket._id };
  const updated = await WhatsappSession.updateMany(query, {
    $set: {
      humanTakeover: false,
      humanTakeoverUntil: null,
      activeTicketId: null
    }
  });
  return (updated?.modifiedCount || 0) > 0;
};

// Admin: list support tickets + live summary counts
router.get('/admin/tickets', adminProtect, async (req, res) => {
  try {
    const statusFilter = String(req.query.status || '').trim();
    const filter = statusFilter && ALLOWED_STATUSES.has(statusFilter) ? { status: statusFilter } : {};

    const [tickets, openCount, inProgressCount, resolvedCount, pausedSessions] = await Promise.all([
      SupportTicket.find(filter)
        .populate('order', 'orderStatus totalAmount paymentStatus paymentMethod')
        .sort({ createdAt: -1 })
        .limit(200)
        .lean(),
      SupportTicket.countDocuments({ status: 'Open' }),
      SupportTicket.countDocuments({ status: 'In Progress' }),
      SupportTicket.countDocuments({ status: 'Resolved' }),
      WhatsappSession.find({
        humanTakeover: true,
        $or: [{ humanTakeoverUntil: null }, { humanTakeoverUntil: { $gt: new Date() } }]
      }).select('chatId activeTicketId humanTakeoverUntil').lean()
    ]);

    const pausedChatIds = new Set(pausedSessions.map((s) => s.chatId).filter(Boolean));
    const pausedTicketIds = new Set(pausedSessions.map((s) => s.activeTicketId ? String(s.activeTicketId) : '').filter(Boolean));

    const enriched = tickets.map((ticket) => ({
      ...ticket,
      isBotPaused: Boolean(
        (ticket.chatId && pausedChatIds.has(ticket.chatId)) ||
        pausedTicketIds.has(String(ticket._id))
      )
    }));

    res.json({
      success: true,
      tickets: enriched,
      counts: {
        open: openCount,
        inProgress: inProgressCount,
        resolved: resolvedCount,
        humanPausedCount: pausedSessions.length
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: update status / severity / admin notes (optionally resume bot on resolve)
router.patch('/admin/tickets/:id', adminProtect, async (req, res) => {
  try {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    const { status, severity, adminNotes, resumeBot } = req.body || {};
    if (status && ALLOWED_STATUSES.has(status)) {
      ticket.status = status;
      ticket.resolvedAt = status === 'Resolved' ? new Date() : null;
    }
    if (severity && ALLOWED_SEVERITIES.has(severity)) {
      ticket.severity = severity;
    }
    if (typeof adminNotes === 'string') {
      ticket.adminNotes = adminNotes.trim();
    }

    await ticket.save();

    let botResumed = false;
    if (resumeBot === true || ticket.status === 'Resolved') {
      botResumed = await resumeSessionForTicket(ticket);
    }

    res.json({
      success: true,
      message: `Ticket ${ticket.ticketNumber} updated${botResumed ? ' (AI bot resumed)' : ''}.`,
      ticket,
      botResumed
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: send a direct WhatsApp reply to the customer from Admin Panel
router.post('/admin/tickets/:id/reply-whatsapp', adminProtect, async (req, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) {
      return res.status(400).json({ success: false, message: 'Reply message is required.' });
    }

    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    const digits = normalizePhone(ticket.customerPhone || '');
    const targetChatId = ticket.chatId || (digits.length >= 10 ? `${digits}@c.us` : '');
    if (!targetChatId) {
      return res.status(400).json({ success: false, message: 'No WhatsApp chat or phone number linked to this ticket.' });
    }
    if (!isConfigured()) {
      return res.status(503).json({ success: false, message: 'WAHA WhatsApp gateway is not configured.' });
    }

    await sendText(targetChatId, `*Wajahat Fabrics Support (${ticket.ticketNumber}):*\n${message}`);

    ticket.followUps.push({ sender: 'admin', text: message, ts: new Date() });
    if (ticket.status === 'Open') ticket.status = 'In Progress';
    await ticket.save();

    // Sync into WhatsappSession history so AI has context once resumed
    await WhatsappSession.updateOne(
      { chatId: targetChatId },
      { $push: { history: { role: 'assistant', content: `[Support Agent] ${message}`, ts: new Date() } } }
    ).catch(() => {});

    res.json({ success: true, message: 'WhatsApp reply sent!', ticket });
  } catch (err) {
    res.status(500).json({ success: false, message: err.response?.data?.message || err.message });
  }
});

// Admin: resume AI bot for a paused customer chat
router.post('/admin/tickets/:id/resume-bot', adminProtect, async (req, res) => {
  try {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }

    await resumeSessionForTicket(ticket);

    if (req.body?.notifyCustomer && ticket.chatId && isConfigured()) {
      await sendText(
        ticket.chatId,
        `Ticket *${ticket.ticketNumber}* update: Hamara AI Shopping Assistant ab wapas active hai! Nayi shopping ya order help ke liye *MENU* likhein. 🛍️`
      ).catch(() => {});
    }

    res.json({ success: true, message: `AI bot resumed for ${ticket.ticketNumber}.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: delete a ticket
router.delete('/admin/tickets/:id', adminProtect, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByIdAndDelete(req.params.id);
    if (!ticket) {
      return res.status(404).json({ success: false, message: 'Ticket not found.' });
    }
    await resumeSessionForTicket(ticket);
    res.json({ success: true, message: `Ticket ${ticket.ticketNumber} deleted.` });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
