import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useDay, useOutlet } from '../clients/data.ts';
import { StepsLeft } from '../settings/steps-left.tsx';
import { List, Section, useToday } from '../stock/parts.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { type Period, PeriodPicker, usePeriod } from './period.tsx';
import { Figure, type RecordKind, RecordsSheet } from './records.tsx';

const STATES = ['confirmed', 'arrived', 'in_service', 'completed', 'cancelled', 'no_show'] as const;
const CHANNELS = ['cash', 'qris', 'transfer', 'card'] as const;
interface Side {
  net: number;
  service: number;
  retail: number;
  otherIncome: number;
  tickets: number;
  averageTicket: number | null;
  bookings: number;
  states: Partial<Record<(typeof STATES)[number], number>>;
  received: number;
  channels: Partial<Record<(typeof CHANNELS)[number], number>>;
  returned: number;
  costs: { goods: number; commission: number; otherDirect: number; expenses: number; result: number } | null;
}
const WAITING = ['unbilled', 'unverified', 'unposted', 'uncosted', 'expenses', 'events'] as const;
interface Overview {
  asOf: number;
  cutoff: number;
  complete: boolean;
  running: boolean;
  waiting: Record<(typeof WAITING)[number], number>;
  range: Period;
  previousRange: Period;
  current: Side;
  previous: Side;
  future: { visits: number; agreed: number; estimateLow: number; estimateHigh: number };
  outstanding: { invoices: number; amount: number };
  depositsHeld: number;
}
const DEFINED = ['net', 'average', 'received', 'future', 'deposits', 'result', 'compare'] as const;

export default function OverviewPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('today', ['today', 'week', 'month', 'last_month', 'quarter'], 366);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['overview', branch.id, from, to],
    queryFn: () => get<Overview>(at(`reports/overview?from=${from}&to=${to}`)),
    enabled: !period.problem,
    // Long periods read a lot of history and hardly change during the day.
    refetchInterval: from === to ? 300_000 : 1_800_000,
  });
  return (
    <div className="@container max-w-6xl">
      <PageHeader title={t('insight.overview')} description={t('insight.overview_hint', { outlet: branch.name })} />
      <StepsLeft />
      <Attention />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Overview }) {
  const { t, money, number, priceRange } = useI18n();
  const { moment } = useFigures();
  const period = d.range;
  const now = d.current;
  const was = d.previous;
  const open = WAITING.filter((k) => d.waiting[k] > 0);
  const row = (kind: RecordKind, value: number, before: number) => ({ kind, value, before });
  return (
    <>
      <Note
        tone={d.complete ? 'success' : d.running && !open.length ? 'info' : 'attention'}
        className="mb-8"
        title={t(d.complete ? 'insight.complete' : d.running && !open.length ? 'insight.running' : 'insight.incomplete', { time: moment(d.cutoff) })}
      >
        {open.length > 0 && (
          <ul className="list-disc pl-5">
            {open.map((k) => (
              <li key={k}>
                {k === 'events' || k === 'expenses' ? (
                  t(`insight.waiting.${k}`, { n: d.waiting[k] })
                ) : (
                  <Figure kind={k} label={t(`insight.kind.${k}`)} period={period} className="font-normal">
                    {t(`insight.waiting.${k}`, { n: d.waiting[k] })}
                  </Figure>
                )}
              </li>
            ))}
          </ul>
        )}
      </Note>

      <div className="grid items-start gap-x-10 @4xl:grid-cols-2">
        <Section title={t('insight.sales')} hint={<Before range={d.previousRange} />}>
          <div className="mb-4">
            <Figure kind="net" label={t('insight.kind.net')} period={period} className="font-serif text-4xl">
              {money(now.net)}
            </Figure>
            <p>
              {t('insight.net_line')} <Change now={now.net} was={was.net} amount />
            </p>
          </div>
          <Lines
            period={period}
            amount
            rows={[
              row('service', now.service, was.service),
              row('retail', now.retail, was.retail),
              row('returned', now.returned, was.returned),
              row('other_income', now.otherIncome, was.otherIncome),
            ]}
          >
            <Line label={t('insight.average')} value={now.averageTicket === null ? t('common.unavailable') : money(now.averageTicket)}>
              {t('insight.average_from', { n: number(now.tickets) })}
            </Line>
          </Lines>
        </Section>

        <Section title={t('insight.bookings')} hint={t('insight.bookings_hint')}>
          <Lines
            period={period}
            rows={[row('bookings', now.bookings, was.bookings), ...STATES.filter((s) => now.states[s] || was.states[s]).map((s) => row(s, now.states[s] ?? 0, was.states[s] ?? 0))]}
          />
        </Section>

        <Section title={t('insight.money_in')} hint={t('insight.money_in_hint')}>
          <Lines period={period} amount rows={[row('received', now.received, was.received)]}>
            <Line
              label={t('insight.kind.outstanding')}
              value={
                <Figure kind="outstanding" label={t('insight.kind.outstanding')} period={period}>
                  {money(d.outstanding.amount)}
                </Figure>
              }
            >
              {t('insight.bills', { n: d.outstanding.invoices })}
            </Line>
            <Line
              label={t('insight.kind.deposits')}
              value={
                <Figure kind="deposits" label={t('insight.kind.deposits')} period={period}>
                  {money(d.depositsHeld)}
                </Figure>
              }
            >
              {t('insight.deposits_hint')}
            </Line>
            <Line
              label={t('insight.kind.future')}
              value={
                <Figure kind="future" label={t('insight.kind.future')} period={period}>
                  {money(d.future.agreed)}
                </Figure>
              }
            >
              {t('insight.future_visits', { n: number(d.future.visits) })}
              {d.future.estimateHigh > 0 && ` ${t('insight.future_estimates', { range: priceRange(d.future.estimateLow, d.future.estimateHigh) })}`}
            </Line>
          </Lines>
        </Section>
        {CHANNELS.some((c) => now.channels[c] || was.channels[c]) && (
          <Bars
            title={t('insight.by_channel')}
            valueHead={t('insight.this_period')}
            legend={{ value: t('insight.this_period'), against: t('insight.period_before') }}
            format={money}
            rows={CHANNELS.filter((c) => now.channels[c] || was.channels[c]).map((c) => ({
              key: c,
              label: t(`insight.channel.${c}`),
              value: now.channels[c] ?? 0,
              against: was.channels[c] ?? 0,
            }))}
          />
        )}

        {now.costs && was.costs && (
          <Section title={t('insight.costs')} hint={t('insight.costs_hint')}>
            <Lines
              period={period}
              amount
              rows={[
                row('goods', now.costs.goods, was.costs.goods),
                row('commission', now.costs.commission, was.costs.commission),
                row('other_direct', now.costs.otherDirect, was.costs.otherDirect),
                row('expenses', now.costs.expenses, was.costs.expenses),
                row('result', now.costs.result, was.costs.result),
              ]}
            />
          </Section>
        )}
      </div>
      <Definitions items={DEFINED.filter((k) => k !== 'result' || now.costs).map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}

function Before({ range }: { range: Period }) {
  const { t, localDate } = useI18n();
  return range.from === range.to
    ? t('insight.compared_day', { date: localDate(range.from, 'medium') })
    : t('insight.compared', { from: localDate(range.from, 'medium'), to: localDate(range.to, 'medium') });
}

/** The difference in words. A share of nothing is not a percentage. */
function Change({ now, was, amount }: { now: number; was: number; amount?: boolean }) {
  const { t, money, number } = useI18n();
  const write = amount ? money : number;
  if (now === was) return t('insight.same_as_before');
  if (was <= 0) return t('insight.was', { was: write(was) });
  const share = Math.round(((now - was) / was) * 100);
  return t(share >= 0 ? 'insight.up' : 'insight.down', { n: number(Math.abs(share)), was: write(was) });
}

function Lines({ rows, period, amount, children }: { rows: { kind: RecordKind; value: number; before: number }[]; period: Period; amount?: boolean; children?: ReactNode }) {
  const { t, money, number } = useI18n();
  return (
    <List>
      {rows.map((r) => (
        <Line
          key={r.kind}
          label={t(`insight.kind.${r.kind}`)}
          value={
            <Figure kind={r.kind} label={t(`insight.kind.${r.kind}`)} period={period}>
              {amount ? money(r.value) : number(r.value)}
            </Figure>
          }
        >
          <Change now={r.value} was={r.before} amount={amount ?? false} />
        </Line>
      ))}
      {children}
    </List>
  );
}

function Line({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-1.5">
      <span className="min-w-0 flex-1 basis-40">
        <span className="block font-bold">{label}</span>
        {children && <span className="block text-sm text-muted-foreground">{children}</span>}
      </span>
      <span className="tabular min-h-11 content-center font-bold [&_button]:justify-end">{value}</span>
    </li>
  );
}

const PLACES = {
  reviews: '/team/reviews',
  privacy: '/team/privacy',
  messages: '/team/follow-up',
  waivers: '/team/deposits',
  expenses: '/team/expenses',
  settlements: '/team/settlements',
} as const;
type AttentionKind = 'visits_decide' | 'cases' | 'unbilled' | 'unpaid' | 'unverified' | keyof typeof PLACES;

function Attention() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const today = useToday();
  const day = useDay();
  const [open, setOpen] = useState<Exclude<AttentionKind, keyof typeof PLACES> | null>(null);
  const q = useQuery({
    queryKey: ['attention', branch.id],
    queryFn: () => get<{ items: { kind: AttentionKind; n: number; since: number | null }[] }>(at('reports/attention')),
    refetchInterval: 120_000,
  });
  const line = 'flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 px-4 py-2 text-left hover:bg-secondary';
  return (
    <Section title={t('insight.attention')}>
      <Loaded query={q} rows={2}>
        {({ items }) =>
          items.length ? (
            <List label={t('insight.attention')}>
              {items.map((i) => {
                const text = (
                  <>
                    <span className="font-bold">{t(`insight.attention.${i.kind}`, { n: i.n })}</span>
                    {i.since !== null && <span className="text-sm text-muted-foreground">{t('insight.oldest', { date: day(i.since) })}</span>}
                  </>
                );
                const place = i.kind in PLACES ? PLACES[i.kind as keyof typeof PLACES] : null;
                return (
                  <li key={i.kind}>
                    {place ? (
                      <Link to={place} className={line}>
                        {text}
                      </Link>
                    ) : (
                      <button type="button" className={line} onClick={() => setOpen(i.kind as Exclude<AttentionKind, keyof typeof PLACES>)}>
                        {text}
                      </button>
                    )}
                  </li>
                );
              })}
            </List>
          ) : (
            <p className="text-muted-foreground">{t('insight.attention_none')}</p>
          )
        }
      </Loaded>
      {open && <RecordsSheet kind={open} label={t(`insight.kind.${open}`)} period={{ from: addDays(today, -60), to: today }} onClose={() => setOpen(null)} />}
    </Section>
  );
}
