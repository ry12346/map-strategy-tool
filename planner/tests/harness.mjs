// The real server program on the real runtime (workerd) with a real local D1. Only Discord is imitated.
import { build } from 'esbuild';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const GUILD = '900000000000000001', ADMIN = '100000000000000009';
/** code -> what Discord would answer for that person. nick is the name inside the server. */
export const PEOPLE = {
  alice: { id: '100000000000000001', username: 'alice_global', nick: 'アリス' },
  bob: { id: '100000000000000002', username: 'bob_global', nick: 'ボブ' },
  admin: { id: ADMIN, username: 'chief', nick: '盟主' },
  nonick: { id: '100000000000000003', username: 'plain_user', nick: null, global_name: '表示名さん' },
  carol: { id: '100000000000000004', username: 'carol', outsider: true }
};

export async function startServer({ port = 0, persist = false, vars = {}, site = 'dist/site' } = {}) {
  const { outputFiles } = await build({ entryPoints: ['src/worker/index.js'], absWorkingDir: root, bundle: true, format: 'esm', write: false, target: 'es2022' });
  const calls = [];
  const mf = new Miniflare(convertV4MiniflareOptions({
    port, modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01',
    d1Databases: { DB: 'test-db' }, ...(persist ? { d1Persist: persist } : {}),
    assets: { directory: root + site, binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true }, assetConfig: { html_handling: 'none', not_found_handling: 'none' } },
    bindings: { DISCORD_CLIENT_ID: '800000000000000001', DISCORD_CLIENT_SECRET: 'client-secret', DISCORD_GUILD_ID: ` ${GUILD}\n`, // as if pasted with a space and a line break
      ADMIN_DISCORD_IDS: ADMIN, ...vars },
    async outboundService(request) {
      const url = new URL(request.url);
      calls.push(`${request.method} ${url.host}${url.pathname}`);
      if (url.host !== 'discord.com') return new Response('blocked', { status: 599 });
      if (url.pathname === '/api/v10/oauth2/token') {
        const form = new URLSearchParams(await request.text());
        if (form.get('client_secret') !== 'client-secret' || !PEOPLE[form.get('code')]) return Response.json({ error: 'invalid_grant' }, { status: 400 });
        return Response.json({ access_token: `token-${form.get('code')}`, token_type: 'Bearer', scope: 'identify guilds.members.read' });
      }
      if (url.pathname === `/api/v10/users/@me/guilds/${GUILD}/member`) {
        const p = PEOPLE[request.headers.get('authorization')?.replace('Bearer token-', '')];
        if (!p) return Response.json({ message: '401: Unauthorized' }, { status: 401 });
        if (p.outsider) return Response.json({ message: 'Unknown Guild', code: 10004 }, { status: 404 });
        return Response.json({ nick: p.nick, roles: [], user: { id: p.id, username: p.username, global_name: p.global_name ?? null } });
      }
      return Response.json({ message: 'not found' }, { status: 404 });
    }
  }));
  const origin = (await mf.ready).origin;
  return { mf, origin, calls, db: () => mf.getD1Database('DB'), stop: () => mf.dispose() };
}

/** A browser-like client with its own cookies. */
export class Client {
  constructor(origin) { this.origin = origin; this.cookies = new Map(); }
  async request(method, path, body, headers = {}) {
    const res = await fetch(this.origin + path, {
      method, redirect: 'manual', body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      headers: { ...(method === 'GET' ? {} : { origin: this.origin, 'content-type': 'application/json' }), cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...headers }
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(';'), i = pair.indexOf('=');
      if (attrs.some(a => a.trim() === 'Max-Age=0')) this.cookies.delete(pair.slice(0, i)); else this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return res;
  }
  async api(method, path, body, headers) {
    const res = await this.request(method, `/api/${path}`, body, headers), text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }
  async login(code, next = '/') {
    const start = await this.request('GET', `/auth/login?next=${encodeURIComponent(next)}`);
    const to = new URL(start.headers.get('location'));
    return this.request('GET', `/auth/callback?code=${code}&state=${encodeURIComponent(to.searchParams.get('state'))}`);
  }
}
export const samplePlan = (items = [], extra = {}) => ({ format: 1, season: 'pk3', ranges: {}, scenes: [{ id: 's1', name: '開戦前', items, drawings: [] }], ...extra });
