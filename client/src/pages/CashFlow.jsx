import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, TrendingUp } from 'lucide-react';
import { api, qs, download } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, monthLabel, fyStart, todayISO } from '../lib/format';
import { Card, PageHeader, Button, Kpi, Input, Segmented, Empty, ErrorState, Skeleton } from '../components/ui';
import { GroupedBars, Legend, IN, OUT } from '../components/charts';

export default function CashFlow() {
  const { scope, current } = useApp();
  const [[from, to], setRange] = useState([fyStart(), todayISO()]);
  const [view, setView] = useState('chart');
  const q = useQuery({ queryKey: ['cashflow', scope, from, to], queryFn: () => api.get(`/cashflow${qs({ from, to })}`), placeholderData: (p) => p });
  const d = q.data;
  return (
    <>
      <PageHeader title="Cash flow" sub={`${current ? current.trade_name || current.legal_name : 'All GST accounts'} · based on payments you have recorded`}>
        <Input type="date" value={from} onChange={(e) => setRange([e.target.value, to])} style={{ width: 150 }} aria-label="From" />
        <Input type="date" value={to} onChange={(e) => setRange([from, e.target.value])} style={{ width: 150 }} aria-label="To" />
        <Button icon={Download} onClick={() => download(`/reports/cashflow${qs({ from, to, format: 'xlsx' })}`)}>Excel</Button>
      </PageHeader>
      {q.error && <div style={{ marginBottom: 16 }}><ErrorState error={q.error} onRetry={q.refetch} /></div>}
      <div className="grid g-kpi" style={{ marginBottom: 16 }}>
        <Kpi loading={q.isLoading} tone="green" label="Incoming" dot={IN} value={money(d?.incoming)} foot="Received in period" />
        <Kpi loading={q.isLoading} tone="amber" label="Outgoing" dot={OUT} value={money(d?.outgoing)} foot="Paid in period" />
        <Kpi loading={q.isLoading} tone="mint" label="Net cash position" value={money(d?.net_balance)} foot="All receipts minus all payments to date" />
        <Kpi loading={q.isLoading} label="Expected incoming" value={money(d?.expected_incoming)} foot={`${money(d?.incoming_30)} due in 30 days`} />
        <Kpi loading={q.isLoading} label="Upcoming liabilities" value={money(d?.upcoming_liabilities)} foot={`${money(d?.outgoing_30)} due in 30 days`} />
        <Kpi loading={q.isLoading} label="30-day gap" value={money(Number(d?.incoming_30 || 0) - Number(d?.outgoing_30 || 0))} foot="Expected in minus out" />
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title="Monthly cash flow" sub="Recorded receipts and payments"
          actions={<><Legend items={[[IN, 'In'], [OUT, 'Out']]} /><Segmented value={view} onChange={setView} options={[['chart', 'Chart'], ['table', 'Table']]} /></>}>
          {q.isLoading ? <Skeleton h={260} /> : !d?.monthly?.length ? <Empty icon={TrendingUp} title="No payments in this period" /> : view === 'chart'
            ? <GroupedBars data={d.monthly} xKey="month" xFmt={monthLabel} height={260} series={[{ key: 'incoming', name: 'In', color: IN }, { key: 'outgoing', name: 'Out', color: OUT }]} />
            : (
              <table className="table">
                <thead><tr><th>Month</th><th className="right">In</th><th className="right">Out</th><th className="right">Net</th></tr></thead>
                <tbody>{d.monthly.map((m) => <tr key={m.month}><td>{monthLabel(m.month)}</td><td className="right num">{money(m.incoming)}</td><td className="right num">{money(m.outgoing)}</td><td className="right num strong">{money(m.net)}</td></tr>)}</tbody>
              </table>
            )}
        </Card>
        <Card title="Expected by month" sub="Open bills by due month, next 6 months (overdue included in earlier months)" actions={<Legend items={[[IN, 'Expected in'], [OUT, 'Expected out']]} />}>
          {q.isLoading ? <Skeleton h={260} /> : !d?.upcoming?.length ? <Empty title="No open bills due" />
            : <GroupedBars data={d.upcoming} xKey="month" xFmt={monthLabel} height={260} series={[{ key: 'expected_in', name: 'Expected in', color: IN }, { key: 'expected_out', name: 'Expected out', color: OUT }]} />}
        </Card>
      </div>
      {!current && (
        <Card title="By GST account" sub="Receipts and payments in the selected period" pad={false}>
          {d && (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>GST account</th><th className="right">Incoming</th><th className="right">Outgoing</th><th className="right">Net</th></tr></thead>
              <tbody>{d.by_account.map((a) => <tr key={a.id}><td className="strong">{a.name}</td><td className="right num">{money(a.incoming)}</td><td className="right num">{money(a.outgoing)}</td><td className="right num strong">{money(Number(a.incoming) - Number(a.outgoing))}</td></tr>)}</tbody>
            </table></div>
          )}
        </Card>
      )}
    </>
  );
}
