import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { Stars } from '../clients/stars.tsx';
import { Section } from '../stock/parts.tsx';
import { workKey } from './data.ts';

interface Counts {
  visits: number;
  clients: number;
  chosen: number;
  again: number;
}
interface MyMonth {
  linked: boolean;
  month: string;
  timeZone: string;
  now: Counts;
  before: Counts;
  reviews: { id: string; rating: number; body: string; name: string; at: number; reply: string; services: Bilingual[] }[];
}
const FIGURES = ['visits', 'clients', 'again', 'chosen'] as const;

/** Only ever the signed-in person's own work, without a ranking against colleagues. */
export default function MyMonthPage() {
  const { t } = useI18n();
  const b = useBranch();
  const q = useQuery({ queryKey: [...workKey(b.id), 'my-month'], queryFn: () => get<MyMonth>(`/v1/branches/${b.id}/my-month`) });
  return (
    <>
      <PageHeader title={t('care.month.title')} description={t('care.month.lead')} />
      <Loaded query={q}>{(d) => (d.linked ? <Month d={d} /> : <Note tone="attention">{t('care.day.not_linked')}</Note>)}</Loaded>
    </>
  );
}

function Month({ d }: { d: MyMonth }) {
  const { t, pick, date, number, locale } = useI18n();
  const month = new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d.month}-01T00:00:00Z`));
  return (
    <>
      <Section title={month} hint={t('care.month.compare')}>
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border min-[20rem]:grid-cols-2 lg:grid-cols-4">
          {FIGURES.map((key) => (
            <div key={key} className="flex min-w-0 flex-col justify-between gap-1 bg-card px-4 py-3">
              <dt className="break-words text-sm text-muted-foreground">{t(`care.month.${key}`)}</dt>
              <dd>
                <span className="tabular block font-serif text-2xl font-bold">{number(d.now[key])}</span>
                <span className="block text-sm text-muted-foreground">{t('care.month.before', { n: number(d.before[key]) })}</span>
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title={t('care.month.words')} hint={t('care.month.words_hint')}>
        {d.reviews.length ? (
          <ul className="grid max-w-3xl gap-6">
            {d.reviews.map((r) => (
              <li key={r.id} className="border-l-2 border-accent pl-4">
                <Stars rating={r.rating} />
                <blockquote className="mt-1 whitespace-pre-line break-words">{r.body}</blockquote>
                <p className="mt-1 text-sm text-muted-foreground">
                  {[r.name || t('site.a_client'), r.services.map(pick).join(', '), date(r.at, d.timeZone)].filter(Boolean).join(', ')}
                </p>
                {r.reply && (
                  <p className="mt-2 whitespace-pre-line break-words">
                    <span className="font-bold">{t('site.review_reply')}:</span> {r.reply}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={t('care.month.no_words')}>{t('care.month.no_words_hint')}</Empty>
        )}
      </Section>
    </>
  );
}
