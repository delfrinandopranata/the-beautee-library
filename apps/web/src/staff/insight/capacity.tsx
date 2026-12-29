import { useQuery } from '@tanstack/react-query';
import type { Why } from '@/components/cancel-why';
import { PageHeader } from '@/components/chrome';
import { Facts, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section } from '../stock/parts.tsx';
import { type BusySlot, BusyWeek } from './busy-week.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';
import { WideTable } from './wide-table.tsx';

type Lost = 'unbooked' | 'break' | 'training' | 'leave' | 'blocked' | 'chair_downtime' | 'late_cancellation' | 'no_show';
interface Capacity {
  asOf: number;
  running: boolean;
  total: {
    staffed: number;
    staffedSoFar: number;
    booked: number;
    worked: number;
    overtime: number;
    chairOpen: number;
    chairOccupied: number;
    cleaning: number;
    utilization: number | null;
    bookedShare: number | null;
    occupancy: number | null;
  };
  staff: { id: string; name: string; staffed: number; staffedSoFar: number; booked: number; worked: number; overtime: number }[];
  chairs: { id: string; name: string; open: number; occupied: number; cleaning: number; downtime: number }[];
  week: BusySlot[];
  lost: { reason: Lost; minutes: number }[];
  bookings: {
    total: number;
    cancelled: number;
    late: number;
    noShow: number;
    resolved: number;
    cancellationRate: number | null;
    noShowRate: number | null;
    /** Cancellations by the client, by the reason they gave. */
    why: { why: Why; count: number }[];
    leadSeconds: number | null;
    leadCount: number;
  };
  waitlist: { decided: number; booked: number; rate: number | null };
}
const DEFINED = ['staffed', 'utilization', 'occupancy', 'no_show_rate', 'lead', 'waitlist'] as const;

export default function CapacityPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('week', ['today', 'week', 'month', 'last_month'], 31);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['capacity', branch.id, from, to],
    queryFn: () => get<Capacity>(at(`reports/capacity?from=${from}&to=${to}`)),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('insight.capacity')} description={t('insight.capacity_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Capacity }) {
  const { t, number } = useI18n();
  const { percent, hours, moment } = useFigures();
  const lost = d.lost.filter((x) => x.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  const lead = d.bookings.leadSeconds;
  // Whoever and whatever was busiest comes first, so a long list says something from its first rows.
  const staff = [...d.staff].sort((a, b) => b.worked - a.worked || b.booked - a.booked || a.name.localeCompare(b.name));
  const chairs = [...d.chairs].sort((a, b) => b.occupied - a.occupied || a.name.localeCompare(b.name));
  return (
    <>
      {d.running && (
        <Note className="mb-6" title={t('insight.running', { time: moment(d.asOf) })}>
          {t('insight.capacity_running')}
        </Note>
      )}
      <Section title={t('insight.in_short')}>
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border min-[20rem]:grid-cols-2 lg:grid-cols-4">
          {[
            { key: 'u', label: t('insight.term.utilization'), value: percent(d.total.utilization) },
            { key: 'b', label: t('insight.booked_share'), value: percent(d.total.bookedShare) },
            { key: 'o', label: t('insight.term.occupancy'), value: percent(d.total.occupancy) },
            { key: 'n', label: t('insight.term.no_show_rate'), value: percent(d.bookings.noShowRate) },
          ].map((x) => (
            <div key={x.key} className="flex min-w-0 flex-col justify-between gap-1 bg-card px-4 py-3">
              <dt className="break-words text-sm text-muted-foreground">{x.label}</dt>
              <dd className="tabular font-serif text-2xl font-bold">{x.value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <BusyWeek slots={d.week} />
      {d.staff.length > 0 && (
        <Bars
          title={t('insight.by_person')}
          hint={t('insight.by_person_hint')}
          valueHead={t('insight.worked')}
          legend={{ value: t('insight.worked'), against: t('insight.staffed') }}
          format={hours}
          rows={staff.map((s) => ({ key: s.id, label: s.name, value: s.worked, against: s.staffed, text: t('insight.of', { part: hours(s.worked), whole: hours(s.staffed) }) }))}
        />
      )}
      <Section title={t('insight.team_time')}>
        <WideTable
          caption={t('insight.team_time')}
          name={t('common.name')}
          lead="worked"
          columns={[
            { key: 'staffed', label: t('insight.staffed') },
            { key: 'booked', label: t('insight.booked') },
            { key: 'worked', label: t('insight.worked') },
            { key: 'overtime', label: t('insight.overtime') },
          ]}
          rows={[...staff.map((s) => ({ ...s, title: s.name, total: false })), { ...d.total, id: 'total', title: t('common.total'), total: true }].map((s) => ({
            key: s.id,
            title: s.title,
            total: s.total,
            cells: { staffed: hours(s.staffed), booked: hours(s.booked), worked: hours(s.worked), overtime: hours(s.overtime) },
          }))}
        />
      </Section>
      {lost.length ? (
        <Bars
          title={t('insight.lost')}
          hint={t('insight.lost_hint')}
          valueHead={t('insight.time')}
          format={hours}
          rows={lost.map((x) => ({ key: x.reason, label: t(`insight.lost.${x.reason}`), value: x.minutes }))}
        />
      ) : (
        <Section title={t('insight.lost')}>
          <p className="text-muted-foreground">{t('insight.lost_none')}</p>
        </Section>
      )}
      {d.chairs.length > 0 && (
        <Bars
          title={t('insight.chairs')}
          hint={t('insight.chairs_hint', { share: percent(d.total.occupancy), cleaning: hours(d.total.cleaning) })}
          valueHead={t('insight.occupied')}
          legend={{ value: t('insight.occupied'), against: t('insight.chair_open') }}
          format={hours}
          rows={chairs.map((c) => ({ key: c.id, label: c.name, value: c.occupied, against: c.open, text: t('insight.of', { part: hours(c.occupied), whole: hours(c.open) }) }))}
        />
      )}
      <Section title={t('insight.booking_habits')}>
        <Facts
          className="grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[auto_1fr]"
          items={[
            { key: 't', label: t('insight.kind.bookings'), value: number(d.bookings.total) },
            { key: 'c', label: t('insight.cancelled'), value: t('insight.count_share', { n: number(d.bookings.cancelled), share: percent(d.bookings.cancellationRate) }) },
            { key: 'l', label: t('insight.cancelled_late'), value: number(d.bookings.late) },
            { key: 'n', label: t('insight.term.no_show_rate'), value: t('insight.count_share', { n: number(d.bookings.noShow), share: percent(d.bookings.noShowRate) }) },
            {
              key: 'd',
              label: t('insight.term.lead'),
              value:
                lead === null
                  ? t('common.unavailable')
                  : lead < 172_800
                    ? t('insight.lead_hours', { n: number(Math.round(lead / 3600)) })
                    : t('insight.lead_days', { n: number(Math.round(lead / 86_400)) }),
            },
            {
              key: 'w',
              label: t('insight.term.waitlist'),
              value: d.waitlist.decided
                ? t('insight.waitlist_value', { booked: d.waitlist.booked, decided: d.waitlist.decided, share: percent(d.waitlist.rate) })
                : t('common.unavailable'),
            },
          ]}
        />
      </Section>
      {d.bookings.why.length > 0 && (
        <Bars
          title={t('insight.why')}
          hint={t('insight.why_hint')}
          valueHead={t('insight.cancelled')}
          format={number}
          rows={[...d.bookings.why]
            .sort((a, b) => b.count - a.count)
            .map((x) => ({ key: x.why, label: t(x.why === 'unsaid' ? 'insight.why_unsaid' : `account.why.${x.why}`), value: x.count }))}
        />
      )}
      <Definitions items={DEFINED.map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
