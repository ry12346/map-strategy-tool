import { APP_CSP, HttpError, errorJson, json, keepable, page, secure } from './http.js';
import { currentUser, finishLogin, loginPage, logout, requireSameSite, startLogin } from './auth.js';
import * as plans from './plans.js';
import { SCHEMA } from './schema.js';

const REQUIRED = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID', 'ADMIN_DISCORD_IDS'];
/** The four settings without the spaces and line breaks that come along when they are pasted into the dashboard. */
function settings(env) {
  const out = { DB: env.DB, ASSETS: env.ASSETS };
  for (const k of REQUIRED) out[k] = String(env[k] ?? '').trim();
  return out;
}
const isId = s => /^\d{15,22}$/.test(s);
let schemaReady = null;
function prepare(env) {
  schemaReady ??= env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { schemaReady = null; throw e; });
  return schemaReady;
}

async function api(request, env, url, me) {
  const method = request.method, parts = url.pathname.split('/').slice(2), [root, id, action] = parts;
  const is = (m, n) => method === m && parts.length === n;
  if (method !== 'GET') requireSameSite(request, url);
  if (root === 'me' && is('GET', 1)) return json({ me });
  if (root === 'logout' && is('POST', 1)) return logout(request, env);
  if (root === 'deleted' && is('GET', 1)) return plans.listDeleted(env, me);
  if (root === 'import' && is('POST', 1)) return plans.importOne(env, me, request);
  if (root === 'plans') {
    if (is('GET', 1)) return plans.list(env, me);
    if (is('POST', 1)) return plans.create(env, me, request);
    if (is('GET', 2)) return plans.read(env, me, id);
    if (is('PUT', 2)) return plans.update(env, me, id, request);
    if (is('DELETE', 2)) return plans.remove(env, me, id);
    if (action === 'copy' && is('POST', 3)) return plans.copy(env, me, id, request);
    if (action === 'restore' && is('POST', 3)) return plans.restore(env, me, id);
  }
  throw new HttpError(404, 'not_found', '見つかりません');
}

async function handle(request, rawEnv) {
  const env = settings(rawEnv);
  const url = new URL(request.url), path = url.pathname, isApi = path.startsWith('/api/');
  if (path === '/robots.txt') return secure(new Response('User-agent: *\nDisallow: /\n'));
  const missing = REQUIRED.filter(k => !env[k]);
  if (missing.length) return page({ title: '公開の設定が残っています', status: 503, body: ['Cloudflareの「Variables and Secrets」に、次の項目を登録してください。', missing.join('、')] });
  const wrong = [...[env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID].map((v, i) => isId(v) ? '' : ['DISCORD_CLIENT_ID', 'DISCORD_GUILD_ID'][i]), env.ADMIN_DISCORD_IDS.split(/[\s,、]+/).filter(Boolean).every(isId) ? '' : 'ADMIN_DISCORD_IDS'].filter(Boolean);
  if (wrong.length) return page({ title: '公開の設定に間違いがあります', status: 503, body: ['次の項目は、18けた前後の数字だけで登録してください。名前ではなくIDです。', wrong.join('、')] });
  await prepare(env);

  if (path === '/auth/login' && request.method === 'GET') return startLogin(url, env);
  if (path === '/auth/callback' && request.method === 'GET') return finishLogin(request, url, env);

  // Nothing below this line, map data and program files included, is sent without a valid login.
  const me = await currentUser(request, env);
  if (!me) {
    if (request.method === 'GET' && path === '/') return loginPage(url);
    throw new HttpError(401, 'login', 'ログインの期限が切れました。もう一度ログインしてください');
  }
  if (isApi) return request.method === 'GET' ? keepable(request, await api(request, env, url, me)) : api(request, env, url, me);
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'method', 'この操作はできません');
  const asset = await env.ASSETS.fetch(new Request(new URL(path === '/' ? '/index.html' : path, url), { method: request.method, headers: request.headers }));
  if (asset.status === 404) throw new HttpError(404, 'not_found', '見つかりません');
  return secure(asset, {
    'content-security-policy': APP_CSP,
    'cache-control': url.searchParams.has('v') || /-[A-Z0-9]{8}\.js$/.test(path) ? 'private, max-age=31536000, immutable' : 'private, no-cache'
  });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (e) {
      if (e instanceof HttpError) return errorJson(e);
      console.error(e?.stack ?? String(e));
      return errorJson(new HttpError(500, 'server', 'サーバーで問題が起きました。少し待ってからやり直してください'));
    }
  },
  async scheduled(event, env) {
    await prepare(env);
    await plans.purge(env);
  }
};
