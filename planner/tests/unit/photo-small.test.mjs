// One-cell buildings, colours and the edges of large pictures. Apart from photo.test.mjs so that both run at the same time.
import assert from 'node:assert/strict';
import test from 'node:test';
import { gameFrame, toPicture, usualTilt } from '../../src/shared/camera.js';
import { readPicture } from '../../src/shared/detect.js';
import { CAMERA, gamePicture } from '../picture.mjs';

const camera = { ...CAMERA, x0: 600.3, y0: 1300.4 }, list = [], frame = { left: 0, top: 31, width: 1549, height: 715 };
for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (((a + b) % 2 || a === b) && a + b < 3) list.push({ kind: 'honjo', x: 600 + a * 4, y: 1300 + b * 4, tint: a < 0 ? 'red' : 'blue' });
const spot = (x, y) => { const s = toPicture(camera, x, y); return { x, y, u: s.u, v: s.v }; };
const key = o => `${o.kind} ${o.x},${o.y} ${o.tint}`, keys = l => l.map(key).sort(), A = [592.5, 1292.5], B = [608.5, 1300.5];

test('幕舎・稽古場・馬防柵・櫓を形で見分け、赤い未読マークや旗の根元の光は建物と読まない', () => {
  const one = [], kinds = ['bakusha', 'keiko', 'fence', 'yagura'];
  for (let i = 0; i < 18; i++) one.push({ kind: kinds[i % 4], x: 595 + (i % 6) * 3, y: 1288 + Math.floor(i / 6) * 3, tint: ['red', 'blue', 'teal'][Math.floor(i / 3) % 3] });
  const large = list.filter(o => o.kind === 'honjo' && !one.some(q => Math.abs(q.x - o.x) < 3 && Math.abs(q.y - o.y) < 3));
  const at = (x, y) => { const s = toPicture(camera, x + 0.34, y + 0.23); return [Math.round(s.u), Math.round(s.v)]; }, empty = [[609, 1298], [606, 1300], [589, 1303]];
  const r = readPicture(gamePicture(camera, [...large, ...one], { marks: [[...at(...empty[0]), 5, [200, 58, 32]], [...at(...empty[1]), 5, [90, 205, 235]], [...at(...empty[2]), 5, [150, 234, 174]]] }), [spot(...A), spot(...B)], frame);
  assert.deepEqual(keys(r.found), keys([...large, ...one]));
});
test('スマホの横に長い画面で、1か所だけ教えても、画面の端まで正しいマスで読み取る', () => {
  const wide = { f: 1.8215 * 1179, cu: 1278, cv: 589.5, tilt: usualTilt(40), far: 40, x0: 600.3, y0: 1300.4 }, all = [], W = 2556, H = 1179;
  for (let y = 1260; y < 1340; y += 4) for (let x = 560; x < 640; x += 4) { const s = toPicture(wide, x + 0.5, y + 0.5); if (s.u > 60 && s.u < W - 60 && s.v > 50 && s.v < H - 50) all.push({ kind: 'honjo', x, y, tint: x < 600 ? 'red' : 'blue' }, { kind: 'yagura', x: x + 2, y: y + 2, tint: 'blue' }); }
  const picture = gamePicture(wide, all, { width: W, height: H, bar: 0 }), s = toPicture(wide, 592.5, 1304.5), r = readPicture(picture, [{ x: 592.5, y: 1304.5, u: s.u + 7, v: s.v - 6 }], gameFrame(picture));
  const want = new Set(all.map(key)), sides = r.found.filter(o => o.kind === 'honjo').map(o => toPicture(wide, o.x, o.y).u);
  assert.deepEqual(r.found.map(key).filter(k => !want.has(k)), []);
  assert.ok(Math.min(...sides) < W * 0.15 && Math.max(...sides) > W * 0.8, `${Math.min(...sides)} ${Math.max(...sides)}`);
  assert.ok(r.found.length > all.length * 0.6, `${r.found.length} / ${all.length}`);
});
test('色のにじんだ小さな建物も、青とエメラルドを取り違えない', () => {
  const far = { ...CAMERA, far: 62, tilt: usualTilt(62), x0: 600.3, y0: 1300.4 }, all = [];
  for (let b = -5; b <= 5; b++) for (let a = -5; a <= 5; a++) all.push({ kind: (a + b) % 2 ? 'honjo' : a % 2 ? 'keiko' : 'fence', x: 600 + a * 4, y: 1300 + b * 4, tint: (a + b + 10) % 4 < 2 ? 'blue' : 'teal' });
  const picture = gamePicture(far, all), soft = { ...picture, data: picture.data.slice() }, W = picture.width; // like a screenshot made smaller
  for (let v = 33; v < picture.height - 1; v++) for (let u = 1; u < W - 1; u++) for (let c = 0; c < 3; c++) { const k = (v * W + u) * 4 + c, d = picture.data; soft.data[k] = (2 * d[k] + d[k - 4] + d[k + 4] + d[k - W * 4] + d[k + W * 4]) / 6; }
  const at = (x, y) => { const s = toPicture(far, x, y); return { x, y, u: s.u, v: s.v }; }, r = readPicture(soft, [at(604.5, 1300.5), at(596.5, 1300.5)], frame), want = new Map(all.map(o => [`${o.kind} ${o.x},${o.y}`, o.tint]));
  const small = r.found.filter(o => o.kind === 'keiko' || o.kind === 'fence');
  assert.ok(small.length >= 20, `${small.length}`);
  assert.deepEqual(small.filter(o => want.get(`${o.kind} ${o.x},${o.y}`) !== o.tint).map(key), []);
});
