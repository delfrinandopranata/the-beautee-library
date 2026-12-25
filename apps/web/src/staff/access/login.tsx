import { Navigate, useSearchParams } from 'react-router';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { AccessFrame } from './frame.tsx';
import { SignIn } from './sign-in.tsx';

export default function Login() {
  const { t } = useI18n();
  const { session, refresh } = useSession();
  const [params] = useSearchParams();
  if (session?.setupNeeded) return <Navigate to="/setup" replace />;
  if (session?.user?.kind === 'staff') {
    // Only paths inside the workspace are followed.
    const next = params.get('next') ?? '';
    return <Navigate to={/^\/team(\/[\w\-/]*)?$/.test(next) ? next : '/team'} replace />;
  }
  return (
    <AccessFrame title={t('staff.sign_in')} description={t('staff.sign_in_hint')}>
      <SignIn onDone={refresh} />
    </AccessFrame>
  );
}
