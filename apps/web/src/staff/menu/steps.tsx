import { occupied, practitionerFree, type Span, type StageKind } from '@tbl/domain';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button, Checkbox, Choices, Field, Input, Note, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { duration } from '@/site/public/catalog.ts';
import { NumberInput } from '../stock/parts.tsx';
import { type Form, freshKey, inOrder, type Need, PLACES, type Place, STAGES, type Step, stagesOf, stepsOf } from './data.ts';
import { More, type Part, TwoLanguages } from './fields.tsx';

/** Two questions are enough for most services. Colouring and the like are set step by step. */
export function TimeAndPlace({ f, set, problems }: Part) {
  const { t } = useI18n();
  return (
    <div className="grid gap-5">
      <Choices
        label={t('menu.time_and_place')}
        value={f.detailed ? 'steps' : 'simple'}
        onValue={(v) => set(v === 'steps' ? { detailed: true, steps: f.steps.length ? f.steps : stepsOf(f).map((s) => ({ ...s, key: freshKey() })) } : { detailed: false })}
        options={[
          { value: 'simple', label: t('menu.simple'), hint: t('menu.simple_hint') },
          { value: 'steps', label: t('menu.detailed'), hint: t('menu.detailed_hint') },
        ]}
      />
      {f.detailed ? (
        <Steps f={f} set={set} problems={problems} />
      ) : (
        <div className="grid gap-5 @lg:grid-cols-3">
          <Field label={t('menu.how_long')} error={problems.minutes && t(problems.minutes)}>
            <NumberInput value={f.minutes} onValue={(minutes) => set({ minutes })} unit={t('menu.minutes')} />
          </Field>
          <Field label={t('menu.where')}>
            <Select value={f.place} onChange={(e) => set({ place: e.target.value as Place | '' })}>
              {PLACES.map((p) => (
                <option key={p} value={p}>
                  {t(`menu.unit.${p}`)}
                </option>
              ))}
              <option value="">{t('menu.nowhere')}</option>
            </Select>
          </Field>
          <Field label={t('menu.cleaning')} hint={t('menu.cleaning_hint')}>
            <NumberInput value={f.cleaning} onValue={(cleaning) => set({ cleaning })} unit={t('menu.minutes')} />
          </Field>
        </div>
      )}
      {!problems.steps && !problems.minutes && <Occupied f={f} />}
    </div>
  );
}

function Steps({ f, set, problems }: Part) {
  const { t, pick } = useI18n();
  const put = (steps: Step[]) => set({ steps: inOrder(steps) });
  const change = (key: string, patch: Partial<Step>) => put(f.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => {
    const list = [...f.steps];
    const [s] = list.splice(i, 1);
    if (s) list.splice(i + by, 0, s);
    put(list);
  };
  /** A step moves only among its own: work before cleaning. */
  const canMove = (i: number, by: number) => {
    const to = f.steps[i + by];
    return to !== undefined && (to.kind === 'cleanup') === (f.steps[i]?.kind === 'cleanup');
  };
  const add = () => put([...f.steps, { key: freshKey(), kind: 'hands_on', minutes: 15, nameId: '', nameEn: '', needs: [{ kind: 'person' }, { kind: 'chair' }] }]);
  return (
    <div className="grid gap-4">
      <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {f.steps.map((s, i) => {
          const name = `${i + 1}. ${pick({ id: s.nameId, en: s.nameEn }) || t(`menu.step.${s.kind}`)}`;
          return (
            <li key={s.key} className="grid gap-4 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3>{name}</h3>
                <div className="flex">
                  <Button variant="ghost" size="icon" aria-label={t('menu.step_up', { name })} disabled={!canMove(i, -1)} onClick={() => move(i, -1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={t('menu.step_down', { name })} disabled={!canMove(i, 1)} onClick={() => move(i, 1)}>
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('menu.step_remove', { name })}
                    disabled={f.steps.length === 1}
                    onClick={() => put(f.steps.filter((x) => x.key !== s.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </div>
              <div className="grid gap-4 @lg:grid-cols-2">
                <Field label={t('menu.step_kind')}>
                  <Select value={s.kind} onChange={(e) => change(s.key, { kind: e.target.value as StageKind })}>
                    {STAGES.map((k) => (
                      <option key={k} value={k}>
                        {t(`menu.step.${k}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('menu.step_minutes')} error={problems.steps === 'menu.need.step_minutes' && (!s.minutes || s.minutes > 720) ? t(problems.steps) : undefined}>
                  <NumberInput value={s.minutes} onValue={(minutes) => change(s.key, { minutes })} unit={t('menu.minutes')} />
                </Field>
              </div>
              <Needs needs={s.needs} onNeeds={(needs) => change(s.key, { needs })} />
              {s.kind !== 'cleanup' && !s.needs.some((n) => n.kind === 'person') && <p className="font-bold text-success">{t('menu.step_free')}</p>}
              <More title={t('menu.step_name')} hint={t('menu.step_name_hint')}>
                <TwoLanguages
                  label={t('menu.step_name')}
                  max={80}
                  id={s.nameId}
                  en={s.nameEn}
                  onId={(nameId) => change(s.key, { nameId })}
                  onEn={(nameEn) => change(s.key, { nameEn })}
                  optional
                />
              </More>
            </li>
          );
        })}
      </ol>
      {f.steps.length < 12 && (
        <Button variant="outline" className="justify-self-start" onClick={add}>
          <Plus aria-hidden /> {t('menu.step_add')}
        </Button>
      )}
      {problems.steps && problems.steps !== 'menu.need.step_minutes' && (
        <div data-problem tabIndex={-1}>
          <Note tone="destructive">{t(problems.steps)}</Note>
        </div>
      )}
    </div>
  );
}

function Needs({ needs, onNeeds }: { needs: readonly Need[]; onNeeds(n: Need[]): void }) {
  const { t } = useI18n();
  const device = needs.find((n) => n.kind === 'device');
  return (
    <fieldset>
      <legend className="font-bold">{t('menu.step_uses')}</legend>
      <div className="grid grid-cols-2 gap-x-4 @lg:grid-cols-3">
        {(['person', ...PLACES] as const).map((k) => (
          <Checkbox
            key={k}
            label={t(`menu.unit.${k}`)}
            checked={needs.some((n) => n.kind === k)}
            disabled={needs.length >= 5 && !needs.some((n) => n.kind === k)}
            onCheckedChange={(on) => onNeeds(on === true ? [...needs, { kind: k }] : needs.filter((n) => n.kind !== k))}
          />
        ))}
      </div>
      {device && (
        <Field label={t('menu.device_can')} hint={t('menu.device_can_hint')} optional className="mt-2 max-w-sm">
          <Input maxLength={40} value={device.capability ?? ''} onChange={(e) => onNeeds(needs.map((n) => (n.kind === 'device' ? { ...n, capability: e.target.value } : n)))} />
        </Field>
      )}
    </fieldset>
  );
}

const LANES = ['person', ...PLACES] as const;

/** Who and what is busy when, in bars for the eye and in sentences for everyone. */
export function Occupied({ f }: { f: Form }) {
  const { t } = useI18n();
  const stages = stagesOf(f);
  const total = stages.reduce((a, s) => a + s.minutes, 0);
  const client = stages.filter((s) => s.kind !== 'cleanup').reduce((a, s) => a + s.minutes, 0);
  const free = practitionerFree(stages);
  const lanes = LANES.map((k) => ({ k, spans: occupied(stages, k) })).filter((l) => l.spans.length > 0);
  if (!total) return null;
  const long = (spans: readonly Span[]) => spans.reduce((a, s) => a + s.to - s.from, 0);
  return (
    <div className="grid gap-4 rounded-xl bg-secondary p-4 text-secondary-foreground">
      <p className="font-bold">{t('menu.client_here', { time: duration(t, client) })}</p>
      <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2">
        {lanes.map(({ k, spans }) => (
          <div key={k} className="contents">
            <dt>{t(`menu.unit.${k}`)}</dt>
            <dd className="relative h-4 rounded-sm bg-card forced-colors:outline" aria-hidden>
              {spans.map((s) => (
                <span
                  key={s.from}
                  data-ink={k === 'person' ? 'strong' : 'plain'}
                  className={cn('absolute inset-y-0 rounded-sm', k === 'person' ? 'bg-primary' : 'bg-input')}
                  style={{ left: `${(s.from / total) * 100}%`, width: `${((s.to - s.from) / total) * 100}%` }}
                />
              ))}
            </dd>
            <dd className="tabular text-right">{duration(t, long(spans))}</dd>
          </div>
        ))}
      </dl>
      {free.length > 0 ? (
        <ul>
          {free.map((s) => (
            <li key={s.from}>{t('menu.free_between', { from: s.from, to: s.to })}</li>
          ))}
        </ul>
      ) : (
        <p>{t('menu.never_free')}</p>
      )}
    </div>
  );
}
