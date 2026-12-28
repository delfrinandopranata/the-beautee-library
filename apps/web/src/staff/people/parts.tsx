import { addDays, weekday } from '@tbl/domain';
import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { Button, Field, Input, Note } from '@/components/ui';
import { copyText } from '@/lib/device';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useToday } from '../stock/parts.tsx';

export const ROLES = ['owner', 'manager', 'reception', 'practitioner', 'stock', 'finance'] as const;
export type Role = (typeof ROLES)[number];
/** Roles a manager may hand out without the owner. */
export const FRONT_LINE: readonly Role[] = ['reception', 'practitioner', 'stock'];
export interface Grant {
  role: Role;
  branchId: string | null;
}

export interface Profile {
  id: string;
  name: string;
  slug: string;
  title: Bilingual;
  bio: Bilingual;
  languages: string[];
  specialties: string[];
  profileState: 'draft' | 'published';
  version: number;
}
export interface Person extends Profile {
  status: 'active' | 'ended';
  active: boolean;
  outlets: string[];
  lastDay: string | null;
  linked: boolean;
  handle: string | null;
}
export interface Skill {
  id: string;
  staffId: string;
  serviceId: string;
  validFrom: string;
  validTo: string | null;
  evidence: string;
}
export type EntryKind = 'work' | 'break' | 'training' | 'off';
export interface Entry {
  kind: EntryKind;
  starts: number;
  ends: number;
}
export interface Rule extends Entry {
  id: string;
  staffId: string;
  weekday: number;
  validFrom: string;
  validTo: string | null;
}
export interface Team {
  people: Person[];
  services: { id: string; name: Bilingual }[];
  skills: Skill[];
  rules: Rule[];
  exceptions: (Entry & { id: string; staffId: string; date: string; note: string })[];
}

export interface Affected {
  id: string;
  code: string;
  starts: number;
}

/** Visits that a change left without a person or a place. Shown until someone closes it. */
export function AffectedVisits({ visits, onClose, to = '/team/reassign' }: { visits: readonly Affected[]; onClose?(): void; to?: string | null }) {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  if (visits.length === 0) return null;
  return (
    <Note
      live
      tone="attention"
      className="mb-6"
      title={t('people.affected', { n: visits.length })}
      action={
        <div className="flex flex-wrap gap-2">
          {to && (
            <Button variant="outline" asChild>
              <Link to={to}>{t('people.affected_open')}</Link>
            </Button>
          )}
          {onClose && (
            <Button variant="ghost" onClick={onClose}>
              {t('common.close')}
            </Button>
          )}
        </div>
      }
    >
      <ul>
        {visits.slice(0, 5).map((v) => (
          <li key={v.id}>
            <Link className="underline underline-offset-4" to={`/team/calendar?visit=${v.id}`}>
              {t('people.affected_visit', { code: v.code, date: date(v.starts, branch.timeZone), time: time(v.starts, branch.timeZone) })}
            </Link>
          </li>
        ))}
        {visits.length > 5 && <li>{t('people.affected_more', { n: visits.length - 5 })}</li>}
      </ul>
    </Note>
  );
}

/** A link that is shown once. It can be copied, but it is never stored or sent by the app. */
export function OneTimeLink({ url, hint }: { url: string; hint: ReactNode }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="grid gap-4">
      <Note tone="attention">{hint}</Note>
      <Field label={t('people.link')}>
        <Input readOnly value={url} onFocus={(e) => e.target.select()} />
      </Field>
      <Button onClick={async () => setCopied(await copyText(url))}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? t('people.link_copied') : t('people.link_copy')}
      </Button>
      <p role="status" className={copied === false ? undefined : 'sr-only'}>
        {copied === null ? '' : t(copied ? 'people.link_copied' : 'desk.link_copy_failed')}
      </p>
    </div>
  );
}

export const clockText = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const monday = (date: string) => addDays(date, -((weekday(date) + 6) % 7));
/** Monday first, as the roster is read. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

/** The week that is shown, with the ones before and after it. */
export function WeekNav({ from, onFrom, as: Title = 'h2' }: { from: string; onFrom(week: string): void; as?: 'h2' | 'h3' }) {
  const { t, localDate } = useI18n();
  const today = useToday();
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="flex w-full items-center gap-2 max-[20rem]:flex-wrap sm:w-auto">
        <Button variant="outline" size="icon" aria-label={t('people.week_before')} onClick={() => onFrom(addDays(from, -7))}>
          <ChevronLeft aria-hidden />
        </Button>
        <Title className="min-w-0 flex-1 text-center max-[20rem]:order-first max-[20rem]:basis-full max-[20rem]:text-left sm:min-w-44 sm:flex-none" aria-live="polite">
          {t('people.week_range', { from: localDate(from, 'short'), to: localDate(addDays(from, 6), 'short') })}
        </Title>
        <Button variant="outline" size="icon" aria-label={t('people.week_after')} onClick={() => onFrom(addDays(from, 7))}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
      {from !== monday(today) && (
        <Button variant="ghost" onClick={() => onFrom(monday(today))}>
          {t('people.this_week')}
        </Button>
      )}
    </div>
  );
}

export function useHours() {
  const { t } = useI18n();
  const hours = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? t('people.hours_minutes', { h, m }) : t('people.hours', { h });
  };
  const span = (e: { starts: number; ends: number }) => (e.starts === 0 && e.ends === 1440 ? t('people.all_day') : `${clockText(e.starts)}–${clockText(e.ends)}`);
  return { hours, span };
}

export function TimeInput({ label, value, onValue, end }: { label: string; value: number; onValue(v: number): void; end?: boolean }) {
  return (
    <Field label={label}>
      <Input
        type="time"
        required
        step={300}
        className="tabular"
        value={clockText(value)}
        onChange={(e) => {
          const [h = 0, m = 0] = e.target.value.split(':').map(Number);
          if (!e.target.value) return;
          // Midnight at the end of a shift is the end of the day, not its start.
          onValue(end && h === 0 && m === 0 ? 1440 : h * 60 + m);
        }}
      />
    </Field>
  );
}

/** Roles in words, with the outlet they count for. */
export function Roles({ grants }: { grants: Grant[] }) {
  const { t } = useI18n();
  const { session } = useSession();
  if (grants.length === 0) return <>{t('people.no_roles')}</>;
  return (
    <>
      {grants
        .map((g) =>
          g.branchId ? t('people.role_in', { role: t(`people.role.${g.role}`), outlet: session?.branches.find((b) => b.id === g.branchId)?.name ?? '' }) : t('people.role.owner'),
        )
        .join(', ')}
    </>
  );
}
