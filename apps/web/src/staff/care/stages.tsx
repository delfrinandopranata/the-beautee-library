import { Check, Circle, Clock, Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Choices, Confirm, Note, Sheet } from '@/components/ui';
import { useAwake } from '@/lib/awake';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { carePath, elapsed, type Stage, useCareAction, type Work } from './data.ts';
import { clock, inText, Section, useServerTime } from './parts.tsx';

/** Who starts this visit, and what to do when that person has no way to. */
function Theirs({ w }: { w: Work }) {
  const { t } = useI18n();
  const { can } = useSession();
  const stuck = w.items.find((i) => i.staffId && !i.signsIn);
  if (!stuck) return <p>{t('care.start.theirs')}</p>;
  return (
    <Note
      tone="attention"
      action={
        can('staff.read') && (
          <Button asChild variant="outline">
            <Link to={`/team/people/${stuck.staffId}`}>{t('care.start.open_person')}</Link>
          </Button>
        )
      }
    >
      {t('care.start.no_account', { name: stuck.staff ?? '' })}
    </Note>
  );
}

/** A tablet that was left behind goes dark again this long after its step should have ended. */
const FORGOTTEN = 15 * 60;

/** Steps with their time. The large button always does the next sensible thing. */
export function StageBoard({ w, receivedAt }: { w: Work; receivedAt: number }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const now = useServerTime(w.now, receivedAt);
  const [extending, setExtending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const act = useCareAction({ success: null });
  const finish = useCareAction({ success: 'care.finish.done', onDone: () => setFinishing(false) });
  const path = carePath(b.id, w.id);
  const may = (s: Stage) => w.supervisor || Boolean(w.items.find((i) => i.id === s.itemId)?.mine);
  useAwake(w.state === 'in_service' && w.stages.some((s) => s.state === 'active' && may(s) && elapsed(s, now) < s.plannedMinutes * 60 + FORGOTTEN));
  const step = (s: Stage, action: string, startNext = false) => act.run({ path: `${path}/stages/${s.id}`, body: { action, version: s.version, startNext } });

  if (w.state === 'confirmed') return <Note>{t('care.wait_arrival')}</Note>;
  if (w.state === 'arrived')
    return (
      <Dock>
        {w.mine && !w.ready && <p className="basis-full text-muted-foreground lg:basis-auto">{t('care.start.blocked')}</p>}
        {w.mine ? (
          <Button size="lg" className="w-full md:w-auto" disabled={!w.ready} busy={act.busy} onClick={() => act.run({ path: `${path}/start`, body: { version: w.version } })}>
            <Play aria-hidden /> {t('care.start.action')}
          </Button>
        ) : (
          <Theirs w={w} />
        )}
      </Dock>
    );
  if (!w.stages.length) return null;

  const live = w.stages.filter((s) => s.state === 'active' || s.state === 'paused');
  const current = live.find(may) ?? w.stages.find((s) => s.state === 'planned' && may(s));
  const following = current && w.stages.find((s) => s.itemId === current.itemId && s.state === 'planned' && s.id !== current.id);
  const done = w.stages.every((s) => s.state === 'complete');
  const late = live.some((s) => elapsed(s, now) > s.plannedMinutes * 60);
  const hold = w.changes.some((c) => c.state === 'proposed') ? t('care.finish.offer_open') : w.price.state === 'estimate' ? t('care.finish.estimate') : null;
  return (
    <Section title={t('care.steps')} hint={w.state === 'in_service' ? undefined : t('care.steps_done')}>
      <ol className="overflow-hidden rounded-xl border border-border bg-card">
        {w.stages.map((s, i) => (
          <StageRow
            key={s.id}
            stage={s}
            seconds={elapsed(s, now)}
            service={i === 0 || w.stages[i - 1]?.itemId !== s.itemId ? w.items.find((x) => x.id === s.itemId) : undefined}
            many={w.items.length > 1}
          />
        ))}
      </ol>
      {w.state === 'in_service' && (
        <>
          {late && (
            <Note
              tone="attention"
              live
              title={t('care.late.title')}
              action={
                <Button variant="outline" onClick={() => setExtending(true)}>
                  {t('care.extend.action')}
                </Button>
              }
            >
              {t('care.late.hint')}
            </Note>
          )}
          {done && hold && <Note tone="attention">{hold}</Note>}
          <Dock>
            {current?.state === 'active' && (
              <>
                <Button size="lg" className="w-full md:w-auto" busy={act.busy} onClick={() => step(current, 'finish', Boolean(following))}>
                  <Check aria-hidden />
                  {following ? t('care.step.next', { step: inText(pick(following.name)) }) : t('care.step.finish', { step: inText(pick(current.name)) })}
                </Button>
                <Button variant="outline" size="lg" className="flex-1 md:flex-none" disabled={act.busy} onClick={() => step(current, 'pause')}>
                  <Pause aria-hidden /> {t('care.step.pause')}
                </Button>
              </>
            )}
            {current?.state === 'paused' && (
              <Button size="lg" className="w-full md:w-auto" busy={act.busy} onClick={() => step(current, 'resume')}>
                <Play aria-hidden /> {t('care.step.resume', { step: inText(pick(current.name)) })}
              </Button>
            )}
            {current?.state === 'planned' && (
              <Button size="lg" className="w-full md:w-auto" busy={act.busy} onClick={() => step(current, 'start')}>
                <Play aria-hidden /> {t('care.step.start', { step: inText(pick(current.name)) })}
              </Button>
            )}
            {done && (
              <Button size="lg" className="w-full md:w-auto" disabled={Boolean(hold)} onClick={() => setFinishing(true)}>
                <Check aria-hidden /> {t('care.finish.action')}
              </Button>
            )}
            {!late && !done && (
              <Button variant="outline" size="lg" className="flex-1 md:flex-none" onClick={() => setExtending(true)}>
                <Clock aria-hidden /> {t('care.extend.action')}
              </Button>
            )}
            {!current && !done && <p className="text-muted-foreground">{t('care.step.theirs')}</p>}
          </Dock>
        </>
      )}
      {extending && <Extend w={w} onClose={() => setExtending(false)} />}
      <Confirm
        open={finishing}
        onOpenChange={setFinishing}
        destructive={false}
        title={t('care.finish.title')}
        body={t('care.finish.hint', { units: w.units.map((u) => u.name).join(', ') })}
        action={t('care.finish.action')}
        busy={finish.busy}
        onConfirm={() => finish.run({ path: `${path}/complete`, body: { version: w.version } })}
      />
    </Section>
  );
}

/** Fixed at the thumb on small screens, in the page on large ones. In very large text it would cover most of a phone, so it is in the page there too. */
function Dock({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-dock
      className="fixed inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-2 border-t border-border bg-card px-4 pb-safe pt-3 max-[20rem]:static max-[20rem]:border-0 max-[20rem]:bg-transparent max-[20rem]:p-0 lg:static lg:border-0 lg:bg-transparent lg:p-0"
    >
      {children}
    </div>
  );
}

function StageRow({ stage: s, seconds, service, many }: { stage: Stage; seconds: number; service: Work['items'][number] | undefined; many: boolean }) {
  const { t, pick } = useI18n();
  const over = seconds - s.plannedMinutes * 60;
  const live = s.state === 'active' || s.state === 'paused';
  const Icon = s.state === 'complete' ? Check : s.state === 'active' ? Play : s.state === 'paused' ? Pause : Circle;
  return (
    <li aria-current={live ? 'step' : undefined} className={cn('border-t border-border px-4 py-3 first:border-t-0', live && 'bg-secondary')}>
      {many && service && (
        <p className="mb-2 font-serif text-lg font-bold">
          {pick(service.title)}
          {service.staff && `, ${service.staff}`}
        </p>
      )}
      <div className="flex items-center gap-3 max-[20rem]:flex-wrap">
        <Icon className={cn('size-5 shrink-0', s.state === 'complete' ? 'text-success' : live ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
        <div className="min-w-0 flex-1">
          <p className={cn(live && 'text-lg font-bold max-[20rem]:text-base')}>{pick(s.name)}</p>
          <p className="text-sm text-muted-foreground">
            {t(`care.step.state.${s.state}`)}
            {live && !s.handsOn && `. ${t('care.step.hands_free')}`}
          </p>
        </div>
        <p className="tabular text-right max-[20rem]:basis-full max-[20rem]:pl-8 max-[20rem]:text-left">
          <span className={cn('block', live && 'text-2xl font-bold')}>{s.state === 'planned' ? t('common.minutes', { n: s.plannedMinutes }) : clock(seconds)}</span>
          {live && (
            <span className={cn('block text-sm', over > 0 ? 'font-bold text-attention' : 'text-muted-foreground')}>
              {over > 0 ? t('care.step.over', { n: Math.ceil(over / 60) }) : t('care.step.of', { n: s.plannedMinutes })}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

interface Extended {
  extended: boolean;
  clashes: { code: string; starts: number; resource: string }[];
}
const MINUTES = ['10', '15', '20', '30', '45', '60'] as const;

function Extend({ w, onClose }: { w: Work; onClose(): void }) {
  const { t, time } = useI18n();
  const b = useBranch();
  const [minutes, setMinutes] = useState<(typeof MINUTES)[number]>('15');
  const [blocked, setBlocked] = useState<Extended['clashes']>([]);
  const act = useCareAction<Extended>({ success: null, onDone: (r) => (r.extended ? onClose() : setBlocked(r.clashes)) });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.extend.title')}
      description={t('care.extend.hint')}
      footer={
        <Button busy={act.busy} onClick={() => act.run({ path: `${carePath(b.id, w.id)}/extend`, body: { minutes: Number(minutes), version: w.version } })}>
          {t('care.extend.add', { n: Number(minutes) })}
        </Button>
      }
    >
      <Choices
        layout="chips"
        label={t('care.extend.title')}
        value={minutes}
        onValue={(v) => {
          setMinutes(v);
          setBlocked([]);
        }}
        options={MINUTES.map((m) => ({ value: m, label: t('common.minutes', { n: Number(m) }) }))}
      />
      {blocked.length > 0 && (
        <Note tone="attention" live className="mt-5" title={t('care.extend.blocked')}>
          <ul>
            {[...new Map(blocked.map((c) => [c.code, c])).values()].map((c) => (
              <li key={c.code}>
                {t('care.extend.clash', {
                  time: time(c.starts, w.timeZone),
                  place: blocked
                    .filter((x) => x.code === c.code)
                    .map((x) => x.resource)
                    .join(', '),
                })}
              </li>
            ))}
          </ul>
          <p className="mt-2">{t('care.extend.told')}</p>
        </Note>
      )}
    </Sheet>
  );
}
