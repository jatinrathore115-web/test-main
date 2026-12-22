// Make locales/locales.js and locales/voice.js from locales/locales.json and assets/VO/.
//
//     node tools/i18n/build_locales.mjs
//
// Node port of build_locales.py (same output), so `npm run build` needs nothing but Node: it runs on Windows
// machines that have no Python installed. See build_locales.py for what the two files are for.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES = join(ROOT, 'locales', 'locales.json');
const VO = join(ROOT, 'assets', 'VO');
const EXTS = ['.m4a', '.webm', '.mp3', '.ogg'];
const TIMINGS = join(ROOT, 'tools', 'vo');

/** Duration from an MP4/M4A 'mvhd' box, or 0. */
function mp4Seconds(buf) {
  const i = buf.indexOf('mvhd');
  if (i < 4) return 0;
  let scale, dur;
  if (buf[i + 4] === 1) { scale = buf.readUInt32BE(i + 24); dur = Number(buf.readBigUInt64BE(i + 28)); }
  else { scale = buf.readUInt32BE(i + 16); dur = buf.readUInt32BE(i + 20); }
  return scale ? Math.round((dur / scale) * 1000) / 1000 : 0;
}

const data = JSON.parse(readFileSync(LOCALES, 'utf8'));
const en = data.en ?? {};
writeFileSync(join(ROOT, 'locales', 'locales.js'),
  '// GENERATED from locales/locales.json by tools/i18n/build_locales.py - do not edit by hand\n' +
  'window.I18N_DATA = ' + JSON.stringify(data, null, 1) + ';\n', 'utf8');

const voice = {};
const unknown = [];
const langs = existsSync(VO) ? readdirSync(VO).filter((d) => statSync(join(VO, d)).isDirectory()).sort() : [];
for (const lang of langs) {
  const clips = {};
  const tf = join(TIMINGS, `timings.${lang}.json`);
  const timing = existsSync(tf) ? JSON.parse(readFileSync(tf, 'utf8')) : {};
  for (const name of readdirSync(join(VO, lang)).sort()) {
    const ext = extname(name).toLowerCase();
    if (!EXTS.includes(ext)) continue;
    const key = parse(name).name;
    if (!(key in en)) { unknown.push(name); continue; }
    const raw = readFileSync(join(VO, lang, name));
    const v = createHash('md5').update(raw).digest('hex').slice(0, 8);
    const t = timing[key] ?? {};
    const secs = t.seconds || (ext === '.m4a' ? mp4Seconds(raw) : 0);
    clips[key] = [`${name}?v=${v}`, secs, t.words ?? []];
  }
  voice[lang] = { dir: `assets/VO/${lang}/`, clips };
}
writeFileSync(join(ROOT, 'locales', 'voice.js'),
  '// GENERATED from assets/VO/ by tools/i18n/build_locales.py - do not edit by hand\n' +
  'window.I18N_VOICE = ' + JSON.stringify(voice) + ';\n', 'utf8');

const n = Object.values(en).reduce((s, v) => s + (Array.isArray(v) ? v.length : 1), 0);
const summary = Object.entries(voice).map(([k, v]) => `${k}: ${Object.keys(v.clips).length} clips`).join(', ') || 'no clips';
console.log(`locales.js: ${n} English lines; voice.js: ${summary}`);
if (unknown.length) console.log('Clips with no matching key in locales.json: ' + unknown.join(', '));
