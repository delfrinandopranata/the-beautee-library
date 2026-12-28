import { useQuery } from '@tanstack/react-query';
import { Bell as BellIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { AlertChoice, useAlerts, useNoticeAlert, usePushed } from '@/components/alerts';
import { type Notice, useNoticeText } from '@/components/notices';
import { Button, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { markIcon } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { attentionQuery } from '../insight/attention-query.ts';
import { placeOf } from './notice-places.ts';

interface Inbox {
  items: Notice[];
  unread: number;
}

/** Team notifications in the header. */
export function Bell() {
  const { branch, session } = useSession();
  return branch && session?.user?.kind === 'staff' && !session.user.locked ? <Notices /> : null;
}

function Notices() {
  const { t, date, time } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const navigate = useNavigate();
  const text = useNoticeText();
  const [open, setOpen] = useState(false);
  const alerts = useAlerts();
  const pushed = usePushed();
  const write = can('visits.write');
  const inbox = useQuery({ queryKey: ['notices'], queryFn: () => get<Inbox>('/v1/me/notices?limit=30'), refetchInterval: 120_000, refetchIntervalInBackground: alerts && !pushed });
  useNoticeAlert(inbox.data?.items, '/team');
  const desk = useQuery({
    queryKey: ['handoffs', b.id, 'count'],
    queryFn: () => get<{ waiting: number }>(`/v1/branches/${b.id}/handoffs/count`),
    refetchInterval: 120_000,
    enabled: write,
  });
  // Read only once the panel is open: these are many counts, and the overview shows the same.
  const todo = useQuery({ ...attentionQuery(b.id), enabled: open && can('reports.sales') });
  const read = useAction({ refresh: [['notices']], success: null, quiet: true });
  const unread = inbox.data?.unread ?? 0;
  const waiting = desk.data?.waiting ?? 0;
  const count = unread + waiting;
  useEffect(() => markIcon(count), [count]);
  // Someone who signs out or locks the screen leaves no number on the icon of a shared tablet.
  useEffect(() => () => markIcon(0), []);
  // Said and shown alike, so that voice control finds the button by what is on it.
  const shown = count > 99 ? '99+' : String(count);
  const close = () => {
    setOpen(false);
    const newest = inbox.data?.items[0];
    if (unread && newest) read.run({ path: '/v1/me/notices/read', body: { upTo: newest.id } });
  };
  const go = (path: string) => {
    close();
    navigate(path);
  };
  return (
    <>
      <Button variant="ghost" size="icon" className="relative" aria-label={count ? t('desk.bell_count', { count: shown }) : t('desk.bell')} onClick={() => setOpen(true)}>
        <BellIcon aria-hidden />
        {count > 0 && (
          <span
            aria-hidden
            className="tabular absolute right-0.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-primary-foreground"
          >
            {shown}
          </span>
        )}
      </Button>
      <Sheet open={open} onOpenChange={(o) => (o ? setOpen(true) : close())} title={t('desk.bell')}>
        {waiting > 0 && (
          <Note
            className="mb-4"
            action={
              <Button variant="outline" onClick={() => go('/team/messages')}>
                {t('desk.bell_messages_open')}
              </Button>
            }
          >
            {t('desk.bell_messages', { count: waiting })}
          </Note>
        )}
        {todo.data && todo.data.items.length > 0 && (
          <Note
            className="mb-4"
            title={t('insight.attention')}
            action={
              <Button variant="outline" onClick={() => go('/team/overview')}>
                {t('desk.bell_overview')}
              </Button>
            }
          >
            <ul>
              {todo.data.items.map((i) => (
                <li key={i.kind}>{t(`insight.attention.${i.kind}`, { n: i.n })}</li>
              ))}
            </ul>
          </Note>
        )}
        <Loaded query={inbox}>
          {({ items }) =>
            items.length ? (
              <ul>
                {items.map((n) => {
                  const zone = n.timeZone ?? b.timeZone;
                  const to = placeOf(n, b.id, can);
                  const body = (
                    <>
                      <span className={cn('block', n.unread && 'font-bold')}>
                        {n.unread && <span className="sr-only">{t('notice.new')} </span>}
                        {text(n)}
                      </span>
                      <span className="tabular block text-sm text-muted-foreground">
                        {date(n.at, zone, 'short')}, {time(n.at, zone)}
                      </span>
                    </>
                  );
                  return (
                    <li key={n.id} className="border-b border-border last:border-0">
                      {to ? (
                        <button type="button" onClick={() => go(to)} className="w-full rounded-md px-2 py-3 text-left hover:bg-secondary">
                          {body}
                        </button>
                      ) : (
                        <div className="px-2 py-3">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground">{t('desk.bell_empty')}</p>
            )
          }
        </Loaded>
        <AlertChoice className="mt-6 border-t border-border pt-4" />
      </Sheet>
    </>
  );
}
