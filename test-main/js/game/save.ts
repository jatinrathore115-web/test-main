// Versioned local saves: settings and best results. Every field is validated on load; a corrupt save is replaced
// piece by piece (settings survive a bad progress block).

import type { Route } from './route';
import type { BestTable } from './scoring';

export const SAVE_KEY = 'llr.save';
export const SAVE_VERSION = 4;

export interface Settings {
  sound: boolean;
  music: number;
  effects: number;
  ambience: number;
  speech: number;
  captions: boolean;
  reducedMotion: boolean;
  mapView: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sound: true, music: 0.7, effects: 0.9, ambience: 0.7, speech: 1,
  captions: true, reducedMotion: false, mapView: false,
};

export interface Progress {
  /** Best stars per mission across every run (a new game never lowers them). */
  best: BestTable;
  /** The opening story has played at least once (Settings offers it again). */
  storySeen: boolean;
}

/**
 * Settings and best results only. There is no mid-mission checkpoint: START always begins a new game with the full
 * opening, and Home returns to the title (the game script), so nothing half-finished is ever restored.
 */
export interface SaveFile {
  v: number;
  settings: Settings;
  progress: Progress;
}

export const emptyProgress = (): Progress => ({ best: {}, storySeen: false });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isNum01 = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

export function validSettings(raw: unknown): Settings {
  const s = { ...DEFAULT_SETTINGS };
  if (!isObj(raw)) return s;
  for (const k of ['sound', 'captions', 'reducedMotion', 'mapView'] as const) if (typeof raw[k] === 'boolean') s[k] = raw[k] as boolean;
  for (const k of ['music', 'effects', 'ambience', 'speech'] as const) if (isNum01(raw[k])) s[k] = raw[k] as number;
  return s;
}

export function validProgress(raw: unknown, routes: readonly Route[]): Progress {
  const p = emptyProgress();
  if (!isObj(raw)) return p;
  if (isObj(raw.best)) {
    for (const id of routes.map((r) => r.id)) {
      const b = raw.best[id];
      if (isObj(b) && isInt(b.stars, 1, 3) && isInt(b.misses, 0, 999)) p.best[id] = { stars: b.stars, misses: b.misses };
    }
  }
  if (typeof raw.storySeen === 'boolean') p.storySeen = raw.storySeen;
  return p;
}

export interface LoadResult {
  file: SaveFile;
  /** True when something stored could not be used and was replaced by defaults. */
  corrupt: boolean;
}

export function parseSave(text: string | null, routes: readonly Route[]): LoadResult {
  const fresh: SaveFile = { v: SAVE_VERSION, settings: { ...DEFAULT_SETTINGS }, progress: emptyProgress() };
  if (text == null || text === '') return { file: fresh, corrupt: false };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { file: fresh, corrupt: true }; }
  if (!isObj(raw)) return { file: fresh, corrupt: true };
  // Version 3 saves (with a timer setting and a checkpoint) keep their settings and best stars without a warning.
  if (raw.v !== SAVE_VERSION && raw.v !== 3) return { file: { ...fresh, settings: validSettings(raw.settings) }, corrupt: true };
  return { file: { v: SAVE_VERSION, settings: validSettings(raw.settings), progress: validProgress(raw.progress, routes) }, corrupt: false };
}

export interface Store {
  read(): string | null;
  write(text: string): void;
}

export const localStore: Store = {
  read() {
    try { return globalThis.localStorage?.getItem(SAVE_KEY) ?? null; } catch { return null; }
  },
  write(text) {
    try { globalThis.localStorage?.setItem(SAVE_KEY, text); } catch { /* storage full or blocked: play on without saving */ }
  },
};

export const memoryStore = (initial: string | null = null): Store & { text: string | null } => {
  const s = { text: initial, read: () => s.text, write: (t: string) => { s.text = t; } };
  return s;
};
