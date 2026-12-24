import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Checkbox, Failed, Field, Note, Textarea } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { onSubmit } from './lookup.tsx';

export const PREFERENCE_KEYS = ['communication', 'accessibility', 'quiet', 'products', 'other'] as const;
type Key = (typeof PREFERENCE_KEYS)[number];
type Values = Partial<Record<Key, string>>;

/**
 * What the client asked the salon to keep in mind. The server decides which parts this team member
 * may see: everything for the assigned practitioner, the arrival part for reception.
 */
export function VisitPreferences({ visitId, editable }: { visitId: string; editable?: boolean }) {
  const { t } = useI18n();
  const b = useBranch();
  const path = `/v1/branches/${b.id}/visits/${visitId}/preferences`;
  const q = useQuery({ queryKey: ['visit-preferences', b.id, visitId], queryFn: () => get<{ values: Values; keys: Key[] }>(path), retry: false });
  const [draft, setDraft] = useState<Values | null>(null);
  const save = useAction({ refresh: [['visit-preferences', b.id, visitId]], success: 'desk.preferences_saved', onDone: () => setDraft(null) });
  if (q.error instanceof ApiFailure && q.error.status === 403) return null;
  if (q.error) return <Failed error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  const { values, keys } = q.data;
  const shown = PREFERENCE_KEYS.filter((k) => values[k]);
  if (draft)
    return (
      <form className="grid gap-4 rounded-lg border border-border p-4" onSubmit={onSubmit(() => save.run({ method: 'PUT', path, body: draft }))}>
        {keys
          .filter((k) => k !== 'quiet')
          .map((k) => (
            <Field key={k} label={t(`preference.${k}`)} hint={t(`preference.${k}_hint`)}>
              <Textarea rows={2} maxLength={300} value={draft[k] ?? ''} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
            </Field>
          ))}
        {keys.includes('quiet') && (
          <Checkbox label={t('preference.quiet')} checked={draft.quiet === 'yes'} onCheckedChange={(x) => setDraft({ ...draft, quiet: x === true ? 'yes' : '' })} />
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={save.busy}>
            {t('desk.preferences_save')}
          </Button>
          <Button variant="ghost" onClick={() => setDraft(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    );
  return (
    <div className="grid justify-items-start gap-2">
      {shown.length > 0 && (
        <Note title={t('preference.title')} className="w-full">
          <ul className="grid gap-1">
            {shown.map((k) => (
              <li key={k}>{k === 'quiet' ? t('preference.quiet_yes') : `${t(`preference.${k}`)}: ${values[k]}`}</li>
            ))}
          </ul>
        </Note>
      )}
      {editable && (
        <Button variant="link" onClick={() => setDraft(Object.fromEntries(keys.map((k) => [k, values[k] ?? ''])))}>
          {t(shown.length ? 'desk.preferences_edit' : 'desk.preferences_add')}
        </Button>
      )}
    </div>
  );
}
