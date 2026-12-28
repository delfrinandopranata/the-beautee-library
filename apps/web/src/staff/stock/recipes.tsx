import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty, Field, Loaded, Note, Select, Sheet, TabPanel, Tabs } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useKept } from '../memory.ts';
import { List, NumberInput, type Product, ProductPicker, Row, useAmount } from './parts.tsx';
import { productsQuery } from './products.tsx';

const STAGES = ['prep', 'hands_on', 'processing', 'rinse', 'cleanup'] as const;
type Stage = (typeof STAGES)[number];
interface Line {
  productId: string;
  qty: number;
  stageKind: Stage;
  optionId: string | null;
  optionName?: string | null;
  optionGone: boolean;
  cost: number | null;
}
interface Service {
  id: string;
  name: Bilingual;
  stages: Stage[];
  options: { id: string; name: Bilingual }[];
  recipe: { number: number; effectiveAt: number; lines: Line[] } | null;
  expectedCost: number | null;
  actual: { visits: number; average: number | null; waste: number | null } | null;
}

/** The newest purchase cost of 1000 ml, grams or pieces. */
interface Cost {
  productId: string;
  cost: number | null;
}

export default function Recipes() {
  const { t } = useI18n();
  const branch = useBranch();
  const [view, setView] = useKept('recipes.view', 'recipes');
  const [edit, setEdit] = useState<Service | null>(null);
  const query = useQuery({
    queryKey: ['stock', branch.id, 'recipes'],
    queryFn: () => get<{ services: Service[]; costs: Cost[] }>(`/v1/branches/${branch.id}/stock/recipes?days=90`),
  });
  const products = useQuery(productsQuery(branch.id));
  return (
    <>
      <PageHeader title={t('stock.recipes')} description={t('stock.recipes_hint')} />
      <Tabs
        label={t('stock.recipes')}
        value={view}
        onValue={setView}
        tabs={[
          { value: 'recipes', label: t('stock.per_service') },
          { value: 'short', label: t('stock.shortages') },
        ]}
      >
        <TabPanel value="recipes">
          <Loaded query={query}>
            {({ services, costs }) =>
              services.length === 0 ? (
                <Empty title={t('stock.no_services')}>{t('stock.no_services_hint')}</Empty>
              ) : (
                <Loaded query={products}>
                  {(p) => (
                    <>
                      <List label={t('stock.recipes')}>
                        {services.map((s) => (
                          <ServiceRow key={s.id} s={s} products={p.products} onEdit={() => setEdit(s)} />
                        ))}
                      </List>
                      {edit && <RecipeForm key={edit.id} service={edit} others={services} costs={costs} products={p.products} onClose={() => setEdit(null)} />}
                    </>
                  )}
                </Loaded>
              )
            }
          </Loaded>
        </TabPanel>
        <TabPanel value="short">
          <Shortages products={products.data?.products ?? []} />
        </TabPanel>
      </Tabs>
    </>
  );
}

function ServiceRow({ s, products, onEdit }: { s: Service; products: Product[]; onEdit(): void }) {
  const { t, pick, money } = useI18n();
  const { amount } = useAmount();
  const lines = s.recipe?.lines ?? [];
  return (
    <Row
      title={pick(s.name)}
      detail={
        lines.length === 0 ? (
          t('stock.no_recipe')
        ) : (
          <>
            <ul>
              {lines.map((l) => {
                const p = products.find((x) => x.id === l.productId);
                const option = s.options.find((o) => o.id === l.optionId);
                return (
                  <li key={`${l.productId}${l.stageKind}${l.optionId}${l.optionName}`}>
                    {t('stock.recipe_line', { name: p?.name ?? '', amount: amount(l.qty, p?.baseUnit ?? 'pc') })}
                    {option && ` (${pick(option.name)})`}
                    {l.optionGone && <strong className="text-attention"> {t('stock.option_gone', { name: l.optionName ?? '' })}</strong>}
                  </li>
                );
              })}
            </ul>
            <p className="mt-1">{s.expectedCost === null ? t('stock.cost_unknown') : t('stock.cost_expected', { cost: money(s.expectedCost) })}</p>
          </>
        )
      }
      end={
        <Button variant="outline" onClick={onEdit} aria-label={`${t(s.recipe ? 'stock.change_recipe' : 'stock.write_recipe')}: ${pick(s.name)}`}>
          {s.recipe ? t('stock.change_recipe') : t('stock.write_recipe')}
        </Button>
      }
    >
      {s.actual && (
        <p className="mt-1 text-sm">
          {s.actual.average === null ? t('stock.cost_actual_unknown', { n: s.actual.visits }) : t('stock.cost_actual', { cost: money(s.actual.average), n: s.actual.visits })}
          {s.actual.waste ? ` ${t('stock.cost_waste', { cost: money(s.actual.waste) })}` : ''}
        </p>
      )}
    </Row>
  );
}

interface Draft {
  key: string;
  productId: string;
  qty: number | null;
  stageKind: Stage;
  optionId: string;
}

interface FormProps {
  service: Service;
  others: Service[];
  costs: Cost[];
  products: Product[];
  onClose(): void;
}
function RecipeForm({ service, others, costs, products, onClose }: FormProps) {
  const { t, pick, money } = useI18n();
  const branch = useBranch();
  const stages = STAGES.filter((s) => service.stages.includes(s));
  const usual = stages.find((s) => s === 'hands_on') ?? stages[0] ?? 'hands_on';
  const [lines, setLines] = useState<Draft[]>(() =>
    (service.recipe?.lines ?? [])
      .filter((l) => !l.optionGone)
      .map((l) => ({ key: crypto.randomUUID(), productId: l.productId, qty: l.qty, stageKind: l.stageKind, optionId: l.optionId ?? '' })),
  );
  const save = useAction({ refresh: [['stock', branch.id, 'recipes']], onDone: onClose });
  const change = (key: string, patch: Partial<Draft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const usable = products.filter((p) => p.status === 'active' && p.kind !== 'retail');
  // What belongs to a variation stays behind, because the other service has its own variations.
  const common = (s: Service) => (s.recipe?.lines ?? []).filter((l) => !l.optionId && !l.optionGone && usable.some((p) => p.id === l.productId));
  const similar = others.filter((s) => s.id !== service.id && common(s).length > 0);
  const start = (from: Service | undefined) => {
    const copied = new Map<string, Draft>();
    for (const l of from ? common(from) : []) {
      const stageKind = stages.includes(l.stageKind) ? l.stageKind : usual;
      const key = `${l.productId}:${stageKind}`;
      const same = copied.get(key);
      copied.set(key, { key: same?.key ?? crypto.randomUUID(), productId: l.productId, qty: (same?.qty ?? 0) + l.qty, stageKind, optionId: '' });
    }
    setLines([...copied.values()]);
  };
  const each = lines.filter((l) => !l.optionId);
  const priced = each.map((l) => {
    const per = costs.find((c) => c.productId === l.productId)?.cost ?? null;
    return per === null || !l.qty ? null : Math.round((per * l.qty) / 1000);
  });
  const total = priced.some((c) => c === null) ? null : priced.reduce<number>((a, c) => a + (c ?? 0), 0);
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('stock.recipe_for', { name: pick(service.name) })}
      description={t('stock.recipe_form_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={lines.some((l) => !l.qty)}
          onClick={() =>
            save.run({
              path: `/v1/services/${service.id}/recipes`,
              body: {
                basedOn: service.recipe?.number ?? 0,
                lines: lines.map(({ productId, qty, stageKind, optionId }) => ({ productId, qty, stageKind, optionId: optionId || null })),
              },
            })
          }
        >
          {t('stock.save_recipe')}
        </Button>
      }
    >
      <div className="grid gap-6">
        {usable.length === 0 && (
          <Note tone="attention">
            {t('stock.no_products_hint')}{' '}
            <Link className="underline underline-offset-4" to="/team/stock">
              {t('stock.title')}
            </Link>
          </Note>
        )}
        {lines.length === 0 && similar.length > 0 && (
          <Field label={t('stock.recipe_from')} hint={t('stock.recipe_from_hint')} optional>
            <Select value="" onChange={(e) => start(similar.find((s) => s.id === e.target.value))}>
              <option value="">{t('stock.recipe_empty')}</option>
              {similar.map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s.name)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <ProductPicker
          label={t('stock.add_line')}
          products={usable}
          onPick={(p) => setLines([...lines, { key: crypto.randomUUID(), productId: p.id, qty: null, stageKind: usual, optionId: '' }])}
        />
        {lines.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {lines.map((l) => {
              const p = products.find((x) => x.id === l.productId);
              if (!p) return null;
              return (
                <li key={l.key} className="grid gap-3 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <h3>{p.name}</h3>
                    <Button variant="ghost" size="icon" aria-label={t('stock.remove_line', { name: p.name })} onClick={() => setLines(lines.filter((x) => x !== l))}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label={t('stock.per_visit')}>
                      <NumberInput value={l.qty} onValue={(qty) => change(l.key, { qty })} unit={t(`stock.unit.${p.baseUnit}`)} />
                    </Field>
                    <Field label={t('stock.used_during')}>
                      <Select value={l.stageKind} onChange={(e) => change(l.key, { stageKind: e.target.value as Stage })}>
                        {stages.map((s) => (
                          <option key={s} value={s}>
                            {t(`stock.stage.${s}`)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {service.options.length > 0 && (
                      <Field label={t('stock.used_for')}>
                        <Select value={l.optionId} onChange={(e) => change(l.key, { optionId: e.target.value })}>
                          <option value="">{t('stock.every_client')}</option>
                          {service.options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {t('stock.only_with', { name: pick(o.name) })}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {each.length > 0 && each.every((l) => l.qty) && <p role="status">{total === null ? t('stock.cost_unknown') : t('stock.cost_expected', { cost: money(total) })}</p>}
      </div>
    </Sheet>
  );
}

interface ShortSheet {
  visitId: string;
  code: string;
  title_id: string;
  title_en: string;
  at: number;
  shortages: { productId: string; qty: number }[];
}
function Shortages({ products }: { products: Product[] }) {
  const { t, pick, date } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['stock', branch.id, 'usage-review'], queryFn: () => get<{ sheets: ShortSheet[] }>(`/v1/branches/${branch.id}/stock/usage-review`) });
  return (
    <Loaded query={query}>
      {({ sheets }) =>
        sheets.length === 0 ? (
          <Empty title={t('stock.no_shortages')}>{t('stock.no_shortages_hint')}</Empty>
        ) : (
          <>
            <p className="mb-4 max-w-prose text-muted-foreground">{t('stock.shortages_hint')}</p>
            <List label={t('stock.shortages')}>
              {sheets.map((s) => (
                <Row
                  key={`${s.visitId}${s.title_id}`}
                  title={pick({ id: s.title_id, en: s.title_en })}
                  detail={
                    <>
                      {t('stock.visit_on', { code: s.code, date: date(s.at, branch.timeZone) })}
                      {s.shortages.map((x) => {
                        const p = products.find((y) => y.id === x.productId);
                        return (
                          <span key={x.productId} className="block">
                            {t('stock.short_line', { name: p?.name ?? '', amount: amount(x.qty, p?.baseUnit ?? 'pc') })}
                          </span>
                        );
                      })}
                    </>
                  }
                  end={
                    <Button variant="outline" asChild>
                      <Link to={`/team/usage/${s.visitId}`} state={{ from: 'recipes' }}>
                        {t('stock.correct_use')}
                      </Link>
                    </Button>
                  }
                />
              ))}
            </List>
          </>
        )
      }
    </Loaded>
  );
}
