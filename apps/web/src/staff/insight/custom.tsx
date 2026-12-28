import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/chrome';
import { Button, Checkbox, Choices, Confirm, Empty, Failed, Field, Input, Loaded, Note, Select, Sheet, Table } from '@/components/ui';
import { ask, get } from '@/lib/api';
import { isKey, useI18n } from '@/lib/i18n';
import { saveText } from '@/lib/save-file';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { Section } from '../stock/parts.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, type Preset, usePeriod } from './period.tsx';
import { PhoneBlocks } from './wide-table.tsx';

type Unit = 'money' | 'count' | 'minutes' | 'quantity';
/** What may be combined. The server holds the same list and refuses anything else. */
const SETS = {
  sales: { permission: 'reports.sales', dimensions: ['day', 'month', 'kind', 'item', 'staff'], measures: { net: '', discount: '', tax: '', sold: '', bills: '' } },
  visits: {
    permission: 'reports.capacity',
    dimensions: ['day', 'month', 'weekday', 'state', 'source', 'item', 'staff'],
    measures: { visits: '', treatments: '', minutes: '', quoted: 'reports.sales' },
  },
  products: { permission: 'stock.manage', dimensions: ['day', 'month', 'movement', 'item'], measures: { moved: '', moves: '', cost: 'reports.margin' } },
} as const;
type Dataset = keyof typeof SETS;
const DATASETS = Object.keys(SETS) as Dataset[];
type Dimension = (typeof SETS)[Dataset]['dimensions'][number];
type Measure = { [K in Dataset]: keyof (typeof SETS)[K]['measures'] }[Dataset];
const measuresOf = (d: Dataset) => Object.entries(SETS[d].measures) as [Measure, string][];

const ADDS_UP: ReadonlySet<Measure> = new Set<Measure>(['net', 'discount', 'tax', 'sold', 'treatments', 'quoted', 'moves', 'cost']);

interface Definition {
  dataset: Dataset;
  dimensions: Dimension[];
  measures: Measure[];
  from: string;
  to: string;
  branchIds: string[];
}
interface Result {
  asOf: number;
  rows: { branchId: string; keys: string[]; values: (number | null)[] }[];
  more: boolean;
  limit: number;
  units: Unit[];
  branches: { id: string; name: string; timeZone: string; currency: string }[];
}
interface Saved {
  id: string;
  name: string;
  /** `period`: the report follows the calendar. Without it the dates stay as they were saved. */
  definition: (Definition & { period?: Preset | null }) | null;
  version: number;
}

export default function CustomPage() {
  const { t, number, problem, locale } = useI18n();
  const { session, branch, can } = useSession();
  const { moment } = useFigures();
  const period = usePeriod('month', ['week', 'month', 'last_month', 'quarter', 'year'], 366);
  const allowed = DATASETS.filter((d) => can(SETS[d].permission));
  const [dataset, setDataset] = useState<Dataset>(allowed[0] ?? 'sales');
  const [first, setFirst] = useState<Dimension>('item');
  const [second, setSecond] = useState<Dimension | ''>('');
  const [measures, setMeasures] = useState<Measure[]>(
    measuresOf(allowed[0] ?? 'sales')
      .slice(0, 1)
      .map(([m]) => m),
  );
  const [branchIds, setBranches] = useState<string[]>(branch ? [branch.id] : []);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [naming, setNaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const outlets = session?.branches.filter((b) => b.permissions.includes(SETS[dataset].permission)) ?? [];
  const definition: Definition = { dataset, dimensions: second ? [first, second] : [first], measures, ...period.range, branchIds };
  const ready = !period.problem && measures.length > 0 && branchIds.length > 0;
  const q = useQuery({ queryKey: ['custom', locale, definition], queryFn: () => ask<Result>('/v1/reports/custom', definition), enabled: ready, placeholderData: keepPreviousData });
  const list = useQuery({ queryKey: ['saved-reports'], queryFn: () => get<{ items: Saved[] }>('/v1/reports/saved') });
  const remove = useAction({
    refresh: [['saved-reports']],
    success: 'insight.view_removed',
    onDone: () => {
      setSaved(null);
      setRemoving(false);
    },
  });
  const pickSet = (d: Dataset) => {
    setDataset(d);
    setFirst('item');
    setSecond('');
    setMeasures(
      measuresOf(d)
        .slice(0, 1)
        .map(([m]) => m),
    );
    // Another subject can need a permission that an outlet does not give.
    setBranches((ids) => ids.filter((x) => session?.branches.some((b) => b.id === x && b.permissions.includes(SETS[d].permission))));
  };
  const openView = (id: string) => {
    const view = list.data?.items.find((x) => x.id === id) ?? null;
    setSaved(view);
    const d = view?.definition;
    if (!d) return;
    setDataset(d.dataset);
    setFirst(d.dimensions[0] ?? 'item');
    setSecond(d.dimensions[1] ?? '');
    setMeasures(d.measures);
    setBranches(d.branchIds);
    if (d.period && period.presets.some((p) => p === d.period)) period.change({ period: d.period });
    else period.change({ period: 'custom', from: d.from, to: d.to });
  };
  const download = async () => {
    setDownloading(true);
    try {
      const file = await ask<{ filename: string; csv: string; more: boolean; rows: number }>('/v1/reports/custom/export', definition);
      saveText(file.filename, file.csv, 'text/csv;charset=utf-8');
      if (file.more) toast.warning(t('insight.export_cut', { n: number(file.rows) }));
      else toast.success(t('insight.exported', { n: number(file.rows) }));
    } catch (e) {
      toast.error(problem(e));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <div className="max-w-5xl">
      <PageHeader
        title={t('insight.custom')}
        description={t('insight.custom_hint')}
        actions={
          <Button variant="outline" disabled={!ready || !q.data?.rows.length} busy={downloading} onClick={download}>
            <Download aria-hidden /> {t('insight.download')}
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Field label={t('insight.saved_views')} className="min-w-0 basis-72">
          <Select value={saved?.id ?? ''} onChange={(e) => openView(e.target.value)} disabled={!list.data?.items.length}>
            <option value="">{t(list.data && !list.data.items.length ? 'insight.no_views' : 'insight.choose_view')}</option>
            {list.data?.items.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="outline" disabled={!ready} onClick={() => setNaming(true)}>
          {t(saved ? 'insight.view_change' : 'insight.view_save')}
        </Button>
        {saved && (
          <Button variant="ghost" onClick={() => setRemoving(true)}>
            {t('insight.view_remove')}
          </Button>
        )}
      </div>
      {!list.data && list.error && <Failed className="mb-6" part={t('insight.saved_views')} error={list.error} onRetry={() => list.refetch()} />}
      <PeriodPicker period={period} />
      <div className="mb-8 grid gap-5 rounded-xl border border-border bg-card p-4">
        <div>
          <p className="mb-2 font-bold" aria-hidden>
            {t('insight.about')}
          </p>
          <Choices layout="chips" label={t('insight.about')} value={dataset} onValue={pickSet} options={allowed.map((d) => ({ value: d, label: t(`insight.dataset.${d}`) }))} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('insight.group_by')}>
            <Select
              value={first}
              onChange={(e) => {
                setFirst(e.target.value as Dimension);
                if (e.target.value === second) setSecond('');
              }}
            >
              {SETS[dataset].dimensions.map((x) => (
                <option key={x} value={x}>
                  {t(`insight.dim.${x}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('insight.then_by')} optional>
            <Select value={second} onChange={(e) => setSecond(e.target.value as Dimension | '')}>
              <option value="">{t('insight.no_second')}</option>
              {SETS[dataset].dimensions
                .filter((x) => x !== first)
                .map((x) => (
                  <option key={x} value={x}>
                    {t(`insight.dim.${x}`)}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <fieldset>
          <legend className="font-bold">{t('insight.figures')}</legend>
          <div className="flex flex-wrap gap-x-6">
            {measuresOf(dataset)
              .filter(([, p]) => !p || can(p))
              .map(([m]) => (
                <Checkbox
                  key={m}
                  label={t(`insight.measure.${m}`)}
                  checked={measures.includes(m)}
                  disabled={!measures.includes(m) && measures.length >= 4}
                  onCheckedChange={(on) => setMeasures((x) => (on ? [...x, m] : x.filter((y) => y !== m)))}
                />
              ))}
          </div>
        </fieldset>
        {outlets.length > 1 && (
          <fieldset>
            <legend className="font-bold">{t('insight.outlets')}</legend>
            <div className="flex flex-wrap gap-x-6">
              {outlets.map((b) => (
                <Checkbox
                  key={b.id}
                  label={b.name}
                  checked={branchIds.includes(b.id)}
                  disabled={!branchIds.includes(b.id) && branchIds.length >= 5}
                  onCheckedChange={(on) => setBranches((x) => (on ? [...x, b.id] : x.filter((y) => y !== b.id)))}
                />
              ))}
            </div>
          </fieldset>
        )}
      </div>
      {ready ? (
        <Loaded query={q}>
          {(d) => (
            <div aria-busy={q.isPlaceholderData || undefined} className={q.isPlaceholderData ? 'opacity-60' : ''}>
              <ResultView d={d} definition={definition} />
            </div>
          )}
        </Loaded>
      ) : (
        <Note>{t('insight.choose_first')}</Note>
      )}
      {q.data && <p className="mt-4 text-sm text-muted-foreground">{t('insight.as_of', { time: moment(q.data.asOf) })}</p>}
      {naming && (
        <NameSheet
          saved={saved}
          definition={definition}
          period={period.preset === 'custom' ? null : period.preset}
          onClose={(done) => {
            setNaming(false);
            if (done) setSaved(done);
          }}
        />
      )}
      {saved && (
        <Confirm
          open={removing}
          onOpenChange={setRemoving}
          title={t('insight.view_remove_title', { name: saved.name })}
          body={t('insight.view_remove_body')}
          action={t('insight.view_remove')}
          busy={remove.busy}
          onConfirm={() => remove.run({ method: 'DELETE', path: `/v1/reports/saved/${saved.id}` })}
        />
      )}
    </div>
  );
}

function ResultView({ d, definition }: { d: Result; definition: Definition }) {
  const { t, money, number, localDate, locale } = useI18n();
  const { hours } = useFigures();
  // While a new choice loads, the earlier rows still have the earlier number of columns.
  const width = d.rows[0]?.keys.length ?? definition.dimensions.length;
  const dims = definition.dimensions.slice(0, width);
  const measures = definition.measures.slice(0, d.units.length);
  const name = (dim: Dimension | undefined, key: string): string => {
    if (dim === 'day') return /^\d{4}-\d{2}-\d{2}$/.test(key) ? localDate(key, 'medium') : key;
    if (dim === 'month')
      return /^\d{4}-\d{2}$/.test(key)
        ? new Intl.DateTimeFormat(locale === 'en' ? 'en-ID' : 'id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`))
        : key;
    // 4 January 2026 was a Sunday.
    if (dim === 'weekday') return /^[0-6]$/.test(key) ? localDate(`2026-01-${String(4 + Number(key)).padStart(2, '0')}`, 'weekday') : key;
    const word = `insight.${dim === 'movement' ? 'record.stock_' : dim === 'item' || dim === 'staff' ? 'none.' : `${dim}.`}${key}`;
    return isKey(word) ? t(word) : key || t('insight.nobody');
  };
  const write = (v: number | null, unit: Unit | undefined) => (v === null ? t('insight.unknown') : unit === 'money' ? money(v) : unit === 'minutes' ? hours(v) : number(v));
  const several = d.branches.length > 1;
  const outlet = (id: string) => d.branches.find((b) => b.id === id)?.name ?? '';
  const titleOf = (r: (typeof d.rows)[number]) => [...(several ? [outlet(r.branchId)] : []), ...r.keys.map((k, i) => name(dims[i], k))].join(', ');
  const charted = d.rows.length > 1 && d.rows.length <= 31 && d.rows.every((r) => (r.values[0] ?? 0) >= 0);
  // Bills and visits can stand in more than one row, and amounts of stock have different units, so those are not added up.
  const total =
    !d.more &&
    d.rows.length > 1 &&
    measures
      .flatMap((m, i) => {
        const all = d.rows.map((r) => r.values[i] ?? null);
        // Something that two people sold together counts for both.
        if (!ADDS_UP.has(m) || all.includes(null) || (m === 'sold' && dims.includes('staff'))) return [];
        return t('insight.total_of', {
          figure: t(`insight.measure.${m}`),
          amount: write(
            all.reduce<number>((a, v) => a + (v ?? 0), 0),
            d.units[i],
          ),
        });
      })
      .join(' ');
  if (!d.rows.length) return <Empty title={t('insight.no_rows')}>{t('insight.no_rows_hint')}</Empty>;
  return (
    <>
      {charted && (
        <Bars
          title={measures[0] ? t(`insight.measure.${measures[0]}`) : ''}
          valueHead={measures[0] ? t(`insight.measure.${measures[0]}`) : ''}
          format={(n) => write(n, d.units[0])}
          rows={d.rows.map((r) => ({
            key: `${r.branchId}${r.keys.join('|')}`,
            label: titleOf(r),
            value: r.values[0] ?? null,
            missing: t('insight.unknown'),
          }))}
        />
      )}
      <Section title={t('insight.table')}>
        {total && <p className="tabular mb-3">{total}</p>}
        <PhoneBlocks
          caption={t('insight.table')}
          lead={measures[0] ?? ''}
          columns={measures.map((m) => ({ key: m, label: t(`insight.measure.${m}`) }))}
          rows={d.rows.map((r) => ({
            key: `${r.branchId}${r.keys.join('|')}`,
            title: titleOf(r),
            cells: Object.fromEntries(measures.map((m, i) => [m, write(r.values[i] ?? null, d.units[i])])),
          }))}
        />
        <Table
          caption={t('insight.table')}
          className="hidden sm:block"
          head={[
            ...(several ? [{ key: 'o', label: t('common.outlet') }] : []),
            ...dims.map((x) => ({ key: x, label: t(`insight.dim.${x}`) })),
            ...measures.map((m) => ({ key: m, label: t(`insight.measure.${m}`), align: 'right' as const })),
          ]}
        >
          {d.rows.map((r) => (
            <tr key={`${r.branchId}${r.keys.join('|')}`}>
              {several && <td>{outlet(r.branchId)}</td>}
              {r.keys.map((k, i) =>
                i === 0 ? (
                  <th key={dims[i] ?? i} scope="row">
                    {name(dims[i], k)}
                  </th>
                ) : (
                  <td key={dims[i] ?? i}>{name(dims[i], k)}</td>
                ),
              )}
              {r.values.map((v, i) => (
                <td key={measures[i] ?? i} className="tabular text-right">
                  {write(v, d.units[i])}
                </td>
              ))}
            </tr>
          ))}
        </Table>
        {d.more && <Note className="mt-4">{t('insight.rows_cut', { n: d.limit })}</Note>}
      </Section>
    </>
  );
}

function NameSheet({ saved, definition, period, onClose }: { saved: Saved | null; definition: Definition; period: Exclude<Preset, 'custom'> | null; onClose(done?: Saved): void }) {
  const { t, localDate } = useI18n();
  const [name, setName] = useState(saved?.name ?? '');
  const done = (r: { id: string; version: number }) => onClose({ id: r.id, version: r.version, name: name.trim(), definition: { ...definition, period } });
  const save = useAction<{ id: string; version: number }>({ refresh: [['saved-reports']], onDone: done });
  const change = saved
    ? { method: 'PUT' as const, path: `/v1/reports/saved/${saved.id}`, body: { name: name.trim(), definition, period, version: saved.version } }
    : { path: '/v1/reports/saved', body: { name: name.trim(), definition, period } };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run(change);
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} side="center" title={t(saved ? 'insight.view_change' : 'insight.view_save')} description={t('insight.view_hint')}>
      <form onSubmit={submit} className="grid gap-5">
        <Field label={t('common.name')}>
          <Input required maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <p>
          {period
            ? t('insight.view_follows', { period: t(`insight.period.${period}`) })
            : t('insight.view_fixed', { from: localDate(definition.from, 'medium'), to: localDate(definition.to, 'medium') })}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          {saved && (
            <Button
              variant="outline"
              busy={save.busy}
              disabled={!name.trim()}
              onClick={() => save.run({ path: '/v1/reports/saved', body: { name: name.trim(), definition, period } })}
            >
              {t('insight.view_copy')}
            </Button>
          )}
          <Button type="submit" busy={save.busy} disabled={!name.trim()}>
            {t(saved ? 'insight.view_change' : 'insight.view_save')}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
