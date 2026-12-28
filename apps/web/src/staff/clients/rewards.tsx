import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Empty, Facts, Field, Loaded, MoneyInput, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List, NumberInput, Row, Section } from '../stock/parts.tsx';
import { type PointsPolicy, useDay, useOutlet } from './data.ts';
import { settingsBody } from './follow-ups.tsx';
import { type OutreachSettings, useOutreachSettings } from './marketing.tsx';

export function Rewards() {
  const { t } = useI18n();
  const settings = useOutreachSettings();
  return (
    <Loaded query={settings}>
      {(s) => (
        <div className="max-w-3xl">
          {!s.storedValueOn && (
            <Note tone="attention" className="mb-6" title={t('crm.rewards_off')}>
              {t('crm.rewards_off_hint')}
            </Note>
          )}
          <PointsRules />
          <Referral key={s.version} s={s} />
          <Referrals />
        </div>
      )}
    </Loaded>
  );
}

function PointsRules() {
  const { t, money, number } = useI18n();
  const { session } = useSession();
  const day = useDay();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['loyalty'], queryFn: () => get<{ items: (PointsPolicy & { current: boolean })[] }>('/v1/loyalty') });
  const owner = session?.user?.kind === 'staff' && session.user.owner;
  return (
    <Section
      title={t('crm.points_rules')}
      hint={t('crm.points_rules_hint')}
      action={
        owner && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t(q.data?.items.length ? 'crm.points_change' : 'crm.points_start')}
          </Button>
        )
      }
    >
      <Loaded query={q} rows={1}>
        {({ items }) => {
          const now = items[0];
          return now ? (
            <>
              <Facts
                className="grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[auto_1fr]"
                items={[
                  { key: 'e', label: t('crm.points_earn'), value: t('crm.points_earn_value', { amount: money(now.earnPer) }) },
                  { key: 'v', label: t('crm.points_value'), value: money(now.pointValue) },
                  { key: 'd', label: t('crm.points_valid'), value: t('crm.n_days', { n: number(now.validDays) }) },
                  { key: 's', label: t('crm.points_share'), value: `${number(now.maxShareBps / 100)}%` },
                  { key: 'f', label: t('crm.points_since'), value: day(now.effectiveAt) },
                ]}
              />
              {items.length > 1 && <p className="mt-2 text-muted-foreground">{t('crm.points_old_rules', { n: items.length - 1 })}</p>}
            </>
          ) : (
            <Empty title={t('crm.points_none')}>{t(owner ? 'crm.points_none_owner' : 'crm.points_none_hint')}</Empty>
          );
        }}
      </Loaded>
      {open && <PointsForm now={q.data?.items[0]} onClose={() => setOpen(false)} />}
    </Section>
  );
}

function PointsForm({ now, onClose }: { now: PointsPolicy | undefined; onClose(): void }) {
  const { t, money } = useI18n();
  const [earn, setEarn] = useState<number | null>(now?.earnPer ?? null);
  const [value, setValue] = useState<number | null>(now?.pointValue ?? null);
  const [days, setDays] = useState<number | null>(now?.validDays ?? 365);
  const [share, setShare] = useState<number | null>(now ? now.maxShareBps / 100 : 50);
  const save = useAction({ refresh: [['loyalty']], success: 'crm.points_published', onDone: onClose });
  const generous = Boolean(earn && value && value * 2 > earn);
  const submit = () => save.run({ path: '/v1/loyalty', body: { earnPer: earn, pointValue: value, validDays: days, maxShareBps: Math.min(100, share ?? 0) * 100 } });
  return (
    <FormSheet
      title={t(now ? 'crm.points_change' : 'crm.points_start')}
      description={t('crm.points_form_hint')}
      action={t('crm.points_publish')}
      busy={save.busy}
      disabled={generous}
      onClose={onClose}
      onSave={submit}
    >
      <Field label={t('crm.points_earn_per')} needed={!earn && t('common.wrong.missing')} hint={t('crm.points_earn_hint')}>
        <MoneyInput value={earn} onValue={setEarn} />
      </Field>
      <Field label={t('crm.points_value')} error={generous ? t('error.points_too_generous') : undefined} needed={!value && t('common.wrong.missing')}>
        <MoneyInput value={value} onValue={setValue} />
      </Field>
      {earn && value && !generous ? <p className="text-muted-foreground">{t('crm.points_example', { spend: money(earn * 10), back: money(value * 10) })}</p> : null}
      <Field label={t('crm.points_valid')} needed={!days && t('common.wrong.missing')}>
        <NumberInput value={days} onValue={setDays} unit={t('crm.days')} />
      </Field>
      <Field label={t('crm.points_share')} needed={!share && t('common.wrong.missing')} hint={t('crm.points_share_hint')}>
        <NumberInput value={share} onValue={setShare} unit="%" />
      </Field>
    </FormSheet>
  );
}

function Referral({ s }: { s: OutreachSettings }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [reward, setReward] = useState<number | null>(s.referral.reward || null);
  const [minSale, setMinSale] = useState<number | null>(s.referral.minSale || null);
  const [perYear, setPerYear] = useState<number | null>(s.referral.perYear);
  const save = useAction({ refresh: [['outreach-settings', branch.id]] });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ method: 'PUT', path: at('outreach/settings'), body: settingsBody(s, { referral: { reward: reward ?? 0, minSale: minSale ?? 0, perYear: perYear || 1 } }) });
  };
  return (
    <Section title={t('crm.referral')} hint={t('crm.referral_hint')}>
      <form onSubmit={submit} className="grid items-end gap-4 sm:grid-cols-3">
        <Field label={t('crm.referral_reward')} hint={t('crm.referral_reward_hint')}>
          <MoneyInput value={reward} onValue={setReward} />
        </Field>
        <Field label={t('crm.referral_min')} hint={t('crm.referral_min_hint')}>
          <MoneyInput value={minSale} onValue={setMinSale} />
        </Field>
        <Field label={t('crm.referral_year')} hint={t('crm.referral_year_hint')}>
          <NumberInput value={perYear} onValue={setPerYear} />
        </Field>
        <Button type="submit" variant="outline" className="justify-self-start" busy={save.busy}>
          {t('crm.referral_save')}
        </Button>
      </form>
    </Section>
  );
}

interface ReferralRow {
  id: string;
  state: 'pending' | 'rewarded' | 'rejected';
  reason: '' | 'same_person' | 'referrer_gone' | 'yearly_limit' | 'refunded' | 'erased';
  at: number;
  decidedAt: number | null;
  referrerId: string;
  referrer: string;
  referredId: string;
  referred: string;
  reward: number | null;
}

function Referrals() {
  const { t, money } = useI18n();
  const { branch, at } = useOutlet();
  const day = useDay();
  const shown = useShown(50, branch.id);
  const q = useQuery({ ...longer(['referrals', branch.id], shown.n), queryFn: () => get<{ items: ReferralRow[]; more: boolean }>(at(`referrals?shown=${shown.n}`)) });
  const name = (id: string, label: string) => (
    <Link className="font-bold underline underline-offset-4" to={`/team/clients/${id}`}>
      {label}
    </Link>
  );
  return (
    <Section title={t('crm.referrals')}>
      <Loaded query={q} rows={2}>
        {({ items }) =>
          items.length ? (
            <List label={t('crm.referrals')}>
              {items.map((r) => (
                <Row
                  key={r.id}
                  title={
                    <span className="font-normal">
                      {name(r.referrerId, r.referrer)} {t('crm.referred')} {name(r.referredId, r.referred)}
                    </span>
                  }
                  detail={`${day(r.at)}${r.state === 'rejected' && r.reason ? `. ${t(`crm.referral_reason.${r.reason}`)}` : ''}`}
                  end={
                    <Badge tone={r.state === 'rewarded' ? 'success' : 'neutral'}>
                      {r.state === 'rewarded' ? t('crm.referral_rewarded', { amount: money(r.reward ?? 0) }) : t(`crm.referral_state.${r.state}`)}
                    </Badge>
                  }
                />
              ))}
            </List>
          ) : (
            <Empty title={t('crm.referrals_none')}>{t('crm.referrals_none_hint')}</Empty>
          )
        }
      </Loaded>
      {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
    </Section>
  );
}
