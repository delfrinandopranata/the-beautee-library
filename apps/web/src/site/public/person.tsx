import { Link, useParams, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing } from '@/components/page';
import { Button, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { readPlan, writePlan } from '../book/plan.ts';
import { type Catalog, type Specialist, useCatalog } from './catalog.ts';
import { MenuLine, Page } from './parts.tsx';

export default function PersonPage() {
  const { t } = useI18n();
  const { slug } = useParams();
  const q = useCatalog();
  return (
    <Page className="max-w-4xl">
      <LoadedPage query={q} title={t('site.people')}>
        {(c) => {
          const p = c.specialists.find((x) => x.slug === slug);
          return p ? <Profile catalog={c} person={p} /> : <Missing title={t('site.person_gone')}>{t('site.person_gone_hint')}</Missing>;
        }}
      </LoadedPage>
    </Page>
  );
}

function Profile({ catalog: c, person: p }: { catalog: Catalog; person: Specialist }) {
  const { t, pick, locale, localDate } = useI18n();
  const [params] = useSearchParams();
  const plan = readPlan(params);
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => p.weekdays.includes(d)).map((d) => localDate(`2024-01-0${d === 0 ? 7 : d}`, 'weekday'));
  const names = new Intl.DisplayNames([locale], { type: 'language', fallback: 'code' });
  const language = (code: string) => {
    try {
      return names.of(code) ?? code;
    } catch {
      return code;
    }
  };
  return (
    <>
      <PageHeader
        title={p.name}
        description={pick(p.title)}
        actions={
          plan.picks.length > 0 && (
            <Button asChild>
              <Link to={`/book?${writePlan(plan)}`}>{t('site.back_to_booking')}</Link>
            </Button>
          )
        }
      />
      <div className="grid gap-10">
        {pick(p.bio) && <p className="max-w-prose whitespace-pre-line text-lg">{pick(p.bio)}</p>}
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
          {p.specialties.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t('site.specialties')}</dt>
              <dd className="font-bold">{p.specialties.join(', ')}</dd>
            </>
          )}
          {p.languages.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t('site.speaks')}</dt>
              <dd className="font-bold">{p.languages.map(language).join(', ')}</dd>
            </>
          )}
          {days.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t('site.usually_in')}</dt>
              <dd className="font-bold">{days.length === 7 ? t('site.every_day') : days.join(', ')}</dd>
            </>
          )}
        </dl>
        {p.photos.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {p.photos.map((x) => (
              <li key={x.id}>
                <img src={`/v1/portfolio/${x.id}`} alt={pick({ id: x.altId, en: x.altEn })} loading="lazy" className="aspect-[4/5] w-full rounded-lg object-cover" />
              </li>
            ))}
          </ul>
        )}
        <section>
          <h2>{t('site.services_by', { name: p.name })}</h2>
          <ul>
            {c.services
              .filter((s) => p.serviceIds.includes(s.id))
              .map((s) => (
                <MenuLine key={s.id} service={s} to={`/services/${s.slug}?branch=${c.branch?.slug ?? ''}`} />
              ))}
          </ul>
        </section>
      </div>
    </>
  );
}
