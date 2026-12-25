import * as z from 'zod';
import { need } from '../../core/context.ts';
import { guard, sql } from '../../core/db.ts';
import { invalid } from '../../core/errors.ts';
import { type App, obj, read, text, write } from '../../core/router.ts';
import { getBranch } from '../branches.ts';
import { branchParams, financeSettings, needAny } from './common.ts';
import { paymentProvider } from './provider.ts';

/** CRC-16/CCITT-FALSE, which closes every QRIS text. */
export function qrisChecksum(value: string): string {
  let crc = 0xffff;
  for (const c of value) {
    crc ^= c.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** A static merchant QR that was copied completely. */
export function isStaticQris(value: string): boolean {
  return /^000201010211[\x20-\x7e]+6304[0-9A-F]{4}$/.test(value) && qrisChecksum(value.slice(0, -4)) === value.slice(-4);
}

export function financeSettingRoutes(app: App): void {
  read(app, {
    path: '/v1/branches/:branchId/finance-settings',
    tag: 'checkout',
    summary: 'Service charge, merchant QR and transfer details of an outlet',
    access: 'staff',
    params: branchParams,
    handler: async (ctx, { params }) => {
      needAny(ctx, ['branch.manage', 'ledger.read'], params.branchId);
      const [b, s] = await Promise.all([getBranch(ctx, params.branchId), financeSettings(ctx, params.branchId)]);
      return { ...s, taxBps: b.tax_bps, taxInclusive: b.tax_inclusive === 1, automaticPayments: paymentProvider().automatic };
    },
  });

  write(app, {
    path: '/v1/branches/:branchId/finance-settings',
    method: 'put',
    tag: 'checkout',
    summary: 'Change service charge and payment details. Issued invoices keep the rates they had',
    access: 'staff',
    params: branchParams,
    body: () =>
      obj({
        serviceBps: z.number().int().min(0).max(3000),
        qrisPayload: text(600),
        qrisName: text(80),
        bankDetails: text(300),
        version: z.number().int().min(0),
      }),
    handler: async (ctx, { params, body }) => {
      const actor = need(ctx, 'branch.manage', params.branchId);
      if (body.qrisPayload && !isStaticQris(body.qrisPayload)) throw invalid('qris_invalid');
      return {
        body: { version: body.version + 1 },
        write: [
          guard('stale_version', sql`COALESCE((SELECT version FROM finance_settings WHERE branch_id = ${params.branchId}), 0) = ${body.version}`),
          sql`INSERT INTO finance_settings (branch_id, service_bps, qris_payload, qris_name, bank_details, updated_by) VALUES (${params.branchId}, ${body.serviceBps}, ${body.qrisPayload}, ${body.qrisName}, ${body.bankDetails}, ${actor.id})
            ON CONFLICT (branch_id) DO UPDATE SET service_bps = excluded.service_bps, qris_payload = excluded.qris_payload, qris_name = excluded.qris_name, bank_details = excluded.bank_details, updated_by = excluded.updated_by, version = version + 1`,
        ],
        audit: { action: 'finance.settings', target: params.branchId, branchId: params.branchId, detail: { serviceBps: body.serviceBps, qris: body.qrisPayload !== '' } },
      };
    },
  });
}
