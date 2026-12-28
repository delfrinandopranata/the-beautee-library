import type { ReactNode } from 'react';
import { Table } from '@/components/ui';
import { cn } from '@/lib/cn';
import { List } from '../stock/parts.tsx';
import { useFirst } from './charts.tsx';

export interface WideRow {
  key: string;
  title: ReactNode;
  /** By the key of the column. A total leaves out what cannot be added up. */
  cells: Record<string, ReactNode>;
  total?: boolean;
  /** Keys of figures that a phone leaves out, such as a count of nothing. */
  quiet?: string[];
}
interface Column {
  key: string;
  label: string;
}

/** The rows of a wide table on a phone, as blocks: the figure that matters beside the name, and the others below it with their own labels. */
export function PhoneBlocks({ caption, columns, lead, rows }: { caption: string; columns: Column[]; lead: string; rows: WideRow[] }) {
  const main = columns.find((c) => c.key === lead);
  return (
    <div className="sm:hidden">
      <List label={caption}>
        {rows.map((r) => {
          const others = columns.filter((c) => c.key !== lead && r.cells[c.key] !== undefined && !r.quiet?.includes(c.key));
          return (
            <li key={r.key} className={cn('px-4 py-3', r.total && 'bg-muted')}>
              <div className="flex flex-wrap items-start justify-between gap-x-4">
                <div className="min-w-0 flex-1 basis-32 font-bold">{r.title}</div>
                <p className="ml-auto text-right">
                  <span className="tabular block font-bold">{r.cells[lead]}</span>
                  {r.title !== main?.label && <span className="block text-sm text-muted-foreground">{main?.label}</span>}
                </p>
              </div>
              {others.length > 0 && (
                <dl className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,6.5rem),1fr))] gap-x-4 gap-y-1 text-sm">
                  {others.map((c) => (
                    <div key={c.key}>
                      <dt className="text-muted-foreground">{c.label}</dt>
                      <dd className="tabular">{r.cells[c.key]}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          );
        })}
      </List>
    </div>
  );
}

/** A table with more columns than a phone has room for. There each row becomes a block. */
export function WideTable({ caption, name, columns, lead, rows }: { caption: string; name: string; columns: Column[]; lead: string; rows: WideRow[] }) {
  const { shown, toggle } = useFirst(
    rows.filter((r) => !r.total),
    caption,
  );
  // The total always counts every row, also those that are not shown.
  const visible = [...shown, ...rows.filter((r) => r.total)];
  return (
    <>
      <PhoneBlocks caption={caption} columns={columns} lead={lead} rows={visible} />
      <Table
        caption={caption}
        className="hidden sm:block max-lg:[&_td]:px-3 max-lg:[&_th]:px-3"
        head={[{ key: 'name', label: name }, ...columns.map((c) => ({ ...c, align: 'right' as const }))]}
      >
        {visible.map((r) => (
          <tr key={r.key}>
            <th scope="row">{r.title}</th>
            {columns.map((c) => (
              <td key={c.key} className={cn('tabular text-right', (r.total || c.key === lead) && 'font-bold')}>
                {r.cells[c.key]}
              </td>
            ))}
          </tr>
        ))}
      </Table>
      {toggle}
    </>
  );
}
