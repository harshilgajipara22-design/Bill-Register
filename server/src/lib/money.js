// All money is handled as integer paise to avoid floating point errors.
export const toPaise = (v) => {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid amount: ${v}`);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  const p = Number(i) * 100 + Number((f + '00').slice(0, 2));
  return neg ? -p : p;
};
export const fromPaise = (p) => {
  const neg = p < 0;
  const a = Math.abs(p);
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
};
export const sumPaise = (arr) => arr.reduce((s, v) => s + toPaise(v), 0);
