import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Button, Field, Loaded, MoneyInput } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { useOutlet } from '../clients/data.ts';
import { Section } from '../stock/parts.tsx';

interface Goal {
  month: string;
  target: number | null;
  sold: number;
  /** Today included. */
  daysLeft: number;
  mayChange: boolean;
}

/** How far this month's sales are, whatever period the figures below it show. */
export function Target() {
  const { t, money, number } = useI18n();
  const { branch, at } = useOutlet();
  const [open, setOpen] = useState(false);
  // This adds up every sale of the month, so a page that stays open or is opened often asks once an hour. See day-load.test.ts.
  const q = useQuery({ queryKey: ['sales-target', branch.id], queryFn: () => get<Goal>(at('sales-target')), staleTime: 3_600_000, gcTime: 3_600_000 });
  // Without a target this is only of use to someone who may set one.
  if (q.data && !q.data.target && !q.data.mayChange) return null;
  const change = q.data?.mayChange && (
    <Button variant="outline" onClick={() => setOpen(true)}>
      {t(q.data.target ? 'insight.target_change' : 'insight.target_set')}
    </Button>
  );
  return (
    <Section title={t('insight.target')} hint={q.data && !q.data.target ? t('insight.target_none') : undefined} action={change}>
      <Loaded query={q} rows={1}>
        {({ target, sold, daysLeft }) => {
          if (!target) return null;
          const share = Math.floor((Math.max(0, sold) / target) * 100);
          const left = target - sold;
          return (
            <div className="grid max-w-3xl gap-2">
              <p>
                <span className="tabular font-serif text-3xl">{money(sold)}</span> {t('insight.target_of', { target: money(target), n: number(share) })}
              </p>
              {/* The words above say the same. */}
              <div aria-hidden className="h-3 overflow-hidden rounded-full border border-input bg-card">
                <div className="h-full bg-primary" style={{ width: `${Math.min(100, share)}%` }} />
              </div>
              <p className="text-muted-foreground">
                {left > 0 ? t('insight.target_left', { n: daysLeft, left: money(left), daily: money(Math.ceil(left / daysLeft)) }) : t('insight.target_reached')}
              </p>
            </div>
          );
        }}
      </Loaded>
      {open && q.data && <Change now={q.data.target} onClose={() => setOpen(false)} />}
    </Section>
  );
}

function Change({ now, onClose }: { now: number | null; onClose(): void }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [amount, setAmount] = useState(now);
  const save = useAction({ refresh: [['sales-target', branch.id]], onDone: onClose });
  return (
    <FormSheet
      title={t('insight.target')}
      description={t('insight.target_about')}
      action={t('common.save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ method: 'PUT', path: at('sales-target'), body: { amount: amount || null } })}
    >
      <Field label={t('insight.target_amount')} hint={t('insight.target_amount_hint')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
    </FormSheet>
  );
}
