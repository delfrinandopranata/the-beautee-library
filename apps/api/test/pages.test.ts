import { exports } from 'cloudflare:workers';
import { beforeAll, expect, test } from 'vitest';
import { CUT, ORIGIN, sql, type World, world } from './helpers.ts';

const page = async (path: string) => {
  const res = await exports.default.fetch(new Request(`${ORIGIN}${path}`));
  return { status: res.status, text: await res.text(), type: res.headers.get('Content-Type') ?? '' };
};

let w: World;
beforeAll(async () => {
  w = await world();
});

test('TBL-021 drafts, hidden profiles and closed outlets never reach the sitemap or public pages', async () => {
  const category = (await sql('SELECT id FROM categories LIMIT 1'))[0].id;
  await w.owner.post('/v1/services', { slug: 'rahasia', categoryId: category, branchIds: [w.branch], content: { ...CUT, nameId: 'Layanan rahasia', nameEn: 'Secret service' } });
  const closed = (await w.owner.post('/v1/branches', { name: 'Belum buka', slug: 'belum-buka', timeZone: 'Asia/Jakarta' })).body.id;
  expect(closed).toBeTruthy();

  const map = (await page('/sitemap.xml')).text;
  expect(map).toContain('/s/id/kemang/warna-rambut');
  expect(map).toContain('/s/en/ubud');
  for (const hidden of ['rahasia', 'belum-buka', '/team', '/visit', '/tim/rani']) expect(map).not.toContain(hidden);

  const branch = await page('/s/en/kemang');
  expect(branch.status).toBe(200);
  expect(branch.text).toContain('Hair colour');
  expect(branch.text).not.toContain('Secret service');
  expect(branch.text).not.toContain('Rani');
  expect((await page('/s/en/kemang/rahasia')).status).toBe(404);
  expect((await page('/s/en/belum-buka')).status).toBe(404);
  expect((await page('/s/en/kemang/tim/rani')).status).toBe(404);
});

test('public pages escape text from the catalog, also inside structured data', async () => {
  await sql("UPDATE branches SET address = '</script><img src=x onerror=alert(1)>', city = '\"' WHERE id = ?", w.branch);
  const { text } = await page('/s/en/kemang');
  expect(text).not.toContain('<img src=x');
  expect(text).toContain('&lt;img src=x');
  expect(text.match(/<\/script>/g)).toHaveLength(1);
});

test('only the production site may be indexed', async () => {
  expect((await page('/robots.txt')).text).toBe('User-agent: *\nDisallow: /\n');
  expect((await page('/s/id/kemang')).text).toContain('noindex');
});
