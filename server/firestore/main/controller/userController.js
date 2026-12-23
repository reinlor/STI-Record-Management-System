const { getUserCollection } = require("../models/userModel.js");
const { admin } = require("../../../firebase");
const myAdmin = require("firebase-admin");
const { sendPasswordResetEmail } = require("../../../modules/email/emailController");
const { createPasswordResetHandler } = require("../../../modules/email/passwordReset");
const { canAssignRole, pickEditableUserFields } = require("../../../middleware/securityPolicy");
const { invalidateUserRoleCache } = require("../../../authentication");

const addAuditLog = async (processedBy, uid, position, action) => {
  try {
    await myAdmin.firestore().collection("auditLog").add({
      name: processedBy,
      employeeID: uid,
      role: position,
      action: action,
      date: myAdmin.firestore.FieldValue.serverTimestamp()
    });
  } catch (error) {
    console.error("Error adding audit log:", { name: error?.name, code: error?.code });
  }
};

async function safeRevokeRefreshTokens(uid) {
  if (!uid) return;
  try {
    const auth = admin.auth();
    if (typeof auth?.revokeRefreshTokens === "function") {
      await auth.revokeRefreshTokens(uid);
    }
  } catch (error) {
    console.error("Failed to revoke refresh tokens:", {
      name: error?.name,
      code: error?.code,
    });
  }
}

// Controller Function to retrieve all users
const getUsers = async (req, res) => {
  try {
    const snapshot = await getUserCollection().get();

    const users = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));

    res.status(200).send(users);
  } catch (error) {
    res.status(500).send({ error: "Failed to fetch users" });
  }
};

// Controller function for retrieving teacher data by ID
const getUserByID = async (req, res) => {
  try {
    const id = req.params.uid || req.params.id;
    const userRef = getUserCollection().doc(id);
    const doc = await userRef.get();

    if (!doc.exists) {
      return res.status(404).json({
        error: "Teacher not found"
      });
    }

    res.status(200).json({
      id: doc.id,
      ...doc.data()
    });
  } catch (error) {
    res.status(500).json({
      error: error.message
    })
  }
}

// Controller Function to create user
const addUser = async (req, res) => {
  try {
    const {
      displayName, email, password, role, uid,
      } = req.body;

    if (!uid || !email || !password) {
      return res.status(400).json({ error: "Missing required fields: uid, email, and password." });
    }
    if (!canAssignRole(req.user.role, role)) {
      if (["Admin", "Super Admin"].includes(role) && req.user.role !== "Super Admin") {
        return res.status(403).json({ error: "Only a Super Admin may assign privileged roles" });
      }
      return res.status(400).json({ error: "Invalid role" });
    }

    invalidateUserRoleCache(uid);

    const userRecord = await admin.auth().createUser({
      uid: uid,
      email: email,
      password: password,
      displayName: displayName,
    });

    const accountID = userRecord.uid;

    if (!accountID) {
      return res
        .status(400)
        .json({ error: "Failed to create user in Firebase Auth" });
    }

    await getUserCollection()
      .doc(accountID)
      .set({
        uid: accountID,
        displayName: displayName,
        email: email,
        role: role,
      });

    res.status(201).json({
      message: "User registered successfully",
      uid: accountID,
    });

    // Audit Log
    await addAuditLog(req.user.name || req.user.email || req.user.uid, req.user.uid, req.user.role, "Added a new user");
  } catch (error) {
    console.error("Registration error:", error);
    res.status(500).json({ error: error.message });
  }
};

// Controller Function to update user
const updateUser = async (req, res) => {
  try {
    const { uid } = req.params;
    const updates = pickEditableUserFields(req.body);
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "role") && req.user.role !== "Super Admin") {
      return res.status(403).json({ error: "Only a Super Admin may change roles" });
    }
    if (updates.role && !canAssignRole(req.user.role, updates.role)) return res.status(400).json({ error: "Invalid role" });
    let message = `Updated a user with an ID of ${uid}`;

    if (!updates || Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No update data provided" });
    }
    const studentRef = getUserCollection().doc(uid);
    const doc = await studentRef.get();
    if (!doc.exists) return res.status(404).json({ error: "Student not found" });
    const priorData = doc.data() || {};
    if (Object.prototype.hasOwnProperty.call(updates, "email") && !canAssignRole(req.user.role, priorData.role)) {
      return res.status(403).json({ error: "Only a Super Admin may change this user's email" });
    }
    invalidateUserRoleCache(uid);

    const authUpdates = {};
    if (Object.prototype.hasOwnProperty.call(updates, "isArchived")) authUpdates.disabled = Boolean(updates.isArchived);
    if (updates.displayName) authUpdates.displayName = updates.displayName;
    if (updates.email) authUpdates.email = updates.email;
    let authUpdated = false;
    const previousAuth = {};
    if (Object.keys(authUpdates).length) {
      const authUser = typeof admin.auth().getUser === "function" ? await admin.auth().getUser(uid) : priorData;
      for (const key of Object.keys(authUpdates)) previousAuth[key] = authUser[key];
      await admin.auth().updateUser(uid, authUpdates);
      authUpdated = true;
    }
    if (updates.isArchived) message += " (Archived)";

    const previousRole = doc.data()?.role;
    try {
      await studentRef.set(updates, { merge: true });
    } catch (writeError) {
      if (authUpdated) {
        try {
          const rollback = Object.fromEntries(Object.entries(previousAuth).filter(([, value]) => value !== undefined));
          await admin.auth().updateUser(uid, rollback);
        } catch (rollbackError) {
          console.error("Auth rollback failed", { uid, code: rollbackError?.code, step: "restore-auth-after-firestore-failure" });
        }
      }
      throw writeError;
    }

    if (Object.prototype.hasOwnProperty.call(updates, "role") && updates.role !== previousRole) {
      invalidateUserRoleCache(uid);
      await safeRevokeRefreshTokens(uid);
    }

    res.status(200).json({
      message: "Student updated successfully",
      id: uid,
      updates: updates,
    });
    // Audit Log
    await addAuditLog(req.user.name || req.user.email || req.user.uid, req.user.uid, req.user.role, message);
  } catch (error) {
    console.error("Update error:", error);
    res.status(500).json({ error: error.message });
  }
};

// Controller Function to delete user
const deleteUser = async (req, res) => {
  try {
    const id = req.params.uid || req.params.id;
    invalidateUserRoleCache(id);
    const userDocRef = getUserCollection().doc(id);
    const userDoc = await userDocRef.get();

    if (!userDoc.exists) {
      return res.status(404).send({ error: "User not found" });
    }

    const targetRole = userDoc.data()?.role;
    if (!canAssignRole(req.user?.role, targetRole)) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }

    const { uid } = userDoc.data();

    if (!uid) {
      return res.status(400).send({ error: "UID missing in user document" });
    }

    await safeRevokeRefreshTokens(uid);

    try {
      await admin.auth().deleteUser(uid);
    } catch (authError) {
      if (authError.code !== "auth/user-not-found") {
        throw authError;
      }
    }

    await userDocRef.delete();

    res.status(200).send({ message: `User ${id} deleted successfully.` });
  } catch (error) {
    res.status(500).send({ error: "Failed to delete user" });
  }
};

// Controller function used to authenticate user logins
const authenticateUser = async (req, res) => {
  try {
    const idToken = req.body.idToken;
    if (!idToken) {
      return res.status(401).json({ error: "No token provided" });
    }

    const expiresIn = 1000 * 60 * 60 * 24; // 1 day

    const sessionCookie = await admin.auth().createSessionCookie(idToken, { expiresIn });

    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const uid = decodedToken.uid;
    const userDoc = await getUserCollection().doc(uid).get();

    if (!userDoc.exists) {
      return res.status(404).json({ error: "User not found in Firestore" });
    }

    res.cookie("session", sessionCookie, {
      httpOnly: true,
      sameSite: process.env.NODE_ENV === "production" ? "strict" : "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: expiresIn,
    });

    return res.status(200).json({
      message: "Authenticated",
      user: userDoc.data(),
    });

  } catch (error) {
    console.error("Authentication error:", error);
    return res.status(401).json({ error: "Invalid token" });
  }
};


// Controller function to verify session cookies
const requireAuth = async (req, res, next) => {
  try {
    const sessionCookie = req.cookies.session || "";
    const decodedClaims = await admin.auth().verifySessionCookie(sessionCookie, true);
    req.user = decodedClaims;
    next();
  } catch (error) {
    console.error("Auth error:", error);
    return res.status(401).json({ error: "Unauthorized" });
  }
};

// Controller function to logout and clear user logins
const logoutUser = (req, res) => {
  res.clearCookie("session");
  res.status(200).json({ message: "Logged out" });
};

// Controller function to get login sessions
const getSessionUser = async (req, res) => {
  try {
    let uid = req.user?.uid;

    if (!uid) {
      const sessionCookie = req.cookies.session || "";
      if (!sessionCookie) {
        return res.status(401).json({ error: "Unauthorized - No credentials" });
      }
      const decodedClaims = await admin.auth().verifySessionCookie(sessionCookie, true);
      uid = decodedClaims.uid;
    }

    const userDoc = await getUserCollection().doc(uid).get();

    if (!userDoc.exists) {
      return res.status(404).json({ error: "User not found" });
    }

    const userData = userDoc.data() || {};
    const role = req.user?.role || userData.role;
    return res.status(200).json({
      user: {
        ...userData,
        uid,
        ...(role ? { role } : {}),
      },
    });
  } catch (error) {
    console.error("Session check error:", error);
    return res.status(401).json({ error: "Unauthorized - Invalid/expired cookie" });
  }
};

const getAuditLog = async (_req, res) => {
  try {
    const snapshot = await myAdmin.firestore()
      .collection("auditLog")
      .orderBy("date", "desc")
      .get();
    const entries = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    return res.status(200).json(entries);
  } catch (error) {
    console.error("Error fetching audit log:", error);
    return res.status(500).json({ error: "Failed to fetch audit log" });
  }
};


const resetPassword = createPasswordResetHandler({
  generateLink: (email) => admin.auth().generatePasswordResetLink(email),
  deliver: sendPasswordResetEmail,
});

module.exports = {
  getUsers,
  addUser,
  deleteUser,
  updateUser,
  authenticateUser,
  requireAuth,
  getUserByID,
  resetPassword,
  logoutUser,
  getSessionUser,
  getAuditLog
};
