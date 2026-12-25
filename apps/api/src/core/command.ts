import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from './context.ts';
import { decrypt, encrypt, newId, sha256 } from './crypto.ts';
import { type Guard, insert, insertMany, type SqlValue, type Statement, sql } from './db.ts';
import { ApiError, conflict, databaseCode, uniqueViolation } from './errors.ts';

export interface EventSpec {
  topic: string;
  branchId?: string | null;
  /** Identifiers only. Never put names, contact details or notes here. */
  payload: Record<string, SqlValue>;
  /** One event exists per key, so a repeated command cannot announce twice. */
  dedupe: string;
  dueAt?: number;
}

export interface AuditSpec {
  action: string;
  target: string;
  branchId?: string | null;
  /** Who did it, where that is not the one who asked: the first owner has no account before the setup is done. */
  actor?: string;
  /** Identifiers, states and amounts only. */
  detail?: Record<string, unknown>;
}

/** Everything a mutation changes. It is committed in one atomic batch. */
export interface Command<T = unknown> {
  status?: ContentfulStatusCode;
  body: T;
  write: (Statement | Guard)[];
  audit: AuditSpec | AuditSpec[];
  events?: EventSpec[];
  /** Encrypt the stored response because it carries a one-time secret. */
  secret?: boolean;
  /**
   * Plan again when another request took the chosen person or unit in the same moment. "Anyone" then
   * falls to the next free colleague. The handler decides when nothing is left.
   */
  replan?: boolean;
  /** Runs after commit, for example to set a cookie. Not run on replay. */
  after?: () => void;
}

export function eventStatements(ctx: Ctx, events: readonly EventSpec[]): Statement[] {
  return insertMany(
    'outbox',
    ['id', 'topic', 'branch_id', 'payload', 'dedupe', 'due_at', 'request_id'],
    events.map((e) => [newId('evt'), e.topic, e.branchId ?? null, JSON.stringify(e.payload), e.dedupe, e.dueAt ?? ctx.now, ctx.requestId]),
  );
}

export function auditStatements(ctx: Ctx, audits: readonly AuditSpec[]): Statement[] {
  return insertMany(
    'audit',
    ['request_id', 'actor', 'branch_id', 'action', 'target', 'detail'],
    audits.map((a) => [ctx.requestId, a.actor ?? ctx.actor.id, a.branchId ?? null, a.action, a.target, JSON.stringify(a.detail ?? {})]),
  );
}

interface Stored {
  fingerprint: string;
  status: number;
  response: string;
}

export interface Outcome {
  status: ContentfulStatusCode;
  body: unknown;
  replayed: boolean;
}

export async function fingerprint(method: string, path: string, body: unknown): Promise<string> {
  return sha256(`${method} ${path}\n${stable(body)}`);
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

async function replay(ctx: Ctx, key: string, print: string): Promise<Outcome | null> {
  const row = await ctx.db.one<Stored>(sql`SELECT fingerprint, status, response FROM idempotency WHERE actor = ${ctx.actor.id} AND key = ${key}`);
  if (!row) return null;
  if (row.fingerprint !== print) throw conflict('key_reused');
  const text = row.response.startsWith('enc:') ? await decrypt(ctx.env.SESSION_PEPPER, 'idempotency', row.response.slice(4)) : row.response;
  return {
    status: (row.status === 201 ? 200 : row.status) as ContentfulStatusCode,
    body: JSON.parse(text),
    replayed: true,
  };
}

/** The rolled back batch changed nothing, so these are safe to plan again from fresh data. */
const PLACE_TAKEN = new Set(['resource_conflict', 'resource_blocked', 'slot_unavailable']);
const MAX_REPLANS = 3;

/**
 * Run a mutation once per actor and key. State, audit, events and the stored response
 * commit together, so a retry after a lost response returns the original result.
 */
export async function runCommand(ctx: Ctx, key: string, print: string, build: () => Promise<Command>): Promise<Outcome> {
  const earlier = await replay(ctx, key, print);
  if (earlier) return earlier;
  for (;;) {
    const command = await build();
    const status = command.status ?? 200;
    const text = JSON.stringify(command.body);
    const parts: (Statement | Guard)[] = [
      insert('idempotency', {
        actor: ctx.actor.id,
        key,
        fingerprint: print,
        status,
        response: command.secret ? `enc:${await encrypt(ctx.env.SESSION_PEPPER, 'idempotency', text)}` : text,
      }),
      ...command.write,
      ...eventStatements(ctx, command.events ?? []),
      ...auditStatements(ctx, Array.isArray(command.audit) ? command.audit : [command.audit]),
    ];
    try {
      await ctx.db.write(parts);
    } catch (error) {
      // A parallel request with the same key won the race.
      if (uniqueViolation(error, 'idempotency')) {
        const done = await replay(ctx, key, print);
        if (done) return done;
      }
      const reason = await translate(ctx, error, command.write);
      const replans = ctx.replans ?? 0;
      if (command.replan && replans < MAX_REPLANS && reason instanceof ApiError && PLACE_TAKEN.has(reason.code)) {
        ctx.replans = replans + 1;
        continue;
      }
      throw reason;
    }
    command.after?.();
    return { status, body: command.body, replayed: false };
  }
}

export async function translate(ctx: Ctx, error: unknown, parts: readonly (Statement | Guard)[]): Promise<unknown> {
  if (error instanceof ApiError) return error;
  const code = databaseCode(error);
  if (!code) return error;
  if (code === 'precondition_failed') return conflict(await ctx.db.failedGuard(parts));
  if (code === 'invalid_reference' || code === 'invalid_value') return new ApiError(422, code);
  return conflict(code);
}
