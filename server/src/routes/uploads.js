import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { query } from '../db.js';
import { config } from '../config.js';
import { requireModule } from '../middleware/permissions.js';
import { scopeSql, targetAccount, assertWritable } from '../middleware/gstScope.js';
import { badRequest, notFound } from '../lib/errors.js';
import { GSTIN_RE } from '../lib/validation.js';
import { extractBill, extractionAvailable } from '../services/extractor.js';

const r = Router();
const dir = path.resolve(config.uploadDir);
fs.mkdirSync(dir, { recursive: true });

const ALLOWED = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: dir,
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${ALLOWED[file.mimetype] || ''}`),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => (ALLOWED[file.mimetype] ? cb(null, true) : cb(badRequest('Upload a PDF, JPG, PNG or WEBP file'))),
});

// Checks the file really is what its type says (magic bytes), not just its name.
const sniff = (file) => {
  const b = fs.readFileSync(file.path).subarray(0, 12);
  if (file.mimetype === 'application/pdf') return b.subarray(0, 4).toString() === '%PDF';
  if (file.mimetype === 'image/png') return b[0] === 0x89 && b.subarray(1, 4).toString() === 'PNG';
  if (file.mimetype === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8;
  if (file.mimetype === 'image/webp') return b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP';
  return false;
};

const normaliseAmount = (v) => {
  if (v == null) return null;
  const s = String(v).replace(/[,₹\s]/g, '');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s).toFixed(2) : null;
};
const normaliseDate = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Turns raw extraction into suggestions plus warnings, and matches the vendor to an existing party.
const suggest = async (gid, fields) => {
  if (!fields) return null;
  const warnings = [];
  const out = {
    bill_no: fields.bill_no || null,
    vendor_name: fields.vendor_name || null,
    vendor_gstin: fields.vendor_gstin ? String(fields.vendor_gstin).toUpperCase().replace(/\s/g, '') : null,
    bill_date: normaliseDate(fields.bill_date),
    due_date: normaliseDate(fields.due_date),
    taxable_amount: normaliseAmount(fields.taxable_amount),
    cgst: normaliseAmount(fields.cgst), sgst: normaliseAmount(fields.sgst), igst: normaliseAmount(fields.igst), cess: normaliseAmount(fields.cess),
    total_amount: normaliseAmount(fields.total_amount),
    items: (fields.items || []).map((i) => ({ description: i.description, hsn_sac: i.hsn_sac, quantity: i.quantity, rate: normaliseAmount(i.rate), taxable_amount: normaliseAmount(i.taxable_amount), gst_rate: i.gst_rate })),
    notes: fields.confidence_notes || '',
  };
  if (out.vendor_gstin && !GSTIN_RE.test(out.vendor_gstin)) { warnings.push('Vendor GSTIN does not look valid'); }
  const [acc] = await query('SELECT gstin FROM gst_accounts WHERE id = ?', [gid]);
  if (fields.buyer_gstin && acc && String(fields.buyer_gstin).toUpperCase() !== acc.gstin) {
    warnings.push(`This bill is addressed to GSTIN ${fields.buyer_gstin}, not to the selected GST account (${acc.gstin}). Check you are in the right account.`);
  }
  const parts = ['taxable_amount', 'cgst', 'sgst', 'igst', 'cess'].map((k) => Number(out[k] || 0));
  if (out.total_amount && parts[0] > 0) {
    const diff = Math.abs(parts.reduce((a, b) => a + b, 0) - Number(out.total_amount));
    if (diff > 1) warnings.push(`Taxable plus taxes differs from the total by ₹${diff.toFixed(2)}. Check the amounts.`);
  }
  if (!out.due_date) warnings.push('No due date found. Please set one.');
  let party = null;
  if (out.vendor_gstin) [party] = await query('SELECT id, name FROM parties WHERE gst_account_id = ? AND gstin = ? LIMIT 1', [gid, out.vendor_gstin]);
  if (!party && out.vendor_name) [party] = await query('SELECT id, name FROM parties WHERE gst_account_id = ? AND name = ? LIMIT 1', [gid, out.vendor_name]);
  if (out.bill_no && party) {
    const [dup] = await query(`SELECT id FROM bills WHERE gst_account_id = ? AND party_id = ? AND bill_no = ? AND deleted_at IS NULL`, [gid, party.id, out.bill_no]);
    if (dup) warnings.push(`Bill ${out.bill_no} from ${party.name} is already recorded.`);
  }
  return { ...out, matched_party: party || null, warnings };
};

r.get('/status', requireModule('uploads'), (_req, res) => res.json({ extraction: extractionAvailable(), maxMb: config.maxUploadMb }));

r.get('/', requireModule('uploads'), async (req, res) => {
  const s = scopeSql(req.scope, 'd.gst_account_id');
  const rows = await query(
    `SELECT d.id, d.gst_account_id, d.original_name, d.mime_type, d.size_bytes, d.status, d.bill_id, d.extraction_error, d.created_at,
       COALESCE(g.trade_name, g.legal_name) AS gst_account_name
     FROM documents d JOIN gst_accounts g ON g.id = d.gst_account_id WHERE ${s.sql} ORDER BY d.id DESC LIMIT 200`, s.params);
  res.json(rows);
});

r.post('/', requireModule('uploads', 'edit'), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Choose a file to upload');
  let gid;
  try {
    gid = targetAccount(req, req.body.gst_account_id);
    if (!sniff(req.file)) throw badRequest('The file content does not match its type');
  } catch (e) { fs.rmSync(req.file.path, { force: true }); throw e; }
  const ins = await query(
    `INSERT INTO documents (gst_account_id, original_name, stored_name, mime_type, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)`,
    [gid, req.file.originalname.slice(0, 255), path.basename(req.file.path), req.file.mimetype, req.file.size, req.user.id]);
  const { fields, error } = await extractBill(req.file.path, req.file.mimetype);
  await query(`UPDATE documents SET extracted_json = ?, extraction_error = ?, status = ? WHERE id = ?`,
    [fields ? JSON.stringify(fields) : null, error, fields ? 'extracted' : 'pending', ins.insertId]);
  res.status(201).json({ id: ins.insertId, gst_account_id: gid, suggestions: await suggest(gid, fields), error });
});

const loadDoc = async (req, id) => {
  const s = scopeSql(req.scope, 'gst_account_id');
  const [d] = await query(`SELECT * FROM documents WHERE id = ? AND ${s.sql}`, [id, ...s.params]);
  if (!d) throw notFound('Document not found');
  return d;
};

r.get('/:id', requireModule('uploads'), async (req, res) => {
  const d = await loadDoc(req, Number(req.params.id));
  const fields = typeof d.extracted_json === 'string' ? JSON.parse(d.extracted_json) : d.extracted_json;
  res.json({ ...d, suggestions: await suggest(d.gst_account_id, fields) });
});

r.get('/:id/file', requireModule('uploads'), async (req, res) => {
  const d = await loadDoc(req, Number(req.params.id));
  const file = path.join(dir, path.basename(d.stored_name));
  res.setHeader('Content-Type', d.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(d.original_name)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(file);
});

r.post('/:id/reject', requireModule('uploads', 'edit'), async (req, res) => {
  const d = await loadDoc(req, Number(req.params.id));
  assertWritable(req, d.gst_account_id);
  if (d.status === 'verified') throw badRequest('This document is already saved as a bill');
  await query(`UPDATE documents SET status = 'rejected' WHERE id = ?`, [d.id]);
  res.json({ ok: true });
});

export default r;
