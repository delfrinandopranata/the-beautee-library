import { addDays, dayBounds, PRICE_STEPS, type PriceMove } from '@tbl/domain';
import { useState } from 'react';
import { Choices, Field, Input, MoneyInput, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { NumberInput, useToday } from './stock/parts.tsx';

/** How far many prices move together: up or down, by a share or an amount, and rounded. */
export function usePriceMove() {
  const { t, money, currency } = useI18n();
  const steps = PRICE_STEPS[currency];
  const [way, setWay] = useState<'up' | 'down'>('up');
  const [by, setBy] = useState<PriceMove['by']>('percent');
  const [share, setShare] = useState<number | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [round, setRound] = useState(steps[0] ?? 1);
  const size = by === 'percent' ? share : amount;
  const sized = size !== null && size > 0 && (by === 'amount' || size <= 90);
  const move: PriceMove = { by, value: sized ? (way === 'up' ? size : -size) : 0, round };
  const fields = (tried: boolean) => (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={t('menu.prices_way')}>
        <Select value={way} onChange={(e) => setWay(e.target.value as 'up' | 'down')}>
          <option value="up">{t('menu.prices_up')}</option>
          <option value="down">{t('menu.prices_down')}</option>
        </Select>
      </Field>
      <Field label={t('menu.prices_by')}>
        <Select value={by} onChange={(e) => setBy(e.target.value as PriceMove['by'])}>
          <option value="percent">{t('menu.prices_percent')}</option>
          <option value="amount">{t('menu.prices_amount')}</option>
        </Select>
      </Field>
      <div id="price-size">
        <Field label={t('menu.prices_value')} error={tried && !sized ? t(by === 'percent' ? 'menu.prices_need' : 'menu.prices_need_amount') : undefined}>
          {by === 'percent' ? <NumberInput value={share} onValue={setShare} unit="%" /> : <MoneyInput value={amount} onValue={setAmount} />}
        </Field>
      </div>
      <Field label={t('menu.prices_round')}>
        <Select value={round} onChange={(e) => setRound(Number(e.target.value))}>
          {steps.map((n) => (
            <option key={n} value={n}>
              {money(n)}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
  return { move, sized, fields };
}

/** When new prices start: now, or at the beginning of a later day. */
export function usePriceStart() {
  const { t } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [day, setDay] = useState(addDays(today, 1));
  const dated = when === 'now' || (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, 730));
  const start = when === 'now' || !dated ? null : dayBounds(day, b.timeZone).start;
  const fields = (
    <>
      <h3>{t('menu.when')}</h3>
      <Choices<'now' | 'later'>
        label={t('menu.when')}
        value={when}
        onValue={setWhen}
        options={[
          { value: 'now', label: t('menu.when_now') },
          { value: 'later', label: t('menu.when_later'), hint: t('menu.when_later_hint') },
        ]}
      />
      {when === 'later' && (
        <div id="price-start">
          <Field label={t('menu.starts_on')} className="max-w-60" error={dated ? undefined : t('menu.need.date')}>
            <Input type="date" min={addDays(today, 1)} max={addDays(today, 730)} value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
        </div>
      )}
    </>
  );
  return { start, dated, fields };
}
