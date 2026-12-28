import { CircleCheck, LockKeyhole, PencilLine } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Empty, Field, Input, Loaded, MoneyInput, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { LinkRow, List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { type BookRequest, Requests } from './requests.tsx';

export type PeriodState = 'open' | 'locked' | 'paid';
interface Data {
  today: string;
  periods: { id: string; dateFrom: string; dateTo: string; state: PeriodState; total: number }[];
  more: boolean;
  open: { staffId: string; staff: string; commission: number; adjustments: number; tips: number; total: number }[];
  staff: { id: string; name: string }[];
  nextFrom: string | null;
  requests: BookRequest[];
  /** Nobody else could approve a change to the viewer's own earnings. */
  alone: boolean;
  /** The viewer as a member of the team, if they are one. */
  me: string | null;
}

export function PeriodBadge({ state }: { state: PeriodState }) {
  const { t } = useI18n();
  return (
    <Badge tone={state === 'paid' ? 'success' : state === 'locked' ? 'strong' : 'neutral'} icon={state === 'paid' ? CircleCheck : state === 'locked' ? LockKeyhole : PencilLine}>
      {t(`fin.period.${state}`)}
    </Badge>
  );
}

export default function Payouts() {
  const { t, money, localDate } = useI18n();
  const shown = useShown(50, '', 'payouts');
  const query = useOutletQuery<Data>('payouts', 'payouts', { shown: shown.n });
  const [sheet, setSheet] = useState<'period' | 'adjust' | null>(null);
  return (
    <>
      <PageHeader
        title={t('fin.payouts')}
        description={t('fin.payouts_lead')}
        actions={
          <>
            <Button variant="outline" disabled={!query.data} onClick={() => setSheet('adjust')}>
              {t('fin.adjust')}
            </Button>
            <Button disabled={!query.data} onClick={() => setSheet('period')}>
              {t('fin.new_period')}
            </Button>
          </>
        }
      />
      <Loaded query={query}>
        {(d) => (
          <>
            <Requests requests={d.requests} alone={d.alone} decides approveBody={t('fin.approve_adjust_body')} />
            <Section title={t('fin.unpaid')} hint={t('fin.unpaid_hint')}>
              {d.open.length ? (
                <List>
                  {d.open.map((p) => (
                    <Row
                      key={p.staffId}
                      title={p.staff}
                      detail={<Parts commission={p.commission} adjustments={p.adjustments} tips={p.tips} />}
                      end={<span className="tabular font-bold">{money(p.total)}</span>}
                    />
                  ))}
                </List>
              ) : (
                <p className="text-muted-foreground">{t('fin.nothing_unpaid')}</p>
              )}
            </Section>
            <Section title={t('fin.periods')}>
              {d.periods.length ? (
                <List>
                  {d.periods.map((p) => (
                    <LinkRow
                      key={p.id}
                      to={`/team/payouts/${p.id}`}
                      title={`${localDate(p.dateFrom, 'short')} – ${localDate(p.dateTo, 'short')} ${p.dateTo.slice(0, 4)}`}
                      end={<PeriodBadge state={p.state} />}
                      amount={p.state !== 'open' && money(p.total)}
                    />
                  ))}
                </List>
              ) : (
                <Empty title={t('fin.no_periods')}>{t('fin.no_periods_hint')}</Empty>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
            </Section>
            {sheet === 'period' && <PeriodSheet from={d.nextFrom ?? `${d.today.slice(0, 7)}-01`} onClose={() => setSheet(null)} />}
            {sheet === 'adjust' && <AdjustSheet data={d} onClose={() => setSheet(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

export function Parts({ commission, adjustments, tips }: { commission: number; adjustments: number; tips: number }) {
  const { t, money } = useI18n();
  return (
    <span className="tabular">
      {[
        t('fin.commission_is', { amount: money(commission) }),
        t('fin.tips_are', { amount: money(tips) }),
        adjustments !== 0 && t('fin.adjustments_are', { amount: money(adjustments) }),
      ]
        .filter(Boolean)
        .join(', ')}
    </span>
  );
}

function PeriodSheet({ from: first, onClose }: { from: string; onClose(): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.period_made', onDone: onClose });
  return (
    <FormSheet
      title={t('fin.new_period')}
      description={t('fin.new_period_hint')}
      action={t('fin.new_period')}
      busy={save.busy}
      disabled={from !== '' && to !== '' && from > to}
      onClose={onClose}
      onSave={() => save.run({ path: at('payouts'), body: { dateFrom: from, dateTo: to } })}
    >
      <Field label={t('fin.from')} needed={!from && t('common.wrong.missing')}>
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field label={t('fin.to')} error={from && to && from > to ? t('error.date_order') : undefined} needed={!to && t('common.wrong.missing')}>
        <Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function AdjustSheet({ data: { staff, me, alone }, onClose }: { data: Data; onClose(): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [person, setPerson] = useState('');
  const [kind, setKind] = useState<'add' | 'less'>('add');
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const own = person !== '' && person === me;
  const save = useAction({ refresh: useMoneyKeys(), success: own && !alone ? 'fin.journal_sent' : 'common.saved', onDone: onClose });
  return (
    <FormSheet
      title={t('fin.adjust')}
      description={t('fin.adjust_hint')}
      action={t(own && !alone ? 'fin.journal_send' : 'fin.adjust_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => amount && save.run({ path: at('earnings/adjust'), body: { staffId: person, amount: kind === 'add' ? amount : -amount, note: note.trim() } })}
    >
      {!staff.length && <Note tone="attention">{t('people.empty')}</Note>}
      <Field label={t('pos.person')} needed={!person && t('common.wrong.choose')}>
        <Select value={person} onChange={(e) => setPerson(e.target.value)}>
          <option value="">{t('pos.choose')}</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      {own && <Note tone="attention">{t(alone ? 'fin.adjust_own_alone' : 'fin.adjust_own')}</Note>}
      <Choices
        layout="chips"
        label={t('fin.adjust')}
        value={kind}
        onValue={(v) => setKind(v)}
        options={[
          { value: 'add', label: t('fin.add_amount') },
          { value: 'less', label: t('fin.less_amount') },
        ]}
      />
      <Field label={t('common.amount')} needed={!amount && t('common.wrong.missing')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t('common.reason')} needed={!note.trim() && t('common.wrong.missing')}>
        <Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
