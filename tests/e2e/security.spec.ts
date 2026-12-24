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
