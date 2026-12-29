import { CURRENCIES, type Currency, formatMoney, toDecimal } from '@tbl/domain';
import type { Context } from 'hono';
import type { Ctx, Locale } from '../core/context.ts';
import { newId } from '../core/crypto.ts';
import { type App, failure, makeContext, SAFE_HEADERS } from '../core/router.ts';
import { recordUsage } from '../core/usage.ts';
import { publicCatalog } from './catalog.ts';

/**
 * Plain, fast pages for search engines and shared links. They only ever read the public catalog, so a
 * draft service, a hidden profile or the calendar cannot appear here.
 */
type Catalog = Awaited<ReturnType<typeof publicCatalog>>;
type Branch = NonNullable<Catalog['branch']>;
interface Html {
  html: string;
}
type Part = string | number | null | undefined | false | Html | readonly Part[];

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
const flat = (p: Part): string => (p === null || p === undefined || p === false ? '' : typeof p === 'object' ? ('html' in p ? p.html : p.map(flat).join('')) : esc(String(p)));
/** Every inserted value is escaped unless it is itself built with this function. */
const h = (parts: TemplateStringsArray, ...values: Part[]): Html => ({ html: parts.reduce((out, s, i) => out + s + (i < values.length ? flat(values[i]) : ''), '') });

const COPY = {
  id: {
    services: 'Layanan',
    people: 'Tim',
    hours: 'Jam buka',
    book: 'Pesan kunjungan',
    includes: 'Termasuk',
    prepare: 'Sebelum datang',
    options: 'Variasi dan tambahan',
    terms: 'Ketentuan kunjungan',
    directions: 'Petunjuk arah',
    access: 'Kemudahan akses',
    closed: 'Tutup',
    minutes: 'menit',
    consult: 'Harga setelah konsultasi',
    other: 'English',
    about: (b: string) => `Layanan, harga, dan jam buka ${b}.`,
    service: (s: string, b: string) => `${s} di ${b}: harga, durasi, dan pemesanan.`,
    specialties: 'Keahlian',
    contact: 'Kontak',
    all: 'Semua layanan',
    done: 'Dikerjakan oleh',
    outlets: 'Cabang',
    questions: 'Yang sering ditanyakan',
    products: 'Produk di salon',
  },
  en: {
    services: 'Services',
    people: 'Team',
    hours: 'Opening hours',
    book: 'Book a visit',
    includes: 'What is included',
    prepare: 'Before you come',
    options: 'Variations and extras',
    terms: 'Visit terms',
    directions: 'Finding us',
    access: 'Accessibility',
    closed: 'Closed',
    minutes: 'min',
    consult: 'Priced after consultation',
    other: 'Bahasa Indonesia',
    about: (b: string) => `Services, prices and opening hours at ${b}.`,
    service: (s: string, b: string) => `${s} at ${b}: price, duration and booking.`,
    specialties: 'Specialties',
    contact: 'Contact',
    all: 'All services',
    done: 'Done by',
    outlets: 'Outlets',
    questions: 'Questions we often get',
    products: 'Products at the salon',
  },
} as const;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

interface Page {
  title: string;
  description: string;
  path: string;
  body: Html;
  data: object;
}

function layout(origin: string, locale: Locale, salon: string, index: boolean, p: Page): string {
  const c = COPY[locale];
  const other = locale === 'id' ? 'en' : 'id';
  const at = (l: string) => `${origin}/s/${l}${p.path}`;
  // "<" is escaped so text from the catalog cannot close the script element.
  const data = { html: JSON.stringify(p.data).replaceAll('<', '\\u003c') };
  return `<!doctype html>${
    h`<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title><meta name="description" content="${p.description}">${!index && h`<meta name="robots" content="noindex">`}
<link rel="canonical" href="${at(locale)}"><link rel="alternate" hreflang="${locale}" href="${at(locale)}"><link rel="alternate" hreflang="${other}" href="${at(other)}"><link rel="alternate" hreflang="x-default" href="${at('id')}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${salon}"><meta property="og:title" content="${p.title}"><meta property="og:description" content="${p.description}"><meta property="og:url" content="${at(locale)}"><meta property="og:image" content="${origin}/media/salon-1024.webp"><meta property="og:locale" content="${locale === 'id' ? 'id_ID' : 'en_GB'}">
<meta name="theme-color" content="#59283B"><link rel="icon" href="/brand/icon-32.png"><link rel="stylesheet" href="/pages.css"><script type="application/ld+json">${data}</script></head>
<body><header><a href="/"><img src="/brand/wordmark.svg" alt="${salon}" height="40"></a><a href="/s/${other}${p.path}" hreflang="${other}" lang="${other}">${c.other}</a></header><main>${p.body}</main></body></html>`
      .html
  }`;
}

function price(s: Catalog['services'][number], locale: Locale, currency: Currency): string {
  if (s.priceType === 'consultation') return COPY[locale].consult;
  const amount = (n: number) => formatMoney(n, currency);
  return s.priceMin === s.priceMax ? amount(s.priceMin) : `${amount(s.priceMin)}–${amount(s.priceMax)}`;
}

function salonData(origin: string, salon: string, b: Branch) {
  return {
    '@type': 'BeautySalon',
    '@id': `${origin}/s/id/${b.slug}`,
    name: `${salon}, ${b.name}`,
    url: `${origin}/s/id/${b.slug}`,
    image: `${origin}/media/salon-1024.webp`,
    currenciesAccepted: b.currency,
    ...(b.phone ? { telephone: b.phone } : {}),
    ...(b.mapUrl ? { hasMap: b.mapUrl } : {}),
    ...(b.address ? { address: { '@type': 'PostalAddress', streetAddress: b.address, addressLocality: b.city, addressCountry: CURRENCIES[b.currency].country } } : {}),
    openingHoursSpecification: (b.hours as { weekday: number; opens: number; closes: number }[]).map((x) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: DAYS[x.weekday],
      opens: clock(x.opens),
      closes: x.closes === 1440 ? '23:59' : clock(x.closes),
    })),
  };
}

function branchPage(origin: string, cat: Catalog, b: Branch, locale: Locale): Page {
  const c = COPY[locale];
  const day = (d: number) => (locale === 'id' ? HARI : DAYS)[d] ?? '';
  const hours = b.hours as { weekday: number; opens: number; closes: number }[];
  return {
    title: `${cat.salon}, ${b.name}`,
    description: c.about(b.name),
    path: `/${b.slug}`,
    data: { '@context': 'https://schema.org', ...salonData(origin, cat.salon, b) },
    body: h`<h1>${cat.salon}, ${b.name}</h1>${b.address && h`<address>${b.address}${b.city && `, ${b.city}`}</address>`}
${cat.notice && h`<p><strong>${cat.notice[locale]}</strong></p>`}
${b.onlineBooking && h`<p><a class="button" href="/book?branch=${b.slug}">${c.book}</a></p>`}
<h2>${c.services}</h2>${cat.categories.map((k) => h`<h3>${k.name[locale]}</h3><ul class="menu">${cat.services.filter((s) => s.categoryId === k.id).map((s) => h`<li><a href="/s/${locale}/${b.slug}/${s.slug}">${s.name[locale]}</a><i></i><span>${price(s, locale, b.currency)}</span></li>`)}</ul>`)}
${cat.specialists.length > 0 && h`<h2>${c.people}</h2><ul>${cat.specialists.map((p) => h`<li><a href="/s/${locale}/${b.slug}/tim/${p.slug}">${p.name}</a>${p.title[locale] && `, ${p.title[locale]}`}</li>`)}</ul>`}
<h2>${c.hours}</h2><dl>${WEEK.map((d) => {
      const open = hours.filter((x) => x.weekday === d);
      return h`<dt>${day(d)}</dt><dd>${open.length ? open.map((x) => `${clock(x.opens)}–${x.closes === 1440 ? '24:00' : clock(x.closes)}`).join(', ') : c.closed}</dd>`;
    })}</dl>
${(b.phone || b.email) && h`<h2>${c.contact}</h2><p>${b.phone && h`<a href="tel:${b.phone.replace(/[^\d+]/g, '')}">${b.phone}</a>`} ${b.email && h`<a href="mailto:${b.email}">${b.email}</a>`}</p>`}
${b.directions[locale] && h`<h2>${c.directions}</h2><p>${b.directions[locale]}</p>`}${b.accessibility[locale] && h`<h2>${c.access}</h2><p>${b.accessibility[locale]}</p>`}
${cat.products.length > 0 && h`<h2>${c.products}</h2><ul class="menu">${cat.products.map((p) => h`<li><span>${p.name}</span><i></i><span>${formatMoney(p.price, b.currency)}</span></li>`)}</ul>`}
${cat.questions.length > 0 && h`<h2>${c.questions}</h2>${cat.questions.map((q) => h`<h3>${q.question[locale]}</h3><p>${q.answer[locale]}</p>`)}`}
${cat.policy && h`<h2>${c.terms}</h2><p>${cat.policy.terms[locale]}</p>`}
${cat.branches.length > 1 && h`<h2>${c.outlets}</h2><ul>${cat.branches.map((x) => h`<li><a href="/s/${locale}/${x.slug}">${x.name}</a></li>`)}</ul>`}`,
  };
}

function servicePage(origin: string, cat: Catalog, b: Branch, s: Catalog['services'][number], locale: Locale): Page {
  const c = COPY[locale];
  const people = cat.specialists.filter((p) => p.serviceIds.includes(s.id));
  return {
    title: `${s.name[locale]}, ${cat.salon} ${b.name}`,
    description: s.summary[locale] || c.service(s.name[locale], `${cat.salon} ${b.name}`),
    path: `/${b.slug}/${s.slug}`,
    data: {
      '@context': 'https://schema.org',
      '@type': 'Service',
      name: s.name[locale],
      ...(s.summary[locale] ? { description: s.summary[locale] } : {}),
      provider: salonData(origin, cat.salon, b),
      ...(s.priceType === 'consultation'
        ? {}
        : {
            offers: {
              '@type': 'Offer',
              priceCurrency: b.currency,
              ...(s.priceMin === s.priceMax
                ? { price: toDecimal(s.priceMin, b.currency) }
                : {
                    priceSpecification: {
                      '@type': 'PriceSpecification',
                      priceCurrency: b.currency,
                      minPrice: toDecimal(s.priceMin, b.currency),
                      maxPrice: toDecimal(s.priceMax, b.currency),
                    },
                  }),
            },
          }),
    },
    body: h`<p><a href="/s/${locale}/${b.slug}">${c.all}, ${b.name}</a></p><h1>${s.name[locale]}</h1><p><strong>${price(s, locale, b.currency)}</strong>, ${s.minutes} ${c.minutes}</p>${s.summary[locale] && h`<p>${s.summary[locale]}</p>`}
${b.onlineBooking && h`<p><a class="button" href="/book?branch=${b.slug}&service=${s.id}">${c.book}</a></p>`}
${s.includes[locale] && h`<h2>${c.includes}</h2><p>${s.includes[locale]}</p>`}${s.prep[locale] && h`<h2>${c.prepare}</h2><p>${s.prep[locale]}</p>`}
${s.options.length > 0 && h`<h2>${c.options}</h2><ul>${s.options.map((o) => h`<li>${o.name[locale]}</li>`)}</ul>`}
${people.length > 0 && h`<h2>${c.done}</h2><ul>${people.map((p) => h`<li><a href="/s/${locale}/${b.slug}/tim/${p.slug}">${p.name}</a></li>`)}</ul>`}
${cat.policy && h`<h2>${c.terms}</h2><p>${cat.policy.terms[locale]}</p>`}`,
  };
}

function personPage(origin: string, cat: Catalog, b: Branch, p: Catalog['specialists'][number], locale: Locale): Page {
  const c = COPY[locale];
  return {
    title: `${p.name}, ${cat.salon} ${b.name}`,
    description: p.bio[locale].slice(0, 160) || [p.name, p.title[locale], `${cat.salon} ${b.name}`].filter(Boolean).join(', '),
    path: `/${b.slug}/tim/${p.slug}`,
    data: {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: p.name,
      ...(p.title[locale] ? { jobTitle: p.title[locale] } : {}),
      worksFor: salonData(origin, cat.salon, b),
    },
    body: h`<p><a href="/s/${locale}/${b.slug}">${c.all}, ${b.name}</a></p><h1>${p.name}</h1>${p.title[locale] && h`<p>${p.title[locale]}</p>`}${p.bio[locale] && h`<p>${p.bio[locale]}</p>`}
${p.specialties.length > 0 && h`<h2>${c.specialties}</h2><p>${p.specialties.join(', ')}</p>`}
<h2>${c.services}</h2><ul>${cat.services.filter((s) => p.serviceIds.includes(s.id)).map((s) => h`<li><a href="/s/${locale}/${b.slug}/${s.slug}">${s.name[locale]}</a></li>`)}</ul>`,
  };
}

export function pageRoutes(app: App): void {
  const answer = (body: string, type: string, status: 200 | 404 = 200) =>
    new Response(body, {
      status,
      headers: {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'public, max-age=300',
        ...SAFE_HEADERS,
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    });
  const serve = async (c: Context<{ Bindings: Env }>, name: string, run: (ctx: Ctx, origin: string, live: boolean) => Promise<Response>) => {
    const started = Date.now();
    try {
      const ctx = await makeContext(c.env, c.req.raw, c.executionCtx, [], true);
      // Only the live site belongs in search results.
      const res = await run(ctx, new URL(c.req.url).origin, c.env.ENVIRONMENT === 'production');
      recordUsage(ctx, name, res.status, Date.now() - started);
      return res;
    } catch (error) {
      return failure(error, newId('req'));
    }
  };

  app.get('/robots.txt', (c) =>
    serve(c, '/robots.txt', async (_, origin, live) =>
      answer(
        live ? `User-agent: *\nDisallow: /v1/\nDisallow: /team\nDisallow: /visit\nDisallow: /account\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n',
        'text/plain',
      ),
    ),
  );

  app.get('/sitemap.xml', (c) =>
    serve(c, '/sitemap.xml', async (ctx, origin) => {
      const first = await publicCatalog(ctx, null);
      const all = [first, ...(await Promise.all(first.branches.slice(1, 10).map((b) => publicCatalog(ctx, b.slug))))];
      const paths = all.flatMap((cat) =>
        cat.branch
          ? [`/${cat.branch.slug}`, ...cat.services.map((s) => `/${cat.branch?.slug}/${s.slug}`), ...cat.specialists.map((p) => `/${cat.branch?.slug}/tim/${p.slug}`)]
          : [],
      );
      const urls = paths.flatMap((p) => ['id', 'en'].map((l) => `<url><loc>${esc(`${origin}/s/${l}${p}`)}</loc></url>`));
      return answer(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, 'application/xml');
    }),
  );

  app.get('/s/:locale/:branch/:one?/:two?', (c) =>
    serve(c, '/s/*', async (ctx, origin, live) => {
      const { locale: l, branch, one, two } = c.req.param();
      const locale: Locale = l === 'en' ? 'en' : 'id';
      const cat = await publicCatalog(ctx, branch ?? null);
      const b = cat.branch;
      const service = cat.services.find((s) => s.slug === one && !two);
      const person = one === 'tim' && two ? cat.specialists.find((p) => p.slug === two) : undefined;
      if (!b || (l !== 'id' && l !== 'en') || (one && !service && !person)) return answer('Halaman tidak ditemukan. Page not found.', 'text/plain', 404);
      const page = person ? personPage(origin, cat, b, person, locale) : service ? servicePage(origin, cat, b, service, locale) : branchPage(origin, cat, b, locale);
      return answer(layout(origin, locale, cat.salon, live, page), 'text/html');
    }),
  );
}
