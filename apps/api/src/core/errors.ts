import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export const notFound = () => new ApiError(404, 'not_found');
export const forbidden = () => new ApiError(403, 'forbidden');
export const invalid = (code = 'invalid_input', details?: Record<string, unknown>) => new ApiError(422, code, details);
export const conflict = (code: string, details?: Record<string, unknown>) => new ApiError(409, code, details);

/** Codes raised by database triggers. They abort the whole batch, so nothing is half written. */
const DATABASE_CODES = [
  'resource_conflict',
  'resource_blocked',
  'inactive_visit',
  'invalid_transition',
  'new_hold_required',
  'version_immutable',
  'consent_immutable',
  'note_immutable',
  'refund_exceeds_collected',
  'promo_exhausted',
  'package_unavailable',
  'package_exhausted',
  'credit_unavailable',
  'credit_insufficient',
  'points_insufficient',
  'points_immutable',
  'journal_unbalanced',
  'journal_immutable',
  'invoice_immutable',
  'period_closed',
  'period_locked',
  'lot_mismatch',
  'lot_unavailable',
  'stock_insufficient',
  'second_person_required',
  'drawer_closed',
  'consent_missing',
  'review_reason_required',
  'visit_not_completed',
  'legal_hold',
  'precondition_failed',
] as const;

export function databaseCode(error: unknown): string | null {
  const text = error instanceof Error ? error.message : String(error);
  for (const code of DATABASE_CODES) if (text.includes(code)) return code;
  if (/UNIQUE constraint failed: (\S+)/.test(text)) return 'already_exists';
  if (/FOREIGN KEY constraint failed/.test(text)) return 'invalid_reference';
  if (/CHECK constraint failed/.test(text)) return 'invalid_value';
  return null;
}

export function uniqueViolation(error: unknown, table: string): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return text.includes(`UNIQUE constraint failed: ${table}.`);
}
