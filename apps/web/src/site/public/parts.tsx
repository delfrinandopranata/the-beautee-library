import { MapPin, MessageCircle, Phone } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Empty, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { type Catalog, clockText, duration, type Outlet, type Service, usePrice } from './catalog.ts';

export const Page = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('mx-auto w-full max-w-6xl px-5 py-8 pb-16', className)}>{children}</div>;

/** One entry of the menu, set like a line in a table of contents: name, leader dots, price. */
export function MenuLine({ service: s, to }: { service: Service; to: string }) {
  const { t, pick } = useI18n();
  const price = usePrice();
  return (
    <li className="border-b border-border last:border-0">
      <Link to={to} className="group block py-4">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 text-lg font-bold group-hover:underline group-hover:underline-offset-4">{pick(s.name)}</span>
          <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b-2 border-dotted border-input" />
          <span className="tabular ml-auto font-bold">{price(s)}</span>
        </span>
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
    <Select aria-label={t('common.outlet')} className="w-auto max-w-full font-bold" value={c.branch.slug} onChange={(e) => setParams({ branch: e.target.value }, { replace: true, preventScrollReset: true })}>
      {c.branches.map((b) => (
        <option key={b.id} value={b.slug}>
          {b.city && b.city !== b.name ? `${b.name}, ${b.city}` : b.name}
        </option>
      ))}
    </Select>
  );
}

const WEEK = [1, 2, 3, 4, 5, 6, 0];

export function OutletFacts({ outlet: b }: { outlet: Outlet }) {
  const { t, pick, localDate } = useI18n();
  const contact = [
    b.whatsapp && { href: `https://wa.me/${b.whatsapp.replace(/\D/g, '')}`, label: t('site.whatsapp'), icon: MessageCircle },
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
        <dl className="tabular grid max-w-sm grid-cols-[1fr_auto] gap-x-8 gap-y-2">
          {WEEK.map((d) => {
            const open = b.hours.filter((h) => h.weekday === d);
            return (
              <div key={d} className="contents">
                <dt>{localDate(`2024-01-0${d === 0 ? 7 : d}`, 'weekday')}</dt>
                <dd className={cn('text-right', !open.length && 'text-muted-foreground')}>
                  {open.length ? open.map((h) => (h.opens === 0 && h.closes === 1440 ? t('site.all_day') : `${clockText(h.opens)}–${clockText(h.closes)}`)).join(', ') : t('site.closed')}
                </dd>
              </div>
            );
          })}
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
