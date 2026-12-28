import { useQuery } from '@tanstack/react-query';
import { MessageCircle, Phone } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { NewTab } from '@/components/new-tab';
import { Badge, Button, Choices, Empty, Loaded, Note, Sheet } from '@/components/ui';
import type { VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useCareAction, workKey } from './data.ts';
import { Line, Lines } from './parts.tsx';

interface Clash {
  visitId: string;
  code: string;
  state: VisitState;
  version: number;
  starts: number;
  resource: string;
  neededUntil: number;
}
interface Delay {
  visitId: string;
  code: string;
  client: string | null;
  staff: string;
  state: 'arrived' | 'in_service';
  starts: number;
  ends: number;
  late: number;
  expectedEnd: number;
  clashes: Clash[];
}
interface Choice {
  start: number;
  end: number;
  staffIds: (string | null)[];
  pins: string[];
  people: string;
  units: string;
  otherPerson: boolean;
}
interface Options {
  visitId: string;
  code: string;
  version: number;
  starts: number;
  state: VisitState;
  client: { name: string; phone: string; contact: string; locale: 'id' | 'en' } | null;
  sameTime: Choice | null;
  times: Choice[];
}

export default function DelaysPage() {
  const { t } = useI18n();
  const b = useBranch();
  const [open, setOpen] = useState<{ delay: Delay; later: Clash } | null>(null);
  const q = useQuery({ queryKey: [...workKey(b.id), 'delays'], queryFn: () => get<{ asOf: number; delays: Delay[] }>(`/v1/branches/${b.id}/delays`), refetchInterval: 30_000 });
  return (
    <>
      <PageHeader title={t('care.delay.title')} description={t('care.delay.lead')} />
      <Loaded query={q}>
        {(d) =>
          d.delays.length === 0 ? (
            <Empty title={t('care.delay.empty')}>{t('care.delay.empty_hint')}</Empty>
          ) : (
            <Lines label={t('care.delay.title')}>
              {d.delays.map((x) => (
                <Late key={x.visitId} delay={x} onOpen={(later) => setOpen({ delay: x, later })} />
              ))}
            </Lines>
          )
        }
      </Loaded>
      {open && <Recover {...open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Late({ delay: d, onOpen }: { delay: Delay; onOpen(later: Clash): void }) {
  const { t, time } = useI18n();
  const { can } = useSession();
  const b = useBranch();
  const later = [...new Map(d.clashes.map((c) => [c.visitId, c])).values()];
  return (
    <Line
      title={d.client ?? t('care.no_name')}
      detail={
        <span className="tabular">
          {d.staff && `${d.staff}. `}
          {t(d.state === 'arrived' ? 'care.delay.not_started' : 'care.delay.expected', {
            planned: time(d.state === 'arrived' ? d.starts : d.ends, b.timeZone),
            time: time(d.expectedEnd, b.timeZone),
          })}
        </span>
      }
      end={<Badge tone="attention">{t('care.delay.minutes', { n: Math.round(d.late / 60) })}</Badge>}
    >
      {later.length === 0 ? (
        <p className="text-muted-foreground">{t('care.delay.no_clash')}</p>
      ) : (
        <ul className="grid gap-2 border-l-2 border-border pl-4">
          {later.map((c) => (
            <li key={c.visitId} className="flex flex-wrap items-center justify-between gap-3">
              <span>
                <span className="tabular font-bold">{time(c.starts, b.timeZone)}</span>{' '}
                {t('care.delay.clash', {
                  code: c.code,
                  places: d.clashes
                    .filter((x) => x.visitId === c.visitId)
                    .map((x) => x.resource)
                    .join(', '),
                })}
              </span>
              {can('visits.write') && (
                <Button variant="outline" onClick={() => onOpen(c)}>
                  {t('care.delay.solve')}
                  <span className="sr-only">: {c.code}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Line>
  );
}

/** Real choices for the later guest. Nothing is moved until one of them is confirmed with the guest. */
function Recover({ delay, later, onClose }: { delay: Delay; later: Clash; onClose(): void }) {
  const { t, time } = useI18n();
  const b = useBranch();
  const [pick, setPick] = useState<string | null>(null);
  const q = useQuery({
    queryKey: [...workKey(b.id), 'delays', delay.visitId, later.visitId],
    queryFn: () => get<Options>(`/v1/branches/${b.id}/delays/${delay.visitId}/options?later=${later.visitId}`),
    gcTime: 0,
  });
  const act = useCareAction({
    success: 'care.delay.moved',
    refresh: [
      ['calendar', b.id],
      ['desk-visit', b.id],
      ['arrivals', b.id],
    ],
    onDone: onClose,
  });
  const all = q.data ? [...(q.data.sameTime ? [q.data.sameTime] : []), ...q.data.times] : [];
  const chosen = all.find((_, i) => String(i) === pick);
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('care.delay.for', { code: later.code })}
      description={t('care.delay.for_hint')}
      footer={
        all.length > 0 &&
        q.data?.state === 'confirmed' && (
          <Button
            busy={act.busy}
            disabled={!chosen}
            onClick={() =>
              chosen &&
              q.data &&
              act.run({
                path: `/v1/branches/${b.id}/visits/${later.visitId}/move`,
                body: { start: chosen.start, version: q.data.version, staffIds: chosen.staffIds, pins: chosen.pins, reason: t('care.delay.reason') },
              })
            }
          >
            {t('care.delay.confirm')}
          </Button>
        )
      }
    >
      <Loaded query={q}>
        {(o) => (
          <div className="grid gap-6">
            {o.client && <Contact client={o.client} starts={o.starts} />}
            {o.state !== 'confirmed' ? (
              <Note tone="attention">{t('care.delay.already_here')}</Note>
            ) : all.length === 0 ? (
              <Note tone="attention">{t('care.delay.no_options')}</Note>
            ) : (
              <div className="grid gap-2">
                <p className="font-bold">{t('care.delay.choices')}</p>
                <Choices
                  label={t('care.delay.choices')}
                  value={pick}
                  onValue={setPick}
                  options={all.map((c, i) => ({
                    value: String(i),
                    label: c.start === o.starts ? t('care.delay.same_time', { time: time(c.start, b.timeZone) }) : t('care.delay.new_time', { time: time(c.start, b.timeZone) }),
                    hint: `${c.people}, ${c.units}${c.otherPerson ? `. ${t('care.delay.other_person')}` : ''}`,
                  }))}
                />
              </div>
            )}
          </div>
        )}
      </Loaded>
    </Sheet>
  );
}

/** Opens the salon's own phone or WhatsApp. Nothing is sent by the app. */
function Contact({ client, starts }: { client: NonNullable<Options['client']>; starts: number }) {
  const { t, time, dial } = useI18n();
  const b = useBranch();
  const digits = dial(client.phone);
  const text = t('care.delay.message', { name: client.name, time: time(starts, b.timeZone), salon: b.name });
  return (
    <div className="grid gap-3">
      <p className="text-lg font-bold">{client.name}</p>
      {digits && (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`https://wa.me/${digits}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
              <MessageCircle aria-hidden /> {t('care.delay.whatsapp')} <NewTab />
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href={`tel:+${digits}`}>
              <Phone aria-hidden /> {t('care.delay.call')}
            </a>
          </Button>
        </div>
      )}
      <p className="text-sm text-muted-foreground">{t('care.delay.message_hint')}</p>
    </div>
  );
}
