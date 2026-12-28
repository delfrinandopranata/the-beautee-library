import { useState } from 'react';
import { Field, Input } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useKept } from '../memory.ts';

/** From this many names on, looking for one takes longer than typing it. */
const LONG = 9;

/** `list` names the list, so that its search is still there after opening someone and going back. */
export function useFind(list: string) {
  const [q, setQ] = useKept(`${list}.q`, '');
  return found(q, setQ);
}
/** The same for a list that starts afresh each time, because whoever was found has left it. */
export function useFindOnce() {
  const [q, setQ] = useState('');
  return found(q, setQ);
}
const found = (q: string, setQ: (q: string) => void) => ({ q, setQ, fits: (text: string) => text.toLowerCase().includes(q.trim().toLowerCase()) });

/** The search above a long list of people. A short list does without it, unless something was typed already. */
export function FindName({
  find,
  among,
  shown,
  label = 'people.find',
  none = 'people.find_none',
}: {
  find: ReturnType<typeof useFind>;
  among: number;
  shown: number;
  label?: MessageKey;
  none?: MessageKey;
}) {
  const { t } = useI18n();
  if (among < LONG && !find.q) return null;
  return (
    <div className="mb-4 max-w-md">
      <Field label={t(label)}>
        <Input type="search" autoComplete="off" maxLength={80} value={find.q} onChange={(e) => find.setQ(e.target.value)} />
      </Field>
      <p role="status" className="mt-2 text-muted-foreground empty:hidden">
        {shown === 0 ? t(none) : null}
      </p>
    </div>
  );
}
