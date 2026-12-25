import { useQuery } from '@tanstack/react-query';
import { Plus, SprayCan, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Checkbox, Choices, Empty, Field, Input, Loaded, Sheet, Switch, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useCareAction, workKey } from './data.ts';
import { Line, Lines, Section, useServerTime } from './parts.tsx';

type UnitKind = 'chair' | 'basin' | 'station' | 'room' | 'device';
interface Reset {
  id: string;
  resourceId: string;
  name: string;
  kind: UnitKind;
  mandatory: boolean;
  since: number;
  code: string | null;
  nextAt: number | null;
  tasks: { id: string; label: Bilingual; done: boolean }[];
}
interface Resets {
  asOf: number;
  open: Reset[];
  done: { id: string; name: string; at: number; person: string | null }[];
  units: { id: string; name: string; kind: UnitKind; condition: string }[];
  plans: { kind: UnitKind; mandatory: boolean; tasks: { id: string; label_id: string; label_en: string }[] }[];
  canPlan: boolean;
}

export default function ResetsPage() {
  const { t } = useI18n();
  const b = useBranch();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: [...workKey(b.id), 'resets'], queryFn: () => get<Resets>(`/v1/branches/${b.id}/resets`), refetchInterval: 30_000 });
  return (
    <>
      <PageHeader
        title={t('care.reset.title')}
        description={t('care.reset.lead')}
        actions={
          q.data?.units.length ? (
            <Button variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t('care.reset.add')}
            </Button>
          ) : null
        }
      />
      <Loaded query={q}>
        {(d) => (
          <>
            <Board d={d} receivedAt={q.dataUpdatedAt} />
            {adding && <HoldBack d={d} onClose={() => setAdding(false)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

function Board({ d, receivedAt }: { d: Resets; receivedAt: number }) {
  const { t, time, pick } = useI18n();
  const b = useBranch();
  const now = useServerTime(d.asOf, receivedAt);
  const [plan, setPlan] = useState<Resets['plans'][number] | null>(null);
  return (
    <div className="grid gap-10">
      {d.open.length === 0 ? (
        <Empty title={t('care.reset.empty')}>{t('care.reset.empty_hint')}</Empty>
      ) : (
        <Lines label={t('care.reset.title')}>
          {d.open.map((r) => (
            <Waiting key={r.id} r={r} now={now} />
          ))}
        </Lines>
      )}
      {d.done.length > 0 && (
        <Section title={t('care.reset.done_today')}>
          <Lines label={t('care.reset.done_today')}>
            {d.done.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-3 px-4 py-3">
                <span className="font-bold">{r.name}</span>
                <span className="tabular text-muted-foreground">
                  {r.person && `${r.person}, `}
                  {time(r.at, b.timeZone)}
                </span>
              </li>
            ))}
          </Lines>
        </Section>
      )}
      {d.canPlan && d.plans.length > 0 && (
        <Section title={t('care.reset.lists')} hint={t('care.reset.lists_hint')}>
          <Lines label={t('care.reset.lists')}>
            {d.plans.map((p) => (
              <Line
                key={p.kind}
                title={t(`care.unit.${p.kind}`)}
                detail={p.tasks.map((x) => pick({ id: x.label_id, en: x.label_en })).join('. ')}
                end={
                  <>
                    {!p.mandatory && <Badge>{t('care.reset.optional')}</Badge>}
                    <Button variant="outline" onClick={() => setPlan(p)}>
                      {t('common.edit')}
                      <span className="sr-only">: {t(`care.unit.${p.kind}`)}</span>
                    </Button>
                  </>
                }
              />
            ))}
          </Lines>
        </Section>
      )}
      {plan && <PlanEditor plan={plan} onClose={() => setPlan(null)} />}
    </div>
  );
}

function Waiting({ r, now }: { r: Reset; now: number }) {
  const { t, pick, time } = useI18n();
  const b = useBranch();
  const [broken, setBroken] = useState(false);
  const act = useCareAction({ success: null });
  const urgent = r.nextAt !== null && r.nextAt - now < 900;
  const left = r.tasks.filter((x) => !x.done);
  const send = (done: string[]) => act.run({ path: `/v1/branches/${b.id}/resets/${r.id}`, body: { done } });
  return (
    <Line
      title={<span className="text-lg">{r.name}</span>}
      detail={
        <span className="tabular">
          {t('care.reset.since', { time: t('common.minutes', { n: Math.floor((now - r.since) / 60) }) })}
          {r.nextAt !== null && `. ${t('care.reset.next', { time: time(Math.max(r.nextAt, now), b.timeZone) })}`}
        </span>
      }
      end={
        <>
          {!r.mandatory && <Badge>{t('care.reset.optional')}</Badge>}
          {urgent && (
            <Badge tone="attention" icon={TriangleAlert}>
              {t('care.reset.first')}
            </Badge>
          )}
        </>
      }
    >
      {r.tasks.length > 1 && (
        <div>
          {r.tasks.map((x) => (
            <Checkbox key={x.id} label={pick(x.label)} checked={x.done} disabled={x.done || act.busy} onCheckedChange={(on) => on === true && send([x.id])} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button busy={act.busy} onClick={() => send(left.map((x) => x.id))}>
          <SprayCan aria-hidden /> {t('care.reset.finish', { unit: r.name })}
        </Button>
        <Button variant="outline" onClick={() => setBroken(true)}>
          {t('care.reset.problem')}
          <span className="sr-only">: {r.name}</span>
        </Button>
      </div>
      {broken && <Broken r={r} onClose={() => setBroken(false)} />}
    </Line>
  );
}

function Broken({ r, onClose }: { r: Reset; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [note, setNote] = useState('');
  const act = useCareAction({ success: 'care.reset.reported', refresh: [['calendar', b.id]], onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.reset.problem_title', { unit: r.name })}
      description={t('care.reset.problem_hint')}
      footer={
        <Button
          variant="destructive"
          busy={act.busy}
          disabled={!note.trim()}
          onClick={() => act.run({ path: `/v1/branches/${b.id}/resets/${r.id}/problem`, body: { note: note.trim() } })}
        >
          {t('care.reset.report')}
        </Button>
      }
    >
      <Field label={t('care.reset.problem_note')}>
        <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function HoldBack({ d, onClose }: { d: Resets; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [unit, setUnit] = useState<string | null>(null);
  const act = useCareAction({ success: 'care.reset.added', onDone: onClose });
  const free = d.units.filter((u) => u.condition !== 'fault' && !d.open.some((r) => r.resourceId === u.id));
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.reset.add')}
      description={t('care.reset.add_hint')}
      footer={
        <Button busy={act.busy} disabled={!unit} onClick={() => act.run({ path: `/v1/branches/${b.id}/resets`, body: { resourceId: unit } })}>
          {t('care.reset.add_action')}
        </Button>
      }
    >
      <Choices layout="chips" label={t('care.units')} value={unit} onValue={setUnit} options={free.map((u) => ({ value: u.id, label: u.name }))} />
    </Sheet>
  );
}

function PlanEditor({ plan, onClose }: { plan: Resets['plans'][number]; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [mandatory, setMandatory] = useState(plan.mandatory);
  const [tasks, setTasks] = useState(plan.tasks.map((x, i) => ({ key: i, labelId: x.label_id, labelEn: x.label_en })));
  const act = useCareAction({ onDone: onClose });
  const set = (key: number, part: object) => setTasks((l) => l.map((x) => (x.key === key ? { ...x, ...part } : x)));
  const ready = tasks.length > 0 && tasks.every((x) => x.labelId.trim() && x.labelEn.trim());
  return (
    <Sheet
      open
      onOpenChange={onClose}
      wide
      title={t('care.reset.list_for', { unit: t(`care.unit.${plan.kind}`).toLowerCase() })}
      footer={
        <Button
          busy={act.busy}
          disabled={!ready}
          onClick={() =>
            act.run({
              method: 'PUT',
              path: `/v1/branches/${b.id}/reset-plans/${plan.kind}`,
              body: { mandatory, tasks: tasks.map(({ labelId, labelEn }) => ({ labelId, labelEn })) },
            })
          }
        >
          {t('common.save')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Switch label={t('care.reset.mandatory')} hint={t('care.reset.mandatory_hint')} checked={mandatory} onCheckedChange={setMandatory} />
        {tasks.map((x, i) => (
          <fieldset key={x.key} className="grid items-end gap-3 border-t border-border pt-4 sm:grid-cols-[1fr_1fr_auto]">
            <legend className="sr-only">{t('care.reset.task', { n: i + 1 })}</legend>
            <Field label={t('care.in_indonesian')}>
              <Input maxLength={160} value={x.labelId} onChange={(e) => set(x.key, { labelId: e.target.value })} />
            </Field>
            <Field label={t('care.in_english')}>
              <Input maxLength={160} value={x.labelEn} onChange={(e) => set(x.key, { labelEn: e.target.value })} />
            </Field>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('care.reset.remove_task', { n: i + 1 })}
              disabled={tasks.length === 1}
              onClick={() => setTasks((l) => l.filter((y) => y.key !== x.key))}
            >
              <Trash2 aria-hidden />
            </Button>
          </fieldset>
        ))}
        {tasks.length < 12 && (
          <Button variant="outline" className="justify-self-start" onClick={() => setTasks((l) => [...l, { key: Math.max(...l.map((x) => x.key)) + 1, labelId: '', labelEn: '' }])}>
            <Plus aria-hidden /> {t('care.reset.add_task')}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
