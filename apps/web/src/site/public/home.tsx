import { useEffect } from 'react';
import { Link } from 'react-router';
import { Button, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { type Catalog, useCatalog } from './catalog.ts';
import { MenuLine, NotOpen, OutletFacts, OutletSwitch } from './parts.tsx';
import { PublicReviews } from './reviews.tsx';

/** An open book: the photograph on the left page, the contents on the right. */
export default function Home() {
  const { t } = useI18n();
  const q = useCatalog();
  useEffect(() => {
    document.title = q.data?.branch ? `${q.data.salon}, ${q.data.branch.name}` : 'The Beautee Library';
  }, [q.data]);
  return (
    <div className="mx-auto w-full max-w-6xl lg:grid lg:grid-cols-[5fr_7fr] lg:gap-14 lg:px-5 lg:pt-8">
      <div className="lg:sticky lg:top-8 lg:h-[calc(100dvh-4rem)] lg:max-h-[52rem]">
        <picture>
          <source media="(min-width: 1024px)" srcSet="/media/salon-portrait.webp" />
          <img src="/media/salon-640.webp" srcSet="/media/salon-640.webp 640w, /media/salon-1024.webp 1024w" sizes="100vw" alt="" width={1024} height={683} fetchPriority="high" className="aspect-[16/10] w-full object-cover lg:h-full lg:rounded-xl" />
        </picture>
      </div>
      <div className="px-5 pb-16 pt-7 lg:px-0 lg:pt-2">
        <h1 className="max-w-xl text-[2.6rem] sm:text-5xl">{t('site.home_title')}</h1>
        <p className="mt-3 max-w-prose text-lg text-muted-foreground">{t('site.home_text')}</p>
        <div className="mt-8">
          <Loaded query={q} rows={6}>
            {(c) => (c.branch ? <Contents catalog={c} /> : <NotOpen />)}
          </Loaded>
        </div>
      </div>
    </div>
  );
}

function Contents({ catalog: c }: { catalog: Catalog }) {
  const { t, pick } = useI18n();
  const b = c.branch;
  if (!b) return null;
  const at = `?branch=${b.slug}`;
  return (
    <div className="grid gap-12">
      <div className="flex flex-wrap items-center gap-3">
        {b.onlineBooking && (
          <Button asChild size="lg">
            <Link to={`/book${at}`}>{t('site.book')}</Link>
          </Button>
        )}
        <OutletSwitch catalog={c} />
        {b.walkIns && (
          <Button asChild variant="link">
            <Link to={`/queue/${b.slug}`}>{t('site.queue')}</Link>
          </Button>
        )}
      </div>
      {!b.onlineBooking && <p className="max-w-prose">{t('site.booking_by_phone')}</p>}
      {c.categories.length > 1 && (
        <nav aria-label={t('site.chapters')} className="-mb-6">
          <ul className="flex flex-wrap gap-x-6">
            {c.categories.map((k) => (
              <li key={k.id}>
                <a href={`#${k.slug}`} className="inline-flex min-h-11 min-w-11 items-center font-bold underline decoration-accent decoration-2 underline-offset-8 hover:decoration-primary">
                  {pick(k.name)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {c.categories.map((k) => (
        <section key={k.id} id={k.slug} aria-labelledby={`h-${k.slug}`}>
          <h2 id={`h-${k.slug}`} className="border-b-2 border-foreground pb-2">
            {pick(k.name)}
          </h2>
          <ul>
            {c.services
              .filter((s) => s.categoryId === k.id)
              .map((s) => (
                <MenuLine key={s.id} service={s} to={`/services/${s.slug}${at}`} />
              ))}
          </ul>
        </section>
      ))}
      {!c.services.length && <p className="max-w-prose text-muted-foreground">{t('site.menu_empty')}</p>}
      {c.services.length > 0 && b.taxBps > 0 && <p className="-mt-8 text-sm text-muted-foreground">{t(b.taxInclusive ? 'site.tax_in' : 'site.tax_out', { rate: b.taxBps / 100 })}</p>}
      {c.specialists.length > 0 && (
        <section aria-labelledby="people">
          <h2 id="people">{t('site.people')}</h2>
          <ul className="mt-3 divide-y divide-border">
            {c.specialists.map((p) => (
              <li key={p.id}>
                <Link to={`/people/${p.slug}${at}`} className="group flex min-h-14 flex-wrap items-baseline gap-x-3 py-3">
                  <span className="text-lg font-bold group-hover:underline group-hover:underline-offset-4">{p.name}</span>
                  <span className="text-muted-foreground">{pick(p.title)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <PublicReviews branch={b.slug} />
      <OutletFacts outlet={b} />
    </div>
  );
}

