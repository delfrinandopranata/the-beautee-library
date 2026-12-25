import type { Locator, Page } from '@playwright/test';

/** Smallest comfortable target for a finger, in CSS pixels. */
const FINGER = 44;

/** Fails with a reason unless the whole button is on the screen, big enough, enabled and not covered by anything. */
export async function reachable(button: Locator): Promise<void> {
  const problem = await button.evaluate((el, finger) => {
    const r = el.getBoundingClientRect();
    if (r.width < finger || r.height < finger) return `is only ${Math.round(r.width)} by ${Math.round(r.height)} pixels`;
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return 'is partly outside the screen';
    if (el.matches(':disabled')) return 'cannot be used';
    // The middle and a point near every corner, inside the rounding.
    const inset = 10;
    const points = [
      [(r.left + r.right) / 2, (r.top + r.bottom) / 2],
      [r.left + inset, r.top + inset],
      [r.right - inset, r.top + inset],
      [r.left + inset, r.bottom - inset],
      [r.right - inset, r.bottom - inset],
    ] as const;
    for (const [x, y] of points) {
      const top = document.elementFromPoint(x, y);
      if (!top || !(el === top || el.contains(top))) return `is covered by <${top?.tagName.toLowerCase() ?? 'nothing'}>`;
    }
    for (let up: Element | null = el; up; up = up.parentElement) if (Number(getComputedStyle(up).opacity) < 0.5) return 'is nearly invisible';
    return null;
  }, FINGER);
  if (problem) throw new Error(`Button "${(await button.innerText()).trim()}" ${problem}`);
}

/** Lay something over the page, as a badly placed banner would. */
export const obscure = (page: Page) =>
  page.evaluate(() => {
    const cover = document.createElement('div');
    cover.id = 'cover';
    cover.style.cssText = 'position:fixed;inset:auto 0 0 0;height:100vh;z-index:9999;background:rgb(0 0 0 / 5%)';
    document.body.append(cover);
  });
