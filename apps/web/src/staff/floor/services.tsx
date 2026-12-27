import { Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { Button, Checkbox, Choices, Field, Loaded, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { type DeskCatalog, type DeskOption, type DeskService, type Selection, useDeskCatalog } from './data.ts';

const MAX = 5;

/** Build the list of services for one person: service, options and who does it. With `by`, that practitioner is chosen wherever they can do the service. */
export function ServicePicker({ value, onValue, by }: { value: Selection[]; onValue(v: Selection[]): void; by?: string | undefined }) {
  const catalog = useDeskCatalog();
  return (
    <Loaded query={catalog} rows={2}>
      {(c) => <Picker catalog={c} value={value} onValue={onValue} by={c.people.find((p) => p.id === by)} />}
    </Loaded>
  );
}

function Picker({ catalog, value, onValue, by }: { catalog: DeskCatalog; value: Selection[]; onValue(v: Selection[]): void; by: DeskCatalog['people'][number] | undefined }) {
  const { t, pick } = useI18n();
  const set = (n: number, change: Partial<Selection>) => onValue(value.map((s, i) => (i === n ? { ...s, ...change } : s)));
  const { can } = useSession();
  if (!catalog.services.length)
    return (
      <p className="text-muted-foreground">
        {t('desk.no_services')}{' '}
        {can('catalog.manage') && (
          <Link to="/team/services" className="inline-flex min-h-11 items-center font-bold text-foreground underline underline-offset-4">
            {t('desk.no_services_do')}
          </Link>
        )}
      </p>
    );
  return (
    <div className="grid gap-4">
      {value.length > 0 && (
        <ul className="grid gap-4">
          {value.map((s, n) => {
            const service = catalog.services.find((x) => x.id === s.serviceId);
            return (
              service && (
                // The same service may be chosen twice, so its place in the list is part of the key.
                <li key={`${s.serviceId}-${String(n)}`} className="grid gap-3 rounded-lg border border-border bg-card p-4">
                  <Chosen
                    service={service}
                    people={catalog.people}
                    selection={s}
                    by={by}
                    onChange={(change) => set(n, change)}
                    onRemove={() => onValue(value.filter((_, i) => i !== n))}
                  />
                </li>
              )
            );
          })}
        </ul>
      )}
      {value.length < MAX && (
        <Field label={t(value.length ? 'desk.add_service' : 'desk.service')}>
          <Select
            value=""
            onChange={(e) => e.target.value && onValue([...value, { serviceId: e.target.value, optionIds: [], staffId: by?.services.includes(e.target.value) ? by.id : null }])}
          >
            <option value="">{t('desk.choose_service')}</option>
            {catalog.categories.map((c) => (
              <optgroup key={c.id} label={pick(c.name)}>
                {catalog.services
                  .filter((s) => s.categoryId === c.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {pick(s.name)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}

function Chosen({
  service,
  people,
  selection,
  by,
  onChange,
  onRemove,
}: {
  service: DeskService;
  people: DeskCatalog['people'];
  selection: Selection;
  by: DeskCatalog['people'][number] | undefined;
  onChange(change: Partial<Selection>): void;
  onRemove(): void;
}) {
  const { t, pick, money, priceRange } = useI18n();
  const name = pick(service.name);
  const able = people.filter((p) => p.services.includes(service.id));
  const groups = [...new Set(service.options.filter((o) => o.groupKey).map((o) => o.groupKey))];
  const extra = (o: DeskOption) =>
    [o.priceDelta ? `${o.priceDelta > 0 ? '+' : '−'}${money(Math.abs(o.priceDelta))}` : '', o.minutesDelta ? t('desk.extra_minutes', { n: o.minutesDelta }) : '']
      .filter(Boolean)
      .join(', ');
  const swap = (group: string | null, id: string) => {
    const others = service.options.filter((o) => o.groupKey === group).map((o) => o.id);
    onChange({ optionIds: [...selection.optionIds.filter((x) => !others.includes(x)), ...(id ? [id] : [])] });
  };
  const blocked = (o: DeskOption) => service.options.some((x) => selection.optionIds.includes(x.id) && x.id !== o.id && (x.excludes.includes(o.id) || o.excludes.includes(x.id)));
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-bold">{name}</p>
          <p className="tabular text-sm text-muted-foreground">
            {priceRange(service.priceMin, service.priceMax)}, {t('common.minutes', { n: service.minutes })}
          </p>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('desk.remove_service', { service: name })} onClick={onRemove} className="-mr-2 -mt-1">
          <Trash2 aria-hidden />
        </Button>
      </div>
      {groups.map((g) => {
        const list = service.options.filter((o) => o.groupKey === g);
        const required = list.some((o) => o.required);
        const label = t(required ? 'desk.variation' : 'desk.variation_optional');
        return (
          <div key={g} className="grid gap-2">
            <p className="font-bold">{label}</p>
            <Choices
              layout="chips"
              label={`${name}, ${label}`}
              value={list.find((o) => selection.optionIds.includes(o.id))?.id ?? (required ? null : 'none')}
              onValue={(v) => swap(g, v === 'none' ? '' : v)}
              options={[
                ...(required ? [] : [{ value: 'none', label: t('common.none') }]),
                ...list.map((o) => ({ value: o.id, label: pick(o.name), hint: extra(o) || undefined, disabled: blocked(o) })),
              ]}
            />
          </div>
        );
      })}
      {service.options
        .filter((o) => !o.groupKey)
        .map((o) => (
          <Checkbox
            key={o.id}
            label={pick(o.name)}
            hint={extra(o) || undefined}
            disabled={blocked(o)}
            checked={selection.optionIds.includes(o.id)}
            onCheckedChange={(v) => onChange({ optionIds: v === true ? [...selection.optionIds, o.id] : selection.optionIds.filter((x) => x !== o.id) })}
          />
        ))}
      <Field label={t('desk.practitioner')} hint={by && !by.services.includes(service.id) ? t('desk.not_by', { name: by.name }) : undefined}>
        <Select value={selection.staffId ?? ''} onChange={(e) => onChange({ staffId: e.target.value || null })}>
          <option value="">{t('desk.anyone')}</option>
          {able.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
    </>
  );
}
