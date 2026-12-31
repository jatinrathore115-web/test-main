// End-to-end checks through the real UI of the production build. Rule flows run in the map view (?map), which plays
// the identical rules without 3D; the layout and context-loss tests run the 3D view. Tests tagged @cross also run in
// Firefox and WebKit. A player loop drives the game from its visible state, pressing only what a player could press.


import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Snap = {
  phase: string; missionIndex: number; edgeIndex: number; entered: string; remaining: number; misses: number; speed: number;
  speedUnlocked: boolean; collected: string[]; hint: string | null; failure: string | null; level: number; holds: string[]; mode: string;
  runStars: Record<string, number>;
};
type Hooks = { __LLR: { state(): Snap; stats(): { listeners: number }; loseContext(): void } };

const state = (page: Page) => page.evaluate(() => (window as unknown as Hooks).__LLR.state());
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
 * Play as a player would until `stop` says so. The story is skipped, How to play is skipped to its last page and its
 * button, the three map steps are paged with Next, each question uses the next answer from `answers`, every side is
 * fired once the view has settled, the boat scene after a fall is tapped away, and cut-scene pages are paged with Next.
 */
async function play(page: Page, answers: string[], stop: (s: Snap) => boolean, timeout = 200_000): Promise<Snap> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await state(page);
    if (stop(s)) return s;
    switch (s.phase) {
      case 'title': await press(page, 'start'); break;
      case 'intro': case 'transition': case 'finale': await press(page, 'skip'); await press(page, 'pager-next'); break;
      case 'howto': await press(page, 'skip'); await press(page, 'lets-rescue'); break;
      case 'plan':
        if (await tid(page, 'survey-card').count()) { await press(page, 'pager-next'); break; }
        if (!s.entered && answers.length && !s.holds.includes('settle')) {
          await page.waitForTimeout(300);
          for (const ch of answers[0]) await page.keyboard.press(ch);
          await press(page, 'load');
          await page.waitForTimeout(150);
          if ((await state(page)).phase !== 'plan') answers.shift();
        }
        break;
      case 'target':
        if (!s.holds.includes('settle')) {
          if (s.speed === 1 && s.speedUnlocked) await press(page, 'speed');
          await press(page, 'fire');
        }
        break;
      case 'shotFail': await press(page, 'skip'); break; // the boat scene can be tapped away
      case 'retry': await press(page, 'try-again'); break;
      case 'success': await press(page, s.missionIndex < 2 ? 'next-mission' : 'finish'); break;
    }
    await page.waitForTimeout(200);
  }
  throw new Error(`play() timed out in phase ${(await state(page)).phase}`);
}

test.describe('missions through the UI', () => {
  test('54, 64 and 76 win all three missions and reach What you learnt @cross', async ({ page }) => {
    test.setTimeout(420_000);
    const { outside, errors } = await boot(page);
    const wins: Snap[] = [];
    await play(page, ['54', '64', '76'], (s) => {
      if (s.phase === 'success' && wins.length === s.missionIndex) wins.push(s);
      return s.phase === 'recap';
    }, 380_000);
    expect(wins.map((w) => w.collected.length)).toEqual([5, 5, 5]);
    expect(wins.map((w) => w.misses)).toEqual([0, 0, 0]);
    await expect(page.getByTestId('total-stars')).toContainText('Stars: 9 out of 9');
    for (const n of ['54 km', '64 km', '76 km']) await expect(page.locator('[data-testid="recap"]')).toContainText(`Perimeter = ${n}`);
    await expect(page.getByTestId('recap-safe')).toContainText('15 / 15 safe');
    await expect(page.getByTestId('play-again')).toBeAttached();
    expect(outside, 'no request leaves this machine').toEqual([]);
    expect(errors).toEqual([]);
  });

  test('wrong totals fall, count a miss and give the script\'s message (49, 63 · 57, 70 · 64, 77)', async ({ page }) => {
    test.setTimeout(700_000);
    const { errors } = await boot(page);
    const fails: { mission: number; kind: string | null; misses: number; hint: string | null }[] = [];
    let lastKey = '';
    await play(page, ['49', '63', '54', '57', '70', '64', '64', '77', '76'], (s) => {
      const key = `${s.missionIndex}/${s.misses}`;
      if (s.phase === 'shotFail' && s.failure && key !== lastKey) { lastKey = key; fails.push({ mission: s.missionIndex, kind: s.failure, misses: s.misses, hint: s.hint }); }
      return s.phase === 'recap';
    }, 660_000);
    expect(fails.map((f) => f.mission)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(fails.map((f) => f.misses)).toEqual([1, 2, 1, 2, 1, 2]);
    expect(fails.map((f) => f.hint)).toEqual(['hintPalm49', 'hintDotted', 'hintKite57', 'hintDotted', 'hintTwoMissing', 'hintTrace']);
    await expect(page.getByTestId('total-stars')).toContainText('Stars: 3 out of 9');
    expect(errors).toEqual([]);
  });

  test('stars follow the attempt: first, second and third try give 3 + 2 + 1 = 6 of 9', async ({ page }) => {
    test.setTimeout(600_000);
    await boot(page);
    await play(page, ['54', '70', '64', '64', '77', '76'], (s) => s.phase === 'recap', 560_000);
    await expect(page.getByTestId('total-stars')).toContainText('Stars: 6 out of 9');
  });

  test('Skip to the last side: offered only after a miss, it starts on the last side with everyone picked up', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan' && !s.holds.includes('settle'));
    await page.waitForTimeout(300);
    await expect(tid(page, 'skip-last')).toHaveCount(0);
    await play(page, ['49'], (x) => x.phase === 'plan' && x.misses === 1 && !x.holds.includes('settle'));
    await expect(tid(page, 'skip-last')).toBeVisible();
    for (const ch of '54') await page.keyboard.press(ch);
    await tid(page, 'skip-last').click();
    await waitPhase(page, 'target|slide|flight');
    const s = await state(page);
    expect(s.edgeIndex).toBe(7);
    expect(s.collected.length).toBe(5);
    expect(s.remaining).toBe(16);
    await play(page, [], (x) => x.phase === 'success', 120_000);
  });

  test('too short on the first side: no rope left, the boat, then the message on the map and an empty box', async ({ page }) => {
    await boot(page);
    const s = await play(page, ['4'], (x) => x.phase === 'shotFail');
    expect(s.failure).toBe('short');
    expect(s.collected).toEqual([]);
    await play(page, [], (x) => x.phase === 'retry');
    await expect(tid(page, 'fail-label')).toHaveText('Rope too short');
    await expect(tid(page, 'retry-card')).toContainText('Start at Base. Trace every outside side until you get back to Base.');
    await expect(tid(page, 'retry-card')).not.toContainText(/wrong|units|short by/i);
    await tid(page, 'try-again').click();
    await waitPhase(page, 'plan');
    expect((await state(page)).entered).toBe('');
  });

  test('help ladder: the message stays above the question after the second miss; the answer is never shown', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page);
    await play(page, ['49', '38'], (x) => x.phase === 'plan' && x.misses === 2 && !x.holds.includes('settle'));
    await expect(tid(page, 'pinned-hint')).toBeVisible();
    await play(page, ['63'], (x) => x.phase === 'plan' && x.misses === 3 && !x.holds.includes('settle'));
    await expect(tid(page, 'pinned-hint')).toBeVisible();
    await expect(page.locator('[data-testid="workings"]')).toHaveCount(0);
    await expect(tid(page, 'chart')).not.toContainText('54 km');
  });

  test('a blank box and 0 cannot load; leading zeros collapse; a real length loads', async ({ page }) => {
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan' && !s.holds.includes('settle'));
    await page.waitForTimeout(400);
    await expect(tid(page, 'load')).toHaveAttribute('aria-disabled', 'true');
    await tid(page, 'load').click({ force: true });
    expect((await state(page)).phase).toBe('plan');
    for (const ch of '007') await page.keyboard.press(ch);
    await expect(tid(page, 'entry')).toContainText('7');
    await expect(tid(page, 'entry')).not.toContainText('07');
    await expect(tid(page, 'entry')).toContainText('km');
    expect((await state(page)).misses).toBe(0);
    // a rope of 0 km cannot load either; a real length can
    await page.keyboard.press('Delete');
    await page.keyboard.press('0');
    await expect(tid(page, 'load')).toHaveAttribute('aria-disabled', 'true');
    await tid(page, 'load').click({ force: true });
    expect((await state(page)).phase).toBe('plan');
    await page.keyboard.press('Delete');
    for (const ch of '54') await page.keyboard.press(ch);
    await tid(page, 'load').click();
    await waitPhase(page, 'target');
  });
});

test.describe('opening, How to play and controls', () => {
  test('one START button; the story pages with Next and Back, How to play pages, the map steps; Watch story later', async ({ page }) => {
    test.setTimeout(300_000);
    const { errors } = await boot(page);
    await expect(page.locator('.title-screen__actions button:visible')).toHaveCount(1);
    await expect(tid(page, 'start')).toHaveText(/^\s*START\s*$/);
    await tid(page, 'start').click();
    await waitPhase(page, 'intro');
    await expect(tid(page, 'skip')).toBeVisible();
    // S01 -> S02 with Next, Back to S01, then Skip
    await expect(tid(page, 'pager-next')).toBeVisible({ timeout: 30_000 });
    await expect(tid(page, 'pager-back')).toHaveCount(0);
    await tid(page, 'pager-next').click();
    await expect(tid(page, 'pager-back')).toBeVisible();
    await tid(page, 'pager-back').click();
    await tid(page, 'skip').click();
    await waitPhase(page, 'howto');
    // page 1 of 8, Next walks on; Skip goes to the star rule and the button, and then hides
    await expect(tid(page, 'pager-next')).toBeVisible({ timeout: 30_000 });
    await tid(page, 'pager-next').click();
    await tid(page, 'skip').click();
    await expect(tid(page, 'star-rule')).toBeVisible();
    await expect(tid(page, 'lets-rescue')).toBeVisible();
    await expect(tid(page, 'skip')).toHaveCount(0);
    await expect(tid(page, 'how-sum')).toHaveText('5 + 2 + 3 + 2 + 2 + 4 = 18 km');
    await tid(page, 'lets-rescue').click();
    await waitPhase(page, 'brief');
    await waitPhase(page, 'plan', 60_000);
    // three map steps, then the question
    for (let k = 0; k < 3; k++) {
      await expect(tid(page, 'survey-card')).toBeVisible();
      await expect(tid(page, 'pager-next')).toBeVisible({ timeout: 30_000 });
      await tid(page, 'pager-next').click();
    }
    await expect(tid(page, 'load')).toBeVisible({ timeout: 15_000 });
    await expect(tid(page, 'desk-safe')).toContainText('0 / 15 safe');
    await page.reload();
    await page.waitForFunction(() => (document.getElementById('boot') as HTMLElement | null)?.hidden === true, null, { timeout: 90_000 });
    // the story was seen: START goes to How to play, Watch story plays it again
    await expect(tid(page, 'watch-story')).toBeVisible();
    await tid(page, 'start').click();
    await waitPhase(page, 'howto');
    expect(errors).toEqual([]);
  });

  test('no timer anywhere; "Tap FIRE!" after 5 s; 2x only after the first rescue @cross', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page);
    await play(page, ['54'], (s) => s.phase === 'target' && !s.holds.includes('settle'));
    await expect(page.locator('[data-testid="hud-timer"], .timer, .hud__clock')).toHaveCount(0);
    expect((await state(page)).speedUnlocked).toBe(false);
    await expect(tid(page, 'speed')).toHaveCount(0);
    await page.waitForTimeout(5600);
    await expect(tid(page, 'tap-fire')).toHaveText('Tap FIRE!');
    await play(page, [], (s) => s.phase === 'target' && s.collected.length === 1 && !s.holds.includes('settle'), 60_000);
    expect((await state(page)).speedUnlocked).toBe(true);
    await expect(tid(page, 'speed')).toBeVisible();
  });

  test('pause offers Resume, Start again, Sound and Home', async ({ page }) => {
    await boot(page);
    await play(page, [], (s) => s.phase === 'plan' && !s.holds.includes('settle'));
    await page.keyboard.press('Escape');
    const dlg = tid(page, 'pause');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Resume' })).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Start again' })).toBeVisible();
    await expect(dlg.getByRole('switch', { name: 'Sound' })).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Home' })).toBeVisible();
    await expect(dlg.locator('button, [role="switch"]')).toHaveCount(4);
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

  test('3D: a lost WebGL context freezes input and recovers', async ({ page }) => {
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
    // the question, keypad and Load Rope fit without scrolling
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight + 1)).toBe(true);
    await play(page, ['54'], (s) => s.phase === 'target' && !s.holds.includes('settle'));
    await page.waitForTimeout(1200);
    const hud = await boxes(['hud-crew', 'minimap', 'fire', 'equation', 'captions', 'target', 'rope-left', 'hud-pause']);
    inside(hud, ['hud-crew', 'fire', 'hud-pause', 'rope-left']);
    expect(overlaps(hud), 'HUD overlaps').toEqual([]);
    mkdirSync('docs/qa/captures', { recursive: true });
    await page.screenshot({ path: `docs/qa/captures/layout-${w}x${h}.png` });
    await ctx.close();
  });
}
