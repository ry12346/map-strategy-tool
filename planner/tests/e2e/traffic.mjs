// How much goes over the line, on a phone. Without the helpers of lib.mjs that intercept requests: those switch the browser's own memory off.
import assert from 'node:assert/strict';
import { Client, samplePlan } from '../harness.mjs';
import { browser, devices, finish, problems, ready, server, step } from './lib.mjs';

const alice = new Client(server.origin), bob = new Client(server.origin);
await alice.login('alice');
await bob.login('bob');
const many = (n, x0) => samplePlan(Array.from({ length: n }, (_, i) => ({ id: `i${i}`, t: i % 3 ? 'bakusha' : 'fence', x: x0 + i % 40, y: 1300 + Math.floor(i / 40), f: 'enemy' })));
for (let i = 0; i < 20; i++) assert.equal((await bob.api('POST', 'plans', { title: `ボブの案${i}`, data: many(i ? 3 : 500, 600) })).status, 201);
const big = (await alice.api('POST', 'plans', { title: '大きい案', data: many(500, 700) })).body.plan;
const context = await browser.newContext({ ...devices['iPhone 13'] }), page = await context.newPage();
await context.addCookies([...alice.cookies].map(([name, value]) => ({ name, value, url: server.origin.replace('http:', 'https:'), secure: true })));
page.on('pageerror', e => problems.push(e.stack));
let log = [];
page.on('requestfinished', async r => { const s = r.sizes(); log.push(s.then(s => ({ path: new URL(r.url()).pathname, down: Math.max(0, s.responseBodySize), up: s.requestBodySize }))); });
const counted = async fn => { await page.waitForLoadState('networkidle'); log = []; await fn(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(150); const all = await Promise.all(log); return { all, down: all.reduce((n, r) => n + r.down, 0), up: all.reduce((n, r) => n + r.up, 0) }; };

await step('初めて開くとき、画像取り込みの部品は読み込まない', async () => {
  const first = await counted(async () => { await page.goto(`${server.origin}/?plan=${big.id}`); await ready(page); });
  assert.ok(first.all.some(r => r.path === '/terrain.bin') && !first.all.some(r => r.path.startsWith('/photo')), JSON.stringify(first.all));
  console.log(`     初回 受信${first.down}`);
});
await step('2回目からは、変わっていないものを受け取らない', async () => {
  const again = await counted(async () => { await page.reload(); await ready(page); });
  assert.ok(again.down < 1500, JSON.stringify(again.all));
  const other = page.locator('#tabs .tab', { hasText: 'ボブの案0' }), mine = page.locator('#tabs .tab', { hasText: '大きい案' });
  const open = (tab, title) => counted(async () => { await tab.click(); await page.waitForFunction(t => window.__app.editor.doc.title === t, title); });
  await open(other, 'ボブの案0');
  await open(mine, '大きい案');
  const back = await open(other, 'ボブの案0');
  assert.ok(back.down < 500, JSON.stringify(back.all));
  const refresh = await counted(() => page.click('#refresh'));
  assert.ok(refresh.down < 500, JSON.stringify(refresh.all));
  console.log(`     開き直し 受信${again.down}、案の切り替え 受信${back.down}、更新 受信${refresh.down}`);
  await open(mine, '大きい案');
});
await step('保存は圧縮して送り、一覧を受け取り直さない', async () => {
  const plain = await page.evaluate(() => JSON.stringify(window.__app.editor.doc).length);
  const saved = await counted(async () => { await page.evaluate(() => window.__app.editor.place('honjo', 900, 1500, 'own')); await page.click('#save'); await page.waitForFunction(() => document.getElementById('save-label').textContent === '保存済み'); });
  assert.equal(saved.all.length, 1, JSON.stringify(saved.all));
  assert.ok(saved.up < plain / 4 && saved.down < 1000, `${saved.up} / ${plain}`);
  assert.equal((await alice.api('GET', `plans/${big.id}`)).body.data.scenes[0].items.length, 501);
  console.log(`     設備501個の保存 送信${saved.up}（圧縮前${plain}）`);
});
await step('画像取り込みの部品は、使うときに1度だけ読み込む', async () => {
  const use = () => counted(async () => { await page.evaluate(() => document.getElementById('from-photo').click()); await page.locator('dialog.photo[open]').waitFor(); await page.locator('dialog.photo').getByRole('button', { name: '閉じる' }).click(); });
  const first = await use(), second = await use();
  assert.ok(first.all.some(r => r.path.startsWith('/photo')), JSON.stringify(first.all));
  assert.equal(second.down, 0, JSON.stringify(second.all));
});
await step('画面のプログラムにエラーが出ていない', async () => assert.deepEqual(problems, []));
await finish();
