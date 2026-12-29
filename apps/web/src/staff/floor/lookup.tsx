import { useQuery } from '@tanstack/react-query';
import { Search, UserRound } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Button, Choices, Failed, Field, Input } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { ask } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';

export interface FoundClient {
  id: string;
  name: string;
  phone: string;
  account: boolean;
  visits: number;
  lastVisit: number | null;
  /** False for a client of another outlet, who was found by their full phone number. */
  here: boolean;
}
export interface Found {
  visits: { id: string; code: string; state: VisitState; starts: number; ends: number; client: string | null }[];
  clients: FoundClient[];
}

export interface NewContact {
  name: string;
  phone: string;
  email: string;
  preference: 'whatsapp' | 'phone' | 'email' | 'inbox' | 'none';
}
export type Person = { kind: 'known'; client: Pick<FoundClient, 'id' | 'name'> & { phone?: string } } | { kind: 'new'; contact: NewContact };

export const blankContact: NewContact = { name: '', phone: '', email: '', preference: 'whatsapp' };
/** The person part of a booking request. */
export const personBody = (p: Person) => (p.kind === 'known' ? { clientId: p.client.id, contact: null } : { clientId: null, contact: p.contact });
export const personName = (p: Person | null) => (p ? (p.kind === 'known' ? p.client.name : p.contact.name) : '');
/** Empty for a client whose number is not on this page. */
export const personPhone = (p: Person | null) => (p?.kind === 'known' ? (p.client.phone ?? '') : (p?.contact.phone.trim() ?? ''));
/** A new client's details were typed here. A known client is picked again in a moment. */
export const personWritten = (p: Person | null) => p?.kind === 'new' && Boolean(p.contact.name.trim() || p.contact.phone.trim());
export const personReady = (p: Person | null): p is Person =>
  p !== null && (p.kind === 'known' || (p.contact.name.trim().length > 0 && /^\+?[\d\s-]{8,20}$/.test(p.contact.phone.trim())));

export function useFind(first = '') {
  const b = useBranch();
  const [q, setQ] = useState(first);
  const [asked, setAsked] = useState(first);
  // The search text is sent in the request body and is never kept in the address or history.
  const found = useQuery({ queryKey: ['desk-find', b.id, asked], queryFn: () => ask<Found>(`/v1/branches/${b.id}/desk/find`, { q: asked }), enabled: asked.length > 1, gcTime: 0 });
  return { q, setQ, asked, search: () => setAsked(q.trim()), found };
}

/** Choosing a client of another outlet first records who did that, with the number the client gave. */
export function useWelcome<C extends { id: string; here?: boolean }>(use: (c: C) => void) {
  const b = useBranch();
  const note = useAction({ refresh: [], success: null });
  const choose = (c: C, phone: string) => {
    if (c.here !== false) return use(c);
    note.runAsync({ path: `/v1/branches/${b.id}/desk/clients/${c.id}/welcome`, body: { phone } }).then(
      () => use(c),
      // The reason is already on the screen.
      () => undefined,
    );
  };
  return { choose, busy: note.busy };
}

/** A form inside another form is not allowed, so Enter is handled on the field. */
function SearchBox({ q, onQ, onSearch, busy, label, hint }: { q: string; onQ(v: string): void; onSearch(): void; busy: boolean; label: string; hint: string }) {
  const { t } = useI18n();
  return (
    <Field label={label} hint={hint}>
      <div className="flex gap-2 max-[20rem]:flex-wrap">
        <SearchInput q={q} onQ={onQ} onSearch={onSearch} />
        <Button variant="outline" busy={busy} disabled={q.trim().length < 2} onClick={onSearch}>
          <Search aria-hidden /> {t('common.search')}
        </Button>
      </div>
    </Field>
  );
}
function SearchInput({ q, onQ, onSearch }: { q: string; onQ(v: string): void; onSearch(): void }) {
  return (
    <Input
      type="search"
      autoComplete="off"
      value={q}
      maxLength={80}
      onChange={(e) => onQ(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        onSearch();
      }}
    />
  );
}

/** Find a visit or client from the calendar. */
export function FindVisit({ onVisit, onBook }: { onVisit(id: string): void; onBook(c: FoundClient): void }) {
  const { t, date, time } = useI18n();
  const { timeZone } = useBranch();
  const f = useFind();
  const welcome = useWelcome(onBook);
  const data = f.found.data;
  return (
    <div className="grid gap-4">
      <SearchBox q={f.q} onQ={f.setQ} onSearch={f.search} busy={f.found.isFetching} label={t('desk.find')} hint={t('desk.find_hint')} />
      {f.found.error && <Failed error={f.found.error} />}
      <div role="status" className="grid gap-2">
        {data && !data.visits.length && !data.clients.length && <p className="text-muted-foreground">{t('desk.find_none')}</p>}
        {data?.visits.map((v) => (
          <button key={v.id} type="button" onClick={() => onVisit(v.id)} className="grid gap-1 rounded-lg border border-input px-4 py-3 text-left hover:bg-secondary">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">{v.client ?? t('desk.no_name')}</span>
              <StateBadge state={v.state} />
            </span>
            <span className="tabular text-muted-foreground">
              {v.code}, {date(v.starts, timeZone)}, {time(v.starts, timeZone)}
            </span>
          </button>
        ))}
        {data?.clients.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
            <ClientLine client={c} />
            <Button variant="outline" busy={welcome.busy} onClick={() => welcome.choose(c, f.asked)}>
              {t('desk.book_for')}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ClientLine({ client: c }: { client: FoundClient }) {
  const { t, date } = useI18n();
  const { timeZone } = useBranch();
  return (
    <span className="min-w-0">
      <span className="block font-bold">{c.name}</span>
      <span className="tabular block text-sm text-muted-foreground">
        {c.phone || t('desk.no_phone')}
        {', '}
        {c.lastVisit ? t('desk.last_visit', { date: date(c.lastVisit, timeZone, 'short') }) : t('desk.no_visits')}
      </span>
      {!c.here && <span className="block text-sm">{t('desk.other_outlet')}</span>}
    </span>
  );
}

/** Clients with this phone number, looked up once the number is long enough and nobody is typing any more. */
export function useByPhone(phone: string, on: boolean): FoundClient[] {
  const b = useBranch();
  const [asked, setAsked] = useState('');
  const full = phone.replace(/\D/g, '').length >= 9 ? phone.trim() : '';
  useEffect(() => {
    const wait = setTimeout(() => setAsked(full), 400);
    return () => clearTimeout(wait);
  }, [full]);
  const found = useQuery({
    queryKey: ['desk-find', b.id, asked],
    queryFn: () => ask<Found>(`/v1/branches/${b.id}/desk/find`, { q: asked }),
    enabled: on && asked !== '' && asked === full,
    gcTime: 0,
  });
  return (on && asked === full && found.data?.clients) || [];
}

/** The clients who already have the number that is being written down, so nobody gets a second record. */
export function SameNumber({ matches, phone, onPick }: { matches: FoundClient[]; phone: string; onPick(c: FoundClient): void }) {
  const { t } = useI18n();
  const welcome = useWelcome(onPick);
  return (
    <div role="status" className="empty:absolute">
      {matches.length > 0 && (
        <div className="grid gap-2">
          <p className="font-bold">{t('desk.guest_known')}</p>
          {matches.map((c) => (
            <button
              key={c.id}
              type="button"
              disabled={welcome.busy}
              onClick={() => welcome.choose(c, phone)}
              className="min-h-11 rounded-lg border border-input bg-card px-4 py-2 text-left hover:bg-secondary"
            >
              <ClientLine client={c} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const CONTACT = ['whatsapp', 'phone', 'email', 'none'] as const;

/** Choose a known client or write down a new one. Similar names stay separate records. */
export function PersonPicker({
  value,
  onValue,
  contactNeeded,
  knownOnly,
  first,
}: {
  value: Person | null;
  onValue(p: Person | null): void;
  contactNeeded?: boolean;
  knownOnly?: boolean;
  /** Searched for at once. */
  first?: string;
}) {
  const { t } = useI18n();
  const f = useFind(first);
  const name = useId();
  const know = (c: FoundClient) => onValue({ kind: 'known', client: { id: c.id, name: c.name, phone: c.phone } });
  const welcome = useWelcome(know);
  const typedPhone = value?.kind === 'new' ? value.contact.phone : '';
  const matches = useByPhone(typedPhone, value?.kind === 'new');
  if (value?.kind === 'known')
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-secondary px-4 py-2">
        <p className="flex items-center gap-2 font-bold">
          <UserRound className="size-5" aria-hidden /> {value.client.name}
        </p>
        <Button variant="ghost" onClick={() => onValue(null)}>
          {t('desk.other_client')}
        </Button>
      </div>
    );
  if (value?.kind === 'new') {
    const c = value.contact;
    const set = (change: Partial<NewContact>) => onValue({ kind: 'new', contact: { ...c, ...change } });
    return (
      <fieldset aria-labelledby={name} className="grid gap-4">
        <p id={name} className="font-bold">
          {t('desk.new_client')}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('common.name')}>
            <Input autoComplete="off" required maxLength={80} value={c.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={t('common.phone')}>
            <Input type="tel" autoComplete="off" required maxLength={20} value={c.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
        </div>
        <SameNumber matches={matches} phone={typedPhone} onPick={know} />
        <div className="grid gap-2">
          <p className="font-bold">{t('desk.contact_by')}</p>
          <Choices
            layout="chips"
            label={t('desk.contact_by')}
            value={c.preference}
            onValue={(preference) => set({ preference })}
            options={CONTACT.filter((x) => !(contactNeeded && x === 'none')).map((x) => ({ value: x, label: t(`desk.contact.${x}`) }))}
          />
        </div>
        {c.preference === 'email' && (
          <Field label={t('common.email')}>
            <Input type="email" autoComplete="off" required maxLength={120} value={c.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
        )}
        <div>
          <Button variant="link" onClick={() => onValue(null)}>
            {t('desk.search_instead')}
          </Button>
        </div>
      </fieldset>
    );
  }
  const typed = f.asked.trim();
  const digits = typed.replace(/\D/g, '');
  const startNew = () => onValue({ kind: 'new', contact: { ...blankContact, ...(digits.length >= 8 ? { phone: typed } : { name: typed }) } });
  return (
    <div className="grid gap-3">
      <SearchBox q={f.q} onQ={f.setQ} onSearch={f.search} busy={f.found.isFetching} label={t('desk.client_search')} hint={t('desk.client_search_hint')} />
      {f.found.error && <Failed error={f.found.error} />}
      <div role="status" className="grid gap-2">
        {f.found.data?.clients.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={welcome.busy}
            onClick={() => welcome.choose(c, f.asked)}
            className="min-h-11 rounded-lg border border-input px-4 py-2 text-left hover:bg-secondary"
          >
            <ClientLine client={c} />
          </button>
        ))}
        {f.found.data?.clients.length === 0 && <p className="text-muted-foreground">{t('desk.client_none')}</p>}
      </div>
      {!knownOnly && (
        <div>
          <Button variant={f.found.data ? 'outline' : 'link'} onClick={startNew}>
            {t('desk.add_client')}
          </Button>
        </div>
      )}
    </div>
  );
}

export function onSubmit(run: () => void) {
  return (e: FormEvent) => {
    e.preventDefault();
    run();
  };
}
