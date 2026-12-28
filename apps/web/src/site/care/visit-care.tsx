import { Link } from 'react-router';
import { Button, Failed, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { writePlan } from '../book/plan.ts';
import { type ClientCare, useClientCare } from './data.ts';
import { Consents, Forms, Offers } from './sections.tsx';

/** What the client still has to do for a visit, and how to look after the result. Part of the visit page. */
export function VisitCare({ visitId, consents }: { visitId: string; consents: boolean }) {
  const base = `/v1/visits/${visitId}/care`;
  const q = useClientCare(base);
  // The visit itself is already on the page, so a slow answer needs no second placeholder.
  if (!q.data) return q.error ? <Failed error={q.error} onRetry={() => q.refetch()} /> : null;
  return (
    <div className="grid gap-10">
      <Offers base={base} care={q.data} />
      <Forms base={base} care={q.data} />
      <After care={q.data} />
      {consents && <Consents base={base} care={q.data} />}
    </div>
  );
}

/** The permissions on their own, for a finished visit, where the review comes before them. */
export function VisitConsents({ visitId }: { visitId: string }) {
  const base = `/v1/visits/${visitId}/care`;
  const q = useClientCare(base);
  // VisitCare asks for the same answer and already says when it failed.
  return q.data ? <Consents base={base} care={q.data} /> : null;
}

function After({ care }: { care: ClientCare }) {
  const { t, pick, date } = useI18n();
  const items = care.aftercare.filter((a) => pick(a.text) || a.rebook);
  if (!items.length && !care.homeNote) return null;
  return (
    <section className="grid gap-4" aria-labelledby="care-after">
      <h2 id="care-after">{t('care.after.title')}</h2>
      {care.homeNote && (
        <Note title={t('care.after.from_team')}>
          <span className="whitespace-pre-wrap break-words">{care.homeNote}</span>
        </Note>
      )}
      <ul className="divide-y divide-border border-y border-border empty:hidden">
        {items.map((a) => (
          <li key={a.itemId} className="grid gap-3 py-4">
            <h3>{pick(a.title)}</h3>
            {pick(a.text) && <p className="max-w-prose whitespace-pre-line">{pick(a.text)}</p>}
            {a.rebook && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground">
                  {t('care.after.return', { from: date(a.rebook.from, care.timeZone, 'short'), to: date(a.rebook.to, care.timeZone, 'short') })}
                </p>
                <Button asChild variant="outline">
                  <Link to={`/book?${writePlan({ branch: care.branch, picks: [a], date: a.rebook.date })}`}>{t('care.after.book')}</Link>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
