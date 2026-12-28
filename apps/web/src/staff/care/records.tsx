import { useQuery } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet, SmallForm } from '@/components/form-sheet';
import { LoadedPage } from '@/components/page';
import { Badge, Button, Choices, Empty, Facts, Field, Loaded, Note, Textarea } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { type CareNote, carePath, type History, type NoteKind, PRIVATE, useCareAction, workKey } from './data.ts';
import { Line, Lines, Section } from './parts.tsx';
import { PhotoPanel } from './photos.tsx';
import { IntakeList } from './ready.tsx';
import { usePreferences } from './work.tsx';

const KINDS: readonly NoteKind[] = ['formula', 'outcome', 'note'];

/** Private records of one client, opened from a visit or with temporary access. */
export function Records({ clientId, visitId, page }: { clientId: string; visitId: string | null; page?: boolean }) {
  const { t } = useI18n();
  const b = useBranch();
  const shown = useShown(50, clientId);
  const q = useQuery({
    ...longer([...workKey(b.id), 'private', 'history', clientId], shown.n),
    queryFn: () => get<History>(`/v1/branches/${b.id}/care/clients/${clientId}/history?shown=${shown.n}`),
    ...PRIVATE,
  });
  const show = (h: History) => <Pages h={h} visitId={visitId} page={page ?? false} more={<More more={h.more} shown={shown} busy={q.isPlaceholderData} />} />;
  if (!page) return <Loaded query={q}>{show}</Loaded>;
  return (
    <LoadedPage query={q} title={t('care.records.title')}>
      {show}
    </LoadedPage>
  );
}

export default function ClientRecordsPage() {
  const { clientId = '' } = useParams();
  return <Records clientId={clientId} visitId={null} page />;
}

function Pages({ h, visitId, page, more }: { h: History; visitId: string | null; page: boolean; more: ReactNode }) {
  const { t, pick, date } = useI18n();
  const b = useBranch();
  const preferences = usePreferences(h.preferences);
  // The visit that is going on is no past visit yet.
  const past = h.visits.filter((v) => v.id !== visitId || v.state !== 'in_service');
  return (
    <>
      {page && <PageHeader title={h.client ?? t('care.no_name')} description={t('care.records.title')} />}
      <div className="grid gap-10">
        <p className="flex items-start gap-2 text-muted-foreground">
          <LockKeyhole className="mt-0.5 size-5 shrink-0" aria-hidden />
          {t(h.via === 'grant' ? 'care.records.by_grant' : 'care.records.privacy')}
        </p>
        {h.canWrite && visitId && <Write visitId={visitId} />}
        <Section title={t('care.notes.title')}>
          {h.notes.length === 0 ? (
            <Empty title={t('care.notes.empty')}>{h.canWrite ? t('care.notes.empty_hint') : null}</Empty>
          ) : (
            <Lines label={t('care.notes.title')}>
              {h.notes.map((n) => (
                <NoteLine key={n.id} note={n} canWrite={h.canWrite} zone={h.visits.find((v) => v.id === n.visitId)?.timeZone ?? b.timeZone} />
              ))}
            </Lines>
          )}
        </Section>
        {preferences.length > 0 && (
          <Section title={t('care.preferences')}>
            <Facts items={preferences.map((p) => ({ key: p.key, label: p.label, value: p.value }))} />
          </Section>
        )}
        {h.intakes.length > 0 && (
          <Section title={t('care.answers.title')}>
            {h.intakes.map((i) => (
              <details key={i.id} className="rounded-xl border border-border bg-card">
                <summary className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="font-bold">
                    {pick(i.title)}, {date(i.submittedAt, b.timeZone, 'medium')}
                  </span>
                  <Badge tone={i.review === 'deferred' ? 'destructive' : i.review === 'pending' ? 'attention' : 'neutral'}>{t(`care.answers.${i.review}`)}</Badge>
                </summary>
                <div className="grid gap-4 border-t border-border px-4 py-4">
                  <IntakeList intake={i} />
                  {i.reviewedAt && (
                    <p className="text-muted-foreground">
                      {t('care.answers.by', { name: i.reviewer ?? '', date: date(i.reviewedAt, b.timeZone, 'medium') })} {i.reviewNote}
                    </p>
                  )}
                </div>
              </details>
            ))}
          </Section>
        )}
        <Section title={t('care.visits.title')}>
          {past.length === 0 ? (
            <p className="text-muted-foreground">{t('care.visits.empty')}</p>
          ) : (
            <Lines label={t('care.visits.title')}>
              {past.map((v) => (
                <Line
                  key={v.id}
                  title={pick({ id: v.titleId, en: v.titleEn })}
                  detail={
                    <>
                      <p>
                        {date(v.starts, v.timeZone, 'full')}, {v.outlet}
                        {v.staff && `, ${v.staff}`}
                        {v.minutes !== null && `, ${t('common.minutes', { n: v.minutes })}`}
                      </p>
                      <Used products={h.products.filter((p) => p.visitId === v.id)} />
                    </>
                  }
                  end={
                    <>
                      {v.correctiveOf && <Badge>{t('care.corrective')}</Badge>}
                      {v.state === 'in_service' && <StateBadge state={v.state} />}
                    </>
                  }
                />
              ))}
            </Lines>
          )}
          {more}
        </Section>
        {page && <PhotoPanel clientId={h.clientId} visitId={null} allowed={null} />}
      </div>
    </>
  );
}

function Used({ products }: { products: History['products'] }) {
  const { t, number } = useI18n();
  if (!products.length) return null;
  return <p>{t('care.visits.products', { list: products.map((p) => `${p.product} ${number(p.qty)} ${p.unit} (${p.lot})`).join(', ') })}</p>;
}

function Write({ visitId }: { visitId: string }) {
  const { t } = useI18n();
  const b = useBranch();
  const [kind, setKind] = useState<NoteKind>('formula');
  const [body, setBody] = useState('');
  const act = useCareAction({ onDone: () => setBody('') });
  useUnsaved(body.trim() !== '');
  return (
    <Section title={t('care.notes.write')}>
      <Choices<NoteKind> layout="chips" label={t('care.notes.kind')} value={kind} onValue={setKind} options={KINDS.map((k) => ({ value: k, label: t(`care.notes.${k}`) }))} />
      <SmallForm className="grid gap-3" onSave={() => act.run({ path: `${carePath(b.id, visitId)}/notes`, body: { kind, body: body.trim() } })}>
        <Field label={t(`care.notes.${kind}`)} hint={t(`care.notes.${kind}_hint`)} needed={!body.trim() && t('common.wrong.missing')}>
          <Textarea rows={4} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <Button type="submit" className="justify-self-start" busy={act.busy}>
          {t('care.notes.save')}
        </Button>
      </SmallForm>
    </Section>
  );
}

function NoteLine({ note: n, canWrite, zone }: { note: CareNote; canWrite: boolean; zone: string }) {
  const { t, date, time } = useI18n();
  const [editing, setEditing] = useState(false);
  const when = (at: number) => `${date(at, zone, 'full')}, ${time(at, zone)}`;
  return (
    <Line
      title={t(`care.notes.${n.kind}`)}
      detail={`${n.author ?? t('common.none')}, ${when(n.at)}`}
      end={
        canWrite && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            {t('care.notes.correct')}
          </Button>
        )
      }
    >
      <p className="max-w-prose whitespace-pre-wrap break-words">{n.body}</p>
      {n.earlier.length > 0 && (
        <details>
          <summary className="inline-flex min-h-11 items-center underline underline-offset-4">{t('care.notes.earlier', { n: n.earlier.length })}</summary>
          {n.reason && <p>{t('care.notes.because', { reason: n.reason })}</p>}
          <ol className="mt-2 grid gap-3 border-l-2 border-border pl-4">
            {n.earlier.map((e) => (
              <li key={e.number}>
                <p className="text-sm text-muted-foreground">
                  {e.author ?? t('common.none')}, {when(e.at)}
                </p>
                <p className="whitespace-pre-wrap break-words">{e.body}</p>
                {e.reason && <p className="text-sm">{t('care.notes.because', { reason: e.reason })}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {editing && <Correct note={n} onClose={() => setEditing(false)} />}
    </Line>
  );
}

function Correct({ note: n, onClose }: { note: CareNote; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [body, setBody] = useState(n.body);
  const [reason, setReason] = useState('');
  const act = useCareAction({ onDone: onClose });
  return (
    <FormSheet
      title={t('care.notes.correct')}
      action={t('care.notes.save_correction')}
      busy={act.busy}
      disabled={body.trim() === n.body}
      onClose={onClose}
      onSave={() => act.run({ path: `/v1/branches/${b.id}/care/notes/${n.id}/correct`, body: { number: n.number, body: body.trim(), reason: reason.trim() } })}
    >
      <Note>{t('care.notes.correct_hint')}</Note>
      <Field label={t(`care.notes.${n.kind}`)} needed={!body.trim() && t('common.wrong.missing')}>
        <Textarea rows={6} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <Field label={t('common.reason')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Textarea rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
