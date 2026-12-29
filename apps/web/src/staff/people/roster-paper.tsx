import { addDays } from '@tbl/domain';
import { createPortal } from 'react-dom';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useFigures } from '../insight/format.ts';
import { useHours } from './parts.tsx';
import type { Roster, RosterPerson } from './roster.tsx';

type Cell = RosterPerson['days'][number];

/**
 * The week for the wall of the staff room. Everyone reads it there, so leave is only a day off, and requests, hours in
 * total and thin spots stay on the screen.
 */
export function RosterPaper({ d, from, asOf }: { d: Roster; from: string; asOf: number }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const { moment } = useFigures();
  const people = d.people.filter((p) => !p.lastDay || p.lastDay >= from);
  return createPortal(
    <div data-roster-paper aria-hidden className="hidden text-black">
      <style>
        {
          '@media print { @page { size: A4 landscape; margin: 10mm } body > :not([data-roster-paper]) { display: none !important } body > [data-roster-paper] { display: block; font-size: 3.4mm; line-height: 1.35 } [data-roster-paper] thead { display: table-header-group } [data-roster-paper] tr { break-inside: avoid } }'
        }
      </style>
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="pb-[1em] text-left">
          <span className="block font-serif text-[1.8em] font-bold leading-tight">{t('people.roster')}</span>
          {branch.name}, {t('people.week_range', { from: localDate(from, 'short'), to: localDate(addDays(from, 6), 'full') })}
        </caption>
        <thead>
          <tr>
            <th scope="col" className="w-[16%] border border-black p-[0.4em] align-bottom">
              {t('common.name')}
            </th>
            {d.dates.map((x) => (
              <th key={x.date} scope="col" className="border border-black p-[0.4em] align-bottom">
                {localDate(x.date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id} className="align-top">
              <th scope="row" className="border border-black p-[0.4em] [overflow-wrap:anywhere]">
                {p.name}
              </th>
              {p.days.map((c) => (
                <td key={c.date} className="tabular border border-black p-[0.4em]">
                  <PaperCell p={p} c={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-[1em]">{t('people.paper_as_of', { time: moment(asOf) })}</p>
    </div>,
    document.body,
  );
}

function PaperCell({ p, c }: { p: RosterPerson; c: Cell }) {
  const { t } = useI18n();
  const { span } = useHours();
  if (p.lastDay && p.lastDay < c.date) return '–';
  const entries = c.leave === 'approved' ? [] : c.entries.filter((e) => e.kind !== 'off');
  if (entries.length === 0) return t(c.elsewhere && c.leave !== 'approved' ? 'people.elsewhere' : 'people.day_off');
  return (
    <>
      {entries.map((e) =>
        e.kind === 'work' ? (
          <strong key={`${e.kind}${e.starts}`} className="block">
            {span(e)}
          </strong>
        ) : (
          <span key={`${e.kind}${e.starts}`} className="block">
            {t(`people.span.${e.kind === 'break' ? 'break' : 'training'}`, { span: span(e) })}
          </span>
        ),
      )}
      {c.elsewhere && <span className="block">{t('people.elsewhere')}</span>}
    </>
  );
}
