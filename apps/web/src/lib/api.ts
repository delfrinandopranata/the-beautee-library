import type { Currency } from '@tbl/domain';
import { setCurrency } from './currency.ts';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

let csrf = '';
let locale = 'id';
let visitToken = '';

export function setApiLocale(value: string): void {
  locale = value;
}

/** The private visit link lives in memory for this page only. */
export function setVisitToken(value: string): void {
  visitToken = value;
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { 'X-Locale': locale, ...(visitToken ? { 'X-Visit-Token': visitToken } : {}), ...extra };
}

async function parse(res: Response): Promise<unknown> {
  const body: unknown = await res.json().catch(() => {
    // An answer that broke off halfway is no answer, even if it began well.
    if (res.ok) throw offline();
    return {};
  });
  if (res.ok) return body;
  const e = body as { code?: string; requestId?: string; details?: Record<string, unknown> };
  throw new ApiFailure(res.status, e.code ?? 'internal_error', e.requestId ?? '', e.details);
}

const offline = () => new ApiFailure(0, 'network', '');
const noAnswer = () => new ApiFailure(0, 'no_answer', '');

/** Nobody knows yet whether the change was made: no answer arrived, or something on the way answered for the server. */
export const unanswered = (e: unknown): boolean => e instanceof ApiFailure && (e.status === 0 || (e.status >= 502 && e.status <= 504) || e.status >= 520);
/** It went wrong on the way or on the server, so asking again may help. */
export const failing = (e: unknown) => e instanceof ApiFailure && (e.status === 0 || e.status >= 500);
/** A slow line may take a while to send a photo. After this, the same request is sent again. */
const PATIENCE = 60_000;

export interface SessionBranch {
  id: string;
  name: string;
  timeZone: string;
  status: 'draft' | 'open' | 'closed';
  features: string[];
  permissions: string[];
}

export interface SessionView {
  setupNeeded: boolean;
  salon: string;
  currency: Currency;
  environment: string;
  release: string;
  csrf: string;
  user:
    | null
    | { kind: 'client'; name: string; clientId: string }
    | { kind: 'staff'; id: string; name: string; staffId: string | null; owner: boolean; roles: { role: string; branchId: string | null }[]; locked: boolean };
  branches: SessionBranch[];
}

export async function loadSession(): Promise<SessionView> {
  const s = await get<SessionView>('/v1/session');
  csrf = s.csrf;
  setCurrency(s.currency);
  return s;
}

export async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: headers(), credentials: 'same-origin' }).catch(() => {
    throw offline();
  });
  return (await parse(res)) as T;
}

/** A read that takes a body. */
export async function ask<T>(path: string, body: unknown, again = true): Promise<T> {
  if (!csrf) await loadSession();
  const res = await fetch(path, {
    method: 'POST',
    headers: headers({ 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }),
    body: JSON.stringify(body),
    credentials: 'same-origin',
  }).catch(() => {
    throw offline();
  });
  try {
    return (await parse(res)) as T;
  } catch (error) {
    // On a first visit two session requests can cross, and the cookie then belongs to the later one.
    if (!(again && error instanceof ApiFailure && error.code === 'bad_csrf')) throw error;
    await loadSession();
    return ask<T>(path, body, false);
  }
}

export type Verb = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Called while a lost response is being reconciled, so the page can say so. */
export const reconciling = new EventTarget();

/** Changes on their way, with the moment each was sent. */
const sending = new Map<object, number>();
/** How long a panel waits for its own change. After that it can be closed, so nobody is locked in by a dead connection. */
const HOLD = 10_000;
/** Count a change as on its way until the returned function is called. */
export const begin = () => {
  const mine = {};
  sending.set(mine, Date.now());
  return () => void sending.delete(mine);
};
export const isSending = () => [...sending.values()].some((since) => Date.now() - since < HOLD);

/**
 * Send a change. The same key is reused when the response is lost or the server is briefly
 * unavailable, so the server answers with the original result instead of doing the work twice.
 */
export async function send<T>(method: Verb, path: string, body: unknown = {}, key: string = crypto.randomUUID()): Promise<T> {
  const end = begin();
  try {
    return await deliver<T>(method, path, body, key);
  } finally {
    end();
  }
}

async function deliver<T>(method: Verb, path: string, body: unknown, key: string): Promise<T> {
  if (!csrf) await loadSession();
  let last: unknown = noAnswer();
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) {
      reconciling.dispatchEvent(new Event('retry'));
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
    }
    let res: Response;
    try {
      res = await fetch(path, {
        method,
        headers: headers({ 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'Idempotency-Key': key }),
        body: JSON.stringify(body),
        credentials: 'same-origin',
        signal: AbortSignal.timeout(PATIENCE),
      });
    } catch {
      last = noAnswer();
      continue;
    }
    try {
      return (await parse(res)) as T;
    } catch (error) {
      if (error instanceof ApiFailure && error.code === 'bad_csrf' && attempt === 0) {
        await loadSession();
        last = error;
        continue;
      }
      if (unanswered(error)) {
        // Text from a server in between explains nothing. The salon's own answer does.
        last = error instanceof ApiFailure && error.code === 'temporarily_unavailable' ? error : noAnswer();
        continue;
      }
      throw error;
    }
  }
  throw last;
}
