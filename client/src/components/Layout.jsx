import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, FileText, Wallet, Users, BookOpen, TrendingUp, BarChart3, ScanLine, Building2, ShieldCheck, Settings,
  ChevronDown, Check, Bell, Plus, LogOut, Layers, Menu as MenuIcon, X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { initials, date } from '../lib/format';

const NAV = [
  ['Overview', [['/', 'Dashboard', LayoutDashboard, 'dashboard'], ['/bills', 'Bills', FileText, 'bills'], ['/payments', 'Payments', Wallet, 'payments'], ['/parties', 'Parties', Users, 'parties']]],
  ['Finance', [['/ledger', 'Ledger', BookOpen, 'ledger'], ['/cash-flow', 'Cash Flow', TrendingUp, 'cashflow'], ['/reports', 'Reports', BarChart3, 'reports'], ['/upload', 'Smart Upload', ScanLine, 'uploads']]],
  ['Manage', [['/gst-accounts', 'GST Accounts', Building2, 'gst_accounts'], ['/team', 'Team', ShieldCheck, 'team'], ['/settings', 'Settings', Settings, null]]],
];

const useClickAway = (open, setOpen) => {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const f = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [open, setOpen]);
  return ref;
};

function GstSwitcher() {
  const { accounts, scope, setScope, current, me } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useClickAway(open, setOpen);
  const nav = useNavigate();
  const pick = (s) => { setScope(s); setOpen(false); };
  const name = (a) => a.trade_name || a.legal_name;
  return (
    <div className="switcher" ref={ref}>
      <button className="switcher-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}>
        {current ? <div className="acc-avatar">{initials(name(current))}</div> : <div className="acc-avatar all"><Layers size={14} /></div>}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{current ? name(current) : 'All GST accounts'}</div>
          <div className="muted" style={{ fontSize: 11 }}>{current ? `${current.gstin} · ${current.state_name}` : `Consolidated · ${accounts.length} account${accounts.length === 1 ? '' : 's'}`}</div>
        </div>
        <ChevronDown size={16} className="muted" />
      </button>
      {open && (
        <div className="menu" role="listbox">
          <button className={`menu-item ${scope === 'all' ? 'on' : ''}`} onClick={() => pick('all')}>
            <div className="acc-avatar all"><Layers size={14} /></div>
            <div style={{ flex: 1 }}><div style={{ fontWeight: 500 }}>All GST accounts</div><div className="muted small">Consolidated view</div></div>
            {scope === 'all' && <Check size={16} />}
          </button>
          <div className="menu-sep" />
          {accounts.map((a) => (
            <button key={a.id} className={`menu-item ${String(scope) === String(a.id) ? 'on' : ''}`} onClick={() => pick(a.id)}>
              <div className="acc-avatar">{initials(name(a))}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>{name(a)} {a.status !== 'active' && <span className="badge" style={{ marginLeft: 4 }}>Inactive</span>}</div>
                <div className="muted small">{a.gstin} · {a.state_name}</div>
              </div>
              {String(scope) === String(a.id) && <Check size={16} />}
            </button>
          ))}
          {!accounts.length && <div className="muted small" style={{ padding: 10 }}>No GST accounts yet.</div>}
          {['owner', 'admin'].includes(me?.user?.role) && (
            <>
              <div className="menu-sep" />
              <button className="menu-item" onClick={() => { setOpen(false); nav('/gst-accounts?new=1'); }}><Plus size={16} /> Add GST account</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const ref = useClickAway(open, setOpen);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me-notifications'], queryFn: () => api.get('/notifications'), refetchInterval: 120_000 });
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => qc.invalidateQueries({ queryKey: ['me-notifications'] }) });
  const unread = q.data?.unread || 0;
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="btn btn-ghost icon-btn" onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
        <Bell size={18} />
      </button>
      {unread > 0 && <span className="dot-badge">{unread > 9 ? '9+' : unread}</span>}
      {open && (
        <div className="menu right" style={{ width: 360 }}>
          <div className="row" style={{ padding: '6px 10px 8px' }}>
            <strong>Notifications</strong><div className="spacer" />
            {unread > 0 && <button className="btn btn-ghost btn-sm" onClick={() => readAll.mutate()}>Mark all read</button>}
          </div>
          {q.isLoading && <div className="muted small" style={{ padding: 10 }}>Loading…</div>}
          {q.data?.rows?.length === 0 && <div className="muted small" style={{ padding: 10 }}>You're all caught up.</div>}
          {q.data?.rows?.map((n) => (
            <div key={n.id} className="menu-item" style={{ alignItems: 'flex-start', opacity: Number(n.is_read) ? 0.6 : 1 }}>
              <span className="kpi-dot" style={{ marginTop: 6, background: n.type === 'overdue' ? 'var(--danger)' : n.type === 'due_today' ? 'var(--warning)' : 'var(--primary)' }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500 }}>{n.title}</div>
                <div className="muted small">{n.message}</div>
                <div className="muted" style={{ fontSize: 11 }}>{n.gst_account_name ? `${n.gst_account_name} · ` : ''}{date(n.created_at)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function NewMenu() {
  const [open, setOpen] = useState(false);
  const ref = useClickAway(open, setOpen);
  const nav = useNavigate();
  const { can } = useApp();
  const go = (p) => { setOpen(false); nav(p); };
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="btn btn-primary" onClick={() => setOpen((o) => !o)}><Plus size={16} /><span className="new-label">New</span></button>
      {open && (
        <div className="menu right" style={{ minWidth: 220 }}>
          {can('bills', 'edit') && <button className="menu-item" onClick={() => go('/bills?new=purchase')}><FileText size={16} /> Purchase bill</button>}
          {can('bills', 'edit') && <button className="menu-item" onClick={() => go('/bills?new=sale')}><FileText size={16} /> Sales invoice</button>}
          {can('payments', 'edit') && <button className="menu-item" onClick={() => go('/payments?new=out')}><Wallet size={16} /> Payment made</button>}
          {can('payments', 'edit') && <button className="menu-item" onClick={() => go('/payments?new=in')}><Wallet size={16} /> Payment received</button>}
          {can('parties', 'edit') && <button className="menu-item" onClick={() => go('/parties?new=1')}><Users size={16} /> Party</button>}
          {can('uploads', 'edit') && <button className="menu-item" onClick={() => go('/upload')}><ScanLine size={16} /> Upload a bill</button>}
        </div>
      )}
    </div>
  );
}

function Profile() {
  const { me, logout } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useClickAway(open, setOpen);
  const nav = useNavigate();
  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button className="btn btn-ghost" style={{ padding: '0 6px' }} onClick={() => setOpen((o) => !o)} aria-label="Account menu">
        <div className="acc-avatar all" style={{ borderRadius: '50%' }}>{initials(me?.user?.name)}</div>
      </button>
      {open && (
        <div className="menu right" style={{ minWidth: 240 }}>
          <div style={{ padding: '8px 10px' }}>
            <div style={{ fontWeight: 600 }}>{me?.user?.name}</div>
            <div className="muted small">{me?.user?.email}</div>
            <div className="muted small" style={{ textTransform: 'capitalize' }}>{me?.user?.role} · {me?.organization?.name}</div>
          </div>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => { setOpen(false); nav('/settings'); }}><Settings size={16} /> Settings</button>
          <button className="menu-item" onClick={logout}><LogOut size={16} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

// Phone: the five most used pages sit in the bottom bar, everything else is in this sheet.
const MOBILE_MAIN = ['/', '/bills', '/payments', '/parties'];
function MoreSheet({ onClose }) {
  const { can, logout } = useApp();
  const rest = NAV.flatMap(([, items]) => items).filter(([to, , , m]) => !MOBILE_MAIN.includes(to) && (!m || can(m)));
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="More pages">
        <div className="row" style={{ marginBottom: 8 }}>
          <strong>More</strong><div className="spacer" />
          <button className="btn btn-ghost icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="sheet-grid">
          {rest.map(([to, label, Icon]) => (
            <NavLink key={to} to={to} onClick={onClose} className={({ isActive }) => `sheet-link ${isActive ? 'active' : ''}`}><Icon size={22} />{label}</NavLink>
          ))}
          <button className="sheet-link" onClick={() => { onClose(); logout(); }}><LogOut size={22} />Sign out</button>
        </div>
      </div>
    </>
  );
}

export default function Layout() {
  const { can } = useApp();
  const [more, setMore] = useState(false);
  const loc = useLocation();
  useEffect(() => setMore(false), [loc.pathname]);
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">S</div>
          <div><div className="brand-name">Shrastha</div><div className="brand-sub">BILL REGISTER PRO</div></div>
        </div>
        {NAV.map(([group, items]) => {
          const visible = items.filter(([, , , m]) => !m || can(m));
          if (!visible.length) return null;
          return (
            <div key={group}>
              <div className="nav-label">{group}</div>
              {visible.map(([to, label, Icon]) => (
                <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}><Icon />{label}</NavLink>
              ))}
            </div>
          );
        })}
      </aside>
      <div className="main">
        <header className="topbar">
          <GstSwitcher />
          <div className="spacer" />
          <NewMenu />
          <Notifications />
          <Profile />
        </header>
        <main className="content"><Outlet /></main>
      </div>
      <nav className="mobile-nav">
        {[['/', 'Home', LayoutDashboard], ['/bills', 'Bills', FileText], ['/payments', 'Payments', Wallet], ['/parties', 'Parties', Users]].map(([to, l, I]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}><I size={20} />{l}</NavLink>
        ))}
        <button type="button" className={more ? 'active' : ''} onClick={() => setMore((m) => !m)} aria-label="More pages"><MenuIcon size={20} />More</button>
      </nav>
      {more && <MoreSheet onClose={() => setMore(false)} />}
    </div>
  );
}
