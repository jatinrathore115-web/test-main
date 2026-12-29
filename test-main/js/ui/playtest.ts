// The playtest report (only with ?playtest): a small "Playtest log" button on the home screen opens a table of the
// recorded mission runs per clock length, with a CSV download and a Clear button. For the people running a playtest,
// not for children; it never appears in normal play.

import { readRuns, summarise, toCsv, type PlaytestRun } from '../game/playtest';
import type { Store } from '../game/save';
import { clear, h } from './dom';

export class PlaytestPanel {
  private btn: HTMLButtonElement;
  private overlay: HTMLElement;

  constructor(parent: HTMLElement, private store: Store, private missions: { id: string; name: string }[]) {
    this.btn = h('button', { class: 'btn btn--outline playtest-btn', type: 'button', 'data-testid': 'playtest-open' }, T('ptButton'));
    this.overlay = h('div', { class: 'overlay', hidden: true, 'data-testid': 'playtest' });
    this.btn.addEventListener('click', () => this.open());
    this.overlay.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') { e.stopPropagation(); this.close(); } });
    parent.append(this.btn, this.overlay);
  }

  private close(): void {
    this.overlay.hidden = true;
    clear(this.overlay);
    this.btn.focus({ preventScroll: true });
  }

  private open(): void {
    const runs = readRuns(this.store);
    const name = (id: string) => this.missions.find((m) => m.id === id)?.name ?? id;
    const rows = summarise(runs, this.missions.map((m) => m.id));
    const s = (x: number | null) => (x === null ? '–' : `${x} s`);
    const table = rows.length
      ? h('table', { class: 'playtest__table' },
        h('thead', {}, h('tr', {}, ...['ptMission', 'ptClock', 'ptRuns', 'ptInTime', 'ptSpare', 'ptSpareMin', 'ptUsed80'].map((k) => h('th', { scope: 'col' }, T(k))))),
        h('tbody', {}, ...rows.map((r) => h('tr', {},
          h('th', { scope: 'row' }, name(r.mission)), h('td', {}, `${r.clockSec} s`), h('td', {}, String(r.runs)),
          h('td', {}, `${r.inTime} (${Math.round((100 * r.inTime) / r.runs)}%)`), h('td', {}, s(r.spareMedian)), h('td', {}, s(r.spareMin)), h('td', {}, s(r.usedP80))))))
      : h('p', { class: 'body', 'data-testid': 'playtest-empty' }, T('ptNone'));
    const untimed = runs.filter((r: PlaytestRun) => !r.timed).length;
    const download = h('button', { class: 'btn btn--primary', type: 'button', 'data-testid': 'playtest-csv', disabled: runs.length ? null : true }, T('ptDownload'));
    const wipe = h('button', { class: 'btn btn--ghost', type: 'button', 'data-testid': 'playtest-clear', disabled: runs.length ? null : true }, T('ptClear'));
    const shut = h('button', { class: 'btn btn--outline', type: 'button', 'data-testid': 'playtest-close' }, T('ptClose'));
    download.addEventListener('click', () => {
      const a = h('a', { href: URL.createObjectURL(new Blob([toCsv(runs)], { type: 'text/csv' })), download: 'last-light-rescue-playtest.csv' });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    });
    wipe.addEventListener('click', () => { if (window.confirm(T('ptClearAsk'))) { this.store.write('[]'); this.open(); } });
    shut.addEventListener('click', () => this.close());
    const card = h('div', { class: 'card dialog playtest', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'pt-h' },
      h('h2', { id: 'pt-h' }, T('ptTitle')),
      h('p', { class: 'body' }, T('ptNote')),
      table,
      untimed ? h('p', { class: 'body playtest__small' }, T('ptUntimed', { n: untimed })) : null,
      h('div', { class: 'actions' }, download, wipe, shut));
    clear(this.overlay);
    this.overlay.append(card);
    this.overlay.hidden = false;
    shut.focus({ preventScroll: true });
  }
}
