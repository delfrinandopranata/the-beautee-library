import { addDays, dayBounds } from '@tbl/domain';
import { useState } from 'react';
import { Badge, Button, Choices, Confirm, Empty, Field, Input, MoneyInput, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { NumberInput, Section, useToday } from '../stock/parts.tsx';
import { type Outlet, onSubmit, type Rules, type Terms, useOutletKeys } from './data.ts';

/** The rules as a client would understand them. */
function useRuleText() {
  const { t, money } = useI18n();
  return (r: Rules) => [
    r.freeCancelMinutes === 0 ? t('settings.rule_free_always') : t('settings.rule_free', { n: Math.round(r.freeCancelMinutes / 60) }),
    ...(r.freeCancelMinutes > 0 ? [r.lateCancelFeeBps === 0 ? t('settings.rule_late_none') : t('settings.rule_late', { rate: r.lateCancelFeeBps / 100 })] : []),
    r.noShowFeeBps === 0 ? t('settings.rule_no_show_none') : t('settings.rule_no_show', { rate: r.noShowFeeBps / 100, n: r.graceMinutes }),
    r.depositBps === 0
      ? t('settings.rule_deposit_none')
      : r.depositThreshold === 0
        ? t('settings.rule_deposit_all', { rate: r.depositBps / 100 })
        : t('settings.rule_deposit', { rate: r.depositBps / 100, amount: money(r.depositThreshold) }),
  ];
}

function RuleList({ rules }: { rules: Rules }) {
  const text = useRuleText();
  return (
    <ul className="grid list-disc gap-1 pl-5">
      {text(rules).map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
}

export function TermsPanel({ outlet: o }: { outlet: Outlet }) {
  const { t, date, pick } = useI18n();
  const b = useBranch();
  const [editing, setEditing] = useState(o.policies.length === 0);
  const now = Date.now() / 1000;
  const newest = [...o.policies].sort((x, y) => y.effectiveAt - x.effectiveAt || y.number - x.number);
  const current = newest.find((p) => p.effectiveAt <= now);
  const coming = newest.filter((p) => p.effectiveAt > now);
  const past = newest.filter((p) => p !== current && !coming.includes(p));
  const show = (p: Terms) => (
    <div className="grid gap-3">
      <RuleList rules={p.rules} />
      <p className="whitespace-pre-line rounded-lg bg-secondary px-4 py-3 text-secondary-foreground">{pick({ id: p.termsId, en: p.termsEn })}</p>
    </div>
  );
  return (
    <div className="max-w-2xl">
      <Section
        title={t('settings.terms_now')}
        hint={t('settings.terms_hint')}
        action={
          !editing && (
            <Button variant="outline" onClick={() => setEditing(true)}>
              {t('settings.change_terms')}
            </Button>
          )
        }
      >
        {current ? show(current) : <Empty title={t('settings.no_terms')}>{t('settings.no_terms_hint')}</Empty>}
      </Section>
      {coming.map((p) => (
        <Section key={p.id} title={t('settings.terms_from', { date: date(p.effectiveAt, b.timeZone, 'full') })} action={<Badge tone="attention">{t('settings.not_yet')}</Badge>}>
          {show(p)}
        </Section>
      ))}
      {editing && <TermsForm outlet={o} from={coming[0] ?? current ?? null} onClose={() => setEditing(false)} />}
      {past.length > 0 && (
        <details className="mt-8">
          <summary className="min-h-11 cursor-pointer py-2 font-bold">{t('settings.terms_past', { n: past.length })}</summary>
          {past.map((p) => (
            <Section key={p.id} className="mt-4" title={t('settings.terms_since', { date: date(p.effectiveAt, b.timeZone) })}>
              {show(p)}
            </Section>
          ))}
        </details>
      )}
    </div>
  );
}

function TermsForm({ outlet: o, from, onClose }: { outlet: Outlet; from: Terms | null; onClose(): void }) {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const today = useToday();
  const start = from?.rules ?? o.suggestedPolicy;
  const [n, setN] = useState<Record<'free' | 'late' | 'noShow' | 'grace' | 'deposit' | 'above', number | null>>({
    free: Math.round(start.freeCancelMinutes / 60),
    late: start.lateCancelFeeBps / 100,
    noShow: start.noShowFeeBps / 100,
    grace: start.graceMinutes,
    deposit: start.depositBps / 100,
    above: start.depositThreshold,
  });
  const [termsId, setId] = useState(from?.termsId ?? '');
  const [termsEn, setEn] = useState(from?.termsEn ?? '');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [day, setDay] = useState(addDays(today, 1));
  const [checking, setChecking] = useState(false);
  const save = useAction({
    refresh: useOutletKeys(),
    success: 'settings.terms_published',
    onDone: () => {
      setChecking(false);
      onClose();
    },
  });
  const LIMIT = { free: 720, late: 100, noShow: 100, grace: 240, deposit: 100, above: 1_000_000_000 } as const;
  const field = (k: keyof typeof n) => ({ value: n[k], onValue: (x: number | null) => setN((c) => ({ ...c, [k]: x })) });
  const problem = (k: keyof typeof n) => {
    const x = n[k];
    return x === null || x > LIMIT[k] ? t('settings.between', { min: 0, max: LIMIT[k] }) : undefined;
  };
  const rules: Rules = {
    freeCancelMinutes: (n.free ?? 0) * 60,
    lateCancelFeeBps: Math.round((n.late ?? 0) * 100),
    noShowFeeBps: Math.round((n.noShow ?? 0) * 100),
    graceMinutes: n.grace ?? 0,
    depositBps: Math.round((n.deposit ?? 0) * 100),
    depositThreshold: n.above ?? 0,
  };
  const bad = (Object.keys(n) as (keyof typeof n)[]).some((k) => problem(k));
  return (
    <form className="grid gap-5 border-t border-border pt-8" onSubmit={onSubmit(() => !bad && setChecking(true))}>
      <h2>{t('settings.new_terms')}</h2>
      <Field label={t('settings.free_until')} hint={t('settings.free_until_hint')} error={problem('free')}>
        <NumberInput unit={t('settings.hours_before')} {...field('free')} />
      </Field>
      <Field label={t('settings.late_fee')} error={problem('late')}>
        <NumberInput unit={t('settings.of_price')} {...field('late')} />
      </Field>
      <Field label={t('settings.no_show_fee')} error={problem('noShow')}>
        <NumberInput unit={t('settings.of_price')} {...field('noShow')} />
      </Field>
      <Field label={t('settings.grace')} hint={t('settings.grace_hint')} error={problem('grace')}>
        <NumberInput unit={t('settings.minutes_unit')} {...field('grace')} />
      </Field>
      <Field label={t('settings.deposit')} hint={o.features.deposits ? undefined : t('settings.deposit_off')} error={problem('deposit')}>
        <NumberInput unit={t('settings.of_price')} {...field('deposit')} />
      </Field>
      {(n.deposit ?? 0) > 0 && (
        <Field label={t('settings.deposit_above')} hint={t('settings.deposit_above_hint')}>
          <MoneyInput className="max-w-60" {...field('above')} />
        </Field>
      )}
      <Field label={t('settings.terms_text_id')} hint={t('settings.terms_text_hint')}>
        <Textarea lang="id" required rows={6} maxLength={5000} value={termsId} onChange={(e) => setId(e.target.value)} />
      </Field>
      <Field label={t('settings.terms_text_en')}>
        <Textarea lang="en" required rows={6} maxLength={5000} value={termsEn} onChange={(e) => setEn(e.target.value)} />
      </Field>
      <Choices
        label={t('settings.from_when')}
        value={when}
        onValue={(v) => setWhen(v)}
        options={[
          { value: 'now' as const, label: t('settings.from_now') },
          { value: 'later' as const, label: t('settings.from_date') },
        ]}
      />
      {when === 'later' && (
        <Field label={t('settings.starts_on')} className="max-w-60">
          <Input type="date" required min={addDays(today, 1)} max={addDays(today, 730)} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{t('settings.check_terms')}</Button>
        {o.policies.length > 0 && (
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        )}
      </div>
      {checking && (
        <Confirm
          open
          destructive={false}
          onOpenChange={() => setChecking(false)}
          title={when === 'now' ? t('settings.publish_now_ask') : t('settings.publish_later_ask', { date: localDate(day, 'full') })}
          body={t('settings.publish_body')}
          action={t('settings.publish_terms')}
          busy={save.busy}
          onConfirm={() =>
            save.run({
              path: `/v1/branches/${b.id}/policies`,
              body: { rules, termsId, termsEn, effectiveAt: when === 'now' ? null : dayBounds(day, b.timeZone).start },
            })
          }
        >
          <RuleList rules={rules} />
          <p lang="id" className="mt-3 whitespace-pre-line">
            {termsId}
          </p>
          <p lang="en" className="mt-3 whitespace-pre-line text-muted-foreground">
            {termsEn}
          </p>
        </Confirm>
      )}
    </form>
  );
}
