import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Confirm, Empty, Field, Input, Loaded, PartFailed, Sheet } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { WishFields, WishText, type WishValue, wishProblem } from '@/components/wish';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { writePlan } from '../book/plan.ts';
import { bookAgain, Page, PasteLink, SignInNeeded, useClient, WhoIsHere } from './parts.tsx';

interface Listed {
  id: string;
  code: string;
  state: VisitState;
  starts: number;
  ends: number;
  holdExpires: number | null;
  branch: string;
  branchSlug: string;
  timeZone: string;
  items: { serviceId: string; title: Bilingual; staffId: string | null; staff: string | null; optionIds: string[] }[];
}
interface Visits {
  upcoming: Listed[];
  past: Listed[];
  next: string | null;
}

export default function VisitsPage() {
  const { t } = useI18n();
  const { client, staff, unknown } = useClient();
  if (unknown) return <WhoIsHere title={t('account.my_visits')} />;
  if (!client)
    return (
      <SignInNeeded title={t('account.my_visits')} next="/visits">
        {!staff && <PasteLink />}
      </SignInNeeded>
    );
  return <Mine />;
}

function Mine() {
  const { t } = useI18n();
  const q = useInfiniteQuery({
    queryKey: ['my-visits', 'pages'],
    queryFn: ({ pageParam }) => get<Visits>(`/v1/me/visits${pageParam ? `?cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (p) => p.next,
  });
  return (
    <Page>
      <PageHeader
        title={t('account.my_visits')}
        actions={
          <Button asChild>
            <Link to="/book">{t('account.book')}</Link>
          </Button>
        }
      />
      <Loaded query={q}>
        {({ pages }) => {
          const upcoming = pages[0]?.upcoming ?? [];
          const past = pages.flatMap((p) => p.past);
          return (
            <div className="grid gap-10">
              <section>
                <h2 className="mb-3">{t('account.upcoming')}</h2>
                {upcoming.length ? <Rows visits={upcoming} /> : <Empty title={t('account.upcoming_empty')}>{t('account.upcoming_empty_hint')}</Empty>}
              </section>
              <Again />
              <Waiting />
              {past.length > 0 && (
                <section>
                  <h2 className="mb-3">{t('account.past')}</h2>
                  <Rows visits={past} past />
                  {q.hasNextPage && (
                    <Button variant="outline" className="mt-4" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                      {t('account.more')}
                    </Button>
                  )}
                </section>
              )}
              <LinkEarlier />
            </div>
          );
        }}
      </Loaded>
    </Page>
  );
}

function Rows({ visits, past }: { visits: Listed[]; past?: boolean }) {
  const { t, pick, date, time, zone } = useI18n();
  return (
    <ul className="border-t border-border">
      {visits.map((v) => (
        <li key={v.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
          <Link to={`/visits/${v.id}`} className="grid min-w-0 flex-1 basis-60 gap-0.5 rounded-md hover:underline">
            <span className="tabular text-lg font-bold">
              {date(v.starts, v.timeZone, past ? 'medium' : 'full')},{' '}
              <span className="whitespace-nowrap">
                {time(v.starts, v.timeZone)} {zone(v.timeZone)}
              </span>
            </span>
            <span>{v.items.map((i) => pick(i.title)).join(', ')}</span>
            <span className="text-muted-foreground">{v.branch}</span>
          </Link>
          <span className="flex flex-wrap items-center gap-3">
            <StateBadge state={v.state} deposit={v.holdExpires !== null} />
            {past && v.items.length > 0 && (
              <Button asChild variant="outline">
                <Link to={bookAgain(v.branchSlug, v.items)}>{t('account.book_again')}</Link>
              </Button>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface Due {
  serviceId: string;
  title: Bilingual;
  staffId: string | null;
  optionIds: string[];
  branchSlug: string;
  timeZone: string;
  last: number;
  due: number;
  /** The day has come. */
  late: boolean;
  date: string;
}

/** What the client had before and when it is good to have it again. Booking it goes through the normal search for a free time. */
function Again() {
  const { t, pick, date } = useI18n();
  const q = useQuery({ queryKey: ['my-visits', 'again'], queryFn: () => get<{ services: Due[] }>('/v1/me/again') });
  const services = q.data?.services ?? [];
  if (!services.length) return <PartFailed query={q} part={t('account.again')} />;
  return (
    <section aria-labelledby="again">
      <h2 id="again" className="mb-3">
        {t('account.again')}
      </h2>
      <ul className="border-t border-border">
        {services.map((s) => (
          <li key={s.serviceId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
            <span className="grid min-w-0 flex-1 basis-60 gap-0.5">
              <span className="font-bold">{pick(s.title)}</span>
              <span className="text-muted-foreground">
                {t(s.late ? 'account.again_now' : 'account.again_around', { last: date(s.last, s.timeZone, 'medium'), due: date(s.due, s.timeZone, 'medium') })}
              </span>
            </span>
            <Button asChild variant="outline">
              <Link to={`/book?${writePlan({ branch: s.branchSlug, picks: [s], date: s.date })}`} aria-label={t('account.again_book_label', { service: pick(s.title) })}>
                {t('account.again_book')}
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Entry extends WishValue {
  id: string;
  services: Bilingual[];
  staff: string | null;
  branch: string;
  timeZone: string;
  version: number;
  offer: { id: string; starts: number; expiresAt: number } | null;
}

function Waiting() {
  const { t, pick, date, time } = useI18n();
  const q = useQuery({ queryKey: ['my-waitlist'], queryFn: () => get<{ items: Entry[] }>('/v1/me/waitlist') });
  const [changing, setChanging] = useState<Entry | null>(null);
  const [leaving, setLeaving] = useState<Entry | null>(null);
  const leave = useAction({ refresh: [['my-waitlist']], success: 'account.waitlist_left', onDone: () => setLeaving(null) });
  const items = q.data?.items ?? [];
  if (!items.length) return <PartFailed query={q} part={t('account.waitlist')} />;
  return (
    <section>
      <h2 className="mb-3">{t('account.waitlist')}</h2>
      <ul className="border-t border-border">
        {items.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3">
            <span className="grid min-w-0 flex-1 basis-60 gap-0.5">
              <span className="font-bold">{e.services.map(pick).join(', ')}</span>
              <span className="text-muted-foreground">
                <WishText value={e} />, {e.branch}
              </span>
              {e.offer && (
                <span>
                  <Badge tone="attention">{t('account.offer_open', { date: date(e.offer.starts, e.timeZone), time: time(e.offer.starts, e.timeZone) })}</Badge>
                </span>
              )}
            </span>
            <span className="flex flex-wrap gap-2">
              {e.offer ? (
                <Button asChild>
                  <Link to={`/offer/${e.offer.id}`}>{t('account.offer_see')}</Link>
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setChanging(e)}>
                  {t('account.waitlist_change')}
                </Button>
              )}
              <Button variant="outline" onClick={() => setLeaving(e)}>
                {t('account.waitlist_leave')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <Confirm
        open={leaving !== null}
        onOpenChange={(o) => !o && setLeaving(null)}
        title={t('account.waitlist_leave_title')}
        body={t('account.waitlist_leave_body')}
        action={t('account.waitlist_leave')}
        busy={leave.busy}
        onConfirm={() => leaving && leave.run({ path: `/v1/me/waitlist/${leaving.id}/leave` })}
      />
      {changing && <ChangeWish entry={changing} onClose={() => setChanging(null)} />}
    </section>
  );
}

/** Other days or hours for the same services, without losing the turn. */
function ChangeWish({ entry: e, onClose }: { entry: Entry; onClose(): void }) {
  const { t, pick } = useI18n();
  const today = toLocal(Math.floor(Date.now() / 1000), e.timeZone).date;
  const [wish, setWish] = useState<WishValue>({ dateFrom: e.dateFrom, dateTo: e.dateTo, minuteFrom: e.minuteFrom, minuteTo: e.minuteTo, weekdays: e.weekdays });
  const save = useAction({ refresh: [['my-waitlist']], success: 'account.waitlist_changed', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('account.waitlist_change')}
      description={`${e.services.map(pick).join(', ')}. ${t('account.waitlist_change_hint')}`}
      footer={
        <Button
          busy={save.busy}
          disabled={wishProblem(wish) !== null}
          onClick={() => save.run({ method: 'PUT', path: `/v1/me/waitlist/${e.id}`, body: { ...wish, version: e.version } })}
        >
          {t('common.save')}
        </Button>
      }
    >
      <WishFields value={wish} onValue={setWish} min={[today, e.dateFrom].sort()[0] ?? today} />
    </Sheet>
  );
}

/** Earlier visits need proof: their private link, or a code read out at the desk. */
function LinkEarlier() {
  const { t } = useI18n();
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState(false);
  const add = useAction<{ linked: number }>({ success: 'account.linked', refresh: [['my-visits']], onDone: () => setValue('') });
  const submit = () => {
    const text = value.trim();
    const token = /(?:^|#)([\w-]{43})$/.exec(text)?.[1];
    const code = text.toUpperCase().replace(/[\s-]/g, '');
    const body = token ? { token } : /^[A-Z2-9]{8}$/.test(code) ? { code } : null;
    setWrong(!body);
    if (body) add.run({ path: '/v1/me/visits/link', body });
  };
  return (
    <section className="grid max-w-xl gap-3">
      <h2>{t('account.link_earlier')}</h2>
      <p className="text-muted-foreground">{t('account.link_earlier_hint')}</p>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('account.link_or_code')} error={wrong ? t('account.link_or_code_wrong') : undefined}>
          <Input autoComplete="off" required value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div>
          <Button type="submit" variant="outline" busy={add.busy} disabled={!value.trim()}>
            {t('account.link_earlier_add')}
          </Button>
        </div>
      </form>
    </section>
  );
}
