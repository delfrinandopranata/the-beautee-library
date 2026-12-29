import { exports } from 'cloudflare:workers';
import { beforeAll, expect, test } from 'vitest';
import { guest, ORIGIN, sql, type World, world } from './helpers.ts';

let w: World;
beforeAll(async () => {
  w = await world();
});
const parking = { questionId: 'Ada parkir?', questionEn: 'Is there parking?', answerId: 'Ada, di belakang.', answerEn: 'Yes, behind the building.' };
const children = { questionId: 'Boleh bawa anak?', questionEn: 'May children come?', answerId: 'Boleh <b>.', answerEn: 'Yes <b>.' };
const put = (items: object[], version: number, c = w.manager, branch = w.branch) => c.put(`/v1/branches/${branch}/questions`, { items, version });
const catalog = async (slug = 'kemang') => (await (await guest()).get(`/v1/catalog?branch=${slug}`)).body.questions;

test('clients read the questions of an outlet in the order the salon chose, in the menu and on the page for search engines', async () => {
  expect(await catalog()).toEqual([]);
  expect((await put([children, parking], 0)).body).toEqual({ version: 1 });
  expect((await put([parking, children], 1)).body).toEqual({ version: 2 });
  expect(await catalog()).toEqual([
    { question: { id: 'Ada parkir?', en: 'Is there parking?' }, answer: { id: 'Ada, di belakang.', en: 'Yes, behind the building.' } },
    { question: { id: 'Boleh bawa anak?', en: 'May children come?' }, answer: { id: 'Boleh <b>.', en: 'Yes <b>.' } },
  ]);
  expect(await catalog('ubud')).toEqual([]);
  expect((await w.manager.get(`/v1/branches/${w.branch}/settings`)).body.questions).toEqual({ items: [parking, children], version: 2 });
  const page = await (await exports.default.fetch(new Request(`${ORIGIN}/s/en/kemang`))).text();
  expect(page).toContain('<h3>Is there parking?</h3><p>Yes, behind the building.</p>');
  expect(page).toContain('<p>Yes &lt;b&gt;.</p>');
});

test('two people cannot overwrite each other, and only whoever manages the outlet may write', async () => {
  const { version } = (await w.manager.get(`/v1/branches/${w.branch}/settings`)).body.questions;
  expect((await put([parking], version - 1)).body.code).toBe('stale_version');
  expect((await put([parking], version, w.desk)).status).toBe(403);
  expect((await put([parking], 0, w.manager, w.other)).status).toBe(403);
  expect((await put([{ ...parking, answerEn: ' ' }], version)).status).toBe(422);
  expect((await put(Array(16).fill(parking), version)).status).toBe(422);
  expect((await put([], version)).status).toBe(200);
  expect(await catalog()).toEqual([]);
  expect((await sql("SELECT COUNT(*) AS n FROM audit WHERE action = 'branch.questions'"))[0].n).toBe(3);
});
