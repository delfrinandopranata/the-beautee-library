import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ask } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { ClientVisits } from './client-visits.tsx';
import { type Selection, useClientVisits, useDeskCatalog } from './data.ts';
import { ClientLine, type Found, type FoundClient, type Person, PersonPicker, useWelcome } from './lookup.tsx';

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

/** Joins a walk-in guest to the client they already are, so nobody is written down twice, and offers last time's services. */
export function KnownGuest({
  matches,
  phone,
  person,
  onPerson,
  onAgain,
}: {
  matches: FoundClient[];
  phone: string;
  person: Person | null;
  onPerson(p: Person | null): void;
  /** Left out once services are chosen. */
  onAgain: ((s: Selection[]) => void) | undefined;
}) {
  const { t } = useI18n();
  const catalog = useDeskCatalog();
  const known = person?.kind === 'known' ? person.client.id : null;
  const visits = useClientVisits(known);
  const welcome = useWelcome((c: FoundClient) => onPerson({ kind: 'known', client: c }));
  if (known)
    return (
      <div className="grid gap-3">
        <PersonPicker knownOnly value={person} onValue={onPerson} />
        <ClientVisits query={visits} catalog={catalog.data} by={undefined} onAgain={onAgain} />
      </div>
    );
  return (
    <div role="status">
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
