const express = require('express');
const { receiveWebhook } = require('../Controllers/WhatsappController');

const router = express.Router();

router.post('/', receiveWebhook);

module.exports = router;
