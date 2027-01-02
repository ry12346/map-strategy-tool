import { HttpError, json } from './http.js';
import { LIMITS, PlanError, cleanPlan, cleanText, cleanTitle, countItems } from '../shared/plan.js';

const KEEP_DAYS = 30, MAX_PLANS = 200;
const keepAfter = () => Date.now() - KEEP_DAYS * 86400_000;
const COLUMNS = `p.id, p.title, p.author_id, u.name AS author_name, p.version, p.item_count, p.source_author, p.source_title,
  p.created_at, p.updated_at, p.deleted_at, p.deleted_by`;
const FROM = 'FROM plans p JOIN users u ON u.id = p.author_id';

const meta = (r, me) => ({
  id: r.id, title: r.title, author: { id: r.author_id, name: r.author_name }, mine: r.author_id === me.id,
  version: r.version, itemCount: r.item_count, createdAt: r.created_at, updatedAt: r.updated_at,
  source: r.source_author === null ? null : { author: r.source_author, title: r.source_title },
  ...(r.deleted_at === null ? {} : { deletedAt: r.deleted_at, deletedByAuthor: r.deleted_by === r.author_id })
});
const notFound = () => new HttpError(404, 'not_found', 'この案は見つかりません（削除された可能性があります）');
const notYours = () => new HttpError(403, 'forbidden', '作者本人だけが変更できます');

const tooBig = () => new HttpError(413, 'too_big', '案のデータが大きすぎます。設備や書き込みを減らしてください');
/** The bytes of a stream, or null when there are more than allowed. `whole`: read on to the end even then, keeping nothing more. */
async function bytesOf(stream, whole) {
  const parts = [];
  let size = 0;
  for await (const part of stream ?? []) {
    if ((size += part.byteLength) <= LIMITS.bytes) parts.push(part);
    else if (!whole) return null;
  }
  return size > LIMITS.bytes ? null : new Blob(parts);
}
async function readBody(request) {
  const type = request.headers.get('content-type') ?? '', packed = /^application\/gzip\b/i.test(type); // the page sends large plans compressed
  if (!packed && !/^application\/json\b/i.test(type)) throw new HttpError(415, 'type', '送信形式が正しくありません');
  // Received to the end even when it is too long, because answering half-way would cut the connection and the person would see
  // "network error" instead of the reason. Counted in bytes: Japanese takes 3 per letter. Unpacking stops at the limit.
  let data = await bytesOf(request.body, true);
  if (!data) throw tooBig();
  try { if (packed) data = await bytesOf(data.stream().pipeThrough(new DecompressionStream('gzip')), false); } catch { throw new HttpError(400, 'json', '送信内容を読み取れませんでした'); }
  if (!data) throw tooBig();
  try {
    const body = JSON.parse(await data.text());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* falls through */ }
  throw new HttpError(400, 'json', '送信内容を読み取れませんでした');
}
function checked(fn) {
  try { return fn(); } catch (e) { if (e instanceof PlanError) throw new HttpError(400, 'invalid', e.message); throw e; }
}
async function find(env, id) {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} ${FROM} WHERE p.id = ?`).bind(id).first();
  if (!row) throw notFound();
  return row;
}
async function one(env, id, me, status = 200) { return json({ plan: meta(await find(env, id), me) }, status); }
async function checkQuota(env, me) {
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM plans WHERE author_id = ? AND deleted_at IS NULL').bind(me.id).first('n');
  if (n >= MAX_PLANS) throw new HttpError(409, 'quota', `1人が持てる案は${MAX_PLANS}個までです。使わない案を削除してください`);
}

export async function list(env, me) {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS} ${FROM} WHERE p.deleted_at IS NULL ORDER BY p.updated_at DESC LIMIT 2000`).all();
  return json({ plans: results.map(r => meta(r, me)) });
}
/** Members see what they deleted themselves; the administrator sees everything that is still restorable. */
export async function listDeleted(env, me) {
  const { results } = await env.DB.prepare(
    `SELECT ${COLUMNS} ${FROM} WHERE p.deleted_at > ?1 AND (?2 = 1 OR (p.author_id = ?3 AND p.deleted_by = ?3)) ORDER BY p.deleted_at DESC LIMIT 2000`
  ).bind(keepAfter(), me.isAdmin ? 1 : 0, me.id).all();
  return json({ plans: results.map(r => meta(r, me)), keepDays: KEEP_DAYS });
}
export async function read(env, me, id) {
  const row = await env.DB.prepare(`SELECT ${COLUMNS}, p.data ${FROM} WHERE p.id = ?`).bind(id).first();
  if (!row || (row.deleted_at !== null && !me.isAdmin)) throw notFound();
  return json(`{"plan":${JSON.stringify(meta(row, me))},"data":${row.data}}`); // stored data was checked when it was written
}
export async function create(env, me, request) {
  const body = await readBody(request);
  const { title, plan } = checked(() => ({ title: cleanTitle(body.title), plan: cleanPlan(body.data) }));
  await checkQuota(env, me);
  const id = crypto.randomUUID(), now = Date.now();
  await env.DB.prepare('INSERT INTO plans (id, author_id, title, data, version, item_count, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
    .bind(id, me.id, title, JSON.stringify(plan), countItems(plan), now, now).run();
  return one(env, id, me, 201);
}
/** Saves only if the author is the one saving and nobody saved since `baseVersion`. */
export async function update(env, me, id, request) {
  const body = await readBody(request);
  const row = await find(env, id);
  if (row.author_id !== me.id) throw notYours();
  if (row.deleted_at !== null) throw notFound();
  const { title, plan } = checked(() => ({ title: cleanTitle(body.title), plan: cleanPlan(body.data) }));
  if (!Number.isInteger(body.baseVersion)) throw new HttpError(400, 'invalid', '保存元の版が分かりません。開き直してください');
  const done = await env.DB.prepare(
    `UPDATE plans SET title = ?, data = ?, item_count = ?, updated_at = ?, version = version + 1
     WHERE id = ? AND author_id = ? AND version = ? AND deleted_at IS NULL`
  ).bind(title, JSON.stringify(plan), countItems(plan), Date.now(), id, me.id, body.baseVersion).run();
  if (!done.meta.changes) {
    const now = await find(env, id);
    if (now.deleted_at !== null) throw notFound();
    throw new HttpError(409, 'conflict', 'この案は別の画面で先に保存されています', { plan: meta(now, me) });
  }
  return one(env, id, me);
}
/** An independent copy of the last saved state. Only the name of the original is remembered. */
export async function copy(env, me, id, request) {
  const body = await readBody(request);
  const src = await find(env, id);
  if (src.deleted_at !== null) throw notFound();
  const title = checked(() => cleanTitle(body.title ?? src.title));
  await checkQuota(env, me);
  const newPlanId = crypto.randomUUID(), now = Date.now();
  const done = await env.DB.prepare(
    `INSERT INTO plans (id, author_id, title, data, version, item_count, source_id, source_author, source_title, created_at, updated_at)
     SELECT ?, ?, ?, data, 1, item_count, id, ?, title, ?, ? FROM plans WHERE id = ? AND deleted_at IS NULL`
  ).bind(newPlanId, me.id, title, src.author_name, now, now, id).run();
  if (!done.meta.changes) throw notFound();
  return one(env, newPlanId, me, 201);
}
export async function remove(env, me, id) {
  const row = await find(env, id);
  if (row.author_id !== me.id && !me.isAdmin) throw notYours();
  await env.DB.prepare('UPDATE plans SET deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL AND (author_id = ? OR ? = 1)')
    .bind(Date.now(), me.id, id, me.id, me.isAdmin ? 1 : 0).run();
  return one(env, id, me);
}
/** A plan the administrator removed can be brought back only by the administrator. */
export async function restore(env, me, id) {
  const row = await find(env, id);
  if (!me.isAdmin && row.author_id !== me.id) throw notYours();
  if (row.deleted_at === null) return one(env, id, me);
  if (row.deleted_at <= keepAfter()) throw notFound();
  if (!me.isAdmin && row.deleted_by !== me.id) throw new HttpError(403, 'forbidden', '管理者が削除した案です。復元は管理者に頼んでください');
  await env.DB.prepare('UPDATE plans SET deleted_at = NULL, deleted_by = NULL WHERE id = ?').bind(id).run();
  return one(env, id, me);
}
/** Put one plan from a backup file back. Plans that still exist are never touched. */
export async function importOne(env, me, request) {
  if (!me.isAdmin) throw new HttpError(403, 'forbidden', '管理者だけが使えます');
  const { plan: p, data } = await readBody(request);
  const clean = checked(() => {
    if (!p || typeof p !== 'object' || !/^[0-9a-f-]{36}$/.test(p.id) || !/^\d{1,25}$/.test(p.author?.id)) throw new PlanError('バックアップの内容が正しくありません');
    const time = v => Number.isSafeInteger(v) && v > 0 ? v : Date.now();
    return {
      title: cleanTitle(p.title), plan: cleanPlan(data), author: cleanText(p.author.name, 64, '作者名') || '名前なし',
      source: p.source ? [cleanText(p.source.author, 64, '元の作者名'), cleanTitle(p.source.title)] : [null, null],
      created: time(p.createdAt), updated: time(p.updatedAt)
    };
  });
  const [, done] = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO users (id, name, updated_at) VALUES (?, ?, 0)').bind(p.author.id, clean.author),
    env.DB.prepare(`INSERT OR IGNORE INTO plans (id, author_id, title, data, version, item_count, source_author, source_title, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(p.id, p.author.id, clean.title, JSON.stringify(clean.plan),
      Number.isInteger(p.version) && p.version > 0 ? p.version : 1, countItems(clean.plan), ...clean.source, clean.created, clean.updated)
  ]);
  return json({ restored: done.meta.changes === 1 });
}
export async function purge(env) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM plans WHERE deleted_at IS NOT NULL AND deleted_at <= ?').bind(keepAfter()),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now())
  ]);
}
