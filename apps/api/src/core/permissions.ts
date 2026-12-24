export const ROLES = ['owner', 'manager', 'reception', 'practitioner', 'stock', 'finance'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Which roles hold each permission. Holding one is necessary but not sufficient:
 * outlet, assignment and purpose are checked as well. Owners hold no care.* permission,
 * so private care access always needs an explicit, expiring grant.
 */
export const PERMISSIONS = {
  'branch.read': ['owner', 'manager', 'reception', 'practitioner', 'stock', 'finance'],
  'branch.manage': ['owner', 'manager'],
  'policy.publish': ['owner', 'manager'],
  'features.manage': ['owner'],
  'catalog.manage': ['owner', 'manager'],
  'staff.read': ['owner', 'manager', 'reception'],
  'staff.manage': ['owner', 'manager'],
  'access.manage': ['owner'],
  'profile.own': ['practitioner'],
  'roster.manage': ['owner', 'manager'],
  'visits.read': ['owner', 'manager', 'reception'],
  'visits.write': ['owner', 'manager', 'reception'],
  'visits.override': ['owner', 'manager'],
  'visits.own': ['practitioner'],
  'clients.read': ['owner', 'manager', 'reception'],
  'clients.write': ['owner', 'manager', 'reception'],
  'clients.merge': ['owner', 'manager'],
  'care.read': ['practitioner'],
  'care.write': ['practitioner'],
  'care.grant': ['owner', 'manager'],
  'forms.manage': ['owner', 'manager'],
  'stages.work': ['practitioner'],
  'stages.supervise': ['owner', 'manager'],
  'resets.work': ['owner', 'manager', 'reception', 'practitioner'],
  'changes.propose': ['owner', 'manager', 'reception', 'practitioner'],
  'cases.manage': ['owner', 'manager'],
  'cases.open': ['owner', 'manager', 'reception'],
  'pos.sell': ['owner', 'manager', 'reception'],
  'pos.adjust': ['owner', 'manager'],
  'tenders.verify': ['owner', 'manager', 'reception', 'finance'],
  'refunds.approve': ['owner', 'manager'],
  'drawer.operate': ['owner', 'manager', 'reception'],
  'drawer.approve': ['owner', 'manager'],
  'ledger.read': ['owner', 'finance'],
  'ledger.manage': ['owner', 'finance'],
  'payouts.manage': ['owner', 'finance'],
  'payouts.own': ['practitioner', 'reception', 'manager', 'stock'],
  'plans.manage': ['owner', 'manager'],
  'credit.issue': ['owner', 'manager'],
  'expenses.submit': ['owner', 'manager', 'finance', 'stock'],
  'expenses.approve': ['owner', 'finance'],
  'stock.read': ['owner', 'manager', 'stock', 'practitioner', 'reception'],
  'stock.manage': ['owner', 'manager', 'stock'],
  'stock.approve': ['owner', 'manager'],
  'equipment.manage': ['owner', 'manager'],
  'time.own': ['manager', 'reception', 'practitioner', 'stock', 'finance'],
  'time.manage': ['owner', 'manager'],
  'day.run': ['owner', 'manager', 'reception'],
  'day.close': ['owner', 'manager'],
  'reports.sales': ['owner', 'manager', 'finance'],
  'reports.capacity': ['owner', 'manager'],
  'reports.margin': ['owner', 'finance'],
  'marketing.manage': ['owner', 'manager'],
  'reviews.moderate': ['owner', 'manager'],
  'privacy.manage': ['owner', 'manager'],
  'audit.read': ['owner', 'manager'],
  'ops.read': ['owner'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export interface Grant {
  role: Role;
  /** Null covers every outlet and is only valid for owners. */
  branchId: string | null;
}

export function permits(grants: readonly Grant[], permission: Permission, branchId: string | null): boolean {
  const roles = PERMISSIONS[permission] as readonly Role[];
  return grants.some((g) => roles.includes(g.role) && (g.branchId === null || (branchId !== null && g.branchId === branchId)));
}

export function permissionsFor(grants: readonly Grant[], branchId: string): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => permits(grants, p, branchId));
}
