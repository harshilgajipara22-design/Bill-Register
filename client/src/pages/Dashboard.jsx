import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarDays, CheckCircle2, Pencil, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, moneyShort, date, todayISO, addDays } from '../lib/format';
import { Card, Kpi, PageHeader, Segmented, Empty, ErrorState, Skeleton, Button, StatusBadge, Modal } from '../components/ui';
import PaymentForm from '../components/PaymentForm';
import { BillForm } from './Bills';
import { TrendChart, GroupedBars, Legend, IN, OUT } from '../components/charts';

const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const d0 = () => todayISO();
const BUCKETS = { overdue: 'Overdue', next_7: 'Next 7 days', next_30: '8–30 days', next_60: '31–60 days', next_90: '61–90 days', later: 'Later' };

export default function Dashboard() {
  const { accounts, current, scope, me, can } = useApp();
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
        <Kpi loading={loading} tone="sage" label="Total outstanding" value={money(k?.outstanding)} foot={`${k?.outstanding_count ?? 0} open bills`} onClick={billLink('status=open')} />
        <Kpi loading={loading} tone="green" label={toPay ? 'Total settled' : 'Total collected'} dot={IN} value={money(k?.settled)} foot={`${k?.settled_count ?? 0} bills fully ${toPay ? 'paid' : 'collected'}`} onClick={billLink('status=paid')} />
        <Kpi loading={loading} tone="red" label="Overdue" dot="var(--danger)" value={money(k?.overdue)} foot={`${k?.overdue_count ?? 0} bills past due`} onClick={billLink('status=overdue')} />
        <Kpi loading={loading} tone="amber" label="Due this week" dot="var(--warning)" value={money(k?.due_week)} foot={`${k?.due_week_count ?? 0} bills in 7 days`} onClick={billLink('due=week')} />
        <Kpi loading={loading} tone="mint" label="Due today" value={money(k?.due_today)} foot={`${k?.due_today_count ?? 0} bills`} onClick={billLink('due=today')} />
        <Kpi loading={loading} tone="sage" label="Pending bills" value={k?.pending_count ?? 0} foot={`${money(k?.pending)} not yet due`} onClick={billLink("status=pending")} />
      </div>

      {can('bills') && <div style={{ marginBottom: 16 }}><UpcomingBills side={side} /></div>}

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


const SHOW = 9;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Open bills as cards, most urgent first, with a credit-period progress bar. */
function UpcomingBills({ side }) {
  const { scope, current, can, canDelete, toast } = useApp();
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ['bills', scope, 'upcoming', side],
    queryFn: () => api.get(`/bills${qs({ type: side, status: 'open', sort: 'due_date', dir: 'asc', limit: SHOW })}`),
  });
  const [paying, setPaying] = useState(null);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [err, setErr] = useState(null);
  const toPay = side === 'purchase';

  const edit = async (b) => {
    setErr(null);
    try { setEditing(await api.get(`/bills/${b.id}`, { scope: b.gst_account_id })); } catch (e) { setErr(e); }
  };
  const remove = async () => {
    const b = deleting; setErr(null);
    try { await api.del(`/bills/${b.id}`, undefined, { scope: b.gst_account_id }); await qc.invalidateQueries(); toast('Bill deleted'); } catch (e) { setErr(e); }
    setDeleting(null);
  };

  const rows = q.data?.rows || [];
  const count = q.data?.totals?.count ?? 0;
  const overdue = rows.filter((b) => b.status === 'overdue').length;
  return (
    <Card title={toPay ? 'Upcoming payments' : 'Upcoming collections'}
      sub={q.isLoading ? ' ' : count ? `${plural(count, 'open bill')}${overdue ? `, ${overdue} overdue` : ''} · most urgent first` : 'Nothing open right now'}
      actions={count > SHOW && <Button size="sm" onClick={() => nav(`/bills?type=${side}&status=open`)}>View all {count}</Button>}>
      {err && <div style={{ marginBottom: 12 }}><ErrorState error={err} /></div>}
      {q.isLoading ? <div className="due-grid">{[1, 2, 3].map((i) => <Skeleton key={i} h={250} />)}</div>
        : q.error ? <ErrorState error={q.error} onRetry={q.refetch} />
          : !rows.length ? <Empty icon={CheckCircle2} title={toPay ? 'No bills to pay' : 'No money to collect'} text="Every bill is settled." />
            : (
              <div className="due-grid">
                {rows.map((b) => {
                  const late = Number(b.days_overdue);
                  const span = Math.max(1, daysBetween(b.bill_date, b.due_date));
                  const passed = Math.max(0, daysBetween(b.bill_date, d0()));
                  const pct = Math.min(100, Math.round((passed / span) * 100));
                  const tone = late > 0 ? 'overdue' : late >= -7 ? 'soon' : 'later';
                  const label = late > 0 ? `${plural(late, 'day')} overdue` : late === 0 ? 'Due today' : `${plural(-late, 'day')} left`;
                  return (
                    <div key={b.id} className={`due-card ${tone}`} onClick={() => nav(`/bills?open=${b.id}`)}>
                      <div className="due-card-head">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="due-card-party" title={b.party_name}>{b.party_name}</div>
                          <div className="muted small">Bill {b.bill_no}{!current ? ` · ${b.gst_account_name}` : ''}</div>
                        </div>
                        <StatusBadge status={b.status} />
                      </div>
                      <div>
                        <div className="due-amt-label">{toPay ? 'Amount to pay' : 'Amount to receive'}</div>
                        <div className="due-amt">{money(b.outstanding_amount)}</div>
                        {Number(b.paid_amount) > 0 && <div className="muted small">of {money(b.total_amount)}, {money(b.paid_amount)} already {toPay ? 'paid' : 'received'}</div>}
                      </div>
                      <div className="due-dates">
                        <div><span className="small">Bill date</span>{date(b.bill_date)}</div>
                        <div><span className="small">Due date</span>{date(b.due_date)}</div>
                      </div>
                      <div>
                        <div className="due-progress-row"><span>{passed > span ? `${plural(passed, 'day')} passed` : `Day ${passed} of ${span}`}</span><b>{label}</b></div>
                        <div className="progress"><div style={{ width: `${pct}%` }} /></div>
                      </div>
                      <div className="due-actions" onClick={(e) => e.stopPropagation()}>
                        {can('payments', 'edit') && <Button variant="success" size="sm" icon={CheckCircle2} onClick={() => setPaying(b)}>{toPay ? 'Mark paid' : 'Mark received'}</Button>}
                        {can('bills', 'edit') && <Button size="sm" icon={Pencil} onClick={() => edit(b)} aria-label="Edit bill" title="Edit bill" />}
                        {canDelete && can('bills', 'edit') && <Button size="sm" variant="danger" icon={Trash2} onClick={() => setDeleting(b)} aria-label="Delete bill" title="Delete bill" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
      {paying && <PaymentForm preset={{ gst_account_id: paying.gst_account_id, direction: paying.type === 'sale' ? 'in' : 'out', party_id: paying.party_id, amount: paying.outstanding_amount, bill_id: paying.id }} onClose={() => setPaying(null)} />}
      {editing && <BillForm bill={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <Modal title={`Delete bill ${deleting.bill_no}?`} onClose={() => setDeleting(null)} footer={<><Button onClick={() => setDeleting(null)}>Cancel</Button><Button variant="primary" style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={remove}>Delete bill</Button></>}>
          The bill is removed from lists and reports, and kept in the audit log. Bills with payments must have those payments removed first.
        </Modal>
      )}
    </Card>
  );
}
