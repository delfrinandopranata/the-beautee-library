import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Empty, Field, Input, Loaded, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { percent, toBps, useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { FormSheet } from '../till/draft-sheets.tsx';

interface Rule {
  id: string;
  applies: 'service' | 'product';
  refId: string | null;
  staffId: string | null;
  staff: string | null;
  rateBps: number;
  effectiveFrom: string;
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
  const seen = new Set<string>();
  const now: Rule[] = [];
  const past: Rule[] = [];
  for (const r of rules.filter((x) => x.effectiveFrom <= today)) {
    const key = `${r.applies}:${r.refId}:${r.staffId}`;
    if (seen.has(key)) past.push(r);
    else {
      seen.add(key);
      now.push(r);
    }
  }
  return { now, past, later: rules.filter((r) => r.effectiveFrom > today) };
}

export default function Commission() {
  const { t, pick, number, localDate } = useI18n();
  const query = useOutletQuery<Data>('commission-rules');
  const [adding, setAdding] = useState(false);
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
          const rows = (rules: Rule[]) => (
            <List>
              {rules.map((r) => (
                <Row
                  key={r.id}
                  title={item(r)}
                  detail={`${r.staff ?? t('fin.everyone')}, ${t('fin.since', { date: `${localDate(r.effectiveFrom, 'short')} ${r.effectiveFrom.slice(0, 4)}` })}`}
                  end={<Badge tone="strong">{percent(r.rateBps, number)}</Badge>}
                />
              ))}
            </List>
          );
          return (
            <>
              {d.rules.length === 0 && <Empty title={t('fin.no_rates')}>{t('fin.no_rates_hint')}</Empty>}
              {now.length > 0 && (
                <Section title={t('fin.rates_now')} hint={t('fin.rates_order')}>
                  {rows(now)}
                </Section>
              )}
              {later.length > 0 && <Section title={t('fin.rates_later')}>{rows(later)}</Section>}
              {past.length > 0 && <Section title={t('fin.rates_past')}>{rows(past)}</Section>}
              {adding && <RateSheet data={d} onClose={() => setAdding(false)} />}
            </>
          );
        }}
      </Loaded>
    </>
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
      disabled={bps === null || !from}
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
      <Field label={t('fin.rate')} hint={t('fin.rate_hint')}>
        <Input inputMode="decimal" autoComplete="off" className="max-w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
      </Field>
      <Field label={t('fin.starts_on')}>
        <Input type="date" min={d.today} value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Note>{t('fin.rate_note')}</Note>
    </FormSheet>
  );
}
