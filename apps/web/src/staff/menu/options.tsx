import type { StageKind } from '@tbl/domain';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Checkbox, Choices, Field, MoneyInput, Note, Select, Sheet, Switch } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { duration } from '@/site/public/catalog.ts';
import { List, NumberInput, Row } from '../stock/parts.tsx';
import { type Choice, type Form, freshKey, STAGES, stepsOf } from './data.ts';
import { type Part, TwoLanguages } from './fields.tsx';

export function useDifference() {
  const { t, money } = useI18n();
  /** "+Rp50.000, +20 min" or "no extra cost". */
  return (o: Pick<Choice, 'priceDelta' | 'minutesDelta'>) =>
    [o.priceDelta !== 0 && `${o.priceDelta > 0 ? '+' : '−'}${money(Math.abs(o.priceDelta))}`, (o.minutesDelta ?? 0) > 0 && `+${duration(t, o.minutesDelta ?? 0)}`]
      .filter(Boolean)
      .join(', ') || t('site.no_extra');
}

type Editing = { option: Choice; isNew: boolean };

export function Options({ f, set, problems }: Part) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<Editing | null>(null);
  const groups = [...new Set(f.options.flatMap((o) => (o.groupKey ? [o.groupKey] : [])))];
  const fresh = (groupKey: string | null, required = false): Editing => ({
    isNew: true,
    option: { key: freshKey(), groupKey, required, nameId: '', nameEn: '', priceDelta: 0, minutesDelta: null, stageKind: 'hands_on', excludes: [] },
  });
  const edit = (option: Choice) => setEditing({ option, isNew: false });
  const extras = f.options.filter((o) => !o.groupKey);
  const full = f.options.length >= 30;
  return (
    <div className="grid gap-8">
      {problems.options && (
        <div data-problem tabIndex={-1}>
          <Note tone="destructive">{t(problems.options)}</Note>
        </div>
      )}
      {groups.map((g, i) => {
        const of = f.options.filter((o) => o.groupKey === g);
        const required = of.some((o) => o.required);
        return (
          <section key={g} aria-label={t('menu.set_n', { n: i + 1 })} className="grid gap-3">
            <h3>{t('menu.set_n', { n: i + 1 })}</h3>
            <Switch
              label={t('menu.set_required')}
              hint={t(required ? 'menu.set_required_on' : 'menu.set_required_off')}
              checked={required}
              onCheckedChange={(on) => set({ options: f.options.map((o) => (o.groupKey === g ? { ...o, required: on } : o)) })}
            />
            <Lines list={of} all={f.options} onEdit={edit} />
            {of.length < 2 && <p className="text-sm font-bold text-attention">{t('menu.set_one')}</p>}
            {!full && (
              <Button variant="outline" className="justify-self-start" onClick={() => setEditing(fresh(g, required))}>
                <Plus aria-hidden /> {t('menu.set_add_choice')}
              </Button>
            )}
          </section>
        );
      })}
      {extras.length > 0 && (
        <section aria-label={t('menu.extras')} className="grid gap-3">
          <h3>{t('menu.extras')}</h3>
          <Lines list={extras} all={f.options} onEdit={edit} />
        </section>
      )}
      {!full && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setEditing(fresh(null))}>
            <Plus aria-hidden /> {t('menu.extra_add')}
          </Button>
          <Button variant="outline" onClick={() => setEditing(fresh(freshKey(), true))}>
            <Plus aria-hidden /> {t('menu.set_add')}
          </Button>
        </div>
      )}
      {editing && (
        <OptionSheet
          key={editing.option.key}
          f={f}
          {...editing}
          onClose={() => setEditing(null)}
          onSave={(o) => {
            const list = editing.isNew ? [...f.options, o] : f.options.map((x) => (x.key === o.key ? o : x));
            // Clashing is mutual, so the other side is kept in step.
            set({
              options: list.map((x) => (x.key === o.key ? x : { ...x, excludes: [...x.excludes.filter((k) => k !== o.key), ...(o.excludes.includes(x.key) ? [o.key] : [])] })),
            });
            setEditing(null);
          }}
          onRemove={() => {
            set({ options: f.options.filter((x) => x.key !== editing.option.key).map((x) => ({ ...x, excludes: x.excludes.filter((k) => k !== editing.option.key) })) });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function Lines({ list, all, onEdit }: { list: readonly Choice[]; all: readonly Choice[]; onEdit(o: Choice): void }) {
  const { t, pick } = useI18n();
  const effect = useDifference();
  const nameOf = (o: Choice) => pick({ id: o.nameId, en: o.nameEn });
  return (
    <List>
      {list.map((o) => {
        const clash = all.filter((x) => o.excludes.includes(x.key)).map(nameOf);
        return (
          <Row
            key={o.key}
            title={nameOf(o)}
            detail={
              <>
                <span className="tabular">{effect(o)}</span>
                {clash.length > 0 && <span className="block">{t('menu.not_with', { list: clash.join(', ') })}</span>}
              </>
            }
            end={
              <Button variant="ghost" aria-label={`${t('common.edit')}: ${nameOf(o)}`} onClick={() => onEdit(o)}>
                {t('common.edit')}
              </Button>
            }
          />
        );
      })}
    </List>
  );
}

function OptionSheet({ f, option, isNew, onClose, onSave, onRemove }: { f: Form; option: Choice; isNew: boolean; onClose(): void; onSave(o: Choice): void; onRemove(): void }) {
  const { t, pick } = useI18n();
  const [o, setO] = useState(option);
  const [way, setWay] = useState<'same' | 'more' | 'less'>(option.priceDelta === 0 ? 'same' : option.priceDelta > 0 ? 'more' : 'less');
  const [amount, setAmount] = useState<number | null>(Math.abs(option.priceDelta) || null);
  const [tried, setTried] = useState(false);
  const patch = (p: Partial<Choice>) => setO((x) => ({ ...x, ...p }));
  const kinds = STAGES.filter((k) => stepsOf(f).some((s) => s.kind === k));
  const stageKind: StageKind = kinds.includes(o.stageKind) ? o.stageKind : (kinds.find((k) => k === 'hands_on') ?? kinds[0] ?? 'hands_on');
  const others = f.options.filter((x) => x.key !== o.key && !(o.groupKey && x.groupKey === o.groupKey));
  const noName = !o.nameId.trim() && !o.nameEn.trim();
  const noAmount = way !== 'same' && (!amount || amount > 100_000_000);
  const tooLong = (o.minutesDelta ?? 0) > 480;
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={isNew ? t(o.groupKey ? 'menu.set_add_choice' : 'menu.extra_add') : t('menu.option_edit')}
      description={t(o.groupKey ? 'menu.choice_hint' : 'menu.extra_hint')}
      footer={
        <>
          {!isNew && (
            <Button variant="ghost" onClick={onRemove}>
              {t('menu.option_remove')}
            </Button>
          )}
          <Button type="submit" form="option">
            {t('menu.option_done')}
          </Button>
        </>
      }
    >
      <form
        id="option"
        className="grid gap-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setTried(true);
          if (noName || noAmount || tooLong) return firstWrong(e.currentTarget);
          onSave({ ...o, stageKind, priceDelta: way === 'same' ? 0 : way === 'more' ? (amount ?? 0) : -(amount ?? 0) });
        }}
      >
        <TwoLanguages
          label={t('common.name')}
          hint={t(o.groupKey ? 'menu.choice_name_hint' : 'menu.extra_name_hint')}
          max={80}
          id={o.nameId}
          en={o.nameEn}
          onId={(nameId) => patch({ nameId })}
          onEn={(nameEn) => patch({ nameEn })}
          error={tried && noName ? t('menu.need.name') : undefined}
        />
        <div className="grid gap-3">
          <p className="font-bold">{t('menu.price_change')}</p>
          <Choices<'same' | 'more' | 'less'>
            layout="chips"
            label={t('menu.price_change')}
            value={way}
            onValue={setWay}
            options={(['same', 'more', 'less'] as const).map((value) => ({ value, label: t(`menu.price_change.${value}`) }))}
          />
          {way !== 'same' && (
            <Field label={t(way === 'more' ? 'menu.costs_more' : 'menu.costs_less')} error={tried && noAmount ? t('menu.need.amount') : undefined} className="max-w-60">
              <MoneyInput value={amount} onValue={setAmount} />
            </Field>
          )}
        </div>
        <Field label={t('menu.extra_time')} hint={t('menu.extra_time_hint')} optional error={tooLong ? t('menu.need.extra_time') : undefined}>
          <NumberInput value={o.minutesDelta} onValue={(minutesDelta) => patch({ minutesDelta })} unit={t('menu.minutes')} />
        </Field>
        {(o.minutesDelta ?? 0) > 0 && f.detailed && kinds.length > 1 && (
          <Field label={t('menu.which_step')} hint={t('menu.which_step_hint')}>
            <Select value={stageKind} onChange={(e) => patch({ stageKind: e.target.value as StageKind })}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t(`menu.step.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {others.length > 0 && (
          <fieldset>
            <legend className="font-bold">{t('menu.clash')}</legend>
            <p className="text-sm text-muted-foreground">{t('menu.clash_hint')}</p>
            {others.map((x) => (
              <Checkbox
                key={x.key}
                label={pick({ id: x.nameId, en: x.nameEn })}
                checked={o.excludes.includes(x.key)}
                onCheckedChange={(on) => patch({ excludes: on === true ? [...o.excludes, x.key] : o.excludes.filter((k) => k !== x.key) })}
              />
            ))}
          </fieldset>
        )}
      </form>
    </Sheet>
  );
}
