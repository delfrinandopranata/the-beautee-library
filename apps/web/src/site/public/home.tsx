import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { type Catalog, type Outlet, priceNotes, useCatalog } from './catalog.ts';
import { useFinder } from './find.tsx';
import { Leader, MenuLine, NotOpen, OpenNow, OutletFacts, OutletSwitch, SiteNotice } from './parts.tsx';
import { PublicReviews } from './reviews.tsx';

/** What the bill adds to the prices above, in the words that the price list on paper uses too. */
function PriceNotes({ outlet: b, className }: { outlet: Outlet; className: string }) {
  const { t } = useI18n();
  const lines = priceNotes(b).map((n) => t(n.key, { rate: n.rate }));
  return lines.length > 0 && <p className={className}>{lines.join(' ')}</p>;
}

/** An open book: the photograph on the left page, the contents on the right. */
export default function Home() {
  const { t } = useI18n();
  const q = useCatalog();
  useEffect(() => {
    document.title = q.data?.branch ? `${q.data.salon}, ${q.data.branch.name}` : 'The Beautee Library';
  }, [q.data]);
  return (
    <div className="mx-auto w-full max-w-6xl lg:grid lg:grid-cols-[5fr_7fr] lg:gap-14 lg:px-5 lg:pt-8">
      <div className="lg:sticky lg:top-8 lg:h-[calc(100dvh-4rem)] lg:max-h-[52rem] lg:overflow-hidden lg:rounded-xl">
        <picture>
          <source media="(min-width: 1024px)" srcSet="/media/salon-portrait.webp" />
          <source srcSet="/media/salon-640.webp 640w, /media/salon-1024.webp 1024w" sizes="100vw" />
          {/* No address of its own: it would be fetched before this stands in the picture, so a laptop would download the phone's photograph too. */}
          <img
            alt=""
            width={1024}
            height={683}
            fetchPriority="high"
            className="aspect-[16/10] w-full object-cover lg:h-full lg:animate-[settle_1.4s_cubic-bezier(0.22,1,0.36,1)]"
          />
        </picture>
      </div>
      <div className="px-5 pb-16 pt-7 lg:px-0 lg:pt-2">
        <h1 className="max-w-xl text-[min(2.6rem,17vw)] sm:text-5xl lg:text-6xl">{t('site.home_title')}</h1>
        <p className="mt-4 max-w-prose text-lg text-muted-foreground">{t('site.home_text')}</p>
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
  const { t, pick, money, number } = useI18n();
  const menu = useFinder(c);
  const b = c.branch;
  if (!b) return null;
  const at = `?branch=${b.slug}`;
  return (
    <div className="grid gap-12">
      <SiteNotice catalog={c} />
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
        <div className="w-full">
          <OpenNow outlet={b} />
        </div>
      </div>
      {!b.onlineBooking && <p className="max-w-prose">{t('site.booking_by_phone')}</p>}
      <div className="grid gap-12">
        {menu.box}
        {menu.categories.length > 1 && <Chapters categories={menu.categories} />}
        {menu.categories.map((k) => (
          <section key={k.id} id={k.slug} aria-labelledby={`h-${k.slug}`}>
            <h2 id={`h-${k.slug}`} className="border-b-2 border-foreground pb-2">
              {pick(k.name)}
            </h2>
            <ul>
              {menu.services
                .filter((s) => s.categoryId === k.id)
                .map((s) => (
                  <MenuLine key={s.id} service={s} to={`/services/${s.slug}${at}`} />
                ))}
            </ul>
          </section>
        ))}
      </div>
      {!c.services.length && <p className="max-w-prose text-muted-foreground">{t('site.menu_empty')}</p>}
      {c.services.length > 0 && <PriceNotes outlet={b} className="-mt-8 text-sm text-muted-foreground" />}
      {c.specialists.length > 0 && (
        <section aria-labelledby="people">
          <h2 id="people">{t('site.people')}</h2>
          <ul className="mt-3 grid gap-x-10 sm:grid-cols-2">
            {c.specialists.map((p) => (
              <li key={p.id} className="border-t border-border">
                <Link to={`/people/${p.slug}${at}`} className="group block h-full py-4">
                  <span className="block font-serif text-2xl font-bold leading-tight group-hover:underline group-hover:decoration-2 group-hover:underline-offset-4">{p.name}</span>
                  <span className="mt-1 block text-muted-foreground">{pick(p.title)}</span>
                  {p.specialties.length > 0 && <span className="block text-muted-foreground">{p.specialties.join(', ')}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {c.products.length > 0 && (
        <section aria-labelledby="products">
          <h2 id="products">{t('site.products')}</h2>
          <p className="mt-1 max-w-prose text-muted-foreground">{t('site.products_hint')}</p>
          <ul className="mt-3">
            {c.products.map((p) => (
              <li key={p.id} className="border-t border-border py-3">
                <Leader name={p.name} price={money(p.price)} />
                {(p.unit !== 'pc' || !p.available) && (
                  <span className="text-muted-foreground">
                    {[p.unit !== 'pc' && `${number(p.size)} ${p.unit}`, !p.available && t('site.product_out')].filter(Boolean).join(', ')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <PublicReviews key={b.slug} branch={b.slug} />
      {c.questions.length > 0 && (
        <section aria-labelledby="questions">
          <h2 id="questions">{t('site.questions')}</h2>
          <div className="mt-3 max-w-prose border-t border-border">
            {c.questions.map((q, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same question can be written twice, so its place is part of its identity
              <details key={`${q.question.id}${i}`} className="border-b border-border">
                <summary className="min-h-11 cursor-pointer py-3 font-bold">{pick(q.question)}</summary>
                <p className="whitespace-pre-line pb-4">{pick(q.answer)}</p>
              </details>
            ))}
          </div>
        </section>
      )}
      <OutletFacts outlet={b} />
    </div>
  );
}

/** The contents of the menu. They stay in reach while a long menu scrolls past, and mark the chapter being read. */
function Chapters({ categories }: { categories: Catalog['categories'] }) {
  const { t, pick } = useI18n();
  const [reading, setReading] = useState('');
  useEffect(() => {
    // A chapter counts from the moment its heading passes just under these links until the next one does.
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setReading((was) => (e.isIntersecting ? e.target.id : was === e.target.id ? '' : was));
      },
      { rootMargin: '-90px 0px -100% 0px' },
    );
    for (const k of categories) {
      const chapter = document.getElementById(k.slug);
      if (chapter) seen.observe(chapter);
    }
    return () => seen.disconnect();
  }, [categories]);
  return (
    <nav aria-label={t('site.chapters')} className="sticky top-0 z-10 -mx-5 -mb-6 overflow-x-auto bg-background px-5 lg:mx-0 lg:px-0">
      <ul className="flex w-max gap-x-6 py-1">
        {categories.map((k) => (
          <li key={k.id}>
            <a
              href={`#${k.slug}`}
              aria-current={reading === k.slug ? 'location' : undefined}
              className="inline-flex min-h-11 min-w-11 items-center whitespace-nowrap font-bold underline decoration-accent decoration-2 underline-offset-8 hover:decoration-primary aria-[current]:decoration-primary"
            >
              {pick(k.name)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
