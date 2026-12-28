import { type ReactNode, useId, useState } from 'react';
import { Button, Table } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export interface BarRow {
  key: string;
  label: string;
  value: number | null;
  /** The figure it is measured against, drawn as an open outline behind the filled bar. */
  against?: number;
  /** Shown instead of the written value, for example "4 of 6 hours". */
  text?: string;
  /** Said when there is no value. */
  missing?: string;
}

/** A list this long is shown whole, such as two weeks by day. A longer one starts with its first rows. */
const WHOLE = 15;
const FIRST = 10;

/** The first rows of a long list, and the button that shows the rest. The caller puts the rows that matter most first. */
export function useFirst<T>(rows: T[], what: string) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const long = rows.length > WHOLE;
  return {
    shown: long && !all ? rows.slice(0, FIRST) : rows,
    toggle: long && (
      <Button variant="outline" className="no-print mt-3" aria-expanded={all} onClick={() => setAll((x) => !x)}>
        {all ? t('insight.show_first', { n: FIRST }) : t('insight.show_all', { n: rows.length })}
        <span className="sr-only">: {what}</span>
      </Button>
    ),
  };
}

/**
 * Horizontal bars drawn by hand, one hue, every value written beside its bar. When two figures are
 * compared, one is filled and the other is an open outline, so the difference never rests on colour.
 * The same numbers are available as a table.
 */
export function Bars({
  title,
  hint,
  rows,
  format,
  legend,
  max,
  valueHead,
}: {
  title: string;
  hint?: ReactNode;
  rows: BarRow[];
  format(n: number): string;
  legend?: { value: string; against: string };
  max?: number;
  valueHead: string;
}) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  const id = useId();
  const { shown, toggle } = useFirst(rows, title);
  const top = max ?? Math.max(1, ...rows.flatMap((r) => [r.value ?? 0, r.against ?? 0]));
  const width = (n: number) => `${Math.max(0, Math.min(100, (n / top) * 100))}%`;
  return (
    <figure className="mb-8" aria-labelledby={id}>
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={id}>{title}</h2>
          {hint && <p className="mt-1 max-w-prose text-muted-foreground">{hint}</p>}
        </div>
        <Button variant="link" className="min-h-11" aria-pressed={table} onClick={() => setTable((x) => !x)}>
          {t(table ? 'insight.as_chart' : 'insight.as_table')}
        </Button>
      </figcaption>
      {table ? (
        <Table
          caption={title}
          head={[
            { key: 'l', label: t('insight.what') },
            { key: 'v', label: valueHead, align: 'right' },
            ...(legend ? [{ key: 'a', label: legend.against, align: 'right' as const }] : []),
          ]}
        >
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              <td className="tabular text-right">{r.value === null ? (r.missing ?? t('common.unavailable')) : format(r.value)}</td>
              {legend && <td className="tabular text-right">{r.against === undefined ? '' : format(r.against)}</td>}
            </tr>
          ))}
        </Table>
      ) : (
        <>
          {legend && (
            <p className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm" aria-hidden>
              <span className="inline-flex items-center gap-2">
                <svg width="20" height="12" aria-hidden="true">
                  <rect width="20" height="12" rx="3" className="fill-primary" />
                </svg>
                {legend.value}
              </span>
              <span className="inline-flex items-center gap-2">
                <svg width="20" height="12" aria-hidden="true">
                  <rect x="1" y="1" width="18" height="10" rx="3" className="fill-none stroke-input" strokeWidth="2" />
                </svg>
                {legend.against}
              </span>
            </p>
          )}
          <ul className="grid gap-3">
            {shown.map((r) => (
              <li key={r.key} className="grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-center">
                <span className="flex flex-wrap justify-between gap-x-3 sm:block">
                  <span className="min-w-0 flex-1 basis-24 break-words font-bold">{r.label}</span>
                  <span className="tabular ml-auto shrink-0 text-right text-sm sm:hidden">{written(r, format, t('common.unavailable'))}</span>
                </span>
                <span className="flex items-center gap-3">
                  <svg className="h-4 min-w-0 flex-1 overflow-visible" width="100%" aria-hidden>
                    <line x1="0" x2="100%" y1="15.5" y2="15.5" className="stroke-border" />
                    {r.value !== null && r.value > 0 && <rect width={width(r.value)} y="2" height="12" rx="3" className="fill-primary" />}
                    {r.against !== undefined && r.against > 0 && <rect width={width(r.against)} y="0" height="15" rx="3" className="fill-none stroke-input" strokeWidth="2" />}
                  </svg>
                  <span className="tabular hidden w-40 shrink-0 text-sm sm:block">{written(r, format, t('common.unavailable'))}</span>
                </span>
              </li>
            ))}
          </ul>
          {toggle}
        </>
      )}
    </figure>
  );
}
const written = (r: BarRow, format: (n: number) => string, none: string) => r.text ?? (r.value === null ? (r.missing ?? none) : format(r.value));

/** What each figure means, always one press away from the figures themselves. */
export function Definitions({ items }: { items: { term: string; text: string }[] }) {
  const { t } = useI18n();
  return (
    <details className="mb-8 max-w-prose">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold underline underline-offset-4">{t('insight.definitions')}</summary>
      <dl className="mt-2 grid gap-3">
        {items.map((i) => (
          <div key={i.term}>
            <dt className="font-bold">{i.term}</dt>
            <dd className="text-muted-foreground">{i.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
