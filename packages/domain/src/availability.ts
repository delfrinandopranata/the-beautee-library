/** Half-open [start, end) in epoch seconds. */
export interface Interval {
  start: number;
  end: number;
}

export function overlaps(a: Interval, b: Interval): boolean {
  if (!(a.start < a.end && b.start < b.end)) throw new RangeError('invalid_interval');
  return a.start < b.end && b.start < a.end;
}

export function mergeIntervals(list: readonly Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const next of [...list].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && next.start <= last.end) last.end = Math.max(last.end, next.end);
    else out.push({ ...next });
  }
  return out;
}

export function subtractIntervals(from: readonly Interval[], remove: readonly Interval[]): Interval[] {
  let left = mergeIntervals(from);
  for (const r of mergeIntervals(remove)) {
    left = left.flatMap((w) => {
      if (!(r.start < w.end && w.start < r.end)) return [w];
      const parts: Interval[] = [];
      if (w.start < r.start) parts.push({ start: w.start, end: r.start });
      if (r.end < w.end) parts.push({ start: r.end, end: w.end });
      return parts;
    });
  }
  return left;
}

export type ResourceKind = 'person' | 'chair' | 'basin' | 'station' | 'room' | 'device';

export interface StageNeed {
  /** 'person' is the practitioner delivering the item. */
  kind: ResourceKind;
  /** Restrict to units carrying this capability. */
  capability?: string | null;
}

export interface StagePlan {
  /** Minutes from the start of the item. */
  offset: number;
  minutes: number;
  needs: StageNeed[];
}

export interface ItemPlan {
  key: string;
  stages: StagePlan[];
  /** Minutes the client is present. Cleanup may run longer. */
  clientMinutes: number;
  /** Qualified practitioners, best first. */
  people: readonly string[];
}

export interface ResourceState {
  id: string;
  kind: ResourceKind;
  capabilities: readonly string[];
  /** When the unit may be used: opening hours, roster minus breaks and leave. */
  windows: readonly Interval[];
  /** Active claims and downtime. */
  busy: readonly Interval[];
}

export interface ClaimPlan extends Interval {
  item: string;
  stage: number;
  resource: string;
  kind: ResourceKind;
}

export interface Placement {
  start: number;
  /** When the client leaves. */
  end: number;
  /** When the last unit is released. */
  release: number;
  claims: ClaimPlan[];
  items: { key: string; person: string | null; start: number; end: number }[];
}

interface Group {
  item: string;
  kind: ResourceKind;
  spans: (Interval & { stage: number })[];
  candidates: string[];
}

function fits(state: ResourceState, spans: readonly Interval[], extra: readonly Interval[]): boolean {
  return spans.every(
    (s) =>
      state.windows.some((w) => w.start <= s.start && s.end <= w.end) &&
      !state.busy.some((b) => b.start < s.end && s.start < b.end) &&
      !extra.some((b) => b.start < s.end && s.start < b.end),
  );
}

/**
 * Place every item in order from `start`. The same practitioner, chair or room serves
 * a whole item. Backtracks when a later need cannot be met. Returns null if infeasible.
 */
export function place(items: readonly ItemPlan[], resources: readonly ResourceState[], start: number, transitionMinutes = 0): Placement | null {
  const byId = new Map(resources.map((r) => [r.id, r]));
  const groups: Group[] = [];
  const outItems: Placement['items'] = [];
  let cursor = start;
  for (const item of items) {
    if (item.stages.length === 0) throw new RangeError('empty_service');
    const local = new Map<string, Group>();
    item.stages.forEach((stage, index) => {
      if (stage.offset < 0 || stage.minutes <= 0) throw new RangeError('invalid_stage');
      const span = {
        start: cursor + stage.offset * 60,
        end: cursor + (stage.offset + stage.minutes) * 60,
        stage: index,
      };
      for (const need of stage.needs) {
        const id = `${need.kind}:${need.capability ?? ''}`;
        let g = local.get(id);
        if (!g) {
          g = {
            item: item.key,
            kind: need.kind,
            spans: [],
            candidates:
              need.kind === 'person'
                ? [...item.people]
                : resources.filter((r) => r.kind === need.kind && (!need.capability || r.capabilities.includes(need.capability))).map((r) => r.id),
          };
          local.set(id, g);
        }
        g.spans.push(span);
      }
    });
    groups.push(...local.values());
    const end = cursor + item.clientMinutes * 60;
    outItems.push({ key: item.key, person: null, start: cursor, end });
    cursor = end + transitionMinutes * 60;
  }

  const taken = new Map<string, Interval[]>();
  const chosen: string[] = [];
  let budget = 2_000;
  const search = (depth: number): boolean => {
    const group = groups[depth];
    if (!group) return true;
    for (const id of group.candidates) {
      if (--budget < 0) return false;
      const state = byId.get(id);
      const extra = taken.get(id) ?? [];
      if (!state || !fits(state, group.spans, extra)) continue;
      taken.set(id, [...extra, ...group.spans]);
      chosen[depth] = id;
      if (search(depth + 1)) return true;
      taken.set(id, extra);
    }
    return false;
  };
  if (!search(0)) return null;

  const claims: ClaimPlan[] = [];
  groups.forEach((g, i) => {
    const resource = chosen[i] ?? '';
    for (const s of g.spans) {
      const last = claims.at(-1);
      // Touching spans on the same unit become one claim, so fewer rows are written.
      if (last && last.item === g.item && last.resource === resource && last.end === s.start) {
        last.end = s.end;
      } else {
        claims.push({ item: g.item, stage: s.stage, resource, kind: g.kind, start: s.start, end: s.end });
      }
    }
    if (g.kind === 'person') {
      const it = outItems.find((x) => x.key === g.item);
      if (it) it.person = resource;
    }
  });
  const end = Math.max(...outItems.map((i) => i.end));
  return { start, end, release: Math.max(end, ...claims.map((c) => c.end)), claims, items: outItems };
}

export function findStarts(
  items: readonly ItemPlan[],
  resources: readonly ResourceState[],
  candidates: readonly number[],
  opts: { transitionMinutes?: number; limit?: number } = {},
): Placement[] {
  const out: Placement[] = [];
  for (const start of candidates) {
    const p = place(items, resources, start, opts.transitionMinutes ?? 0);
    if (p) out.push(p);
    if (opts.limit && out.length >= opts.limit) break;
  }
  return out;
}
