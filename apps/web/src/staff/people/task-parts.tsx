import { useQuery } from '@tanstack/react-query';
import { ListTodo } from 'lucide-react';
import { Link } from 'react-router';
import { Badge, Button } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';

export const REPEATS = ['no', 'day', 'week', 'month'] as const;
export type Repeats = (typeof REPEATS)[number];
export interface Task {
  id: string;
  body: string;
  due: string;
  repeats: Repeats;
  /** Nobody in particular: whoever gets to it first. */
  assignee: { id: string; name: string } | null;
  mine: boolean;
  by: string;
  doneAt: number | null;
  doneBy: string | null;
  reopens: boolean;
}
export interface TaskList {
  /** The date at the outlet. */
  today: string;
  open: Task[];
  done: Task[];
  /** Who can be given a task. Empty for those who do not manage the team. */
  team: { id: string; name: string }[];
}

export function useTasks() {
  const b = useBranch();
  return useQuery({ queryKey: ['tasks', b.id], queryFn: () => get<TaskList>(`/v1/branches/${b.id}/tasks`), staleTime: 60_000, refetchInterval: 300_000 });
}

export function DoneButton({ task }: { task: Task }) {
  const { t } = useI18n();
  const b = useBranch();
  const done = useAction({ refresh: [['tasks', b.id], ['notices']], success: 'people.task_ticked' });
  return (
    <Button variant="outline" busy={done.busy} onClick={() => done.run({ path: `/v1/branches/${b.id}/tasks/${task.id}/done` })} aria-label={`${t('people.task_do')}: ${task.body}`}>
      {t('people.task_do')}
    </Button>
  );
}

export function Due({ task, today }: { task: Task; today: string }) {
  const { t, localDate } = useI18n();
  if (task.due < today) return <Badge tone="attention">{t('people.task_late', { date: localDate(task.due, 'short') })}</Badge>;
  return <>{task.due === today ? t('people.task_today') : t('people.task_by', { date: localDate(task.due, 'short') })}</>;
}

/** Above the page where someone starts their work: their own tasks of today and earlier. A list that cannot load stays out of the way there. */
export function DueTasks() {
  const { t } = useI18n();
  const d = useTasks().data;
  const mine = d?.open.filter((x) => x.mine && x.due <= d.today) ?? [];
  if (!d || !mine.length) return null;
  return (
    <section aria-label={t('people.tasks')} className="no-print mb-6 rounded-xl border border-border bg-secondary p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="flex items-center gap-3 font-bold">
          <ListTodo className="size-5 shrink-0" aria-hidden />
          {t('people.tasks_due', { n: mine.length })}
        </p>
        <Button asChild variant="link">
          <Link to="/team/tasks">{t('people.tasks_all')}</Link>
        </Button>
      </div>
      <ul className="mt-2 grid gap-3">
        {mine.slice(0, 5).map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="whitespace-pre-line break-words">{x.body}</p>
              {x.due < d.today && (
                <p className="mt-1 text-sm">
                  <Due task={x} today={d.today} />
                </p>
              )}
            </div>
            <DoneButton task={x} />
          </li>
        ))}
      </ul>
    </section>
  );
}
