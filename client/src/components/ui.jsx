import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Inbox, RefreshCw, X, CircleDot, Pencil, Trash2, Eye, BookOpen, ArrowRightLeft, Power, Archive, Plus } from 'lucide-react';
import { money, STATUS_LABEL } from '../lib/format';

export const Card = ({ title, sub, actions, children, pad = true, className = '' }) => (
  <section className={`card ${className}`}>
    {(title || actions) && (
      <div className="card-head">
        <div><h3 className="card-title">{title}</h3>{sub && <div className="card-sub">{sub}</div>}</div>
        <div className="spacer" />{actions}
      </div>
    )}
    <div className={pad ? 'card-body' : ''}>{children}</div>
  </section>
);

export const PageHeader = ({ title, sub, children }) => (
  <div className="page-head">
    <div><h1 className="page-title">{title}</h1>{sub && <div className="page-sub">{sub}</div>}</div>
    <div className="spacer" />
    <div className="row wrap">{children}</div>
  </div>
);

// Plain and ghost buttons get a colour from what they do, so actions are easy to tell apart:
// green adds, blue edits, red deletes, purple views, amber pauses, teal moves or exports.
const ICON_TONE = new Map([[Pencil, 'blue'], [RefreshCw, 'blue'], [Trash2, 'red'], [Eye, 'purple'], [BookOpen, 'purple'],
  [ArrowRightLeft, 'teal'], [Power, 'amber'], [Archive, 'amber'], [Plus, 'green']]);
const LABEL_TONE = { Excel: 'green', PDF: 'red', CSV: 'teal' };
export const Button = ({ variant, size, icon: Icon, tone, children, className = '', ...p }) => {
  const t = tone ?? (!variant || variant === 'ghost' ? LABEL_TONE[children] || ICON_TONE.get(Icon) : null);
  return (
    <button className={`btn ${variant ? `btn-${variant}` : ''} ${size ? `btn-${size}` : ''} ${!children ? 'icon-btn' : ''} ${t ? `tone-${t}` : ''} ${className}`} {...p}>
      {Icon && <Icon />}{children}
    </button>
  );
};

export const Field = ({ label, error, hint, children, className = '' }) => (
  <div className={`field ${className}`}>
    {label && <label>{label}</label>}
    {children}
    {error ? <div className="field-err">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
  </div>
);
export const Input = ({ error, ...p }) => <input className={`input ${error ? 'err' : ''}`} {...p} />;
export const Select = ({ error, children, ...p }) => <select className={`select ${error ? 'err' : ''}`} {...p}>{children}</select>;
export const Textarea = (p) => <textarea className="textarea" {...p} />;

export const Segmented = ({ value, onChange, options }) => (
  <div className="seg" role="tablist">
    {options.map(([v, l]) => <button key={v} type="button" className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
  </div>
);

const STATUS_ICON = { paid: CheckCircle2, partial: CircleDot, overdue: AlertTriangle, unpaid: Clock };
export const StatusBadge = ({ status }) => {
  const I = STATUS_ICON[status] || Clock;
  return <span className={`badge ${status}`}><I />{STATUS_LABEL[status] || status}</span>;
};

export const Money = ({ v, className = '' }) => <span className={`num ${className}`}>{money(v)}</span>;

export const Skeleton = ({ h = 16, w = '100%', style }) => <div className="skel" style={{ height: h, width: w, ...style }} />;
export const TableSkeleton = ({ rows = 6 }) => (
  <div style={{ padding: 16 }} className="stack">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} h={18} />)}</div>
);

export const Empty = ({ icon: I = Inbox, title, text, action }) => (
  <div className="empty">
    <div className="empty-icon"><I size={20} /></div>
    <h4>{title}</h4>
    {text && <div style={{ marginBottom: action ? 16 : 0 }}>{text}</div>}
    {action}
  </div>
);

export const ErrorState = ({ error, onRetry }) => (
  <div className="error-box" role="alert">
    <AlertTriangle size={18} />
    <div style={{ flex: 1 }}>{error?.message || 'Something went wrong.'}</div>
    {onRetry && <Button size="sm" icon={RefreshCw} onClick={onRetry}>Try again</Button>}
  </div>
);

/** Renders loading / error / empty / data for a react-query result. */
export const QueryState = ({ q, empty, skeleton, children }) => {
  if (q.isLoading) return skeleton || <TableSkeleton />;
  if (q.error) return <div style={{ padding: 16 }}><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  if (empty && empty.when(q.data)) return empty.node;
  return children(q.data);
};

const useEsc = (onClose) => useEffect(() => {
  const f = (e) => e.key === 'Escape' && onClose();
  window.addEventListener('keydown', f);
  return () => window.removeEventListener('keydown', f);
}, [onClose]);

/** Side panel by default; `popup` shows the same panel centred on screen. */
export const Drawer = ({ title, sub, onClose, children, footer, wide, popup }) => {
  useEsc(onClose);
  return (
    <>
      <div className={`overlay ${popup ? 'overlay-popup' : ''}`} onClick={onClose} />
      <aside className={`drawer ${wide ? 'wide' : ''} ${popup ? 'popup' : ''}`} role="dialog" aria-label={title}>
        <div className="drawer-head">
          <div><h2 className="drawer-title">{title}</h2>{sub && <div className="muted small">{sub}</div>}</div>
          <div className="spacer" />
          <Button variant="ghost" icon={X} onClick={onClose} aria-label="Close" />
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  );
};

export const Modal = ({ title, onClose, children, footer }) => {
  useEsc(onClose);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="modal" role="dialog" aria-label={title}>
        <h3 style={{ margin: '0 0 8px', fontSize: 17 }}>{title}</h3>
        <div className="muted" style={{ marginBottom: 20 }}>{children}</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>{footer}</div>
      </div>
    </>
  );
};

export const Kpi = ({ label, value, foot, dot, onClick, loading, tone }) => (
  <div className={`card kpi ${onClick ? 'link' : ''} ${tone ? `tone-${tone}` : ''}`} onClick={onClick} role={onClick ? 'button' : undefined}>
    <div className="kpi-label">{dot && <span className="kpi-dot" style={{ background: dot }} />}{label}</div>
    {loading ? <Skeleton h={26} w="70%" /> : <div className="kpi-value">{value}</div>}
    {loading ? <Skeleton h={12} w="50%" /> : <div className="kpi-foot">{foot}</div>}
  </div>
);
