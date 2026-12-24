import { type SqlValue, type Statement, sql } from '../../core/db.ts';

/** The client in a portfolio picture. The visit decides, also after it moved into an account. */
const SUBJECT = '(SELECT COALESCE((SELECT client_id FROM visits WHERE id = p.visit_id), p.client_id))';

/** For photos AS p: nobody recognisable, or a client whose newest decision about the portfolio is yes. */
export const ALLOWED = `((p.client_id IS NULL AND p.visit_id IS NULL AND p.parent_id IS NULL AND p.rights <> '')
  OR (SELECT granted FROM consents WHERE client_id = ${SUBJECT} AND purpose = 'portfolio' ORDER BY at DESC, rowid DESC LIMIT 1) = 1)`;

/** For photos AS p: a published portfolio picture that may be shown at this moment. */
export const SHOWN = `p.kind = 'portfolio' AND p.state = 'published' AND ${ALLOWED}`;

/** Close photos and every picture made from them. The files are deleted by the `photos.withdrawn` event. */
export function withdrawPhotos(condition: Statement, now: number): Statement {
  const closed = sql`UPDATE photos SET state = 'withdrawn', removed_at = ${now} WHERE id IN (SELECT id FROM gone) AND state NOT IN ('withdrawn','deleted')`;
  return {
    sql: `WITH RECURSIVE gone(id) AS (SELECT id FROM photos WHERE ${condition.sql} UNION SELECT p.id FROM photos p JOIN gone g ON p.parent_id = g.id) ${closed.sql}`,
    args: [...condition.args, ...closed.args] as SqlValue[],
  };
}
