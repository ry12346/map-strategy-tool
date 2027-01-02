export class HttpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
const COMMON = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow', 'strict-transport-security': 'max-age=31536000'
};
export const APP_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export function secure(response, extra = {}) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...COMMON, ...extra })) r.headers.set(k, v);
  return r;
}
export function json(body, status = 200, headers = {}) {
  return secure(new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store', ...headers }
  }));
}
/** Lets the browser keep an answer and ask only whether it changed: then 304 and nothing else is sent. It always has to ask, so a login is always needed. */
export async function keepable(request, response) {
  if (response.status !== 200) return response;
  const body = await response.arrayBuffer(), sum = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  const tag = [...sum.slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join(''), headers = new Headers(response.headers);
  headers.set('etag', `W/"${tag}"`);
  headers.set('cache-control', 'private, no-cache');
  const same = (request.headers.get('if-none-match') ?? '').includes(`"${tag}"`);
  if (same) headers.delete('content-type');
  return new Response(same ? null : body, { status: same ? 304 : 200, headers });
}
export const errorJson = e => json({ error: { code: e.code, message: e.message, ...e.extra } }, e.status);

export function redirect(location, cookies = []) {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return secure(new Response(null, { status: 302, headers }));
}

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Small standalone page (login, refusals). `body` entries are plain text. */
export function page({ title, body, link, status = 200, cookies = [] }) {
  const nonce = crypto.randomUUID();
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style nonce="${nonce}">
html{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1319;color:#f5f7fa;font-family:system-ui,-apple-system,"Noto Sans JP","Yu Gothic UI",sans-serif}
main{max-width:420px;padding:32px 24px}h1{font-size:22px;margin:0 0 14px}p{line-height:1.8;color:#c3ccd5;margin:0 0 12px}
a{display:inline-block;margin-top:12px;padding:13px 22px;border-radius:10px;background:#5865f2;color:#fff;font-weight:700;text-decoration:none}a:focus-visible{outline:3px solid #fff;outline-offset:3px}
</style></head><body><main><h1>${escapeHtml(title)}</h1>${body.map(t => `<p>${escapeHtml(t)}</p>`).join('')}${link ? `<a href="${escapeHtml(link.href)}">${escapeHtml(link.text)}</a>` : ''}</main></body></html>`;
  const headers = new Headers({
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
    'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  });
  for (const c of cookies) headers.append('set-cookie', c);
  return secure(new Response(html, { status, headers }));
}
export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
