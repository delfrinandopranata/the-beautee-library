import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Checkbox, Choices, Field, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { type Catalog, duration, type Service, usePrice } from '../public/catalog.ts';
import { missingGroups, type Pick, type Plan, toggleOption, writePlan } from './plan.ts';

/** Changes one chosen service. It works on the newest choices, which may be ahead of what is on the screen. */
type Change = (now: Pick) => Pick | null;

export function ChooseServices({ catalog: c, plan, onPlan }: { catalog: Catalog; plan: Plan; onPlan(change: (p: Plan) => Plan): void }) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const set = (n: number, change: Change) =>
    onPlan((now) => ({
      ...now,
      picks: now.picks.flatMap((x, i) => {
        const next = i === n ? change(x) : x;
        return next ? [next] : [];
      }),
    }));
  const open = adding || plan.picks.length === 0;
  return (
    <div className="grid gap-8">
      {plan.picks.length > 0 && (
        <ol className="grid gap-6">
          {plan.picks.map((p, n) => {
            const s = c.services.find((x) => x.id === p.serviceId);
            // biome-ignore lint/suspicious/noArrayIndexKey: the same service can be chosen twice, so its place is its identity
            return s && <Chosen key={`${p.serviceId}-${n}`} catalog={c} plan={plan} service={s} pick={p} onPick={(change) => set(n, change)} />;
          })}
        </ol>
      )}
      {open ? (
        <Menu
          catalog={c}
          title={plan.picks.length ? t('booking.add_another') : ''}
          onChoose={(id) => {
            setAdding(false);
            onPlan((now) => ({ ...now, picks: [...now.picks, { serviceId: id, staffId: null, optionIds: [] }] }));
          }}
        />
      ) : (
        plan.picks.length < 5 && (
          <Button variant="outline" className="justify-self-start" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t('booking.add_another')}
          </Button>
        )
      )}
      {plan.picks.length > 1 && <p className="text-muted-foreground">{t('booking.in_order')}</p>}
    </div>
  );
}

function Menu({ catalog: c, title, onChoose }: { catalog: Catalog; title: string; onChoose(id: string): void }) {
  const { t, pick } = useI18n();
  const price = usePrice();
  const Heading = title ? 'h3' : 'h2';
  return (
    <div className="grid gap-8">
      {title && <h2>{title}</h2>}
      {c.categories.map((k) => (
        <section key={k.id} aria-labelledby={`b-${k.slug}`}>
          <Heading id={`b-${k.slug}`} className="border-b-2 border-foreground pb-1 text-[1.375rem]">
            {pick(k.name)}
          </Heading>
          <ul>
            {c.services
              .filter((s) => s.categoryId === k.id)
              .map((s) => (
                <li key={s.id} className="border-b border-border last:border-0">
                  <button type="button" onClick={() => onChoose(s.id)} className="group flex w-full items-center gap-3 py-3 text-left">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full border border-input bg-card text-primary transition-colors group-hover:bg-secondary">
                      <Plus className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="min-w-0 font-bold group-hover:underline group-hover:underline-offset-4">{pick(s.name)}</span>
                        <span aria-hidden className="mb-1 min-w-4 flex-1 self-end border-b-2 border-dotted border-input" />
                        <span className="tabular ml-auto">{price(s)}</span>
                      </span>
                      <span className="text-muted-foreground">{duration(t, s.minutes)}</span>
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Chosen({ catalog: c, plan, service: s, pick: p, onPick }: { catalog: Catalog; plan: Plan; service: Service; pick: Pick; onPick(change: Change): void }) {
  const { t, pick, money } = useI18n();
  const price = usePrice();
  const people = c.specialists.filter((x) => x.serviceIds.includes(s.id));
  const groups = [...new Set(s.options.flatMap((o) => (o.groupKey ? [o.groupKey] : [])))];
  const extras = s.options.filter((o) => !o.groupKey);
  const missing = missingGroups(s, p.optionIds);
  const change = (id: string, on: boolean) => onPick((now) => ({ ...now, optionIds: toggleOption(s, now.optionIds, id, on) }));
  const effect = (o: { priceDelta: number; minutesDelta: number }) =>
    [o.priceDelta !== 0 && `${o.priceDelta > 0 ? '+' : '−'}${money(Math.abs(o.priceDelta))}`, o.minutesDelta > 0 && `+${duration(t, o.minutesDelta)}`].filter(Boolean).join(', ') ||
    t('site.no_extra');
  const person = people.find((x) => x.id === p.staffId);
  return (
    <li className="grid gap-5 rounded-xl border border-border bg-card p-5 max-[17rem]:p-3">
      <div className="flex items-start justify-between gap-3 max-[17rem]:gap-0">
        <div className="min-w-0">
          <h2>{pick(s.name)}</h2>
          <p className="tabular text-muted-foreground">
            {price(s)}, {duration(t, s.minutes)}
          </p>
        </div>
        <Button variant="ghost" size="icon" className="-mr-2 -mt-1" aria-label={t('booking.remove', { service: pick(s.name) })} onClick={() => onPick(() => null)}>
          <X aria-hidden />
        </Button>
      </div>
      {groups.map((g) => {
        const of = s.options.filter((o) => o.groupKey === g);
        const required = of.some((o) => o.required);
        const value = of.find((o) => p.optionIds.includes(o.id))?.id ?? (required ? null : 'none');
        return (
          <div key={g}>
            <p className="mb-2 font-bold">{t(missing.includes(g) ? 'booking.variation_needed' : 'booking.variation')}</p>
            <Choices
              label={`${pick(s.name)}: ${t('booking.variation')}`}
              value={value}
              onValue={(v) =>
                v === 'none'
                  ? of
                      .filter((o) => p.optionIds.includes(o.id))
                      .forEach((o) => {
                        change(o.id, false);
                      })
                  : change(v, true)
              }
              options={[
                ...of.map((o) => ({ value: o.id, label: pick(o.name), hint: effect(o) })),
                ...(required ? [] : [{ value: 'none', label: t('booking.not_sure'), hint: t('booking.not_sure_hint') }]),
              ]}
              className="sm:grid-cols-3"
            />
          </div>
        );
      })}
      {extras.length > 0 && (
        <fieldset>
          <legend className="font-bold">{t('booking.extras')}</legend>
          {extras.map((o) => {
            const clash = s.options.filter((x) => p.optionIds.includes(x.id) && x.id !== o.id && (x.excludes.includes(o.id) || o.excludes.includes(x.id)));
            return (
              <Checkbox
                key={o.id}
                label={pick(o.name)}
                hint={clash.length ? t('booking.replaces', { option: clash.map((x) => pick(x.name)).join(', '), effect: effect(o) }) : effect(o)}
                checked={p.optionIds.includes(o.id)}
                onCheckedChange={(v) => change(o.id, v === true)}
              />
            );
          })}
        </fieldset>
      )}
      {people.length > 0 && (
        <div>
          <Field label={t('booking.person')} className="sm:max-w-sm">
            <Select
              value={p.staffId ?? ''}
              onChange={(e) => {
                const staffId = e.target.value || null;
                onPick((now) => ({ ...now, staffId }));
              }}
            >
              <option value="">{t('booking.anyone')}</option>
              {people.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          {person && (
            <Link className="mt-1 inline-flex min-h-11 items-center underline underline-offset-4" to={`/people/${person.slug}?${writePlan(plan)}`}>
              {t('booking.about', { name: person.name })}
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
