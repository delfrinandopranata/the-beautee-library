import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SessionFailed, Spread } from '@/components/page';
import { Button, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { Center } from './center.tsx';
import { StopMessages, useStopToken } from './stop.tsx';

const SECTIONS = ['contact', 'visits', 'health', 'photos', 'payments', 'messages', 'device', 'who', 'where', 'long'] as const;

/** What the app keeps, in plain words, and for a signed-in client everything they can do about it. */
export default function PrivacyPage() {
  const { t } = useI18n();
  const { session, loading } = useSession();
  const token = useStopToken();
  const client = session?.user?.kind === 'client';
  return (
    <Spread>
      <PageHeader title={t('privacy.title')} description={t('privacy.lead')} />
      {token && <StopMessages key={token} token={token} />}
      {client && <Center />}
      {!session && !loading && <SessionFailed className="mb-10" />}
      <section aria-labelledby="stored">
        <h2 id="stored" className="mb-4">
          {t('privacy.stored')}
        </h2>
        <Note tone="attention" className="mb-6" title={t('privacy.review_needed')}>
          {t('privacy.review_needed_hint')}
        </Note>
        <dl className="border-t border-border">
          {SECTIONS.map((s) => (
            <div key={s} className="grid gap-x-8 gap-y-1 border-b border-border py-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <dt className="font-bold">{t(`privacy.about.${s}`)}</dt>
              <dd className="max-w-prose">{t(`privacy.about_text.${s}`)}</dd>
            </div>
          ))}
        </dl>
      </section>
      {session && !client && (
        <section className="mt-10 grid justify-items-start gap-3">
          <h2>{t('privacy.yours')}</h2>
          <p className="max-w-prose">{t('privacy.yours_signed_out')}</p>
          <Button asChild variant="outline">
            <Link to="/account">{t('privacy.sign_in')}</Link>
          </Button>
        </section>
      )}
    </Spread>
  );
}
