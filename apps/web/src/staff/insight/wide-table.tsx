import type { ReactNode } from 'react';
import { Table } from '@/components/ui';
import { cn } from '@/lib/cn';
import { List } from '../stock/parts.tsx';

export interface WideRow {
  key: string;
  title: string;
  /** By the key of the column. A total leaves out what cannot be added up. */
  cells: Record<string, ReactNode>;
  total?: boolean;
}

/**
 * A table with more columns than a phone has room for. There each row becomes a block: the figure that matters stands beside the
 * name, and the others below it with their own labels.
 */
export function WideTable({ caption, name, columns, lead, rows }: { caption: string; name: string; columns: { key: string; label: string }[]; lead: string; rows: WideRow[] }) {
  const main = columns.find((c) => c.key === lead);
  return (
    <>
      <div className="sm:hidden">
        <List label={caption}>
          {rows.map((r) => (
            <li key={r.key} className={cn('px-4 py-3', r.total && 'bg-muted')}>
              <div className="flex flex-wrap items-start justify-between gap-x-4">
                <p className="min-w-0 flex-1 basis-32 font-bold">{r.title}</p>
                <p className="ml-auto text-right">
                  <span className="tabular block font-bold">{r.cells[lead]}</span>
                  <span className="block text-sm text-muted-foreground">{main?.label}</span>
                </p>
              </div>
              <dl className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,6.5rem),1fr))] gap-x-4 gap-y-1 text-sm">
                {columns
                  .filter((c) => c.key !== lead && r.cells[c.key] !== undefined)
                  .map((c) => (
                    <div key={c.key}>
                      <dt className="text-muted-foreground">{c.label}</dt>
                      <dd className="tabular">{r.cells[c.key]}</dd>
                    </div>
                  ))}
              </dl>
            </li>
          ))}
        </List>
      </div>
      <Table caption={caption} className="hidden sm:block" head={[{ key: 'name', label: name }, ...columns.map((c) => ({ ...c, align: 'right' as const }))]}>
        {rows.map((r) => (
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
    </>
  );
}
