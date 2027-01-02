// "From a picture", in the one-file version: nothing may leave the browser.
import assert from 'node:assert/strict';
import { toPicture } from '../../src/shared/camera.js';
import { CAMERA, gamePicture, png } from '../picture.mjs';
import { enter, finish, items, person, problems, ready, save, shot, step } from './lib.mjs';

const { page, context } = await person('alice'), sent = [];
page.on('request', r => { if (!/^(file|blob|data):/.test(r.url())) sent.push(r.url()); });
await page.goto(new URL('../../dist-test/真戦作戦盤.html', import.meta.url).href);
await ready(page);

// a place where all of it can be built, next to a castle whose name can be typed
const plan = await page.evaluate(() => {
  const { editor, view } = window.__app, free = (t, x, y) => { const r = editor.check(t, x, y, new Map()); return r.ok && !r.warnings.length; };
  let best = null;
  for (const p of view.places) {
    const x0 = Math.round(p.cx), y0 = Math.round(p.cy), list = [];
    for (let b = -3; b <= 3; b++) for (let a = -4; a <= 4; a++) if (free('honjo', x0 + a * 4, y0 + b * 4)) list.push({ kind: 'honjo', x: x0 + a * 4, y: y0 + b * 4, tint: a < 0 ? 'red' : a < 2 ? 'blue' : 'teal' });
    if (view.places.filter(q => q.name.includes(p.name)).length === 1 && (!best || list.length > best.list.length)) best = { name: p.name, x: (p.xmin + p.xmax + 1) / 2, y: (p.ymin + p.ymax + 1) / 2, list };
  }
  return best;
});
const camera = { ...CAMERA, x0: plan.x, y0: plan.y }, file = { name: 'game.png', mimeType: 'image/png', buffer: png(gamePicture(camera, plan.list)) };
const seen = plan.list.filter(o => { const s = toPicture(camera, o.x + 0.5, o.y + 0.5); return s.u > 420 && s.u < 1300 && s.v > 200 && s.v < 560; }), known = seen.at(-1), known2 = seen[0];
const inPicture = (x, y) => page.evaluate(([u, v]) => { const r = document.querySelector('.photo-map').getBoundingClientRect(), w = window.__photo.s.view; return [r.left + w.x + u * w.k, r.top + w.y + v * w.k]; }, (({ u, v }) => [u, v])(toPicture(camera, x, y)));
const tell = async (x, y, text) => { await page.mouse.click(...await inPicture(x, y)); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
const settled = () => page.waitForFunction(() => window.__photo.s.camera && !window.__photo.s.busy);
const found = () => page.evaluate(() => window.__photo.s.found.map(o => `${o.t} ${o.x},${o.y} ${o.tint ?? o.f}`).sort());
const open = async () => { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click('#from-photo').then(() => page.click('#photo-pick'))]); await c.setFiles(file); await page.waitForFunction(() => window.__photo.s.image); };

await step('画像を選び、1か所を教えるだけで、建物が正しいマスに読み取られる', async () => {
  assert.ok(seen.length >= 12, `${seen.length}`);
  await open();
  await tell(plan.x, plan.y, plan.name);
  await settled();
  const all = new Set(plan.list.map(o => `honjo ${o.x},${o.y} ${o.tint}`)), got = await found();
  assert.deepEqual(got.filter(k => !all.has(k)), []);
  assert.deepEqual(seen.map(o => `honjo ${o.x},${o.y} ${o.tint}`).filter(k => !got.includes(k)), []);
  await shot(page, 'photo');
  assert.deepEqual(await page.evaluate(() => window.__photo.s.factions), { blue: 'own', teal: 'ally', red: 'enemy', yellow: 'enemy' });
});
await step('2か所目の座標が違うと知らせて、置けない。直すと置ける', async () => {
  await tell(known.x + 0.5, known.y + 0.5, `${known.x},${known.y}`);
  await settled();
  await page.locator('#photo-place:enabled').waitFor();
  const input = page.locator('.spot input').nth(1);
  await input.fill(`${known.x + 6},${known.y}`);
  await input.press('Enter');
  await page.locator('#photo-problem').waitFor();
  assert.ok(await page.locator('#photo-place').isDisabled());
  await shot(page, 'photo-wrong');
  await input.fill(`${known.x},${known.y}`);
  await input.press('Enter');
  await page.locator('#photo-place:enabled').waitFor();
  await input.fill('ない城の名前');
  await input.press('Enter');
  await page.getByText('見つかりません').waitFor();
  await input.fill(`${known.x},${known.y}`);
  await input.press('Enter');
  await page.locator('#photo-place:enabled').waitFor();
});
await step('「陣城 901,1540」のような名前つきの座標で教えると、その建物になる', async () => {
  const input = page.locator('.spot input').nth(1), at = `${known.x},${known.y}`, tint = known.tint;
  assert.ok((await found()).includes(`honjo ${at} ${tint}`));
  await input.fill(`陣城 ${at}`);
  await input.press('Enter');
  await settled();
  const got = await found();
  assert.ok(got.includes(`jinjo ${at} ${tint}`) && !got.includes(`honjo ${at} ${tint}`), '画像の読み取りより、入力した名前を優先する');
  await input.fill(`本城 ${at}`);
  await input.press('Enter');
  await settled();
  assert.ok((await found()).includes(`honjo ${at} ${tint}`));
  await page.locator('#photo-place:enabled').waitFor();
});
await step('消す・足す・勢力を選ぶ', async () => {
  const before = (await found()).length;
  await page.click('[data-photo-tool="erase"]');
  await page.mouse.click(...await inPicture(known2.x + 0.5, known2.y + 0.5));
  assert.equal((await found()).length, before - 1);
  await page.click('[data-photo-tool="add"]');
  await page.getByLabel('足す設備', { exact: true }).selectOption('bakusha');
  await page.getByLabel('足す設備の勢力').selectOption('neutral');
  await page.mouse.click(...await inPicture(known2.x + 0.5, known2.y + 0.5));
  assert.ok((await found()).includes(`bakusha ${known2.x},${known2.y} neutral`));
  await page.getByLabel('赤（敵）').selectOption('own');
  await page.click('[data-kind="honjo"]');
  await page.getByRole('button', { name: '1個を今の場面に置く' }).waitFor();
  await page.click('[data-kind="honjo"]');
});
await step('まとめて置き、1回で元に戻せる', async () => {
  const n = (await found()).length;
  await page.click('#photo-place');
  await page.getByText(`${n}個を置きました`).waitFor();
  const now = await items(page), red = plan.list.filter(o => o.tint === 'red').map(o => `${o.x},${o.y}`);
  assert.equal(now.length, n);
  assert.ok(now.filter(i => red.includes(`${i.x},${i.y}`)).every(i => i.f === 'own' || i.t === 'bakusha'));
  for (const [tint, f] of [['blue', 'own'], ['teal', 'ally']]) { const at = plan.list.filter(o => o.tint === tint).map(o => `${o.x},${o.y}`); assert.ok(now.filter(i => at.includes(`${i.x},${i.y}`) && i.t === 'honjo').every(i => i.f === f), tint); }
  await page.keyboard.press('Control+z');
  assert.deepEqual(await items(page), []);
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await items(page)).length, n);
});
await step('貼り付けでも始まり、すでに置いた所には重ねない', async () => {
  const n = (await items(page)).length;
  await page.evaluate(async b64 => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'game.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, file.buffer.toString('base64'));
  await page.waitForFunction(() => document.querySelector('dialog.photo[open]') && window.__photo.s.image && !window.__photo.s.points.length);
  await tell(plan.x, plan.y, plan.name);
  await tell(known.x + 0.5, known.y + 0.5, `${known.x},${known.y}`);
  await settled();
  await page.getByText('重なるため置きません').waitFor();
  await page.locator('dialog.photo').getByRole('button', { name: '閉じる' }).click();
  assert.equal((await items(page)).length, n);
});
await step('どこにも通信しない・エラーが出ない', async () => assert.deepEqual([sent, problems], [[], []]));
await step('共有版でも同じように使えて、保存できる。画像は送らない', async () => {
  const B = await person('bob'), big = [];
  B.page.on('request', r => { if ((r.postDataBuffer()?.length ?? 0) > 20000) big.push(r.url()); });
  await enter(B);
  await ready(B.page);
  await B.page.click('#new');
  await B.page.fill('#ask-input', '画像から');
  await B.page.locator('dialog[open]').getByRole('button', { name: '作る', exact: true }).click();
  await B.page.locator('#from-photo').waitFor();
  const [c] = await Promise.all([B.page.waitForEvent('filechooser'), B.page.click('#from-photo').then(() => B.page.click('#photo-pick'))]);
  await c.setFiles(file);
  await B.page.waitForFunction(() => window.__photo.s.image);
  for (const [x, y, text] of [[plan.x, plan.y, plan.name], [known.x + 0.5, known.y + 0.5, `${known.x},${known.y}`]]) {
    const { u, v } = toPicture(camera, x, y);
    await B.page.mouse.click(...await B.page.evaluate(([u, v]) => { const r = document.querySelector('.photo-map').getBoundingClientRect(), w = window.__photo.s.view; return [r.left + w.x + u * w.k, r.top + w.y + v * w.k]; }, [u, v]));
    await B.page.keyboard.type(text);
    await B.page.keyboard.press('Enter');
  }
  await B.page.click('#photo-place');
  await B.page.getByText('個を置きました').waitFor();
  await save(B.page);
  assert.ok((await items(B.page)).length >= seen.length);
  assert.deepEqual([big, problems], [[], []]);
  await B.context.close();
});
await context.close();
await finish();
