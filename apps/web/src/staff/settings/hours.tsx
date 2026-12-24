import { addDays } from '@tbl/domain';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Confirm, Empty, Field, Input, Note, Switch } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type Affected, AffectedVisits, TimeInput, WEEK } from '../people/parts.tsx';
import { List, Row, Section, useToday } from '../stock/parts.tsx';
import { type Outlet, onSubmit, useOutletKeys } from './data.ts';

interface Span {
  key: string;
  opens: number;
  closes: number;
}
type Week = Record<number, Span[]>;
const span = (opens: number, closes: number): Span => ({ key: crypto.randomUUID(), opens, closes });

export function Hours({ outlet: o }: { outlet: Outlet }) {
  return (
    <div className="grid max-w-2xl gap-12">
      <WeekForm outlet={o} />
      <Closures outlet={o} />
    </div>
  );
}

function WeekForm({ outlet: o }: { outlet: Outlet }) {
  const { t } = useI18n();
  const b = useBranch();
  const [week, setWeek] = useState<Week>(() => Object.fromEntries(WEEK.map((d) => [d, o.hours.filter((h) => h.weekday === d).map((h) => span(h.opens, h.closes))])));
  const save = useAction({ refresh: useOutletKeys() });
  const first = WEEK.map((d) => week[d] ?? []).find((l) => l.length);
  const wrong = (list: Span[]) =>
    list.some((s) => s.opens >= s.closes) ? 'hours_order' : list.some((s) => list.some((x) => x !== s && x.opens < s.closes && s.opens < x.closes)) ? 'hours_overlap' : null;
  return (
    <section>
      <h2>{t('settings.weekly')}</h2>
      <p className="mb-3 mt-1 text-muted-foreground">{t('settings.weekly_hint')}</p>
      <form
        onSubmit={onSubmit(() =>
          save.run({
            method: 'PUT',
            path: `/v1/branches/${b.id}/hours`,
            body: { hours: WEEK.flatMap((weekday) => (week[weekday] ?? []).map(({ opens, closes }) => ({ weekday, opens, closes }))) },
          }),
        )}
      >
        <div className="divide-y divide-border border-y border-border">
          {WEEK.map((d) => {
            const list = week[d] ?? [];
            const problem = wrong(list);
            const change = (v: Span[]) => setWeek((w) => ({ ...w, [d]: v }));
            const set = (key: string, patch: Partial<Span>) => change(list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
            return (
              <fieldset key={d} className="py-2">
                <legend className="sr-only">{t(`people.day.${d}`)}</legend>
                <Switch
                  label={t(`people.day.${d}`)}
                  hint={list.length ? undefined : t('site.closed')}
                  checked={list.length > 0}
                  // A new day starts like the first open day, which is usually right.
                  onCheckedChange={(on) => change(on ? (first ? first.map((s) => span(s.opens, s.closes)) : [span(600, 1200)]) : [])}
                />
                {list.map((s) => (
                  <div key={s.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 pb-3">
                    <TimeInput label={t('settings.opens')} value={s.opens} onValue={(opens) => set(s.key, { opens })} />
                    <TimeInput end label={t('settings.closes')} value={s.closes} onValue={(closes) => set(s.key, { closes })} />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('settings.remove_hours', { day: t(`people.day.${d}`) })}
                      onClick={() => change(list.filter((x) => x.key !== s.key))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                ))}
                {problem && (
                  <Note tone="destructive" live>
                    {t(`error.${problem}`)}
                  </Note>
                )}
                {list.length === 1 && list[0] && list[0].closes < 1380 && (
                  <Button variant="link" onClick={() => list[0] && change([...list, span(list[0].closes + 60, Math.min(list[0].closes + 300, 1440))])}>
                    {t('settings.add_hours')}
                  </Button>
                )}
              </fieldset>
            );
          })}
        </div>
        <Button type="submit" className="mt-4" busy={save.busy} disabled={WEEK.some((d) => wrong(week[d] ?? []))}>
          {t('settings.save_hours')}
        </Button>
      </form>
    </section>
  );
}

function Closures({ outlet: o }: { outlet: Outlet }) {
  const { t, localDate, pick } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reasonId, setId] = useState('');
  const [reasonEn, setEn] = useState('');
  const [affected, setAffected] = useState<Affected[]>([]);
  const [reopen, setReopen] = useState<Outlet['closures'][number] | null>(null);
  const keys = [...useOutletKeys(), ['calendar']];
  const add = useAction<{ affected: Affected[] }>({
    refresh: keys,
    success: 'settings.closed_saved',
    onDone: (r) => {
      setAffected(r.affected);
      setFrom('');
      setTo('');
      setId('');
      setEn('');
    },
  });
  const remove = useAction({ refresh: keys, success: 'settings.reopened', onDone: () => setReopen(null) });
  const dates = (c: { dateFrom: string; dateTo: string }) => (c.dateFrom === c.dateTo ? localDate(c.dateFrom, 'full') : `${localDate(c.dateFrom)}–${localDate(c.dateTo)}`);
  return (
    <div>
      <Section title={t('settings.closures')} hint={t('settings.closures_hint')}>
        <AffectedVisits visits={affected} to={null} onClose={() => setAffected([])} />
        {o.closures.length === 0 ? (
          <Empty title={t('settings.no_closures')} />
        ) : (
          <List label={t('settings.closures')}>
            {o.closures.map((c) => (
              <Row
                key={c.id}
                title={dates(c)}
                detail={pick({ id: c.reasonId, en: c.reasonEn })}
                end={
                  <Button variant="outline" onClick={() => setReopen(c)}>
                    {t('settings.reopen')}
                  </Button>
                }
              />
            ))}
          </List>
        )}
      </Section>
      <form
        className="grid gap-5 sm:grid-cols-2"
        onSubmit={onSubmit(() => add.run({ path: `/v1/branches/${b.id}/closures`, body: { dateFrom: from, dateTo: to || from, reasonId, reasonEn: reasonEn || reasonId } }))}
      >
        <h3 className="sm:col-span-2">{t('settings.add_closure')}</h3>
        <Field label={t('settings.closed_from')}>
          <Input type="date" required min={today} max={addDays(today, 730)} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('settings.closed_to')} optional>
          <Input type="date" min={from || today} max={addDays(today, 730)} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('settings.reason_id')} hint={t('settings.reason_hint')}>
          <Input lang="id" required maxLength={120} value={reasonId} onChange={(e) => setId(e.target.value)} />
        </Field>
        <Field label={t('settings.reason_en')} hint={t('settings.english_fallback')} optional>
          <Input lang="en" maxLength={120} value={reasonEn} onChange={(e) => setEn(e.target.value)} />
        </Field>
        <Button type="submit" className="justify-self-start" busy={add.busy}>
          {t('settings.add_closure')}
        </Button>
      </form>
      {reopen && (
        <Confirm
          open
          destructive={false}
          onOpenChange={() => setReopen(null)}
          title={t('settings.reopen_ask', { dates: dates(reopen) })}
          body={t('settings.reopen_body')}
          action={t('settings.reopen')}
          busy={remove.busy}
          onConfirm={() => remove.run({ method: 'DELETE', path: `/v1/branches/${b.id}/closures/${reopen.id}` })}
        />
      )}
    </div>
  );
}
