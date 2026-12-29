import { FOUND_BY } from '@tbl/domain';
import { useId } from 'react';
import { Button } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientVisit } from './visit-view.tsx';

/** Asked once, before a first visit. Not answering is fine, and so is saying that one would rather not. */
export function Found({ visit: v, onChanged }: { visit: ClientVisit; onChanged(): void }) {
  const { t } = useI18n();
  const title = useId();
  const say = useAction({ success: 'account.found_thanks', onDone: onChanged });
  return (
    <section aria-labelledby={title} className="grid gap-3">
      <div>
        <h2 id={title}>{t('account.found')}</h2>
        <p className="text-muted-foreground">{t('account.found_hint')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {([...FOUND_BY, 'unsaid'] as const).map((by) => (
          <Button key={by} variant={by === 'unsaid' ? 'ghost' : 'outline'} disabled={say.busy} onClick={() => say.run({ path: `/v1/bookings/${v.id}/found`, body: { by } })}>
            {t(`account.found.${by}`)}
          </Button>
        ))}
      </div>
    </section>
  );
}
