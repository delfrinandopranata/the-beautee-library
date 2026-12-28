import * as z from 'zod';
import { type Ctx, can, need, staff } from '../../core/context.ts';
import { newId, randomToken } from '../../core/crypto.ts';
import { type Guard, guard, insert, type Statement, sql } from '../../core/db.ts';
import { conflict, forbidden, invalid, notFound } from '../../core/errors.ts';
import { type App, id, lazy, obj, read, required, write } from '../../core/router.ts';
import { featureOn } from '../branches.ts';
import { notice, settled, tellManagers } from '../notices.ts';
import { auditRead, CLOSES_AFTER, OPENS_BEFORE, stillAssigned } from './access.ts';
import { consentGuard } from './consents.ts';
import { inspectImage, MAX_IMAGE_BYTES } from './image.ts';
import { decodeImage, openPhoto, PREFIX } from './photos.ts';
import { ALLOWED, SHOWN, withdrawPhotos } from './portfolio-rules.ts';

/** The exact words someone confirms when they add a picture without a client. The text is copied into the record. */
export const RIGHTS_TEXT = {
  number: 1,
  id: 'Salon berhak menampilkan gambar ini, dan tidak ada klien yang bisa dikenali di dalamnya.',
  en: 'The salon has the right to show this picture, and no client can be recognised in it.',
};
export const rightsId = `rights:${RIGHTS_TEXT.number}`;
const MOST = 24;

const person = lazy(() => z.object({ branchId: id, id }));
const picture = lazy(() => z.object({ branchId: id, id, photoId: id }));
const words = { altId: required(200), altEn: required(200) };

const HEADERS = {
  'Content-Disposition': 'inline',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

/** A manager of the outlet, or the practitioner whose portfolio it is. */
function whose(ctx: Ctx, branchId: string, staffId: string): { manager: boolean; self: boolean } {
  const manager = can(ctx, 'staff.manage', branchId);
  const self = can(ctx, 'profile.own', branchId) && staff(ctx).staffId === staffId;
  if (!manager && !self) throw forbidden();
  return { manager, self };
}
const worksHere = (branchId: string, staffId: string): Guard =>
  guard(
    'not_found',
    sql`EXISTS (SELECT 1 FROM assignments a JOIN staff s ON s.id = a.resource_id WHERE a.branch_id = ${branchId} AND a.resource_id = ${staffId} AND s.status = 'active')`,
  );

interface Row {
  id: string;
  state: 'private' | 'published';
  alt_id: string;
  alt_en: string;
  visit_id: string | null;
  storage_key: string;
  content_type: string;
  created_at: number;
  allowed: number;
}
/** A picture of a client waits inside the outlet where it was taken. Once published it belongs to the profile everywhere. */
async function pictures(ctx: Ctx, branchId: string, staffId: string, self: boolean, photoId: string | null = null): Promise<Row[]> {
  return ctx.db.all<Row>({
    sql: `SELECT p.id, p.state, p.alt_id, p.alt_en, p.visit_id, p.storage_key, p.content_type, p.created_at, ${ALLOWED} AS allowed FROM photos p
      WHERE p.staff_id = ? AND p.kind = 'portfolio' AND p.state IN ('private','published') AND (? IS NULL OR p.id = ?)
        AND (p.visit_id IS NULL OR p.state = 'published' OR p.branch_id = ? OR ?) AND EXISTS (SELECT 1 FROM assignments WHERE branch_id = ? AND resource_id = p.staff_id)
      ORDER BY p.created_at DESC, p.id LIMIT ${MOST}`,
    args: [staffId, photoId, photoId, branchId, self ? 1 : 0, branchId],
  });
}
async function onePicture(ctx: Ctx, p: { branchId: string; id: string; photoId: string }, self: boolean): Promise<Row> {
  const [row] = await pictures(ctx, p.branchId, p.id, self, p.photoId);
  if (!row) throw notFound();
  return row;
}

export function portfolioRoutes(app: App): void {
  read(app, {
    path: '/v1/portfolio/:id',
    tag: 'catalog',
    summary: 'One published portfolio picture. Browsers ask again every time, so it disappears the moment it is withdrawn',
    access: 'public',
    anonymous: true,
    params: () => z.object({ id }),
    handler: async (ctx, { params }) => {
      const row = await ctx.db.one<{ storage_key: string; content_type: string }>({
        sql: `SELECT p.storage_key, p.content_type FROM photos p JOIN staff s ON s.id = p.staff_id WHERE p.id = ? AND ${SHOWN} AND s.status = 'active' AND s.profile_state = 'published'`,
        args: [params.id],
      });
      if (!row || !ctx.env.PHOTOS) throw notFound();
      const etag = `"${params.id}"`;
      const headers = { ...HEADERS, 'Cache-Control': 'private, no-cache, must-revalidate', ETag: etag, 'X-Request-Id': ctx.requestId };
      if (ctx.req.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers });
      const file = await ctx.env.PHOTOS.get(row.storage_key);
      if (!file) throw notFound();
      return new Response(file.body, { headers: { ...headers, 'Content-Type': row.content_type } });
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio',
    tag: 'team',
    summary: 'Portfolio pictures of a practitioner, published and waiting',
    access: 'staff',
    params: person,
    handler: async (ctx, { params }) => {
      const { manager, self } = whose(ctx, params.branchId, params.id);
      const rows = await pictures(ctx, params.branchId, params.id, self);
      return {
        storage: Boolean(ctx.env.PHOTOS),
        canPublish: manager,
        canLink: self && Boolean(ctx.env.PHOTOS) && (await featureOn(ctx, params.branchId, 'photos')),
        most: MOST,
        rights: { id: rightsId, text: { id: RIGHTS_TEXT.id, en: RIGHTS_TEXT.en } },
        photos: rows.map((p) => ({ id: p.id, state: p.state, alt: { id: p.alt_id, en: p.alt_en }, ofClient: p.visit_id !== null, allowed: p.allowed === 1, at: p.created_at })),
      };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio/sources',
    tag: 'team',
    summary: 'Private photos of the practitioner’s own recent visits whose client allows portfolio use',
    access: 'staff',
    params: person,
    handler: async (ctx, { params }) => {
      need(ctx, 'care.read', params.branchId);
      if (!whose(ctx, params.branchId, params.id).self) throw forbidden();
      if (!ctx.env.PHOTOS || !(await featureOn(ctx, params.branchId, 'photos'))) return { photos: [] };
      const newest = (purpose: string) => `(SELECT granted FROM consents WHERE client_id = v.client_id AND purpose = '${purpose}' ORDER BY at DESC, rowid DESC LIMIT 1) = 1`;
      const photos = await ctx.db.all({
        sql: `SELECT p.id, p.kind, v.code, v.starts AS visitAt FROM photos p JOIN visits v ON v.id = p.visit_id
          WHERE v.branch_id = ? AND v.starts > ? AND v.starts < ? AND ((v.state = 'completed' AND v.completed_at > ?) OR v.state IN ('confirmed','arrived','in_service'))
            AND p.kind IN ('before','after') AND p.state = 'private' AND EXISTS (SELECT 1 FROM visit_items WHERE visit_id = v.id AND staff_id = ?)
            AND ${newest('private_photo')} AND ${newest('portfolio')}
            AND NOT EXISTS (SELECT 1 FROM photos c WHERE c.parent_id = p.id AND c.state IN ('private','published'))
          ORDER BY v.starts DESC, p.created_at DESC LIMIT 30`,
        args: [params.branchId, ctx.now - CLOSES_AFTER - 86_400, ctx.now + OPENS_BEFORE, ctx.now - CLOSES_AFTER, params.id],
      });
      return { photos };
    },
  });

  read(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio/:photoId/file',
    tag: 'team',
    summary: 'Look at a portfolio picture before it is published',
    access: 'staff',
    params: picture,
    handler: async (ctx, { params }) => {
      const row = await onePicture(ctx, params, whose(ctx, params.branchId, params.id).self);
      if (row.allowed !== 1 || !ctx.env.PHOTOS) throw notFound();
      if (row.visit_id && row.state === 'private') await auditRead(ctx, 'care.open_photo', row.id, params.branchId);
      const file = await ctx.env.PHOTOS.get(row.storage_key);
      if (!file) throw notFound();
      return new Response(file.body, { headers: { ...HEADERS, 'Cache-Control': 'private, no-store', 'Content-Type': row.content_type, 'X-Request-Id': ctx.requestId } });
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio',
    tag: 'team',
    summary: 'Add a portfolio picture. Clients see it after a manager publishes it',
    access: 'staff',
    maxBody: 1_000_000,
    params: person,
    body: () =>
      obj({
        ...words,
        source: z.discriminatedUnion('type', [
          obj({
            type: z.literal('own'),
            data: z
              .string()
              .min(100)
              .max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4),
            rights: z.string().max(40),
          }),
          obj({ type: z.literal('client'), photoId: id }),
        ]),
      }),
    handler: async (ctx, { params, body }) => {
      const { self, manager } = whose(ctx, params.branchId, params.id);
      const store = ctx.env.PHOTOS;
      if (!store) throw conflict('storage_unavailable');
      const photoId = newId('pho');
      const key = `${PREFIX}${randomToken()}`;
      let from: { client_id: string | null; visit_id: string | null; parent_id: string | null; rights: string };
      let bytes: Uint8Array<ArrayBuffer>;
      const still: Guard[] = [
        worksHere(params.branchId, params.id),
        guard('too_many_pictures', sql`(SELECT COUNT(*) FROM photos WHERE staff_id = ${params.id} AND kind = 'portfolio' AND state IN ('private','published')) < ${MOST}`),
      ];
      if (body.source.type === 'own') {
        if (body.source.rights !== rightsId) throw invalid('rights_needed');
        bytes = decodeImage(body.source.data);
        from = { client_id: null, visit_id: null, parent_id: null, rights: `${rightsId}\n${RIGHTS_TEXT[ctx.locale]}` };
      } else {
        // Only the practitioner who looks after the client may choose from private photos.
        if (!self) throw forbidden();
        if (!(await featureOn(ctx, params.branchId, 'photos'))) throw conflict('photos_off');
        const photo = await openPhoto(ctx, params.branchId, body.source.photoId);
        // A reference picture may belong to someone else, so it never becomes our own work.
        if (photo.kind === 'reference') throw notFound();
        const file = await store.get(photo.storage_key);
        if (!file) throw notFound();
        bytes = new Uint8Array(await file.arrayBuffer());
        from = { client_id: photo.client_id, visit_id: photo.visit_id, parent_id: photo.id, rights: '' };
        still.push(
          stillAssigned(ctx, photo.visit_id),
          consentGuard(photo.client_id, 'private_photo'),
          consentGuard(photo.client_id, 'portfolio'),
          guard('not_found', sql`EXISTS (SELECT 1 FROM photos WHERE id = ${photo.id} AND state = 'private')`),
          guard('already_exists', sql`NOT EXISTS (SELECT 1 FROM photos WHERE parent_id = ${photo.id} AND state IN ('private','published'))`),
        );
      }
      const type = inspectImage(bytes);
      const tell = manager ? [] : await tellManagers(ctx, { kind: 'portfolio_waiting', key: `portfolio:${photoId}`, branchId: params.branchId });
      // Asked before storing, so a refusal leaves no file behind. The same rules hold again when the record is written.
      await refuse(ctx, still);
      await store.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: 'private, no-store' } });
      return {
        status: 201,
        body: { id: photoId },
        write: [
          ...still,
          insert('photos', {
            id: photoId,
            branch_id: params.branchId,
            staff_id: params.id,
            ...from,
            kind: 'portfolio',
            state: 'private',
            storage_key: key,
            content_type: type,
            bytes: bytes.length,
            alt_id: body.altId,
            alt_en: body.altEn,
            created_by: ctx.actor.id,
            created_at: ctx.now,
          }),
          ...tell,
        ],
        audit: { action: 'portfolio.add', target: photoId, branchId: params.branchId, detail: { staffId: params.id, source: body.source.type, parentId: from.parent_id } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio/:photoId',
    method: 'put',
    tag: 'team',
    summary: 'Change the description of a picture. The practitioner can do this until it is published',
    access: 'staff',
    params: picture,
    body: () => obj(words),
    handler: async (ctx, { params, body }) => {
      const { manager, self } = whose(ctx, params.branchId, params.id);
      const row = await onePicture(ctx, params, self);
      return {
        body: { ok: true },
        write: [
          guard('stale_version', sql`EXISTS (SELECT 1 FROM photos WHERE id = ${row.id} AND (state = 'private' OR (state = 'published' AND ${manager ? 1 : 0})))`),
          sql`UPDATE photos SET alt_id = ${body.altId}, alt_en = ${body.altEn} WHERE id = ${row.id}`,
        ],
        audit: { action: 'portfolio.describe', target: row.id, branchId: params.branchId },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio/:photoId/publish',
    tag: 'team',
    summary: 'Approve a picture and show it to clients. Rights or the client’s permission are checked again',
    access: 'staff',
    params: picture,
    handler: async (ctx, { params }) => {
      need(ctx, 'staff.manage', params.branchId);
      if (!ctx.env.PHOTOS) throw conflict('storage_unavailable');
      const row = await onePicture(ctx, params, false);
      return {
        body: { ok: true },
        write: [
          worksHere(params.branchId, params.id),
          guard('stale_version', sql`EXISTS (SELECT 1 FROM photos WHERE id = ${row.id} AND state = 'private')`),
          guard('consent_missing', { sql: `EXISTS (SELECT 1 FROM photos p WHERE p.id = ? AND ${ALLOWED})`, args: [row.id] }),
          sql`UPDATE photos SET state = 'published' WHERE id = ${row.id} AND state = 'private'`,
          settled(ctx, `portfolio:${row.id}`),
          ...(await tellOwner(ctx, params, row.id, 'published')),
        ],
        audit: { action: 'portfolio.publish', target: row.id, branchId: params.branchId, detail: { staffId: params.id, ofClient: row.visit_id !== null } },
      };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/team/:id/portfolio/:photoId/remove',
    tag: 'team',
    summary: 'Take a picture down. It disappears at once, and the file and everything made from it are deleted right after',
    access: 'staff',
    params: picture,
    handler: async (ctx, { params }) => {
      const row = await onePicture(ctx, params, whose(ctx, params.branchId, params.id).self);
      return {
        body: { ok: true },
        write: [
          withdrawPhotos(sql`id = ${row.id}`, ctx.now),
          settled(ctx, `portfolio:${row.id}`),
          ...(row.state === 'private' || row.state === 'published' ? await tellOwner(ctx, params, row.id, row.state === 'private' ? 'refused' : 'removed') : []),
        ],
        events: [{ topic: 'photos.withdrawn', branchId: params.branchId, payload: { clientId: null }, dedupe: `photos.withdrawn:${row.id}` }],
        audit: { action: 'portfolio.remove', target: row.id, branchId: params.branchId, detail: { staffId: params.id, was: row.state } },
      };
    },
  });
}

/** Tell the person whose portfolio it is what someone else did with a picture. */
async function tellOwner(ctx: Ctx, at: { branchId: string; id: string }, photoId: string, what: 'published' | 'refused' | 'removed'): Promise<Statement[]> {
  const owner = await ctx.db.one<{ user_id: string | null }>(sql`SELECT user_id FROM staff WHERE id = ${at.id}`);
  if (!owner?.user_id || owner.user_id === staff(ctx).userId) return [];
  return [notice(ctx, { audience: 'staff', userId: owner.user_id }, { kind: `portfolio_${what}`, key: `portfolio:${photoId}:${what}`, branchId: at.branchId })];
}

async function refuse(ctx: Ctx, rules: readonly Guard[]): Promise<void> {
  const row = await ctx.db.one<Record<string, number>>({
    sql: `SELECT ${rules.map((r, i) => `(${r.check.sql}) AS r${i}`).join(', ')}`,
    args: rules.flatMap((r) => r.check.args),
  });
  const broken = rules.find((_, i) => row?.[`r${i}`] !== 1);
  if (broken) throw conflict(broken.code);
}
