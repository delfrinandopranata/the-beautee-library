import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Badge, Button, Checkbox, Empty, Facts, Field, Input, Loaded, MoneyInput, Note, Select, Sheet, Textarea } from '@/components/ui';
import { StateBadge, TimeChoices, type VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { Stars } from '../clients/stars.tsx';
import { PhoneLinks } from '../phone-links.tsx';
import { useCareAction, workKey } from './data.ts';
import { Back, Section } from './parts.tsx';

interface Case {
  id: string;
  summary: string;
  origin: string;
  state: 'open' | 'in_progress' | 'resolved';
  version: number;
  dueOn: string | null;
  at: number;
  resolvedAt: number | null;
  outcome: string;
  assigneeId: string | null;
  assignee: string | null;
  openedBy: string | null;
  resolvedBy: string | null;
  review: { rating: number; show: 'waiting' | 'published' | 'hidden' | 'private'; answered: boolean } | null;
  timeZone: string;
  visit: { id: string; code: string; starts: number; state: VisitState; client: string | null; clientId: string | null; phone: string };
  items: { id: string; title: Bilingual; staffId: string | null; staff: string | null }[];
  notes: { id: string; body: string; at: number; author: string | null }[];
  redo: { id: string; code: string; starts: number; state: VisitState } | null;
  credit: { expiresAt: number; balance: number; given: number } | null;
  people: { id: string; name: string }[];
  canCredit: boolean;
}

export default function CasePage() {
  const { caseId = '' } = useParams();
  const { t } = useI18n();
  const b = useBranch();
  const q = useQuery({ queryKey: [...workKey(b.id), 'case', caseId], queryFn: () => get<Case>(`/v1/branches/${b.id}/cases/${caseId}`), gcTime: 0 });
  return (
    <LoadedPage query={q} title={t('care.case.title')} back={<Back to="/team/cases">{t('care.case.title')}</Back>}>
      {(c) => <Detail c={c} path={`/v1/branches/${b.id}/cases/${c.id}`} back={<Back to="/team/cases">{t('care.case.title')}</Back>} />}
    </LoadedPage>
  );
}

function Detail({ c, path, back }: { c: Case; path: string; back: React.ReactNode }) {
  const { t, pick, date, time, money } = useI18n();
  const [sheet, setSheet] = useState<'redo' | 'credit' | 'resolve' | 'reopen' | null>(null);
  const [note, setNote] = useState('');
  const add = useCareAction({ onDone: () => setNote('') });
  useUnsaved(note.trim() !== '');
  const open = c.state !== 'resolved';
  const when = (at: number) => `${date(at, c.timeZone, 'medium')}, ${time(at, c.timeZone)}`;
  return (
    <>
      <PageHeader
        back={back}
        title={c.visit.client ?? t('care.no_name')}
        description={c.summary}
        actions={
          open ? (
            <Button onClick={() => setSheet('resolve')}>{t('care.case.resolve')}</Button>
          ) : (
            <Button variant="outline" onClick={() => setSheet('reopen')}>
              {t('care.case.reopen')}
            </Button>
          )
        }
      />
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="grid content-start gap-10">
          {!open && (
            <Note tone="success" title={t('care.case.resolved_on', { date: c.resolvedAt ? date(c.resolvedAt, c.timeZone, 'full') : '' })}>
              {c.outcome}
              {c.resolvedBy && <span className="block text-sm">{t('care.case.settled_by', { name: c.resolvedBy })}</span>}
            </Note>
          )}
          {c.review && (
            <Section title={t('care.case.review')}>
              <Stars rating={c.review.rating} />
              <Link className="inline-flex min-h-11 items-center justify-self-start underline underline-offset-4" to={`/team/reviews?show=${c.review.show}`}>
                {t(c.review.answered ? 'care.case.review_see' : 'care.case.review_answer')}
              </Link>
            </Section>
          )}
          <Section title={t('care.case.notes')} hint={t('care.case.notes_hint')}>
            {c.notes.length > 0 && (
              <ol className="divide-y divide-border border-y border-border">
                {c.notes.map((n) => (
                  <li key={n.id} className="py-3">
                    <p className="whitespace-pre-wrap break-words">{n.body}</p>
                    <p className="text-sm text-muted-foreground">
                      {n.author && `${n.author}, `}
                      {when(n.at)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
            <Field label={t('care.case.note_new')}>
              <Textarea maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Button
              variant="outline"
              className="justify-self-start"
              busy={add.busy}
              disabled={!note.trim()}
              onClick={() => add.run({ path: `${path}/notes`, body: { body: note.trim() } })}
            >
              {t('care.case.note_add')}
            </Button>
          </Section>
        </div>
        <div className="grid content-start gap-10">
          <Handling key={c.version} c={c} path={path} />
          <Section title={t('care.case.visit')}>
            <Facts
              items={[
                {
                  key: 'reported',
                  label: t('care.case.reported'),
                  value: c.openedBy
                    ? t('care.case.opened_by', { name: c.openedBy, date: date(c.at, c.timeZone, 'medium') })
                    : t('care.case.opened_client', { date: date(c.at, c.timeZone, 'medium') }),
                },
                ...(c.visit.clientId
                  ? [
                      {
                        key: 'client',
                        label: t('desk.client'),
                        value: (
                          <Link className="underline underline-offset-4" to={`/team/clients/${c.visit.clientId}`}>
                            {c.visit.client}
                          </Link>
                        ),
                      },
                      ...(c.visit.phone
                        ? [
                            {
                              key: 'phone',
                              label: t('common.phone'),
                              value: (
                                <span className="flex flex-wrap gap-x-5">
                                  <PhoneLinks phone={c.visit.phone} />
                                </span>
                              ),
                            },
                          ]
                        : []),
                    ]
                  : []),
                {
                  key: 'code',
                  label: t('care.visit_code'),
                  value: (
                    <Link className="underline underline-offset-4" to={`/team/calendar?visit=${c.visit.id}`}>
                      {c.visit.code}
                    </Link>
                  ),
                },
                { key: 'when', label: t('common.date'), value: when(c.visit.starts) },
                { key: 'services', label: t('care.services'), value: c.items.map((i) => pick(i.title) + (i.staff ? ` (${i.staff})` : '')).join(', ') },
              ]}
            />
          </Section>
          <Section title={t('care.case.repair')} hint={t('care.case.repair_hint')}>
            {c.redo && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <p>
                  <span className="block font-bold">{t('care.corrective')}</span>
                  <Link className="underline underline-offset-4" to={`/team/calendar?visit=${c.redo.id}`}>
                    {c.redo.code}
                  </Link>
                  , {when(c.redo.starts)}
                </p>
                <StateBadge state={c.redo.state} />
              </div>
            )}
            {open && (!c.redo || ['completed', 'cancelled', 'expired', 'no_show'].includes(c.redo.state)) && (
              <Button variant="outline" className="justify-self-start" onClick={() => setSheet('redo')}>
                {t('care.redo.action')}
              </Button>
            )}
            {c.credit ? (
              <p className="border-t border-border pt-3">
                <span className="block font-bold">{t('care.credit.given', { amount: money(c.credit.given) })}</span>
                {t('care.credit.left', { amount: money(c.credit.balance), date: date(c.credit.expiresAt, c.timeZone, 'full') })}
              </p>
            ) : (
              open &&
              c.canCredit && (
                <Button variant="outline" className="justify-self-start" onClick={() => setSheet('credit')}>
                  {t('care.credit.action')}
                </Button>
              )
            )}
          </Section>
        </div>
      </div>
      {sheet === 'redo' && <Redo c={c} path={path} onClose={() => setSheet(null)} />}
      {sheet === 'credit' && <Credit c={c} path={path} onClose={() => setSheet(null)} />}
      {sheet === 'resolve' && <Resolve c={c} path={path} onClose={() => setSheet(null)} />}
      {sheet === 'reopen' && <Reopen c={c} path={path} onClose={() => setSheet(null)} />}
    </>
  );
}

function Handling({ c, path }: { c: Case; path: string }) {
  const { t, localDate } = useI18n();
  const [assigneeId, setAssignee] = useState(c.assigneeId ?? '');
  const [dueOn, setDue] = useState(c.dueOn ?? '');
  const { session } = useSession();
  const me = session?.user?.kind === 'staff' ? session.user.id : null;
  const act = useCareAction();
  const same = assigneeId === (c.assigneeId ?? '') && dueOn === (c.dueOn ?? '');
  if (c.state === 'resolved')
    return (
      <Section title={t('care.case.handling')}>
        <Facts
          items={[
            { key: 'owner', label: t('care.case.owner'), value: c.assignee ?? t('care.case.nobody') },
            ...(c.dueOn ? [{ key: 'due', label: t('care.case.due_on'), value: localDate(c.dueOn, 'full') }] : []),
          ]}
        />
      </Section>
    );
  return (
    <Section title={t('care.case.handling')}>
      <div className="flex flex-wrap gap-2">
        <Badge tone={c.state === 'open' ? 'attention' : 'neutral'}>{t(`care.case.state.${c.state}`)}</Badge>
        {c.origin === 'review' && <Badge>{t('care.case.from_review')}</Badge>}
      </div>
      {!c.assigneeId && c.people.some((p) => p.id === me) && (
        <Button
          className="justify-self-start"
          busy={act.busy}
          onClick={() => act.run({ method: 'PATCH', path, body: { assigneeId: me, dueOn: dueOn || null, version: c.version } })}
        >
          {t('care.case.take')}
        </Button>
      )}
      <Field label={t('care.case.owner')}>
        <Select value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">{t('care.case.nobody')}</option>
          {c.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('care.case.due_on')}>
        <Input type="date" className="max-w-52" value={dueOn} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <Button
        variant="outline"
        className="justify-self-start"
        disabled={same}
        busy={act.busy}
        onClick={() => act.run({ method: 'PATCH', path, body: { assigneeId: assigneeId || null, dueOn: dueOn || null, version: c.version } })}
      >
        {t('common.save')}
      </Button>
    </Section>
  );
}

interface Times {
  timeZone: string;
  slots: { start: number; end: number }[];
  next: string[];
}

function Redo({ c, path, onClose }: { c: Case; path: string; onClose(): void }) {
  const { t, pick, localDate } = useI18n();
  const today = toLocal(Math.floor(Date.now() / 1000), c.timeZone).date;
  const [items, setItems] = useState(c.items.map((i) => i.id));
  const [date, setDate] = useState(addDays(today, 1));
  const [start, setStart] = useState<number | null>(null);
  const [anyone, setAnyone] = useState(true);
  const usual = c.items.find((i) => items.includes(i.id))?.staffId ?? null;
  const staffId = anyone ? null : usual;
  const b = useBranch();
  const q = useQuery({
    queryKey: [...workKey(b.id), 'redo', c.id, date, items, staffId],
    queryFn: () => get<Times>(`${path}/times?date=${date}&items=${items.join(',')}${staffId ? `&staffId=${staffId}` : ''}`),
    enabled: items.length > 0 && date >= today,
    staleTime: 15_000,
  });
  const act = useCareAction({ success: 'care.redo.done', refresh: [['calendar', b.id]], onDone: onClose });
  const change = (f: () => void) => {
    setStart(null);
    f();
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('care.redo.action')}
      description={t('care.redo.hint')}
      footer={
        <Button
          busy={act.busy}
          disabled={start === null || !items.length}
          onClick={() => act.run({ path: `${path}/redo`, body: { start, itemIds: items, staffId, version: c.version } })}
        >
          {t('care.redo.confirm')}
        </Button>
      }
    >
      <div className="grid gap-6">
        <fieldset>
          <legend className="font-bold">{t('care.redo.what')}</legend>
          {c.items.map((i) => (
            <Checkbox
              key={i.id}
              label={pick(i.title)}
              checked={items.includes(i.id)}
              onCheckedChange={(on) => change(() => setItems((l) => c.items.filter((x) => (x.id === i.id ? on === true : l.includes(x.id))).map((x) => x.id)))}
            />
          ))}
        </fieldset>
        {usual && (
          <Checkbox
            label={t('care.redo.same_person', { name: c.items.find((i) => i.staffId === usual)?.staff ?? '' })}
            checked={!anyone}
            onCheckedChange={(on) => change(() => setAnyone(on !== true))}
          />
        )}
        <Field label={t('common.date')}>
          <Input type="date" min={today} className="max-w-52" value={date} onChange={(e) => e.target.value && change(() => setDate(e.target.value))} />
        </Field>
        {items.length > 0 && (
          <Loaded query={q} rows={2}>
            {(d) =>
              d.slots.length ? (
                <TimeChoices label={t('common.time')} starts={d.slots.map((s) => s.start)} zone={d.timeZone} value={start} onValue={setStart} />
              ) : (
                <Empty title={t('care.redo.full')}>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {d.next.map((x) => (
                      <Button key={x} variant="outline" onClick={() => change(() => setDate(x))}>
                        {localDate(x, 'medium')}
                      </Button>
                    ))}
                  </div>
                </Empty>
              )
            }
          </Loaded>
        )}
      </div>
    </Sheet>
  );
}

function Credit({ c, path, onClose }: { c: Case; path: string; onClose(): void }) {
  const { t } = useI18n();
  const [amount, setAmount] = useState<number | null>(null);
  const act = useCareAction({ success: 'care.credit.done', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.credit.action')}
      description={t('care.credit.hint')}
      footer={
        <Button busy={act.busy} disabled={!amount} onClick={() => act.run({ path: `${path}/credit`, body: { amount, version: c.version } })}>
          {t('care.credit.confirm')}
        </Button>
      }
    >
      <Field label={t('common.amount')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
    </Sheet>
  );
}

function Resolve({ c, path, onClose }: { c: Case; path: string; onClose(): void }) {
  const { t } = useI18n();
  const [outcome, setOutcome] = useState('');
  const act = useCareAction({ success: 'care.case.closed', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.case.resolve')}
      footer={
        <Button busy={act.busy} disabled={!outcome.trim()} onClick={() => act.run({ path: `${path}/resolve`, body: { outcome: outcome.trim(), version: c.version } })}>
          {t('care.case.resolve')}
        </Button>
      }
    >
      <Field label={t('care.case.outcome')} hint={t(c.origin === 'review' ? 'care.case.outcome_hint' : 'care.case.outcome_shared')}>
        <Textarea rows={4} maxLength={1000} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function Reopen({ c, path, onClose }: { c: Case; path: string; onClose(): void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const act = useCareAction({ success: 'care.case.reopened', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.case.reopen')}
      description={t('care.case.reopen_hint')}
      footer={
        <Button busy={act.busy} disabled={!reason.trim()} onClick={() => act.run({ path: `${path}/reopen`, body: { reason: reason.trim(), version: c.version } })}>
          {t('care.case.reopen')}
        </Button>
      }
    >
      <Field label={t('care.case.reopen_why')}>
        <Textarea rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}
