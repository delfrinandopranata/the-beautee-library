/** Rules a service must meet before it can be saved. The form and the server run the same function. */
export type StageKind = 'prep' | 'hands_on' | 'processing' | 'rinse' | 'cleanup';

export interface ServiceStage {
  kind: StageKind;
  minutes: number;
  needs: readonly { kind: string; capability?: string | null | undefined }[];
}
export interface ServiceOption {
  key: string;
  groupKey: string | null;
  required: boolean;
  priceDelta: number;
  minutesDelta: number;
  stageKind: StageKind;
}
export interface ServiceDraft {
  priceType: 'fixed' | 'range' | 'consultation';
  priceMin: number;
  priceMax: number;
  stages: readonly ServiceStage[];
  options: readonly ServiceOption[];
}
export type ServiceProblem =
  'price_order' | 'stage_needs_person' | 'need_repeated' | 'cleanup_last' | 'duration_range' | 'option_key_repeated' | 'option_stage_missing' | 'option_price_below_zero';

/** Minutes the client is there. Cleaning up afterwards does not count. */
export const clientMinutes = (stages: readonly Pick<ServiceStage, 'kind' | 'minutes'>[]): number => stages.filter((s) => s.kind !== 'cleanup').reduce((a, s) => a + s.minutes, 0);

/** The lowest price a client could reach by choosing the cheapest of every group and every discounting extra. */
export function lowestPrice(v: { priceMin: number; options: readonly Pick<ServiceOption, 'groupKey' | 'required' | 'priceDelta'>[] }): number {
  const groups = new Map<string, (typeof v.options)[number][]>();
  let price = v.priceMin;
  for (const o of v.options) {
    if (o.groupKey) groups.set(o.groupKey, [...(groups.get(o.groupKey) ?? []), o]);
    else price += Math.min(0, o.priceDelta);
  }
  for (const list of groups.values()) {
    const least = Math.min(...list.map((o) => o.priceDelta));
    price += list.some((o) => o.required) ? least : Math.min(0, least);
  }
  return price;
}

export function serviceProblem(v: ServiceDraft): ServiceProblem | null {
  if (v.priceMin > v.priceMax || (v.priceType === 'fixed' && v.priceMin !== v.priceMax)) return 'price_order';
  if (!v.stages.some((s) => s.needs.some((n) => n.kind === 'person'))) return 'stage_needs_person';
  // One person does a step, and the plan books one unit for each need. Two devices are fine when they do different things.
  for (const s of v.stages)
    if (new Set(s.needs.map((n) => (n.kind === 'person' ? n.kind : `${n.kind}:${n.capability?.trim() ?? ''}`))).size !== s.needs.length) return 'need_repeated';
  const lead = v.stages.findIndex((s) => s.kind === 'cleanup');
  if (lead === 0 || (lead > 0 && v.stages.slice(lead).some((s) => s.kind !== 'cleanup'))) return 'cleanup_last';
  const minutes = clientMinutes(v.stages);
  if (minutes < 5 || minutes > 720) return 'duration_range';
  if (new Set(v.options.map((o) => o.key)).size !== v.options.length) return 'option_key_repeated';
  for (const o of v.options) if (o.minutesDelta > 0 && !v.stages.some((s) => s.kind === o.stageKind)) return 'option_stage_missing';
  if (lowestPrice(v) < 0) return 'option_price_below_zero';
  return null;
}

export interface Span {
  from: number;
  to: number;
}
/** When something is occupied, in minutes from the start. Neighbouring steps join into one stretch. */
export function occupied(stages: readonly ServiceStage[], kind: string): Span[] {
  const spans: Span[] = [];
  let at = 0;
  for (const s of stages) {
    const to = at + s.minutes;
    if (s.needs.some((n) => n.kind === kind)) {
      const last = spans.at(-1);
      if (last?.to === at) last.to = to;
      else spans.push({ from: at, to });
    }
    at = to;
  }
  return spans;
}

/** Stretches while the client is there in which the practitioner can look after someone else. */
export function practitionerFree(stages: readonly ServiceStage[]): Span[] {
  const spans: Span[] = [];
  const end = clientMinutes(stages);
  let at = 0;
  for (const busy of occupied(stages, 'person')) {
    if (busy.from > at) spans.push({ from: at, to: Math.min(busy.from, end) });
    at = busy.to;
  }
  if (at < end) spans.push({ from: at, to: end });
  return spans.filter((s) => s.to > s.from);
}
