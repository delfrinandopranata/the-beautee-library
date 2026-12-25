import type { Db } from './db.ts';
import { ApiError, forbidden } from './errors.ts';
import { type Grant, type Permission, permits } from './permissions.ts';

export type Locale = 'id' | 'en';

export type Actor =
  | { kind: 'guest'; id: string; csrf: string }
  | {
      kind: 'client';
      id: string;
      userId: string;
      sessionId: string;
      clientId: string;
      name: string;
      csrf: string;
    }
  | {
      kind: 'staff';
      id: string;
      userId: string;
      sessionId: string;
      name: string;
      /** Present when this person also delivers services. */
      staffId: string | null;
      grants: Grant[];
      /** The workspace on this device is hidden until the person proves who they are again. */
      locked: boolean;
      csrf: string;
    }
  | { kind: 'system'; id: string; csrf: string };

export type StaffActor = Extract<Actor, { kind: 'staff' }>;
export type ClientActor = Extract<Actor, { kind: 'client' }>;

export interface Ctx {
  env: Env;
  db: Db;
  actor: Actor;
  requestId: string;
  locale: Locale;
  /** Server time in epoch seconds. Client clocks are never trusted. */
  now: number;
  /** Network address for throttling only. It is hashed before storage. */
  ip: string;
  req: Request;
  /** How often this command was planned again after someone else took the place it had picked. */
  replans?: number;
  setHeader(name: string, value: string): void;
  defer(work: Promise<unknown>): void;
}

export function staff(ctx: Ctx): StaffActor {
  if (ctx.actor.kind !== 'staff') throw new ApiError(401, 'sign_in_required');
  return ctx.actor;
}

export function client(ctx: Ctx): ClientActor {
  if (ctx.actor.kind !== 'client') throw new ApiError(401, 'sign_in_required');
  return ctx.actor;
}

export function can(ctx: Ctx, permission: Permission, branchId: string | null): boolean {
  return ctx.actor.kind === 'staff' && permits(ctx.actor.grants, permission, branchId);
}

/** Require a permission in an outlet. Pass null for settings that span outlets (owners, or any-outlet roles via `anyBranch`). */
export function need(ctx: Ctx, permission: Permission, branchId: string | null): StaffActor {
  const actor = staff(ctx);
  if (!permits(actor.grants, permission, branchId)) throw forbidden();
  return actor;
}

/** Shared records such as the service library are managed by anyone holding the permission in at least one outlet. */
export function needAnywhere(ctx: Ctx, permission: Permission): StaffActor {
  const actor = staff(ctx);
  if (!actor.grants.some((g) => permits([g], permission, g.branchId))) throw forbidden();
  return actor;
}

/** Outlets where this person holds the permission. Null means all of them. */
export function branchesFor(ctx: Ctx, permission: Permission): string[] | null {
  const actor = staff(ctx);
  const hits = actor.grants.filter((g) => permits([g], permission, g.branchId));
  if (hits.some((g) => g.branchId === null)) return null;
  return [...new Set(hits.flatMap((g) => (g.branchId ? [g.branchId] : [])))];
}
