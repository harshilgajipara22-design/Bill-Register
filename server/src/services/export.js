import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

// columns: [{ key, label, type: 'money' | 'date' | 'text' | 'number', width }]
const fmtMoney = (v) => {
  const n = Number(v || 0);
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const fmtDate = (v) => {
  if (!v) return '';
  const [y, m, d] = String(v).slice(0, 10).split('-');
  return `${d}-${m}-${y}`;
};
const cell = (c, v) => (c.type === 'money' ? (v == null ? '' : fmtMoney(v)) : c.type === 'date' ? fmtDate(v) : v ?? '');
const safeName = (s) => s.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 80);
// Stops spreadsheet apps from treating user text that starts with = + - @ as a formula.
const csvSafe = (v) => {
  const s = String(v ?? '');
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};

export const sendExport = async (res, { title, subtitle = '', columns, rows, totals = null, format }) => {
  const file = `${safeName(title)}_${new Date().toISOString().slice(0, 10)}`;
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}.csv"`);
    const lines = [columns.map((c) => csvSafe(c.label)).join(',')];
    for (const r of rows) lines.push(columns.map((c) => csvSafe(c.type === 'money' ? (r[c.key] == null ? '' : Number(r[c.key] || 0).toFixed(2)) : c.type === 'date' ? fmtDate(r[c.key]) : r[c.key])).join(','));
    return res.send('﻿' + lines.join('\n'));
  }
  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Bill Register Pro';
    const ws = wb.addWorksheet(title.slice(0, 31));
    ws.addRow([title]).font = { bold: true, size: 14 };
    if (subtitle) ws.addRow([subtitle]).font = { color: { argb: 'FF8A8F98' } };
    ws.addRow([]);
    const header = ws.addRow(columns.map((c) => c.label));
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D2E' } }; });
    for (const r of rows) {
      ws.addRow(columns.map((c) => {
        const v = r[c.key];
        if (c.type === 'money' || c.type === 'number') return v == null ? null : Number(v);
        if (c.type === 'date') return v ? new Date(`${String(v).slice(0, 10)}T00:00:00Z`) : null;
        const s = v == null ? '' : String(v);
        return /^[=+\-@]/.test(s) ? `'${s}` : s;
      }));
    }
    if (totals) {
      const t = ws.addRow(columns.map((c, i) => (i === 0 ? 'Total' : totals[c.key] != null ? Number(totals[c.key]) : null)));
      t.font = { bold: true };
    }
    columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.width || (c.type === 'money' ? 16 : c.type === 'date' ? 12 : 24);
      if (c.type === 'money') col.numFmt = '#,##,##0.00';
      if (c.type === 'date') col.numFmt = 'dd-mm-yyyy';
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file}.pdf"`);
    const landscape = columns.length > 6;
    const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 36 });
    doc.pipe(res);
    const width = doc.page.width - 72;
    const weights = columns.map((c) => (c.type === 'text' ? 2 : 1.2));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / totalW) * width);
    doc.fillColor('#0F3D2E').fontSize(15).text(title, { continued: false });
    if (subtitle) doc.fillColor('#8A8F98').fontSize(9).text(subtitle);
    doc.moveDown(0.8);
    const drawRow = (vals, opts = {}) => {
      if (doc.y > doc.page.height - 60) doc.addPage();
      const y = doc.y; let x = 36;
      if (opts.header) { doc.rect(36, y - 3, width, 16).fill('#0F3D2E'); }
      vals.forEach((v, i) => {
        const c = columns[i];
        doc.fillColor(opts.header ? '#FFFFFF' : '#171717').font(opts.bold || opts.header ? 'Helvetica-Bold' : 'Helvetica').fontSize(8)
          .text(String(v), x + 3, y, { width: widths[i] - 6, align: c.type === 'money' || c.type === 'number' ? 'right' : 'left', lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      doc.y = y + 15;
      if (!opts.header) doc.moveTo(36, doc.y - 2).lineTo(36 + width, doc.y - 2).strokeColor('#E8EBF0').lineWidth(0.5).stroke();
    };
    drawRow(columns.map((c) => c.label), { header: true });
    for (const r of rows) drawRow(columns.map((c) => cell(c, r[c.key])));
    if (totals) drawRow(columns.map((c, i) => (i === 0 ? 'Total' : totals[c.key] != null ? fmtMoney(totals[c.key]) : '')), { bold: true });
    doc.moveDown(1).fillColor('#8A8F98').fontSize(7).text(`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} by Bill Register Pro`, 36);
    doc.end();
    return undefined;
  }
  return res.json({ title, subtitle, columns, rows, totals });
};
