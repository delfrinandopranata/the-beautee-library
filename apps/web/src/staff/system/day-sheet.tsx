import { addDays } from '@tbl/domain';
import { Check, Printer } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty, Field, Input, Loaded } from '@/components/ui';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Calendar, useCalendar } from '../floor/data.ts';
import { useToday } from '../stock/parts.tsx';
import { useWords } from './data.ts';

const GONE = ['cancelled', 'no_show', 'expired', 'held'];
const HERE = ['arrived', 'in_service', 'completed'];
const STEPS = [1, 2, 3, 4, 5] as const;
const LINES = Array.from({ length: 6 }, (_, i) => `line-${i}`);

/** Paper for a day without the app. It shows no phone numbers, because a sheet lies around. */
export default function DaySheet() {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const date = dateOr(params.get('date'), today);
  const query = useCalendar(date, 1, true);
  return (
    <>
      <style>{'@media print { @page { size: A4; margin: 12mm } main { padding: 0 !important; max-width: none !important } }'}</style>
      <div className="no-print">
        <PageHeader
          title={t('system.sheet')}
          description={t('system.sheet_lead')}
          actions={
            <Button onClick={() => print()} disabled={!query.data}>
              <Printer aria-hidden /> {t('system.sheet_print')}
            </Button>
          }
        />
        <Field label={t('system.sheet_date')} className="mb-6 max-w-52">
          <Input
            type="date"
            required
            min={addDays(today, -1)}
            max={addDays(today, 60)}
            value={date}
            onChange={(e) => e.target.value && setParams(e.target.value === today ? {} : { date: e.target.value }, { replace: true })}
          />
        </Field>
      </div>
      <Loaded query={query}>
        {(c) => (
          <article className="sheet max-w-4xl" aria-label={t('system.sheet')}>
            <h2>
              {b.name}, {localDate(date, 'full')}
            </h2>
            <Paper calendar={c} />
          </article>
        )}
      </Loaded>
    </>
  );
}

/** A box to tick with a pen. What the app already knew is ticked, so nobody is asked to pay twice. */
function Tick({ on, label }: { on: boolean; label: string }) {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden className="inline-grid size-4 place-items-center border border-current">
        {on && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className={on ? 'font-bold' : undefined}>{label}</span>
      {on && <span className="sr-only">: {t('common.yes')}</span>}
    </span>
  );
}

function Paper({ calendar: c }: { calendar: Calendar }) {
  const { t, time, pick, priceRange, money } = useI18n();
  const { when } = useWords();
  const b = useBranch();
  const visits = c.visits.filter((v) => !GONE.includes(v.state));
  const lane = new Map(c.lanes.map((l) => [l.id, l]));
  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">{t('system.sheet_as_of', { when: when(c.asOf) })}</p>
      <h3 className="mt-6 mb-2">{t('system.sheet_visits')}</h3>
      {visits.length === 0 ? (
        <Empty title={t('system.sheet_none')}>{t('system.sheet_none_hint')}</Empty>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {visits.map((v) => {
            const places = new Set(
              c.claims.filter((x) => x.visitId === v.id).flatMap((x) => (lane.get(x.resourceId)?.kind === 'person' ? [] : [lane.get(x.resourceId)?.name ?? ''])),
            );
            return (
              <li
                key={v.id}
                className="grid break-inside-avoid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 py-3 max-[20rem]:grid-cols-1 sm:grid-cols-[3.5rem_1fr_auto] print:grid-cols-[3.5rem_1fr_auto]"
              >
                <span className="tabular font-bold">{time(v.starts, b.timeZone)}</span>
                <div className="min-w-0">
                  <p>
                    <span className="font-bold break-words">{v.client ?? t('notice.someone')}</span> <span className="whitespace-nowrap">{v.code}</span>
                  </p>
                  {c.items
                    .filter((i) => i.visitId === v.id)
                    .map((i) => (
                      <p key={i.id}>
                        {time(i.starts, b.timeZone)}–{time(i.ends, b.timeZone)} {pick({ id: i.titleId, en: i.titleEn })}
                        {i.staff && `, ${i.staff}`}
                      </p>
                    ))}
                  <p className="text-sm text-muted-foreground">
                    {[...places].filter(Boolean).join(', ')}
                    {places.size > 0 && ', '}
                    {v.priceState === 'agreed' ? priceRange(v.total, v.total) : t('system.sheet_from', { price: money(v.total) })}
                    {v.depositRequired > 0 && `. ${t('system.sheet_deposit', { price: money(v.depositRequired) })}`}
                  </p>
                </div>
                <p className="col-start-2 mt-2 flex flex-wrap gap-x-5 max-[20rem]:col-start-1 sm:col-start-3 sm:mt-0 print:col-start-3 print:mt-0">
                  <Tick on={HERE.includes(v.state)} label={t('system.sheet_arrived')} />
                  <Tick on={c.paid?.includes(v.id) ?? false} label={t('system.sheet_paid')} />
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <section className="mt-8 break-inside-avoid">
        <h3>{t('system.sheet_paper')}</h3>
        <p className="mb-2 text-sm text-muted-foreground">{t('system.sheet_paper_hint')}</p>
        {/* On paper the three columns to write a name, service and payment in are equally wide. On a phone they follow their words. */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard */}
        <section className="overflow-x-auto" aria-label={t('system.sheet_paper')} tabIndex={0}>
          <table className="w-full border-collapse sm:table-fixed print:table-fixed text-left text-sm [&_td]:h-9 [&_td]:border [&_td]:border-input [&_th]:border [&_th]:border-input [&_th]:p-1.5 [&_th]:align-top">
            <caption className="sr-only">{t('system.sheet_paper')}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-[4.25rem]">
                  {t('system.sheet_time')}
                </th>
                <th scope="col">{t('system.sheet_name')}</th>
                <th scope="col">{t('system.sheet_service')}</th>
                <th scope="col">{t('system.sheet_amount')}</th>
              </tr>
            </thead>
            <tbody>
              {LINES.map((l) => (
                <tr key={l}>
                  <td />
                  <td />
                  <td />
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </section>
      <section className="mt-8 break-inside-avoid">
        <h3 className="mb-2">{t('system.sheet_steps')}</h3>
        <ol className="grid max-w-prose list-decimal gap-1.5 pl-6">
          {STEPS.map((n) => (
            <li key={n}>{t(`system.sheet_step.${n}`)}</li>
          ))}
        </ol>
      </section>
    </>
  );
}
