import { HttpError, page, readCookie, redirect } from './http.js';

const API = 'https://discord.com/api/v10';
const SESSION = '__Host-session', STATE = '__Host-login';
const SESSION_HOURS = 24; // leaving the Discord server takes effect within this time
const COOKIE = 'Path=/; Secure; HttpOnly; SameSite=Lax';

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
async function sha256(text) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}
const decode = s => { try { return decodeURIComponent(s); } catch { return '/'; } };
/** Only paths inside this site, so a login link can never send people elsewhere. */
export function safeNext(next, origin) {
  try {
    const u = new URL(next || '/', origin);
    return u.origin === origin && !u.pathname.startsWith('/auth/') ? u.pathname + u.search : '/';
  } catch { return '/'; }
}
const adminIds = env => new Set(String(env.ADMIN_DISCORD_IDS ?? '').split(/[\s,、]+/).filter(Boolean));

export async function currentUser(request, env) {
  const token = readCookie(request, SESSION);
  if (!token) return null;
  const row = await env.DB.prepare(
    'SELECT u.id, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(await sha256(token), Date.now()).first();
  return row && { id: row.id, name: row.name, isAdmin: adminIds(env).has(row.id) };
}

export function loginPage(url, status = 401) {
  const next = safeNext(url.pathname + url.search, url.origin);
  return page({
    title: '真戦 作戦盤', status,
    body: ['一門のメンバー専用のページです。', 'Discordでログインすると、対象サーバーのメンバーかどうかと、サーバー内のニックネームだけを確認します。'],
    link: { href: `/auth/login?next=${encodeURIComponent(next)}`, text: 'Discordでログイン' }
  });
}

export function startLogin(url, env) {
  const state = randomToken(), next = safeNext(url.searchParams.get('next'), url.origin);
  const to = new URL('https://discord.com/oauth2/authorize');
  to.search = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID, response_type: 'code', redirect_uri: `${url.origin}/auth/callback`,
    scope: 'identify guilds.members.read', state, prompt: 'none'
  });
  return redirect(to.href, [`${STATE}=${state}.${encodeURIComponent(next)}; ${COOKIE}; Max-Age=600`]);
}

export async function finishLogin(request, url, env) {
  const clear = `${STATE}=; ${COOKIE}; Max-Age=0`;
  const retry = { href: '/auth/login', text: 'もう一度ログインする' };
  const saved = readCookie(request, STATE), dot = saved.indexOf('.');
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (!saved || dot < 1 || state !== saved.slice(0, dot)) {
    return page({ title: 'ログインをやり直してください', status: 400, body: ['ログインの手続きが途中で切れました。'], link: retry, cookies: [clear] });
  }
  if (!code) return page({ title: 'ログインを中止しました', status: 400, body: ['Discordの画面で許可されなかったため、ログインしていません。'], link: retry, cookies: [clear] });

  const agent = { 'user-agent': `DiscordBot (${url.origin}, 1.0)` };
  const tokenRes = await fetch(`${API}/oauth2/token`, {
    method: 'POST', headers: { ...agent, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: `${url.origin}/auth/callback`,
      client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET
    })
  });
  if (!tokenRes.ok) {
    console.error('discord token', tokenRes.status);
    return page({ title: 'Discordに接続できませんでした', status: 502, body: [`しばらく待ってからやり直してください。続く場合は管理者に「トークン ${tokenRes.status}」と伝えてください。`], link: retry, cookies: [clear] });
  }
  const { access_token: token } = await tokenRes.json();
  const memberRes = await fetch(`${API}/users/@me/guilds/${encodeURIComponent(env.DISCORD_GUILD_ID)}/member`, { headers: { ...agent, authorization: `Bearer ${token}` } });
  if (memberRes.status === 404 || memberRes.status === 403) {
    return page({ title: 'このページは使えません', status: 403, body: ['対象のDiscordサーバーのメンバーだけが使えます。', '別のDiscordアカウントで参加している場合は、Discord側でアカウントを切り替えてからやり直してください。'], link: retry, cookies: [clear] });
  }
  const member = memberRes.ok ? await memberRes.json() : null;
  if (!member?.user?.id) {
    console.error('discord member', memberRes.status);
    return page({ title: 'Discordに接続できませんでした', status: 502, body: [`しばらく待ってからやり直してください。続く場合は管理者に「メンバー ${memberRes.status}」と伝えてください。`], link: retry, cookies: [clear] });
  }

  // The Discord token is not kept: after 24 hours the person simply logs in again and membership is checked anew.
  const id = String(member.user.id), name = String(member.nick || member.user.global_name || member.user.username || '名前なし').slice(0, 64);
  const session = randomToken(), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, name, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at').bind(id, name, now),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(session), id, now + SESSION_HOURS * 3600_000),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now)
  ]);
  return redirect(safeNext(decode(saved.slice(dot + 1)), url.origin), [clear, `${SESSION}=${session}; ${COOKIE}; Max-Age=${SESSION_HOURS * 3600}`]);
}

export async function logout(request, env) {
  const token = readCookie(request, SESSION);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return new Response(null, { status: 204, headers: { 'set-cookie': `${SESSION}=; ${COOKIE}; Max-Age=0`, 'cache-control': 'no-store' } });
}

/** Cookies are sent along by the browser, so changes are accepted only from this site's own pages. */
export function requireSameSite(request, url) {
  if (request.headers.get('origin') !== url.origin) throw new HttpError(403, 'origin', '別のサイトからの操作は受け付けません');
}
