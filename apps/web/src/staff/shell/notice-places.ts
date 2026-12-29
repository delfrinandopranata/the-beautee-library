import type { Notice } from '@/components/notices';

/** The page an answer to a request leads to, and who may open it. Entries in braces are filled from the notice. */
const PLACES: Record<string, readonly [path: string, permissions: readonly string[]]> = {
  absence: ['/team/attendance', ['time.manage']],
  hours: ['/team/attendance', ['time.manage']],
  waiver: ['/team/deposits', ['visits.override']],
  leave: ['/team/time', ['time.own']],
  shift: ['/team/time?week={from}', ['time.own']],
  expiry: ['/team/expiry-dates', ['branch.manage']],
  cover: ['/team/time?week={from}', ['time.own']],
  swap: ['/team/roster?week={from}', ['roster.manage']],
  task: ['/team/tasks', ['branch.read']],
  board: ['/team/board', ['branch.read']],
  clock: ['/team/time', ['time.own']],
  day: ['/team/overview?period=custom&from={from}&to={to}', ['reports.sales']],
  payslip: ['/team/my-earnings?period={periodId}&statement={statementId}', ['payouts.own']],
  earning: ['/team/my-earnings', ['payouts.own']],
  refund: ['/team/refunds', ['pos.sell', 'ledger.read']],
  journal: ['/team/ledger', ['ledger.read']],
  adjustment: ['/team/payouts', ['payouts.manage']],
  expense: ['/team/expenses', ['expenses.submit', 'expenses.approve']],
  sale: ['/team/till/{saleId}', ['pos.sell', 'ledger.read']],
  drawer: ['/team/drawer', ['drawer.operate']],
  order: ['/team/purchases/{orderId}', ['stock.manage']],
  transfer: ['/team/transfers', ['stock.manage']],
  unit: ['/team/equipment/{unitId}', ['equipment.manage', 'resets.work']],
  count: ['/team/counts', ['stock.manage']],
  case: ['/team/cases/{caseId}', ['cases.manage']],
  privacy: ['/team/privacy?request={requestId}', ['privacy.manage']],
  complaint: ['/team/cases?tab=resolved', ['cases.open']],
};

/** Where a notice leads for this person, or null when there is nothing for them to open in the outlet they are in. */
export function placeOf(n: Pick<Notice, 'kind' | 'visitId' | 'branchId' | 'params'>, branchId: string, can: (permission: string) => boolean): string | null {
  // Whoever gave a visit away can only see it on the calendar. Its record is for the person who has it now.
  if (n.kind === 'team_visit_given' && !can('visits.read')) return null;
  // News of a complaint or a fee names the visit it is about, but it is handled on its own page.
  if (n.visitId && !n.params.caseId && n.kind !== 'waiver_waits')
    return can('visits.read') ? `/team/calendar?visit=${n.visitId}` : can('care.read') || can('stages.work') ? `/team/care/${n.visitId}` : null;
  const [path, permissions] = PLACES[n.kind.split('_')[0] ?? ''] ?? [null, []];
  if (!path || n.branchId !== branchId || !permissions.some(can)) return null;
  return path.replace(/\{(\w+)\}/g, (_, key: string) => String(n.params[key] ?? ''));
}
