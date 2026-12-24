import * as z from 'zod';
import type { Ctx } from '../../core/context.ts';
import { newId, randomToken } from '../../core/crypto.ts';
import { guard, insert, sql } from '../../core/db.ts';
import { conflict, invalid, notFound } from '../../core/errors.ts';
import { every } from '../../core/jobs.ts';
import { type App, id, lazy, obj, read, write } from '../../core/router.ts';
import { featureOn } from '../branches.ts';
import { auditRead, type CareScope, careScope, careVisit, stillAssigned } from './access.ts';
import { consentGuard, currentConsents, purgeWithdrawn } from './consents.ts';
import { inspectImage, MAX_IMAGE_BYTES } from './image.ts';
import { withdrawPhotos } from './portfolio-rules.ts';

export const PREFIX = 'vault/';
export const PRIVATE_KINDS = ['before', 'after', 'reference'] as const;
export type PhotoState = 'on' | 'feature_off' | 'storage_unavailable';

/** Photos need both the outlet's switch and protected storage. Without storage nothing can be uploaded or shown. */
export async function photoState(ctx: Ctx, branchId: string): Promise<PhotoState> {
  if (!ctx.env.PHOTOS) return 'storage_unavailable';
  return (await featureOn(ctx, branchId, 'photos')) ? 'on' : 'feature_off';
}

async function vault(ctx: Ctx, branchId: string): Promise<R2Bucket> {
  const state = await photoState(ctx, branchId);
  if (state !== 'on' || !ctx.env.PHOTOS) throw conflict(state === 'feature_off' ? 'photos_off' : 'storage_unavailable');
  return ctx.env.PHOTOS;
}

interface PhotoRow {
  id: string;
  branch_id: string;
  client_id: string | null;
  visit_id: string;
  kind: string;
  state: string;
  storage_key: string;
  content_type: string;
}
const LIVE = "('private','approved','published')";

/** A private photo this person may open right now, checked again on every request. */
export async function openPhoto(ctx: Ctx, branchId: string, photoId: string): Promise<PhotoRow & { client_id: string; via: CareScope['via'] }> {
  const row = await ctx.db.one<PhotoRow>({
    // The visit decides whose photo it is, also after a guest visit moved into an account.
    sql: `SELECT p.id, p.branch_id, v.client_id, p.visit_id, p.kind, p.state, p.storage_key, p.content_type FROM photos p JOIN visits v ON v.id = p.visit_id
      WHERE p.id = ? AND p.branch_id = ? AND p.kind IN ('before','after','reference') AND p.state IN ${LIVE}`,
    args: [photoId, branchId],
  });
  if (!row?.client_id) throw notFound();
  const { via } = await careScope(ctx, branchId, row.client_id);
  if (!(await currentConsents(ctx, row.client_id)).get('private_photo')?.granted) throw notFound();
  return { ...row, client_id: row.client_id, via };
}

const photoParams = lazy(() => z.object({ branchId: id, id }));

export function photoRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/care/clients/:id/photos',
    tag: 'photos',
    summary: 'Private photos of a client by visit, for the assigned practitioner',
    access: 'staff',
    params: photoParams,
    handler: async (ctx, { params }) => {
      await careScope(ctx, params.branchId, params.id);
      const [state, consents] = await Promise.all([photoState(ctx, params.branchId), currentConsents(ctx, params.id)]);
      const allowed = consents.get('private_photo')?.granted ?? false;
      const rows =
        state === 'on' && allowed
          ? await ctx.db.all<{ id: string; kind: string; at: number; visitId: string; visitAt: number; code: string }>({
              sql: `SELECT p.id, p.kind, p.created_at AS at, p.visit_id AS visitId, v.starts AS visitAt, v.code FROM photos p JOIN visits v ON v.id = p.visit_id
                WHERE v.client_id = ? AND p.branch_id = ? AND p.kind IN ('before','after','reference') AND p.state IN ${LIVE} ORDER BY v.starts DESC, p.created_at LIMIT 60`,
              args: [params.id, params.branchId],
            })
          : [];
      if (rows.length) await auditRead(ctx, 'care.list_photos', params.id, params.branchId, { count: rows.length });
      return { state, allowed, photos: rows };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/care/photos/:id/file',
    tag: 'photos',
    summary: 'One private image. Permission and assignment are checked for every request and nothing may cache it',
    access: 'staff',
    params: photoParams,
    handler: async (ctx, { params }) => {
      const store = await vault(ctx, params.branchId);
      const photo = await openPhoto(ctx, params.branchId, params.id);
      await auditRead(ctx, 'care.open_photo', photo.id, photo.branch_id);
      const file = await store.get(photo.storage_key);
      if (!file) throw notFound();
      return new Response(file.body, {
        headers: {
          'Content-Type': photo.content_type,
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'inline',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'X-Request-Id': ctx.requestId,
        },
      });
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/visits/:id/photos',
    tag: 'photos',
    summary: 'Keep a private photo. Needs the client’s permission and an image without metadata',
    access: 'staff',
    maxBody: 1_000_000,
    params: photoParams,
    body: () =>
      obj({
        kind: z.enum(PRIVATE_KINDS),
        data: z
          .string()
          .min(100)
          .max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4),
      }),
    handler: async (ctx, { params, body }) => {
      const { visit: v } = await careVisit(ctx, params.branchId, params.id);
      const store = await vault(ctx, v.branch_id);
      if (!v.client_id || !(await currentConsents(ctx, v.client_id)).get('private_photo')?.granted) throw conflict('consent_missing');
      const bytes = decodeImage(body.data);
      const type = inspectImage(bytes);
      const photoId = newId('pho');
      const key = `${PREFIX}${randomToken()}`;
      // Stored first. If the record then fails, the file has no address and the sweep below removes it.
      await store.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: 'private, no-store' } });
      return {
        status: 201,
        body: { id: photoId },
        write: [
          stillAssigned(ctx, v.id),
          consentGuard(v.client_id, 'private_photo'),
          guard('photos_off', sql`EXISTS (SELECT 1 FROM branch_features WHERE branch_id = ${v.branch_id} AND feature = 'photos' AND enabled = 1)`),
          guard('too_many_photos', sql`(SELECT COUNT(*) FROM photos WHERE visit_id = ${v.id} AND state = 'private') < 12`),
          insert('photos', {
            id: photoId,
            branch_id: v.branch_id,
            client_id: v.client_id,
            visit_id: v.id,
            kind: body.kind,
            state: 'private',
            storage_key: key,
            content_type: type,
            bytes: bytes.length,
            created_by: ctx.actor.id,
            created_at: ctx.now,
          }),
        ],
        audit: { action: 'photo.add', target: photoId, branchId: v.branch_id, detail: { kind: body.kind, visitId: v.id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/care/photos/:id/remove',
    tag: 'photos',
    summary: 'Delete a private photo and any portfolio picture made from it. It closes at once and the file is deleted right after',
    access: 'staff',
    params: photoParams,
    handler: async (ctx, { params }) => {
      const photo = await openPhoto(ctx, params.branchId, params.id);
      // A grant is for reading. Only the practitioner of a visit may take a photo away.
      if (photo.via !== 'visit') throw notFound();
      return {
        body: { ok: true },
        write: [withdrawPhotos(sql`id = ${photo.id}`, ctx.now)],
        events: [{ topic: 'photos.withdrawn', branchId: photo.branch_id, payload: { clientId: photo.client_id }, dedupe: `photos.withdrawn:${photo.id}` }],
        audit: { action: 'photo.remove', target: photo.id, branchId: photo.branch_id },
      };
    },
  });
}

export function decodeImage(data: string): Uint8Array<ArrayBuffer> {
  try {
    // Native decoding keeps the request inside its processor allowance. The type library does not list it yet.
    return (Uint8Array as unknown as { fromBase64(text: string): Uint8Array<ArrayBuffer> }).fromBase64(data);
  } catch {
    throw invalid('image_damaged');
  }
}

/** Finish deletions that were interrupted, and drop files whose record was never written. */
every('photo-sweep', false, async (ctx) => {
  if (!ctx.env.PHOTOS) return;
  await ctx.db.write(await purgeWithdrawn(ctx, null));
  // Keys are random, so a random starting point reaches every file over time without keeping a cursor.
  const page = await ctx.env.PHOTOS.list({ prefix: PREFIX, startAfter: `${PREFIX}${randomToken(4)}`, limit: 200 });
  const old = page.objects.filter((o) => o.uploaded.getTime() / 1000 < ctx.now - 3600).map((o) => o.key);
  if (!old.length) return;
  const known = await ctx.db.all<{ storage_key: string }>(
    sql`SELECT storage_key FROM photos WHERE storage_key IN (SELECT value FROM json_each(${JSON.stringify(old)})) AND state <> 'deleted'`,
  );
  const orphans = old.filter((k) => !known.some((x) => x.storage_key === k));
  if (orphans.length) await ctx.env.PHOTOS.delete(orphans);
});
