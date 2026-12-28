import * as z from 'zod';
import { version } from '../../../../package.json';
import { need } from '../core/context.ts';
import { sql } from '../core/db.ts';
import { type App, read, routes } from '../core/router.ts';

export function systemRoutes(app: App): void {
  read(app, {
    path: '/v1/health',
    tag: 'system',
    summary: 'Whether the API and its database answer. Contains no private data',
    access: 'public',
    anonymous: true,
    handler: async (ctx) => {
      // Listing the schema would read hundreds of rows on every check. A missing table fails the query instead.
      const ok = await ctx.db.all(sql`SELECT 1 FROM recovery_drills LIMIT 1`).then(
        () => true,
        () => false,
      );
      return { ok, environment: ctx.env.ENVIRONMENT, version, release: ctx.env.RELEASE };
    },
  });

  read(app, {
    path: '/v1/openapi.json',
    tag: 'system',
    summary: 'Machine-readable description of this API',
    access: 'staff',
    handler: async (ctx) => {
      need(ctx, 'ops.read', null);
      return openapi();
    },
  });
}

const errorBody = {
  description: 'Stable error code with a request id. Show the localized text for the code',
  content: {
    'application/json': {
      schema: { type: 'object', required: ['code', 'requestId'], properties: { code: { type: 'string' }, requestId: { type: 'string' }, details: { type: 'object' } } },
    },
  },
};

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' });
  for (const r of routes) {
    const path = r.path.replace(/:(\w+)/g, '{$1}');
    const parameters: unknown[] = [];
    for (const [where, s] of [
      ['path', r.params],
      ['query', r.query],
    ] as const) {
      const js = s ? (schema(s()) as { properties?: Record<string, unknown>; required?: string[] }) : null;
      for (const [name, prop] of Object.entries(js?.properties ?? {}))
        parameters.push({ name, in: where, required: where === 'path' || (js?.required ?? []).includes(name), schema: prop });
    }
    if (r.method !== 'get') parameters.push({ name: 'X-CSRF-Token', in: 'header', required: true, schema: { type: 'string' } });
    if (r.write) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 100 } });
    paths[path] ??= {};
    (paths[path] as Record<string, unknown>)[r.method] = {
      summary: r.summary,
      tags: [r.tag],
      'x-access': r.access,
      parameters,
      ...(r.body ? { requestBody: { required: true, content: { 'application/json': { schema: schema(r.body()) } } } } : {}),
      responses: {
        200: { description: r.write ? 'Done, or the original response of an identical retry' : 'OK' },
        ...(r.write ? { 201: { description: 'Created' }, 409: errorBody } : {}),
        401: errorBody,
        403: errorBody,
        422: errorBody,
        429: errorBody,
        503: errorBody,
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'The Beautee Library', version },
    paths,
    components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: '__Host-tbl' } } },
  };
}
