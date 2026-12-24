import { type ReactNode, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty } from '@/components/ui';
import { setVisitToken } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';

export function Page({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-3xl px-5 py-8 pb-16">{children}</div>;
}

export function useClient() {
  const { session, loading } = useSession();
  return { client: session?.user?.kind === 'client' ? session.user : null, staff: session?.user?.kind === 'staff', loading };
}

/**
 * Read a private link once. The token leaves the address bar and history straight away and stays in
 * the memory of this page only, so a shared screen or a copied address does not give it away.
 */
export function useLinkToken(): { token: string; ready: boolean; replace(t: string): void } {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const given = /^#([\w-]{43})$/.exec(hash)?.[1] ?? '';
  const [token, setToken] = useState(given);
  const current = given || token;
  useLayoutEffect(() => {
    if (!given) return;
    setToken(given);
    navigate(pathname, { replace: true });
  }, [given, navigate, pathname]);
  useLayoutEffect(() => {
    setVisitToken(current);
    return () => setVisitToken('');
  }, [current]);
  return { token: current, ready: !given, replace: setToken };
}

/** Shown when a private page is opened without its link, for example after a reload. */
export function LinkNeeded({ title }: { title: string }) {
  const { t } = useI18n();
  const { client } = useClient();
  return (
    <Page>
      <PageHeader title={title} />
      <Empty
        title={t('account.link_needed')}
        action={
          <Button asChild variant="outline">
            <Link to="/visits">{t(client ? 'account.my_visits' : 'account.sign_in_instead')}</Link>
          </Button>
        }
      >
        {t('account.link_needed_hint')}
      </Empty>
    </Page>
  );
}

export function SignInNeeded({ title, next }: { title: string; next: string }) {
  const { t } = useI18n();
  const { staff } = useClient();
  return (
    <Page>
      <PageHeader title={title} />
      <Empty
        title={t(staff ? 'account.team_session' : 'account.sign_in_first')}
        action={
          <Button asChild>
            <Link to={staff ? '/team' : `/account?next=${encodeURIComponent(next)}`}>{t(staff ? 'account.to_team' : 'account.sign_in')}</Link>
          </Button>
        }
      >
        {t(staff ? 'account.team_session_hint' : 'account.sign_in_first_hint')}
      </Empty>
    </Page>
  );
}

export function openCalendarFile(file: { name: string; ics: string }): void {
  const url = URL.createObjectURL(new Blob([file.ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const bookAgain = (items: readonly { serviceId: string; staffId: string | null }[]) => {
  const [first] = items;
  return first ? `/book?service=${first.serviceId}${first.staffId ? `&staff=${first.staffId}` : ''}` : '/book';
};
