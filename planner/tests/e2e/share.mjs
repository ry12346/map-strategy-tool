// Login, sharing, permissions, conflicts: four people in separate browsers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { click, drag, enter, finish, items, jump, menu, person, press, problems, ready, save, server, shot, spot, step, tool } from './lib.mjs';

const A = await person('alice'), B = await person('bob'), C = await person('carol'), M = await person('admin');
let planUrl = '', before = null;

await step('対象サーバーの外の人は、ログインしても入れない', async () => {
  await enter(C);
  await C.page.getByText('対象のDiscordサーバーのメンバーだけが使えます').waitFor();
});
await step('Aさん: ログインして設備を置き、名前を付ける', async () => {
  await enter(A);
  await ready(A.page);
  await jump(A.page, '600,1300');
  await tool(A.page, 'place:honjo');
  await A.page.mouse.move(...await spot(A.page, 600, 1300));
  assert.match(await A.page.textContent('#status'), /本城　基準 600,1300　占有 599〜601, 1299〜1301　置けます/);
  await click(A.page, 600, 1300);
  await A.page.fill('#item-name', '<b>太郎</b>の本城');
  await A.page.fill('#item-memo', '<script>window.hacked=1</script>');
  await A.page.press('#item-name', 'Enter');
  await A.page.getByRole('button', { name: '敵', exact: true }).first().click();
  await tool(A.page, 'place:eisho');
  await A.page.mouse.move(...await spot(A.page, 604, 1306));
  assert.match(await A.page.textContent('#status'), /営所　基準 604,1306　占有 604〜605, 1306〜1307/);
  await click(A.page, 604, 1306);
  assert.deepEqual(await items(A.page), [
    { t: 'honjo', x: 600, y: 1300, f: 'own', n: '<b>太郎</b>の本城', m: '<script>window.hacked=1</script>' }, { t: 'eisho', x: 604, y: 1306, f: 'enemy' }]);
});
await step('重なりは赤い理由つきで置けない。画面から座標を変えても重ねられない', async () => {
  await A.page.mouse.move(...await spot(A.page, 603, 1305));
  assert.match(await A.page.textContent('#status'), /置けません: 営所（604,1306）と重なっています/);
  await shot(A.page, 'overlap');
  await click(A.page, 603, 1305);
  assert.equal((await items(A.page)).length, 2);
  await A.page.fill('#item-coord', '600,1301');
  await A.page.press('#item-coord', 'Enter');
  assert.equal(await A.page.inputValue('#item-coord'), '604,1306');
});
await step('馬防柵: ドラッグで連続して置き、1回で元に戻せる', async () => {
  await A.page.getByRole('button', { name: '自軍', exact: true }).first().click();
  await tool(A.page, 'place:fence');
  await drag(A.page, [590, 1308], [601, 1311], 3);
  const fences = (await items(A.page)).filter(i => i.t === 'fence');
  assert.deepEqual([fences.length, fences[0].x, fences.at(-1).x, fences.at(-1).y], [12, 590, 601, 1311]);
  await A.page.keyboard.press('Control+z');
  assert.equal((await items(A.page)).length, 2);
  await A.page.keyboard.press('Control+y');
  assert.equal((await items(A.page)).length, 14);
});
await step('選択: ドラッグで移動、Shift+ドラッグで複数選択、Deleteで削除、元に戻す', async () => {
  await tool(A.page, 'select');
  await drag(A.page, [604, 1306], [607, 1308]);
  assert.deepEqual((await items(A.page)).find(i => i.t === 'eisho'), { t: 'eisho', x: 607, y: 1308, f: 'enemy' });
  await drag(A.page, [607, 1308], [600, 1300]);
  assert.match(await A.page.textContent('#status'), /移動できません/);
  await A.page.keyboard.press('Escape');
  await A.page.keyboard.down('Shift');
  const a = await spot(A.page, 590, 1308), b = await spot(A.page, 601, 1311);
  await A.page.mouse.move(Math.min(a[0], b[0]) - 30, Math.min(a[1], b[1]) - 20);
  await A.page.mouse.down();
  await A.page.mouse.move(Math.max(a[0], b[0]) + 20, Math.max(a[1], b[1]) + 20, { steps: 5 });
  await A.page.mouse.up();
  await A.page.keyboard.up('Shift');
  assert.match(await A.page.textContent('#panel-body section h3'), /12個を選択中/);
  await A.page.keyboard.press('Delete');
  assert.equal((await items(A.page)).length, 2);
  await A.page.keyboard.press('Control+z');
  assert.equal((await items(A.page)).length, 14);
});
await step('保存するまで、Bさんには見えない', async () => {
  await enter(B);
  await ready(B.page);
  assert.equal(await B.page.locator('.tab').count(), 1);
  await A.page.fill('#title', '北の守り');
  await save(A.page);
  planUrl = new URL(A.page.url()).pathname + new URL(A.page.url()).search;
  assert.match(planUrl, /^\/\?plan=/);
});
await step('Bさん: 同じURLで Aさんの案を見られるが、画面からは変えられない', async () => {
  await B.page.goto(server.origin + planUrl);
  await ready(B.page);
  assert.equal(await B.page.textContent('#title-ro'), '北の守り');
  assert.match(await B.page.textContent('#readonly-text'), /アリスの案を見ています（編集できません）/);
  before = await items(B.page);
  assert.equal(before.length, 14);
  assert.equal(await B.page.locator('#save').isVisible(), false);
  assert.equal(await B.page.locator('[data-tool="place:honjo"]').isVisible(), false);
  await jump(B.page, '600,1300');
  await click(B.page, 600, 1300);
  assert.equal(await B.page.inputValue('#item-name'), '<b>太郎</b>の本城');
  assert.equal(await B.page.isDisabled('#item-name'), true);
  await drag(B.page, [600, 1300], [610, 1310]);
  await B.page.keyboard.press('Delete');
  await B.page.keyboard.press('Control+s');
  assert.deepEqual(await items(B.page), before);
  await shot(B.page, 'readonly');
});
await step('名前やメモの <script> や <b> は、ただの文字として表示される', async () => {
  for (const p of [A.page, B.page]) assert.deepEqual(await p.evaluate(() => [window.hacked, document.querySelectorAll('#panel-body b, #panel-body script').length]), [undefined, 0]);
});
await step('Bさん: APIを直接たたいても Aさんの案は変わらない', async () => {
  const id = new URLSearchParams(planUrl.slice(2)).get('plan');
  const codes = await B.page.evaluate(async id => {
    const { data } = await (await fetch(`/api/plans/${id}`)).json(), call = async (method, path, body) => (await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
    data.scenes[0].items = [];
    return [await call('PUT', `/api/plans/${id}`, { title: '乗っ取り', data, baseVersion: 1 }), await call('DELETE', `/api/plans/${id}`, {})];
  }, id);
  assert.deepEqual(codes, [403, 403]);
});
await step('Bさん: コピーして編集・保存しても、Aさんの案は変わらない', async () => {
  await B.page.click('#copy');
  await B.page.waitForFunction(() => window.__app.current.mine);
  assert.equal(await B.page.textContent('#source'), '元: アリスの案「北の守り」');
  await tool(B.page, 'place:jinjo');
  await click(B.page, 612, 1302);
  await B.page.fill('#title', 'ボブの攻め');
  await save(B.page);
  assert.equal((await items(B.page)).length, 15);
  await A.page.click('#refresh');
  await A.page.locator('.tab', { hasText: 'ボブの攻め' }).waitFor();
  assert.deepEqual(await items(A.page), before);
  await A.page.reload();
  await ready(A.page);
  assert.deepEqual(await items(A.page), before);
});
await step('タブを切り替えても、表示位置と拡大率は変わらない', async () => {
  await jump(A.page, '700,1400');
  const view = () => A.page.evaluate(() => JSON.stringify(window.__app.view.view)), v = await view();
  await A.page.locator('.tab', { hasText: 'ボブの攻め' }).click();
  await A.page.waitForFunction(() => window.__app.editor.readonly);
  assert.equal(await view(), v);
  await A.page.locator('.tab', { hasText: '北の守り' }).click();
  await A.page.waitForFunction(() => !window.__app.editor.readonly);
  assert.equal(await view(), v);
});
await step('他の人が保存し直した内容は、タブを切り替えたときに反映される', async () => {
  await B.page.fill('#title', 'ボブの攻め 改');
  await tool(B.page, 'place:yagura');
  await jump(B.page, '616,1302');
  await click(B.page, 616, 1302);
  await save(B.page);
  await A.page.locator('.tab', { hasText: 'ボブの攻め' }).click();
  await A.page.waitForFunction(() => window.__app.editor.readonly);
  assert.ok((await items(A.page)).some(i => i.t === 'yagura' && i.x === 616));
  assert.equal(await A.page.textContent('#title-ro'), 'ボブの攻め 改');
  await A.page.locator('.tab', { hasText: '北の守り' }).click();
  await A.page.waitForFunction(() => !window.__app.editor.readonly);
});
await step('未保存でタブを切り替えると警告。編集に戻る・保存せずに移る が選べる', async () => {
  await jump(A.page, '600,1300');
  await tool(A.page, 'place:bakusha');
  await click(A.page, 606, 1300);
  await A.page.locator('.tab', { hasText: 'ボブの攻め' }).click();
  await A.page.getByText('保存していない変更があります').waitFor();
  await shot(A.page, 'unsaved');
  await press(A.page, '編集に戻る');
  assert.equal((await items(A.page)).length, 15);
  await A.page.locator('.tab', { hasText: 'ボブの攻め' }).click();
  await press(A.page, '保存せずに移る');
  await A.page.waitForFunction(() => window.__app.editor.readonly);
  await A.page.locator('.tab', { hasText: '北の守り' }).click();
  await A.page.waitForFunction(() => !window.__app.editor.readonly);
  assert.equal((await items(A.page)).length, 14);
});
await step('未保存で閉じると警告が出る。開き直すと、残った変更を復元できる', async () => {
  await tool(A.page, 'place:bakusha');
  await click(A.page, 606, 1300);
  let asked = '';
  A.page.once('dialog', d => { asked = d.type(); d.accept(); });
  await A.page.reload();
  assert.equal(asked, 'beforeunload');
  await A.page.getByText('保存していない変更が残っています').waitFor();
  await press(A.page, '復元する');
  await ready(A.page);
  assert.equal((await items(A.page)).length, 15);
  await A.page.keyboard.press('Control+s');
  await A.page.waitForFunction(() => document.getElementById('save-label').textContent === '保存済み');
});
await step('同じ案を2つの画面で編集: 後から保存した側に知らせ、別の案として残せる', async () => {
  const second = await A.context.newPage();
  await second.goto(server.origin + planUrl);
  await ready(second);
  await tool(A.page, 'place:bakusha');
  await jump(A.page, '600,1300');
  await click(A.page, 608, 1300);
  await save(A.page);
  await jump(second, '600,1300');
  await tool(second, 'place:bakusha');
  await click(second, 594, 1300);
  await second.click('#save');
  await second.getByText('別の画面で先に保存されています').waitFor();
  await shot(second, 'conflict');
  await press(second, '別の案として保存');
  await second.waitForFunction(() => document.getElementById('save-label').textContent === '保存済み');
  assert.notEqual(new URL(second.url()).search, planUrl.slice(1));
  await A.page.click('#refresh');
  await A.page.getByText('最新の一覧です').waitFor();
  assert.deepEqual((await items(A.page)).filter(i => i.t === 'bakusha').map(i => i.x), [606, 608]);
  await second.close();
});
await step('一覧: 作者名と案の名前で探せる', async () => {
  await B.page.click('#list');
  const rows = B.page.locator('.plan-row');
  await rows.nth(2).waitFor();
  assert.equal(await rows.count(), 3);
  await B.page.getByPlaceholder('作者名・案の名前で探す').fill('アリス');
  assert.equal(await rows.count(), 2);
  await B.page.getByPlaceholder('作者名・案の名前で探す').fill('攻め');
  assert.equal(await rows.count(), 1);
  await press(B.page, '閉じる');
});
await step('削除と復元: 作者が削除し、「削除した案」から戻せる', async () => {
  await menu(A.page, 'delete');
  await press(A.page, '削除する');
  await A.page.getByText('削除しました', { exact: true }).waitFor();
  await B.page.click('#refresh');
  await B.page.waitForFunction(() => !window.__app.plans.some(p => p.version > 2 && p.title === '北の守り'));
  await menu(A.page, 'trash');
  await press(A.page, '復元');
  await A.page.getByText('復元しました').waitFor();
  await A.page.keyboard.press('Escape');
  assert.ok(await A.page.evaluate(() => window.__app.plans.some(p => p.version > 2 && p.title === '北の守り')));
});
await step('管理者: 他人の案を削除・復元できるが、編集はできない', async () => {
  await enter(M, planUrl);
  await ready(M.page);
  assert.equal(await M.page.evaluate(() => window.__app.editor.readonly), true);
  await menu(M.page, 'delete');
  await press(M.page, '削除する');
  await M.page.getByText('削除しました', { exact: true }).waitFor();
  await menu(M.page, 'trash');
  await press(M.page, '復元');
  await M.page.getByText('復元しました').waitFor();
  await M.page.keyboard.press('Escape');
  const [d] = await Promise.all([M.page.waitForEvent('download'), menu(M.page, 'backup')]), saved = JSON.parse(readFileSync(await d.path(), 'utf8'));
  assert.equal(saved.plans.length, 3);
});
await step('ログインの期限が切れても、編集中の内容は失われない', async () => {
  await B.page.fill('#title', '期限切れの前に書いた名前');
  await B.page.press('#title', 'Enter');
  await B.context.clearCookies();
  await B.page.click('#save');
  await press(B.page, 'ログインする');
  await B.page.getByText('保存していない変更が残っています').waitFor();
  await press(B.page, '復元する');
  await ready(B.page);
  await save(B.page);
  assert.equal(await B.page.evaluate(() => window.__app.current.title), '期限切れの前に書いた名前');
});
await step('画面のプログラムにエラーが出ていない', async () => assert.deepEqual(problems, []));

await finish();
