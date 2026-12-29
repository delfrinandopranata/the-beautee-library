import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Button, Choices, Empty, Field, Group, Input, Loaded, TabPanel, Tabs } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List } from '../stock/parts.tsx';
import { useToday } from './data.ts';
import { type Person, PersonPicker } from './lookup.tsx';

const SHOW = ['kept', 'ended'] as const;
interface FoundItem {
  id: string;
  what: string;
  place: string;
  foundOn: string;
  by: string;
  /** Someone knows whose it is, also where the name is not for this person. */
  owned: boolean;
  client: { id: string; name: string } | null;
  state: 'kept' | 'returned' | 'gone';
  note: string;
  endedAt: number | null;
  endedBy: string | null;
}

/** Umbrellas, chargers and earrings: what clients leave behind, until it is handed back. */
export default function FoundPage() {
  const { t } = useI18n();
  const b = useBranch();
  const [params, setParams] = useSearchParams();
  const show = SHOW.find((s) => s === params.get('show')) ?? 'kept';
  const [adding, setAdding] = useState(false);
  const [owner, setOwner] = useState<FoundItem | null>(null);
  const [ending, setEnding] = useState<FoundItem | null>(null);
  const shown = useShown(50, `${b.id}:${show}`);
  const q = useQuery({
    ...longer(['found', b.id, show], shown.n),
    queryFn: () => get<{ items: FoundItem[]; more: boolean }>(`/v1/branches/${b.id}/found?show=${show}&shown=${shown.n}`),
  });
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('desk.found')}
        description={t('desk.found_lead')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t('desk.found_add')}
          </Button>
        }
      />
      <Tabs
        label={t('desk.found')}
        value={show}
        onValue={(v) => setParams({ show: v }, { replace: true, preventScrollReset: true })}
        tabs={SHOW.map((s) => ({ value: s, label: t(`desk.found_tab.${s}`) }))}
      >
        <TabPanel value={show}>
          <Loaded query={q}>
            {({ items }) =>
              items.length ? (
                <List label={t(`desk.found_tab.${show}`)}>
                  {items.map((f) => (
                    <Row key={f.id} item={f} onOwner={() => setOwner(f)} onEnd={() => setEnding(f)} />
                  ))}
                </List>
              ) : (
                <Empty title={t(`desk.found_none.${show}`)}>{show === 'kept' && t('desk.found_none_hint')}</Empty>
              )
            }
          </Loaded>
          {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
        </TabPanel>
      </Tabs>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
      {owner && <OwnerSheet item={owner} onClose={() => setOwner(null)} />}
      {ending && <EndSheet item={ending} onClose={() => setEnding(null)} />}
    </div>
  );
}

function Row({ item: f, onOwner, onEnd }: { item: FoundItem; onOwner(): void; onEnd(): void }) {
  const { t, localDate, date } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  return (
    <li className="grid gap-2 px-4 py-3">
      <div className="min-w-0 break-words">
        <p className="font-bold">{f.what}</p>
        {f.state === 'kept' && f.place && <p>{t('desk.found_at', { place: f.place })}</p>}
        <p className="text-sm text-muted-foreground">{t('desk.found_by', { date: localDate(f.foundOn, 'short'), name: f.by })}</p>
        {f.endedAt && (
          <p className="text-sm text-muted-foreground">{t(`desk.found_ended.${f.state as 'returned' | 'gone'}`, { date: date(f.endedAt, timeZone, 'short'), name: f.endedBy ?? '' })}</p>
        )}
        {f.note && <p>{f.note}</p>}
        {f.client ? (
          <p>
            {t('desk.found_of')}{' '}
            <Link to={`/team/clients/${f.client.id}`} className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">
              {f.client.name}
            </Link>
          </p>
        ) : (
          f.state === 'kept' && <p className="text-muted-foreground">{t(f.owned ? 'desk.found_owned' : 'desk.found_unknown')}</p>
        )}
      </div>
      {f.state === 'kept' && can('visits.write') && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" aria-label={t('desk.found_end_of', { what: f.what })} onClick={onEnd}>
            {t('desk.found_end')}
          </Button>
          <Button variant="outline" aria-label={t(f.owned ? 'desk.found_other_of' : 'desk.found_owner_of', { what: f.what })} onClick={onOwner}>
            {t(f.owned ? 'desk.found_other' : 'desk.found_owner')}
          </Button>
        </div>
      )}
    </li>
  );
}

const refresh = (branchId: string) => [
  ['found', branchId],
  ['handoffs', branchId],
  // The visit of a client says what waits for them.
  ['desk-visit', branchId],
];
const chosen = (p: Person | null) => (p?.kind === 'known' ? p.client.id : null);

function AddSheet({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const today = useToday();
  const [what, setWhat] = useState('');
  const [place, setPlace] = useState('');
  const [foundOn, setFoundOn] = useState(today);
  const [person, setPerson] = useState<Person | null>(null);
  const add = useAction({ refresh: refresh(b.id), success: 'desk.found_added', onDone: onClose });
  return (
    <FormSheet
      title={t('desk.found_add')}
      action={t('desk.found_save')}
      busy={add.busy}
      onClose={onClose}
      onSave={() => add.run({ path: `/v1/branches/${b.id}/found`, body: { what: what.trim(), place: place.trim(), foundOn, clientId: chosen(person) } })}
    >
      <Field label={t('desk.found_what')} hint={t('desk.found_what_hint')}>
        <Input required maxLength={120} autoComplete="off" value={what} onChange={(e) => setWhat(e.target.value)} />
      </Field>
      <Field label={t('desk.found_place')} optional>
        <Input maxLength={80} autoComplete="off" value={place} onChange={(e) => setPlace(e.target.value)} />
      </Field>
      <Field label={t('desk.found_on')}>
        <Input type="date" required min={addDays(today, -60)} max={today} value={foundOn} onChange={(e) => setFoundOn(e.target.value)} />
      </Field>
      {can('visits.write') && (
        <section aria-label={t('desk.found_owner')} className="grid gap-2 border-t border-border pt-4">
          <h3>{t('desk.found_owner')}</h3>
          <p className="text-muted-foreground">{t('desk.found_owner_hint')}</p>
          <PersonPicker knownOnly value={person} onValue={setPerson} />
        </section>
      )}
    </FormSheet>
  );
}

function OwnerSheet({ item: f, onClose }: { item: FoundItem; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [person, setPerson] = useState<Person | null>(null);
  const save = useAction({ refresh: refresh(b.id), success: 'desk.found_owner_saved', onDone: onClose });
  const set = (clientId: string | null) => save.run({ path: `/v1/branches/${b.id}/found/${f.id}/owner`, body: { clientId } });
  return (
    <FormSheet
      title={t('desk.found_owner')}
      description={f.what}
      action={t('desk.found_owner_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => set(chosen(person))}
      extra={
        f.owned && (
          <Button variant="outline" busy={save.busy} onClick={() => set(null)}>
            {t('desk.found_owner_none')}
          </Button>
        )
      }
    >
      <p className="text-muted-foreground">{t(f.owned ? 'desk.found_other_hint' : 'desk.found_owner_hint')}</p>
      <Group label={t('desk.client')} needed={!person && t('desk.found_owner_need')}>
        <PersonPicker knownOnly value={person} onValue={setPerson} />
      </Group>
    </FormSheet>
  );
}

function EndSheet({ item: f, onClose }: { item: FoundItem; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [state, setState] = useState<'returned' | 'gone' | null>(null);
  const [note, setNote] = useState('');
  const end = useAction({ refresh: refresh(b.id), success: 'desk.found_closed', onDone: onClose });
  return (
    <FormSheet
      title={t('desk.found_end')}
      description={f.what}
      action={t('common.save')}
      busy={end.busy}
      onClose={onClose}
      onSave={() => end.run({ path: `/v1/branches/${b.id}/found/${f.id}/end`, body: { state, note: note.trim() } })}
    >
      <Group label={t('desk.found_end_how')} needed={state === null && t('desk.found_end_need')}>
        <Choices
          label={t('desk.found_end_how')}
          value={state}
          onValue={setState}
          options={(['returned', 'gone'] as const).map((s) => ({ value: s, label: t(`desk.found_how.${s}`) }))}
        />
      </Group>
      <Field label={t('desk.found_note')} hint={t('desk.found_note_hint')} optional>
        <Input maxLength={200} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
