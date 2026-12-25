import { useState } from 'react';
import { Field, Input } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { useMoneyKeys } from './data.ts';
import { FormSheet } from './draft-sheets.tsx';

/** One action that must be explained. */
export function ReasonSheet({
  title,
  description,
  action,
  path,
  body,
  onClose,
}: {
  title: string;
  description?: string;
  action: string;
  path: string;
  body(reason: string): unknown;
  onClose(): void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const run = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={title}
      description={description}
      action={action}
      busy={run.busy}
      disabled={!reason.trim()}
      onClose={onClose}
      onSave={() => run.run({ path, body: body(reason.trim()) })}
    >
      <Field label={t('common.reason')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
