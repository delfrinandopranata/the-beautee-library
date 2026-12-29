import { useId } from 'react';
import { Button, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientVisit } from './visit-view.tsx';

/** One tap that saves reception a call the day before. Whoever cannot come moves or cancels the visit further down. */
export function Coming({ visit: v, onChanged }: { visit: ClientVisit; onChanged(): void }) {
  const { t } = useI18n();
  const title = useId();
  const say = useAction({ success: null, onDone: onChanged });
  if (v.coming.saidAt)
    return (
      <Note tone="success" title={t('account.coming_said')} live>
        {t(v.canChange ? 'account.coming_changed' : 'account.coming_changed_late')}
      </Note>
    );
  return (
    <section aria-labelledby={title} className="grid gap-3">
      <div>
        <h2 id={title}>{t('account.coming')}</h2>
        <p className="text-muted-foreground">
          {t('account.coming_hint')} {t(v.canChange ? 'account.coming_changed' : 'account.coming_changed_late')}
        </p>
      </div>
      <Button className="justify-self-start" busy={say.busy} onClick={() => say.run({ path: `/v1/bookings/${v.id}/coming` })}>
        {t('account.coming_yes')}
      </Button>
    </section>
  );
}
