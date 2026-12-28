import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Empty, Loaded, Table, TabPanel, Tabs } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import type { RequestKind } from '../clients/data.ts';
import { useDay, useOutlet } from '../clients/data.ts';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List, Row } from '../stock/parts.tsx';
import { useFigures } from './format.ts';
import { RequestSheet } from './privacy-request.tsx';
import { Retention } from './privacy-retention.tsx';

export interface PrivacyRequest {
  id: string;
  clientId: string;
  client: string;
  kind: RequestKind;
  detail: string;
  state: 'open' | 'verified' | 'done' | 'declined';
  dueAt: number;
  createdAt: number;
  doneAt: number | null;
  outcome: string;
  verifiedAt: number | null;
  verifiedHow: '' | 'document' | 'signed_in' | 'call_back';
  verifier: string | null;
  assigneeId: string | null;
  assignee: string | null;
  version: number;
}

export default function PrivacyDeskPage() {
  const { t } = useI18n();
  const { session } = useSession();
  const [params, setParams] = useSearchParams();
  const owner = session?.user?.kind === 'staff' && session.user.owner;
  const tabs = ['requests', 'log', ...(owner ? (['keeping'] as const) : [])] as const;
  const tab = tabs.find((x) => x === params.get('tab')) ?? 'requests';
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('privacy.desk')} description={t('privacy.desk_hint')} />
      <Tabs
        label={t('privacy.desk')}
        value={tab}
        onValue={(v) => setParams({ tab: v }, { replace: true, preventScrollReset: true })}
        tabs={tabs.map((x) => ({ value: x, label: t(`privacy.tab.${x}`) }))}
      >
        <TabPanel value="requests">
          <Requests />
        </TabPanel>
        <TabPanel value="log">
          <AccessLog />
        </TabPanel>
        {owner && (
          <TabPanel value="keeping">
            <Retention />
          </TabPanel>
        )}
      </Tabs>
    </div>
  );
}

function Requests() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [show, setShow] = useState<'open' | 'closed'>('open');
  // News of a request leads straight to it.
  const [params, setParams] = useSearchParams();
  const [picked, setOpen] = useState<string | null>(null);
  const open = picked ?? params.get('request');
  const close = () => {
    setOpen(null);
    if (params.has('request')) setParams({}, { replace: true, preventScrollReset: true });
  };
  const shown = useShown(50, show);
  const q = useQuery({
    ...longer(['privacy-requests', branch.id, show], shown.n),
    queryFn: () => get<{ asOf: number; answerDays: number; more: boolean; items: PrivacyRequest[] }>(at(`privacy/requests?show=${show}&shown=${shown.n}`)),
  });
  return (
    <>
      <Choices
        layout="chips"
        className="mb-4"
        label={t('privacy.show')}
        value={show}
        onValue={(v) => setShow(v)}
        options={[
          { value: 'open', label: t('privacy.show_open') },
          { value: 'closed', label: t('privacy.show_closed') },
        ]}
      />
      <Loaded query={q}>
        {(d) =>
          d.items.length ? (
            <List label={t('privacy.tab.requests')}>
              {d.items.map((r) => {
                const left = Math.ceil((r.dueAt - d.asOf) / 86_400);
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(r.id)}
                      className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-secondary"
                    >
                      <span className="min-w-0 flex-1 basis-52">
                        <span className="block font-bold">{r.client}</span>
                        <span className="block text-sm text-muted-foreground">
                          {t(`privacy.kind.${r.kind}`)}. {t('privacy.asked_on', { date: day(r.createdAt) })}
                          {r.assignee && ` ${t('privacy.handled_by', { name: r.assignee })}`}
                        </span>
                      </span>
                      {show === 'open' ? (
                        <Badge tone={left < 0 ? 'destructive' : left <= 3 ? 'attention' : 'neutral'}>
                          {left < 0 ? t('privacy.late', { n: -left }) : t('privacy.answer_by', { date: day(r.dueAt) })}
                        </Badge>
                      ) : (
                        <Badge tone={r.state === 'done' ? 'success' : 'neutral'}>{t(`privacy.state.${r.state}`)}</Badge>
                      )}
                    </button>
                  </li>
                );
              })}
            </List>
          ) : (
            <Empty title={t(show === 'open' ? 'privacy.none_open' : 'privacy.none_closed')}>{show === 'open' && t('privacy.none_open_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
      {open && <RequestSheet key={open} id={open} onClose={close} />}
    </>
  );
}

const ACTIONS = [
  'client.view',
  'care.read_history',
  'care.read_intake',
  'care.list_photos',
  'care.open_photo',
  'care.grant',
  'care.revoke',
  'photo.remove',
  'report.export',
  'export.csv',
  'client.merge',
  'privacy.export',
  'privacy.verify',
  'privacy.decline',
  'privacy.complete',
  'privacy.erase',
  'privacy.hold',
  'privacy.hold_release',
] as const;
interface LogPage {
  items: { id: number; at: number; action: (typeof ACTIONS)[number]; actor: string | null; client: string | null; rows: number | null }[];
  next: number | null;
}

function AccessLog() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const { moment } = useFigures();
  const q = useInfiniteQuery({
    queryKey: ['access-log', branch.id],
    queryFn: ({ pageParam }) => get<LogPage>(at(`privacy/access-log${pageParam ? `?before=${pageParam}` : ''}`)),
    initialPageParam: null as number | null,
    getNextPageParam: (p) => p.next,
  });
  const did = (r: LogPage['items'][number]) => `${t(`privacy.action.${r.action}`)}${r.rows === null ? '' : ` (${t('privacy.rows', { n: r.rows })})`}`;
  return (
    <>
      <p className="mb-4 max-w-prose text-muted-foreground">{t('privacy.log_hint')}</p>
      <Loaded query={q}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          return items.length ? (
            <>
              <div className="sm:hidden">
                <List label={t('privacy.tab.log')}>
                  {items.map((r) => (
                    <Row
                      key={r.id}
                      title={did(r)}
                      detail={
                        <>
                          {[r.actor ?? t('privacy.client_self'), r.client && `${t('privacy.whose')}: ${r.client}`].filter(Boolean).join(', ')}
                          <span className="tabular block">{moment(r.at)}</span>
                        </>
                      }
                    />
                  ))}
                </List>
              </div>
              <Table
                caption={t('privacy.tab.log')}
                className="hidden sm:block"
                head={[
                  { key: 't', label: t('common.time') },
                  { key: 'w', label: t('privacy.who') },
                  { key: 'a', label: t('privacy.did') },
                  { key: 'c', label: t('privacy.whose') },
                ]}
              >
                {items.map((r) => (
                  <tr key={r.id}>
                    <td className="tabular whitespace-nowrap">{moment(r.at)}</td>
                    <td>{r.actor ?? t('privacy.client_self')}</td>
                    <td>{did(r)}</td>
                    <td>{r.client ?? ''}</td>
                  </tr>
                ))}
              </Table>
              {q.hasNextPage && (
                <Button variant="outline" className="mt-4" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                  {t('privacy.older')}
                </Button>
              )}
            </>
          ) : (
            <Empty title={t('privacy.log_none')} />
          );
        }}
      </Loaded>
    </>
  );
}
