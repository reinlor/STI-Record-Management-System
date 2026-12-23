const assignableRoles = new Set(["Admin", "Disciplinary", "Super Admin", "Teacher", "Student"]);
const editableUserFields = new Set(["displayName", "email", "role", "isArchived", "position", "department"]);

const isOwner = (req, uid) => Boolean(req.user?.uid && req.user.uid === uid);
const canAssignRole = (actorRole, requestedRole) => assignableRoles.has(requestedRole)
  && (!["Admin", "Super Admin"].includes(requestedRole) || actorRole === "Super Admin");
const pickEditableUserFields = (body = {}) => Object.fromEntries(
  Object.entries(body).filter(([key]) => editableUserFields.has(key)),
);

module.exports = { isOwner, canAssignRole, pickEditableUserFields };
