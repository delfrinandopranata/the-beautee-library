import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { PasswordInput } from '@/components/password.tsx';
import { Button, Empty, Failed, Field, Input, TabPanel, Tabs } from '@/components/ui';
import { get } from '@/lib/api';
import { firstWrong } from '@/lib/first-wrong';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { remember } from '@/lib/store';
import { useAction } from '@/lib/use-action';
import { PasswordFields } from '../../staff/access/parts.tsx';
import { Page, useClient, WhoIsHere } from './parts.tsx';
import { Devices, PasswordChange, PreferenceForm, ProfileForm } from './settings.tsx';

/** Only paths inside the client's own area are followed after signing in. */
const safeNext = (v: string | null) => (v && /^\/(visits|visit|offer|account|book|waitlist|privacy)(\/[\w-]*)*$/.test(v) ? v : null);

export default function AccountPage() {
  const { t } = useI18n();
  const { client, staff, unknown } = useClient();
  if (unknown) return <WhoIsHere title={t('account.title')} />;
  if (client) return <Signed name={client.name} />;
  if (staff)
    return (
      <Page>
        <PageHeader title={t('account.title')} />
        <Empty
          title={t('account.team_session')}
          action={
            <Button asChild>
              <Link to="/team">{t('account.to_team')}</Link>
            </Button>
          }
        >
          {t('account.team_session_hint')}
        </Empty>
      </Page>
    );
  return <Door />;
}

function Door() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('new') === '1' ? 'register' : 'login');
  const next = safeNext(params.get('next'));
  return (
    <Page>
      <PageHeader title={t('account.title')} description={t('account.door_hint')} />
      <div className="max-w-md">
        <Tabs
          label={t('account.title')}
          value={tab}
          onValue={setTab}
          tabs={[
            { value: 'login', label: t('account.sign_in') },
            { value: 'register', label: t('account.register') },
          ]}
        >
          <TabPanel value="login">
            <SignIn next={next} />
          </TabPanel>
          <TabPanel value="register">
            <Register next={next} />
          </TabPanel>
        </Tabs>
        <p className="mt-8 border-t border-border pt-4">
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/gift">
            {t('fin.gift_title')}
          </Link>
        </p>
      </div>
    </Page>
  );
}

function useDoor(next: string | null) {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (work: () => Promise<unknown>) => {
    setWorking(true);
    setError(null);
    try {
      await work();
      await refresh();
      if (next) navigate(next, { replace: true });
    } catch (e) {
      setError(e);
      setWorking(false);
    }
  };
  return { working, error, run };
}

function SignIn({ next }: { next: string | null }) {
  const { t } = useI18n();
  const door = useDoor(next);
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction({ success: null, quiet: true });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void door.run(async () => {
      const proof = await passwordProof('client', handle, password);
      await action.runAsync({ path: '/v1/auth/login', body: { kind: 'client', handle: handle.trim(), proof } });
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-5">
      {door.error !== null && <Failed error={door.error} />}
      <Field label={t('common.email')}>
        <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Field label={t('account.password')}>
        <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" busy={door.working}>
        {t('account.sign_in')}
      </Button>
      <p>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/account/reset">
          {t('account.forgot')}
        </Link>
      </p>
    </form>
  );
}

function Register({ next }: { next: string | null }) {
  const { t, locale } = useI18n();
  const door = useDoor(next);
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const action = useAction({ success: 'account.registered', quiet: true });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (passwordProblem(password, handle)) return firstWrong(e.currentTarget);
    void door.run(async () => {
      const proof = await passwordProof('client', handle, password);
      await action.runAsync({ path: '/v1/account/register', body: { handle: handle.trim(), name: name.trim(), phone: phone.trim(), locale, proof } });
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-5">
      <p className="text-muted-foreground">{t('account.register_hint')}</p>
      {door.error !== null && <Failed error={door.error} />}
      <Field label={t('common.name')}>
        <Input autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t('common.email')} hint={t('account.email_hint')}>
        <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Field label={t('common.phone')} optional>
        <Input type="tel" autoComplete="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
      </Field>
      <PasswordFields value={password} onValue={setPassword} handle={handle} show={tried} />
      <Button type="submit" size="lg" busy={door.working}>
        {t('account.register')}
      </Button>
    </form>
  );
}

function Signed({ name }: { name: string }) {
  const { t, pick, date, time } = useI18n();
  const { refresh } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = ['details', 'preferences', 'security'].find((x) => x === params.get('tab')) ?? 'details';
  const inbox = useQuery({ queryKey: ['notices'], queryFn: () => get<{ unread: number }>('/v1/me/notices?limit=30') });
  const out = useAction({ success: null, onDone: refresh });
  const unread = inbox.data?.unread ?? 0;
  const visits = useQuery({ queryKey: ['my-visits'], queryFn: () => get<{ upcoming: { starts: number; timeZone: string; items: { title: Bilingual }[] }[] }>('/v1/me/visits') });
  const next = visits.data?.upcoming[0];
  // A client on this device opens the installed app on the site again.
  useEffect(() => remember('opens', null), []);
  return (
    <Page>
      <PageHeader
        title={name}
        actions={
          <Button variant="outline" busy={out.busy} onClick={() => out.run({ path: '/v1/auth/logout' })}>
            {t('account.sign_out')}
          </Button>
        }
      />
      <ul className="mb-8 border-t border-border">
        {[
          {
            to: '/visits',
            label: t('account.my_visits'),
            detail:
              next && [`${date(next.starts, next.timeZone)}, ${time(next.starts, next.timeZone)}`, next.items.map((i) => pick(i.title)).join(', ')].filter(Boolean).join(', '),
          },
          { to: '/account/prepaid', label: t('fin.my_prepaid') },
          { to: '/account/notices', label: unread ? t('account.notices_new', { count: unread }) : t('account.notices') },
        ].map((x) => (
          <li key={x.to} className="border-b border-border">
            <Link to={x.to} className="flex min-h-13 items-center justify-between gap-3 font-bold underline-offset-4 hover:underline">
              <span className="min-w-0 py-2">
                {x.label}
                {x.detail && <span className="tabular block font-normal text-muted-foreground">{t('account.next_visit', { visit: x.detail })}</span>}
              </span>{' '}
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <Tabs
        label={t('account.title')}
        value={tab}
        onValue={(v) => setParams({ tab: v }, { replace: true, preventScrollReset: true })}
        tabs={[
          { value: 'details', label: t('account.details') },
          { value: 'preferences', label: t('account.preferences') },
          { value: 'security', label: t('account.security') },
        ]}
      >
        <TabPanel value="details">
          <ProfileForm />
        </TabPanel>
        <TabPanel value="preferences">
          <PreferenceForm />
        </TabPanel>
        <TabPanel value="security">
          <div className="grid gap-10">
            <Devices />
            <PasswordChange />
          </div>
        </TabPanel>
      </Tabs>
    </Page>
  );
}
