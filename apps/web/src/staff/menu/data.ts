import { useQuery } from '@tanstack/react-query';
import { clientMinutes, type ServiceProblem, type StageKind, serviceProblem } from '@tbl/domain';
import { get } from '@/lib/api';
import { type Bilingual, translate } from '@/lib/i18n';
import type { Service as PublicService } from '@/site/public/catalog.ts';

export const STAGES = ['prep', 'hands_on', 'processing', 'rinse', 'cleanup'] as const satisfies readonly StageKind[];
export const PLACES = ['chair', 'basin', 'station', 'room', 'device'] as const;
export type Place = (typeof PLACES)[number];
export interface Need {
  kind: 'person' | Place;
  capability?: string | null;
}

/** What the server stores for one version. */
export interface Content {
  nameId: string;
  nameEn: string;
  summaryId: string;
  summaryEn: string;
  includesId: string;
  includesEn: string;
  prepId: string;
  prepEn: string;
  aftercareId: string;
  aftercareEn: string;
  priceType: 'fixed' | 'range' | 'consultation';
  priceMin: number;
  priceMax: number;
  rebookDays: number | null;
  stages: { kind: StageKind; nameId: string; nameEn: string; minutes: number; needs: Need[] }[];
  options: {
    key: string;
    groupKey: string | null;
    required: boolean;
    nameId: string;
    nameEn: string;
    priceDelta: number;
    minutesDelta: number;
    stageKind: StageKind;
    excludes: string[];
  }[];
}
export interface Version extends Omit<PublicService, 'id'> {
  versionId: string;
  number: number;
  state: 'draft' | 'published';
  effectiveAt: number | null;
  aftercare: Bilingual;
  rebookDays: number | null;
  stages: Content['stages'];
  optionRules: (Omit<Content['options'][number], 'key'> & { id: string })[];
}
export interface MenuService {
  id: string;
  categoryId: string;
  slug: string;
  status: 'draft' | 'published' | 'retired';
  version: number;
  branchIds: string[];
  /** Newest first. */
  versions: Version[];
}
export interface Category {
  id: string;
  slug: string;
  nameId: string;
  nameEn: string;
  sort: number;
}
export interface Menu {
  categories: Category[];
  services: MenuService[];
}

export const MENU = ['service-library'] as const;
export const useMenu = () => useQuery({ queryKey: MENU, queryFn: () => get<Menu>('/v1/catalog/manage') });
/** Everything that shows services, prices or what an outlet still needs. */
export const MENU_KEYS = [[...MENU], ['catalog'], ['outlet'], ['team']];

/** Versions sorted by what they mean at this moment. */
export function timeline(s: MenuService, now = Date.now() / 1000) {
  const live = s.versions.filter((v) => v.state === 'published').sort((a, b) => (b.effectiveAt ?? 0) - (a.effectiveAt ?? 0) || b.number - a.number);
  // Of two versions with the same start only the newer one ever applies.
  const applies = live.filter((v, i) => live[i - 1]?.effectiveAt !== v.effectiveAt);
  const current = applies.find((v) => (v.effectiveAt ?? 0) <= now) ?? null;
  return {
    draft: s.versions.find((v) => v.state === 'draft') ?? null,
    planned: applies.filter((v) => (v.effectiveAt ?? 0) > now).reverse(),
    current,
    past: applies.filter((v) => (v.effectiveAt ?? 0) <= now && v !== current),
  };
}
export const face = (s: MenuService): Version | null => {
  const l = timeline(s);
  return l.current ?? l.planned[0] ?? l.draft;
};

export interface Step {
  key: string;
  kind: StageKind;
  minutes: number | null;
  /** Empty means the usual name for this kind of step. */
  nameId: string;
  nameEn: string;
  needs: Need[];
}
export interface Choice extends Omit<Content['options'][number], 'minutesDelta'> {
  minutesDelta: number | null;
}
export interface Form extends Omit<Content, 'priceMin' | 'priceMax' | 'stages' | 'options'> {
  priceMin: number | null;
  priceMax: number | null;
  /** One stretch of work and cleaning, or steps set one by one. */
  detailed: boolean;
  minutes: number | null;
  place: Place | '';
  cleaning: number | null;
  steps: Step[];
  options: Choice[];
  categoryId: string;
  newCategoryId: string;
  newCategoryEn: string;
  branchIds: string[];
}

let count = 0;
export const freshKey = () => `k${Date.now().toString(36)}${(count++).toString(36)}`;

export const emptyForm = (branchId: string, categoryId: string): Form => ({
  nameId: '',
  nameEn: '',
  summaryId: '',
  summaryEn: '',
  includesId: '',
  includesEn: '',
  prepId: '',
  prepEn: '',
  aftercareId: '',
  aftercareEn: '',
  priceType: 'fixed',
  priceMin: null,
  priceMax: null,
  rebookDays: null,
  detailed: false,
  minutes: 60,
  place: 'chair',
  cleaning: 10,
  steps: [],
  options: [],
  categoryId,
  newCategoryId: '',
  newCategoryEn: '',
  branchIds: [branchId],
});

const usualName = (kind: StageKind): Bilingual => ({ id: translate('id', `menu.step.${kind}`), en: translate('en', `menu.step.${kind}`) });
/** When both languages hold the same text, one was left empty. The language of the reader keeps the text. */
const apart = (id: string, en: string, locale: 'id' | 'en'): [string, string] => (id === en ? (locale === 'id' ? [id, ''] : ['', en]) : [id, en]);
const TEXTS = ['name', 'summary', 'includes', 'prep', 'aftercare'] as const;

export function formOf(s: MenuService, v: Version, locale: 'id' | 'en'): Form {
  const [work, clean] = v.stages;
  const kinds = (x: Content['stages'][number] | undefined) => x?.needs.map((n) => n.kind) ?? [];
  const place = kinds(work).find((k) => k !== 'person') as Place | undefined;
  const plainNames = v.stages.every((x) => x.nameId === usualName(x.kind).id && x.nameEn === usualName(x.kind).en);
  const simple =
    plainNames &&
    work?.kind === 'hands_on' &&
    v.stages.length <= 2 &&
    !v.stages.some((x) => x.needs.some((n) => n.capability)) &&
    kinds(work).includes('person') &&
    kinds(work).length <= 2 &&
    (!clean || (clean.kind === 'cleanup' && kinds(clean).join() === (place ?? 'person')));
  const text = Object.fromEntries(
    TEXTS.flatMap((k) => {
      const [id, en] = apart(v[k].id, v[k].en, locale);
      return [
        [`${k}Id`, id],
        [`${k}En`, en],
      ];
    }),
  ) as Pick<Form, 'nameId'>;
  return {
    ...emptyForm('', s.categoryId),
    ...text,
    priceType: v.priceType,
    priceMin: v.priceMin,
    priceMax: v.priceMax,
    rebookDays: v.rebookDays,
    detailed: !simple,
    minutes: simple ? (work?.minutes ?? null) : clientMinutes(v.stages),
    place: place ?? '',
    cleaning: v.stages.filter((x) => x.kind === 'cleanup').reduce((a, x) => a + x.minutes, 0),
    steps: v.stages.map((x) => {
      const usual = x.nameId === usualName(x.kind).id && x.nameEn === usualName(x.kind).en;
      const [nameId, nameEn] = usual ? ['', ''] : apart(x.nameId, x.nameEn, locale);
      return { key: freshKey(), kind: x.kind, minutes: x.minutes, nameId, nameEn, needs: x.needs };
    }),
    options: v.optionRules.map(({ id, ...o }) => {
      const [nameId, nameEn] = apart(o.nameId, o.nameEn, locale);
      // Either side may name the other. The form always shows both.
      const clash = v.optionRules.filter((x) => x.id !== id && (o.excludes.includes(x.id) || x.excludes.includes(id)) && !(o.groupKey && x.groupKey === o.groupKey));
      return { ...o, key: id, nameId, nameEn, excludes: clash.map((x) => x.id) };
    }),
    branchIds: s.branchIds,
  };
}

/** The steps behind the simple questions: work at one place, then cleaning it. */
export function stepsOf(f: Form): Step[] {
  if (f.detailed) return f.steps;
  const place: Need[] = f.place ? [{ kind: f.place }] : [];
  const step = (kind: StageKind, minutes: number | null, needs: Need[]): Step => ({ key: kind, kind, minutes, nameId: '', nameEn: '', needs });
  return [step('hands_on', f.minutes, [{ kind: 'person' }, ...place]), ...(f.cleaning ? [step('cleanup', f.cleaning, place.length ? place : [{ kind: 'person' }])] : [])];
}
export const stagesOf = (f: Form) => stepsOf(f).map((s) => ({ ...s, minutes: s.minutes ?? 0 }));

export function contentOf(f: Form): Content {
  const both = (id: string, en: string): Bilingual => ({ id: id.trim() || en.trim(), en: en.trim() || id.trim() });
  const text = Object.fromEntries(
    TEXTS.flatMap((k) => {
      const v = both(f[`${k}Id`], f[`${k}En`]);
      return [
        [`${k}Id`, v.id],
        [`${k}En`, v.en],
      ];
    }),
  ) as Pick<Content, `${(typeof TEXTS)[number]}${'Id' | 'En'}`>;
  const min = f.priceMin ?? 0;
  return {
    ...text,
    priceType: f.priceType,
    priceMin: min,
    priceMax: f.priceType === 'range' ? (f.priceMax ?? 0) : min,
    rebookDays: f.rebookDays,
    stages: stagesOf(f).map((s) => {
      const name = both(s.nameId, s.nameEn);
      const usual = usualName(s.kind);
      return {
        kind: s.kind,
        nameId: name.id || usual.id,
        nameEn: name.en || usual.en,
        minutes: s.minutes,
        needs: s.needs.map((n) => ({ kind: n.kind, capability: n.capability?.trim() || null })),
      };
    }),
    options: f.options.map((o) => {
      const name = both(o.nameId, o.nameEn);
      // Without separate steps there is only one that can take longer.
      return { ...o, nameId: name.id, nameEn: name.en, minutesDelta: o.minutesDelta ?? 0, stageKind: f.detailed ? o.stageKind : 'hands_on' };
    }),
  };
}

export type FieldName = 'category' | 'name' | 'priceMin' | 'priceMax' | 'minutes' | 'steps' | 'options' | 'rebook';
type Missing = 'category' | 'name' | 'price' | 'price_high' | 'range' | 'rebook' | 'step_minutes';
export type Problems = Partial<Record<FieldName, `menu.need.${Missing}` | `error.${ServiceProblem}`>>;

/** What still has to be filled in. The last word is the same check that the server makes. */
export function problemsOf(f: Form, isNew: boolean): Problems {
  const p: Problems = {};
  if (isNew && !f.categoryId && !f.newCategoryId.trim() && !f.newCategoryEn.trim()) p.category = 'menu.need.category';
  if (!f.nameId.trim() && !f.nameEn.trim()) p.name = 'menu.need.name';
  if (f.priceMin === null && f.priceType !== 'consultation') p.priceMin = 'menu.need.price';
  else if ((f.priceMin ?? 0) > 1_000_000_000) p.priceMin = 'menu.need.price_high';
  if (f.priceType === 'range') {
    if (f.priceMax === null) p.priceMax = 'menu.need.price';
    else if (f.priceMax > 1_000_000_000) p.priceMax = 'menu.need.price_high';
    else if (f.priceMin !== null && f.priceMax <= f.priceMin) p.priceMax = 'menu.need.range';
  }
  if (f.rebookDays !== null && (f.rebookDays < 1 || f.rebookDays > 365)) p.rebook = 'menu.need.rebook';
  const steps = stepsOf(f);
  if (f.detailed && steps.some((s) => !s.minutes || s.minutes > 720)) p.steps = 'menu.need.step_minutes';
  if (!f.detailed && (f.cleaning ?? 0) > 720) p.minutes = 'menu.need.step_minutes';
  if (p.steps || p.minutes || p.priceMin || p.priceMax) return p;
  const code = serviceProblem(contentOf(f));
  if (code === 'duration_range') p[f.detailed ? 'steps' : 'minutes'] = 'error.duration_range';
  else if (code === 'stage_needs_person' || code === 'need_repeated' || code === 'cleanup_last') p.steps = `error.${code}`;
  else if (code === 'price_order') p.priceMin = `error.${code}`;
  else if (code) p.options = `error.${code}`;
  return p;
}

/** Cleaning always comes last, so a step moves there or away from there with its kind. */
export const inOrder = (steps: readonly Step[]): Step[] => [...steps.filter((s) => s.kind !== 'cleanup'), ...steps.filter((s) => s.kind === 'cleanup')];

export const toSlug = (name: string, taken: readonly string[], spare: string): string => {
  const base =
    name
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || spare;
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
};

/**
 * Unsaved work of this visit to the page, by service. It survives choosing another outlet or a locked
 * screen. It lives in memory only, so closing the tab ends it, and the browser asks before that.
 */
export const unsaved = new Map<string, Form>();
