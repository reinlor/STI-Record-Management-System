const express = require("express");
const authMiddleware = require("../../../authentication");
const { 
  getUsers, 
  addUser, 
  updateUser, 
  deleteUser, 
  authenticateUser,
  getUserByID,
  resetPassword,
  logoutUser,
  getSessionUser,
  getAuditLog
} = require("../controller/userController.js");

const router = express.Router();
const { requireAccountManagement, requireGuidanceRole } = require("../../../middleware/rbac");

router.post("/authenticate", authenticateUser);
router.post("/logout", logoutUser);
router.use(authMiddleware);

router.get("/", requireAccountManagement, getUsers);
router.get("/get/:id", requireAccountManagement, getUserByID);
router.post("/create", requireAccountManagement, addUser);
router.delete("/:id", requireAccountManagement, deleteUser);
router.put("/update/:uid", requireAccountManagement, updateUser);
router.get("/me", getSessionUser);                // get user session
router.get("/audit-log", requireGuidanceRole, getAuditLog);

module.exports = router;
