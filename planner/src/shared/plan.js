import { SEASON, MAP_W, MAP_H, cellKey, inMap } from './map.js';
import { FACILITY, FACTION, MAX_RANGE, footprint } from './facilities.js';

export const FORMAT = 1;
export const LIMITS = {
  title: 60, scenes: 10, sceneName: 20, items: 2000, itemsTotal: 6000, name: 40, memo: 500,
  drawings: 200, points: 400, text: 80, castles: 300, clan: 1e12, bytes: 900_000
};
export const DRAW_KINDS = { arrow: '矢印', line: '線', area: '範囲', text: '文字' };
export const DRAW_COLORS = ['#ffd23f', '#ff6b5e', '#58a6ff', '#4ade80', '#ffffff', '#1b1f24'];

export class PlanError extends Error {}
const fail = message => { throw new PlanError(message); };
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Trim, drop control characters (line breaks survive only when `multiline`), and check the length. */
export function cleanText(value, max, label, multiline = false) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(`${label}が文字ではありません`);
  const text = value.replace(/\r\n?/g, '\n').replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, ' ').trim();
  if (text.length > max) fail(`${label}が長すぎます（${max}文字まで）`);
  return text;
}
export function cleanTitle(value) {
  return cleanText(value, LIMITS.title, '案の名前') || '無題の案';
}
function cleanId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9]{1,16}$/i.test(value)) fail('設備の番号が正しくありません');
  return value;
}

export function newId() {
  const a = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(a, v => (v % 36).toString(36)).join('');
}
export function emptyPlan() {
  return { format: FORMAT, season: SEASON, ranges: {}, scenes: [{ id: newId(), name: '開戦前', items: [], drawings: [] }] };
}

function cleanItem(raw, used) {
  if (!isObject(raw)) fail('設備のデータが正しくありません');
  const spec = typeof raw.t === 'string' ? FACILITY.get(raw.t) : null;
  if (!spec) fail('知らない種類の設備が含まれています');
  if (typeof raw.f !== 'string' || !FACTION.has(raw.f)) fail('勢力の指定が正しくありません');
  if (!Number.isInteger(raw.x) || !Number.isInteger(raw.y)) fail('設備の座標が正しくありません');
  const r = footprint(spec, raw.x, raw.y);
  if (!inMap(r.x0, r.y0) || !inMap(r.x1, r.y1)) fail(`${spec.name}（${raw.x},${raw.y}）がマップの外にはみ出しています`);
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) {
    const key = cellKey(x, y);
    if (used.has(key)) fail(`設備が重なっています（${x},${y}）`);
    used.add(key);
  }
  const item = { id: cleanId(raw.id), t: spec.id, x: raw.x, y: raw.y, f: raw.f };
  const n = cleanText(raw.n, LIMITS.name, '設備の名前'), m = cleanText(raw.m, LIMITS.memo, 'メモ', true);
  if (n) item.n = n;
  if (m) item.m = m;
  return item;
}

function cleanDrawing(raw) {
  if (!isObject(raw) || !Object.hasOwn(DRAW_KINDS, raw.k)) fail('書き込みのデータが正しくありません');
  const need = { arrow: 4, line: 4, area: 6, text: 2 }[raw.k];
  if (!Array.isArray(raw.p) || raw.p.length % 2 || raw.p.length < need || raw.p.length > LIMITS.points * 2) fail('書き込みの点の数が正しくありません');
  const p = raw.p.map((v, i) => {
    const max = i % 2 ? MAP_H : MAP_W;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < -200 || v > max + 200) fail('書き込みの位置が正しくありません');
    return Math.round(v * 100) / 100;
  });
  if (!Number.isInteger(raw.c) || raw.c < 0 || raw.c >= DRAW_COLORS.length) fail('書き込みの色が正しくありません');
  if (!Number.isInteger(raw.w) || raw.w < 1 || raw.w > 3) fail('書き込みの太さが正しくありません');
  const out = { id: cleanId(raw.id), k: raw.k, p, c: raw.c, w: raw.w };
  if (raw.k === 'text') out.s = cleanText(raw.s, LIMITS.text, '書き込みの文字') || fail('書き込みの文字が空です');
  return out;
}

/** {place id: side}. Ids that are not on the map do no harm: nothing shows or counts them. */
function cleanCastles(raw) {
  if (raw === undefined) return null;
  if (!isObject(raw)) fail('城の持ち主のデータが正しくありません');
  const list = Object.entries(raw);
  if (list.length > LIMITS.castles) fail(`城の持ち主は${LIMITS.castles}か所までです`);
  for (const [id, f] of list) if (!/^[1-9]\d{0,3}$/.test(id) || typeof f !== 'string' || !FACTION.has(f)) fail('城の持ち主の指定が正しくありません');
  return list.length ? Object.fromEntries(list) : null;
}
export const CLAN_FIELDS = ['members', 'treasury', 'funds', 'goal']; // what does not come from castles: member limit, income; then money at hand and needed
function cleanClan(raw) {
  if (raw === undefined) return null;
  if (!isObject(raw)) fail('一門の数字が正しくありません');
  const out = {};
  for (const k of CLAN_FIELDS) {
    if (raw[k] === undefined) continue;
    if (!Number.isInteger(raw[k]) || raw[k] < 0 || raw[k] > LIMITS.clan) fail('一門の数字が正しくありません');
    out[k] = raw[k];
  }
  return Object.keys(out).length ? out : null;
}

/** Check plan data from outside (server request, file, browser storage) and return a clean copy. Throws PlanError. */
export function cleanPlan(raw) {
  if (!isObject(raw)) fail('案のデータが正しくありません');
  if (raw.format !== FORMAT) fail('この版では開けない形式の案です');
  if (raw.season !== SEASON) fail('PK3以外のシーズンの案です');
  const ranges = {};
  if (raw.ranges !== undefined && !isObject(raw.ranges)) fail('効果範囲の指定が正しくありません');
  for (const [id, n] of Object.entries(raw.ranges ?? {})) {
    if (FACILITY.get(id)?.range.status !== 'unconfirmed') continue; // confirmed later in facilities.json: the plan's guess is dropped
    if (!Number.isInteger(n) || n < 1 || n > MAX_RANGE) fail(`効果範囲は1〜${MAX_RANGE}マスで入力してください`);
    ranges[id] = n;
  }
  if (!Array.isArray(raw.scenes) || !raw.scenes.length || raw.scenes.length > LIMITS.scenes) fail(`場面は1〜${LIMITS.scenes}個にしてください`);
  let total = 0;
  const sceneIds = new Set();
  const scenes = raw.scenes.map(s => {
    if (!isObject(s) || !Array.isArray(s.items) || !Array.isArray(s.drawings ?? [])) fail('場面のデータが正しくありません');
    if (s.items.length > LIMITS.items) fail(`1つの場面に置ける設備は${LIMITS.items}個までです`);
    if ((s.drawings ?? []).length > LIMITS.drawings) fail(`1つの場面の書き込みは${LIMITS.drawings}個までです`);
    total += s.items.length;
    if (total > LIMITS.itemsTotal) fail(`全場面の設備の合計は${LIMITS.itemsTotal}個までです`);
    const id = cleanId(s.id), used = new Set(), ids = new Set();
    if (sceneIds.has(id)) fail('場面の番号が重なっています');
    sceneIds.add(id);
    const unique = o => { if (ids.has(o.id)) fail('設備の番号が重なっています'); ids.add(o.id); return o; };
    const castles = cleanCastles(s.castles);
    return {
      id, name: cleanText(s.name, LIMITS.sceneName, '場面の名前') || '場面',
      items: s.items.map(i => unique(cleanItem(i, used))),
      drawings: (s.drawings ?? []).map(d => unique(cleanDrawing(d))),
      ...(castles && { castles })
    };
  });
  const clan = cleanClan(raw.clan);
  return { format: FORMAT, season: SEASON, ranges, ...(clan && { clan }), scenes };
}
export const countItems = plan => Math.max(...plan.scenes.map(s => s.items.length));
