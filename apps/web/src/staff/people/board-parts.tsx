import { useQuery } from '@tanstack/react-query';
import { Megaphone } from 'lucide-react';
import { Button } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';

export interface TeamNote {
  id: string;
  body: string;
  /** The last day it is shown. */
  until: string;
  at: number;
  by: string;
  mine: boolean;
  read: boolean;
  /** Only for those who manage the team. */
  readers: { read: number; of: number; waiting: string[] } | null;
}

export function useBoard() {
  const b = useBranch();
  return useQuery({ queryKey: ['board', b.id], queryFn: () => get<{ notes: TeamNote[] }>(`/v1/branches/${b.id}/board`), staleTime: 60_000, refetchInterval: 300_000 });
}

export function ReadButton({ note: n }: { note: TeamNote }) {
  const { t } = useI18n();
  const b = useBranch();
  const read = useAction({ refresh: [['board', b.id], ['notices']], success: null });
  return (
    <Button variant="outline" busy={read.busy} onClick={() => read.run({ path: `/v1/branches/${b.id}/board/${n.id}/read` })}>
      {t('people.board_read')}
    </Button>
  );
}

/** Above the page where someone starts their work, until they say that they have read it. A board that cannot load stays out of the way there. */
export function Unread() {
  const { t, date } = useI18n();
  const b = useBranch();
  const unread = (useBoard().data?.notes ?? []).filter((n) => !n.read);
  if (!unread.length) return null;
  return (
    <section aria-label={t('people.board')} className="no-print mb-6 grid gap-3">
      {unread.map((n) => (
        <article key={n.id} className="grid gap-3 rounded-xl border border-border bg-secondary p-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div className="flex min-w-0 gap-3">
            <Megaphone className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="max-w-prose whitespace-pre-line break-words">{n.body}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t('people.board_by', { name: n.by, date: date(n.at, b.timeZone, 'short') })}</p>
            </div>
          </div>
          <div className="pl-8 sm:pl-0">
            <ReadButton note={n} />
          </div>
        </article>
      ))}
    </section>
  );
}
