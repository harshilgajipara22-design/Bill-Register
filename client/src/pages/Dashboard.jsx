import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Building2, CalendarDays, CheckCircle2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, moneyShort, date, todayISO, addDays } from '../lib/format';
import { Card, Kpi, PageHeader, Segmented, Empty, ErrorState, Skeleton, Button } from '../components/ui';
import { TrendChart, GroupedBars, Legend, IN, OUT } from '../components/charts';

const BUCKETS = { overdue: 'Overdue', next_7: 'Next 7 days', next_30: '8–30 days', next_60: '31–60 days', next_90: '61–90 days', later: 'Later' };

export default function Dashboard() {
  const { accounts, current, scope, me } = useApp();
  const nav = useNavigate();
  const [side, setSide] = useState('purchase');
  const q = useQuery({ queryKey: ['dashboard', scope], queryFn: () => api.get('/dashboard') });

  if (!accounts.length) {
    return (
      <>
        <PageHeader title={`Welcome, ${me.user.name.split(' ')[0]}`} sub="Let's set up your first GST account." />
        <Card>
          <Empty icon={Building2} title="Add your first GST account"
            text="Each company with its own GSTIN gets its own bills, parties, payments and reports. You can add as many as you need."
            action={['owner', 'admin'].includes(me.user.role)
              ? <Button variant="primary" onClick={() => nav('/gst-accounts?new=1')}>Add GST account</Button>
              : <span>Ask your owner to give you access to a GST account.</span>} />
        </Card>
      </>
    );
  }

  const d = q.data;
  const k = d?.kpis?.[side];
  const toPay = side === 'purchase';
  const billLink = (params) => () => nav(`/bills?type=${side}&${params}`);
  const loading = q.isLoading;

  return (
    <>
      <PageHeader title={current ? current.trade_name || current.legal_name : 'All GST accounts'}
        sub={current ? `${current.gstin} · ${current.state_name}` : `Consolidated across ${accounts.length} GST account${accounts.length > 1 ? 's' : ''} · ${date(d?.today || todayISO())}`}>
        <Segmented value={side} onChange={setSide} options={[['purchase', 'To pay'], ['sale', 'To receive']]} />
      </PageHeader>

      {q.error && <div style={{ marginBottom: 16 }}><ErrorState error={q.error} onRetry={q.refetch} /></div>}

      <div className="grid g-kpi" style={{ marginBottom: 16 }}>
        <Kpi loading={loading} label="Total outstanding" value={money(k?.outstanding)} foot={`${k?.outstanding_count ?? 0} open bills`} onClick={billLink('status=open')} />
        <Kpi loading={loading} label={toPay ? 'Total settled' : 'Total collected'} dot={IN} value={money(k?.settled)} foot={`${k?.settled_count ?? 0} bills fully ${toPay ? 'paid' : 'collected'}`} onClick={billLink('status=paid')} />
        <Kpi loading={loading} label="Overdue" dot="var(--danger)" value={money(k?.overdue)} foot={`${k?.overdue_count ?? 0} bills past due`} onClick={billLink('status=overdue')} />
        <Kpi loading={loading} label="Due this week" dot="var(--warning)" value={money(k?.due_week)} foot={`${k?.due_week_count ?? 0} bills in 7 days`} onClick={billLink('due=week')} />
        <Kpi loading={loading} label="Due today" value={money(k?.due_today)} foot={`${k?.due_today_count ?? 0} bills`} onClick={billLink('due=today')} />
        <Kpi loading={loading} label="Pending bills" value={k?.pending_count ?? 0} foot={`${money(k?.pending)} not yet due`} onClick={billLink("status=pending")} />
      </div>

      <div className="grid g-2-1" style={{ marginBottom: 16 }}>
        <Card title="Today's attention" sub="Overdue and due by tomorrow, across both payables and receivables">
          {loading ? <div className="stack">{[1, 2, 3].map((i) => <Skeleton key={i} h={36} />)}</div>
            : !d?.attention?.length ? <Empty icon={CheckCircle2} title="Nothing needs attention" text="No bills are overdue or due by tomorrow." />
              : d.attention.map((b) => (
                <div key={b.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => nav(`/bills?open=${b.id}`)}>
                  <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, background: b.status === 'overdue' ? 'var(--danger)' : 'var(--warning)' }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 500 }}>{b.party_name} <span className="muted small">· {b.bill_no}</span></div>
                    <div className="muted small">
                      {b.type === 'purchase' ? 'To pay' : 'To receive'} · {b.days_overdue > 0 ? `${b.days_overdue} day${b.days_overdue > 1 ? 's' : ''} overdue` : b.days_overdue === 0 ? 'Due today' : 'Due tomorrow'}
                      {!current && ` · ${b.gst_account_name}`}
                    </div>
                  </div>
                  <div className="num" style={{ fontWeight: 600 }}>{money(b.outstanding_amount)}</div>
                </div>
              ))}
        </Card>
        <Card title="Upcoming payment calendar" sub="Next 6 weeks, open bills by due date">
          {loading ? <Skeleton h={220} /> : <Calendar days={d?.calendar || []} today={d?.today} onPick={(dt) => nav(`/bills?due_on=${dt}`)} />}
        </Card>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title="Cash flow trends" sub="Payments recorded, last 12 months" actions={<Legend items={[[IN, 'Money in'], [OUT, 'Money out']]} />}>
          {loading ? <Skeleton h={240} /> : <TrendChart data={d?.trends || []} />}
        </Card>
        <Card title="Cash flow forecast" sub="Open bills by when they fall due" actions={<Legend items={[[IN, 'Expected in'], [OUT, 'Expected out']]} />}>
          {loading ? <Skeleton h={240} /> : (
            <GroupedBars data={d?.forecast || []} xKey="bucket" xFmt={(b) => BUCKETS[b] || b}
              series={[{ key: 'incoming', name: 'Expected in', color: IN }, { key: 'outgoing', name: 'Expected out', color: OUT }]} />
          )}
        </Card>
      </div>

      {(!current || accounts.length > 1) && (
        <Card title="GST account-wise overview" sub="Live balances for every account you can access" pad={false}>
          {loading ? <div className="card-body"><Skeleton h={120} /></div> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>GST account</th><th>GSTIN</th><th className="right">Receivable</th><th className="right">Payable</th><th className="right">Overdue</th><th className="right">Settled</th><th className="right">Bills</th></tr></thead>
                <tbody>
                  {d?.accounts?.map((a) => (
                    <tr key={a.id}>
                      <td className="strong">{a.name}</td><td className="muted">{a.gstin}</td>
                      <td className="right num">{money(a.receivable)}</td><td className="right num">{money(a.payable)}</td>
                      <td className="right num" style={{ color: Number(a.overdue) > 0 ? 'var(--danger)' : undefined }}>{money(a.overdue)}</td>
                      <td className="right num">{money(a.settled)}</td><td className="right num">{a.bills}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

function Calendar({ days, today, onPick }) {
  const t = today || todayISO();
  const start = new Date(`${t}T00:00:00Z`);
  const offset = (start.getUTCDay() + 6) % 7; // Monday first
  const first = addDays(t, -offset);
  const map = Object.fromEntries(days.map((x) => [x.date, x]));
  const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  if (!days.length) return <Empty icon={CalendarDays} title="No bills due in the next 6 weeks" />;
  return (
    <div>
      <div className="cal">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => <div key={i} className="cal-h">{x}</div>)}
        {cells.map((c) => {
          const e = map[c]; const past = c < t;
          const amt = e ? Number(e.incoming) + Number(e.outgoing) : 0;
          return (
            <div key={c} className={`cal-d ${e ? 'has' : ''} ${c === t ? 'today' : ''} ${past ? 'dim' : ''}`} onClick={e ? () => onPick(c) : undefined}
              title={e ? `${date(c)}: ${e.count} bill(s). In ${money(e.incoming)}, out ${money(e.outgoing)}` : date(c)}>
              <span>{Number(c.slice(8))}</span>
              {e && <span className="cal-amt">{moneyShort(amt)}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

