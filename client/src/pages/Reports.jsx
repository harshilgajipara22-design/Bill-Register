import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, FileSpreadsheet, FileText } from 'lucide-react';
import { api, qs, download } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, date, fyStart, todayISO } from '../lib/format';
import { Card, PageHeader, Button, Input, Select, QueryState, Empty, Field } from '../components/ui';

const HAS = { type: ['gst-outstanding', 'party-outstanding', 'bills', 'overdue'], status: ['bills'], range: ['monthly-summary', 'bills', 'payments', 'cashflow'], party: ['party-outstanding', 'bills', 'overdue', 'payments'] };

// Waits until typing pauses, so the report is not reloaded on every keystroke.
const useDebounced = (v, ms = 350) => {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
};

export default function Reports() {
  const { scope, current, toast } = useApp();
  const list = useQuery({ queryKey: ['reports-list'], queryFn: () => api.get('/reports') });
  const [key, setKey] = useState('gst-outstanding');
  const [f, setF] = useState({ from: fyStart(), to: todayISO(), type: '', status: '', party: '' });
  const partySearch = useDebounced(f.party.trim());
  const parties = useQuery({ queryKey: ['report-party-names', scope], queryFn: () => api.get('/parties?active=all'), staleTime: 60_000 });
  const partyNames = [...new Set((parties.data || []).map((p) => p.name))];
  const params = { party: HAS.party.includes(key) ? partySearch : '', type: HAS.type.includes(key) ? f.type : '', status: HAS.status.includes(key) ? f.status : '', from: HAS.range.includes(key) ? f.from : '', to: HAS.range.includes(key) ? f.to : '' };
  const r = useQuery({ queryKey: ['report', scope, key, params], queryFn: () => api.get(`/reports/${key}${qs(params)}`), placeholderData: (p) => p });
  const exp = async (format) => { try { await download(`/reports/${key}${qs({ ...params, format })}`); } catch (e) { toast(e.message, 'err'); } };
  const cell = (c, v) => (c.type === 'money' ? money(v) : c.type === 'date' ? date(v) : v ?? '—');

  return (
    <>
      <PageHeader title="Reports" sub={current ? current.trade_name || current.legal_name : 'All GST accounts'}>
        <Button icon={FileSpreadsheet} onClick={() => exp('xlsx')}>Excel</Button>
        <Button icon={FileText} onClick={() => exp('pdf')}>PDF</Button>
        <Button icon={Download} onClick={() => exp('csv')}>CSV</Button>
      </PageHeader>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(200px, 240px) minmax(0, 1fr)' }}>
        <Card pad={false}>
          <div style={{ padding: 8 }}>
            {list.data?.map((x) => (
              <button key={x.key} className={`menu-item ${key === x.key ? 'on' : ''}`} onClick={() => setKey(x.key)}>
                <BarChart3 size={16} /> {x.title}
              </button>
            ))}
          </div>
        </Card>
        <Card title={r.data?.title} sub={r.data?.subtitle} pad={false}>
          <div className="row wrap" style={{ padding: '14px 20px', gap: 12 }}>
            {HAS.type.includes(key) && <Field label="Type"><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} style={{ width: 160 }}><option value="">All</option><option value="purchase">Purchases</option><option value="sale">Sales</option></Select></Field>}
            {HAS.status.includes(key) && <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} style={{ width: 140 }}><option value="">All</option><option value="paid">Paid</option><option value="unpaid">Unpaid</option></Select></Field>}
            {HAS.party.includes(key) && (
              <Field label="Party" hint="Type a name to search, or pick from the list">
                <Input list="report-party-names" placeholder="All parties" value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} style={{ width: 240 }} autoComplete="off" />
                <datalist id="report-party-names">{partyNames.map((n) => <option key={n} value={n} />)}</datalist>
              </Field>
            )}
            {HAS.range.includes(key) && <Field label="From"><Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} style={{ width: 150 }} /></Field>}
            {HAS.range.includes(key) && <Field label="To"><Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} style={{ width: 150 }} /></Field>}
          </div>
          <QueryState q={r} empty={{ when: (d) => !d.rows.length, node: <Empty icon={BarChart3} title="No data for this report" text="Try a wider date range or a different filter." /> }}>
            {(d) => (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr>{d.columns.map((c) => <th key={c.key} className={c.type === 'money' || c.type === 'number' ? 'right' : ''}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {d.rows.map((row, i) => (
                      <tr key={i}>{d.columns.map((c) => <td key={c.key} className={c.type === 'money' || c.type === 'number' ? 'right num' : c.key === d.columns[0].key ? 'strong' : ''} style={c.key === 'status' ? { textTransform: 'capitalize' } : undefined}>{cell(c, row[c.key])}</td>)}</tr>
                    ))}
                  </tbody>
                  {Object.keys(d.totals || {}).length > 0 && (
                    <tfoot><tr>{d.columns.map((c, i) => <td key={c.key} className={c.type === 'money' ? 'right num' : ''}>{i === 0 ? 'Total' : d.totals[c.key] != null ? money(d.totals[c.key]) : ''}</td>)}</tr></tfoot>
                  )}
                </table>
              </div>
            )}
          </QueryState>
        </Card>
      </div>
    </>
  );
}
