import { describe, expect, it } from 'vitest';
import { placeOf } from './notice-places.ts';

const all = () => true;
const n = (kind: string, params = {}, visitId: string | null = null) => ({ kind, params, visitId, branchId: 'a' });

describe('where a notice leads', () => {
  it('opens the page of the request', () => {
    expect(placeOf(n('sale_voided', { saleId: 'inv_1' }), 'a', all)).toBe('/team/till/inv_1');
    expect(placeOf(n('unit_fault', { unitId: 'u' }), 'a', all)).toBe('/team/equipment/u');
    expect(placeOf(n('refund_declined'), 'a', all)).toBe('/team/refunds');
    expect(placeOf(n('payslip_paid', { periodId: 'p', statementId: 's' }), 'a', all)).toBe('/team/my-earnings?period=p&statement=s');
    expect(placeOf(n('day_end', { from: '2026-12-29', to: '2026-12-29' }), 'a', all)).toBe('/team/overview?period=custom&from=2026-12-29&to=2026-12-29');
    expect(placeOf(n('expiry_soon'), 'a', (p) => p === 'branch.manage')).toBe('/team/expiry-dates');
    expect(placeOf(n('task_new'), 'a', (p) => p === 'branch.read')).toBe('/team/tasks');
    expect(placeOf(n('cover_asked', { from: '2027-01-05' }), 'a', (p) => p === 'time.own')).toBe('/team/time?week=2027-01-05');
    expect(placeOf(n('swap_waits', { from: '2027-01-05' }), 'a', (p) => p === 'roster.manage')).toBe('/team/roster?week=2027-01-05');
    expect(placeOf(n('board_new'), 'a', (p) => p === 'branch.read')).toBe('/team/board');
    expect(placeOf(n('fee_kept', {}, 'vis_1'), 'a', all)).toBe('/team/calendar?visit=vis_1');
  });
  it('opens the complaint, not the visit it is about, and its outcome for the desk', () => {
    expect(placeOf(n('case_new', { caseId: 'c' }, 'vis_1'), 'a', all)).toBe('/team/cases/c');
    expect(placeOf(n('case_new', { caseId: 'c' }, 'vis_1'), 'a', (p) => p === 'cases.open')).toBeNull();
    expect(placeOf(n('complaint_done', { caseId: 'c' }, 'vis_1'), 'a', (p) => p === 'cases.open')).toBe('/team/cases?tab=resolved');
  });
  it('leads nowhere without the permission, in another outlet, or for a kind without a page', () => {
    expect(placeOf(n('order_approved', { orderId: 'o' }), 'a', () => false)).toBeNull();
    expect(placeOf(n('order_approved', { orderId: 'o' }), 'b', all)).toBeNull();
    expect(placeOf(n('account_reset_code'), 'a', all)).toBeNull();
  });
});
