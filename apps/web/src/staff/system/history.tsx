import { useInfiniteQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty, Failed, Field, Input, Loading, Note, Select } from '@/components/ui';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useToday } from '../stock/parts.tsx';
import { type HistoryEntry, type HistoryPage, useWords } from './data.ts';

const SUBJECTS = ['visits', 'clients', 'care', 'money', 'stock', 'team', 'access', 'settings'] as const;
const KINDS = ['client', 'guest', 'system'] as const;

export default function History() {
  const { t, date } = useI18n();
  const { session } = useSession();
  const b = useBranch();
  const [params, setParams] = useSearchParams();
  const owner = session?.user?.kind === 'staff' && session.user.owner;
  const wide = owner && params.get('where') === 'salon';
  const subject = params.get('about') ?? '';
  const person = params.get('person') ?? '';
  const target = params.get('thing') ?? '';
  const until = params.get('until') ?? '';
  const today = useToday();
  const set = (key: string, value: string) =>
    setParams(
      (p) => {
        value ? p.set(key, value) : p.delete(key);
        return p;
      },
      { replace: true },
    );
  const list = useInfiniteQuery({
    queryKey: ['history', b.id, wide, subject, person, target, until],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ branchId: b.id });
      if (wide) q.set('salonWide', 'true');
      if (subject) q.set('subject', subject);
      if (person) q.set('person', person);
      if (target) q.set('target', target);
      if (until) q.set('until', until);
      if (pageParam) q.set('before', String(pageParam));
      return get<HistoryPage>(`/v1/audit?${q}`);
    },
    getNextPageParam: (page) => page.next,
  });
  const entries = list.data?.pages.flatMap((p) => p.entries) ?? [];
  const people = list.data?.pages[0]?.people ?? [];
  const days = new Map<string, HistoryEntry[]>();
  for (const e of entries) {
    const day = date(e.at, b.timeZone, 'full');
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  return (
    <>
      <PageHeader title={t('audit.title')} description={wide ? t('audit.lead_salon') : t('audit.lead', { branch: b.name })} />
      <div className={cn('mb-6 grid grid-cols-1 gap-4 min-[22.5rem]:grid-cols-2', owner ? 'md:grid-cols-4' : 'md:grid-cols-3 xl:max-w-3xl')}>
        {owner && (
          <Field label={t('audit.where')} className="max-md:col-span-full">
            <Select value={wide ? 'salon' : ''} onChange={(e) => set('where', e.target.value)}>
              <option value="">{b.name}</option>
              <option value="salon">{t('audit.salon_wide')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('audit.subject')}>
          <Select value={subject} onChange={(e) => set('about', e.target.value)}>
            <option value="">{t('audit.anything')}</option>
            {SUBJECTS.map((s) => (
              <option key={s} value={s}>
                {t(`audit.subject.${s}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('audit.person')}>
          <Select value={person} onChange={(e) => set('person', e.target.value)}>
            <option value="">{t('audit.anyone')}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`audit.by.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('audit.until')} className="max-md:col-span-full">
          <Input type="date" max={today} value={until} onChange={(e) => set('until', e.target.value)} />
        </Field>
      </div>
      {target && (
        <Note
          className="mb-6"
          action={
            <Button variant="outline" onClick={() => set('thing', '')}>
              {t('audit.show_all')}
            </Button>
          }
        >
          {t('audit.one_thing')}
        </Note>
      )}
      {list.isPending && <Loading />}
      {list.error && <Failed error={list.error} onRetry={() => list.refetch()} />}
      {list.data &&
        entries.length === 0 &&
        (list.hasNextPage ? <p className="text-muted-foreground">{t('audit.none_yet')}</p> : <Empty title={t('audit.none')}>{t('audit.none_hint')}</Empty>)}
      <div className="max-w-3xl">
        {[...days].map(([day, rows]) => (
          <section key={day} className="mb-8">
            <h2 className="mb-1 text-xl">{day}</h2>
            <ul className="divide-y divide-border border-y border-border">
              {rows.map((e) => (
                <Entry key={e.id} entry={e} focused={target !== ''} onOnly={(thing) => set('thing', thing)} />
              ))}
            </ul>
          </section>
        ))}
        {list.hasNextPage && (
          <Button variant="outline" busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {t('audit.older')}
          </Button>
        )}
      </div>
    </>
  );
}

function Entry({ entry: e, focused, onOnly }: { entry: HistoryEntry; focused: boolean; onOnly(target: string): void }) {
  const { t, time, money, pick } = useI18n();
  const { did, by } = useWords();
  const b = useBranch();
  const about = e.about && pick(e.about) !== e.who ? pick(e.about) : '';
  const link = 'inline-flex min-h-11 items-center underline underline-offset-4';
  return (
    <li className="grid grid-cols-[3.25rem_1fr] gap-x-3 pt-3 pb-1">
      <time className="tabular text-muted-foreground" dateTime={new Date(e.at * 1000).toISOString()}>
        {time(e.at, b.timeZone)}
      </time>
      {/* The code of a change is long, so beside the text there is only room for the links. */}
      <div className={cn('min-w-0', !focused && e.target && 'md:flex md:items-start md:justify-between md:gap-x-6')}>
        <div className="min-w-0">
          <p>
            <span className="font-bold">{by(e)}</span> {did(e.action)}
            {about && <span className="break-words">: {about}</span>}
            {e.amount !== null && <span className="tabular">, {money(Math.abs(e.amount))}</span>}
          </p>
          {e.alone && <p className="text-sm">{t('audit.alone')}</p>}
        </div>
        <p className={cn('flex flex-wrap items-center gap-x-5 text-sm', !focused && e.target && 'md:-mt-2.5 md:shrink-0 md:justify-end')}>
          {e.visit && (
            <Link className={link} to={`/team/calendar?visit=${e.visit.id}`}>
              {t('audit.see_visit', { code: e.visit.code })}
            </Link>
          )}
          {e.clientId && (
            <Link className={link} to={`/team/clients/${e.clientId}`}>
              {t('audit.see_client')}
            </Link>
          )}
          {e.target && !focused && (
            <button type="button" className={link} onClick={() => onOnly(e.target ?? '')}>
              {t('audit.same_thing')}
            </button>
          )}
          {/* A long code on every row hides what happened, so it stands with the changes to one thing. */}
          {(focused || !e.target) && <span className="py-2 break-all text-muted-foreground">{t('audit.reference', { code: e.requestId })}</span>}
        </p>
      </div>
    </li>
  );
}
