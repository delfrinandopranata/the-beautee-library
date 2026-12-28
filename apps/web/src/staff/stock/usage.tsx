import { useQuery } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SmallForm } from '@/components/form-sheet';
import { Badge, Button, Card, Empty, Field, Input, Loaded, Note, Select } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../menu/fields.tsx';
import { BackLink, NumberInput, ProductPicker, type Unit, useAmount } from './parts.tsx';

interface UsageLine {
  stageId: string;
  productId: string;
  expected: number;
  actual: number;
  waste: number;
  wasteReason: string;
  lotId: string | null;
  lots: string[];
}
interface UsageItem {
  id: string;
  title: Bilingual;
  hasRecipe: boolean;
  state: string;
  version: number;
  shortages: { productId: string; qty: number }[];
  stages: { id: string; name: Bilingual }[];
  lines: UsageLine[];
}
interface Usage {
  visit: { id: string; code: string; state: string };
  products: { id: string; name: string; sku: string; barcode: string; baseUnit: Unit; packSize: number }[];
  lots: { id: string; productId: string; code: string; expiresOn: string | null; qty: number }[];
  items: UsageItem[];
}

/** Opened from the work screen after a service: what went on the client and what went in the bin. */
export default function UsagePage() {
  const { visitId = '' } = useParams();
  const { t } = useI18n();
  const branch = useBranch();
  const { can } = useSession();
  const { state } = useLocation();
  // The stock keeper comes from the shortages and may not open the visit itself.
  const toVisit = (can('stages.work') || can('stages.supervise')) && state?.from !== 'recipes';
  const query = useQuery({ queryKey: ['stock', branch.id, 'usage', visitId], queryFn: () => get<Usage>(`/v1/branches/${branch.id}/usage/${visitId}`) });
  return (
    <div className="max-w-2xl">
      <PageHeader
        back={toVisit ? <BackLink to={`/team/care/${visitId}`}>{t('stock.to_visit')}</BackLink> : <BackLink to="/team/recipes">{t('stock.recipes')}</BackLink>}
        title={t('stock.usage')}
        description={query.data ? t('stock.usage_hint', { code: query.data.visit.code }) : undefined}
      />
      <Loaded query={query}>
        {(d) => {
          if (!['in_service', 'completed'].includes(d.visit.state)) return <Note tone="attention">{t('error.visit_not_started')}</Note>;
          if (d.items.length === 0) return <Empty title={t('stock.no_usage')}>{t('stock.no_usage_hint')}</Empty>;
          return (
            <div className="grid gap-6">
              {d.items.map((i) => (
                <ItemForm key={`${i.id}:${i.version}`} item={i} data={d} />
              ))}
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}

type Draft = Omit<UsageLine, 'actual' | 'waste' | 'lots'> & { actual: number | null; waste: number | null };

function ItemForm({ item, data }: { item: UsageItem; data: Usage }) {
  const { t, pick, localDate } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const [lines, setLines] = useState<Draft[]>(() => item.lines.map(({ lots: _, ...l }) => ({ ...l, waste: l.waste || null })));
  const [stageId, setStage] = useState(item.stages[0]?.id ?? '');
  const [nothingYet] = useState(item.lines.length === 0);
  const save = useAction({ refresh: [['stock', branch.id]] });
  const change = (at: number, patch: Partial<Draft>) => setLines((all) => all.map((l, i) => (i === at ? { ...l, ...patch } : l)));
  const name = (id: string) => data.products.find((p) => p.id === id);
  const send = () =>
    save.run({
      method: 'PUT',
      path: `/v1/branches/${branch.id}/usage/${data.visit.id}/items/${item.id}`,
      body: {
        version: item.version,
        lines: lines.map((l) => ({
          stageId: l.stageId,
          productId: l.productId,
          lotId: l.lotId,
          actual: l.actual ?? 0,
          waste: l.waste ?? 0,
          wasteReason: l.waste ? l.wasteReason : '',
        })),
      },
    });
  return (
    <Card>
      <SmallForm onSave={send}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2>{pick(item.title)}</h2>
          {item.version > 0 && (
            <Badge tone="success" icon={CircleCheck}>
              {t(item.state === 'recorded' ? 'stock.usage_recorded' : 'stock.usage_assumed')}
            </Badge>
          )}
        </div>
        {item.shortages.length > 0 && (
          <Note tone="attention" className="mb-4" title={t('stock.usage_short')}>
            {item.shortages.map((s) => t('stock.short_line', { name: name(s.productId)?.name ?? '', amount: amount(s.qty, name(s.productId)?.baseUnit ?? 'pc') })).join(', ')}
          </Note>
        )}
        {!item.hasRecipe && lines.length === 0 && <p className="mb-4 text-muted-foreground">{t('stock.usage_no_recipe')}</p>}
        {lines.length > 0 && (
          <ul className="divide-y divide-border">
            {lines.map((l, i) => {
              const p = name(l.productId);
              if (!p) return null;
              const unit = t(`stock.unit.${p.baseUnit}`);
              const lots = data.lots.filter((x) => x.productId === p.id);
              const stage = item.stages.find((s) => s.id === l.stageId);
              return (
                <li key={`${l.stageId}${l.productId}`} className="py-4">
                  <fieldset>
                    <legend className="font-bold">{p.name}</legend>
                    <p className="mb-3 text-sm text-muted-foreground">
                      {stage && pick(stage.name)}
                      {l.expected > 0 && <span className="block">{t('stock.usually', { amount: amount(l.expected, p.baseUnit) })}</span>}
                    </p>
                    <div className="grid grid-cols-2 gap-4">
                      <Field label={t('stock.used')}>
                        <NumberInput value={l.actual} onValue={(actual) => change(i, { actual })} unit={unit} />
                      </Field>
                      <Field label={t('stock.wasted')}>
                        <NumberInput value={l.waste} onValue={(waste) => change(i, { waste })} unit={unit} />
                      </Field>
                    </div>
                    {l.waste ? (
                      <Field label={t('stock.waste_reason')} className="mt-3" needed={!l.wasteReason.trim() && t('common.wrong.missing')}>
                        <Input maxLength={200} value={l.wasteReason} onChange={(e) => change(i, { wasteReason: e.target.value })} />
                      </Field>
                    ) : null}
                    {lots.length > 1 && (
                      <Field label={t('stock.from_lot')} className="mt-3">
                        <Select value={l.lotId ?? ''} onChange={(e) => change(i, { lotId: e.target.value || null })}>
                          <option value="">{t('stock.first_expiring')}</option>
                          {lots.map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.expiresOn ? t('stock.lot_option', { code: x.code, date: localDate(x.expiresOn) }) : x.code}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                  </fieldset>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mb-5">
          <More title={t('stock.add_used')} open={nothingYet}>
            {item.stages.length > 1 && (
              <Field label={t('stock.used_during')}>
                <Select value={stageId} onChange={(e) => setStage(e.target.value)}>
                  {item.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {pick(s.name)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <ProductPicker
              label={t('stock.product')}
              products={data.products.filter((p) => !lines.some((l) => l.stageId === stageId && l.productId === p.id))}
              onPick={(p) => setLines([...lines, { stageId, productId: p.id, expected: 0, actual: null, waste: null, wasteReason: '', lotId: null }])}
            />
          </More>
        </div>
        <Button type="submit" size="wide" busy={save.busy} disabled={lines.length === 0}>
          {t('stock.save_usage')}
        </Button>
      </SmallForm>
    </Card>
  );
}
