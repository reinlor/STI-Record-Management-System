const { admin } = require('./firebase');

const roleCache = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_ROLE_CACHE_ENTRIES = 5000;

function getCached(cache, key) {
    const entry = cache.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
        cache.delete(key);
        return null;
    }
    return entry.value;
}

function setCached(cache, key, value, ttl = CACHE_TTL_MS) {
    cache.set(key, { value, expiresAt: Date.now() + ttl });
    return value;
}

async function verifyToken(token, isSessionCookie) {
    return isSessionCookie
        ? await admin.auth().verifySessionCookie(token, true)
        : await admin.auth().verifyIdToken(token, true);
}

async function resolveRole(decoded) {
    const claimRole = decoded.role || decoded.customClaims?.role;
    if (claimRole) return claimRole;

    const cachedRole = getCached(roleCache, decoded.uid);
    if (cachedRole) return cachedRole;

    const snapshot = await admin.firestore().collection('users').doc(decoded.uid).get();
    const role = snapshot.exists ? snapshot.data().role : undefined;
    if (role) {
        if (roleCache.size >= MAX_ROLE_CACHE_ENTRIES && !roleCache.has(decoded.uid)) {
            const oldestKey = roleCache.keys().next().value;
            if (oldestKey !== undefined) roleCache.delete(oldestKey);
        }
        setCached(roleCache, decoded.uid, role);
    }
    return role;
}

module.exports = async function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader && /^Bearer\s+\S+$/i.test(authHeader)
        ? authHeader.replace(/^Bearer\s+/i, '')
        : null;
    const sessionCookie = req.cookies && (req.cookies.__session || req.cookies.session);

    if (!bearerToken && !sessionCookie) {
        return res.status(401).json({ error: 'Authentication required', status: 401 });
    }

    let decoded;
    try {
        decoded = await verifyToken(bearerToken || sessionCookie, !bearerToken);
    } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
            console.warn('Auth verification failed:', error.code || error.message);
        }
        return res.status(401).json({ error: 'Authentication required', status: 401 });
    }

    try {
        const role = await resolveRole(decoded);
        req.user = { ...decoded, role };
        return next();
    } catch (error) {
        if (process.env.NODE_ENV !== 'production') {
            console.warn('Role resolution failed:', error.code || error.message);
        }
        return res.status(503).json({ error: 'Unable to verify user permissions', status: 503 });
    }
};

module.exports.clearAuthCache = () => {
    roleCache.clear();
};
module.exports.invalidateUserRoleCache = (uid) => {
    if (uid) roleCache.delete(uid);
};
