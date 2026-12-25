import './styles.css';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { ApiFailure } from '@/lib/api';
import { firstLocale, I18nProvider, loadLocale } from '@/lib/i18n';
import { registerWorker } from '@/lib/offline';
import { SessionProvider } from '@/lib/session';
import { openFirst, router } from './app.tsx';

/** Refused because nobody is signed in any more: look at the session again, so the page can ask for a new sign-in. */
const onError = (e: unknown) => {
  if (e instanceof ApiFailure && e.code === 'sign_in_required') void queries.invalidateQueries({ queryKey: ['session'] });
};
const queries: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError }),
  mutationCache: new MutationCache({ onError }),
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      gcTime: 5 * 60_000,
      // Answers such as "not allowed" will not change by asking again.
      retry: (n, e) => n < 2 && e instanceof ApiFailure && (e.status === 0 || e.status >= 500),
    },
    mutations: { networkMode: 'always' },
  },
});

registerWorker();
await Promise.all([loadLocale(firstLocale()), openFirst()]);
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
