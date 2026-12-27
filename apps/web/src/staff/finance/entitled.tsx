import { CirclePause } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { List, Row, Section } from '../stock/parts.tsx';
import { percent } from '../till/data.ts';

export interface Entitlements {
  packages: {
    id: string;
    nameId: string;
    nameEn: string;
    visits: number;
    used: number;
    reserved: number;
    expiresAt: number;
    state: 'active' | 'frozen' | 'refunded';
    version: number;
    /** What it can be used for, and the outlets where that can be booked online. */
    services: { id: string; nameId: string; nameEn: string; outlets: string[] }[];
  }[];
  memberships: {
    id: string;
    nameId: string;
    nameEn: string;
    state: 'active' | 'frozen' | 'cancelled' | 'ended';
    startsAt: number;
    endsAt: number;
    version: number;
    discountBps: number;
    terms: { id: string; en: string };
  }[];
  credits: {
    id: string;
    kind: 'gift' | 'goodwill' | 'referral';
    hint: string;
    expiresAt: number | null;
    state: 'active' | 'frozen' | 'closed';
    branchId: string;
    balance: number;
  }[];
  more: boolean;
}
export type Entitled =
  | { type: 'package'; item: Entitlements['packages'][number] }
  | { type: 'membership'; item: Entitlements['memberships'][number] }
  | { type: 'credit'; item: Entitlements['credits'][number] };

/** What a client has left. The desk adds its actions, the client sees the same facts and can book. */
export function EntitlementLists({ data: d, zone, actions, book }: { data: Entitlements; zone: string; actions?(e: Entitled): ReactNode; book?: boolean }) {
  const { t, pick, money, date, number } = useI18n();
  const now = Date.now() / 1000;
  const day = (at: number) => `${date(at, zone, 'short')} ${new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric' }).format(at * 1000)}`;
  const paused = (
    <Badge tone="attention" icon={CirclePause}>
      {t('fin.paused')}
    </Badge>
  );
  return (
    <>
      {d.packages.length > 0 && (
        <Section title={t('fin.packages')}>
          <List>
            {d.packages.map((p) => {
              const left = p.visits - p.used - p.reserved;
              const over = p.expiresAt <= now;
              const bookable = book && p.state === 'active' && !over && left > 0 ? p.services.filter((s) => s.outlets.length > 0) : [];
              const status: MessageKey | null = p.state === 'refunded' ? 'fin.refunded' : over ? 'fin.expired' : null;
              return (
                <Row
                  key={p.id}
                  title={pick({ id: p.nameId, en: p.nameEn })}
                  detail={
                    <>
                      <span className="block">{t('fin.package_left', { left, visits: p.visits })}</span>
                      {p.reserved > 0 && <span className="block">{t('fin.package_reserved', { n: p.reserved })}</span>}
                      {!status && <span className="block">{t('fin.valid_until', { date: day(p.expiresAt) })}</span>}
                      {p.services.length > bookable.length && (
                        <span className="block">{t('fin.package_for', { services: p.services.map((s) => pick({ id: s.nameId, en: s.nameEn })).join(', ') })}</span>
                      )}
                      {bookable.map((s) => (
                        <Link
                          key={s.id}
                          // With more than one outlet, the booking page asks which.
                          to={`/book?${new URLSearchParams({ ...(s.outlets.length === 1 && s.outlets[0] ? { branch: s.outlets[0] } : {}), service: s.id })}`}
                          className="flex min-h-11 w-fit items-center text-foreground underline underline-offset-4"
                        >
                          {t('fin.package_book', { service: pick({ id: s.nameId, en: s.nameEn }) })}
                        </Link>
                      ))}
                    </>
                  }
                  end={
                    <>
                      {status && <Badge>{t(status)}</Badge>}
                      {!status && p.state === 'frozen' && paused}
                      {!status && actions?.({ type: 'package', item: p })}
                    </>
                  }
                />
              );
            })}
          </List>
        </Section>
      )}
      {d.memberships.length > 0 && (
        <Section title={t('fin.memberships')}>
          <List>
            {d.memberships.map((m) => {
              const live = m.state === 'active' || m.state === 'frozen';
              const running = m.state === 'frozen' || (m.state === 'active' && m.endsAt > now);
              return (
                <Row
                  key={m.id}
                  title={pick({ id: m.nameId, en: m.nameEn })}
                  detail={
                    <>
                      <span className="block">{t('fin.member_gets', { rate: percent(m.discountBps, number) })}</span>
                      <span className="block">{t(running ? 'fin.valid_until' : 'fin.ran_until', { date: day(m.endsAt) })}</span>
                      {pick(m.terms) && <span className="block whitespace-pre-line">{pick(m.terms)}</span>}
                    </>
                  }
                  end={
                    <>
                      {!running && <Badge>{t(m.state === 'cancelled' ? 'fin.cancelled' : 'fin.ended')}</Badge>}
                      {m.state === 'frozen' && paused}
                      {live && running && actions?.({ type: 'membership', item: m })}
                    </>
                  }
                />
              );
            })}
          </List>
        </Section>
      )}
      {d.credits.length > 0 && (
        <Section title={t('fin.credit_balance')}>
          <List>
            {d.credits.map((c) => (
              <Row
                key={c.id}
                title={t(`pos.credit_kind.${c.kind}`)}
                detail={c.expiresAt ? t('fin.valid_until', { date: day(c.expiresAt) }) : null}
                end={
                  <>
                    {c.state === 'frozen' && <Badge tone="attention">{t('fin.blocked')}</Badge>}
                    <span className="tabular font-bold">{money(c.balance)}</span>
                    {actions?.({ type: 'credit', item: c })}
                  </>
                }
              />
            ))}
          </List>
        </Section>
      )}
    </>
  );
}
