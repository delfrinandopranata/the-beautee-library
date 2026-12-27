import { ClientVisits } from './client-visits.tsx';
import { type Selection, useClientVisits, useDeskCatalog } from './data.ts';
import { type FoundClient, type Person, PersonPicker, SameNumber } from './lookup.tsx';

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
  const catalog = useDeskCatalog();
  const known = person?.kind === 'known' ? person.client.id : null;
  const visits = useClientVisits(known);
  if (known)
    return (
      <div className="grid gap-3">
        <PersonPicker knownOnly value={person} onValue={onPerson} />
        <ClientVisits query={visits} catalog={catalog.data} by={undefined} onAgain={onAgain} />
      </div>
    );
  return <SameNumber matches={matches} phone={phone} onPick={(c) => onPerson({ kind: 'known', client: c })} />;
}
