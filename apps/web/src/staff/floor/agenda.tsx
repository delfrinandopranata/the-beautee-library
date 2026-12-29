import { toLocal } from '@tbl/domain';
import { TriangleAlert, Users } from 'lucide-react';
import { Button, Empty } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { type Calendar, type CalendarVisit, isPlace, useToday } from './data.ts';
import { useCheckIn } from './visit-actions.tsx';

/** The day as a list: what reception reads on a phone. */
export function Agenda({ calendar: c, visits, filtered, onVisit }: { calendar: Calendar; visits: readonly CalendarVisit[]; filtered: boolean; onVisit(id: string): void }) {
  const { t, pick, time } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  const today = useToday();
  const checkIn = useCheckIn();
  if (!visits.length) return <Empty title={t('desk.agenda_empty')}>{t(filtered ? 'desk.agenda_empty_filter' : 'desk.agenda_empty_hint')}</Empty>;
  return (
    <>
      <ol className="border-t border-border">
        {visits.map((v) => {
          const items = c.items.filter((i) => i.visitId === v.id);
          const place = c.lanes.find((l) => isPlace(l) && c.claims.some((x) => x.visitId === v.id && x.resourceId === l.id));
          const staff = [...new Set(items.map((i) => i.staff).filter(Boolean))].join(', ');
          const arrive = v.state === 'confirmed' && toLocal(v.starts, timeZone).date === today && can('visits.write');
          return (
            <li key={v.id} data-visit={v.code} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-2">
              <button
                type="button"
                onClick={() => onVisit(v.id)}
                className="grid min-w-0 flex-1 basis-64 grid-cols-[3.75rem_1fr] gap-x-3 rounded-md py-1 text-left hover:bg-secondary"
              >
                <span className="tabular">
                  <span className="block text-lg font-bold leading-tight">{time(v.starts, timeZone)}</span>
                  <span className="block text-sm text-muted-foreground">{time(v.ends, timeZone)}</span>
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-bold">
                    {v.attention && <TriangleAlert className="size-4 shrink-0 text-attention" aria-label={t('desk.needs_attention')} />}
                    <span className="min-w-0 sm:truncate">{v.client ?? v.code}</span>
                    {v.partyId && <Users className="size-4 shrink-0" aria-label={t('desk.group')} />}
                  </span>
                  <span className="block">{items.map((i) => pick({ id: i.titleId, en: i.titleEn })).join(', ')}</span>
                  <span className="block text-sm text-muted-foreground">{place ? t('desk.with_at', { staff: staff || t('desk.anyone'), place: place.name }) : staff}</span>
                  {v.comingAt && !v.expectedAt && <span className="block text-sm">{t('desk.coming')}</span>}
                  {v.expectedAt && <span className="tabular block text-sm font-bold text-attention">{t('desk.expected_at', { time: time(v.expectedAt, timeZone) })}</span>}
                </span>
              </button>
              <span className={cn('flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 min-[27rem]:pl-[4.5rem] sm:w-auto sm:pl-0', !arrive && 'pl-[4.5rem]')}>
                <StateBadge state={v.state} deposit={v.depositRequired > 0} />
                {arrive && (
                  <Button variant="outline" onClick={() => checkIn.ask(v.id, v.client ?? v.code)}>
                    {t('desk.check_in')}
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {checkIn.dialog}
    </>
  );
}
