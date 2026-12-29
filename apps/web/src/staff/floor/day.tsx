import { dayBounds, toLocal } from '@tbl/domain';
import { ClockAlert, Plus, TriangleAlert } from 'lucide-react';
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { STATE_ICON } from '@/components/visits';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import type { Filters } from './calendar.tsx';
import { type Block, type Calendar, type CalendarVisit, hoursOn, isPlace } from './data.ts';
import type { Wish } from './visit-drawer.tsx';

const PPM = 1.25;
const LANE = 164;
const GUTTER = 56;
const SNAP = 15 * 60;

const TONE: Record<string, string> = {
  held: 'border-dashed border-attention bg-attention-soft text-attention',
  confirmed: 'border-primary bg-secondary text-secondary-foreground',
  arrived: 'border-success bg-success-soft text-success',
  in_service: 'border-primary bg-primary text-primary-foreground',
  completed: 'border-input bg-card text-muted-foreground',
};

interface Piece {
  key: string;
  visit: CalendarVisit;
  lane: string;
  starts: number;
  ends: number;
  /** Place next to other work in the lane at the same time: a visit that ended early and the guest who came after it. */
  column: number;
  columns: number;
}

/** Cards that overlap share the width of the lane, so none covers another. */
function sideBySide(list: Piece[]): Piece[] {
  const lanes = new Map<string, Piece[]>();
  for (const p of list) lanes.set(p.lane, [...(lanes.get(p.lane) ?? []), p]);
  for (const lane of lanes.values()) {
    let group: Piece[] = [];
    let until = 0;
    const close = () => {
      const columns = Math.max(0, ...group.map((p) => p.column + 1));
      for (const p of group) p.columns = columns;
      group = [];
    };
    for (const p of lane) {
      if (p.starts >= until) close();
      const taken = new Set(group.filter((o) => o.ends > p.starts).map((o) => o.column));
      while (taken.has(p.column)) p.column++;
      group.push(p);
      until = Math.max(until, p.ends);
    }
    close();
  }
  return list;
}

/** Stages that follow on without a gap are one block of work in a lane. */
function pieces(c: Calendar, visits: readonly CalendarVisit[]): Piece[] {
  const shown = new Map(visits.map((v) => [v.id, v]));
  const out: Piece[] = [];
  const sorted = [...c.claims].sort((a, b) => a.visitId.localeCompare(b.visitId) || a.resourceId.localeCompare(b.resourceId) || a.starts - b.starts);
  for (const x of sorted) {
    const visit = shown.get(x.visitId);
    if (!visit) continue;
    const last = out.at(-1);
    if (last && last.visit === visit && last.lane === x.resourceId && x.starts <= last.ends) last.ends = Math.max(last.ends, x.ends);
    else out.push({ key: `${x.visitId}:${x.resourceId}:${x.starts}`, visit, lane: x.resourceId, starts: x.starts, ends: x.ends, column: 0, columns: 1 });
  }
  // Reading and Tab order follow the clock.
  return sideBySide(out.sort((a, b) => a.starts - b.starts));
}

interface Drag {
  piece: Piece;
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/** A free time of one person, where a new visit can start. */
export interface Spot {
  staffId: string;
  start: number;
}

export function DayGrid({
  calendar: c,
  visits,
  date,
  filters,
  onVisit,
  onBlock,
  onDrop,
  onFree,
}: {
  calendar: Calendar;
  visits: readonly CalendarVisit[];
  date: string;
  filters: Filters;
  onVisit(id: string): void;
  onBlock(b: Block): void;
  onDrop?: (visitId: string, to: Wish) => void;
  onFree?: (at: Spot) => void;
}) {
  const { t, time, pick } = useI18n();
  const { timeZone } = useBranch();
  const box = useRef<HTMLElement>(null);
  const day = dayBounds(date, timeZone);
  const { open } = hoursOn(c, date);
  const list = useMemo(() => pieces(c, visits), [c, visits]);
  const blocks = c.blocks.filter((b) => b.starts < day.end && b.ends > day.start);
  // People first, then places.
  const lanes = [
    ...c.lanes.filter((l) => l.kind === 'person' && (!filters.staff || l.id === filters.staff)),
    ...c.lanes.filter((l) => isPlace(l) && (!filters.unit || l.id === filters.unit)),
  ];
  const minute = (at: number) => Math.max(0, Math.min(1440, (at - day.start) / 60));
  const edges = [...open.flatMap((h) => [h.opens, h.closes]), ...list.flatMap((p) => [minute(p.starts), minute(p.ends)])];
  const first = Math.floor((edges.length ? Math.min(...edges) : 540) / 60) * 60;
  const last = Math.max(first + 240, Math.ceil((edges.length ? Math.max(...edges) : 1080) / 60) * 60);
  const y = (at: number) => (minute(at) - first) * PPM;
  const now = useNow();
  const today = toLocal(now, timeZone).date === date;
  const [drag, setDrag] = useState<Drag | null>(null);
  const moved = useRef(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const touch = useRef(false);

  // Open at the current time today, or at the first visit on another day.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another day is shown
  useEffect(() => {
    const at = today ? now : list[0]?.starts;
    if (box.current && at) box.current.scrollTop = Math.max(0, y(at) - 120);
  }, [date]);
  useEffect(() => {
    if (!drag) return;
    const cancel = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(null);
    addEventListener('keydown', cancel);
    return () => removeEventListener('keydown', cancel);
  }, [drag]);

  const target = (d: Drag) => {
    const lane = lanes[Math.max(0, Math.min(lanes.length - 1, lanes.findIndex((l) => l.id === d.piece.lane) + Math.round(d.dx / LANE)))];
    const shift = Math.round((d.dy / PPM) * 60);
    return { lane, start: Math.round((d.piece.visit.starts + shift) / SNAP) * SNAP };
  };
  const grab = (e: PointerEvent<HTMLButtonElement>, piece: Piece) => {
    moved.current = false;
    // On touch screens a swipe scrolls the schedule. Moving is done from the visit itself.
    if (!onDrop || e.pointerType === 'touch' || e.button !== 0 || piece.visit.state !== 'confirmed') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ piece, x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
  };
  const slide = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved.current = true;
    if (moved.current) setDrag({ ...drag, dx, dy });
  };
  const drop = () => {
    if (!drag) return;
    const to = target(drag);
    setDrag(null);
    const same = to.start === drag.piece.visit.starts && to.lane?.id === drag.piece.lane;
    if (!moved.current || same || !to.lane) return;
    const other = to.lane.id !== drag.piece.lane;
    onDrop?.(drag.piece.visit.id, {
      start: to.start,
      ...(other && to.lane.kind === 'person'
        ? { staffId: to.lane.id, fromStaffId: c.lanes.find((l) => l.id === drag.piece.lane)?.kind === 'person' ? drag.piece.lane : null }
        : {}),
      ...(other && to.lane.kind !== 'person' ? { unitId: to.lane.id } : {}),
    });
  };

  /** Where the pointer is, if a visit can still start there. Places are left out, since a visit is given its place by the app. */
  const freeAt = (e: MouseEvent<HTMLElement>, lane: (typeof lanes)[number]): Spot | null => {
    const minutes = first + (e.clientY - e.currentTarget.getBoundingClientRect().top) / PPM;
    const start = day.start + Math.floor((minutes * 60) / SNAP) * SNAP;
    const busy = (x: { starts: number; ends: number }) => x.starts < start + SNAP && x.ends > start;
    if (start < now || list.some((p) => p.lane === lane.id && busy(p)) || blocks.some((b) => b.resourceId === lane.id && busy(b))) return null;
    return { staffId: lane.id, start };
  };
  const press = (to: Spot | null) => {
    // Without a pointer that hovers, the first tap shows the time and the second one takes it.
    if (to && (!touch.current || (spot?.staffId === to.staffId && spot.start === to.start))) onFree?.(to);
    else setSpot(to);
  };

  if (!lanes.length) return <p className="text-muted-foreground">{t('desk.no_lanes')}</p>;
  const height = (last - first) * PPM;
  const ghost = drag && moved.current ? target(drag) : null;
  return (
    <>
      {(onFree || onDrop) && (
        <p className="mb-2 text-sm text-muted-foreground">
          {onFree && day.end > now && t('desk.free_hint')} {onDrop && <span className="hidden lg:inline">{t('desk.drag_hint')}</span>}
        </p>
      )}
      <section
        ref={box}
        aria-label={t('desk.schedule')}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
        tabIndex={0}
        className="relative max-h-[calc(100dvh-10rem)] overflow-auto overscroll-x-contain rounded-xl border border-border bg-card"
      >
        <div style={{ width: GUTTER + lanes.length * LANE }} className="relative">
          <div className="sticky top-0 z-20 flex border-b border-border bg-card">
            <div style={{ width: GUTTER }} className="sticky left-0 z-10 shrink-0 bg-card" />
            {lanes.map((l) => (
              <div key={l.id} style={{ width: LANE }} className="shrink-0 border-l border-border px-3 py-2">
                <p className="truncate font-bold">{l.name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {l.condition === 'ready' || l.kind === 'person' ? t(`desk.kind.${l.kind}` as 'desk.kind.person') : t('desk.not_ready')}
                </p>
              </div>
            ))}
          </div>
          <div className="relative" style={{ height }}>
            {Array.from({ length: (last - first) / 60 }, (_, i) => first + i * 60).map((m) => (
              <div key={m} style={{ top: (m - first) * PPM, height: 60 * PPM }} className="absolute inset-x-0 flex border-b border-border">
                <span style={{ width: GUTTER }} className="tabular sticky left-0 z-10 shrink-0 bg-card pr-2 pt-1 text-right text-sm text-muted-foreground">
                  {`${String(m / 60).padStart(2, '0')}:00`}
                </span>
              </div>
            ))}
            {lanes.map((l, n) => {
              const style = { left: GUTTER + n * LANE, width: LANE, height };
              if (!onFree || l.kind !== 'person') return <div key={l.id} style={style} className="absolute top-0 border-l border-border" />;
              return (
                // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: a shortcut for a pointer. The New visit button does the same by keyboard
                <div
                  key={l.id}
                  data-lane={l.id}
                  style={style}
                  className={cn('absolute top-0 border-l border-border', spot?.staffId === l.id && 'cursor-pointer')}
                  onPointerDown={(e) => {
                    touch.current = e.pointerType === 'touch';
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerType === 'touch') return;
                    const at = freeAt(e, l);
                    if (at?.start !== spot?.start || at?.staffId !== spot?.staffId) setSpot(at);
                  }}
                  onPointerLeave={(e) => e.pointerType !== 'touch' && setSpot(null)}
                  onClick={(e) => press(freeAt(e, l))}
                />
              );
            })}
            {closedParts(open, first, last).map((p) => (
              <div key={p.from} aria-hidden style={{ left: GUTTER, right: 0, top: (p.from - first) * PPM, height: (p.to - p.from) * PPM }} className="absolute bg-muted/60" />
            ))}
            {blocks.map((b) => {
              const n = lanes.findIndex((l) => l.id === b.resourceId);
              if (n < 0) return null;
              const top = y(b.starts);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onBlock(b)}
                  style={{ left: GUTTER + n * LANE + 3, width: LANE - 7, top, height: Math.max(24, y(b.ends) - top) }}
                  className="absolute flex items-start overflow-hidden rounded-md border border-input bg-[repeating-linear-gradient(135deg,var(--muted)_0_8px,var(--card)_8px_16px)] p-1 text-left text-sm"
                >
                  <span className="rounded-sm bg-card px-1 font-bold">{t(`desk.block.${b.kind}`)}</span>
                </button>
              );
            })}
            {list.map((p) => {
              const n = lanes.findIndex((l) => l.id === p.lane);
              if (n < 0) return null;
              const Icon = STATE_ICON[p.visit.state];
              const items = c.items.filter((i) => i.visitId === p.visit.id);
              const own = items.filter((i) => i.staffId === p.lane);
              const title = (own.length ? own : items).map((i) => pick({ id: i.titleId, en: i.titleEn })).join(', ');
              const minutes = (p.ends - p.starts) / 60;
              const lifted = drag?.piece === p && moved.current;
              return (
                <button
                  key={p.key}
                  type="button"
                  data-visit={p.visit.code}
                  onPointerDown={(e) => grab(e, p)}
                  onPointerMove={slide}
                  onPointerUp={drop}
                  onPointerCancel={() => setDrag(null)}
                  onClick={() => {
                    if (!moved.current) onVisit(p.visit.id);
                    moved.current = false;
                  }}
                  style={{
                    left: GUTTER + n * LANE + 3 + (p.column * (LANE - 4)) / p.columns,
                    width: (LANE - 4) / p.columns - 3,
                    top: y(p.starts) + 1,
                    height: Math.max(26, y(p.ends) - y(p.starts) - 2),
                  }}
                  className={cn(
                    'absolute flex flex-col overflow-hidden rounded-md border-l-4 border-y border-r px-2 py-0.5 text-left text-sm leading-snug select-none',
                    TONE[p.visit.state],
                    lifted && 'opacity-40',
                  )}
                >
                  <span className="flex w-full items-center gap-1 font-bold">
                    {p.visit.attention ? <TriangleAlert className="size-4 shrink-0" aria-label={t('desk.needs_attention')} /> : <Icon className="size-4 shrink-0" aria-hidden />}
                    {p.visit.expectedAt && <ClockAlert className="size-4 shrink-0" aria-hidden />}
                    <span className="truncate">{p.visit.client ?? p.visit.code}</span>
                  </span>
                  <span className={cn('tabular w-full truncate', minutes < 35 && 'sr-only')}>
                    {time(p.starts, timeZone)}–{time(p.ends, timeZone)}
                  </span>
                  <span className={cn('w-full truncate', minutes < 52 && 'sr-only')}>{title}</span>
                  {p.visit.expectedAt && (
                    <span className={cn('w-full truncate font-bold', minutes < 70 && 'sr-only')}>{t('desk.expected_at', { time: time(p.visit.expectedAt, timeZone) })}</span>
                  )}
                  {p.visit.comingAt && !p.visit.expectedAt && <span className={cn('w-full truncate', minutes < 70 && 'sr-only')}>{t('desk.coming')}</span>}
                  <span className="sr-only">{t(`visit.state.${p.visit.state}`)}</span>
                </button>
              );
            })}
            {spot && !drag && spot.start >= day.start && spot.start < day.end && lanes.some((l) => l.id === spot.staffId) && (
              <div
                aria-hidden
                data-spot
                style={{ left: GUTTER + lanes.findIndex((l) => l.id === spot.staffId) * LANE + 3, width: LANE - 7, top: y(spot.start) + 1, height: 28 }}
                className="tabular pointer-events-none absolute z-10 flex items-center gap-1 rounded-md border-2 border-dashed border-primary bg-card px-2 text-sm font-bold"
              >
                <Plus className="size-4 shrink-0" /> {time(spot.start, timeZone)}
              </div>
            )}
            {ghost && drag && (
              <div
                aria-hidden
                style={{
                  left: GUTTER + lanes.findIndex((l) => l.id === ghost.lane?.id) * LANE + 3,
                  width: LANE - 7,
                  top: y(drag.piece.starts + ghost.start - drag.piece.visit.starts),
                  height: Math.max(26, (drag.piece.ends - drag.piece.starts) / 60) * PPM,
                }}
                className="pointer-events-none absolute z-10 rounded-md border-2 border-dashed border-primary bg-card/90 px-2 py-1 text-sm font-bold"
              >
                {time(ghost.start, timeZone)}
              </div>
            )}
            {today && minute(now) >= first && minute(now) <= last && (
              <div aria-hidden data-now style={{ top: y(now), left: GUTTER - 6 }} className="pointer-events-none absolute right-0 z-10 border-t-2 border-destructive">
                <span className="absolute -left-1 -top-[5px] size-2 rounded-full bg-destructive" />
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

function useNow(): number {
  const [now, set] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = setInterval(() => set(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The parts of the shown range outside opening hours. */
function closedParts(open: { opens: number; closes: number }[], first: number, last: number) {
  const out: { from: number; to: number }[] = [];
  let at = first;
  for (const h of [...open].sort((a, b) => a.opens - b.opens)) {
    if (h.opens > at) out.push({ from: at, to: h.opens });
    at = Math.max(at, h.closes);
  }
  if (at < last) out.push({ from: at, to: last });
  return out;
}
