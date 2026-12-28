import { useQueryClient } from '@tanstack/react-query';
import { Dialog as D } from 'radix-ui';
import { Preferences, Wordmark } from '@/components/chrome';
import { loadSession } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { SignIn } from '../access/sign-in.tsx';

/**
 * Hides the page once the session has ended, and asks for a new sign-in on top of it. The same person goes on where
 * they were. For anyone else the workspace starts afresh, see `app.tsx`.
 */
export function Ended() {
  const { t } = useI18n();
  const queries = useQueryClient();
  const goOn = async () => {
    queries.setQueryData(['session'], await loadSession());
    // What failed since the session ended is asked for again.
    await queries.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
  };
  return (
    <D.Root open>
      <D.Portal>
        <D.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            // The form comes first here, not the button for the language.
            e.preventDefault();
            (e.target as HTMLElement).querySelector('input')?.focus();
          }}
          className="fixed inset-0 z-[60] overflow-y-auto bg-background px-side text-foreground outline-none"
        >
          <div className="mx-auto w-full max-w-lg px-5 pb-16 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="flex items-center justify-between pb-10">
              <Wordmark />
              <Preferences />
            </div>
            <D.Title className="text-4xl">{t('staff.ended')}</D.Title>
            <D.Description className="mb-6 mt-2 text-muted-foreground">{t('staff.ended_hint')}</D.Description>
            <SignIn onDone={goOn} />
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
