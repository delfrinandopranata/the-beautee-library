import { Link } from 'react-router';
import { Button, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { STEPS, useLaunch } from './data.ts';

/** Until a new outlet opens, the pages the owner starts on say what is left and lead there. */
export function StepsLeft() {
  const { can } = useSession();
  return useBranch().status === 'draft' && can('branch.manage') ? <Left /> : null;
}

function Left() {
  const { t } = useI18n();
  const { data } = useLaunch();
  if (data?.status !== 'draft') return null;
  const left = STEPS.filter((s) => !data.steps[s]).length;
  return (
    <Note
      tone="attention"
      className="mb-6"
      title={t('settings.is_draft')}
      action={
        <Button asChild variant="outline">
          <Link to="/team/outlet">{t('settings.go_on')}</Link>
        </Button>
      }
    >
      {t(left ? 'settings.still_to_do' : 'settings.all_ready', { n: left })}
    </Note>
  );
}
