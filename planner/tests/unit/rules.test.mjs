import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Editor } from '../../src/shared/editor.js';
import { castleFacts, castleTotals, castlesFor, hoursTo } from '../../src/shared/castles.js';
import { FACILITIES, FACILITY, effectCells, effectRect, footprint } from '../../src/shared/facilities.js';
import { MAP_H, MAP_W, cellsBetween, gridToWorld, parseCoordinate, worldToGrid } from '../../src/shared/map.js';
import { LIMITS, PlanError, cleanPlan, emptyPlan } from '../../src/shared/plan.js';
import { GATE_GUESS, GATE_PLUS, groundOf, strategicAreas } from '../../src/shared/zones.js';

const json = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const places = json('../../data/pk3-places.json'), classes = json('../../terrain.json').classes;
const terrain = gunzipSync(readFileSync(new URL('../../data/pk3-terrain.bin.gz', import.meta.url)));
const terrainAt = groundOf(Uint8Array.from(terrain), classes);
const cells = (id, x, y) => { const r = footprint(FACILITY.get(id), x, y), out = []; for (let cy = r.y0; cy <= r.y1; cy++) for (let cx = r.x0; cx <= r.x1; cx++) out.push(`${cx},${cy}`); return out; };
const make = () => new Editor({ places, terrainAt });
const near = make(); // 600,1300 の周辺は空き地と資源地

test('占有: 2x2は「上のマス」から x+1、y+1、両方+1（ゲームで確認済みの並び）', () => {
  for (const id of ['shijo', 'eisho']) assert.deepEqual(cells(id, 1000, 1500), ['1000,1500', '1001,1500', '1000,1501', '1001,1501']);
});
test('占有: 3x3は中心から周囲1マス、1x1はそのマスだけ', () => {
  for (const id of ['honjo', 'jinjo']) assert.deepEqual(cells(id, 1000, 1500), ['999,1499', '1000,1499', '1001,1499', '999,1500', '1000,1500', '1001,1500', '999,1501', '1000,1501', '1001,1501']);
  for (const id of ['fence', 'yagura', 'teppo', 'bakusha', 'keiko', 'gungaku', 'monomi', 'chukai']) assert.deepEqual(cells(id, 1000, 1500), ['1000,1500']);
});
test('向き: 画面では基準マスが一番上、x+1が右下、y+1が左下', () => {
  const o = gridToWorld(1000, 1500), x = gridToWorld(1001, 1500), y = gridToWorld(1000, 1501);
  assert.ok(x.x > o.x && x.y > o.y && y.x < o.x && y.y > o.y);
});
test('座標: マスのどこを指しても、そのマスの座標になる（既存ツールの四捨五入のずれがない）', () => {
  for (const [x, y] of [[0, 0], [592, 1284], [1999, 3249]]) for (const fx of [0.01, 0.5, 0.99]) for (const fy of [0.01, 0.5, 0.99]) {
    const w = gridToWorld(x + fx, y + fy), g = worldToGrid(w.x, w.y);
    assert.deepEqual([Math.floor(g.x), Math.floor(g.y)], [x, y]);
  }
});
test('座標の入力: 全角や空白でも読める', () => {
  for (const s of ['1000,1500', ' 1000 , 1500 ', '1000 1500', '１０００，１５００', '(1000,1500)', '1000、1500']) assert.deepEqual(parseCoordinate(s), [1000, 1500], s);
  for (const s of ['稽古場 1000,1500', '本山営所 1000,1500', '天空城1　1000，1500', '1000,1500 馬防柵', '（1000,1500あたり。）', '稽古場：1000、1500']) assert.deepEqual(parseCoordinate(s), [1000, 1500], `名前つき: ${s}`);
  for (const s of ['', '1000', '金子城', '稽古場', '天空城1 2', '1000,15000', '-1,5', '1.5,3']) assert.equal(parseCoordinate(s), null, s);
});

test('仕様: 依頼どおりの設備がそろい、未確認の値は推測で埋めていない', () => {
  assert.deepEqual(FACILITIES.map(f => [f.name, f.size, f.anchor, f.range.status, f.range.cells]), [
    ['本城', 3, 'center', 'none', null], ['陣城', 3, 'center', 'unconfirmed', null], ['支城', 2, 'top', 'none', null], ['営所', 2, 'top', 'unconfirmed', null],
    ['馬防柵', 1, 'center', 'none', null], ['櫓', 1, 'center', 'confirmed', 1], ['鉄砲櫓', 1, 'center', 'confirmed', 1], ['幕舎', 1, 'center', 'none', null], ['稽古場', 1, 'center', 'none', null],
    ['軍楽陣', 1, 'center', 'unconfirmed', null], ['物見櫓', 1, 'center', 'unconfirmed', null], ['仲介所', 1, 'center', 'confirmed', 1]
  ]);
  assert.deepEqual(FACILITIES.filter(f => f.clan).map(f => f.name), ['陣城', '営所', '軍楽陣', '物見櫓', '仲介所']);
});
test('効果範囲: 櫓は斜めを含む3x3。未確認は入力するまで表示せず、外側から数える', () => {
  assert.deepEqual(effectRect(FACILITY.get('yagura'), 10, 10, {}), { x0: 9, y0: 9, x1: 11, y1: 11 });
  assert.equal(effectRect(FACILITY.get('jinjo'), 10, 10, {}), null);
  assert.deepEqual(effectRect(FACILITY.get('jinjo'), 10, 10, { jinjo: 2 }), { x0: 7, y0: 7, x1: 13, y1: 13 });
  assert.deepEqual(effectRect(FACILITY.get('eisho'), 10, 10, { eisho: 1 }), { x0: 9, y0: 9, x1: 12, y1: 12 });
  assert.equal(effectCells(FACILITY.get('honjo'), { honjo: 5 }), null);
});

test('配置: 重なりは置けず、相手の名前と座標を理由に出す', () => {
  const e = make();
  assert.ok(e.place('honjo', 600, 1300, 'own').ok);
  for (const [type, x, y, ok] of [['fence', 601, 1301, false], ['fence', 602, 1301, true], ['eisho', 598, 1298, false], ['eisho', 597, 1298, true], ['jinjo', 602, 1302, false], ['jinjo', 602, 1303, true], ['jinjo', 603, 1300, true]]) {
    const r = e.check(type, x, y);
    assert.equal(r.ok, ok, `${type} ${x},${y}`);
    if (!ok) assert.match(r.errors[0], /本城（600,1300）と重なっています/);
  }
  assert.equal(e.scene.items.length, 1);
});
test('配置: マップの外は置けない', () => {
  for (const [type, x, y, ok] of [['honjo', 0, 1300, false], ['honjo', 1, 1, true], ['eisho', 1999, 5, false], ['eisho', 1998, 3248, true], ['fence', 1999, 3249, true], ['fence', -1, 0, false], ['fence', 0, 3250, false]]) {
    const r = near.check(type, x, y);
    assert.equal(r.ok, ok, `${type} ${x},${y}`);
    if (!ok) assert.match(r.errors[0], /マップの外/);
  }
});
test('配置: ゲームの城・関所の上には置けず、名前を出す', () => {
  const r = near.check('fence', 594, 1286); // 金子城の端
  assert.deepEqual([r.ok, r.errors], [false, ['金子城と重なっています']]);
  assert.equal(near.check('fence', 595, 1286).ok, true);
});
test('配置: 通れない地形は赤い注意つきで置ける', () => {
  let wall = -1;
  for (let i = 1300 * MAP_W + 500; wall < 0; i++) if (classes[terrain[i]].id === 'wall') wall = i;
  const r = near.check('fence', wall % MAP_W, Math.floor(wall / MAP_W));
  assert.deepEqual([r.ok, r.warnings, r.bad.length], [true, ['山・城壁などです（基本的に建設できません）'], 1]);
  assert.deepEqual(near.check('fence', 600, 1300).warnings, []);
});
test('配置: 戦争地帯に建設できるのは、ゲームの説明にある6つだけ', () => {
  const can = (x, y) => FACILITIES.filter(f => !near.check(f.id, x, y).warnings.some(w => w.includes('戦争地帯'))).map(f => f.name);
  for (const [x, y] of [[1050, 1690], [917, 1486], [943, 1516]]) assert.deepEqual(can(x, y), ['馬防柵', '櫓', '鉄砲櫓', '軍楽陣', '物見櫓', '仲介所'], `${x},${y}`);
  assert.deepEqual(near.check('honjo', 1050, 1690).warnings, ['戦争地帯です。戦略要地では遷城できません']);
  assert.deepEqual(near.check('bakusha', 1050, 1690).warnings, ['戦争地帯です。建設できるのは馬防柵、櫓、鉄砲櫓、仲介所、物見櫓、軍楽陣だけです']);
  assert.deepEqual(make().placeMany('fence', cellsBetween(1051, 1687, 1056, 1687), 'own'), { added: 6, skipped: 0 }, '馬防柵は戦争地帯にも並べられる');
  assert.equal(make().placeMany('keiko', cellsBetween(1051, 1687, 1056, 1687), 'own').skipped, 3);
});
test('地域: 戦争地帯の推定と、本山城のまわり3マスの戦略要地', () => {
  assert.deepEqual([[917, 1486], [918, 1486], [1053, 1687]].map(([x, y]) => terrainAt(x, y).name), ['戦争地帯', '戦争地帯（推定）', '戦争地帯'], 'ゲームで確かめたマスだけ推定と出さない');
  assert.deepEqual(strategicAreas(places), [{ name: '本山城', x0: 922, y0: 1497, x1: 933, y1: 1508 }]);
  for (const [x, y, ok] of [[926, 1498, false], [925, 1496, false], [925, 1495, true], [935, 1499, true], [934, 1499, false], [923, 1510, true], [920, 1504, true]]) assert.deepEqual(near.check('honjo', x, y).warnings, ok ? [] : ['戦略要地には遷城できません'], `${x},${y}`);
  for (const f of FACILITIES) if (f.id !== 'honjo') assert.ok(!near.check(f.id, 923, 1498).warnings.length, f.name);
  const after = n => places.find(p => p.name === n).level + GATE_PLUS.get(n);
  assert.deepEqual([...GATE_PLUS.keys()].map(after), [8, 8, 8, 8, 9, 8, 8, 9], 'ゲームの画面のレベル');
  assert.deepEqual([...GATE_GUESS], ['東祖谷落合関所']);
});
test('地形: ゲームと合わない資源の種類は持たない', () => {
  assert.deepEqual([[1055, 1686], [1057, 1687], [1053, 1687]].map(([x, y]) => terrainAt(x, y).name), ['土地', '駅路', '戦争地帯'], 'ゲームで見比べた3か所');
  assert.ok(!classes.some(c => /木材|石材|兵糧|鉄|銀|資源/.test(c.name)));
});
test('馬防柵: 速いドラッグでも隙間なくつながり、置けないマスは飛ばす', () => {
  const line = cellsBetween(590, 1310, 612, 1318);
  for (let i = 1; i < line.length; i++) assert.ok(Math.max(Math.abs(line[i][0] - line[i - 1][0]), Math.abs(line[i][1] - line[i - 1][1])) === 1);
  assert.deepEqual([line[0], line.at(-1)], [[590, 1310], [612, 1318]]);
  const e = make();
  e.place('honjo', 600, 1300, 'own');
  e.begin();
  const a = e.placeMany('fence', cellsBetween(597, 1300, 600, 1300), 'own'), b = e.placeMany('fence', cellsBetween(601, 1300, 604, 1300), 'own');
  e.end();
  assert.deepEqual([a, b], [{ added: 2, skipped: 2 }, { added: 3, skipped: 1 }]);
  e.undo();
  assert.equal(e.scene.items.length, 1, '1回のドラッグは1回で元に戻る');
});

test('移動: まとめて動かせる。1つでも置けなければ全部動かさない', () => {
  const e = make();
  const a = e.place('honjo', 600, 1300, 'own').item, b = e.place('fence', 602, 1300, 'own').item;
  e.place('fence', 610, 1300, 'enemy');
  e.selection = new Set([a.id, b.id]);
  assert.equal(e.move(1, 0).ok, true, '自分たち同士の元の位置とは重ならない');
  assert.equal(e.move(7, 0).ok, false);
  assert.deepEqual(e.scene.items.map(i => i.x), [601, 603, 610]);
});
test('元に戻す・やり直す: 置く、動かす、名前、削除、場面を順に戻せる', () => {
  const e = make(), start = e.doc;
  const a = e.place('honjo', 600, 1300, 'own').item;
  e.selection = new Set([a.id]);
  e.updateSelected({ n: '本陣', m: 'メモ', f: 'ally' });
  e.move(2, 3);
  const scene = e.addScene('1日目');
  assert.equal(e.scene.id, scene.id);
  e.selection = new Set([a.id]);
  e.removeSelected();
  assert.deepEqual(e.doc.scenes.map(s => s.items.length), [1, 0], '場面を変えても前の場面は残る');
  const end = e.doc;
  for (let i = 0; i < 5; i++) assert.ok(e.undo());
  assert.equal(e.doc, start);
  assert.equal(e.dirty, false, '全部戻せば未保存ではない');
  assert.equal(e.undo(), false);
  while (e.redo());
  assert.equal(e.doc, end);
});
test('閲覧専用: 何をしても変わらない', () => {
  const e = make(), plan = emptyPlan();
  plan.scenes[0].items.push({ id: 'a1', t: 'honjo', x: 600, y: 1300, f: 'own' });
  e.load({ title: '他人の案', plan, readonly: true });
  const doc = e.doc;
  e.selection = new Set(['a1']);
  e.place('fence', 610, 1300, 'own'); e.placeMany('fence', [[611, 1300]], 'own'); e.move(1, 1); e.removeSelected(); e.updateSelected({ n: 'x' });
  e.setTitle('x'); e.setRange('jinjo', 3); e.addScene('x'); e.renameScene('x'); e.addDrawing({ k: 'line', p: [1, 1, 2, 2], c: 0, w: 1 });
  assert.equal(e.doc, doc);
  assert.equal(e.dirty, false);
});
test('書き込み: 追加・移動・削除ができ、保存前の検査を通る', () => {
  const e = make();
  for (const [k, p, s] of [['arrow', [600, 1300, 620, 1310]], ['line', [1, 2, 3, 4, 5, 6]], ['area', [1, 1, 9, 1, 5, 9]], ['text', [600.123, 1300.456], '集合']]) assert.ok(e.addDrawing({ k, p, c: 1, w: 2, ...(s ? { s } : {}) }));
  e.selection = new Set([e.scene.drawings[3].id]);
  e.move(1, 1);
  assert.deepEqual(e.scene.drawings[3].p, [601.12, 1301.46]);
  assert.deepEqual(cleanPlan(e.plan), e.plan);
  e.removeSelected();
  assert.equal(e.scene.drawings.length, 3);
});
test('案の検査: 上限と不正な値をはじき、正しい案はそのまま通す', () => {
  const plan = items => ({ ...emptyPlan(), scenes: [{ id: 's1', name: 'a', items, drawings: [] }] });
  const fences = Array.from({ length: LIMITS.items + 1 }, (_, i) => ({ id: `f${i}`, t: 'fence', x: i % 1000, y: 1000 + Math.floor(i / 1000), f: 'own' }));
  assert.equal(cleanPlan(plan(fences.slice(0, LIMITS.items))).scenes[0].items.length, LIMITS.items);
  assert.throws(() => cleanPlan(plan(fences)), PlanError);
  assert.throws(() => cleanPlan(plan([fences[0], { ...fences[1], id: 'f0' }])), /番号が重なって/);
  assert.throws(() => cleanPlan({ ...emptyPlan(), ranges: { jinjo: 99 } }), PlanError);
  assert.deepEqual(cleanPlan({ ...emptyPlan(), ranges: { jinjo: 3, yagura: 9 } }).ranges, { jinjo: 3 }, '確認済みの範囲は案から変えられない');
  const d = { id: 'd1', k: 'line', p: [1, 1, 2, 2], c: 0, w: 1 };
  for (const bad of [{ ...d, p: [1, 1] }, { ...d, p: [1, 1, NaN, 2] }, { ...d, c: 99 }, { ...d, k: 'constructor' }, { ...d, k: 'text', p: [1, 1], s: '' }]) assert.throws(() => cleanPlan({ ...emptyPlan(), scenes: [{ id: 's', name: 'a', items: [], drawings: [bad] }] }), PlanError);
});

const place = name => places.find(p => p.name === name);
test('城の数字: ゲームの画面どおりで、見ていない所は埋めない', () => {
  const row = n => { const r = castleFacts(place(n)); return [r.level, r.durability, ...r.troops, ...r.guard, r.resource, r.treasury, r.members]; };
  assert.deepEqual(row('犬墓城'), [4, 15000, 21000, 8, 2100, 1, 300, 100, 1]);
  assert.deepEqual(row('井上城'), [5, 50000, 27000, 10, 3600, 1, 400, 110, 2]);
  assert.deepEqual(row('粟井城'), [7, 200000, 45000, 18, 6000, 1, 750, 130, 4]);
  assert.deepEqual(row('立川要害'), [8, 400000, 60000, 24, 7200, 1, 1000, 150, 5]);
  assert.deepEqual(row('本山城'), [9, 800000, 75000, 40, 9600, 1, 2000, 170, 6]);
  assert.deepEqual(row('助藤関所'), [8, 400000, 60000, 24, 7200, 1, 500, 120, 3]);
  assert.deepEqual(row('芝生城'), [6, 100000, 36000, 14, 4800, 1, 500, 120, 3]);
  assert.deepEqual([...row('岡豊城'), castleFacts(place('岡豊城')).hegemony], [10, 1800000, 90000, 60, 12000, 1, 3000, 200, 10, 80]);
  assert.deepEqual(row('庵谷関所'), [8, 400000, 60000, 24, 7200, 1, 1000, 150, 5]);
  assert.deepEqual(row('大井平関所'), [9, 800000, 75000, 40, 9600, 1, 2000, 170, 6]);
  assert.deepEqual(row('東祖谷落合関所'), [9, 800000, 75000, 40, 9600, 1, 750, 130, 4], '上がった後も、報酬は元のレベルのまま');
  assert.deepEqual(castleFacts(place('東祖谷落合関所')).before, { durability: 200000, troops: [45000, 18], guard: [6000, 1] });
  assert.equal(castleFacts(place('助藤関所')).before.durability, undefined);
  assert.deepEqual([castleFacts(place('北山関所')).durability, castleFacts(place('北山関所')).members], [undefined, 3]);
  for (const p of places) assert.ok(castleFacts(p)?.members > 0, `${p.name}: どの城も計算に入る`);
});
test('一門の計算: 自軍の城だけを足す', () => {
  const castles = Object.fromEntries([['立川要害', 'own'], ['本山城', 'own'], ['助藤関所', 'own'], ['岡豊城', 'own'], ['粟井城', 'enemy'], ['井上城', 'ally']].map(([n, f]) => [place(n).id, f]));
  const t = castleTotals(castles, places);
  assert.deepEqual([t.cities, t.gates, t.resource, t.treasury, t.members, t.hegemony], [3, 1, 6500, 640, 24, 120]);
  assert.equal(castleTotals(undefined, places).members, 0);
  assert.deepEqual(castlesFor(31, {}, places), [{ level: 5, count: 16 }, { level: 6, count: 11 }, { level: 7, count: 8 }, { level: 8, count: 7 }], 'Lv.4は24城、Lv.9は3城、Lv.10は1城しかないので出さない');
  assert.deepEqual([hoursTo(980000, 920000, 600), hoursTo(10, 10, 0), hoursTo(10, 5, 0)], [100, 0, null]);
});
test('城の持ち主と一門の数字: 場面ごとに変えられ、元に戻せて、保存前の検査を通る', () => {
  const e = make(), id = place('本山城').id;
  e.setClan('members', 60);
  e.addScene('3日目');
  assert.ok(e.setCastles([id], 'own'));
  assert.ok(!e.setCastles([id], 'own'), '同じ値では履歴を増やさない');
  assert.deepEqual(e.doc.scenes.map(s => s.castles ?? {}), [{}, { [id]: 'own' }]);
  const { clan, scenes } = cleanPlan(JSON.parse(JSON.stringify(e.plan)));
  assert.deepEqual([clan, scenes[1].castles, 'castles' in scenes[0]], [{ members: 60 }, { [id]: 'own' }, false]);
  e.undo();
  assert.deepEqual(e.scene.castles ?? {}, {});
  e.redo();
  e.setCastles([id], null);
  e.setClan('members', null);
  assert.deepEqual(cleanPlan(JSON.parse(JSON.stringify(e.plan))).clan, undefined);
  const scene = castles => ({ ...emptyPlan(), scenes: [{ id: 's', name: 'a', items: [], drawings: [], castles }] });
  for (const bad of [[], 'x', { 1: 'boss' }, { '<b>': 'own' }, { 1: { toString: 'own' } }, Object.fromEntries(Array.from({ length: LIMITS.castles + 1 }, (_, i) => [i + 1, 'own']))]) assert.throws(() => cleanPlan(scene(bad)), PlanError);
  for (const bad of [[], { members: -1 }, { funds: 1.5 }, { goal: '98' }, { treasury: 1e13 }]) assert.throws(() => cleanPlan({ ...emptyPlan(), clan: bad }), PlanError);
  assert.deepEqual(cleanPlan({ ...emptyPlan(), clan: { members: 5, evil: 'x' } }).clan, { members: 5 });
});

test('地形データ: 元の通行データと食い違いがなく、城の位置も一致する', async () => {
  const vm = await import('node:vm'), ctx = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../../../pk3_embedded_data.js', import.meta.url), 'utf8'), ctx);
  const d = ctx.window.PK3_EMBEDDED, bits = Buffer.from(d.passableLandB64, 'base64');
  assert.equal(terrain.length, MAP_W * MAP_H);
  let wrong = 0;
  for (let i = 0; i < terrain.length; i++) if (((bits[i >> 3] >> (i & 7)) & 1) !== (classes[terrain[i]].rule === 'blocked' ? 0 : 1)) wrong++;
  assert.equal(wrong, 0);
  assert.equal(places.length, d.cities.length + d.gates.length);
  for (const p of places) for (const [x, y] of [[p.xmin, p.ymin], [p.xmax, p.ymax]]) assert.equal(terrainAt(x, y).id, p.kind);
  const painted = Uint8Array.from(terrain);
  groundOf(painted, classes);
  const changed = [...painted.keys()].filter(i => painted[i] !== terrain[i]);
  assert.ok(changed.length > 200 && changed.every(i => classes[terrain[i]].id === 'land' && classes[painted[i]].id === 'contest'), '推定で変えるのは普通の土地だけ');
});
