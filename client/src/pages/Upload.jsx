import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScanLine, UploadCloud, AlertTriangle, Eye, X, Info } from 'lucide-react';
import { api, openFile } from '../lib/api';
import { useApp } from '../context/AppContext';
import { date } from '../lib/format';
import { Card, PageHeader, Button, QueryState, Empty, ErrorState } from '../components/ui';
import { AccountPicker } from '../components/pickers';
import { BillForm } from './Bills';

const STATUS = { pending: ['Needs details', ''], extracted: ['Ready to review', 'partial'], verified: ['Saved as bill', 'paid'], rejected: ['Rejected', 'overdue'] };

export default function Upload() {
  const { scope, toast, can } = useApp();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['upload-status'], queryFn: () => api.get('/uploads/status') });
  const list = useQuery({ queryKey: ['uploads', scope], queryFn: () => api.get('/uploads') });
  const [accountId, setAccountId] = useState(scope !== 'all' ? scope : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [drag, setDrag] = useState(false);
  const [review, setReview] = useState(null); // { doc, suggestions, error }
  const input = useRef(null);

  const send = async (file) => {
    if (!file) return;
    setErr(null);
    if (!accountId) { setErr({ message: 'Choose the GST account this bill belongs to first.' }); return; }
    const fd = new FormData(); fd.append('file', file); fd.append('gst_account_id', accountId);
    setBusy(true);
    try {
      const r = await api.post('/uploads', fd, { scope: accountId });
      await qc.invalidateQueries({ queryKey: ['uploads'] });
      setReview({ doc: { id: r.id, gst_account_id: r.gst_account_id }, suggestions: r.suggestions, error: r.error });
    } catch (e) { setErr(e); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };

  const openReview = async (d) => {
    try { const full = await api.get(`/uploads/${d.id}`, { scope: d.gst_account_id }); setReview({ doc: full, suggestions: full.suggestions, error: full.extraction_error }); } catch (e) { toast(e.message, 'err'); }
  };
  const reject = async (d) => {
    try { await api.post(`/uploads/${d.id}/reject`, {}, { scope: d.gst_account_id }); qc.invalidateQueries({ queryKey: ['uploads'] }); toast('Upload rejected'); } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <>
      <PageHeader title="Smart upload" sub="Upload a bill PDF or photo. We read it, you check it, then it is saved." />
      {status.data && !status.data.extraction && (
        <div className="alert info" style={{ marginBottom: 16 }}><Info size={16} /><div>Automatic reading is not switched on yet (no ANTHROPIC_API_KEY on the server). Uploads are still stored with the bill, and you type the details yourself.</div></div>
      )}
      {can('uploads', 'edit') && (
        <Card style={{ marginBottom: 16 }}>
          <div className="stack">
            <div style={{ maxWidth: 420 }}><AccountPicker value={accountId} onChange={setAccountId} /></div>
            {err && <ErrorState error={err} />}
            <div className={`upload-zone ${drag ? 'drag' : ''}`} onClick={() => !busy && input.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); send(e.dataTransfer.files?.[0]); }}>
              <div className="empty-icon"><UploadCloud size={20} /></div>
              <div style={{ fontWeight: 600 }}>{busy ? 'Uploading and reading the bill…' : 'Drop a bill here, or click to choose'}</div>
              <div className="muted small">PDF, JPG, PNG or WEBP · up to {status.data?.maxMb || 10} MB</div>
              <input ref={input} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => send(e.target.files?.[0])} />
            </div>
          </div>
        </Card>
      )}
      <div style={{ height: 16 }} />
      <Card title="Recent uploads" pad={false}>
        <QueryState q={list} empty={{ when: (d) => !d.length, node: <Empty icon={ScanLine} title="No uploads yet" /> }}>
          {(rows) => (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>File</th><th>GST account</th><th>Uploaded</th><th>Status</th><th /></tr></thead>
              <tbody>{rows.map((d) => (
                <tr key={d.id}>
                  <td className="strong">{d.original_name}</td><td className="muted">{d.gst_account_name}</td><td>{date(d.created_at)}</td>
                  <td><span className={`badge ${STATUS[d.status][1]}`}>{STATUS[d.status][0]}</span></td>
                  <td className="right">
                    <Button size="sm" variant="ghost" icon={Eye} onClick={() => openFile(`/uploads/${d.id}/file`).catch((e) => toast(e.message, 'err'))} aria-label="View file" />
                    {['pending', 'extracted'].includes(d.status) && can('uploads', 'edit') && <>
                      <Button size="sm" onClick={() => openReview(d)}>Review</Button>
                      <Button size="sm" variant="ghost" icon={X} onClick={() => reject(d)} aria-label="Reject" />
                    </>}
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </QueryState>
      </Card>
      {review && <ReviewBill review={review} onClose={() => { setReview(null); qc.invalidateQueries({ queryKey: ['uploads'] }); }} />}
    </>
  );
}

function ReviewBill({ review, onClose }) {
  const s = review.suggestions;
  const banner = (
    <div className="stack" style={{ marginBottom: 4 }}>
      {review.error && <div className="alert"><AlertTriangle size={16} /><div>{review.error}</div></div>}
      {s?.warnings?.map((w) => <div key={w} className="alert"><AlertTriangle size={16} /><div>{w}</div></div>)}
      {s && !s.matched_party && s.vendor_name && <div className="alert info"><Info size={16} /><div>Vendor on the bill: <strong>{s.vendor_name}</strong>{s.vendor_gstin ? ` (${s.vendor_gstin})` : ''}. No matching party yet: choose one or click New to add it.</div></div>}
      {s?.notes && <div className="alert info"><Info size={16} /><div>Reader notes: {s.notes}</div></div>}
      <div className="row"><Button size="sm" icon={Eye} onClick={() => openFile(`/uploads/${review.doc.id}/file`)}>Open the uploaded bill side by side</Button></div>
    </div>
  );
  const fields = s ? Object.fromEntries(Object.entries({
    bill_no: s.bill_no, bill_date: s.bill_date, due_date: s.due_date, taxable_amount: s.taxable_amount, cgst: s.cgst, sgst: s.sgst, igst: s.igst, cess: s.cess,
    total_amount: s.total_amount, party_id: s.matched_party ? String(s.matched_party.id) : undefined,
  }).filter(([, v]) => v != null && v !== '')) : {};
  const items = s?.items?.filter((i) => i.description).map((i) => ({ description: i.description, hsn_sac: i.hsn_sac || '', quantity: String(i.quantity || 1), rate: i.rate || '', gst_rate: String(Number(i.gst_rate) || 0) }));
  const mode = items?.length ? 'items' : Number(s?.taxable_amount) > 0 ? 'tax' : 'total';
  return (
    <BillForm bill={{ type: 'purchase', gst_account_id: review.doc.gst_account_id }} prefill={{ document_id: review.doc.id, fields, items, mode, banner }} onClose={onClose} />
  );
}
