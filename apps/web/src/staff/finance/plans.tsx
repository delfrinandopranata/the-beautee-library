import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Checkbox, Choices, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { percent, toBps, useMoneyKeys } from '../till/data.ts';
import { FormSheet } from '../till/draft-sheets.tsx';

type State = 'draft' | 'active' | 'retired';
interface PackagePlan {
  id: string;
  nameId: string;
  nameEn: string;
  serviceIds: string[];
  branchIds: string[];
  visits: number;
  price: number;
  validDays: number;
  state: State;
  sold: number;
}
interface MembershipPlan {
  id: string;
  nameId: string;
  nameEn: string;
  price: number;
  periodDays: number;
  serviceDiscountBps: number;
  termsId: string;
  termsEn: string;
  state: State;
  sold: number;
}
interface Data {
  packages: PackagePlan[];
  memberships: MembershipPlan[];
  services: { id: string; nameId: string; nameEn: string }[];
  branches: { id: string; name: string }[];
  /** Whether this person manages plans in every outlet. A membership counts in all of them. */
  everywhere: boolean;
}

export default function Plans() {
  const { t, pick, money, number } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['money', branch.id, 'plans'], queryFn: () => get<Data>('/v1/plans') });
  const { session } = useSession();
  const manages = (id: string) => session?.branches.some((b) => b.id === id && b.permissions.includes('plans.manage')) ?? false;
  const [adding, setAdding] = useState<'package' | 'membership' | null>(null);
  return (
    <>
      <PageHeader title={t('fin.plans')} description={t('fin.plans_lead')} />
      {!branch.features.includes('stored_value') && (
        <Note tone="attention" className="mb-6">
          {t('fin.stored_off')}
        </Note>
      )}
      <Loaded query={query}>
        {(d) => (
          <>
            <Section title={t('fin.packages')} action={<Button onClick={() => setAdding('package')}>{t('fin.new_package')}</Button>}>
              {d.packages.length ? (
                <List>
                  {d.packages.map((p) => (
                    <Plan
                      key={p.id}
                      kind="package"
                      plan={p}
                      locked={!p.branchIds.every(manages)}
                      detail={
                        <>
                          <span className="block">{t('pos.package_terms', { n: p.visits, days: p.validDays })}</span>
                          <span className="block">
                            {p.serviceIds
                              .map((id) => d.services.find((s) => s.id === id))
                              .map((s) => (s ? pick({ id: s.nameId, en: s.nameEn }) : null))
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                          <span className="block">
                            {p.branchIds
                              .map((id) => d.branches.find((b) => b.id === id)?.name)
                              .filter(Boolean)
                              .join(', ')}
                          </span>
                        </>
                      }
                    />
                  ))}
                </List>
              ) : (
                <Empty title={t('fin.no_packages')}>{t('fin.no_packages_hint')}</Empty>
              )}
            </Section>
            <Section
              title={t('fin.memberships')}
              hint={d.everywhere ? undefined : t('fin.memberships_everywhere')}
              action={d.everywhere && <Button onClick={() => setAdding('membership')}>{t('fin.new_membership')}</Button>}
            >
              {d.memberships.length ? (
                <List>
                  {d.memberships.map((m) => (
                    <Plan
                      key={m.id}
                      kind="membership"
                      plan={m}
                      locked={!d.everywhere}
                      detail={t('fin.member_benefit', { price: money(m.price), days: m.periodDays, rate: percent(m.serviceDiscountBps, number) })}
                    />
                  ))}
                </List>
              ) : (
                <Empty title={t('fin.no_memberships')}>{t('fin.no_memberships_hint')}</Empty>
              )}
            </Section>
            {adding === 'package' && <PackageForm data={d} onClose={() => setAdding(null)} />}
            {adding === 'membership' && <MembershipForm onClose={() => setAdding(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

function Plan({
  kind,
  plan: p,
  locked,
  detail,
}: {
  kind: 'package' | 'membership';
  plan: { id: string; nameId: string; nameEn: string; price: number; state: State; sold: number };
  /** Decided by someone who manages every outlet where the plan counts. */
  locked: boolean;
  detail: React.ReactNode;
}) {
  const { t, pick, money } = useI18n();
  const [ask, setAsk] = useState<'active' | 'retired' | null>(null);
  const run = useAction({ refresh: useMoneyKeys(), onDone: () => setAsk(null) });
  const name = pick({ id: p.nameId, en: p.nameEn });
  return (
    <Row
      title={name}
      detail={
        <>
          {detail}
          {p.sold > 0 && <span className="block">{t('fin.sold', { n: p.sold })}</span>}
        </>
      }
      end={
        <>
          <span className="tabular font-bold">{money(p.price)}</span>
          <Badge tone={p.state === 'active' ? 'success' : 'neutral'}>{t(`fin.plan.${p.state}`)}</Badge>
          {!locked && p.state === 'draft' && <Button onClick={() => setAsk('active')}>{t('fin.start_selling')}</Button>}
          {!locked && p.state !== 'retired' && (
            <Button variant="outline" onClick={() => setAsk('retired')}>
              {t('fin.stop_selling')}
            </Button>
          )}
        </>
      }
    >
      <Confirm
        open={ask !== null}
        onOpenChange={(o) => !o && setAsk(null)}
        destructive={ask === 'retired'}
        title={t(ask === 'retired' ? 'fin.stop_title' : 'fin.start_title', { name })}
        body={t(ask === 'retired' ? 'fin.stop_body' : 'fin.start_body')}
        action={t(ask === 'retired' ? 'fin.stop_selling' : 'fin.start_selling')}
        busy={run.busy}
        onConfirm={() => run.run({ path: `/v1/plans/${p.id}/state`, body: { kind, state: ask } })}
      />
    </Row>
  );
}

const whole = (v: string, max: number) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max ? Number(v) : null);
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4);

function Names({ id, en, onChange }: { id: string; en: string; onChange(v: { nameId?: string; nameEn?: string }): void }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('fin.name_id')}>
        <Input lang="id" maxLength={80} value={id} onChange={(e) => onChange({ nameId: e.target.value })} />
      </Field>
      <Field label={t('fin.name_en')}>
        <Input lang="en" maxLength={80} value={en} onChange={(e) => onChange({ nameEn: e.target.value })} />
      </Field>
    </>
  );
}

function PackageForm({ data: d, onClose }: { data: Data; onClose(): void }) {
  const { t, pick, money } = useI18n();
  const branch = useBranch();
  const [x, setX] = useState({ nameId: '', nameEn: '', price: null as number | null, visits: '', validDays: '', serviceIds: [] as string[], branchIds: [branch.id] });
  const set = (change: Partial<typeof x>) => setX({ ...x, ...change });
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.plan_saved', onDone: onClose });
  const visits = whole(x.visits, 100);
  const validDays = whole(x.validDays, 1095);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((v) => v !== id) : [...list, id]);
  return (
    <FormSheet
      title={t('fin.new_package')}
      description={t('fin.plan_hint')}
      action={t('fin.save_draft')}
      busy={save.busy}
      disabled={!x.nameId.trim() || !x.nameEn.trim() || !x.price || !visits || !validDays || !x.serviceIds.length || !x.branchIds.length}
      onClose={onClose}
      onSave={() => save.run({ path: '/v1/plans', body: { kind: 'package', ...x, nameId: x.nameId.trim(), nameEn: x.nameEn.trim(), visits, validDays } })}
    >
      <Names id={x.nameId} en={x.nameEn} onChange={set} />
      <fieldset>
        <legend className="font-bold">{t('fin.covers')}</legend>
        {d.services.length === 0 && <p>{t('fin.no_services')}</p>}
        {d.services.map((s) => (
          <Checkbox
            key={s.id}
            label={pick({ id: s.nameId, en: s.nameEn })}
            checked={x.serviceIds.includes(s.id)}
            onCheckedChange={() => set({ serviceIds: toggle(x.serviceIds, s.id) })}
          />
        ))}
      </fieldset>
      <Field label={t('fin.visits_count')}>
        <Input inputMode="numeric" className="max-w-32" value={x.visits} onChange={(e) => set({ visits: digits(e.target.value) })} />
      </Field>
      <Field label={t('fin.plan_price')} hint={x.price && visits ? t('fin.per_visit', { amount: money(Math.floor(x.price / visits)) }) : undefined}>
        <MoneyInput value={x.price} onValue={(price) => set({ price })} />
      </Field>
      <Field label={t('fin.valid_days')}>
        <Input inputMode="numeric" className="max-w-32" value={x.validDays} onChange={(e) => set({ validDays: digits(e.target.value) })} />
      </Field>
      {d.branches.length > 1 && (
        <fieldset>
          <legend className="font-bold">{t('fin.usable_at')}</legend>
          {d.branches.map((b) => (
            <Checkbox key={b.id} label={b.name} checked={x.branchIds.includes(b.id)} onCheckedChange={() => set({ branchIds: toggle(x.branchIds, b.id) })} />
          ))}
        </fieldset>
      )}
    </FormSheet>
  );
}

function MembershipForm({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const [x, setX] = useState({ nameId: '', nameEn: '', price: null as number | null, period: '30', rate: '', termsId: '', termsEn: '' });
  const set = (change: Partial<typeof x>) => setX({ ...x, ...change });
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.plan_saved', onDone: onClose });
  const bps = toBps(x.rate);
  return (
    <FormSheet
      title={t('fin.new_membership')}
      description={t('fin.plan_hint')}
      action={t('fin.save_draft')}
      busy={save.busy}
      disabled={!x.nameId.trim() || !x.nameEn.trim() || !x.price || bps === null || !x.termsId.trim() || !x.termsEn.trim()}
      onClose={onClose}
      onSave={() =>
        save.run({
          path: '/v1/plans',
          body: {
            kind: 'membership',
            nameId: x.nameId.trim(),
            nameEn: x.nameEn.trim(),
            price: x.price,
            periodDays: Number(x.period),
            serviceDiscountBps: bps,
            termsId: x.termsId.trim(),
            termsEn: x.termsEn.trim(),
          },
        })
      }
    >
      <Names id={x.nameId} en={x.nameEn} onChange={set} />
      <Choices
        layout="chips"
        label={t('fin.term')}
        value={x.period}
        onValue={(period) => set({ period })}
        options={['30', '90', '180', '365'].map((d) => ({ value: d, label: t('fin.days', { n: d }) }))}
      />
      <Field label={t('fin.term_price')} hint={t('fin.term_price_hint')}>
        <MoneyInput value={x.price} onValue={(price) => set({ price })} />
      </Field>
      <Field label={t('fin.member_rate')} hint={t('fin.member_rate_hint')}>
        <Input inputMode="decimal" className="max-w-32" value={x.rate} onChange={(e) => set({ rate: e.target.value })} />
      </Field>
      <Field label={t('fin.terms_id')}>
        <Textarea lang="id" maxLength={2000} value={x.termsId} onChange={(e) => set({ termsId: e.target.value })} />
      </Field>
      <Field label={t('fin.terms_en')}>
        <Textarea lang="en" maxLength={2000} value={x.termsEn} onChange={(e) => set({ termsEn: e.target.value })} />
      </Field>
    </FormSheet>
  );
}
