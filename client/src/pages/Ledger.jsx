import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BookOpen, Download, Search } from 'lucide-react';
import { api, qs, download } from '../lib/api';
import { useApp } from '../context/AppContext';
import { money, date, fyStart, todayISO } from '../lib/format';
import { Card, PageHeader, Button, QueryState, Empty, Input, Kpi, Segmented } from '../components/ui';

const PRESETS = { fy: () => [fyStart(), todayISO()], all: () => ['', ''], month: () => [`${todayISO().slice(0, 7)}-01`, todayISO()] };

export default function Ledger() {
  const [sp, setSp] = useSearchParams();
  const party = sp.get('party');
  const [preset, setPreset] = useState('fy');
  const [[from, to], setRange] = useState(PRESETS.fy());
  const pick = (p) => { setPreset(p); if (PRESETS[p]) setRange(PRESETS[p]()); };
  const rangeBar = (
    <div className="row wrap" style={{ gap: 8 }}>
      <Segmented value={preset} onChange={pick} options={[['month', 'This month'], ['fy', 'This FY'], ['all', 'All time'], ['custom', 'Custom']]} />
      <Input type="date" value={from} onChange={(e) => { setPreset('custom'); setRange([e.target.value, to]); }} style={{ width: 150 }} aria-label="From" />
      <Input type="date" value={to} onChange={(e) => { setPreset('custom'); setRange([from, e.target.value]); }} style={{ width: 150 }} aria-label="To" />
    </div>
  );
  return party
    ? <PartyLedger id={party} gst={sp.get('gst')} from={from} to={to} rangeBar={rangeBar} onBack={() => setSp({})} />
    : <Summary from={from} to={to} rangeBar={rangeBar} onOpen={(p) => setSp({ party: p.party_id })} />;
}

function Summary({ from, to, rangeBar, onOpen }) {
  const { scope, current, toast } = useApp();
  const [q, setQ] = useState('');
  const params = { from, to, q };
  // Every bill and payment of each party (or only the parties matching the search box) in one file.
  const detailed = async (format) => { try { await download(`/ledger/detailed${qs({ ...params, format })}`); } catch (e) { toast(e.message, 'err'); } };
  const s = useQuery({ queryKey: ['ledger-summary', scope, params], queryFn: () => api.get(`/ledger/summary${qs(params)}`), placeholderData: (p) => p });
  const t = s.data?.totals;
  return (
    <>
      <PageHeader title="Ledger" sub={`${current ? current.trade_name || current.legal_name : 'All GST accounts'} · party-wise balances`}>
        <Button icon={Download} onClick={() => download(`/ledger/summary${qs({ ...params, format: 'xlsx' })}`)}>Summary Excel</Button>
        <Button icon={Download} onClick={() => download(`/ledger/summary${qs({ ...params, format: 'pdf' })}`)}>Summary PDF</Button>
        <Button icon={Download} title="Every bill and payment of each party, with balances. Use the search box to pick one party." onClick={() => detailed('xlsx')}>Detailed Excel</Button>
        <Button icon={Download} title="Every bill and payment of each party, with balances. Use the search box to pick one party." onClick={() => detailed('pdf')}>Detailed PDF</Button>
        <Button icon={Download} title="Every bill and payment of each party, with balances. Use the search box to pick one party." onClick={() => detailed('csv')}>Detailed CSV</Button>
      </PageHeader>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Kpi loading={s.isLoading} label="Total receivable (Dr)" value={money(t?.receivable)} foot="Parties who owe you" />
        <Kpi loading={s.isLoading} label="Total payable (Cr)" value={money(t?.payable)} foot="Parties you owe" />
        <Kpi loading={s.isLoading} label="Movement in period" value={`${money(t?.debit)} Dr`} foot={`${money(t?.credit)} Cr`} />
      </div>
      <Card pad={false}>
        <div className="row wrap" style={{ padding: '16px 20px', gap: 10 }}>
          {rangeBar}<div className="spacer" />
          <div className="search" style={{ width: 240 }}><Search /><Input placeholder="Search party" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        <QueryState q={s} empty={{ when: (d) => !d.rows.length, node: <Empty icon={BookOpen} title="No ledger entries in this period" text="Entries are written automatically when you add bills and payments." /> }}>
          {(d) => (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Party</th>{!current && <th>GST account</th>}<th className="right">Opening</th><th className="right">Debit</th><th className="right">Credit</th><th className="right">Closing</th></tr></thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.party_id} className="click" onClick={() => onOpen(r)}>
                      <td className="strong">{r.party_name}</td>{!current && <td className="muted">{r.gst_account_name}</td>}
                      <td className="right num">{r.opening_label}</td><td className="right num">{money(r.debit)}</td><td className="right num">{money(r.credit)}</td>
                      <td className="right num strong">{r.closing_label}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={current ? 2 : 3}>Total</td><td className="right num">{money(d.totals.debit)}</td><td className="right num">{money(d.totals.credit)}</td><td /></tr></tfoot>
              </table>
            </div>
          )}
        </QueryState>
      </Card>
    </>
  );
}

function PartyLedger({ id, gst, from, to, rangeBar, onBack }) {
  const { scope } = useApp();
  const opts = gst ? { scope: gst } : undefined;
  const params = { from, to };
  const l = useQuery({ queryKey: ['ledger-party', scope, gst, id, params], queryFn: () => api.get(`/ledger/party/${id}${qs(params)}`, opts), placeholderData: (p) => p });
  const d = l.data;
  const exp = (format) => download(`/ledger/party/${id}${qs({ ...params, format, gst: gst || undefined })}`);
  return (
    <>
      <PageHeader title={d?.party?.name || 'Party ledger'} sub={d?.party?.gstin || 'Account statement'}>
        <Button icon={ArrowLeft} onClick={onBack}>All parties</Button>
        <Button icon={Download} onClick={() => exp('xlsx')}>Excel</Button>
        <Button icon={Download} onClick={() => exp('pdf')}>PDF</Button>
        <Button icon={Download} onClick={() => exp('csv')}>CSV</Button>
      </PageHeader>
      <div className="grid g-kpi" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))', marginBottom: 16 }}>
        <Kpi loading={l.isLoading} label="Opening balance" value={d?.opening_label} />
        <Kpi loading={l.isLoading} label="Total debit" value={money(d?.total_debit)} />
        <Kpi loading={l.isLoading} label="Total credit" value={money(d?.total_credit)} />
        <Kpi loading={l.isLoading} label="Closing balance" value={d?.closing_label} foot={Number(d?.closing) < 0 ? 'You owe this party' : Number(d?.closing) > 0 ? 'This party owes you' : 'Settled'} />
      </div>
      <Card pad={false}>
        <div className="row wrap" style={{ padding: '16px 20px' }}>{rangeBar}</div>
        <QueryState q={l}>
          {(x) => (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Particulars</th><th>Type</th><th className="right">Debit</th><th className="right">Credit</th><th className="right">Balance</th></tr></thead>
                <tbody>
                  <tr><td className="muted">{x.from === '1900-01-01' ? '' : date(x.from)}</td><td className="strong">Opening balance</td><td /><td /><td /><td className="right num strong">{x.opening_label}</td></tr>
                  {x.entries.map((e) => (
                    <tr key={e.id}>
                      <td>{date(e.entry_date)}</td><td>{e.narration}</td><td className="muted" style={{ textTransform: 'capitalize' }}>{e.source_type}</td>
                      <td className="right num">{Number(e.debit) ? money(e.debit) : ''}</td><td className="right num">{Number(e.credit) ? money(e.credit) : ''}</td>
                      <td className="right num">{e.balance_label}</td>
                    </tr>
                  ))}
                  {!x.entries.length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 24 }}>No transactions in this period</td></tr>}
                </tbody>
                <tfoot><tr><td colSpan={3}>Closing balance</td><td className="right num">{money(x.total_debit)}</td><td className="right num">{money(x.total_credit)}</td><td className="right num">{x.closing_label}</td></tr></tfoot>
              </table>
            </div>
          )}
        </QueryState>
      </Card>
    </>
  );
}
