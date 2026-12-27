import type { UseQueryResult } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { RotateCcw } from 'lucide-react';
import { Link } from 'react-router';
import { Button, Failed, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type DeskCatalog, type Selection, sameAgain, type useClientVisits } from './data.ts';

type Visits = NonNullable<ReturnType<typeof useClientVisits>['data']>;

/** What the chosen client already has booked, so nobody books it twice, and last time's services to book once more. */
export function ClientVisits({
  query,
  catalog,
  by,
  onAgain,
}: {
  query: UseQueryResult<Visits>;
  catalog: DeskCatalog | undefined;
  by: string | undefined;
  onAgain: ((s: Selection[]) => void) | undefined;
}) {
  const { t, date, time, pick } = useI18n();
  const { timeZone } = useBranch();
  if (query.error) return <Failed error={query.error} part={t('desk.their_visits')} onRetry={() => query.refetch()} />;
  if (!query.data || !catalog) return null;
  const { next, last } = query.data;
  const what = (items: Visits['next'][number]['items']) => items.map((i) => pick(i.title)).join(', ');
  const who = (items: Visits['next'][number]['items']) => [...new Set(items.map((i) => i.staff).filter(Boolean))].join(', ');
  const again = last && sameAgain(last.items, catalog, by);
  return (
    <>
      {next.length > 0 && (
        <Note tone="attention" title={t('desk.already_booked')}>
          <ul>
            {next.map((v) => (
              <li key={v.id}>
                <Link
                  to={`/team/calendar?date=${toLocal(v.starts, timeZone).date}&visit=${v.id}`}
                  className="tabular inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {date(v.starts, timeZone)}, {time(v.starts, timeZone)}, {what(v.items)}
                </Link>
              </li>
            ))}
          </ul>
        </Note>
      )}
      {last && again && onAgain && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-border bg-card px-4 py-3">
          <div className="min-w-0">
            <p className="font-bold">{t('desk.last_time', { date: date(last.starts, timeZone, 'medium') })}</p>
            <p>{who(last.items) ? t('desk.what_by', { what: what(last.items), who: who(last.items) }) : what(last.items)}</p>
            {again.gone.length > 0 && <p className="text-sm text-muted-foreground">{t('desk.no_longer', { list: again.gone.map(pick).join(', ') })}</p>}
          </div>
          {again.selections.length > 0 && (
            <Button variant="outline" onClick={() => onAgain(again.selections)}>
              <RotateCcw aria-hidden /> {t('desk.same_again')}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
