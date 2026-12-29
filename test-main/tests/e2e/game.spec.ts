// End-to-end checks through the real UI of the production build. Rule flows run in the map view (?map), which plays
// the identical rules without 3D; the layout and context-loss tests run the 3D view. Tests tagged @cross also run in
// Firefox and WebKit. A player loop drives the game from its visible state, pressing only what a player could press.

import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Snap = {
  phase: string; missionIndex: number; edgeIndex: number; entered: string; remaining: number; misses: number; speed: number;
  collected: string[]; hint: string | null; failure: string | null; elapsed: number; holds: string[]; mode: string;
};
type Hooks = { __LLR: { state(): Snap; advance(s: number): void; stats(): { listeners: number }; loseContext(): void } };

const state = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__LLR.state());
const advance = (page: Page, sec: number) => page.evaluate((s) => (window as unknown as Hooks).__LLR.advance(s), sec);
// The map view's desk and the 3D HUD both carry Fire and Speed; only one of each is visible at a time.
const tid = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`).filter({ visible: true });

async function boot(page: Page, params = 'map') {
  const outside: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) outside.push(r.url()); });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?test&${params}`);
  await page.waitForFunction(() => (document.getElementById('boot') as HTMLElement | null)?.hidden === true, null, { timeout: 90_000 });
  return { outside, errors };
}

async function waitPhase(page: Page, phase: string | RegExp, timeout = 90_000) {
  const src = typeof phase === 'string' ? `^${phase}$` : phase.source;
  await page.waitForFunction((re) => new RegExp(re).test((window as unknown as Hooks).__LLR.state().phase), src, { timeout });
}

async function press(page: Page, id: string) {
  const b = tid(page, id).first();
  if (await b.count()) await b.click({ timeout: 2000 }).catch(() => undefined);
}

/**
 * Play as a player would until `stop` says so. Cinematics and practice are skipped, each plan uses the next answer
 * from `answers`, every shot is fired once the rider has settled, and failure cards are acknowledged.
 */
async function play(page: Page, answers: string[], stop: (s: Snap) => boolean, timeout = 200_000): Promise<Snap> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await state(page);
    if (stop(s)) return s;
    switch (s.phase) {
      case 'title': await press(page, 'start'); break;
      case 'intro': case 'transition': case 'finale': await press(page, 'skip'); break;
      case 'brief': await press(page, 'mission-card'); break; // the mission card moves on when tapped
      case 'practice': await press(page, 'skip-practice'); break;
      case 'plan':
        if (!s.entered && answers.length) {
          await page.waitForTimeout(300);
          for (const ch of answers[0]) await page.keyboard.press(ch);
          await press(page, 'load');
          await page.waitForTimeout(150);
          if ((await state(page)).phase !== 'plan') answers.shift();
        }
        break;
      case 'target':
        if (!s.holds.includes('settle')) {
          if (s.speed === 1) await press(page, 'speed');
          await press(page, 'fire');
        }
        break;
      case 'shotFail': case 'tideFail': await press(page, 'ack'); break;
      case 'retry': await press(page, 'try-again'); break;
      case 'success': await press(page, s.missionIndex < 2 ? 'next-mission' : 'finish'); break;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`play() timed out in phase ${(await state(page)).phase}`);
}

test.describe('missions through the UI', () => {
  test('54, 64 and 76 win all three missions and reach the recap @cross', async ({ page }) => {
    test.setTimeout(360_000);
    const { outside, errors } = await boot(page);
    const wins: Snap[] = [];
    await play(page, ['54', '64', '76'], (s) => {
      if (s.phase === 'success' && wins.length === s.missionIndex) wins.push(s);
      return s.phase === 'recap';
    }, 320_000);
    expect(wins.map((w) => w.collected.length)).toEqual([5, 5, 5]);
    expect(wins.map((w) => w.misses)).toEqual([0, 0, 0]);
    await expect(tid(page, 'total-stars')).toBeVisible();
    expect(outside, 'no request leaves this machine').toEqual([]);
    expect(errors).toEqual([]);
  });

  test('wrong totals fail, count a miss and show a hint in every mission (49, 63 · 60, 70 · 64, 55)', async ({ page }) => {
    test.setTimeout(600_000);
    const { errors } = await boot(page);
    const fails: { mission: number; kind: string | null; misses: number; hint: string | null }[] = [];
    let lastKey = '';
    await play(page, ['49', '63', '54', '60', '70', '64', '64', '55', '76'], (s) => {
      const key = `${s.missionIndex}/${s.misses}`;
      if (s.phase === 'shotFail' && s.failure && key !== lastKey) { lastKey = key; fails.push({ mission: s.missionIndex, kind: s.failure, misses: s.misses, hint: s.hint }); }
      return s.phase === 'recap';
    }, 560_000);
    expect(fails.map((f) => f.mission)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(fails.map((f) => f.misses)).toEqual([1, 2, 1, 2, 1, 2]);
    for (const f of fails) { expect(['short', 'empty', 'slack']).toContain(f.kind); expect(f.hint).toBeTruthy(); }
    expect(errors).toEqual([]);
  });

  test('a too-short first shot stops at the gap and keeps everyone on the ledge', async ({ page }) => {
    await boot(page);
    const s = await play(page, ['4'], (x) => x.phase === 'shotFail');
    expect(s.failure).toBe('short');
    expect(s.collected).toEqual([]);
    await expect(tid(page, 'fail-card')).toBeVisible();
    await expect(tid(page, 'hint')).toBeVisible();
    await play(page, [], (x) => x.phase === 'retry');
    await expect(tid(page, 'retry-card')).toBeVisible();
  });

  test('empty and zero are refused without a miss; leading zeros collapse', async ({ page }) => {
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan');
    await page.waitForTimeout(400);
    await expect(tid(page, 'load')).toHaveAttribute('aria-disabled', 'true');
    await tid(page, 'load').click({ force: true });
    await page.keyboard.press('Enter');
    expect((await state(page)).phase).toBe('plan');
    for (const ch of '007') await page.keyboard.press(ch);
    await expect(tid(page, 'entry')).toContainText('7');
    await expect(tid(page, 'entry')).not.toContainText('07');
    expect((await state(page)).misses).toBe(0);
  });
});

test.describe('first run', () => {
  test('story once, then practice, the mission card and the plan; a returning player continues without the story', async ({ page }) => {
    const { errors } = await boot(page);
    await expect(tid(page, 'start')).toHaveText(/^\s*Start\s*$/);
    await tid(page, 'start').click();
    await waitPhase(page, 'intro');
    await expect(tid(page, 'skip')).toBeVisible();
    await tid(page, 'skip').click();
    await waitPhase(page, 'practice');
    await tid(page, 'skip-practice').click();
    await waitPhase(page, 'brief');
    await expect(tid(page, 'mission-card')).toContainText(/5 divers are waiting/i);
    await waitPhase(page, 'plan', 10_000); // the card moves on by itself
    expect((await state(page)).elapsed).toBe(0);
    await page.reload();
    await page.waitForFunction(() => (document.getElementById('boot') as HTMLElement | null)?.hidden === true, null, { timeout: 90_000 });
    // one button for everyone: Start carries on from the saved mission; starting over lives in Settings
    await expect(tid(page, 'start')).toHaveText(/^\s*Start\s*$/);
    await expect(page.locator('.title-screen__actions button')).toHaveCount(1);
    await tid(page, 'settings').click();
    await expect(tid(page, 'start-over')).toBeVisible();
    await tid(page, 'close-settings').click();
    await tid(page, 'start').click();
    await waitPhase(page, /brief|plan/); // no story the second time
    expect(errors).toEqual([]);
  });

  test('practice plays through by pointer: sides, a short answer, the right one, Load, Fire, Start Mission 1', async ({ page }) => {
    await boot(page);
    await play(page, [], (s) => s.phase === 'practice');
    await page.waitForTimeout(1200);
    // the sides are SVG lines (a vertical one has no width, so Playwright never calls it visible): click them directly
    const side = (id: string) => page.locator(`[data-testid="${id}"]`).click({ force: true });
    await side('practice-guide');
    await expect(tid(page, 'practice-note')).toContainText(/doesn't go there/i);
    for (const i of [0, 1, 2, 3]) await side(`practice-edge-${i}`);
    await expect(tid(page, 'practice-entry')).toBeVisible();
    await expect(tid(page, 'practice-sum')).toHaveCount(0); // no sum before the answer
    const key = (d: string) => page.locator(`.practice__keys [data-key="${d}"]`).click();
    await key('1'); await key('1');
    await tid(page, 'practice-erase').click();
    await key('0');
    await tid(page, 'practice-check').click();
    await expect(tid(page, 'practice-note')).toContainText(/ran out/i);
    await page.waitForTimeout(1800);
    await key('1'); await key('2');
    await tid(page, 'practice-check').click();
    await expect(tid(page, 'practice-sum')).toContainText('= 12');
    await tid(page, 'practice-load').click();
    await expect(tid(page, 'practice-loaded')).toHaveText('12', { timeout: 5000 });
    await tid(page, 'practice-fire').click();
    await tid(page, 'got-it').click({ timeout: 8000 });
    await waitPhase(page, 'brief');
  });

  test('Watch story in settings replays the story and comes back home', async ({ page }) => {
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan');
    await page.reload();
    await page.waitForFunction(() => (document.getElementById('boot') as HTMLElement | null)?.hidden === true, null, { timeout: 90_000 });
    await tid(page, 'settings').click();
    await tid(page, 'watch-story').click();
    await waitPhase(page, 'intro');
    await tid(page, 'skip').click();
    await waitPhase(page, 'title');
    await expect(tid(page, 'start')).toHaveText(/^\s*Start\s*$/);
    await expect(tid(page, 'title-stars')).toBeVisible(); // progress is kept: still a returning player
  });
});

test.describe('tide', () => {
  test('the clock waits for the first Fire, then runs while aiming, stops in the pause menu and resumes @cross', async ({ page }) => {
    await boot(page);
    await play(page, ['54'], (s) => s.phase === 'target' && !s.holds.includes('settle'));
    await page.waitForTimeout(1200);
    expect((await state(page)).elapsed, 'no clock before the first Fire').toBe(0);
    await play(page, [], (s) => s.phase === 'target' && s.edgeIndex === 1 && !s.holds.includes('settle'), 60_000);
    // play() fires at once; hold here and let the clock run
    const a = (await state(page)).elapsed;
    await page.waitForTimeout(1200);
    const b = (await state(page)).elapsed;
    expect(b).toBeGreaterThan(a + 0.8);
    await tid(page, 'desk-pause').click();
    await expect(tid(page, 'pause')).toBeVisible();
    await page.waitForTimeout(1200);
    const c = (await state(page)).elapsed;
    await page.waitForTimeout(1200);
    expect((await state(page)).elapsed).toBe(c);
    await tid(page, 'resume').click();
    await expect(tid(page, 'pause')).toBeHidden();
    await page.waitForTimeout(1200);
    expect((await state(page)).elapsed).toBeGreaterThan(c + 0.8);
  });

  test('running out of time before everyone is in opens the tide retry; untimed practice still plays @cross', async ({ page }) => {
    await boot(page);
    // The one mission clock starts at the first Fire: jump once it runs, and press nothing until the tide has won.
    await play(page, ['54'], (s) => s.phase === 'target' && s.edgeIndex === 1 && !s.holds.includes('settle'));
    await advance(page, 400);
    await waitPhase(page, /tideFail|retry/);
    await play(page, [], (s) => s.phase === 'retry');
    expect((await state(page)).failure).toBe('tideIsland');
    await expect(tid(page, 'tide-title')).toContainText(/tide reached/i);
    await tid(page, 'untimed').click();
    await waitPhase(page, /plan/);
  });

  test('a Base timeout after everyone joined says the gate closed', async ({ page }) => {
    await boot(page);
    await play(page, ['54'], (s) => s.phase === 'target' && s.collected.length === 5 && !s.holds.includes('settle'));
    await advance(page, 400);
    await waitPhase(page, /tideFail|retry/);
    await play(page, [], (s) => s.phase === 'retry');
    expect((await state(page)).failure).toBe('tideBase');
    await expect(tid(page, 'tide-title')).toContainText(/before everyone got home/i);
  });
});

test.describe('robustness', () => {
  test('no WebGL offers the map view, which plays @cross', async ({ page }) => {
    await page.goto('/?test&nowebgl');
    await expect(tid(page, 'map-view')).toBeVisible({ timeout: 60_000 });
    await tid(page, 'map-view').click();
    await page.waitForFunction(() => (document.getElementById('boot') as HTMLElement).hidden);
    expect((await state(page)).mode).toBe('map');
    await play(page, [], (s) => s.phase === 'plan');
  });

  test('a corrupt save is reported and replaced safely', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('llr.save', '{"version":3,"progress":{"best":"lots"'));
    await boot(page);
    await expect(page.locator('.notice')).toBeVisible();
    await play(page, [], (s) => s.phase === 'plan');
  });

  test('ten restarts keep the same number of listeners; Escape pauses and resumes', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan');
    const count = () => page.evaluate(() => (window as unknown as Hooks).__LLR.stats().listeners);
    const first = await count();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Escape');
      await expect(tid(page, 'pause')).toBeVisible();
      await tid(page, 'restart').click();
      await tid(page, 'confirm-ok').click();
      await page.waitForTimeout(300);
      await play(page, [], (s) => s.phase === 'plan');
    }
    expect(await count()).toBe(first);
    await page.keyboard.press('Escape');
    await expect(tid(page, 'pause')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tid(page, 'pause')).toBeHidden();
  });

  test('3D: a lost WebGL context freezes the clock and recovers', async ({ page }) => {
    await boot(page, 'tier=low');
    expect((await state(page)).mode).toBe('3d');
    await play(page, [], (s) => s.phase === 'plan');
    await page.evaluate(() => (window as unknown as Hooks).__LLR.loseContext());
    await expect(tid(page, 'ctx-lost')).toBeVisible();
    expect((await state(page)).holds).toContain('context');
    await expect(page.locator('[data-testid="ctx-lost"]')).toHaveCount(0, { timeout: 30_000 });
    expect((await state(page)).holds).not.toContain('context');
  });
});

// Layout in the 3D view: the desk and HUD controls stay on screen and never overlap at any supported size.
type Box = { x: number; y: number; width: number; height: number };
const overlaps = (list: { id: string; b: Box | null }[]) => {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].b, c = list[j].b;
    if (a && c && a.x < c.x + c.width - 1 && c.x < a.x + a.width - 1 && a.y < c.y + c.height - 1 && c.y < a.y + a.height - 1) out.push(`${list[i].id} × ${list[j].id}`);
  }
  return out;
};
const VIEWPORTS: [number, number][] = [[1920, 1080], [1366, 768], [1024, 768], [844, 390], [667, 375], [390, 844]];
for (const [w, h] of VIEWPORTS) {
  test(`layout: controls on screen and clear of each other at ${w}×${h}`, async ({ browser }) => {
    const touch = w < 900;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
    const page = await ctx.newPage();
    await boot(page, 'tier=low');
    // the plan opens with a short reveal (the chart draws, then the keypad slides in): measure once it has settled.
    // Until the chart is drawn the keypad card waits, still, at its slide-in start (40px right), so stillness alone
    // is not enough: the 'settle' hold lifts only when the slide-in completes.
    await play(page, [], (s) => s.phase === 'plan' && !s.holds.includes('settle'));
    await expect.poll(async () => {
      const a = await tid(page, 'entry').first().boundingBox();
      await page.waitForTimeout(250);
      const b = await tid(page, 'entry').first().boundingBox();
      return !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
    }, { timeout: 15_000 }).toBe(true);
    const boxes = async (ids: string[]) => Promise.all(ids.map(async (id) => ({ id, b: await tid(page, id).first().boundingBox({ timeout: 1000 }).catch(() => null) })));
    const inside = (list: { id: string; b: Box | null }[], need: string[]) => {
      for (const id of need) {
        const b = list.find((x) => x.id === id)?.b;
        expect(b, `${id} visible`).toBeTruthy();
        if (!b) continue;
        expect(b.x, `${id} left`).toBeGreaterThanOrEqual(-1);
        expect(b.y, `${id} top`).toBeGreaterThanOrEqual(-1);
        expect(b.x + b.width, `${id} right`).toBeLessThanOrEqual(w + 1);
        expect(b.y + b.height, `${id} bottom`).toBeLessThanOrEqual(h + 1);
      }
    };
    const desk = await boxes(['entry', 'load', 'captions', 'desk-pause']);
    inside(desk, ['entry', 'load']);
    expect(overlaps(desk), 'desk overlaps').toEqual([]);
    await play(page, ['54'], (s) => s.phase === 'target' && !s.holds.includes('settle'));
    await page.waitForTimeout(1200);
    const hud = await boxes(['hud-crew', 'hud-timer', 'minimap', 'fire', 'speed', 'equation', 'captions', 'target', 'rope-left', 'hud-pause']);
    inside(hud, ['hud-crew', 'hud-timer', 'fire', 'speed', 'hud-pause', 'rope-left']);
    expect(overlaps(hud), 'HUD overlaps').toEqual([]);
    mkdirSync('docs/qa/captures', { recursive: true });
    await page.screenshot({ path: `docs/qa/captures/layout-${w}x${h}.png` });
    await ctx.close();
  });
}
