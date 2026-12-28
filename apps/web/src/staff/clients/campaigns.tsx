import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleSlash, Clock, FilePen, type LucideIcon, Send } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Confirm, Empty, Facts, Loaded, Note, Sheet, type Tone } from '@/components/ui';
import { ask, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List, Row } from '../stock/parts.tsx';
import { CampaignForm } from './campaign-form.tsx';
import { useDay, useOutlet } from './data.ts';

export type CampaignKind = 'rebooking' | 'missed_visit' | 'offer';
export interface Segment {
  seenWithin: number | null;
  notSeenFor: number | null;
  minVisits: number;
  serviceId: string | null;
  tag: string;
}
export type StopReason =
  'client_removed' | 'opted_out' | 'marketing_off' | 'switched_off' | 'open_complaint' | 'booked_again' | 'recent_message' | 'no_channel' | 'code_ended' | 'skipped' | 'erased';
export interface Campaign {
  id: string;
  kind: CampaignKind;
  name: string;
  messageId: string;
  messageEn: string;
  promotionId: string | null;
  code: string | null;
  segment: Segment;
  minGapDays: number;
  sendAt: number | null;
  state: 'draft' | 'scheduled' | 'sending' | 'done' | 'stopped';
  version: number;
  approvedAt: number | null;
  approvedBy: string | null;
  sent: number;
  ready: number;
  waiting: number;
  stopped: { reason: StopReason; n: number }[];
  booked: number;
}
export interface Audience {
  matching: number;
  notAgreed: number;
  complaint: number;
  recent: number;
  unreachable: number;
  inApp: number;
  byHand: number;
  willReceive: number;
}

const LOOK: Record<Campaign['state'], { tone: Tone; icon: LucideIcon }> = {
  draft: { tone: 'neutral', icon: FilePen },
  scheduled: { tone: 'attention', icon: Clock },
  sending: { tone: 'attention', icon: Send },
  done: { tone: 'success', icon: CircleCheck },
  stopped: { tone: 'neutral', icon: CircleSlash },
};

export function Campaigns() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [form, setForm] = useState<{ from: Campaign | null; copy?: boolean } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const shown = useShown();
  const q = useQuery({
    ...longer(['campaigns', branch.id], shown.n),
    queryFn: () => get<{ items: Campaign[]; more: boolean; attributionDays: number }>(at(`campaigns?shown=${shown.n}`)),
  });
  const chosen = q.data?.items.find((c) => c.id === open);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-muted-foreground">{t('crm.campaigns_hint')}</p>
        <Button onClick={() => setForm({ from: null })}>{t('crm.campaign_new')}</Button>
      </div>
      <Loaded query={q}>
        {({ items }) =>
          items.length ? (
            <List label={t('crm.tab.campaigns')}>
              {items.map((c) => (
                <Row
                  key={c.id}
                  title={c.name}
                  detail={
                    c.state === 'draft'
                      ? t(`crm.campaign_kind.${c.kind}`)
                      : c.sent || c.booked
                        ? t('crm.campaign_result', { sent: c.sent, booked: c.booked })
                        : c.sendAt
                          ? t('crm.campaign_goes', { date: day(c.sendAt) })
                          : ''
                  }
                  end={
                    <>
                      <Badge {...LOOK[c.state]}>{t(`crm.campaign_state.${c.state}`)}</Badge>
                      <Button variant="outline" onClick={() => setOpen(c.id)} aria-label={t('crm.campaign_open', { name: c.name })}>
                        {t('crm.open')}
                      </Button>
                    </>
                  }
                />
              ))}
            </List>
          ) : (
            <Empty title={t('crm.campaigns_none')}>{t('crm.campaigns_none_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
      {form && <CampaignForm campaign={form.from} copy={form.copy} onClose={() => setForm(null)} />}
      {chosen && !form && (
        <CampaignSheet
          c={chosen}
          days={q.data?.attributionDays ?? 14}
          onClose={() => setOpen(null)}
          onEdit={() => setForm({ from: chosen })}
          onCopy={() => {
            setOpen(null);
            setForm({ from: chosen, copy: true });
          }}
        />
      )}
    </>
  );
}

function CampaignSheet({ c, days, onClose, onEdit, onCopy }: { c: Campaign; days: number; onClose(): void; onEdit(): void; onCopy(): void }) {
  const { t, time, pick } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [stopping, setStopping] = useState(false);
  const refresh = [['campaigns', branch.id]];
  const audience = useQuery({
    queryKey: ['audience', branch.id, c.kind, c.segment, c.minGapDays],
    queryFn: () => ask<Audience>(at('campaigns/audience'), { kind: c.kind, segment: c.segment, minGapDays: c.minGapDays }),
    enabled: c.state === 'draft',
    staleTime: 0,
  });
  const approve = useAction({ refresh: [...refresh, ['audience', branch.id]], success: 'crm.campaign_approved', onDone: onClose });
  const stop = useAction({ refresh, success: 'crm.campaign_stopped', onDone: () => setStopping(false) });
  const running = ['scheduled', 'sending'].includes(c.state);
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={c.name}
      description={t(`crm.campaign_kind.${c.kind}`)}
      footer={
        c.state === 'draft' ? (
          <>
            <Button variant="ghost" onClick={() => setStopping(true)}>
              {t('crm.campaign_drop')}
            </Button>
            <Button variant="outline" onClick={onEdit}>
              {t('common.edit')}
            </Button>
            <Button
              disabled={!audience.data?.willReceive}
              busy={approve.busy}
              onClick={() => approve.run({ path: at(`campaigns/${c.id}/approve`), body: { version: c.version, seenAudience: audience.data?.willReceive ?? 0 } })}
            >
              {t('crm.campaign_approve', { n: audience.data?.willReceive ?? 0 })}
            </Button>
          </>
        ) : running ? (
          <Button variant="destructive" onClick={() => setStopping(true)}>
            {t('crm.campaign_stop')}
          </Button>
        ) : (
          <Button variant="outline" onClick={onCopy}>
            {t('crm.campaign_copy')}
          </Button>
        )
      }
    >
      <div className="grid gap-6">
        <section>
          <h3 className="mb-1">{t('crm.message')}</h3>
          <blockquote className="whitespace-pre-line rounded-lg bg-secondary px-4 py-3 text-secondary-foreground">{pick({ id: c.messageId, en: c.messageEn })}</blockquote>
          {c.code && <p className="mt-2">{t('crm.with_code', { code: c.code })}</p>}
        </section>
        {c.state === 'draft' ? (
          <section>
            <h3 className="mb-2">{t('crm.audience')}</h3>
            <Loaded query={audience} rows={1}>
              {(a) => <AudienceView a={a} />}
            </Loaded>
            <p className="mt-3 text-muted-foreground">
              {c.sendAt && c.sendAt > Date.now() / 1000 ? t('crm.goes_at', { date: day(c.sendAt), time: time(c.sendAt, branch.timeZone) }) : t('crm.goes_after_approval')}{' '}
              {t('crm.quiet_respected')}
            </p>
          </section>
        ) : (
          <section>
            <h3 className="mb-2">{t('crm.result')}</h3>
            <Facts
              items={[
                { key: 's', label: t('crm.count_sent'), value: c.sent },
                { key: 'r', label: t('crm.count_ready'), value: c.ready },
                { key: 'w', label: t('crm.count_waiting'), value: c.waiting },
                ...c.stopped.map((x) => ({ key: x.reason, label: t(`crm.stopped.${x.reason}`), value: x.n })),
                { key: 'b', label: t('crm.count_booked', { days }), value: c.booked },
              ]}
            />
            <p className="mt-3 text-muted-foreground">{t('crm.attribution', { days })}</p>
            {c.approvedAt && <p className="mt-1 text-muted-foreground">{t('crm.approved_by', { name: c.approvedBy ?? t('crm.someone'), date: day(c.approvedAt) })}</p>}
          </section>
        )}
      </div>
      <Confirm
        open={stopping}
        onOpenChange={setStopping}
        title={t('crm.campaign_stop_title', { name: c.name })}
        body={t('crm.campaign_stop_body')}
        action={t(c.state === 'draft' ? 'crm.campaign_drop' : 'crm.campaign_stop')}
        busy={stop.busy}
        onConfirm={() => stop.run({ path: at(`campaigns/${c.id}/stop`), body: { version: c.version } })}
      />
    </Sheet>
  );
}

/** Who gets the message, and in plain numbers why others do not. */
export function AudienceView({ a }: { a: Audience }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3">
      {a.willReceive === 0 && <Note tone="attention">{t(a.matching ? 'crm.audience_nobody' : 'crm.audience_no_match')}</Note>}
      <Facts
        items={[
          { key: 'm', label: t('crm.audience_match'), value: a.matching },
          ...(a.notAgreed ? [{ key: 'n', label: t('crm.audience_not_agreed'), value: `−${a.notAgreed}` }] : []),
          ...(a.complaint ? [{ key: 'c', label: t('crm.audience_complaint'), value: `−${a.complaint}` }] : []),
          ...(a.recent ? [{ key: 'r', label: t('crm.audience_recent'), value: `−${a.recent}` }] : []),
          ...(a.unreachable ? [{ key: 'u', label: t('crm.audience_unreachable'), value: `−${a.unreachable}` }] : []),
          { key: 'w', label: t('crm.audience_receive'), value: a.willReceive },
          ...(a.willReceive ? [{ key: 'h', label: t('crm.audience_how'), value: t('crm.audience_split', { app: a.inApp, hand: a.byHand }) }] : []),
        ]}
      />
    </div>
  );
}
