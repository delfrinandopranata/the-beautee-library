import { isLocalDate } from '@tbl/domain';
import type { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as z from 'zod';
import { assertSameOrigin, clientAddress, issueGuest, type Resolved, replaceToken, resolveActor, retireToken } from './auth.ts';
import { type Command, fingerprint, runCommand } from './command.ts';
import type { Ctx, Locale } from './context.ts';
import { newId, safeEqual } from './crypto.ts';
import { Db } from './db.ts';
import { ApiError, databaseCode } from './errors.ts';
import { log } from './log.ts';
import { recordUsage } from './usage.ts';

export type App = Hono<{ Bindings: Env }>;
export type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Shape = z.ZodType;
/** A schema, or how to build it. Building hundreds of them when the Worker starts would use most of its CPU allowance. */
type Late<S extends Shape> = S | (() => S);

/** Build something the first time it is needed and keep it. Every schema at module level uses this. */
export function lazy<T>(build: () => T): () => T {
  let made: { value: T } | undefined;
  return () => {
    made ??= { value: build() };
    return made.value;
  };
}

const late = <S extends Shape>(schema: Late<S> | undefined): (() => S) | undefined => (typeof schema === 'function' ? lazy(schema) : schema && (() => schema));

interface RouteBase<P extends Shape, Q extends Shape, B extends Shape> {
  path: string;
  summary: string;
  tag: string;
  /** Pass `() => schema`, so that it is built by the first request that needs it. */
  params?: Late<P>;
  query?: Late<Q>;
  body?: Late<B>;
  /** Characters of JSON accepted instead of the default. Only for small encoded images. */
  maxBody?: number;
  /** Who may call this. The handler still checks outlet, assignment and ownership. */
  access: 'public' | 'guest' | 'client' | 'staff' | 'signed-in';
}

interface Input<P extends Shape, Q extends Shape, B extends Shape> {
  params: z.output<P>;
  query: z.output<Q>;
  body: z.output<B>;
}

export interface ReadRoute<P extends Shape, Q extends Shape, B extends Shape> extends RouteBase<P, Q, B> {
  /** Seconds a shared cache may keep this. Only for published content. */
  cache?: number;
  /** Everyone gets the same answer, so nobody is looked up and no session can be renewed. Always true with `cache`. */
  anonymous?: boolean;
  /** A read that takes a body, such as an availability search. */
  post?: boolean;
  handler: (ctx: Ctx, input: Input<P, Q, B>) => Promise<unknown>;
}

export interface WriteRoute<P extends Shape, Q extends Shape, B extends Shape> extends RouteBase<P, Q, B> {
  method?: Exclude<Method, 'get'>;
  handler: (ctx: Ctx, input: Input<P, Q, B>) => Promise<Command>;
}

export interface RouteDoc {
  method: Method;
  path: string;
  summary: string;
  tag: string;
  access: string;
  write: boolean;
  params?: () => Shape;
  query?: () => Shape;
  body?: () => Shape;
  /** A schema was built before any request needed it. A test keeps this empty. */
  eager: boolean;
}

export const routes: RouteDoc[] = [];
const MAX_BODY = 256 * 1024;

/** On every answer of the Worker. Static files get theirs from the _headers file of the web app. */
export const SAFE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
};

/** A renewed session sets a cookie, so `headers` must reach the browser. Pass `anonymous` where they would not. */
export async function makeContext(env: Env, req: Request, exec: { waitUntil(p: Promise<unknown>): void }, headers: [string, string][], anonymous = false): Promise<Ctx> {
  const now = Math.floor(Date.now() / 1000);
  const db = new Db(env.DB);
  const requestId = newId('req');
  const resolved: Resolved = anonymous ? { actor: { kind: 'guest', id: '', csrf: '' }, renew: null } : await resolveActor(db, env, req, now);
  const wanted = req.headers.get('X-Locale') ?? req.headers.get('Accept-Language') ?? '';
  const ctx: Ctx = {
    env,
    db,
    actor: resolved.actor,
    requestId,
    locale: (/^en\b/i.test(wanted) ? 'en' : 'id') satisfies Locale,
    now,
    ip: clientAddress(req),
    req,
    setHeader: (n, v) => headers.push([n, v]),
    defer: (p) => exec.waitUntil(p),
  };
  if (resolved.renew === 'replace') await replaceToken(ctx);
  if (resolved.renew === 'retire') await retireToken(ctx);
  return ctx;
}

function respond(status: ContentfulStatusCode, body: unknown, ctxId: string, headers: [string, string][]): Response {
  const h = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Request-Id': ctxId,
    ...SAFE_HEADERS,
  });
  for (const [n, v] of headers) n === 'Set-Cookie' ? h.append(n, v) : h.set(n, v);
  return new Response(JSON.stringify(body), { status, headers: h });
}

/** A file or an image from a handler. It keeps its own headers, and also carries a renewed session cookie. */
function complete(file: Response, ctxId: string, headers: [string, string][]): Response {
  for (const [n, v] of Object.entries({ ...SAFE_HEADERS, 'Cache-Control': 'no-store', 'X-Request-Id': ctxId })) if (!file.headers.has(n)) file.headers.set(n, v);
  for (const [n, v] of headers) if (n === 'Set-Cookie') file.headers.append(n, v);
  return file;
}

/** The length header may be missing, so the text is counted while it arrives and never held in full when it is too long. */
async function readText(req: Request, max: number): Promise<string> {
  if (Number(req.headers.get('Content-Length') ?? 0) > max) throw new ApiError(413, 'too_large');
  if (req.headers.has('Content-Length') || !req.body) return req.text();
  const decoder = new TextDecoder();
  let text = '';
  for await (const part of req.body) {
    text += decoder.decode(part, { stream: true });
    if (text.length > max) throw new ApiError(413, 'too_large');
  }
  return text + decoder.decode();
}

async function readBody(req: Request, max = MAX_BODY): Promise<unknown> {
  if (!req.headers.get('Content-Type')?.startsWith('application/json')) throw new ApiError(415, 'json_required');
  const text = await readText(req, max);
  if (text.length > max) throw new ApiError(413, 'too_large');
  try {
    return JSON.parse(text || '{}');
  } catch {
    throw new ApiError(400, 'invalid_json');
  }
}

function parse<T extends Shape>(build: (() => T) | undefined, value: unknown): z.output<T> {
  if (!build) return {} as z.output<T>;
  const r = build().safeParse(value);
  if (!r.success) {
    throw new ApiError(422, 'invalid_input', {
      fields: r.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), problem: i.message })),
    });
  }
  return r.data;
}

/** What a locked session may still do: see who it is, unlock, or sign out and in again. */
const WHILE_LOCKED = /^\/v1\/(session|auth\/[\w/]+|me\/(lock|unlock))$/;

function checkAccess(ctx: Ctx, access: RouteBase<Shape, Shape, Shape>['access'], path: string): void {
  if (ctx.actor.kind === 'staff' && ctx.actor.locked && access !== 'public' && !WHILE_LOCKED.test(path)) throw new ApiError(423, 'locked');
  const kind = ctx.actor.kind;
  if (access === 'public' || access === 'guest') return;
  if (access === 'signed-in' ? kind === 'staff' || kind === 'client' : kind === access) return;
  throw new ApiError(401, 'sign_in_required');
}

/** Wording of the database and the runtime that says what went wrong and can hold no value. */
const KNOWN_PROBLEMS =
  /no such (?:table|column|function)|syntax error|too many SQL variables|datatype mismatch|NOT NULL constraint failed|not valid JSON|is not a function|Cannot read properties of (?:undefined|null)|overloaded|too many requests|network connection lost|storage operation|time(?:d )?out|exceeded/i;

/** Where in the code an error happened. The message itself is never logged, because it can repeat what someone typed in any form. */
function places(error: unknown): string {
  if (!(error instanceof Error) || !error.stack) return '';
  // The stack begins with the message, which may have lines of its own.
  const start = error.message ? error.stack.indexOf(error.message) : 0;
  if (start < 0) return '';
  const frames = error.stack.slice(start + error.message.length).matchAll(/^\s+at (?:async )?(?:([\w$.<>]+) )?\(?(?:[^\s()]*\/)?([\w.-]+:\d+:\d+)\)?$/gm);
  return [...frames]
    .slice(0, 6)
    .map((f) => [f[1], f[2]].filter(Boolean).join(' '))
    .join(' < ');
}

/** Failures answer with a stable code and a request id. Internal messages stay in the log. */
export function failure(error: unknown, requestId: string, headers: [string, string][] = []): Response {
  if (error instanceof ApiError) {
    return respond(error.status, { code: error.code, requestId, ...(error.details ? { details: error.details } : {}) }, requestId, headers);
  }
  const text = error instanceof Error ? error.message : String(error);
  const code = databaseCode(error);
  if (code) return respond(409, { code, requestId }, requestId, headers);
  const busy = /overloaded|too many requests|network connection lost|reset|storage operation|limit/i.test(text);
  log('error', busy ? 'temporarily_unavailable' : 'internal_error', {
    requestId,
    name: error instanceof Error ? error.name : 'unknown',
    problem: KNOWN_PROBLEMS.exec(text)?.[0].toLowerCase() ?? 'other',
    at: places(error),
  });
  return respond(busy ? 503 : 500, { code: busy ? 'temporarily_unavailable' : 'internal_error', requestId }, requestId, headers);
}

type AnyInput = Input<Shape, Shape, Shape>;

/** Not signed in, not allowed, locked, or asking too often. Worth seeing in the log when they pile up. */
const REFUSED = new Set<number>([401, 403, 423, 429]);

function mount(
  app: App,
  method: Method,
  spec: RouteBase<Shape, Shape, Shape>,
  write: boolean,
  run: (ctx: Ctx, input: AnyInput) => Promise<{ status: ContentfulStatusCode; body: unknown; replayed?: boolean }>,
  cache?: number,
  anonymous = cache !== undefined,
): void {
  const [params, query, body] = [late(spec.params), late(spec.query), late(spec.body)];
  routes.push({
    method,
    path: spec.path,
    summary: spec.summary,
    tag: spec.tag,
    access: spec.access,
    write,
    params,
    query,
    body,
    eager: [spec.params, spec.query, spec.body].some((x) => typeof x === 'object'),
  });
  app.on(method.toUpperCase(), spec.path, async (c) => {
    const headers: [string, string][] = [];
    let ctx: Ctx | null = null;
    const started = Date.now();
    let response: Response;
    try {
      ctx = await makeContext(c.env, c.req.raw, c.executionCtx, headers, anonymous);
      if (method !== 'get') {
        assertSameOrigin(c.req.raw);
        const sent = c.req.header('X-CSRF-Token') ?? '';
        if (!ctx.actor.csrf || !(await safeEqual(sent, ctx.actor.csrf))) throw new ApiError(403, 'bad_csrf');
      }
      checkAccess(ctx, spec.access, spec.path);
      const input: AnyInput = {
        params: parse(params, c.req.param()),
        query: parse(query, c.req.query()),
        body: method === 'get' ? {} : parse(body, await readBody(c.req.raw, spec.maxBody)),
      };
      const out = await run(ctx, input);
      if (cache !== undefined) headers.push(['Cache-Control', `public, max-age=${cache}`], ['Vary', 'X-Locale']);
      if (out.replayed) headers.push(['Idempotent-Replay', 'true']);
      response = out.body instanceof Response ? complete(out.body, ctx.requestId, headers) : respond(out.status, out.body, ctx.requestId, headers);
    } catch (error) {
      response = failure(error, ctx?.requestId ?? newId('req'), headers);
      if (error instanceof ApiError && REFUSED.has(error.status))
        log('warn', 'request_refused', {
          requestId: response.headers.get('X-Request-Id'),
          status: error.status,
          code: error.code,
          method,
          // The pattern, not the address, which can hold a private link.
          route: spec.path,
          actor: ctx?.actor.kind ?? null,
          userId: ctx && 'userId' in ctx.actor ? ctx.actor.userId : null,
        });
    }
    if (ctx) recordUsage(ctx, spec.path, response.status, Date.now() - started);
    return response;
  });
}

export function read<P extends Shape = z.ZodObject, Q extends Shape = z.ZodObject, B extends Shape = z.ZodObject>(app: App, spec: ReadRoute<P, Q, B>): void {
  mount(
    app,
    spec.post ? 'post' : 'get',
    spec,
    false,
    async (ctx, input) => ({
      status: 200,
      body: await spec.handler(ctx, input as Input<P, Q, B>),
    }),
    spec.cache,
    spec.anonymous ?? spec.cache !== undefined,
  );
}

export function write<P extends Shape = z.ZodObject, Q extends Shape = z.ZodObject, B extends Shape = z.ZodObject>(app: App, spec: WriteRoute<P, Q, B>): void {
  const method = spec.method ?? 'post';
  mount(app, method, spec, true, async (ctx, input) => {
    const key = ctx.req.headers.get('Idempotency-Key') ?? '';
    if (!/^[\w-]{8,100}$/.test(key)) throw new ApiError(400, 'idempotency_key_required');
    const print = await fingerprint(method, new URL(ctx.req.url).pathname, input.body);
    return runCommand(ctx, key, print, () => spec.handler(ctx, input as Input<P, Q, B>));
  });
}

export { issueGuest };

export const id = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[\w-]+$/);
export const text = (max: number) => z.string().trim().max(max);
export const required = (max: number) => z.string().trim().min(1).max(max);
export const money = z.number().int().min(0).max(1_000_000_000);
export const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isLocalDate, 'invalid_date');
export const instant = z.number().int().min(0).max(9_999_999_999);
export const minuteOfDay = z.number().int().min(0).max(1440);
export const version = z.number().int().min(1);
export const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
export const page = lazy(() => z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }));
export const obj = z.strictObject;

/** The most rows one list ever shows. */
const MOST_SHOWN = 500;
/** How many rows of a list the page shows now. A list reads one row more than that, so that `cut` can tell whether there are more. */
export const shown = (first: number) => z.coerce.number().int().min(1).max(MOST_SHOWN).default(first);
export const cut = <T>(rows: readonly T[], n: number) => ({ rows: rows.slice(0, n), more: rows.length > n });
