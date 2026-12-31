// In-world HUD for the rescue (S15-S18): the mission name with five portraits that light up on rescue, the true next
// anchor, rope left in km, the pinned subtraction, the route inset, speed (after the first rescue) and FIRE.
// FIRE stays visibly disabled for the whole fire -> latch -> slide -> land -> join sequence. There is no timer.

import { ropeMasked, safeTotal, type GameEvent, type GameState } from '../game/controller';
import type { Route } from '../game/route';
import { Chart } from './chart';
import { targetLabel } from './desk';
import { crewFace } from './faces';
import { clear, h, icon, onAction, Scope, setText } from './dom';
import { enter, isReduced, pulse } from './motion';

export interface HudActions {
  dispatch(ev: GameEvent): void;
  pause(): void;
  openChart(): void;
}

/** "Tap FIRE!" appears beside the button after this much active idle time while aiming. It never fires by itself. */
const IDLE_MS = 5000;

export class Hud {
  readonly el: HTMLElement;
  readonly mini: Chart;
  private scope = new Scope();
  private name = h('span', { class: 'hud__name' });
  private safe = h('span', { class: 'hud__safe num', 'data-testid': 'hud-safe' });
  private faces = h('span', { class: 'hud__faces', 'data-testid': 'portraits' });
  private rope = h('b', { class: 'num', 'data-testid': 'rope-left' });
  private ropePill: HTMLElement;
  private target = h('p', { class: 'hud__target pill', 'data-testid': 'target' });
  private eq = h('p', { class: 'hud__eq pill num', 'data-testid': 'equation' });
  private speed: HTMLButtonElement;
  readonly fire: HTMLButtonElement;
  private bubble = h('span', { class: 'fire-bubble', 'data-testid': 'tap-fire', hidden: true, 'aria-hidden': 'true' });
  private shownEq = '';
  private lit = new Set<string>();
  private idle = 0;
  private idleFor = -1;

  constructor(parent: HTMLElement, private actions: HudActions) {
    const pauseBtn = h('button', { class: 'btn btn--round', type: 'button', 'aria-label': T('btnPause'), 'data-testid': 'hud-pause' }, icon('pause'));
    onAction(this.scope, pauseBtn, () => this.actions.pause());
    const miniBtn = h('button', { class: 'minimap', type: 'button', 'aria-label': T('hudOpenChart'), 'data-testid': 'minimap' });
    onAction(this.scope, miniBtn, () => this.actions.openChart());
    this.speed = h('button', { class: 'btn speed', type: 'button', 'data-testid': 'speed', hidden: true });
    onAction(this.scope, this.speed, () => this.actions.dispatch({ type: 'SPEED' }));
    this.fire = h('button', { class: 'btn btn--primary fire', type: 'button', 'data-testid': 'fire' }, T('btnFire'));
    onAction(this.scope, this.fire, () => this.actions.dispatch({ type: 'FIRE' }), 400);
    setText(this.bubble, T('tapFire'));
    this.ropePill = h('div', { class: 'pill hud__rope' }, h('span', { class: 'pill__muted', text: T('hudRopeLeft') }), this.rope);
    this.el = h('div', { class: 'hud', hidden: true },
      h('div', { class: 'hud__left pill', 'data-testid': 'hud-crew' }, this.name, h('i', { class: 'pill__sep' }), this.faces, h('i', { class: 'pill__sep' }), this.safe),
      this.target,
      h('div', { class: 'hud__right' }, this.ropePill, pauseBtn),
      miniBtn, this.eq,
      h('div', { class: 'hud__actions' }, this.speed, h('span', { class: 'fire-wrap' }, this.bubble, this.fire)));
    parent.appendChild(this.el);
    this.mini = new Chart(miniBtn, { compact: true, rope: false }); // gameplay HUD: unchanged white route
  }

  setMission(route: Route): void {
    setText(this.name, route.name);
    this.mini.setRoute(route);
    clear(this.faces);
    this.lit.clear();
    for (const p of route.pickups) {
      const name = p.name as string;
      const f = h('span', { class: 'hud__face', 'data-name': name, title: name }, crewFace(name, 30));
      this.faces.appendChild(f);
    }
    this.setEquation('');
  }

  show(): void {
    if (!this.el.hidden) return;
    this.el.hidden = false;
    this.el.parentElement?.classList.add('has-hud');
    this.mini.layout();
    enter(this.el.querySelectorAll('.pill, .minimap, .hud__actions'));
  }

  hide(): void {
    this.el.hidden = true;
    this.el.parentElement?.classList.remove('has-hud');
    this.bubble.hidden = true;
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  /** The full subtraction, e.g. "54 − 5 = 49 km"; it stays until the next shot or a change of task clears it. */
  setEquation(text: string): void {
    if (text === this.shownEq) return;
    this.shownEq = text;
    setText(this.eq, text);
    this.eq.style.visibility = text ? 'visible' : 'hidden';
    if (text) enter(this.eq, { y: 6 });
  }

  update(route: Route, st: Readonly<GameState>, busy: boolean, dt: number): void {
    // portraits light on arrival, each person once
    for (const el of this.faces.children) {
      const name = (el as HTMLElement).dataset.name as string;
      const on = st.collectedIds.includes(name);
      if (on && !this.lit.has(name)) { this.lit.add(name); if (!isReduced()) pulse(el as HTMLElement); }
      if (!on) this.lit.delete(name);
      el.classList.toggle('is-lit', on);
    }
    // from the first unknown side on the balance stays hidden (never leaked in text or accessible names)
    const masked = ropeMasked(route, st);
    setText(this.rope, masked ? `? ${T('km')}` : `${st.remaining} ${T('km')}`);
    this.rope.setAttribute('aria-label', masked ? T('a11yMasked') : `${st.remaining} ${T('km')}`);
    setText(this.safe, T('safeCount', { n: safeTotal(st) }));
    this.ropePill.classList.toggle('is-empty', !masked && st.phase === 'shotFail' && st.remaining === 0 && st.shot?.outcome !== 'slack');
    const edge = Math.min(st.edgeIndex, route.edges.length - 1);
    setText(this.target, st.phase === 'success' ? T('targetBase') : targetLabel(route, edge));
    this.speed.hidden = !st.speedUnlocked;
    setText(this.speed, `${st.speed}×`);
    this.speed.setAttribute('aria-label', T('hudSpeed', { n: st.speed }));
    const fireReady = st.phase === 'target' && !busy;
    this.fire.disabled = !fireReady;
    this.fire.classList.toggle('is-busy', !fireReady);
    setText(this.fire, st.phase === 'flight' ? T('hudLineOut') : st.phase === 'slide' ? T('hudSliding') : T('btnFire'));
    // "Tap FIRE!" after 5 s of active idle time while aiming (paused time does not count)
    const key = fireReady ? st.token : -1;
    if (key !== this.idleFor) { this.idleFor = key; this.idle = 0; this.bubble.hidden = true; }
    if (fireReady && !st.paused) {
      this.idle += dt * 1000;
      if (this.idle >= IDLE_MS && this.bubble.hidden) { this.bubble.hidden = false; if (!isReduced()) enter(this.bubble, { y: 4 }); }
    }
  }

  dispose(): void {
    this.scope.dispose();
    this.mini.destroy();
    this.el.remove();
  }
}
