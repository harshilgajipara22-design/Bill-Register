import { toPaise, fromPaise } from '../lib/money.js';
import { badRequest } from '../lib/errors.js';

/**
 * Works out a bill's tax and total from either its line items or its header
 * amounts, and checks the GST split: same state = CGST + SGST, different state = IGST.
 * Returns amounts as decimal strings.
 */
export const computeBillAmounts = (v, { ourState, partyState }) => {
  const interState = partyState && ourState && partyState !== ourState;
  let taxable, tax, items = [];
  if (v.items?.length) {
    taxable = 0; tax = 0;
    items = v.items.map((it) => {
      const qty = Number(it.quantity || 1);
      const rateP = toPaise(it.rate);
      const lineTaxable = it.taxable_amount != null && it.taxable_amount !== '' ? toPaise(it.taxable_amount) : Math.round(qty * rateP);
      const gstRate = Number(it.gst_rate || 0);
      const lineTax = Math.round((lineTaxable * gstRate) / 100);
      taxable += lineTaxable; tax += lineTax;
      return { ...it, quantity: qty, taxable_amount: fromPaise(lineTaxable), tax_amount: fromPaise(lineTax), line_total: fromPaise(lineTaxable + lineTax), gst_rate: gstRate };
    });
    const half = Math.floor(tax / 2);
    const split = interState ? { cgst: 0, sgst: 0, igst: tax } : { cgst: half, sgst: tax - half, igst: 0 };
    const cess = toPaise(v.cess);
    const round = toPaise(v.round_off);
    const total = taxable + tax + cess + round;
    return {
      items, taxable_amount: fromPaise(taxable), cgst: fromPaise(split.cgst), sgst: fromPaise(split.sgst), igst: fromPaise(split.igst),
      cess: fromPaise(cess), round_off: fromPaise(round), total_amount: fromPaise(total),
    };
  }
  const t = toPaise(v.taxable_amount), c = toPaise(v.cgst), s = toPaise(v.sgst), i = toPaise(v.igst), ce = toPaise(v.cess), ro = toPaise(v.round_off);
  const total = toPaise(v.total_amount);
  if (t > 0 || c > 0 || s > 0 || i > 0) {
    if (t + c + s + i + ce + ro !== total) {
      throw badRequest('Taxable amount plus taxes and round-off must equal the total', { total_amount: `Expected ${fromPaise(t + c + s + i + ce + ro)}` });
    }
    if (interState && (c > 0 || s > 0)) throw badRequest('Inter-state bill: use IGST, not CGST/SGST', { igst: 'Use IGST for a party in another state' });
    if (partyState && !interState && i > 0) throw badRequest('Same-state bill: use CGST + SGST, not IGST', { cgst: 'Use CGST and SGST within the same state' });
  }
  if (total <= 0) throw badRequest('Total must be more than zero', { total_amount: 'Required' });
  return {
    items, taxable_amount: fromPaise(t), cgst: fromPaise(c), sgst: fromPaise(s), igst: fromPaise(i),
    cess: fromPaise(ce), round_off: fromPaise(ro), total_amount: fromPaise(total),
  };
};
