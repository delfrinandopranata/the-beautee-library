import { type ReactNode, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Spread as Page, SessionFailed } from '@/components/page';
import { Button, Empty, Field, Input, Loading } from '@/components/ui';
import { setVisitToken } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { type Pick, writePlan } from '../book/plan.ts';

export { Spread as Page } from '@/components/page';

export function useClient() {
  const { session } = useSession();
  return { client: session?.user?.kind === 'client' ? session.user : null, staff: session?.user?.kind === 'staff', unknown: !session };
}

/** The way back from a page that is opened from the account. */
export function ToAccount() {
  const { t } = useI18n();
  return (
    <Link to="/account" className="mb-2 inline-flex min-h-11 items-center underline underline-offset-4">
      {t('site.nav.account')}
    </Link>
  );
}

/** Until it is known who is here, nobody is asked to sign in: they may well be signed in already. */
export function WhoIsHere({ title }: { title: string }) {
  const { loading } = useSession();
  return (
    <Page>
      {loading ? (
        <Loading />
      ) : (
        <>
          <PageHeader title={title} />
          <SessionFailed />
        </>
      )}
    </Page>
  );
}

/**
 * Read a private link once. The token leaves the address bar and history straight away and stays in
 * the memory of this page only, so a shared screen or a copied address does not give it away.
 */
export function useLinkToken(): { token: string; ready: boolean; replace(t: string): void } {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const given = /^#([\w-]{43})$/.exec(hash)?.[1] ?? '';
  const [token, setToken] = useState(given);
  const current = given || token;
  useLayoutEffect(() => {
    if (!given) return;
    setToken(given);
    navigate(pathname + search, { replace: true });
  }, [given, navigate, pathname, search]);
  useLayoutEffect(() => {
    setVisitToken(current);
    return () => setVisitToken('');
  }, [current]);
  return { token: current, ready: !given, replace: setToken };
}

/** Where a pasted private link leads. Only the page and the secret are taken from it, so it cannot lead to another site. */
export function pageOfLink(text: string): string | null {
  const link = /^(?:.*?(\/(?:visit|group|offer))\/?#|#)?([\w-]{43})$/.exec(text.trim());
  return link ? `${link[1] ?? '/visit'}#${link[2]}` : null;
}

/** An app on the home screen has no address bar, so a copied link needs a place to be pasted. */
export function PasteLink() {
  const { t } = useI18n();
  const go = useNavigate();
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="mt-8 grid max-w-xl gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const to = pageOfLink(value);
        setWrong(!to);
        if (to) go(to);
      }}
    >
      <Field label={t('account.paste_link')} hint={t('account.paste_link_hint')} error={wrong ? t('account.paste_link_wrong') : undefined}>
        <Input
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          required
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setWrong(false);
          }}
        />
      </Field>
      <div>
        <Button type="submit" variant="outline" disabled={!value.trim()}>
          {t('account.paste_link_open')}
        </Button>
      </div>
    </form>
  );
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
      <PasteLink />
    </Page>
  );
}

export function SignInNeeded({ title, next, children }: { title: string; next: string; children?: ReactNode }) {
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
      {children}
    </Page>
  );
}

/** The whole visit again, at the same outlet. What is no longer offered is left out on the booking page. */
export const bookAgain = (branch: string, items: readonly Pick[]) => `/book?${writePlan({ branch, picks: [...items], date: '' })}`;
