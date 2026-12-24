import type { Command } from '../../core/command.ts';
import type { Ctx } from '../../core/context.ts';
import { type Guard, guard, type Statement, sql } from '../../core/db.ts';
import { conflict } from '../../core/errors.ts';
import { onEvent } from '../../core/jobs.ts';
import { consentWrites } from '../booking.ts';
import { withdrawPhotos } from './portfolio-rules.ts';

export const OPTIONAL_PURPOSES = ['private_photo', 'portfolio', 'marketing'] as const;
export type OptionalPurpose = (typeof OPTIONAL_PURPOSES)[number];

/**
 * The exact words people agree to. A change of wording needs a new number, because the text is copied
 * into each consent record and never edited afterwards.
 */
export const CONSENT_TEXT: Record<OptionalPurpose, { number: number; id: string; en: string }> = {
  private_photo: {
    number: 1,
    id: 'Praktisi saya boleh mengambil foto sebelum dan sesudah perawatan untuk catatan pribadi salon. Foto hanya dibuka oleh praktisi yang menangani saya dan tidak dipublikasikan. Saya boleh menarik izin ini kapan saja, dan fotonya akan dihapus.',
    en: 'My practitioner may take before and after photos for the salon’s private records. Only the practitioners who look after me open them, and they are not published. I can withdraw this permission at any time, and the photos are then deleted.',
  },
  portfolio: {
    number: 1,
    id: 'Salon boleh menampilkan foto hasil perawatan yang sudah saya setujui di portofolio publiknya. Izin ini terpisah dari foto pribadi. Jika saya menariknya, foto itu diturunkan dari halaman salon.',
    en: 'The salon may show approved photos of my result in its public portfolio. This is separate from private photos. If I withdraw it, the photo is taken off the salon’s pages.',
  },
  marketing: {
    number: 1,
    id: 'Salon boleh mengirimi saya kabar dan penawaran. Pengingat kunjungan tetap dikirim meskipun saya tidak setuju.',
    en: 'The salon may send me news and offers. Visit reminders still arrive if I say no.',
  },
};
export const documentId = (p: OptionalPurpose) => `${p}:${CONSENT_TEXT[p].number}`;

/** True for the newest decision of a client about one purpose. */
export const consentGiven = (clientId: string | null, purpose: string): Statement =>
  sql`COALESCE((SELECT granted FROM consents WHERE client_id = ${clientId} AND purpose = ${purpose} ORDER BY at DESC, rowid DESC LIMIT 1), 0) = 1`;
export const consentGuard = (clientId: string | null, purpose: string): Guard => guard('consent_missing', consentGiven(clientId, purpose));

export async function currentConsents(ctx: Ctx, clientId: string | null): Promise<Map<string, { granted: boolean; at: number }>> {
  const rows = await ctx.db.all<{ purpose: string; granted: number; at: number }>(sql`
    SELECT purpose, granted, at FROM consents c WHERE client_id = ${clientId}
      AND rowid = (SELECT rowid FROM consents x WHERE x.client_id = c.client_id AND x.purpose = c.purpose ORDER BY at DESC, rowid DESC LIMIT 1)`);
  return new Map(rows.map((r) => [r.purpose, { granted: r.granted === 1, at: r.at }]));
}

/**
 * Record a decision. Every decision is a new row with its own copy of the text. Withdrawing photo
 * permission closes access in the same transaction, also to portfolio pictures made from a private
 * photo. The files are deleted right after.
 */
export function decideConsent(
  ctx: Ctx,
  who: { clientId: string; visitId: string | null; branchId: string | null },
  d: { purpose: OptionalPurpose; granted: boolean; document: string },
): Command {
  // Withdrawing always works. Agreeing needs the words that are in force.
  if (d.granted && d.document !== documentId(d.purpose)) throw conflict('consent_text_changed');
  const kinds = d.purpose === 'private_photo' ? "('before','after','reference')" : "('portfolio')";
  const photos = !d.granted && d.purpose !== 'marketing';
  return {
    status: 201,
    body: { purpose: d.purpose, granted: d.granted, at: ctx.now },
    write: [
      ...consentWrites(ctx, who.clientId, who.visitId, [{ purpose: d.purpose, granted: d.granted, document: `${documentId(d.purpose)}\n${CONSENT_TEXT[d.purpose][ctx.locale]}` }]),
      ...(photos
        ? [withdrawPhotos({ sql: `(client_id = ? OR visit_id IN (SELECT id FROM visits WHERE client_id = ?)) AND kind IN ${kinds}`, args: [who.clientId, who.clientId] }, ctx.now)]
        : []),
    ],
    events: photos
      ? [{ topic: 'photos.withdrawn', branchId: who.branchId, payload: { clientId: who.clientId }, dedupe: `photos.withdrawn:${who.clientId}:${d.purpose}:${ctx.requestId}` }]
      : [],
    audit: {
      action: d.granted ? 'consent.grant' : 'consent.withdraw',
      target: who.clientId,
      branchId: who.branchId,
      detail: { purpose: d.purpose, document: documentId(d.purpose) },
    },
  };
}

/** Delete the files of withdrawn photos. Access was already closed when permission was withdrawn. A legal hold keeps the file until it is released. */
export async function purgeWithdrawn(ctx: Ctx, clientId: string | null): Promise<Statement[]> {
  if (!ctx.env.PHOTOS) return [];
  const rows = await ctx.db.all<{ id: string; storage_key: string }>(
    sql`SELECT id, storage_key FROM photos WHERE state = 'withdrawn' AND (${clientId} IS NULL OR client_id = ${clientId} OR visit_id IN (SELECT id FROM visits WHERE client_id = ${clientId}))
        AND NOT EXISTS (SELECT 1 FROM legal_holds h WHERE h.released_at IS NULL AND h.client_id IN (photos.client_id, (SELECT client_id FROM visits WHERE id = photos.visit_id))) LIMIT 200`,
  );
  if (!rows.length) return [];
  await ctx.env.PHOTOS.delete(rows.map((r) => r.storage_key));
  return [
    sql`UPDATE photos SET state = 'deleted', removed_at = ${ctx.now} WHERE id IN (SELECT value FROM json_each(${JSON.stringify(rows.map((r) => r.id))})) AND state = 'withdrawn'`,
  ];
}

onEvent('photos.withdrawn', async (ctx, event) => {
  const write = await purgeWithdrawn(ctx, event.payload.clientId == null ? null : String(event.payload.clientId));
  return write.length ? { write } : { suppress: 'nothing_stored' };
});
