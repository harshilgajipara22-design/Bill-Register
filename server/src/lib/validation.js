import { z } from 'zod';
import { badRequest } from './errors.js';

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), 'Enter an amount with at most 2 decimals');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const gstin = z.string().trim().toUpperCase().regex(GSTIN_RE, 'Enter a valid 15-character GSTIN');
export const optionalGstin = z.union([gstin, z.literal(''), z.null()]).optional().transform((v) => v || null);
export const id = z.coerce.number().int().positive();

export const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = {};
    for (const issue of r.error.issues) fields[issue.path.join('.') || '_'] = issue.message;
    throw badRequest('Please check the highlighted fields', fields);
  }
  return r.data;
};

/** GSTIN check digit (mod-36 algorithm used by GSTN). */
export const gstinChecksumOk = (g) => {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = chars.indexOf(g[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  const check = (36 - (sum % 36)) % 36;
  return chars[check] === g[14];
};

export const STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

// bcrypt only looks at the first 72 bytes, so longer passwords are refused rather than silently cut.
const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'admin123', 'welcome1', 'abc12345', 'iloveyou1']);
export const newPassword = z.string()
  .min(8, 'At least 8 characters')
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'At most 72 characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Use at least one letter and one number')
  .refine((v) => !COMMON.has(v.toLowerCase()), 'This password is too common. Choose another.');
