import { useQuery } from '@tanstack/react-query';
import { Badge, Empty, Loaded, type Tone } from '@/components/ui';
import { get } from '@/lib/api';
import { isKey, useI18n } from '@/lib/i18n';
import { type Trace, useWords } from './data.ts';

const TONE: Record<string, Tone> = { sent: 'success', dead: 'destructive', pending: 'attention', leased: 'attention' };

/** What one request changed and started, for someone who read a support reference aloud. */
export function TraceResult({ requestId }: { requestId: string }) {
  const { t } = useI18n();
  const { did, by, task, when } = useWords();
  const query = useQuery({ queryKey: ['ops', 'request', requestId], queryFn: () => get<Trace>(`/v1/ops/requests/${encodeURIComponent(requestId)}`), gcTime: 0 });
  const state = (s: string) => {
    const key = `system.state.${s}`;
    return isKey(key) ? t(key) : '';
  };
  return (
    <div className="mt-5" aria-live="polite">
      <Loaded query={query} rows={2}>
        {(r) =>
          r.changes.length + r.tasks.length === 0 ? (
            <Empty title={t('system.find_none')}>{t('system.find_none_hint')}</Empty>
          ) : (
            <div className="grid gap-5">
              {r.changes.length > 0 && (
                <div>
                  <h3 className="mb-1">{t('system.find_changes')}</h3>
                  <ul className="divide-y divide-border border-y border-border">
                    {r.changes.map((c) => (
                      <li key={c.id} className="py-3">
                        <span className="font-bold">{by(c)}</span> {did(c.action)}
                        <span className="block text-sm text-muted-foreground">
                          {when(c.at)}
                          {c.branch && `, ${c.branch}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {r.tasks.length > 0 && (
                <div>
                  <h3 className="mb-1">{t('system.find_tasks')}</h3>
                  <ul className="divide-y divide-border border-y border-border">
                    {r.tasks.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                        <span className="min-w-0">
                          {task(x.topic)}
                          <span className="block text-sm text-muted-foreground">{when(x.doneAt ?? x.dueAt)}</span>
                        </span>
                        <Badge tone={TONE[x.state] ?? 'neutral'}>{state(x.state)}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )
        }
      </Loaded>
    </div>
  );
}
