import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleSlash, FilePen } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Confirm, Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List, Row } from '../stock/parts.tsx';
import { useDay, useOutlet } from './data.ts';
import { PromotionForm } from './promotion-form.tsx';

export interface Promo {
  id: string;
  code: string;
  name: Bilingual;
  everywhere: boolean;
  type: 'fixed' | 'percent';
  value: number;
  cap: number | null;
  minSpend: number;
  priority: number;
  stackable: boolean;
  serviceIds: string[] | null;
  weekdays: number[] | null;
  minuteFrom: number | null;
  minuteTo: number | null;
  startsAt: number;
  endsAt: number;
  maxUses: number | null;
  perClient: number | null;
  state: 'draft' | 'active' | 'ended';
  uses: number;
  given: number;
}
const LOOK = {
  draft: { tone: 'neutral', icon: FilePen },
  active: { tone: 'success', icon: CircleCheck },
  ended: { tone: 'neutral', icon: CircleSlash },
} as const;

export function Promotions() {
  const { t, pick, money, number } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const [form, setForm] = useState<Promo | 'new' | null>(null);
  const [change, setChange] = useState<{ promo: Promo; to: 'active' | 'ended' } | null>(null);
  const shown = useShown(50, branch.id);
  const q = useQuery({ ...longer(['promotions', branch.id], shown.n), queryFn: () => get<{ items: Promo[]; more: boolean }>(at(`promotions?shown=${shown.n}`)) });
  const save = useAction({ refresh: [['promotions', branch.id]], onDone: () => setChange(null) });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-muted-foreground">{t('crm.codes_hint')}</p>
        <Button onClick={() => setForm('new')}>{t('crm.code_new')}</Button>
      </div>
      <Loaded query={q}>
        {({ items }) =>
          items.length ? (
            <List label={t('crm.tab.codes')}>
              {items.map((p) => (
                <Row
                  key={p.id}
                  title={
                    <>
                      <span className="tabular">{p.code}</span> <span className="font-normal">{pick(p.name)}</span>
                    </>
                  }
                  detail={
                    <>
                      <p>
                        {p.type === 'fixed'
                          ? t('crm.off_fixed', { amount: money(p.value) })
                          : t(p.cap ? 'crm.off_percent_cap' : 'crm.off_percent', { n: number(p.value / 100), cap: money(p.cap ?? 0) })}{' '}
                        {t('crm.valid_between', { from: day(p.startsAt), to: day(p.endsAt - 1) })}
                      </p>
                      <p>
                        {p.maxUses ? t('crm.used_of', { n: p.uses, max: number(p.maxUses) }) : t('crm.used', { n: p.uses })}
                        {p.given > 0 && ` ${t('crm.given', { amount: money(p.given) })}`}
                      </p>
                    </>
                  }
                  end={
                    <>
                      <Badge {...LOOK[p.state]}>{t(`crm.code_state.${p.state}`)}</Badge>
                      {p.everywhere ? (
                        <span className="text-sm text-muted-foreground">{t('crm.code_everywhere')}</span>
                      ) : (
                        <>
                          {p.state === 'draft' && (
                            <Button variant="outline" onClick={() => setForm(p)} aria-label={t('crm.code_edit_named', { code: p.code })}>
                              {t('common.edit')}
                            </Button>
                          )}
                          {p.state === 'draft' && p.endsAt > Date.now() / 1000 && (
                            <Button onClick={() => setChange({ promo: p, to: 'active' })} aria-label={t('crm.code_on_named', { code: p.code })}>
                              {t('crm.code_on')}
                            </Button>
                          )}
                          {p.state === 'active' && (
                            <Button variant="outline" onClick={() => setChange({ promo: p, to: 'ended' })} aria-label={t('crm.code_end_named', { code: p.code })}>
                              {t('crm.code_end')}
                            </Button>
                          )}
                        </>
                      )}
                    </>
                  }
                />
              ))}
            </List>
          ) : (
            <Empty title={t('crm.codes_none')}>{t('crm.codes_none_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
      {form && <PromotionForm promo={form === 'new' ? null : form} onClose={() => setForm(null)} />}
      {change && (
        <Confirm
          open
          onOpenChange={(o) => !o && setChange(null)}
          title={t(change.to === 'active' ? 'crm.code_on_title' : 'crm.code_end_title', { code: change.promo.code })}
          body={t(change.to === 'active' ? 'crm.code_on_body' : 'crm.code_end_body')}
          action={t(change.to === 'active' ? 'crm.code_on' : 'crm.code_end')}
          destructive={change.to === 'ended'}
          busy={save.busy}
          onConfirm={() => save.run({ path: at(`promotions/${change.promo.id}/state`), body: { to: change.to } })}
        />
      )}
    </>
  );
}
