import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Field, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { useSettled } from '../clients/campaign-form.tsx';
import { List, NumberInput, Row } from '../stock/parts.tsx';

type Subject = 'sessions' | 'idempotency' | 'notifications' | 'guest_links' | 'invites' | 'queue_tickets' | 'expired_holds' | 'intakes' | 'care_notes' | 'photos';
interface Rule {
  subject: Subject;
  days: number | null;
  due: number | null;
}

/** How long each kind of record is kept. The nightly run follows these periods. */
export function Retention() {
  const { t, number } = useI18n();
  const [edit, setEdit] = useState<Rule | null>(null);
  const q = useQuery({ queryKey: ['retention-rules'], queryFn: () => get<{ batch: number; items: Rule[] }>('/v1/privacy/retention') });
  return (
    <>
      <p className="mb-4 max-w-prose text-muted-foreground">{t('privacy.keeping_hint')}</p>
      <Loaded query={q}>
        {(d) => (
          <List label={t('privacy.tab.keeping')}>
            {d.items.map((r) => (
              <Row
                key={r.subject}
                title={t(`privacy.subject.${r.subject}`)}
                detail={
                  <>
                    <p>{t(`privacy.subject_hint.${r.subject}`)}</p>
                    {r.due !== null && r.due > 0 && <p>{t('privacy.due_now', { n: number(r.due), batch: d.batch })}</p>}
                  </>
                }
                end={
                  <>
                    <span className="font-bold">{r.days === null ? t('privacy.no_period') : t('crm.n_days', { n: number(r.days) })}</span>
                    <Button variant="outline" onClick={() => setEdit(r)} aria-label={t('privacy.period_change_named', { name: t(`privacy.subject.${r.subject}`) })}>
                      {t('privacy.period_change')}
                    </Button>
                  </>
                }
              />
            ))}
          </List>
        )}
      </Loaded>
      {edit && <PeriodSheet key={edit.subject} rule={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function PeriodSheet({ rule, onClose }: { rule: Rule; onClose(): void }) {
  const { t, number } = useI18n();
  const [days, setDays] = useState<number | null>(rule.days);
  const settled = useSettled(days);
  const valid = days !== null && days >= 1 && days <= 3650;
  const preview = useQuery({
    queryKey: ['retention-preview', rule.subject, settled],
    queryFn: () => get<{ due: number }>(`/v1/privacy/retention/preview?subject=${rule.subject}&days=${settled}`),
    enabled: settled !== null && settled >= 1 && settled <= 3650,
    staleTime: 0,
  });
  const save = useAction({ refresh: [['retention-rules']], onDone: onClose });
  const put = (value: number | null) => save.run({ method: 'PUT', path: '/v1/privacy/retention', body: { subject: rule.subject, days: value } });
  const seen = valid && settled === days && preview.data !== undefined;
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t(`privacy.subject.${rule.subject}`)}
      description={t(`privacy.subject_hint.${rule.subject}`)}
      footer={
        <>
          {rule.days !== null && (
            <Button variant="outline" busy={save.busy} onClick={() => put(null)}>
              {t('privacy.period_none')}
            </Button>
          )}
          <Button disabled={!seen} busy={save.busy} onClick={() => put(days)}>
            {t('privacy.period_save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <Field label={t('privacy.keep_for')} error={days !== null && !valid ? t('privacy.keep_range') : undefined}>
          <NumberInput value={days} onValue={setDays} unit={t('crm.days')} />
        </Field>
        <div aria-live="polite">
          {seen && (
            <Note tone={preview.data.due ? 'attention' : 'info'}>{preview.data.due ? t('privacy.preview', { n: number(preview.data.due) }) : t('privacy.preview_none')}</Note>
          )}
        </div>
      </div>
    </Sheet>
  );
}
