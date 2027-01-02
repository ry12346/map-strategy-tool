import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { ADMIN, Client, PEOPLE, samplePlan, startServer } from '../harness.mjs';

let server, alice, bob, admin, guest;
const castle = (x = 600, y = 1300, more = {}) => ({ id: 'a1', t: 'honjo', x, y, f: 'own', ...more });
const DAY = 86400_000;
before(async () => {
  server = await startServer();
  [alice, bob, admin, guest] = Array.from({ length: 4 }, () => new Client(server.origin));
  for (const [c, who] of [[alice, 'alice'], [bob, 'bob'], [admin, 'admin']]) assert.equal((await c.login(who)).status, 302);
});
after(() => server.stop());
const make = async (client, title = '案', items = [castle()]) => {
  const r = await client.api('POST', 'plans', { title, data: samplePlan(items) });
  assert.equal(r.status, 201);
  return r.body.plan;
};
const read = async (client, id) => (await client.api('GET', `plans/${id}`)).body;

test('未ログイン: 案・地図データ・プログラムのどれも返さない', async () => {
  const plan = await make(alice, '秘密の案');
  const page = await guest.request('GET', `/?plan=${plan.id}`), html = await page.text();
  assert.equal(page.status, 401);
  assert.match(html, /Discordでログイン/);
  assert.ok(!html.includes('秘密の案') && !html.includes('app.js'));
  assert.ok(html.includes(encodeURIComponent(`/?plan=${plan.id}`)), 'ログイン後は元の案に戻る');
  for (const path of ['/api/me', '/api/plans', `/api/plans/${plan.id}`, '/api/deleted', '/terrain.bin', '/app.js', '/app.css', '/index.html', '/favicon.svg', '/%61pp.js', '//app.js', '/./terrain.bin', ...readdirSync(new URL('../../dist/site', import.meta.url)).map(f => `/${f}`)]) {
    const r = await guest.request('GET', path), body = await r.text();
    assert.equal(r.status, 401, path);
    assert.ok(body.length < 400, path);
  }
  for (const [m, path] of [['POST', 'plans'], ['PUT', `plans/${plan.id}`], ['DELETE', `plans/${plan.id}`], ['POST', `plans/${plan.id}/copy`], ['POST', `plans/${plan.id}/restore`], ['POST', 'import']]) {
    assert.equal((await guest.api(m, path, { title: 'x', data: samplePlan(), baseVersion: 1 })).status, 401, `${m} ${path}`);
  }
  assert.equal((await read(alice, plan.id)).plan.title, '秘密の案');
});

test('ログイン: 対象サーバーのメンバーだけが入れる', async () => {
  const carol = new Client(server.origin), r = await carol.login('carol');
  assert.equal(r.status, 403);
  assert.match(await r.text(), /メンバーだけ/);
  assert.equal(carol.cookies.size, 0);
  assert.equal((await carol.api('GET', 'plans')).status, 401);
});
test('ログイン: 名前はサーバー内のニックネーム、なければ表示名', async () => {
  const c = new Client(server.origin);
  await c.login('nonick');
  assert.equal((await c.api('GET', 'me')).body.me.name, '表示名さん');
  assert.deepEqual((await alice.api('GET', 'me')).body.me, { id: PEOPLE.alice.id, name: 'アリス', isAdmin: false });
  assert.equal((await admin.api('GET', 'me')).body.me.isAdmin, true);
});
test('ログイン: state が違う応答や使い回しは受け付けない', async () => {
  const c = new Client(server.origin);
  assert.equal((await c.request('GET', '/auth/callback?code=alice&state=x')).status, 400);
  await c.request('GET', '/auth/login');
  assert.equal((await c.request('GET', '/auth/callback?code=alice&state=wrong')).status, 400);
  assert.equal(c.cookies.size, 0);
});
test('ログイン: 戻り先はこのサイトの中だけ', async () => {
  for (const [next, want] of [['/?plan=abc', '/?plan=abc'], ['https://evil.example/', '/'], ['//evil.example/', '/'], ['/\\evil.example', '/'], ['javascript:alert(1)', '/']]) {
    const c = new Client(server.origin);
    assert.equal((await c.login('alice', next)).headers.get('location'), want, next);
  }
});
test('ログイン: Cookie はスクリプトから読めず、期限は24時間。期限切れは入れない', async () => {
  const c = new Client(server.origin), r = await c.login('alice');
  const cookie = r.headers.getSetCookie().find(x => x.startsWith('__Host-session='));
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=86400']) assert.ok(cookie.includes(part), part);
  const db = await server.db();
  const { results } = await db.prepare('SELECT token_hash FROM sessions').all();
  assert.ok(results.every(x => !cookie.includes(x.token_hash)), 'データベースに合言葉そのものを残さない');
  await db.prepare('UPDATE sessions SET expires_at = ? WHERE user_id = ?').bind(Date.now() - 1, PEOPLE.alice.id).run();
  assert.equal((await c.api('GET', 'me')).status, 401);
  await alice.login('alice');
});
test('ログアウトすると、その Cookie は使えなくなる', async () => {
  const c = new Client(server.origin);
  await c.login('bob');
  const old = new Map(c.cookies);
  assert.equal((await c.api('POST', 'logout', {})).status, 204);
  c.cookies = old;
  assert.equal((await c.api('GET', 'me')).status, 401);
});

test('保存: Aさんの案を、Bさんが一覧と本文で見られる', async () => {
  const plan = await make(alice, '北側の守り', [castle(600, 1300, { n: '<img src=x onerror=alert(1)>', m: '1行目\n2行目' })]);
  const seen = (await bob.api('GET', 'plans')).body.plans.find(p => p.id === plan.id);
  assert.deepEqual([seen.title, seen.author.name, seen.mine, seen.itemCount], ['北側の守り', 'アリス', false, 1]);
  const { data } = await read(bob, plan.id);
  assert.deepEqual(data.scenes[0].items[0], castle(600, 1300, { n: '<img src=x onerror=alert(1)>', m: '1行目\n2行目' }), '文字はそのまま保存する');
  assert.match((await bob.api('GET', `plans/${plan.id}`)).headers.get('content-type'), /^application\/json/);
});
test('権限: Bさんは API からも Aさんの案を変更・削除・復元できない', async () => {
  const plan = await make(alice, 'アリスの案');
  const before = await read(alice, plan.id);
  assert.equal((await bob.api('PUT', `plans/${plan.id}`, { title: '乗っ取り', data: samplePlan(), baseVersion: plan.version })).status, 403);
  assert.equal((await bob.api('DELETE', `plans/${plan.id}`)).status, 403);
  assert.equal((await bob.api('POST', `plans/${plan.id}/restore`, {})).status, 403);
  assert.equal((await bob.api('POST', 'import', { plan: before.plan, data: samplePlan() })).status, 403);
  // 作者や番号を送りつけても、ログインしている本人の案としてしか作れない
  const forged = await bob.api('POST', 'plans', { title: 'x', data: samplePlan(), id: plan.id, author_id: PEOPLE.alice.id, author: before.plan.author });
  assert.equal(forged.body.plan.author.id, PEOPLE.bob.id);
  assert.notEqual(forged.body.plan.id, plan.id);
  assert.deepEqual(await read(alice, plan.id), before);
  // 管理者も中身は変えられない（削除と復元だけ）
  assert.equal((await admin.api('PUT', `plans/${plan.id}`, { title: 'x', data: samplePlan(), baseVersion: 1 })).status, 403);
});
test('権限: 別のサイトからの操作は受け付けない', async () => {
  const plan = await make(alice);
  for (const origin of ['https://evil.example', 'null', '']) assert.equal((await alice.api('DELETE', `plans/${plan.id}`, undefined, { origin })).status, 403);
  assert.equal((await alice.api('PUT', `plans/${plan.id}`, JSON.stringify({ title: 'x', data: samplePlan(), baseVersion: 1 }), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await read(alice, plan.id)).plan.version, 1);
});

test('コピー: 独立した案になり、元の変更・削除の影響を受けない', async () => {
  const original = await make(alice, '元の案');
  const copy = (await bob.api('POST', `plans/${original.id}/copy`, {})).body.plan;
  assert.deepEqual([copy.title, copy.author.name, copy.mine, copy.version], ['元の案', 'ボブ', true, 1]);
  assert.deepEqual(copy.source, { author: 'アリス', title: '元の案' });
  const edited = await bob.api('PUT', `plans/${copy.id}`, { title: 'ボブ版', data: samplePlan([castle(700, 1400)]), baseVersion: 1 });
  assert.equal(edited.status, 200);
  assert.deepEqual((await read(alice, original.id)).data.scenes[0].items, [castle()], 'コピーを編集しても元は変わらない');
  await alice.api('PUT', `plans/${original.id}`, { title: '改名', data: samplePlan([castle(800, 1500)]), baseVersion: 1 });
  await alice.api('DELETE', `plans/${original.id}`);
  const kept = await read(bob, copy.id);
  assert.deepEqual(kept.data.scenes[0].items, [castle(700, 1400)]);
  assert.deepEqual(kept.plan.source, { author: 'アリス', title: '元の案' });
  assert.equal((await bob.api('POST', `plans/${original.id}/copy`, {})).status, 404, '削除済みの案はコピーできない');
});
test('競合: 古い版からの保存は、上書きせずに知らせる', async () => {
  const plan = await make(alice, '二重編集');
  const first = await alice.api('PUT', `plans/${plan.id}`, { title: '画面1', data: samplePlan([castle(610, 1310)]), baseVersion: 1 });
  assert.equal(first.body.plan.version, 2);
  const second = await alice.api('PUT', `plans/${plan.id}`, { title: '画面2', data: samplePlan(), baseVersion: 1 });
  assert.equal(second.status, 409);
  assert.deepEqual([second.body.error.code, second.body.error.plan.version], ['conflict', 2]);
  assert.equal((await read(alice, plan.id)).plan.title, '画面1');
  const race = await Promise.all([1, 2, 3, 4, 5].map(i => alice.api('PUT', `plans/${plan.id}`, { title: `同時${i}`, data: samplePlan(), baseVersion: 2 })));
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409, 409, 409, 409], '同時に保存しても通るのは1つだけ');
});
test('削除: 30日間は復元でき、過ぎると消える', async () => {
  const plan = await make(alice, '消す案');
  assert.equal((await alice.api('DELETE', `plans/${plan.id}`)).status, 200);
  assert.ok(!(await bob.api('GET', 'plans')).body.plans.some(p => p.id === plan.id));
  assert.equal((await bob.api('GET', `plans/${plan.id}`)).status, 404);
  assert.equal((await alice.api('GET', `plans/${plan.id}`)).status, 404);
  assert.equal((await alice.api('PUT', `plans/${plan.id}`, { title: 'x', data: samplePlan(), baseVersion: 1 })).status, 404);
  assert.ok((await alice.api('GET', 'deleted')).body.plans.some(p => p.id === plan.id));
  assert.ok(!(await bob.api('GET', 'deleted')).body.plans.some(p => p.id === plan.id), '他人には見えない');
  assert.equal((await alice.api('POST', `plans/${plan.id}/restore`, {})).status, 200);
  assert.equal((await read(bob, plan.id)).plan.title, '消す案');

  await alice.api('DELETE', `plans/${plan.id}`);
  const db = await server.db(), worker = await server.mf.getWorker();
  const age = days => db.prepare('UPDATE plans SET deleted_at = ? WHERE id = ?').bind(Date.now() - days * DAY, plan.id).run();
  await age(29.9);
  await worker.scheduled({ cron: '17 18 * * *' });
  assert.ok(await db.prepare('SELECT 1 FROM plans WHERE id = ?').bind(plan.id).first(), '30日たつまでは残る');
  await age(30.1);
  assert.equal((await alice.api('POST', `plans/${plan.id}/restore`, {})).status, 404);
  await worker.scheduled({ cron: '17 18 * * *' });
  assert.equal(await db.prepare('SELECT 1 FROM plans WHERE id = ?').bind(plan.id).first(), null);
  assert.ok((await alice.api('GET', 'plans')).body.plans.length > 0, '削除していない案は残る');
});
test('管理者: 全員の案を削除・復元できる。管理者が消した案を作者は戻せない', async () => {
  const plan = await make(bob, 'ボブの案');
  assert.equal((await admin.api('DELETE', `plans/${plan.id}`)).status, 200);
  assert.ok(!(await bob.api('GET', 'deleted')).body.plans.some(p => p.id === plan.id));
  assert.equal((await bob.api('POST', `plans/${plan.id}/restore`, {})).status, 403);
  const listed = (await admin.api('GET', 'deleted')).body.plans.find(p => p.id === plan.id);
  assert.equal(listed.deletedByAuthor, false);
  assert.equal((await admin.api('POST', `plans/${plan.id}/restore`, {})).status, 200);
  assert.equal((await read(bob, plan.id)).plan.mine, true);
});
test('バックアップ: 消えた案だけを戻し、残っている案は変えない', async () => {
  const lost = await make(alice, '失われた案'), kept = await make(alice, '残った案');
  const backup = [await read(admin, lost.id), await read(admin, kept.id)];
  await alice.api('PUT', `plans/${kept.id}`, { title: '新しい内容', data: samplePlan(), baseVersion: 1 });
  await (await server.db()).prepare('DELETE FROM plans WHERE id = ?').bind(lost.id).run();
  const results = [];
  for (const b of backup) results.push((await admin.api('POST', 'import', b)).body.restored);
  assert.deepEqual(results, [true, false]);
  const back = await read(alice, lost.id);
  assert.deepEqual([back.plan.title, back.plan.mine, back.data], ['失われた案', true, backup[0].data]);
  assert.equal((await read(alice, kept.id)).plan.title, '新しい内容');
});
test('検査: 正しくないデータは保存しない', async () => {
  const bad = [
    samplePlan([castle(0, 1300)]), samplePlan([castle(), castle(601, 1300, { id: 'a2' })]), samplePlan([castle(600.5, 1300)]),
    samplePlan([castle(600, 1300, { t: '__proto__' })]), samplePlan([castle(600, 1300, { f: 'boss' })]), samplePlan([castle(600, 1300, { n: 'あ'.repeat(41) })]),
    samplePlan([castle(600, 1300, { n: { a: 1 } })]), { ...samplePlan(), season: 'pk2' }, { ...samplePlan(), scenes: [] }, null, []
  ];
  for (const data of bad) assert.equal((await alice.api('POST', 'plans', { title: 'x', data })).status, 400, JSON.stringify(data)?.slice(0, 90));
  assert.equal((await alice.api('POST', 'plans', '{"broken"')).status, 400);
  assert.equal((await alice.api('POST', 'plans', { title: 'x', data: samplePlan(), pad: 'x'.repeat(900_001) })).status, 413);
  for (let i = 0; i < 5; i++) {
    const big = await alice.api('POST', 'plans', { title: 'x', data: samplePlan(), pad: 'あ'.repeat(700_000) });
    assert.deepEqual([big.status, big.body.error.code], [413, 'too_big'], '大きすぎるときは、切断ではなく理由が届く');
  }
  const odd = await alice.api('POST', 'plans', { title: 'x', data: { ...samplePlan([castle(600, 1300, { extra: 'x' })]), junk: 1 } });
  const { data } = await read(alice, odd.body.plan.id);
  assert.ok(!('junk' in data) && !('extra' in data.scenes[0].items[0]), '知らない項目は捨てる');
});
test('通信量: 変わっていない案と一覧は送り直さない。未ログインの人には、それも答えない', async () => {
  const plan = await make(alice, '通信量'), paths = ['plans', `plans/${plan.id}`];
  for (const path of paths) {
    const first = await bob.api('GET', path), tag = first.headers.get('etag');
    assert.match(tag, /^W\/"[0-9a-f]{24}"$/);
    assert.equal(first.headers.get('cache-control'), 'private, no-cache', '毎回サーバーに確かめる');
    const again = await bob.request('GET', `/api/${path}`, undefined, { 'if-none-match': tag });
    assert.deepEqual([again.status, await again.text()], [304, '']);
    const out = await guest.request('GET', `/api/${path}`, undefined, { 'if-none-match': tag });
    assert.equal(out.status, 401);
    assert.notEqual((await alice.api('GET', path)).headers.get('etag'), tag, '人によって違う内容は、別のものとして扱う');
  }
  const tags = await Promise.all(paths.map(async p => (await bob.api('GET', p)).headers.get('etag')));
  assert.equal((await alice.api('PUT', `plans/${plan.id}`, { title: '変えた', data: samplePlan([castle(700, 1400)]), baseVersion: 1 })).status, 200);
  for (const [i, path] of paths.entries()) {
    const r = await bob.api('GET', path, undefined, { 'if-none-match': tags[i] });
    assert.equal(r.status, 200);
    assert.ok(JSON.stringify(r.body).includes('変えた'));
  }
});
test('通信量: 圧縮した案を保存できる。大きすぎるもの、壊れたものは断る', async () => {
  const send = async bytes => { const r = await fetch(`${server.origin}/api/plans`, { method: 'POST', body: bytes, headers: { origin: server.origin, 'content-type': 'application/gzip', cookie: [...alice.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } }); return { status: r.status, body: await r.json() }; };
  const ok = await send(gzipSync(JSON.stringify({ title: '圧縮', data: samplePlan([castle(800, 1500)]) })));
  assert.equal(ok.status, 201);
  assert.equal((await read(bob, ok.body.plan.id)).data.scenes[0].items[0].x, 800);
  assert.equal((await send(gzipSync(' '.repeat(50_000_000)))).status, 413, '小さく圧縮しても、中身の大きさで断る');
  assert.equal((await send(Buffer.from('{"title":"x"}'))).status, 400);
  assert.equal((await send(gzipSync('[1]'))).status, 400);
});
test('ログイン済みなら画面と地図データを、安全な設定で受け取れる', async () => {
  const page = await alice.request('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(page.headers.get('cache-control'), /private/);
  const terrain = await alice.request('GET', '/terrain.bin?v=1');
  assert.equal(terrain.status, 200);
  assert.ok((await terrain.arrayBuffer()).byteLength > 50_000);
  assert.equal((await alice.request('GET', '/nothing.js')).status, 404);
  assert.equal((await alice.api('GET', 'nothing')).status, 404);
});
test('設定が足りないときは、足りない項目の名前だけを表示する', async () => {
  const s = await startServer({ vars: { DISCORD_CLIENT_SECRET: '', ADMIN_DISCORD_IDS: '' } });
  try {
    const r = await new Client(s.origin).request('GET', '/'), html = await r.text();
    assert.equal(r.status, 503);
    assert.match(html, /DISCORD_CLIENT_SECRET、ADMIN_DISCORD_IDS/);
    assert.ok(!html.includes('800000000000000001') && !html.includes(ADMIN));
  } finally { await s.stop(); }
});
test('IDの代わりに名前を登録した場合は、どの項目かを知らせる', async () => {
  const s = await startServer({ vars: { DISCORD_GUILD_ID: 'うちのサーバー', ADMIN_DISCORD_IDS: `${ADMIN}, 盟主` } });
  try {
    const r = await new Client(s.origin).request('GET', '/'), html = await r.text();
    assert.equal(r.status, 503);
    assert.match(html, /DISCORD_GUILD_ID、ADMIN_DISCORD_IDS/);
    assert.ok(!html.includes('うちのサーバー'));
  } finally { await s.stop(); }
});
