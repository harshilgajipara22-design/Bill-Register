import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { money, moneyShort, monthLabel } from '../lib/format';

// Two fixed series colours, validated for colour-blind separation. Identity is
// never colour alone: every chart has a legend and a hover tooltip.
export const IN = '#3E9A70';
export const OUT = '#D3A35A';

const axis = { stroke: '#8A8F98', fontSize: 11, tickLine: false, axisLine: false };

const Tip = ({ active, payload, label, labelFmt }) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="card" style={{ padding: '10px 12px', boxShadow: 'var(--shadow-lg)', fontSize: 12 }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{labelFmt ? labelFmt(label) : label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="row" style={{ gap: 8, justifyContent: 'space-between' }}>
          <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: p.color, marginRight: 6 }} />{p.name}</span>
          <span className="num" style={{ fontWeight: 500 }}>{money(p.value)}</span>
        </div>
      ))}
    </div>
  );
};

export const Legend = ({ items }) => (
  <div className="legend">{items.map(([c, l]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>
);

export function TrendChart({ data, height = 240 }) {
  const rows = data.map((d) => ({ ...d, incoming: Number(d.incoming), outgoing: Number(d.outgoing) }));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#EEF1F5" vertical={false} />
        <XAxis dataKey="month" tickFormatter={monthLabel} {...axis} />
        <YAxis tickFormatter={moneyShort} width={64} {...axis} />
        <Tooltip content={<Tip labelFmt={monthLabel} />} cursor={{ stroke: '#DADFE6' }} />
        <Line type="monotone" dataKey="incoming" name="Money in" stroke={IN} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
        <Line type="monotone" dataKey="outgoing" name="Money out" stroke={OUT} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function GroupedBars({ data, xKey, xFmt, series, height = 240 }) {
  const rows = data.map((d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, series.some((s) => s.key === k) ? Number(v) : v])));
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%">
        <CartesianGrid stroke="#EEF1F5" vertical={false} />
        <XAxis dataKey={xKey} tickFormatter={xFmt} {...axis} />
        <YAxis tickFormatter={moneyShort} width={64} {...axis} />
        <Tooltip content={<Tip labelFmt={xFmt} />} cursor={{ fill: 'rgba(15,61,46,0.04)' }} />
        {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={28} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}
