import { Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from './context/AppContext';
import Layout from './components/Layout';
import { ErrorState, Skeleton } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Bills from './pages/Bills';
import Payments from './pages/Payments';
import Parties from './pages/Parties';
import Ledger from './pages/Ledger';
import CashFlow from './pages/CashFlow';
import Reports from './pages/Reports';
import Upload from './pages/Upload';
import GstAccounts from './pages/GstAccounts';
import Team from './pages/Team';
import SettingsPage from './pages/Settings';

const Guard = ({ module, children }) => {
  const { can } = useApp();
  return module && !can(module) ? <ErrorState error={{ message: 'Your role does not include this section. Ask your owner for access.' }} /> : children;
};

export default function App() {
  const { token, booting, me, meLoading, meError, logout } = useApp();
  if (booting) return <div style={{ padding: 40 }} className="stack"><Skeleton h={40} w={300} /><Skeleton h={120} /></div>;
  if (!token) return <Login />;
  if (meLoading) return <div style={{ padding: 40 }} className="stack"><Skeleton h={40} w={300} /><Skeleton h={120} /><Skeleton h={300} /></div>;
  if (meError || !me) return <div style={{ padding: 40 }}><ErrorState error={meError} onRetry={logout} /></div>;
  return (
    <>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Guard module="dashboard"><Dashboard /></Guard>} />
          <Route path="bills" element={<Guard module="bills"><Bills /></Guard>} />
          <Route path="payments" element={<Guard module="payments"><Payments /></Guard>} />
          <Route path="parties" element={<Guard module="parties"><Parties /></Guard>} />
          <Route path="ledger" element={<Guard module="ledger"><Ledger /></Guard>} />
          <Route path="cash-flow" element={<Guard module="cashflow"><CashFlow /></Guard>} />
          <Route path="reports" element={<Guard module="reports"><Reports /></Guard>} />
          <Route path="upload" element={<Guard module="uploads"><Upload /></Guard>} />
          <Route path="gst-accounts" element={<Guard module="gst_accounts"><GstAccounts /></Guard>} />
          <Route path="team" element={<Guard module="team"><Team /></Guard>} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toasts />
    </>
  );
}

function Toasts() {
  const { toasts } = useApp();
  return <div className="toast-wrap">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind === 'err' ? 'err' : ''}`}>{t.msg}</div>)}</div>;
}
