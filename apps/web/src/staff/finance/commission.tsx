import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { percent, toBps, useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';

interface Rule {
  id: string;
  applies: 'service' | 'product';
  refId: string | null;
  staffId: string | null;
  staff: string | null;
  rateBps: number;
  effectiveFrom: string;
  /** From this day on the person or item has no rate of its own. */
  ended: boolean;
}
interface Data {
  today: string;
  rules: Rule[];
  services: { id: string; nameId: string; nameEn: string }[];
  products: { id: string; name: string }[];
  staff: { id: string; name: string }[];
}

/** The rule used today for each combination, then what comes later and what used to apply. */
function sortRules(rules: readonly Rule[], today: string) {
  const same = (r: Rule) => `${r.applies}:${r.refId}:${r.staffId}`;
  const seen = new Set<string>();
  const now: Rule[] = [];
  const past: Rule[] = [];
  for (const r of rules.filter((x) => x.effectiveFrom <= today)) {
    if (seen.has(same(r)) || r.ended) past.push(r);
    else now.push(r);
    seen.add(same(r));
  }
  // Of two plans for the same day the newest counts.
  const planned = new Set<string>();
  const later = rules.filter((r) => {
    const key = `${same(r)}:${r.effectiveFrom}`;
    if (r.effectiveFrom <= today || planned.has(key)) return false;
    planned.add(key);
    return true;
  });
  return { now, past, later };
}

export default function Commission() {
  const { t, pick, number, localDate } = useI18n();
  const query = useOutletQuery<Data>('commission-rules');
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<Rule | null>(null);
  const [undoing, setUndoing] = useState<Rule | null>(null);
  const at = useOutletPath();
  const undo = useAction({ refresh: useMoneyKeys(), onDone: () => setUndoing(null) });
  return (
    <>
      <PageHeader
        title={t('fin.rates_title')}
        description={t('fin.commission_lead')}
        actions={
          <Button disabled={!query.data} onClick={() => setAdding(true)}>
            {t('fin.set_rate')}
          </Button>
        }
      />
      <Loaded query={query}>
        {(d) => {
          const { now, past, later } = sortRules(d.rules, d.today);
          const item = (r: Rule) => {
            const service = d.services.find((s) => s.id === r.refId);
            const name = service ? pick({ id: service.nameId, en: service.nameEn }) : d.products.find((p) => p.id === r.refId)?.name;
            return name ?? t(r.applies === 'service' ? 'fin.all_services' : 'fin.all_products');
          };
          const who = (r: Rule) => r.staff ?? t('fin.everyone');
          const starts = (r: Rule) => `${localDate(r.effectiveFrom, 'short')} ${r.effectiveFrom.slice(0, 4)}`;
          const rows = (rules: Rule[], when: 'now' | 'later' | 'past') => (
            <List>
              {rules.map((r) => (
                <Row
                  key={r.id}
                  title={item(r)}
                  detail={`${who(r)}, ${t('fin.since', { date: starts(r) })}`}
                  end={
                    <>
                      {r.ended ? (
                        <Badge tone="neutral">{t(when === 'past' ? 'fin.rate_ended_past' : 'fin.rate_ended')}</Badge>
                      ) : (
                        <Badge tone={when === 'past' ? 'neutral' : 'strong'}>{percent(r.rateBps, number)}</Badge>
                      )}
                      {when === 'now' && (
                        <Button variant="outline" onClick={() => setEnding(r)} aria-label={t('fin.rate_end_named', { item: item(r), person: who(r) })}>
                          {t('fin.rate_end')}
                        </Button>
                      )}
                      {when === 'later' && (
                        <Button variant="outline" onClick={() => setUndoing(r)} aria-label={t('fin.rate_undo_named', { item: item(r), person: who(r) })}>
                          {t('fin.rate_undo')}
                        </Button>
                      )}
                    </>
                  }
                />
              ))}
            </List>
          );
          return (
            <>
              {d.rules.length === 0 && <Empty title={t('fin.no_rates')}>{t('fin.no_rates_hint')}</Empty>}
              {now.length > 0 && (
                <Section title={t('fin.rates_now')} hint={t('fin.rates_order')}>
                  {rows(now, 'now')}
                </Section>
              )}
              {later.length > 0 && <Section title={t('fin.rates_later')}>{rows(later, 'later')}</Section>}
              {past.length > 0 && <Section title={t('fin.rates_past')}>{rows(past, 'past')}</Section>}
              {ending && <EndSheet rule={ending} name={`${item(ending)}, ${who(ending)}, ${percent(ending.rateBps, number)}`} today={d.today} onClose={() => setEnding(null)} />}
              {undoing && (
                <Confirm
                  open
                  onOpenChange={(o) => !o && setUndoing(null)}
                  title={t('fin.rate_undo_title')}
                  body={t('fin.rate_undo_body', { item: item(undoing), person: who(undoing), date: starts(undoing) })}
                  action={t('fin.rate_undo')}
                  busy={undo.busy}
                  onConfirm={() => undo.run({ path: at(`commission-rules/${undoing.id}/withdraw`) })}
                />
              )}
              {adding && <RateSheet data={d} onClose={() => setAdding(false)} />}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function EndSheet({ rule, name, today, onClose }: { rule: Rule; name: string; today: string; onClose(): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [from, setFrom] = useState(today);
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={t('fin.rate_end_title')}
      description={name}
      action={t('fin.rate_end_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`commission-rules/${rule.id}/end`), body: { from } })}
    >
      <Field label={t('fin.rate_end_from')} hint={t('fin.rate_end_hint')} needed={!from && t('common.wrong.missing')}>
        <Input type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function RateSheet({ data: d, onClose }: { data: Data; onClose(): void }) {
  const { t, pick } = useI18n();
  const at = useOutletPath();
  const [applies, setApplies] = useState<'service' | 'product'>('service');
  const [ref, setRef] = useState('');
  const [person, setPerson] = useState('');
  const [rate, setRate] = useState('');
  const [from, setFrom] = useState(d.today);
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  const bps = toBps(rate);
  const items = applies === 'service' ? d.services.map((s) => ({ id: s.id, name: pick({ id: s.nameId, en: s.nameEn }) })) : d.products;
  return (
    <FormSheet
      title={t('fin.set_rate')}
      action={t('fin.set_rate_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at('commission-rules'), body: { applies, refId: ref || null, staffId: person || null, rateBps: bps, effectiveFrom: from } })}
    >
      <Choices
        layout="chips"
        label={t('fin.applies_to')}
        value={applies}
        onValue={(v) => {
          setApplies(v);
          setRef('');
        }}
        options={[
          { value: 'service', label: t('fin.services') },
          { value: 'product', label: t('fin.products') },
        ]}
      />
      <Field label={t(applies === 'service' ? 'fin.service' : 'fin.product')}>
        <Select value={ref} onChange={(e) => setRef(e.target.value)}>
          <option value="">{t(applies === 'service' ? 'fin.all_services' : 'fin.all_products')}</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('pos.person')}>
        <Select value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">{t('fin.everyone')}</option>
          {d.staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('fin.rate')} hint={t('fin.rate_hint')} needed={bps === null && t('common.wrong.missing')}>
        <Input inputMode="decimal" autoComplete="off" className="max-w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
      </Field>
      <Field label={t('fin.starts_on')} needed={!from && t('common.wrong.missing')}>
        <Input type="date" min={d.today} value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Note>{t('fin.rate_note')}</Note>
    </FormSheet>
  );
}
