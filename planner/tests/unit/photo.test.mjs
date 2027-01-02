// From a picture to facilities: the camera and the reading of buildings, on drawn pictures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fitCamera, gameFrame, toMap, toPicture, usualTilt } from '../../src/shared/camera.js';
import { readPicture } from '../../src/shared/detect.js';
import { CAMERA, gamePicture } from '../picture.mjs';

const camera = { ...CAMERA, x0: 600.3, y0: 1300.4 }, list = [];
for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (((a + b) % 2 || a === b) && a + b < 3) list.push({ kind: 'honjo', x: 600 + a * 4, y: 1300 + b * 4, tint: a < 0 ? 'red' : 'blue' });
list.push({ kind: 'shijo', x: 611, y: 1299, tint: 'teal' }, { kind: 'shijo', x: 587, y: 1300, tint: 'red' });
for (const [x, y] of [[611, 1296], [612, 1297], [586, 1296], [587, 1297], [601, 1311], [602, 1310], [601, 1288]]) list.push({ kind: 'bakusha', x, y, tint: 'red' });
const image = gamePicture(camera, list), frame = gameFrame(image);
const spot = (x, y, du = 0, dv = 0) => { const s = toPicture(camera, x, y); return { x, y, u: s.u + du, v: s.v + dv }; };
const cells = ({ kind, x, y }) => { const [n, from] = { honjo: [3, -1], shijo: [2, 0], bakusha: [1, 0] }[kind]; return Array.from({ length: n * n }, (_, i) => `${x + from + i % n},${y + from + Math.floor(i / n)}`); };
const key = o => `${o.kind} ${o.x},${o.y} ${o.tint}`, keys = l => l.map(key).sort();
const A = [592.5, 1292.5], B = [608.5, 1300.5], C = [600.5, 1308.5];

test('画像の位置とマスは、行って戻ると同じになる', () => {
  for (const [x, y] of [[600, 1300], [585.5, 1311.25], [615, 1290]]) { const s = toPicture(camera, x, y), g = toMap(camera, s.u, s.v); assert.ok(Math.hypot(g.x - x, g.y - y) < 1e-9); }
  const right = toPicture(camera, 601, 1300), down = toPicture(camera, 600, 1301), o = toPicture(camera, 600, 1300);
  assert.ok(right.u > o.u && right.v > o.v && down.u < o.u && down.v > o.v, 'x+1 は右下、y+1 は左下');
});
test('題名の帯を除いて、ゲームの画面だけを見る', () => assert.deepEqual(frame, { left: 0, top: 31, width: 1549, height: 715 }));
test('2か所だけで、画面の端まで半マス以内で合う', () => {
  const r = fitCamera([spot(...A), spot(...B)], frame).camera;
  for (const [x, y] of [[585, 1300], [600, 1315], [615, 1290]]) { const s = toPicture(camera, x, y), g = toMap(r, s.u, s.v); assert.ok(Math.hypot(g.x - x, g.y - y) < 0.5); }
  assert.equal(fitCamera([spot(...A)], frame), null);
});
test('押した場所が少しずれていても、全部の建物を正しいマスで読み取る', () => {
  for (const [p, q] of [[[0, 0], [0, 0]], [[9, -6], [-8, 7]], [[-10, 5], [6, 8]]]) {
    const r = readPicture(image, [spot(...A, ...p), spot(...B, ...q)], frame);
    assert.equal(r.problem, '');
    assert.deepEqual(keys(r.found), keys(list));
  }
});
test('建てられないマスには読み取らない', () => {
  const r = readPicture(image, [spot(...A), spot(...B)], frame, (kind, x) => x < 600);
  assert.deepEqual(keys(r.found), keys(list.filter(o => o.x < 600)));
});
test('座標が食い違うときは知らせ、3か所目があれば正しい2か所を使う', () => {
  const wrong = { ...spot(...B), x: B[0] + 5 };
  assert.equal(readPicture(image, [spot(...A), wrong], frame).problem, 'apart');
  for (const [dx, dy] of [[6, 0], [0, 6], [8, 0]]) assert.equal(readPicture(image, [spot(...A), { ...spot(...B), x: B[0] + dx, y: B[1] + dy }], frame).problem, 'apart', `${dx},${dy}`);
  const r = readPicture(image, [wrong, spot(...A), spot(...C)], frame);
  assert.equal(r.problem, '');
  assert.deepEqual(keys(r.found), keys(list));
  assert.ok(r.miss[0] > 4 && r.miss[1] < 0.5 && r.miss[2] < 0.5);
  assert.equal(readPicture(image, [{ ...spot(...A), x: B[0], y: B[1] }, { ...spot(...B), x: A[0], y: A[1] }], frame).problem, 'apart', '入れ替わっていたら知らせる');
});
test('建物がない画像では、何も読み取らない', () => {
  const r = readPicture(gamePicture(camera, []), [spot(...A), spot(...B)], frame);
  assert.deepEqual([r.found, r.problem, r.agree], [[], '', null]);
});
test('建物が少ないときも、はっきり写っていれば読み取り、確かめるよう伝える', () => {
  const some = list.filter(o => o.kind === 'honjo').slice(4, 8), r = readPicture(gamePicture(camera, some), [spot(...A), spot(...B)], frame);
  assert.deepEqual([keys(r.found), r.agree, r.problem], [keys(some), null, '']);
});
test('1か所だけでも、建物の並びから引き具合を決めて読み取る', () => {
  for (const at of [spot(...A), spot(...B, 6, -5), spot(...C)]) {
    const r = readPicture(image, [at], frame);
    assert.deepEqual([r.problem, r.sure], ['', false]);
    assert.deepEqual(keys(r.found), keys(list));
  }
  assert.deepEqual([readPicture(gamePicture(camera, []), [spot(...A)], frame).problem, readPicture(gamePicture(camera, list.slice(0, 5)), [spot(...A)], frame).problem], ['more', 'more'], '建物が少なければ、もう1か所いる');
});
test('座標が何マスか違っていても、地形と合う位置へ直す', () => {
  const taken = new Set(list.flatMap(o => cells(o))), ground = (kind, x, y) => cells({ kind, x, y }).every(k => taken.has(k)); // everything around the buildings is river
  for (const [dx, dy] of [[1, 0], [-4, 7], [9, -9]]) {
    const at = spot(...A), r = readPicture(image, [{ ...at, x: at.x + dx, y: at.y + dy }], frame, ground);
    assert.deepEqual([r.problem, r.sure, Math.round(r.miss[0])], ['', true, Math.round(Math.hypot(dx, dy))]);
    assert.deepEqual(keys(r.found), keys(list));
  }
  const at = spot(...A), both = readPicture(image, [{ ...at, x: at.x + 5 }, spot(...B)], frame, ground);
  assert.deepEqual([both.problem, both.sure, both.miss.map(Math.round)], ['', true, [5, 0]], '食い違うときは、地形と合うほうを使う');
  assert.equal(readPicture(image, [{ ...at, x: at.x + 100 }], frame, ground).problem, 'ground', '遠く違えば知らせる');
});
test('5つの色を見分け、自分の緑の本城は1つだけ', () => {
  const tints = ['red', 'blue', 'teal', 'yellow'], many = list.map((o, i) => ({ ...o, tint: tints[i % 4] }));
  many[7] = { ...many[7], tint: 'green' };
  const r = readPicture(gamePicture(camera, many), [spot(...A), spot(...B)], frame);
  assert.deepEqual(keys(r.found), keys(many));
});
test('営所と支城: 引いた画面では名札で、近い画面では明るさで見分ける', () => {
  for (const [far, step] of [[73, 7], [36.1, 5]]) {
    const cam = { ...CAMERA, far, tilt: usualTilt(far), x0: 600.3, y0: 1300.4 }, all = [];
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) all.push({ kind: (a + b) % 2 ? 'honjo' : a % 2 ? 'eisho' : 'shijo', x: 600 + a * step, y: 1300 + b * step, tint: ['red', 'blue', 'teal', 'yellow'][(a + b + 8) % 4], named: far < 50 && !((a + b) % 2) });
    const near = all.filter(o => { const s = toPicture(cam, o.x, o.y); return s.u > 250 && s.u < 1350 && s.v > 190 && s.v < 620; }), at = (x, y) => { const s = toPicture(cam, x, y); return { x, y, u: s.u, v: s.v }; };
    const r = readPicture(gamePicture(cam, all), [at(600.5 - step, 1300.5), at(600.5 + step, 1300.5)], frame), got = new Set(r.found.map(key));
    assert.ok(near.filter(o => o.kind === 'eisho').length > 1 && near.filter(o => o.kind === 'shijo').length > 1);
    assert.deepEqual(near.map(key).filter(k => !got.has(k)), [], `${far}マス`);
  }
});
test('主城が見えないほど引いた画面は、そう伝える', () => {
  const far = { ...CAMERA, tilt: usualTilt(132), far: 132, x0: 600, y0: 1300 }, at = (x, y) => { const s = toPicture(far, x, y); return { x, y, u: s.u, v: s.v }; };
  assert.equal(readPicture(gamePicture(far, []), [at(580.5, 1290.5), at(620.5, 1310.5)], frame).problem, 'far');
});
test('主城が等間隔に並んでいても、別の引き具合と取り違えない', () => {
  for (const step of [3, 4, 5]) {
    const even = Array.from({ length: 81 }, (_, i) => ({ kind: 'honjo', x: 600 + (i % 9 - 4) * step, y: 1300 + (Math.floor(i / 9) - 4) * step, tint: i % 2 ? 'red' : 'blue' })), all = new Set(keys(even));
    const { found, camera: c } = readPicture(gamePicture(camera, even), [spot(...A, 4, -3)], frame);
    assert.ok(Math.abs(c.far - camera.far) < 1, `${step}マスおき: ${c.far}`);
    assert.ok(found.length > 30 && found.filter(o => !all.has(key(o))).length < found.length * 0.08, `${step}マスおき`);
  }
});
