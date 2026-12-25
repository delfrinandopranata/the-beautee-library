import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { Checkbox, Choices, Field, Input, MoneyInput, Select, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { NumberInput } from '../stock/parts.tsx';
import type { Category, Content, Form, Problems } from './data.ts';

export interface Part {
  f: Form;
  set(patch: Partial<Form>): void;
  problems: Problems;
}

/** One text in both languages. An empty one shows the other, and says so. */
export function TwoLanguages({
  label,
  hint,
  id,
  en,
  onId,
  onEn,
  max,
  long,
  optional,
  error,
}: {
  label: string;
  hint?: string;
  id: string;
  en: string;
  onId(v: string): void;
  onEn(v: string): void;
  max: number;
  long?: boolean;
  optional?: boolean;
  error?: string | undefined;
}) {
  const { t } = useI18n();
  const Control = long ? Textarea : Input;
  const borrowed = (own: string, other: string, key: 'menu.shows_id' | 'menu.shows_en') => (!own.trim() && other.trim() ? t(key) : undefined);
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1.5 font-bold">
        {label} {optional && <span className="font-normal text-muted-foreground">({t('common.optional')})</span>}
      </legend>
      {hint && <p className="-mt-1.5 text-sm text-muted-foreground">{hint}</p>}
      <div className="grid gap-3 @lg:grid-cols-2">
        <Field label={<span className="font-normal">{t('menu.in_id')}</span>} hint={borrowed(id, en, 'menu.shows_en')} error={error}>
          <Control lang="id" aria-label={`${label}, ${t('menu.in_id')}`} maxLength={max} value={id} onChange={(e: { target: { value: string } }) => onId(e.target.value)} />
        </Field>
        <Field label={<span className="font-normal">{t('menu.in_en')}</span>} hint={borrowed(en, id, 'menu.shows_id')}>
          <Control lang="en" aria-label={`${label}, ${t('menu.in_en')}`} maxLength={max} value={en} onChange={(e: { target: { value: string } }) => onEn(e.target.value)} />
        </Field>
      </div>
    </fieldset>
  );
}

/** Optional parts stay folded, and say what is inside. */
export function More({ title, hint, open, children }: { title: string; hint?: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-y border-border">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block font-bold">{title}</span>
          {hint && <span className="block text-sm text-muted-foreground">{hint}</span>}
        </span>
        <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-6 pb-6 pt-2">{children}</div>
    </details>
  );
}

export function Words({ f, set, problems }: Part) {
  const { t } = useI18n();
  const bind = (k: 'name' | 'summary' | 'includes' | 'prep' | 'aftercare') => ({
    id: f[`${k}Id`],
    en: f[`${k}En`],
    onId: (v: string) => set({ [`${k}Id`]: v }),
    onEn: (v: string) => set({ [`${k}En`]: v }),
  });
  return (
    <div className="grid gap-6">
      <TwoLanguages label={t('menu.name')} hint={t('menu.name_hint')} max={100} error={problems.name && t(problems.name)} {...bind('name')} />
      <TwoLanguages label={t('menu.summary')} hint={t('menu.summary_hint')} max={400} long optional {...bind('summary')} />
      <More title={t('menu.more_words')} hint={t('menu.more_words_hint')}>
        <TwoLanguages label={t('menu.includes')} hint={t('menu.includes_hint')} max={1000} long optional {...bind('includes')} />
        <TwoLanguages label={t('menu.prep')} hint={t('menu.prep_hint')} max={1000} long optional {...bind('prep')} />
        <TwoLanguages label={t('menu.aftercare')} hint={t('menu.aftercare_hint')} max={2000} long optional {...bind('aftercare')} />
        <Field label={t('menu.rebook')} hint={t('menu.rebook_hint')} optional error={problems.rebook && t(problems.rebook)}>
          <NumberInput value={f.rebookDays} onValue={(rebookDays) => set({ rebookDays })} unit={t('menu.days')} />
        </Field>
      </More>
    </div>
  );
}

export function Price({ f, set, problems }: Part) {
  const { t } = useI18n();
  return (
    <div className="grid gap-5">
      <Choices<Content['priceType']>
        label={t('menu.price_type')}
        value={f.priceType}
        onValue={(priceType) => set({ priceType })}
        options={(['fixed', 'range', 'consultation'] as const).map((value) => ({ value, label: t(`menu.price.${value}`), hint: t(`menu.price.${value}_hint`) }))}
      />
      <div className="grid gap-5 @lg:grid-cols-2">
        <Field
          label={t(f.priceType === 'fixed' ? 'menu.price_is' : f.priceType === 'range' ? 'menu.price_lowest' : 'menu.price_starts')}
          optional={f.priceType === 'consultation'}
          error={problems.priceMin && t(problems.priceMin)}
        >
          <MoneyInput value={f.priceMin} onValue={(priceMin) => set({ priceMin })} />
        </Field>
        {f.priceType === 'range' && (
          <Field label={t('menu.price_highest')} error={problems.priceMax && t(problems.priceMax)}>
            <MoneyInput value={f.priceMax} onValue={(priceMax) => set({ priceMax })} />
          </Field>
        )}
      </div>
    </div>
  );
}

/** A salon without categories names its first one right here. */
export function CategoryField({ f, set, problems, categories }: Part & { categories: readonly Category[] }) {
  const { t, pick } = useI18n();
  const adding = categories.length === 0 || f.categoryId === '';
  return (
    <div className="grid gap-5">
      {categories.length > 0 && (
        <Field label={t('menu.category')}>
          <Select value={f.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {pick({ id: c.nameId, en: c.nameEn })}
              </option>
            ))}
            <option value="">{t('menu.category_other')}</option>
          </Select>
        </Field>
      )}
      {adding && (
        <TwoLanguages
          label={t(categories.length ? 'menu.category_new' : 'menu.category')}
          hint={t('menu.category_hint')}
          max={60}
          id={f.newCategoryId}
          en={f.newCategoryEn}
          onId={(newCategoryId) => set({ newCategoryId })}
          onEn={(newCategoryEn) => set({ newCategoryEn })}
          error={problems.category && t(problems.category)}
        />
      )}
    </div>
  );
}

/** Outlets this person may not manage are kept as they are and only counted. */
export function OutletChecks({ value, onValue }: { value: readonly string[]; onValue(v: string[]): void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const mine = (session?.branches ?? []).filter((b) => b.permissions.includes('catalog.manage'));
  const others = value.filter((id) => !mine.some((b) => b.id === id)).length;
  return (
    <fieldset>
      <legend className="font-bold">{t('menu.outlets')}</legend>
      {mine.map((b) => (
        <Checkbox key={b.id} label={b.name} checked={value.includes(b.id)} onCheckedChange={(on) => onValue(on === true ? [...value, b.id] : value.filter((x) => x !== b.id))} />
      ))}
      {others > 0 && <p className="text-sm text-muted-foreground">{t('menu.outlets_more', { n: others })}</p>}
      {value.length === 0 && <p className="text-sm font-bold text-attention">{t('menu.outlets_none')}</p>}
    </fieldset>
  );
}
