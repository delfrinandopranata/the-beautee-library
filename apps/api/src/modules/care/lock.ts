import * as z from 'zod';
import { throttle } from '../../core/auth.ts';
import { staff } from '../../core/context.ts';
import { hmac, safeEqual } from '../../core/crypto.ts';
import { sql } from '../../core/db.ts';
import { ApiError } from '../../core/errors.ts';
import { type App, obj, read, write } from '../../core/router.ts';
import { ITERATIONS, passwordHash } from '../auth.ts';

export function lockRoutes(app: App): void {
  write(app, {
    path: '/v1/me/lock',
    tag: 'identity',
    summary: 'Lock this session on a shared device. Until it is unlocked the server answers nothing else, also after a reload',
    access: 'staff',
    handler: async (ctx) => {
      const actor = staff(ctx);
      return {
        body: { locked: true },
        write: [sql`UPDATE sessions SET locked_at = COALESCE(locked_at, ${ctx.now}) WHERE id = ${actor.sessionId}`],
        audit: { action: 'session.lock', target: actor.userId },
      };
    },
  });

  read(app, {
    path: '/v1/me/unlock',
    tag: 'identity',
    summary: 'Key stretching parameters for the person whose session is locked',
    access: 'staff',
    handler: async (ctx) => {
      const user = await ctx.db.one<{ handle: string }>(sql`SELECT handle FROM users WHERE id = ${staff(ctx).userId}`);
      return { salt: await hmac(ctx.env.SESSION_PEPPER, `salt:staff:${user?.handle ?? ''}`), iterations: ITERATIONS };
    },
  });

  write(app, {
    path: '/v1/me/unlock',
    tag: 'identity',
    summary: 'Unlock with the password of the same person',
    access: 'staff',
    body: () => obj({ proof: z.string().regex(/^[\w-]{43}$/) }),
    handler: async (ctx, { body }) => {
      const actor = staff(ctx);
      await throttle(ctx, 'unlock', actor.userId, 8, 900);
      const user = await ctx.db.one<{ password_hash: string }>(sql`SELECT password_hash FROM users WHERE id = ${actor.userId} AND status = 'active'`);
      if (!(await safeEqual(await passwordHash(ctx, actor.userId, body.proof), user?.password_hash ?? 'nothing'))) throw new ApiError(403, 'wrong_password');
      return {
        body: { locked: false },
        write: [sql`UPDATE sessions SET locked_at = NULL WHERE id = ${actor.sessionId}`],
        audit: { action: 'session.unlock', target: actor.userId },
      };
    },
  });
}
