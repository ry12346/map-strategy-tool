// The one-file version, opened by double click: no server, no login, nothing sent anywhere.
import assert from 'node:assert/strict';
import { click, finish, items, jump, menu, person, press, problems, ready, save, shot, step, tool } from './lib.mjs';

const { page, context } = await person('alice'), url = new URL('../../dist-test/真戦作戦盤.html', import.meta.url).href, sent = [];
page.on('request', r => { if (!/^(file|blob|data):/.test(r.url())) sent.push(r.url()); });

await step('開いてすぐ使える。保存前は「保存」、保存後は「保存済み」', async () => {
  await page.goto(url);
  await ready(page);
  assert.equal(await page.textContent('#save-label'), '保存');
  await jump(page, '600,1300');
  await tool(page, 'place:honjo');
  await click(page, 600, 1300);
  await page.fill('#title', '手元の案');
  await save(page);
});
await step('閉じて開き直しても、保存した案が残っている', async () => {
  await page.reload();
  await ready(page);
  assert.deepEqual(await items(page), [{ t: 'honjo', x: 600, y: 1300, f: 'own' }]);
  assert.equal(await page.inputValue('#title'), '手元の案');
});
await step('新しい案を足して、タブで切り替えられる', async () => {
  await page.click('#new');
  await page.fill('#ask-input', '二つ目');
  await press(page, '作る');
  await page.waitForFunction(() => window.__app.editor.scene.items.length === 0);
  await tool(page, 'place:yagura');
  await jump(page, '605,1300');
  await click(page, 605, 1300);
  await save(page);
  assert.equal(await page.locator('.tab').count(), 2);
  await page.locator('.tab', { hasText: '手元の案' }).click();
  await page.waitForFunction(() => window.__app.editor.scene.items[0]?.t === 'honjo');
  await shot(page, 'single');
});
await step('削除して、30日以内なら復元できる', async () => {
  await menu(page, 'delete');
  await press(page, '削除する');
  await page.getByText('削除しました', { exact: true }).waitFor();
  assert.equal(await page.locator('.tab').count(), 1);
  await menu(page, 'trash');
  await press(page, '復元');
  await page.getByText('復元しました').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.tab').count(), 2);
});
await step('どこにも通信しない・エラーが出ない', async () => assert.deepEqual([sent, problems], [[], []]));
await context.close();
await finish();
