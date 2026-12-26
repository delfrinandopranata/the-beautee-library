import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { MyTime } from './my-time.tsx';

/** Someone who works today and has not clocked in can do it here. Once they have, or when they have gone home, it is gone. */
export function ClockIn() {
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['my-time', branch.id], queryFn: () => get<MyTime>(`/v1/branches/${branch.id}/my-time`) });
  const clock = useAction({ refresh: [['my-time']], success: 'people.clock_saved' });
  const d = query.data;
  if (!d?.onTeamList || !d.next.includes('in') || d.days.some((x) => x.date === d.today)) return null;
  return (
    <section aria-label={t('people.my_time')} className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-4 py-3">
      <p className="font-bold">{t('people.not_at_work')}</p>
      <Button variant="outline" busy={clock.busy} onClick={() => clock.run({ path: `/v1/branches/${branch.id}/clock`, body: { kind: 'in' } })}>
        {t('people.clock_do.in')}
      </Button>
    </section>
  );
}
