import { toInstant } from '@tbl/domain';
import { Printer } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Checkbox, Empty, Field, Input, Loaded, Select } from '@/components/ui';
import { dateOr } from '@/lib/dates';
import { type Bilingual, type T, tags, translate, useBothLanguages, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { duration, priceNotes } from '@/site/public/catalog.ts';
import { later } from '../floor/data.ts';
import { useKept } from '../memory.ts';
import { type Outlet, useOutlet } from '../settings/data.ts';
import { BackLink, useToday } from '../stock/parts.tsx';
import { type Menu, timeline, useMenu, type Version } from './data.ts';

const LANGUAGES = ['both', 'id', 'en'] as const;
type Language = (typeof LANGUAGES)[number];
type Locale = 'id' | 'en';

/** The menu of this outlet on paper. A later date shows prices that are planned, so the new list can hang there on the first day. */
export default function PriceList() {
  const { t } = useI18n();
  const b = useBranch();
  const today = useToday();
  const menu = useMenu();
  const outlet = useOutlet();
  const ready = useBothLanguages();
  const [params, setParams] = useSearchParams();
  const [language, setLanguage] = useKept<Language>('price-list.language', 'both');
  const [times, setTimes] = useKept('price-list.times', true);
  const [extras, setExtras] = useKept('price-list.extras', true);
  const asked = dateOr(params.get('date'), today);
  const date = later(asked, today);
  return (
    <>
      <style>{'@media print { @page { size: A4; margin: 15mm } main { padding: 0 !important; max-width: none !important } }'}</style>
      <div className="no-print">
        <PageHeader
          back={<BackLink to="/team/services">{t('menu.title')}</BackLink>}
          title={t('menu.paper')}
          description={t('menu.paper_hint', { outlet: b.name })}
          actions={
            <Button onClick={() => print()} disabled={!menu.data || !outlet.data || !ready}>
              <Printer aria-hidden /> {t('menu.paper_print')}
            </Button>
          }
        />
        <div className="mb-8 grid max-w-xl gap-4 sm:grid-cols-2">
          <Field label={t('menu.paper_language')}>
            <Select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              {LANGUAGES.map((x) => (
                <option key={x} value={x}>
                  {t(`menu.paper_${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('menu.paper_date')}>
            <Input
              type="date"
              required
              min={today}
              value={date}
              onChange={(e) => e.target.value && setParams(e.target.value === today ? {} : { date: e.target.value }, { replace: true })}
            />
          </Field>
          <Checkbox label={t('menu.paper_times')} checked={times} onCheckedChange={(x) => setTimes(x === true)} />
          <Checkbox label={t('menu.paper_extras')} checked={extras} onCheckedChange={(x) => setExtras(x === true)} />
        </div>
      </div>
      <Loaded query={menu}>
        {(m) => (
          <Loaded query={outlet}>
            {(o) =>
              ready && <Paper menu={m} outlet={o} date={date} isToday={date === today} languages={language === 'both' ? ['id', 'en'] : [language]} times={times} extras={extras} />
            }
          </Loaded>
        )}
      </Loaded>
    </>
  );
}

function Paper({
  menu,
  outlet: o,
  date,
  isToday,
  languages,
  times,
  extras,
}: {
  menu: Menu;
  outlet: Outlet;
  date: string;
  isToday: boolean;
  languages: readonly Locale[];
  times: boolean;
  extras: boolean;
}) {
  const { t, money, priceRange } = useI18n();
  const b = useBranch();
  // A price may start during the day. For a day to come the list shows what holds once that day has begun.
  const moment = isToday ? Date.now() / 1000 : toInstant(date, 0, b.timeZone);
  const sold = menu.services.flatMap((s) => {
    const v = s.status === 'published' && s.branchIds.includes(b.id) ? timeline(s, moment).current : null;
    return v ? [{ id: s.id, categoryId: s.categoryId, v }] : [];
  });
  const groups = menu.categories.map((c) => ({ c, list: sold.filter((s) => s.categoryId === c.id) })).filter((g) => g.list.length > 0);
  if (groups.length === 0) return <Empty title={t('menu.paper_empty')}>{t('menu.paper_empty_hint')}</Empty>;

  const words =
    (l: Locale): T =>
    (key, params) =>
      translate(l, key, params);
  const day = (l: Locale) => new Intl.DateTimeFormat(tags[l], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
  const price = (l: Locale, v: Version) =>
    v.priceType !== 'consultation'
      ? priceRange(v.priceMin, v.priceMax)
      : v.priceMin > 0
        ? words(l)('site.price_from', { price: money(v.priceMin) })
        : words(l)('site.price_consult');
  const extra = (n: number) => (n === 0 ? '' : ` ${n > 0 ? '+' : '−'}${money(Math.abs(n))}`);
  const notes = priceNotes({ ...o.settings, serviceBps: o.serviceBps });
  const place = [o.settings.address, o.settings.city].filter(Boolean).join(', ');
  return (
    <article className="max-w-3xl" aria-label={t('menu.paper')}>
      <header className="mb-8 text-center">
        <p className="font-serif text-3xl font-bold leading-tight">The Beautee Library</p>
        <p className="mt-1 break-words">{o.settings.name}</p>
        <Say languages={languages} className="mt-1 text-sm text-muted-foreground" text={(l) => words(l)('menu.paper_as_of', { date: day(l) })} />
      </header>
      {groups.map(({ c, list }) => (
        <section key={c.id} className="mb-8">
          <h2 className="mb-1 break-after-avoid border-b border-current pb-1 text-xl">
            <Name languages={languages} name={{ id: c.nameId, en: c.nameEn }} />
          </h2>
          <ul className="divide-y divide-border">
            {list.map(({ id, v }) => (
              <li key={id} className="break-inside-avoid py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5">
                  <p className="min-w-0 break-words font-bold">
                    <Name languages={languages} name={v.name} />
                  </p>
                  <Say languages={languages} className="tabular ml-auto text-right font-bold" text={(l) => price(l, v)} />
                </div>
                {times && (
                  <p className="tabular text-sm text-muted-foreground">
                    <Name languages={languages} name={{ id: duration(words('id'), v.minutes), en: duration(words('en'), v.minutes) }} />
                  </p>
                )}
                {extras && v.options.length > 0 && (
                  <ul className="tabular mt-1 text-sm text-muted-foreground">
                    {v.options.map((x) => (
                      <li key={x.id} className="break-words">
                        <Name languages={languages} name={x.name} />
                        <span className="whitespace-nowrap">{extra(x.priceDelta)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <footer className="break-inside-avoid text-sm text-muted-foreground">
        {notes.length > 0 && <Say languages={languages} text={(l) => notes.map((n) => words(l)(n.key, { rate: n.rate })).join(' ')} />}
        {(place || o.settings.phone) && <p className="mt-1 break-words">{[place, o.settings.phone].filter(Boolean).join(' · ')}</p>}
      </footer>
    </article>
  );
}

/** One text in each language of the paper, and only once where both read the same, like most prices. */
function Say({ languages, text, className }: { languages: readonly Locale[]; text(l: Locale): string; className?: string }) {
  const lines = languages.map((l) => ({ l, said: text(l) })).filter((x, i, all) => all.findIndex((y) => y.said === x.said) === i);
  return (
    <div className={className}>
      {lines.map(({ l, said }) => (
        <p key={l} lang={l}>
          {said}
        </p>
      ))}
    </div>
  );
}

/** A name in the first language, with the second one lighter behind it. */
function Name({ languages, name }: { languages: readonly Locale[]; name: Bilingual }) {
  const [first = 'id', second] = languages;
  const main = name[first] || name[first === 'id' ? 'en' : 'id'];
  const other = second && name[second];
  return (
    <>
      <span lang={first}>{main}</span>
      {other && other !== main && (
        <span lang={second} className="font-normal text-muted-foreground">
          {' '}
          / {other}
        </span>
      )}
    </>
  );
}
