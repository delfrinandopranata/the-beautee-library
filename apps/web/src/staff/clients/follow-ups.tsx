import { type FormEvent, useState } from 'react';
import { Button, Field, Input, Loaded, Note, Switch, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { NumberInput, Section } from '../stock/parts.tsx';
import { clock, toMinute } from './campaign-form.tsx';
import { useOutlet } from './data.ts';
import { type OutreachRule, type OutreachSettings, useOutreachSettings } from './marketing.tsx';

export function FollowUps() {
  const q = useOutreachSettings();
  return <Loaded query={q}>{(s) => <Form key={s.version} s={s} />}</Loaded>;
}

export const settingsBody = (s: OutreachSettings, change: Partial<Pick<OutreachSettings, 'quietFrom' | 'quietTo' | 'gapDays' | 'referral' | 'rules'>>) => ({
  version: s.version,
  quietFrom: s.quietFrom,
  quietTo: s.quietTo,
  gapDays: s.gapDays,
  referral: s.referral,
  rules: s.rules,
  ...change,
});

function Form({ s }: { s: OutreachSettings }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [from, setFrom] = useState(clock(s.quietFrom));
  const [to, setTo] = useState(clock(s.quietTo));
  const [gap, setGap] = useState<number | null>(s.gapDays);
  const [rules, setRules] = useState(s.rules);
  const save = useAction({ refresh: [['outreach-settings', branch.id]] });
  const change = (kind: OutreachRule['kind'], part: Partial<OutreachRule>) => setRules((list) => list.map((r) => (r.kind === kind ? { ...r, ...part } : r)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ method: 'PUT', path: at('outreach/settings'), body: settingsBody(s, { quietFrom: toMinute(from), quietTo: toMinute(to), gapDays: gap || 1, rules }) });
  };
  return (
    <form onSubmit={submit} className="max-w-3xl">
      <Note className="mb-6" title={t('crm.follow_who')}>
        {t('crm.follow_stops')}
      </Note>
      <Section title={t('crm.follow_ups')}>
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {rules.map((r) => (
            <div key={r.kind} className="px-4 py-3">
              <Switch label={t(`crm.outreach_kind.${r.kind}`)} hint={t(`crm.rule_hint.${r.kind}`)} checked={r.enabled} onCheckedChange={(on) => change(r.kind, { enabled: on })} />
              {r.enabled && (
                <div className="grid gap-4 pb-2 pt-3">
                  <Result s={s} kind={r.kind} />
                  {r.kind !== 'birthday' && (
                    <Field label={t(`crm.rule_days.${r.kind}`)}>
                      <NumberInput value={r.days} onValue={(v) => change(r.kind, { days: Math.min(60, v ?? 0) })} unit={t('crm.days')} />
                    </Field>
                  )}
                  <Field label={t('crm.message_id')}>
                    <Textarea required lang="id" maxLength={400} value={r.messageId} onChange={(e) => change(r.kind, { messageId: e.target.value })} />
                  </Field>
                  <Field label={t('crm.message_en')}>
                    <Textarea required lang="en" maxLength={400} value={r.messageEn} onChange={(e) => change(r.kind, { messageEn: e.target.value })} />
                  </Field>
                </div>
              )}
            </div>
          ))}
        </div>
      </Section>
      <Section title={t('crm.limits')} hint={t('crm.limits_hint')}>
        <div className="flex flex-wrap gap-x-6 gap-y-4">
          <Field label={t('crm.quiet_from')}>
            <Input type="time" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t('crm.quiet_to')}>
            <Input type="time" required value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label={t('crm.gap')}>
            <NumberInput required value={gap} onValue={setGap} unit={t('crm.days')} />
          </Field>
        </div>
      </Section>
      <Button type="submit" busy={save.busy}>
        {t('crm.follow_save')}
      </Button>
    </form>
  );
}

/** What the rule has done lately. A check-in asks for an answer, so bookings are not counted for it. */
function Result({ s, kind }: { s: OutreachSettings; kind: OutreachRule['kind'] }) {
  const { t } = useI18n();
  const r = s.results.find((x) => x.kind === kind);
  return (
    <p className="text-muted-foreground">
      {r
        ? t(kind === 'checkin' ? 'crm.rule_sent' : 'crm.rule_result', { days: s.resultDays, sent: r.sent, booked: r.booked, within: s.attributionDays })
        : t('crm.rule_none', { days: s.resultDays })}
    </p>
  );
}
