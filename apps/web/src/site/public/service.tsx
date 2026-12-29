import { Link, useParams, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing, Spread } from '@/components/page';
import { Button, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { readPlan, writePlan } from '../book/plan.ts';
import { type Catalog, duration, type Service, useCatalog, usePrice } from './catalog.ts';
import { MenuLine, ShareButton, Story } from './parts.tsx';

export default function ServicePage() {
  const { t } = useI18n();
  const { slug } = useParams();
  const q = useCatalog();
  return (
    <Spread>
      <LoadedPage query={q} title={t('site.nav.services')}>
        {(c) => {
          const s = c.services.find((x) => x.slug === slug);
          return s ? (
            <Detail catalog={c} service={s} />
          ) : (
            <Missing
              title={t('site.service_gone')}
              action={
                <Button asChild>
                  <Link to="/">{t('site.go_home')}</Link>
                </Button>
              }
            >
              {t('site.service_gone_hint')}
            </Missing>
          );
        }}
      </LoadedPage>
    </Spread>
  );
}

function Detail({ catalog: c, service: s }: { catalog: Catalog; service: Service }) {
  const { t, pick, money } = useI18n();
  const [params] = useSearchParams();
  const price = usePrice();
  const branch = c.branch?.slug ?? '';
  const plan = readPlan(params);
  // Coming from a booking in progress adds to it instead of starting over.
  const add = (staffId: string | null) => `/book?${writePlan({ ...plan, branch, picks: [...plan.picks, { serviceId: s.id, staffId, optionIds: [] }].slice(-5) })}`;
  // The chosen services travel along, so looking at another one never loses a booking in progress.
  const here = plan.picks.length ? writePlan({ ...plan, branch }) : `branch=${branch}`;
  const category = c.categories.find((k) => k.id === s.categoryId);
  const more = c.services.filter((x) => x.categoryId === s.categoryId && x.id !== s.id);
  const people = c.specialists.filter((p) => p.serviceIds.includes(s.id));
  const amount = (n: number) => (n === 0 ? t('site.no_extra') : `${n > 0 ? '+' : '−'}${money(Math.abs(n))}`);
  return (
    <>
      <div data-left className="mb-8">
        <PageHeader
          title={pick(s.name)}
          description={pick(s.summary)}
          back={
            <Link to={`/?branch=${branch}`} className="mb-1 inline-flex min-h-11 items-center underline underline-offset-4">
              {t('site.all_services')}
            </Link>
          }
        />
        <div className="grid justify-items-start gap-5 border-t-2 border-foreground pt-4">
          <p>
            <span className="tabular block text-2xl font-bold">{price(s)}</span>
            <span className="block text-muted-foreground">{t('site.takes', { time: duration(t, s.minutes) })}</span>
          </p>
          {c.branch?.onlineBooking && (
            <Button asChild size="lg" className="max-md:hidden">
              <Link to={add(null)}>{t('site.book_this')}</Link>
            </Button>
          )}
          {branch && <ShareButton path={`${branch}/${s.slug}`} />}
        </div>
      </div>
      <div className="grid gap-10 max-md:pb-6">
        {s.priceType !== 'fixed' && <p className="max-w-prose">{t(s.priceType === 'range' ? 'site.range_hint' : 'site.consult_hint')}</p>}
        {pick(s.includes) && <Story title={t('site.includes')}>{pick(s.includes)}</Story>}
        {pick(s.prep) && <Story title={t('site.prepare')}>{pick(s.prep)}</Story>}
        {s.options.length > 0 && (
          <section>
            <h2>{t('site.options')}</h2>
            <ul className="mt-2 divide-y divide-border">
              {s.options.map((o) => (
                <li key={o.id} className="flex flex-wrap justify-between gap-x-6 py-3">
                  <span className="font-bold">{pick(o.name)}</span>
                  <span className="tabular text-muted-foreground">
                    {amount(o.priceDelta)}
                    {o.minutesDelta > 0 && `, +${duration(t, o.minutesDelta)}`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {people.length > 0 && (
          <section>
            <h2>{t('site.done_by')}</h2>
            <ul className="mt-2 divide-y divide-border">
              {people.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <Link to={`/people/${p.slug}?branch=${branch}`} className="inline-flex min-h-11 min-w-11 items-center gap-2 font-bold underline underline-offset-4">
                    {p.name}
                  </Link>
                  {c.branch?.onlineBooking && (
                    <Button asChild variant="outline">
                      <Link to={add(p.id)}>{t('site.book_with', { name: p.name })}</Link>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {c.policy && <Story title={t('site.terms')}>{pick(c.policy.terms)}</Story>}
        {category && more.length > 0 && (
          <section>
            <h2 className="border-b-2 border-foreground pb-2">{t('site.more_in', { category: pick(category.name) })}</h2>
            <ul>
              {more.map((x) => (
                <MenuLine key={x.id} service={x} to={`/services/${x.slug}?${here}`} />
              ))}
            </ul>
          </section>
        )}
      </div>
      {c.branch?.onlineBooking && (
        <div
          data-dock
          className="@container fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-5 pt-3 pb-safe md:hidden"
        >
          {/* A price never breaks inside its number. When it does not fit beside the button, the button takes its own line. */}
          <p className="min-w-min flex-1 basis-16">
            <span className="tabular block wrap-normal font-bold">{price(s)}</span>
            <span className="block text-sm text-muted-foreground @max-[14rem]:hidden">{duration(t, s.minutes)}</span>
          </p>
          <Button asChild size="lg" className="shrink-0 text-center @max-[20rem]:grow">
            <Link to={add(null)}>{t('site.book_this')}</Link>
          </Button>
        </div>
      )}
    </>
  );
}
