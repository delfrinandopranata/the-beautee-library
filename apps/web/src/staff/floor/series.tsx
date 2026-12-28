import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Checkbox, Choices, Field, Group, Input, Loaded, Note, Select, Sheet } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { ask, get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type Ending, later, type Selection, sameAgain, selectionReady, useDeskCatalog, useToday, type VisitDetail, visitLists } from './data.ts';

export interface Occurrence {
  index: number;
  date: string;
  start: number;
  end: number | null;
  problem: 'closed' | 'full' | 'past' | 'too_far' | null;
  reason: Bilingual | null;
  others: number[];
  was?: number | null;
}
/** The start chosen for each date, or null when the date is skipped. */
type Chosen = Record<number, number | null>;

const firstChoice = (list: readonly Occurrence[]): Chosen => Object.fromEntries(list.map((o) => [o.index, o.problem ? null : o.start]));

/** Every date with its problem. A date that does not fit takes another time that day or is skipped. */
export function OccurrenceList({ list, chosen, onChosen, skipLabel }: { list: Occurrence[]; chosen: Chosen; onChosen(c: Chosen): void; skipLabel: string }) {
  const { t, pick, localDate, time, date } = useI18n();
  const { timeZone } = useBranch();
  return (
    <ol className="border-t border-border">
      {list.map((o) => {
        const start = chosen[o.index] ?? null;
        const label = localDate(o.date);
        return (
          <li key={o.index} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2">
            <div className="min-w-0 flex-1 basis-52">
              <p className="tabular">
                <span className="font-bold">{label}</span>, {time(start ?? o.start, timeZone)}
              </p>
              {o.was && <p className="tabular text-sm text-muted-foreground">{t('desk.series_was', { date: date(o.was, timeZone, 'short'), time: time(o.was, timeZone) })}</p>}
              {o.problem && (
                <p className="text-sm font-bold text-attention">
                  {o.problem === 'closed' && o.reason ? t('desk.closed_day', { reason: pick(o.reason) }) : t(`desk.series.${o.problem}`)}
                </p>
              )}
            </div>
            {o.problem ? (
              o.others.length ? (
                <Select
                  aria-label={t('desk.series_choice', { date: label })}
                  className="w-auto"
                  value={start === null ? '' : String(start)}
                  onChange={(e) => onChosen({ ...chosen, [o.index]: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">{skipLabel}</option>
                  {o.others.map((s) => (
                    <option key={s} value={s}>
                      {time(s, timeZone)}
                    </option>
                  ))}
                </Select>
              ) : (
                <Badge tone="attention">{skipLabel}</Badge>
              )
            ) : (
              <Checkbox
                label={t('desk.series_include')}
                aria-label={t('desk.series_include_date', { date: label })}
                checked={start !== null}
                onCheckedChange={(x) => onChosen({ ...chosen, [o.index]: x === true ? o.start : null })}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

interface SeriesView {
  /** Someone else has to agree when a late visit is cancelled and no fee is due. */
  salonWaits: boolean;
  everyDays: number;
  /** How many dates can still be added. */
  room: number;
  visits: {
    id: string;
    index: number;
    code: string;
    state: VisitState;
    starts: number;
    ends: number;
    changeable: boolean;
    fee: { client: number; salon: number };
    lost: { client: number; salon: number };
  }[];
}

const clockOf = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** The repeating visit this one belongs to. Changes reach this date and later ones, never earlier ones. */
export function SeriesPanel({ seriesId, visit }: { seriesId: string; visit: VisitDetail }) {
  const visitId = visit.id;
  const { t, date, time } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const q = useQuery({ queryKey: ['series', b.id, seriesId], queryFn: () => get<SeriesView>(`/v1/branches/${b.id}/series/${seriesId}`) });
  const [dialog, setDialog] = useState<'move' | 'cancel' | 'more' | null>(null);
  return (
    <section className="grid gap-2">
      <h3>{t('desk.series')}</h3>
      <Loaded query={q} rows={2}>
        {(s) => {
          const here = s.visits.find((x) => x.id === visitId);
          const following = s.visits.filter((x) => x.changeable && x.index >= (here?.index ?? 0));
          return (
            <>
              <ol>
                {s.visits.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-0">
                    <span className={x.id === visitId ? 'tabular font-bold' : 'tabular'}>
                      {date(x.starts, b.timeZone)}, {time(x.starts, b.timeZone)}
                    </span>
                    <StateBadge state={x.state} />
                  </li>
                ))}
              </ol>
              {can('visits.write') && here && (
                <div className="flex flex-wrap gap-2">
                  {s.room > 0 && visit.client && (
                    <Button variant="outline" onClick={() => setDialog('more')}>
                      {t('desk.series_more')}
                    </Button>
                  )}
                  {following.length > 1 && (
                    <>
                      <Button variant="outline" onClick={() => setDialog('move')}>
                        {t('desk.series_move')}
                      </Button>
                      <Button variant="outline" onClick={() => setDialog('cancel')}>
                        {t('desk.series_cancel')}
                      </Button>
                    </>
                  )}
                </div>
              )}
              {dialog === 'more' && <SeriesMore seriesId={seriesId} series={s} visit={visit} onClose={() => setDialog(null)} onReload={() => q.refetch()} />}
              {here && dialog === 'move' && <SeriesMove seriesId={seriesId} from={here.index} start={here.starts} onClose={() => setDialog(null)} />}
              {here && dialog === 'cancel' && (
                <CancelTogether
                  title={t('desk.series_cancel')}
                  hint={t('desk.series_cancel_hint', { count: following.length })}
                  visits={following.map((v) => ({ ...v, label: `${date(v.starts, b.timeZone)}, ${time(v.starts, b.timeZone)}` }))}
                  salonWaits={s.salonWaits}
                  path={`/v1/branches/${b.id}/series/${seriesId}/cancel`}
                  body={{ from: here.index }}
                  onClose={() => setDialog(null)}
                  onReload={() => q.refetch()}
                />
              )}
            </>
          );
        }}
      </Loaded>
    </section>
  );
}

/** More dates after the last one, with the services of the visit that is open and the price of today. */
function SeriesMore({ seriesId, series: s, visit, onClose, onReload }: { seriesId: string; series: SeriesView; visit: VisitDetail; onClose(): void; onReload(): void }) {
  const { t } = useI18n();
  const catalog = useDeskCatalog();
  return (
    <Loaded query={catalog} rows={1}>
      {(c) => {
        const { selections, gone } = sameAgain(visit.items, c);
        const options = (list: readonly { optionIds: string[] }[]) => list.reduce((a, x) => a + x.optionIds.length, 0);
        const same = gone.length === 0 && options(selections) === options(visit.items) && selectionReady(selections, c.services);
        return same ? (
          <MoreDates seriesId={seriesId} series={s} selections={selections} onClose={onClose} onReload={onReload} />
        ) : (
          <Sheet
            open
            onOpenChange={(o) => !o && onClose()}
            side="center"
            title={t('desk.series_more')}
            footer={
              <Button asChild>
                <Link to={`/team/calendar/new?again=${visit.id}`}>{t('desk.series_more_new')}</Link>
              </Button>
            }
          >
            <Note tone="attention">{t('desk.series_more_changed')}</Note>
          </Sheet>
        );
      }}
    </Loaded>
  );
}

function MoreDates({ seriesId, series: s, selections, onClose, onReload }: { seriesId: string; series: SeriesView; selections: Selection[]; onClose(): void; onReload(): void }) {
  const { t, priceRange } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [times, setTimes] = useState(String(Math.min(3, s.room)));
  const [explained, setExplained] = useState(false);
  const after = Math.max(...s.visits.map((v) => v.index));
  // The rhythm goes on from the last date that still counts.
  const counting = s.visits.filter((v) => !['cancelled', 'expired', 'no_show'].includes(v.state));
  const last = (counting.length ? counting : s.visits).toSorted((x, y) => x.starts - y.starts).at(-1);
  const local = toLocal(last?.starts ?? 0, b.timeZone);
  const first = later(addDays(local.date, s.everyDays), addDays(today, 1));
  const dates = useDates<{ each: { total: number; totalMax: number } }>(['series', b.id, seriesId, 'more', selections, first, times], `/v1/branches/${b.id}/series/preview`, {
    selections,
    date: first,
    minute: local.minute,
    everyDays: s.everyDays,
    occurrences: Number(times),
  });
  const each = dates.query.data?.each;
  const save = useAction({ refresh: visitLists(b.id), success: 'desk.series_more_done', onDone: onClose });
  const add = () =>
    save
      .runAsync({
        path: `/v1/branches/${b.id}/series/${seriesId}/more`,
        body: {
          after,
          selections,
          occurrences: dates.agreed.map((o) => ({ index: after + 1 + o.index, start: o.start })),
          acceptTotal: each?.total,
          acceptMax: each?.totalMax,
          termsExplained: true,
        },
      })
      .catch(() => {
        onReload();
        dates.query.refetch();
      });
  return (
    <FormSheet
      side="center"
      wide
      title={t('desk.series_more')}
      description={t('desk.series_more_hint')}
      action={t('desk.book_series', { count: dates.agreed.length })}
      busy={save.busy}
      disabled={!dates.query.data}
      onClose={onClose}
      onSave={add}
    >
      <Field label={t('desk.series_more_count')}>
        <Select value={times} onChange={(e) => setTimes(e.target.value)}>
          {Array.from({ length: s.room }, (_, n) => n + 1).map((n) => (
            <option key={n} value={n}>
              {t('desk.visits_count', { count: n })}
            </option>
          ))}
        </Select>
      </Field>
      <Loaded query={dates.query} rows={3}>
        {(p) => (
          <>
            <Group label={t('desk.series_dates')} needed={!dates.agreed.length && t('desk.need_one_date')}>
              <OccurrenceList list={p.occurrences} chosen={dates.chosen} onChosen={dates.choose} skipLabel={t('desk.series_skip')} />
            </Group>
            <p className="font-bold">{t('desk.each', { price: priceRange(p.each.total, p.each.totalMax) })}</p>
          </>
        )}
      </Loaded>
      <Checkbox
        label={t('desk.terms_explained')}
        hint={t('desk.terms_explained_hint')}
        needed={!explained && t('desk.need_terms')}
        checked={explained}
        onCheckedChange={(x) => setExplained(x === true)}
      />
    </FormSheet>
  );
}

function SeriesMove({ seriesId, from, start, onClose }: { seriesId: string; from: number; start: number; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [at, setAt] = useState(() => clockOf(toLocal(start, b.timeZone).minute));
  const [days, setDays] = useState('0');
  const [reason, setReason] = useState('');
  const minute = Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
  const dates = useDates(['series', b.id, seriesId, 'preview', from, minute, days], `/v1/branches/${b.id}/series/${seriesId}/move-preview`, { from, minute, days: Number(days) });
  const { agreed } = dates;
  const save = useAction({ refresh: visitLists(b.id), success: 'desk.series_moved', onDone: onClose });
  return (
    <FormSheet
      side="center"
      wide
      title={t('desk.series_move')}
      description={t('desk.series_move_hint')}
      action={t('desk.series_move_save', { count: agreed.length })}
      busy={save.busy}
      disabled={!dates.query.data}
      onClose={onClose}
      onSave={() =>
        save.runAsync({ path: `/v1/branches/${b.id}/series/${seriesId}/move`, body: { from, occurrences: agreed, reason: reason.trim() } }).catch(() => dates.query.refetch())
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('desk.series_time')}>
          <Input type="time" required step={900} value={at} onChange={(e) => e.target.value && setAt(e.target.value)} />
        </Field>
        <Field label={t('desk.series_shift')}>
          <Select value={days} onChange={(e) => setDays(e.target.value)}>
            {[-7, -3, -2, -1, 0, 1, 2, 3, 7].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? t('desk.series_same_day') : t(d < 0 ? 'desk.series_earlier' : 'desk.series_later', { count: Math.abs(d) })}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Loaded query={dates.query} rows={3}>
        {(p) => (
          <Group label={t('desk.series_dates')} needed={!dates.agreed.length && t('desk.need_one_date')}>
            <OccurrenceList list={p.occurrences} chosen={dates.chosen} onChosen={dates.choose} skipLabel={t('desk.series_keep')} />
          </Group>
        )}
      </Loaded>
      <Field label={t('common.reason')} hint={t('desk.move_reason_hint')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Input required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

interface EndingProps {
  title: string;
  hint: string;
  visits: ({ id: string; label: ReactNode } & Ending)[];
  salonWaits: boolean;
  path: string;
  body: object;
  onClose(): void;
  onReload(): void;
}
/** Cancel several visits in one go, with every fee on screen first. */
export function CancelTogether({ title, hint, visits, salonWaits, path, body, onClose, onReload }: EndingProps) {
  const { t, money } = useI18n();
  const b = useBranch();
  const [reason, setReason] = useState<'client' | 'salon'>('client');
  const fee = visits.reduce((a, v) => a + v.fee[reason], 0);
  const waiting = salonWaits ? visits.reduce((a, v) => a + v.lost[reason], 0) : 0;
  const save = useAction({ refresh: visitLists(b.id), success: waiting ? 'desk.series_cancelled_waits' : 'desk.series_cancelled', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={title}
      description={hint}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('desk.keep_visits')}
          </Button>
          <Button variant="destructive" busy={save.busy} onClick={() => save.runAsync({ path, body: { ...body, reason, acceptFee: fee } }).catch(onReload)}>
            {t('desk.series_cancel_save', { count: visits.length })}
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        <ul className="tabular">
          {visits.map((v) => (
            <li key={v.id} className="flex justify-between gap-4 border-b border-border py-2">
              <span>{v.label}</span>
              {v.fee[reason] > 0 && <span>{money(v.fee[reason])}</span>}
            </li>
          ))}
        </ul>
        <Choices<typeof reason>
          label={t('desk.cancel_who')}
          value={reason}
          onValue={setReason}
          options={[
            { value: 'client', label: t('desk.cancel_client') },
            { value: 'salon', label: t('desk.cancel_salon') },
          ]}
        />
        <Note tone={fee || waiting ? 'attention' : 'info'} live>
          {fee > 0 && <p>{t('desk.fee', { amount: money(fee) })}</p>}
          {waiting > 0 && <p>{t('desk.salon_waits', { amount: money(waiting) })}</p>}
          {!fee && !waiting && t('desk.fee_none')}
        </Note>
      </div>
    </Sheet>
  );
}

/**
 * The dates a series would get, and which of them are chosen. The choice belongs to the answer it was made on: answers
 * can arrive in another order than they were asked, and a choice made on one must never be booked under another.
 * A preview is only as good as the moment it was made, so it is never served from an old copy.
 */
export function useDates<More = unknown>(key: readonly unknown[], path: string, body: object, enabled = true) {
  const query = useQuery({
    queryKey: key,
    queryFn: () => ask<{ occurrences: Occurrence[] } & More>(path, body),
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const list = query.data?.occurrences;
  const [made, setMade] = useState<{ list: Occurrence[] | undefined; chosen: Chosen } | null>(null);
  const chosen = made && made.list === list ? made.chosen : firstChoice(list ?? []);
  const agreed = Object.entries(chosen).flatMap(([index, s]) => (s === null ? [] : [{ index: Number(index), start: s }]));
  return { query, chosen, choose: (c: Chosen) => setMade({ list, chosen: c }), agreed };
}
