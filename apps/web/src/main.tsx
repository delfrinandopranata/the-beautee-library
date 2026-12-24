import './styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { ApiFailure } from '@/lib/api';
import { firstLocale, I18nProvider, loadLocale } from '@/lib/i18n';
import { registerWorker } from '@/lib/offline';
import { SessionProvider } from '@/lib/session';
import { router } from './app.tsx';

const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 5 * 60_000,
      // Answers such as "not allowed" will not change by asking again.
      // One 401 may only mean that a request beside this one just renewed the session.
      retry: (n, e) => e instanceof ApiFailure && (e.status === 401 ? n < 1 : n < 2 && (e.status === 0 || e.status >= 500)),
    },
    mutations: { networkMode: 'always' },
  },
});

registerWorker();
await loadLocale(firstLocale());
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <I18nProvider>
          <SessionProvider>
            <RouterProvider router={router} />
            <Toaster position="top-center" toastOptions={{ className: '!bg-popover !text-popover-foreground !border-border !text-base !font-sans' }} />
          </SessionProvider>
        </I18nProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
