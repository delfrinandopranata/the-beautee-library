import { dateOr } from '@/lib/dates';
import type { Service } from '../public/catalog.ts';

export interface Pick {
  serviceId: string;
  staffId: string | null;
  optionIds: string[];
}
/**
 * The whole selection lives in the address, so going back, sharing a link, opening a profile and
 * changing language all keep it: ?branch=kemang&pick=<service>.<staff>.<option>.<option>&date=2027-01-05
 */
export interface Plan {
  branch: string;
  picks: Pick[];
  date: string;
}

const ID = /^[\w-]{3,80}$/;

export function readPlan(p: URLSearchParams): Plan {
  const picks = p.getAll('pick').flatMap((text): Pick[] => {
    const [serviceId = '', staffId = '', ...optionIds] = text.split('.');
    return ID.test(serviceId) ? [{ serviceId, staffId: ID.test(staffId) ? staffId : null, optionIds: optionIds.filter((o) => ID.test(o)) }] : [];
  });
  // Links from a past visit or an aftercare page name one service.
  const service = p.get('service') ?? '';
  const staff = p.get('staff') ?? '';
  if (!picks.length && ID.test(service)) picks.push({ serviceId: service, staffId: ID.test(staff) ? staff : null, optionIds: [] });
  return { branch: p.get('branch') ?? '', picks: picks.slice(0, 5), date: dateOr(p.get('date'), '') };
}

export function writePlan(plan: Plan): URLSearchParams {
  const p = new URLSearchParams();
  if (plan.branch) p.set('branch', plan.branch);
  for (const x of plan.picks) p.append('pick', [x.serviceId, x.staffId ?? '', ...x.optionIds].join('.'));
  if (plan.date) p.set('date', plan.date);
  return p;
}

export function priceOf(s: Service, optionIds: readonly string[]) {
  const chosen = s.options.filter((o) => optionIds.includes(o.id));
  const delta = chosen.reduce((a, o) => a + o.priceDelta, 0);
  return { min: Math.max(0, s.priceMin + delta), max: Math.max(0, s.priceMax + delta), minutes: s.minutes + chosen.reduce((a, o) => a + o.minutesDelta, 0) };
}

/** Variation groups that still need a choice before times can be searched. */
export function missingGroups(s: { options: readonly { id: string; groupKey: string | null; required: boolean }[] }, optionIds: readonly string[]): string[] {
  const groups = [...new Set(s.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey as string))];
  return groups.filter((g) => !s.options.some((o) => o.groupKey === g && optionIds.includes(o.id)));
}

/** Add or remove an option. Choosing one of a group replaces the other, and clashing extras leave. */
export function toggleOption(s: Service, optionIds: readonly string[], id: string, on: boolean): string[] {
  const o = s.options.find((x) => x.id === id);
  if (!o) return [...optionIds];
  const rest = optionIds.filter((x) => x !== id);
  if (!on) return rest;
  return [
    ...rest.filter((x) => {
      const other = s.options.find((y) => y.id === x);
      return other && !(o.groupKey && other.groupKey === o.groupKey) && !o.excludes.includes(x) && !other.excludes.includes(id);
    }),
    id,
  ];
}
