import { addDays } from '@tbl/domain';
import { CalendarHeart } from 'lucide-react';
import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Button, Checkbox } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import type { MyDay } from './my-roster.tsx';

/** How far ahead the server takes wishes. */
const AHEAD_DAYS = 90;

/** Says which days of the shown week someone would rather be off, before the roster is made. */
export function Wishes({ from, days }: { from: string; days: readonly MyDay[] }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [picked, setPicked] = useState<string[] | null>(null);
  const save = useAction({
    refresh: [
      ['my-roster', branch.id],
      ['roster', branch.id],
    ],
    success: 'people.wishes_saved',
    onDone: () => setPicked(null),
  });
  const ahead = days.filter((d) => d.date > today && d.leave !== 'approved');
  if (ahead.length === 0 || from > addDays(today, AHEAD_DAYS)) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setPicked(ahead.filter((d) => d.wish).map((d) => d.date))}>
        <CalendarHeart aria-hidden /> {t('people.wishes')}
      </Button>
      {picked && (
        <FormSheet
          title={t('people.wishes')}
          description={t('people.wishes_hint')}
          action={t('common.save')}
          busy={save.busy}
          onClose={() => setPicked(null)}
          onSave={() => save.run({ path: `/v1/branches/${branch.id}/my-roster/wishes`, body: { from, days: picked } })}
        >
          <fieldset>
            <legend className="mb-2 font-bold">{t('people.wishes_days')}</legend>
            {ahead.map((d) => (
              <Checkbox
                key={d.date}
                label={localDate(d.date, 'full')}
                checked={picked.includes(d.date)}
                onCheckedChange={(on) => setPicked(on === true ? [...picked, d.date] : picked.filter((x) => x !== d.date))}
              />
            ))}
          </fieldset>
        </FormSheet>
      )}
    </>
  );
}
