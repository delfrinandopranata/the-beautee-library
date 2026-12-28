import { readdirSync } from 'node:fs';
import { expect, test } from './fixtures.ts';

test('TBL-092 every page is served with a strict policy and cannot be framed', async ({ page }) => {
  const refused: string[] = [];
  page.on('console', (m) => m.type() === 'error' && /content security policy/i.test(m.text()) && refused.push(m.text()));
  for (const path of ['/', '/book', '/visit', '/team', '/s/en/kemang', '/v1/catalog']) {
    const headers = (await page.goto(path))?.headers() ?? {};
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('no-referrer');
    expect(headers['strict-transport-security'], path).toMatch(/^max-age=31536000/);
    const policy = headers['content-security-policy'] ?? '';
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(policy, path).toMatch(/default-src '(self|none)'/);
    expect(policy.match(/script-src[^;]*/)?.[0] ?? "script-src 'self'", path).toBe("script-src 'self'");
    expect(headers['access-control-allow-origin'], path).toBeUndefined();
  }
  // The policy does not get in the way of the app itself.
  expect(refused).toEqual([]);
});

test('TBL-092 only the barcode reader may run WebAssembly, and it can reach nothing outside', async ({ request }) => {
  const files = readdirSync(new URL('../../apps/web/dist/assets', import.meta.url));
  const reader = files.filter((f) => f.startsWith('scan-worker-'));
  expect(reader).toHaveLength(1);
  const policy = async (file: string) => (await request.get(`/assets/${file}`)).headers()['content-security-policy'];
  expect(await policy(reader[0] ?? '')).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
  for (const file of files.filter((f) => f.endsWith('.js') && f !== reader[0]).slice(0, 5)) expect(await policy(file), file).not.toContain('wasm');
});
