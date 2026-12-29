import { openingStatus, toLocal, weekday } from '@tbl/domain';
import { MapPin, MessageCircle, Phone, Share2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Empty, Note, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { canShare, copyText, shareLink } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { type Catalog, clockText, duration, type Outlet, type Service, usePrice } from './catalog.ts';

/** The message of the outlet for these days, on the pages where a visit begins. */
export function SiteNotice({ catalog: c, className }: { catalog: Catalog; className?: string }) {
  const { pick } = useI18n();
  return (
    c.notice && (
      <Note className={className}>
        <p className="whitespace-pre-line">{pick(c.notice)}</p>
      </Note>
    )
  );
}

/** A name, leader dots and a price. A long name takes a second line, so that the price keeps its place at the edge. */
export function Leader({ name, price, className, priceClass }: { name: string; price: string; className?: string; priceClass?: string }) {
  return (
    <span className="flex flex-wrap gap-x-2 [align-items:last_baseline]">
      <span className="flex min-w-0 flex-1 basis-32 gap-x-2 [align-items:last_baseline]">
        <span className={cn('min-w-0 font-bold group-hover:underline group-hover:underline-offset-4', className)}>{name}</span>
        <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b-2 border-dotted border-input transition-colors group-hover:border-primary" />
      </span>
      <span className={cn('tabular ml-auto', priceClass)}>{price}</span>
    </span>
  );
}

/** One entry of the menu, set like a line in a table of contents: name, leader dots, price. */
export function MenuLine({ service: s, to }: { service: Service; to: string }) {
  const { t, pick } = useI18n();
  const price = usePrice();
  return (
    <li className="border-b border-border last:border-0">
      <Link to={to} className="group block py-4">
        <Leader name={pick(s.name)} price={price(s)} className="text-lg" priceClass="font-bold" />
        <span className="mt-1 block max-w-prose text-muted-foreground">
          {duration(t, s.minutes)}
          {pick(s.summary) && <>. {pick(s.summary)}</>}
        </span>
      </Link>
    </li>
  );
}

export function OutletSwitch({ catalog: c }: { catalog: Catalog }) {
  const { t } = useI18n();
  const [, setParams] = useSearchParams();
  if (c.branches.length < 2 || !c.branch) return null;
  return (
    <Select
      aria-label={t('common.outlet')}
      className="w-auto max-w-full font-bold"
      value={c.branch.slug}
      onChange={(e) => setParams({ branch: e.target.value }, { replace: true, preventScrollReset: true })}
    >
      {c.branches.map((b) => (
        <option key={b.id} value={b.slug}>
          {b.city && b.city !== b.name ? `${b.name}, ${b.city}` : b.name}
        </option>
      ))}
    </Select>
  );
}

const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** The date and minute at the outlet, kept current while the page stays open. */
function useLocalNow(zone: string) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(timer);
  }, []);
  return toLocal(now, zone);
}

/**
 * Pass a service or a person on. The link leads to the page that chat apps can read, so it arrives with a name, a
 * description and a picture. The app itself is drawn in the browser, and its address would arrive bare.
 */
export function ShareButton({ path }: { path: string }) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  const url = `${location.origin}/s/${locale}/${path}`;
  const copy = async () => setCopied(await copyText(url));
  return (
    <div>
      <Button
        variant="outline"
        onClick={async () => {
          if (!canShare() || (await shareLink(url)) === 'refused') await copy();
        }}
      >
        <Share2 aria-hidden /> {t('site.share')}
      </Button>
      <p role="status" className="text-sm text-muted-foreground">
        {copied && <span className="mt-2 block">{t('site.share_copied')}</span>}
        {copied === false && (
          <span className="mt-2 block">
            {t('site.share_failed')} <span className="select-all break-all">{url}</span>
          </span>
        )}
      </p>
    </div>
  );
}

/** Whether the outlet is open at this moment, in its own time. The words say it, the dot only repeats it. */
export function OpenNow({ outlet: b }: { outlet: Outlet }) {
  const { t, localDate } = useI18n();
  const { date, minute } = useLocalNow(b.timeZone);
  const s = openingStatus(b, date, minute);
  if (!s.open && !s.next) return null;
  const text = s.open
    ? s.until === null
      ? t('site.open_now')
      : t('site.open_until', { time: clockText(s.until) })
    : s.next &&
      t(s.next.days === 0 ? 'site.opens_today' : s.next.days === 1 ? 'site.opens_tomorrow' : 'site.opens_on', {
        day: localDate(s.next.date, s.next.days < 7 ? 'weekday' : 'medium'),
        time: clockText(s.next.opens),
      });
  return (
    <p className="tabular flex items-center gap-2">
      <span aria-hidden data-ink={s.open || undefined} className={cn('size-2.5 shrink-0 rounded-full', s.open ? 'bg-success' : 'border-2 border-muted-foreground')} />
      {text}
    </p>
  );
}

/** Days in a row with the same hours share one line, as on a door sign. */
function useHours(b: Outlet) {
  const { t, localDate } = useI18n();
  const today = toLocal(Math.floor(Date.now() / 1000), b.timeZone).date;
  const name = (d: number) => localDate(`2024-01-0${d === 0 ? 7 : d}`, 'weekday');
  const lines: { days: number[]; text: string; open: boolean }[] = [];
  for (const d of WEEK) {
    const open = b.hours.filter((h) => h.weekday === d);
    const text = open.length
      ? open.map((h) => (h.opens === 0 && h.closes === 1440 ? t('site.all_day') : `${clockText(h.opens)}–${clockText(h.closes)}`)).join(', ')
      : t('site.closed');
    const last = lines.at(-1);
    if (last?.text === text) last.days.push(d);
    else lines.push({ days: [d], text, open: open.length > 0 });
  }
  return lines.map((l) => {
    const first = name(l.days[0] ?? 1);
    const end = name(l.days.at(-1) ?? 1);
    return { ...l, label: l.days.length === 7 ? t('site.every_day_label') : l.days.length > 1 ? `${first}–${end}` : first, today: l.days.includes(weekday(today)) };
  });
}

export function OutletFacts({ outlet: b }: { outlet: Outlet }) {
  const { t, pick, localDate, dial } = useI18n();
  const hours = useHours(b);
  const contact = [
    b.whatsapp && { href: `https://wa.me/${dial(b.whatsapp)}`, label: t('site.whatsapp'), icon: MessageCircle },
    b.phone && { href: `tel:${b.phone.replace(/[^\d+]/g, '')}`, label: b.phone, icon: Phone },
    b.mapUrl && { href: b.mapUrl, label: t('site.open_map'), icon: MapPin },
  ].filter((x) => x !== '');
  const known = !!b.address || contact.length > 0 || !!pick(b.directions);
  return (
    <div className="grid gap-10 md:grid-cols-2">
      <div className={known ? 'grid content-start gap-4' : 'hidden'}>
        <h2>{t('site.visit_us', { branch: b.name })}</h2>
        {b.address && (
          <address className="not-italic">
            {b.address}
            {b.city && !b.address.includes(b.city) && `, ${b.city}`}
          </address>
        )}
        {contact.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {contact.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Button asChild variant="outline">
                  <a href={href} {...(href.startsWith('https') ? { target: '_blank', rel: 'noreferrer' } : {})}>
                    <Icon aria-hidden /> {label}
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {pick(b.directions) && <Story title={t('site.directions')}>{pick(b.directions)}</Story>}
        {pick(b.accessibility) && <Story title={t('site.accessibility')}>{pick(b.accessibility)}</Story>}
      </div>
      <div className="grid content-start gap-4">
        <h2>{t('site.hours')}</h2>
        <OpenNow outlet={b} />
        <dl className="tabular grid max-w-sm grid-cols-[1fr_auto] gap-x-8 gap-y-2">
          {hours.map((h) => (
            <div key={h.label} className={cn('contents', h.today && 'font-bold')}>
              <dt>{h.label}</dt>
              <dd className={cn('text-right', !h.open && 'text-muted-foreground')}>{h.text}</dd>
            </div>
          ))}
        </dl>
        {b.closures.length > 0 && (
          <div>
            <h3 className="mb-2">{t('site.closures')}</h3>
            <ul className="grid gap-1">
              {b.closures.map((c) => {
                const reason = pick({ id: c.reasonId, en: c.reasonEn });
                return (
                  <li key={c.dateFrom}>
                    {c.dateFrom === c.dateTo ? localDate(c.dateFrom, 'medium') : `${localDate(c.dateFrom, 'short')} – ${localDate(c.dateTo, 'short')}`}
                    {reason && `, ${reason}`}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function Story({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-1">{title}</h3>
      <p className="max-w-prose whitespace-pre-line text-muted-foreground">{children}</p>
    </div>
  );
}

/** Before the first outlet opens there is no menu to show. */
export function NotOpen() {
  const { t } = useI18n();
  return (
    <Empty
      title={t('site.not_open')}
      action={
        <Button asChild variant="outline">
          <Link to="/team">{t('site.team')}</Link>
        </Button>
      }
    >
      {t('site.not_open_hint')}
    </Empty>
  );
}
