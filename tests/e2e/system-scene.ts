import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE } from './env.ts';

/** Write to the database of this test run. Only for states that no request can create, such as a task that gave up. */
export function local(sql: string): void {
  const dir = mkdtempSync(resolve(tmpdir(), 'tbl-sql-'));
  writeFileSync(resolve(dir, 'run.sql'), sql);
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', `${STATE}/db`, '--file', resolve(dir, 'run.sql')], {
    cwd: fileURLToPath(new URL('../../apps/api', import.meta.url)),
    encoding: 'utf8',
    env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
  });
  rmSync(dir, { recursive: true, force: true });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
}

/** A background task that failed six times, as a crash or a broken handler leaves it. */
export function failedTask(topic: string): { id: string; requestId: string } {
  const key = randomUUID().replaceAll('-', '');
  const task = { id: `evt_${key}`, requestId: `req_${key}` };
  local(
    `INSERT INTO outbox (id, topic, payload, dedupe, state, attempts, last_error, request_id, done_at) VALUES ('${task.id}', '${topic}', '{}', 'test:${key}', 'dead', 6, 'internal', '${task.requestId}', unixepoch())`,
  );
  return task;
}
