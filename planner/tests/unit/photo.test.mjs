// From a picture to facilities: the camera and the reading of buildings, on drawn pictures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fitCamera, gameFrame, toMap, toPicture } from '../../src/shared/camera.js';
import { readPicture } from '../../src/shared/detect.js';
import { CAMERA, gamePicture } from '../picture.mjs';

const camera = { ...CAMERA, x0: 600.3, y0: 1300.4 }, list = [];
for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (((a + b) % 2 || a === b) && a + b < 3) list.push({ kind: 'honjo', x: 600 + a * 4, y: 1300 + b * 4, tint: a < 0 ? 'red' : 'blue' });
list.push({ kind: 'shijo', x: 611, y: 1299, tint: 'teal' }, { kind: 'shijo', x: 587, y: 1300, tint: 'red' });
for (const [x, y] of [[611, 1296], [612, 1297], [586, 1296], [587, 1297], [601, 1311], [602, 1310], [601, 1288]]) list.push({ kind: 'bakusha', x, y, tint: 'red' });
const image = gamePicture(camera, list), frame = gameFrame(image);
const spot = (x, y, du = 0, dv = 0) => { const s = toPicture(camera, x, y); return { x, y, u: s.u + du, v: s.v + dv }; };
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
  const r = readPicture(image, [wrong, spot(...A), spot(...C)], frame);
  assert.equal(r.problem, '');
  assert.deepEqual(keys(r.found), keys(list));
  assert.ok(r.miss[0] > 4 && r.miss[1] < 0.5 && r.miss[2] < 0.5);
  assert.deepEqual(readPicture(image, [{ ...spot(...A), x: B[0], y: B[1] }, { ...spot(...B), x: A[0], y: A[1] }], frame).found, [], '入れ替わっていたら何も読み取らない');
});
test('建物がない画像では、何も読み取らない', () => {
  const r = readPicture(gamePicture(camera, []), [spot(...A), spot(...B)], frame);
  assert.deepEqual([r.found, r.problem, r.agree], [[], '', null]);
});
test('建物が少ないときも、はっきり写っていれば読み取り、確かめるよう伝える', () => {
  const some = list.filter(o => o.kind === 'honjo').slice(4, 8), r = readPicture(gamePicture(camera, some), [spot(...A), spot(...B)], frame);
  assert.deepEqual([keys(r.found), r.agree, r.problem], [keys(some), null, '']);
});
