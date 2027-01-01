// Castles of the game: their numbers, who owns them in each scene, and what that gives to the clan.
import assert from 'node:assert/strict';
import { click, enter, finish, jump, person, press, problems, ready, save, server, shot, step } from './lib.mjs';

const A = await person('alice'), { page } = A, info = () => page.locator('#cell-info'), clan = t => page.locator('#clan', { hasText: t }).waitFor(), box = page.locator('.dialog.clan');
const look = async (x, y) => { await jump(page, `${x},${y}`); await click(page, x, y); };
const own = name => page.evaluate(n => { const { editor, view } = window.__app; return editor.scene.castles?.[view.places.find(p => p.name === n).id] ?? null; }, name);
await enter(A);
await ready(page);

await step('城を押すと、ゲームと同じ数字が出る。見ていない数字は未確認', async () => {
  await look(927, 1502);
  for (const t of ['本山城（927,1502）', '守護所', '800,000', '75,000×40', '9,600×1', '+40', '+2,000/時間', '+170/時間', '+6']) await info().getByText(t, { exact: true }).waitFor();
  await look(1041, 1686);
  for (const t of ['1,800,000（上昇中の値）', '90,000×60', '+80', '+10']) await info().getByText(t, { exact: true }).waitFor();
  await look(1079, 1287);
  for (const t of ['200,000 → 800,000', '45,000×18 → 75,000×40', '+750/時間', '+4']) await info().getByText(t, { exact: true }).waitFor();
  await info().getByText('「関所昇格」と出ていることからの推定です').waitFor();
  await look(921, 1446);
  assert.equal(await info().getByText('未確認', { exact: true }).count(), 3);
  await info().getByText('当てはまるかは未確認です').waitFor();
});
await step('持ち主を決めると、右の合計に入る。元に戻せる', async () => {
  await look(959, 1426);
  await info().getByRole('button', { name: '自軍' }).click();
  await clan('城1・関所0');
  await clan('城の分 +5');
  await look(1060, 1452);
  await info().getByRole('button', { name: '敵' }).click();
  assert.equal(await own('粟井城'), 'enemy');
  await clan('城1・関所0');
  await shot(page, 'castles');
  await page.keyboard.press('Control+z');
  assert.equal(await own('粟井城'), null);
});
await step('一覧で選び、ゲームの今の上限から、150まであと何人かを出す', async () => {
  await page.click('#open-clan');
  await page.fill('#castle-search', '助藤');
  await box.getByLabel('助藤関所').check();
  await page.fill('#castle-search', '');
  await page.selectOption('#castle-level', '10');
  await box.getByLabel('岡豊城').check();
  await box.getByLabel('岡豊城').uncheck();
  await page.click('#clan-from-game');
  await page.fill('#ask-input', '5');
  await press(page, '計算');
  await page.getByText('8以上の整数を入れてください').waitFor();
  await page.click('#clan-from-game');
  await page.fill('#ask-input', '１１９');
  await press(page, '計算');
  await box.getByText('119 / 150', { exact: true }).waitFor();
  assert.equal(await page.inputValue('#clan-members'), '111');
  await box.getByText('あと31人。同じレベルの城だけで増やすなら、Lv.5をあと16城、Lv.6をあと11城、Lv.7をあと8城、Lv.8をあと7城です。').waitFor();
});
await step('蔵入金: 必要な額がたまるまでの時間', async () => {
  const set = async (id, v) => { await page.fill(id, v); await page.press(id, 'Tab'); };
  await box.getByText('+270/時間', { exact: true }).first().waitFor();
  await set('#clan-treasury', '330');
  await set('#clan-funds', '92');
  await set('#clan-goal', '98');
  await box.getByText('98万まで、あと約4日4時間です。').waitFor(); // 60,000 / 600
  await set('#clan-funds', '-5');
  await page.getByText('0以上の数字を入れてください').waitFor();
  assert.equal(await page.inputValue('#clan-funds'), '92');
  const row = box.getByRole('row', { name: '関所 Lv.6' });
  await row.scrollIntoViewIfNeeded();
  assert.match(await row.textContent(), /未確認/);
  assert.match(await box.getByRole('row', { name: '関所 Lv.8' }).textContent(), /400,000.*60,000×24.*7,200×1.*\+1,000.*\+150.*\+5/);
  assert.ok((await row.boundingBox()).height > 15);
  await shot(page, 'clan');
  await box.locator('[data-id="ok"]').click();
});
let url = '';
await step('次の場面で城を取ると、場面ごとに比べられる。保存して開き直しても残る', async () => {
  await page.click('#add-scene');
  await page.fill('#ask-input', '3日目');
  await press(page, '追加');
  await look(927, 1502);
  await info().getByRole('button', { name: '自軍' }).click();
  await clan('125 / 150（あと25）');
  await save(page);
  url = `/?plan=${await page.evaluate(() => window.__app.current.id)}`;
  await page.goto(server.origin + url);
  await ready(page);
  await clan('119 / 150（あと31）');
  await page.click('#open-clan');
  assert.deepEqual(await box.locator('.clan-cards tbody tr').evaluateAll(l => l.map(r => [...r.children].map(c => c.textContent))), [
    ['開戦前', '城1・関所1', '+1,500/時間', '+600/時間', '119（あと31）'], ['3日目', '城2・関所1', '+3,500/時間', '+770/時間', '125（あと25）']]);
  await box.locator('[data-id="ok"]').click();
});
await step('ほかの人は見るだけで、持ち主も数字も変えられない', async () => {
  const B = await person('bob');
  await enter(B, url);
  await ready(B.page);
  await B.page.locator('#clan', { hasText: '119 / 150' }).waitFor();
  await B.page.click('#open-clan');
  assert.ok(await B.page.locator('#clan-members').isDisabled());
  assert.equal(await B.page.locator('.castle-row input:enabled').count(), 0);
  assert.equal(await B.page.locator('#clan-from-game').count(), 0);
  await B.page.locator('.castle-row', { hasText: '本山城' }).getByRole('button', { name: '地図' }).click();
  assert.ok(await B.page.locator('#cell-info').getByRole('button', { name: '自軍' }).isDisabled());
  await B.context.close();
});
await step('画面のプログラムにエラーが出ていない', async () => assert.deepEqual(problems, []));
await A.context.close();
await finish();
