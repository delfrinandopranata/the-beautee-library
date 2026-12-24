import { useState } from 'react';
import { toast } from 'sonner';
import { Confirm } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { type Affected, AffectedVisits } from '../people/parts.tsx';
import { useOutletKeys } from './data.ts';

/** The list appears below a long form, so it is brought into view once. */
const show = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' });

/**
 * Save something that can leave confirmed visits outside, such as shorter hours. The first try only answers how many,
 * nothing is stored yet. After a yes the visits stay as they are and are listed below the form.
 */
export function useOutside(path: string, body: MessageKey) {
  const { t, problem } = useI18n();
  const [ask, setAsk] = useState<{ values: object; count: number } | null>(null);
  const [affected, setAffected] = useState<Affected[]>([]);
  const action = useAction<{ affected: Affected[] }>({
    refresh: [...useOutletKeys(), ['calendar']],
    quiet: true,
    onDone: (r) => {
      setAsk(null);
      setAffected(r.affected);
    },
  });
  const save = (values: object, acceptOutside = 0) => {
    action.runAsync({ method: 'PUT', path, body: { ...values, acceptOutside } }).catch((e: unknown) => {
      const count = e instanceof ApiFailure && e.code === 'visits_outside' ? Number(e.details.count) : 0;
      if (count > 0) setAsk({ values, count });
      else {
        setAsk(null);
        toast.error(problem(e));
      }
    });
  };
  const view = (
    <>
      {affected.length > 0 && (
        <div className="mt-6" ref={show}>
          <AffectedVisits visits={affected} to={null} onClose={() => setAffected([])} />
        </div>
      )}
      {ask && (
        <Confirm
          open
          destructive={false}
          onOpenChange={() => setAsk(null)}
          title={t('settings.outside_ask', { n: ask.count })}
          body={t(body)}
          action={t('settings.outside_save')}
          busy={action.busy}
          onConfirm={() => save(ask.values, ask.count)}
        />
      )}
    </>
  );
  return { save: (values: object) => save(values), busy: action.busy, view };
}
