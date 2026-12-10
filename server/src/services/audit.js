export const audit = async (q, req, { action, entity, entityId = null, gstAccountId = null, before = null, after = null }) => {
  await q(
    `INSERT INTO audit_logs (organization_id, user_id, gst_account_id, action, entity, entity_id, before_json, after_json, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.organization_id, req.user.id, gstAccountId, action, entity, entityId,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, req.ip || null]);
};
