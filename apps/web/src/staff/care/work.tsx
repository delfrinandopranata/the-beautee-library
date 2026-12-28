import { useQueryClient } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { CircleAlert, TabletSmartphone, UserRoundCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing } from '@/components/page';
import { Badge, Button, Facts, Field, Note, Select, TabPanel, Tabs, Textarea } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { ApiFailure } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { carePath, useCareAction, useWork, type Work, workKey } from './data.ts';
import { Handoff } from './handoff.tsx';
import { OfferPanel } from './offers.tsx';
import { Back, Section } from './parts.tsx';
import { PhotoPanel } from './photos.tsx';
import { ReadyPanel } from './ready.tsx';
import { Records } from './records.tsx';
import { StageBoard } from './stages.tsx';

export default function WorkPage() {
  const { visitId = '' } = useParams();
  const { t } = useI18n();
  const { can } = useSession();
  const q = useWork(visitId);
  // A visit that was handed on also disappears from a screen that is already open.
  if (q.error instanceof ApiFailure && (q.error.status === 403 || q.error.status === 404))
    return (
      <Missing
        title={t('care.gone')}
        action={
          can('visits.own') && (
            <Button asChild variant="outline">
              <Link to="/team/my-day">{t('care.day.title')}</Link>
            </Button>
          )
        }
      >
        {t('care.gone_hint')}
      </Missing>
    );
  return (
    <LoadedPage query={q} title={t('care.day.title')}>
      {(w) => <Screen key={w.id} w={w} receivedAt={q.dataUpdatedAt} />}
    </LoadedPage>
  );
}

function Screen({ w, receivedAt }: { w: Work; receivedAt: number }) {
  const { t, time, date } = useI18n();
  const { can } = useSession();
  const b = useBranch();
  const queries = useQueryClient();
  const [tab, setTab] = useState('work');
  const day = toLocal(w.starts, w.timeZone).date;
  const today = toLocal(w.now, w.timeZone).date;
  const photos = w.privateOpen && w.photos.state === 'on';
  const open = ['confirmed', 'arrived', 'in_service'].includes(w.state);
  const panel = (
    <div className="grid gap-10">
      <About w={w} />
      {(w.state === 'confirmed' || w.state === 'arrived' || w.checks.some((c) => c.status !== 'ok')) && w.checks.length > 0 && <ReadyPanel w={w} />}
      <StageBoard w={w} receivedAt={receivedAt} />
      {(w.state === 'arrived' || w.state === 'in_service' || w.changes.length > 0) && <OfferPanel w={w} />}
      {w.state === 'completed' && <Afterwards w={w} />}
      {(w.state === 'in_service' || w.state === 'completed') && (
        <Button asChild variant="outline" className="justify-self-start">
          <Link to={`/team/usage/${w.id}`}>{t('stock.usage')}</Link>
        </Button>
      )}
    </div>
  );
  return (
    <>
      <PageHeader
        back={can('visits.own') ? <Back to={day === today ? '/team/my-day' : `/team/my-day?date=${day}`}>{t('care.day.title')}</Back> : undefined}
        title={w.client ?? t('care.no_name')}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="tabular">
              {date(w.starts, w.timeZone)}, {time(w.starts, w.timeZone)}–{time(w.ends, w.timeZone)}
            </span>
            <StateBadge state={w.state} />
            {w.correctiveOf && <Badge>{t('care.corrective')}</Badge>}
          </span>
        }
        actions={
          open && (
            <>
              <Handoff w={w} />
              <Button asChild variant="outline">
                <Link to={`/team/care/${w.id}/client`} onClick={() => queries.removeQueries({ queryKey: [...workKey(b.id), 'private'] })}>
                  <TabletSmartphone aria-hidden /> {t('care.client.give')}
                </Link>
              </Button>
            </>
          )
        }
      />
      {!w.mine && w.supervisor && (
        <Note className="mb-6">{t('care.supervising', { names: [...new Set(w.items.map((i) => i.staff).filter(Boolean))].join(', ') || t('common.none') })}</Note>
      )}
      {w.privateOpen && w.clientId ? (
        <Tabs
          label={t('care.tabs')}
          value={tab}
          onValue={setTab}
          tabs={[
            { value: 'work', label: t('care.tab.work') },
            { value: 'records', label: t('care.tab.records') },
            ...(photos ? [{ value: 'photos', label: t('care.tab.photos') }] : []),
          ]}
        >
          <TabPanel value="work">{panel}</TabPanel>
          <TabPanel value="records" keep>
            <Records clientId={w.clientId} visitId={w.state === 'confirmed' ? null : w.id} />
          </TabPanel>
          {photos && (
            <TabPanel value="photos">
              <PhotoPanel clientId={w.clientId} visitId={w.id} allowed={w.photos.allowed} />
            </TabPanel>
          )}
        </Tabs>
      ) : (
        panel
      )}
    </>
  );
}

const PREFERENCES = ['products', 'communication', 'accessibility', 'quiet', 'other'] as const;
/** What the client told the salon about how they like to be looked after. */
export function usePreferences(list: readonly { key: string; value: string }[]) {
  const { t } = useI18n();
  return PREFERENCES.flatMap((key) => {
    const value = list.find((p) => p.key === key)?.value;
    return value ? [{ key, label: t(`care.preference.${key}`), value: key === 'quiet' ? t('common.yes') : value }] : [];
  });
}

function About({ w }: { w: Work }) {
  const { t, pick, time } = useI18n();
  const preferences = usePreferences(w.preferences);
  const last = w.handoffs.at(-1);
  return (
    <div className="grid gap-4">
      <Facts
        items={[
          { key: 'services', label: t('care.services'), value: w.items.map((i) => pick(i.title) + (w.items.length > 1 && i.staff ? ` (${i.staff})` : '')).join(', ') },
          ...(w.units.length ? [{ key: 'units', label: t('care.units'), value: w.units.map((u) => u.name).join(', ') }] : []),
          ...(w.nextAt ? [{ key: 'next', label: t('care.next_guest'), value: <span className="tabular">{time(w.nextAt, w.timeZone)}</span> }] : []),
          ...preferences.map((p) => ({ key: p.key, label: p.label, value: p.value })),
          ...(w.requestNote ? [{ key: 'note', label: t('care.request_label'), value: w.requestNote }] : []),
        ]}
      />
      {w.units
        .filter((u) => u.waiting || u.condition === 'fault')
        .map((u) => (
          <Note
            key={u.id}
            tone="attention"
            action={
              <Button asChild variant="outline">
                <Link to="/team/resets">{t('care.reset.open')}</Link>
              </Button>
            }
          >
            {t(u.condition === 'fault' ? 'care.unit_broken' : 'care.unit_waiting', { unit: u.name })}
          </Note>
        ))}
      {last && <Note title={t('care.handover_line', { from: last.fromName ?? t('common.none'), to: last.toName })}>{last.note || t('care.handover_no_note')}</Note>}
      {w.overrides[0] && (
        <p className="flex items-start gap-2 text-attention">
          <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
          {t('care.override.line', { name: w.overrides[0].person ?? '', reason: w.overrides[0].reason })}
        </p>
      )}
    </div>
  );
}

/** A few words of the practitioner's own, for this client. */
function HomeNote({ w }: { w: Work }) {
  const { t } = useI18n();
  const b = useBranch();
  const [note, setNote] = useState(w.homeNote);
  /** The saved text that the writer started from. */
  const [was, setWas] = useState(w.homeNote);
  const [seen, setSeen] = useState(w.homeNote);
  const act = useCareAction<{ homeNote: string }>({
    success: 'care.after.note_saved',
    onDone: (saved) => {
      setNote(saved.homeNote);
      setWas(saved.homeNote);
    },
  });
  const changed = note.trim() !== was;
  // A colleague's words appear by themselves while nobody is typing here.
  if (!changed && !act.busy && w.homeNote !== was && seen !== w.homeNote) {
    setSeen(w.homeNote);
    setNote(w.homeNote);
    setWas(w.homeNote);
  }
  useUnsaved(changed);
  return (
    <div className="grid gap-3">
      <Field label={t('care.after.note')} optional hint={t('care.after.note_hint')}>
        <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Button
        className="justify-self-start"
        variant="outline"
        busy={act.busy}
        disabled={!changed}
        onClick={() => act.run({ path: `${carePath(b.id, w.id)}/home-note`, body: { note: note.trim(), was } })}
      >
        {t('care.after.note_save')}
      </Button>
    </div>
  );
}

const WEEKS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 26] as const;

/** When the practitioner wants to see this client again. Reception and the client start from that day. */
function ComeBack({ w }: { w: Work }) {
  const { t } = useI18n();
  const b = useBranch();
  const act = useCareAction();
  const [chosen, setChosen] = useState<number | null>(null);
  // The choice shows at once. An error puts back what was saved.
  const days = act.busy && chosen !== null ? chosen : (w.returnDays ?? 0);
  return (
    <Field label={t('care.return.label')} hint={t('care.return.hint')}>
      <Select
        className="sm:max-w-72"
        value={days}
        onChange={(e) => {
          const next = Number(e.target.value);
          setChosen(next);
          act.run({ path: `${carePath(b.id, w.id)}/return`, body: { days: next || null } });
        }}
      >
        <option value={0}>{t('care.return.usual')}</option>
        {WEEKS.map((n) => (
          <option key={n} value={n * 7}>
            {t('desk.weeks', { n })}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function Afterwards({ w }: { w: Work }) {
  const { t, pick, date } = useI18n();
  const items = w.aftercare.filter((a) => pick(a.text) || a.rebook);
  return (
    <Section title={t('care.after.title')} hint={t('care.after.sent')}>
      {w.privateOpen && w.clientId ? <HomeNote w={w} /> : w.homeNote && <Note title={t('care.after.from_team')}>{w.homeNote}</Note>}
      {w.privateOpen && w.clientId && <ComeBack w={w} />}
      {items.length === 0 && <p className="text-muted-foreground">{t('care.after.none')}</p>}
      {items.map((a) => (
        <div key={a.itemId} className="grid gap-1 border-t border-border pt-3">
          <h3>{pick(a.title)}</h3>
          {pick(a.text) && <p className="max-w-prose whitespace-pre-line">{pick(a.text)}</p>}
          {a.rebook && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <UserRoundCheck className="size-5 shrink-0" aria-hidden />
              {t('care.after.return', { from: date(a.rebook.from, w.timeZone, 'short'), to: date(a.rebook.to, w.timeZone, 'short') })}
            </p>
          )}
        </div>
      ))}
    </Section>
  );
}
