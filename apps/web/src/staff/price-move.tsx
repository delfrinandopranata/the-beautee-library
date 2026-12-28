import { PRICE_STEPS, type PriceMove } from '@tbl/domain';
import { useState } from 'react';
import { Field, MoneyInput, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { NumberInput } from './stock/parts.tsx';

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
      <Field label={t('menu.prices_value')} error={tried && !sized ? t(by === 'percent' ? 'menu.prices_need' : 'menu.prices_need_amount') : undefined}>
        {by === 'percent' ? <NumberInput value={share} onValue={setShare} unit="%" /> : <MoneyInput value={amount} onValue={setAmount} />}
      </Field>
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
