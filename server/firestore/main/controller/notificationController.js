const { getNotificationCollection } = require("../models/notificationModel");

const SELF_NOTIFICATION_ROLES = new Set(["student", "teacher"]);

const getOwnNotifications = async (req, res) => {
    try {
        const uid = req.user?.uid;
        const role = String(req.user?.role || "").toLowerCase();
        if (!uid || !SELF_NOTIFICATION_ROLES.has(role)) {
            return res.status(403).json({ error: "Notifications are unavailable for this account" });
        }

        const snapshot = await getNotificationCollection().doc(role).get();
        const notifications = snapshot.exists ? snapshot.data()?.[uid] || [] : [];
        return res.status(200).json({ notifications });
    } catch (error) {
        console.error("Error fetching own notifications:", error);
        return res.status(500).json({ error: "Internal Server Error" });
    }
};

const updateOwnNotificationReadStatus = async (req, res) => {
    try {
        const uid = req.user?.uid;
        const role = String(req.user?.role || "").toLowerCase();
        const { notifID, isRead = true } = req.body || {};
        if (!uid || !SELF_NOTIFICATION_ROLES.has(role)) {
            return res.status(403).json({ error: "Notifications are unavailable for this account" });
        }
        if (notifID !== undefined && (typeof notifID !== "string" || !notifID)) {
            return res.status(400).json({ error: "Invalid notification ID" });
        }
        if (typeof isRead !== "boolean") {
            return res.status(400).json({ error: "Invalid read status" });
        }

        const docRef = getNotificationCollection().doc(role);
        let updated;
        let found = true;
        const firestore = docRef.firestore || require("firebase-admin").firestore();
        await firestore.runTransaction(async (tx) => {
            const snapshot = await tx.get(docRef);
            const notifications = snapshot.exists ? snapshot.data()?.[uid] || [] : [];
            found = !notifID || notifications.some((item) => item.notifID === notifID);
            if (!found) return;
            updated = notifications.map((item) => !notifID || item.notifID === notifID ? { ...item, isRead } : item);
            tx.set(docRef, { [uid]: updated }, { merge: true });
        });
        if (!found) return res.status(404).json({ error: "Notification not found" });
        return res.status(200).json({ notifications: updated });
    } catch (error) {
        console.error("Error updating own notification:", error);
        return res.status(500).json({ error: "Internal Server Error" });
    }
};

const getGuidanceNotifications = async (_req, res) => {
    try {
        const types = ["request", "referral", "cases", "records"];
        const snapshots = await Promise.all(
            types.map((type) => getNotificationCollection().doc(type).get())
        );
        const notifications = snapshots.flatMap((snapshot, index) =>
            snapshot.exists
                ? (snapshot.get("data") || []).map((item) => ({
                    ...item,
                    collectionType: types[index],
                }))
                : []
        );
        return res.status(200).json({ notifications });
    } catch (error) {
        console.error("Error fetching guidance notifications:", error);
        return res.status(500).json({ error: "Internal Server Error" });
    }
};


module.exports = {
    getOwnNotifications,
    updateOwnNotificationReadStatus,
    getGuidanceNotifications,
}
