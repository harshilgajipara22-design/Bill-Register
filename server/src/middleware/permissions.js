import { forbidden } from '../lib/errors.js';

// Which modules each role can use, and whether it can change data there.
// 'view' = read only, 'edit' = read and write.
export const ROLE_MODULES = {
  owner:      { dashboard: 'edit', gst_accounts: 'edit', bills: 'edit', payments: 'edit', parties: 'edit', ledger: 'edit', cashflow: 'edit', reports: 'edit', uploads: 'edit', team: 'edit', audit: 'edit' },
  admin:      { dashboard: 'edit', gst_accounts: 'edit', bills: 'edit', payments: 'edit', parties: 'edit', ledger: 'edit', cashflow: 'edit', reports: 'edit', uploads: 'edit', team: 'edit', audit: 'view' },
  accountant: { dashboard: 'view', gst_accounts: 'view', bills: 'edit', payments: 'edit', parties: 'edit', ledger: 'view', cashflow: 'view', reports: 'view', uploads: 'edit' },
  staff:      { dashboard: 'view', gst_accounts: 'view', bills: 'edit', payments: 'view', parties: 'edit', uploads: 'edit' },
};

export const canUse = (role, module, level = 'view') => {
  const got = ROLE_MODULES[role]?.[module];
  if (!got) return false;
  return level === 'view' || got === 'edit';
};

export const requireModule = (module, level = 'view') => (req, _res, next) =>
  canUse(req.user.role, module, level) ? next() : next(forbidden(`Your role cannot ${level === 'edit' ? 'change' : 'open'} ${module.replace('_', ' ')}`));

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(forbidden());

// Staff may add and edit but not delete financial records.
export const canDelete = (role) => role === 'owner' || role === 'admin' || role === 'accountant';
