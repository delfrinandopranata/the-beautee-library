import { dayBounds, toLocal } from '@tbl/domain';
import { type FormEvent, useId, useState } from 'react';
import { Button, Field, Input, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { NumberInput } from '../stock/parts.tsx';
import { useOutlet } from './data.ts';
import type { Promo } from './promotions.tsx';

/** More days or more uses for a code that is on. Nothing here can take away what a client was promised. */
export function PromotionExtend({ promo: p, onClose }: { promo: Promo; onClose(): void }) {
  const { t, number } = useI18n();
  const { branch, at } = useOutlet();
  const form = useId();
  const until = toLocal(p.endsAt - 1, branch.timeZone).date;
  const [to, setTo] = useState(until);
  const [maxUses, setMaxUses] = useState(p.maxUses);
  const save = useAction({ refresh: [['promotions', branch.id]], success: 'crm.code_extended', onDone: onClose });
  const tooFew = p.maxUses !== null && maxUses !== null && maxUses < p.maxUses;
  const same = to === until && maxUses === p.maxUses;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: at(`promotions/${p.id}/extend`), body: { endsAt: to === until ? p.endsAt : dayBounds(to, branch.timeZone).end, maxUses } });
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('crm.code_extend_named', { code: p.code })}
      description={t('crm.code_extend_hint')}
      footer={
        <Button type="submit" form={form} busy={save.busy} disabled={same || tooFew}>
          {t('crm.code_extend')}
        </Button>
      }
    >
      <form id={form} onSubmit={submit} className="grid gap-5">
        <Field label={t('crm.last_day')}>
          <Input type="date" required min={until} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {p.maxUses !== null && (
          <Field label={t('crm.max_uses')} hint={t('crm.max_uses_hint')} optional error={tooFew ? t('crm.uses_least', { n: number(p.maxUses) }) : undefined}>
            <NumberInput value={maxUses} onValue={(v) => setMaxUses(v || null)} />
          </Field>
        )}
      </form>
    </Sheet>
  );
}
