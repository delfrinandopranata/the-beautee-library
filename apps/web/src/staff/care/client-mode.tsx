import { LockKeyhole } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Preferences, Wordmark } from '@/components/chrome';
import { Button, Empty, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { type ClientCare, useClientCare } from '@/site/care/data';
import { Consents, Forms, Offers } from '@/site/care/sections';
import { lockNow } from '../shell/lock.tsx';

/**
 * The client's own page on the salon's device. It covers the workspace, and every way out of it locks
 * the workspace first, so handing the device back never shows another client.
 */
export default function ClientMode() {
  const { visitId = '' } = useParams();
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const go = useNavigate();
  const base = `/v1/branches/${b.id}/visits/${visitId}/client-care`;
  const q = useClientCare(base);
  const title = t('care.client.title');
  useEffect(() => {
    document.title = `${title} | The Beautee Library`;
  }, [title]);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Not when React only mounts the page a second time while developing.
      queueMicrotask(() => !mounted.current && lockNow());
    };
  }, []);
  return (
    <D.Root open>
      <D.Portal>
        <D.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed inset-0 z-40 overflow-y-auto bg-background px-side text-foreground outline-none"
        >
          <div className="mx-auto grid max-w-2xl gap-8 px-5 pb-28 pt-6 max-[20rem]:pb-8">
            <div className="flex items-center justify-between gap-4">
              <Wordmark />
              <Preferences />
            </div>
            <D.Title asChild>
              <h1>{t('care.client.title')}</h1>
            </D.Title>
            <Loaded query={q}>{(d) => <Parts base={base} care={d} />}</Loaded>
          </div>
          <div className="fixed inset-x-0 bottom-0 border-t border-border bg-card pb-safe pt-3 max-[20rem]:static">
            <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 px-5 sm:flex-nowrap">
              <p className="text-muted-foreground">{t('care.client.return')}</p>
              <Button
                size="lg"
                onClick={() => {
                  go(can('stages.work') || can('stages.supervise') ? `/team/care/${visitId}` : `/team/calendar?visit=${visitId}`, { replace: true });
                  lockNow();
                }}
              >
                <LockKeyhole aria-hidden /> {t('care.client.done')}
              </Button>
            </div>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Parts({ base, care }: { base: string; care: ClientCare }) {
  const { t } = useI18n();
  if (!care.forms.length && !care.consents.length && !care.changes.length) return <Empty title={t('care.client.nothing')}>{t('care.client.nothing_hint')}</Empty>;
  return (
    <div className="grid gap-10">
      <Offers base={base} care={care} />
      <Forms base={base} care={care} />
      <Consents base={base} care={care} />
    </div>
  );
}
