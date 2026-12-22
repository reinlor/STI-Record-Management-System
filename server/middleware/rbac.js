const guidanceRoles = ["Admin", "Disciplinary", "Super Admin"];
const accountManagementRoles = ["Admin", "Super Admin"];
const backupRoles = ["Super Admin"];
const studentRoles = ["Student"];
const teacherRoles = ["Teacher"];

function requireRole(roles) {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];

  return function roleMiddleware(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required", status: 401 });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient permissions", status: 403 });
    }

    return next();
  };
}

module.exports = {
  guidanceRoles,
  accountManagementRoles,
  backupRoles,
  studentRoles,
  teacherRoles,
  requireGuidanceRole: requireRole(guidanceRoles),
  requireAccountManagement: requireRole(accountManagementRoles),
  requireBackupRole: requireRole(backupRoles),
  requireStudent: requireRole(studentRoles),
  requireTeacher: requireRole(teacherRoles),
  requireRole,
};
