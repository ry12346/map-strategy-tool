// Scenes, drawings, comparison, pictures, files, phone and speed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { click, devices, drag, enter, finish, items, jump, menu, person, press, problems, ready, save, server, shot, shots, spot, step, tool } from './lib.mjs';

const A = await person('alice'), B = await person('bob');
let planUrl = '';

await step('準備: Aさんの案と、それをコピーしたBさんの案', async () => {
  await enter(A);
  await ready(A.page);
  const id = await A.page.evaluate(async () => {
    const items = [{ t: 'honjo', x: 600, y: 1300, n: '太郎の本城' }, { t: 'eisho', x: 607, y: 1308, f: 'enemy' }, ...Array.from({ length: 12 }, (_, i) => ({ t: 'fence', x: 590 + i, y: 1308 + Math.floor(i / 4) }))].map((i, k) => ({ id: `i${k}`, f: 'own', ...i }));
    const data = { format: 1, season: 'pk3', ranges: {}, scenes: [{ id: 's1', name: '開戦前', items, drawings: [] }] };
    return (await (await fetch('/api/plans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '北の守り', data }) })).json()).plan.id;
  });
  planUrl = `/?plan=${id}`;
  await A.page.goto(server.origin + planUrl);
  await ready(A.page);
  await enter(B, planUrl);
  await ready(B.page);
  await B.page.click('#copy');
  await B.page.waitForFunction(() => window.__app.current.mine);
  await jump(B.page, '600,1300');
  await tool(B.page, 'place:jinjo');
  await click(B.page, 612, 1302);
  await B.page.fill('#title', 'ボブの攻め');
  await save(B.page);
  assert.equal((await items(B.page)).length, 15);
});
await step('名前の入力中に別の設備を選んでも、名前が入れ替わらない', async () => {
  await tool(B.page, 'select');
  await click(B.page, 600, 1300);
  await B.page.click('#item-name');
  await B.page.fill('#item-name', '新しい名前');
  await click(B.page, 607, 1308);
  assert.equal(await B.page.inputValue('#item-name'), '');
  await B.page.fill('#item-memo', '敵のメモ');
  await click(B.page, 605, 1296); // empty ground
  const got = (await items(B.page)).map(i => [i.t, i.n, i.m]);
  assert.deepEqual([got[0], got[1], got.at(-1)], [['honjo', '新しい名前', undefined], ['eisho', undefined, '敵のメモ'], ['jinjo', undefined, undefined]]);
  await B.page.keyboard.press('Control+z'); await B.page.keyboard.press('Control+z');
  assert.deepEqual((await items(B.page)).slice(0, 2).map(i => [i.n, i.m]), [['太郎の本城', undefined], [undefined, undefined]], '1つの入力は1回で元に戻る');
});
await step('場面: 今の配置を引き継いで追加し、場面ごとに変えられる', async () => {
  await B.page.click('#add-scene');
  await press(B.page, '追加');
  await B.page.locator('.scene[aria-selected="true"]', { hasText: '1日目' }).waitFor();
  await tool(B.page, 'select');
  await click(B.page, 612, 1302);
  await B.page.keyboard.press('Delete');
  assert.equal((await items(B.page)).length, 14);
  await B.page.locator('.scene', { hasText: '開戦前' }).click();
  assert.equal((await items(B.page)).length, 15);
});
await step('書き込み: 矢印・直線・自由線・範囲・文字', async () => {
  await tool(B.page, 'draw:arrow'); await drag(B.page, [598, 1312], [610, 1318]);
  await tool(B.page, 'draw:line'); await drag(B.page, [590, 1295], [600, 1292]);
  await tool(B.page, 'draw:free'); await drag(B.page, [588, 1300], [592, 1306]);
  await tool(B.page, 'draw:area');
  const ring = [[604, 1294], [616, 1294], [616, 1308], [606, 1310], [604, 1296]];
  await B.page.mouse.move(...await spot(B.page, ...ring[0])); await B.page.mouse.down();
  for (const p of ring.slice(1)) await B.page.mouse.move(...await spot(B.page, ...p), { steps: 6 });
  await B.page.mouse.up();
  await tool(B.page, 'draw:text'); await click(B.page, 600, 1316);
  await B.page.fill('#ask-input', '21時 集合'); await press(B.page, '置く');
  await B.page.waitForFunction(() => window.__app.editor.scene.drawings.length === 5);
  assert.deepEqual(await B.page.evaluate(() => window.__app.editor.scene.drawings.map(d => d.k)), ['arrow', 'line', 'line', 'area', 'text']);
  await tool(B.page, 'select');
  await B.page.fill('#range-jinjo', '4'); await B.page.press('#range-jinjo', 'Enter');
  await save(B.page);
  await shot(B.page, 'drawings');
});
await step('本城を戦争地帯や山に置くときは確認する。ほかの設備は注意だけ', async () => {
  const count = (await items(B.page)).length, honjo = async () => (await items(B.page)).filter(i => i.t === 'honjo').map(i => [i.x, i.y]);
  await jump(B.page, '1050,1690');
  await tool(B.page, 'place:honjo');
  await click(B.page, 1050, 1690);
  await B.page.getByText('置けない場所が含まれています').waitFor();
  await B.page.getByText('1050,1690: 戦争地帯です。戦略要地では遷城できません').waitFor();
  await shot(B.page, 'confirm');
  await press(B.page, 'やめる');
  assert.equal((await items(B.page)).length, count);
  await click(B.page, 1050, 1690);
  await press(B.page, 'このまま置く');
  await B.page.waitForFunction(n => window.__app.editor.scene.items.length === n, count + 1);
  await tool(B.page, 'place:keiko');
  await click(B.page, 1049, 1687);
  assert.match(await B.page.textContent('#status'), /稽古場を置きました（1049,1687）　注意: 戦争地帯/);
  assert.equal(await B.page.locator('#range-keiko').count(), 0, '効果範囲なしの設備に入力欄は出さない');
  await tool(B.page, 'select');
  await jump(B.page, '600,1300');
  const before = await honjo();
  await drag(B.page, [600, 1300], [603, 1297]);
  assert.deepEqual((await honjo())[0], [603, 1297], '普通の土地への移動では聞かない');
  await B.page.fill('#item-coord', '1055,1681');
  await B.page.press('#item-coord', 'Enter');
  await press(B.page, 'やめる');
  assert.deepEqual((await honjo())[0], [603, 1297]);
  await B.page.getByText('移動をやめました').waitFor();
  assert.equal(await B.page.inputValue('#item-coord'), '603,1297');
  for (let i = 0; i < 3; i++) await B.page.keyboard.press('Control+z');
  assert.deepEqual([(await items(B.page)).length, await honjo()], [count, before.slice(0, 1)]);
});
await step('ゲームの説明: 戦争地帯・戦略要地・関所を押すと、ゲームと同じ説明が出る', async () => {
  await tool(B.page, 'select');
  const info = async (x, y, expected) => { await jump(B.page, `${x},${y}`); await click(B.page, x, y); for (const t of expected) await B.page.locator('#cell-info', { hasText: t }).waitFor(); };
  await info(917, 1486, ['戦争地帯（917,1486）', '戦略要地では遷城できません。', '馬防柵、櫓、鉄砲櫓、仲介所、物見櫓と軍楽陣のみ建設できます。', '資源が100%増え、所要時間が50%増えます。']);
  await info(926, 1498, ['土地・戦略要地（926,1498）', '戦略要地には遷城できません。']);
  await shot(B.page, 'zones');
  await info(901, 1540, ['西石原関所', 'Lv.6', '占領するとLv.8になり', '60,000×24']);
  await tool(B.page, 'place:honjo');
  assert.equal(await B.page.locator('#cell-info').count(), 0);
  await jump(B.page, '926,1496');
  await click(B.page, 926, 1496);
  await B.page.getByText('926,1496: 戦略要地には遷城できません').waitFor();
  await press(B.page, 'やめる');
  for (const id of ['gungaku', 'monomi', 'chukai']) assert.equal(await B.page.locator(`[data-tool="place:${id}"]`).count(), 1, id);
  assert.deepEqual(await B.page.locator('[id^="range-"]').evaluateAll(l => l.map(e => e.id)), ['range-jinjo', 'range-eisho', 'range-gungaku', 'range-monomi']);
  await tool(B.page, 'select');
  await jump(B.page, '600,1300');
});
await step('重ねて比較: 他の案を半透明で重ね、保存内容には入らない', async () => {
  await A.page.evaluate(async () => {
    const items = [{ id: 'o1', t: 'honjo', x: 590, y: 1318, f: 'enemy' }], data = { format: 1, season: 'pk3', ranges: {}, scenes: [{ id: 's1', name: '開戦前', items, drawings: [] }] };
    await fetch('/api/plans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '重ねる案', data }) });
  });
  await B.page.click('#refresh');
  await B.page.locator('.tab', { hasText: '重ねる案' }).waitFor();
  await jump(B.page, '590,1318');
  // one cell of the other person's castle, away from its letter
  const color = () => B.page.evaluate(() => { const v = window.__app.view; v.draw(); const p = v.toScreen(589.5, 1319.5), k = v.canvas.width / v.width; return [...v.canvas.getContext('2d').getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data]; });
  const bare = await color(), count = (await items(B.page)).length;
  await B.page.selectOption('#overlay-plan', { label: 'アリスの案「重ねる案」' });
  await B.page.waitForFunction(() => window.__app.state.overlay?.scene.items.length > 0);
  const over = await color();
  await shot(B.page, 'overlay');
  await B.page.evaluate(() => { const e = window.__app.editor; e.begin(); e.place('honjo', 590, 1318, 'enemy'); });
  const solid = await color();
  await B.page.evaluate(() => window.__app.editor.cancel());
  console.log(`     色 下地${bare} 重ね${over} 本物${solid}`);
  const between = i => (over[i] - bare[i]) / (solid[i] - bare[i]);
  for (const i of [1, 2]) assert.ok(between(i) > 0.15 && between(i) < 0.85, `下地と本物の中間の色 ${between(i)}`);
  assert.equal((await items(B.page)).length, count);
  assert.equal(await B.page.textContent('#save-label'), '保存済み');
  await B.page.selectOption('#overlay-plan', '');
  assert.deepEqual(await color(), bare);
});
await step('PNG: 今の表示範囲とマップ全体を画像にできる', async () => {
  for (const [id, min] of [['png', 1000], ['png-all', 3000]]) {
    const [d] = await Promise.all([B.page.waitForEvent('download'), menu(B.page, id)]);
    const png = readFileSync(await d.path());
    assert.equal(png.toString('latin1', 1, 4), 'PNG');
    assert.ok(png.readUInt32BE(16) >= min, `${png.readUInt32BE(16)}`);
    assert.match(d.suggestedFilename(), /^ボブの攻め_開戦前\.png$/);
    if (shots) await d.saveAs(`${shots}/export-${id}.png`);
  }
});
await step('ファイル: 書き出した案を、別の人が読み込んで自分の案にできる', async () => {
  const [d] = await Promise.all([B.page.waitForEvent('download'), menu(B.page, 'export')]), path = await d.path();
  const [chooser] = await Promise.all([A.page.waitForEvent('filechooser'), menu(A.page, 'import')]);
  await chooser.setFiles({ name: 'plan.json', mimeType: 'application/json', buffer: readFileSync(path) });
  await A.page.getByText('読み込みました').waitFor();
  assert.equal((await items(A.page)).length, (await items(B.page)).length);
  await A.page.locator('.tab', { hasText: '北の守り' }).click();
  await press(A.page, '保存せずに移る');
  await A.page.waitForFunction(() => window.__app.current.title === '北の守り');
});
await step('スマホ: 閲覧、2本指の拡大、1回目のタップで確認してから配置', async () => {
  const P = await person('alice', { ...devices['Pixel 7'] });
  await enter(P, planUrl);
  await ready(P.page);
  const size = await P.page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(size[0] <= size[1], `横にはみ出さない ${size}`);
  await shot(P.page, 'phone-fit');
  const overlaps = await P.page.evaluate(() => {
    const b = [...document.querySelectorAll('#palette button')].map(e => e.getBoundingClientRect()).filter(r => r.width);
    return b.slice(1).filter((r, i) => r.left < b[i].right - 0.5).length;
  });
  assert.equal(overlaps, 0, '下の帯のボタンが重ならない');
  await jump(P.page, '600,1300');
  await P.page.waitForTimeout(150);
  await shot(P.page, 'phone-zoom');
  const cdp = await P.context.newCDPSession(P.page), scale = () => P.page.evaluate(() => window.__app.view.view.scale), s0 = await scale();
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await touch('touchStart', [[150, 400], [250, 400]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[150 - i * 10, 400], [250 + i * 10, 400]]);
  await touch('touchEnd', []);
  assert.ok(await scale() > s0 * 1.5);
  const view = () => P.page.evaluate(() => { const { view: v, least } = window.__app.view; return [v.scale / least, v.x, v.y].map(n => Math.round(n * 100) / 100); });
  for (let k = 0; k < 6; k++) {
    await touch('touchStart', [[60, 400], [330, 400]]);
    for (let i = 1; i <= 5; i++) await touch('touchMove', [[60 + i * 24, 400], [330 - i * 24, 400]]);
    await touch('touchEnd', []);
  }
  const out = await view();
  await P.page.evaluate(() => window.__app.view.fit());
  assert.deepEqual([out[0], out], [1, await view()], '地図全体が見える所より引けない');
  await jump(P.page, '612,1296');
  const n = (await items(P.page)).length;
  await P.page.tap('[data-tool="place:eisho"]');
  await P.page.touchscreen.tap(...await spot(P.page, 612, 1296));
  assert.equal((await items(P.page)).length, n, '1回目のタップではまだ置かない');
  await shot(P.page, 'phone-place');
  await P.page.tap('#touch-place');
  assert.deepEqual((await items(P.page)).at(-1), { t: 'eisho', x: 612, y: 1296, f: 'own' });
  await P.page.tap('#panel-toggle');
  await P.page.waitForTimeout(300);
  await shot(P.page, 'phone-panel');
  await P.context.close();
});
await step('設備500個: 移動と拡大縮小がなめらか', async () => {
  await A.page.evaluate(() => {
    const { editor, view } = window.__app, types = ['honjo', 'jinjo', 'shijo', 'eisho', 'yagura', 'teppo', 'bakusha'];
    editor.begin();
    for (let i = 0, n = 0; n < 200; i++) if (editor.place(types[i % 7], 560 + (i % 20) * 6, 1320 + Math.floor(i / 20) * 6, ['own', 'ally', 'enemy', 'neutral'][i % 4]).ok) n++;
    for (let i = 0; editor.scene.items.length < 520 && i < 2000; i++) editor.placeMany('fence', [[560 + i % 120, 1450 + Math.floor(i / 120) * 2]], 'own');
    editor.end();
    editor.setRange('jinjo', 5);
    view.goTo(620, 1380, 3);
  });
  const r = await A.page.evaluate(async () => {
    const { view, editor } = window.__app, out = {}, rest = () => new Promise(requestAnimationFrame);
    for (const [name, move] of [['移動', i => view.pan(Math.sin(i / 6) * 14, Math.cos(i / 6) * 10)], ['拡大縮小', i => view.zoomAt(i % 60 < 30 ? 1.05 : 1 / 1.05, view.width / 2, view.height / 2)]]) {
      const paint = [], gap = [];
      let last = await rest();
      for (let i = 0; i < 120; i++) { move(i); const t = performance.now(); view.draw(); paint.push(performance.now() - t); const now = await rest(); gap.push(now - last); last = now; }
      for (const a of [paint, gap]) a.sort((x, y) => x - y);
      out[name] = { 計算の中央値: +paint[60].toFixed(1), 計算の遅い方5: +paint[114].toFixed(1), コマ間隔の中央値: +gap[60].toFixed(1), コマ間隔の遅い方5: +gap[114].toFixed(1) };
    }
    return { 個数: editor.scene.items.length, ...out };
  });
  console.log(`     時間(ms) ${JSON.stringify(r)}`);
  await shot(A.page, 'many');
  assert.ok(r.個数 >= 500 && r.移動.計算の遅い方5 < 16 && r.拡大縮小.計算の遅い方5 < 16);
  await A.page.keyboard.press('Control+z'); await A.page.keyboard.press('Control+z');
});
await step('画面のプログラムにエラーが出ていない', async () => assert.deepEqual(problems, []));

await finish();
