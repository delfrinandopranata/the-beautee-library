// Time what the Worker evaluates when it starts, without a Cloudflare account.
//   node scripts/perf/startup.mjs                     bundle the API, then time it
//   node scripts/perf/startup.mjs --bundle <file.js>  time a bundle that already exists
//   add --runs 30, or --profile to list where the time goes
// Each run is a new process, so nothing is warm. Numbers are only comparable on the same machine.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundle, median, option } from './bundle.mjs';

const self = fileURLToPath(import.meta.url);

if (process.argv[2] === '--child') {
  const { Session } = await import('node:inspector/promises');
  const profile = process.argv[4] === 'profile' ? new Session() : null;
  if (profile) {
    profile.connect();
    await profile.post('Profiler.enable');
    await profile.post('Profiler.setSamplingInterval', { interval: 100 });
    await profile.post('Profiler.start');
  }
  const cpu = process.cpuUsage();
  const t = performance.now();
  await import(pathToFileURL(process.argv[3]).href);
  const wall = performance.now() - t;
  const used = process.cpuUsage(cpu);
  const out = { wall, cpu: (used.user + used.system) / 1000 };
  if (profile) {
    const { profile: p } = await profile.post('Profiler.stop');
    const self = new Map();
    const names = new Map(p.nodes.map((n) => [n.id, `${n.callFrame.functionName || '(top level)'}:${n.callFrame.lineNumber + 1}`]));
    p.samples.forEach((id, i) => {
      self.set(names.get(id), (self.get(names.get(id)) ?? 0) + (p.timeDeltas[i] ?? 0) / 1000);
    });
    out.top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 25);
  }
  console.log(JSON.stringify(out));
} else {
  const file = option('bundle') ? resolve(option('bundle')) : bundle();
  const runs = Number(option('runs') ?? 20);
  // Workers refuse code from strings, and so must this process: zod takes a different path otherwise.
  const child = (...more) => {
    const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', self, '--child', file, ...more], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  };
  const all = Array.from({ length: runs }, () => child());
  console.log(`bundle ${(statSync(file).size / 1024).toFixed(0)} KiB, ${runs} cold starts`);
  console.log(`module evaluation, median: ${median(all.map((r) => r.wall)).toFixed(1)} ms elapsed, ${median(all.map((r) => r.cpu)).toFixed(1)} ms CPU`);
  if (process.argv.includes('--profile')) for (const [name, ms] of child('profile').top) console.log(`${ms.toFixed(1).padStart(8)} ms  ${name}`);
}
