import { useId, useState } from 'react';
import { SmallForm } from '@/components/form-sheet';
import { Button, Choices, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientVisit } from './visit-view.tsx';

/** One tap instead of a phone call from the traffic. The visit keeps its time, and the page does not promise that the salon can wait. */
export function RunningLate({ visit: v, onChanged }: { visit: ClientVisit; onChanged(): void }) {
  const { t, time } = useI18n();
  const title = useId();
  const [minutes, setMinutes] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const { choices, expectedAt } = v.late;
  const zone = v.branch.timeZone;
  const say = useAction({
    success: 'account.late_told',
    onDone: () => {
      setChanging(false);
      setMinutes(null);
      onChanged();
    },
  });
  const tell = (n: number) => say.run({ path: `/v1/bookings/${v.id}/late`, body: { minutes: n } });
  if (expectedAt && !changing) {
    return (
      <Note
        title={t('account.late_said', { time: time(expectedAt, zone) })}
        live
        action={
          <span className="flex flex-wrap gap-2">
            {choices.length > 0 && (
              <Button variant="outline" onClick={() => setChanging(true)}>
                {t('account.late_change')}
              </Button>
            )}
            <Button variant="outline" busy={say.busy} onClick={() => tell(0)}>
              {t('account.late_not')}
            </Button>
          </span>
        }
      >
        {t('account.late_said_hint')}
      </Note>
    );
  }
  if (!choices.length) return null;
  return (
    <section aria-labelledby={title} className="grid gap-3">
      <div>
        <h2 id={title}>{t('account.late')}</h2>
        <p className="text-muted-foreground">{t('account.late_hint')}</p>
      </div>
      <SmallForm className="grid gap-3" onSave={() => tell(Number(minutes))}>
        <Choices
          layout="chips"
          label={t('account.late_when')}
          needed={minutes === null && t('account.late_need')}
          value={minutes}
          onValue={setMinutes}
          options={choices.map((n) => ({ value: String(n), label: t('account.late_choice', { time: time(v.starts + n * 60, zone), n }) }))}
        />
        <Button type="submit" variant="outline" className="justify-self-start" busy={say.busy}>
          {t('account.late_tell')}
        </Button>
      </SmallForm>
    </section>
  );
}
