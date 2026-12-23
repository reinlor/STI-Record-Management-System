const express = require('express');
const {
    getOwnNotifications,
    updateOwnNotificationReadStatus,
} = require('../controller/notificationController.js');

const router = express.Router();

router.get('/', getOwnNotifications);
router.put('/read', updateOwnNotificationReadStatus);

module.exports = router;
