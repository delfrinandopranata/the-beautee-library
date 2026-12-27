import { Field, Input } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useKept } from '../memory.ts';

/** From this many names on, looking for one takes longer than typing it. */
const LONG = 9;

/** `list` names the list, so that its search is still there after opening someone and going back. */
export function useFind(list: string) {
  const [q, setQ] = useKept(`${list}.q`, '');
  const words = q.trim().toLowerCase();
  return { q, setQ, fits: (text: string) => text.toLowerCase().includes(words) };
}

/** The search above a long list of people. A short list does without it, unless something was typed already. */
export function FindName({ find, among, shown }: { find: ReturnType<typeof useFind>; among: number; shown: number }) {
  const { t } = useI18n();
  if (among < LONG && !find.q) return null;
  return (
    <div className="mb-4 max-w-md">
      <Field label={t('people.find')}>
        <Input type="search" autoComplete="off" maxLength={80} value={find.q} onChange={(e) => find.setQ(e.target.value)} />
      </Field>
      <p role="status" className="mt-2 text-muted-foreground empty:hidden">
        {shown === 0 ? t('people.find_none') : null}
      </p>
    </div>
  );
}
