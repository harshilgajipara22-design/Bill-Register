export const audit = async (q, req, { action, entity, entityId = null, gstAccountId = null, before = null, after = null }) => {
  await q(
    `INSERT INTO audit_logs (organization_id, user_id, gst_account_id, action, entity, entity_id, before_json, after_json, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.organization_id, req.user.id, gstAccountId, action, entity, entityId,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, req.ip || null]);
};

/** Security events (sign-in, failed sign-in, lockout, sign-out, password change) for a known user. */
export const auditAuth = async (q, req, user, action, details = null) => {
  await q(
    `INSERT INTO audit_logs (organization_id, user_id, action, entity, entity_id, after_json, ip)
     VALUES (?, ?, ?, 'auth', ?, ?, ?)`,
    [user.organization_id, user.id, action, user.id, details ? JSON.stringify(details) : null, req.ip || null]);
};
