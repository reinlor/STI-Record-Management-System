const express = require('express');
const router = express.Router();
const { getGuidanceNotifications } = require('../controller/notificationController.js');

router.get('/guidance', getGuidanceNotifications);

module.exports = router;
