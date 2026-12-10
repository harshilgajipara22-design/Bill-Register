import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { AppProvider } from './context/AppContext';
import App from './App';
import { applyTheme, getTheme } from './lib/theme';

applyTheme(getTheme());

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 20_000, retry: (n, e) => n < 1 && ![401, 403, 404].includes(e?.status), refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppProvider><App /></AppProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
