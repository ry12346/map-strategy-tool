// Two places to keep plans behind one interface: the shared server, or this browser only (the single-file edition).
import { cleanPlan, cleanTitle, countItems } from '../shared/plan.js';

export class StoreError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

/** Large plans go out compressed: about a tenth of the size. */
async function packed(body) {
  const text = JSON.stringify(body);
  if (text.length < 1500 || !('CompressionStream' in globalThis)) return { type: 'application/json', body: text };
  return { type: 'application/gzip', body: await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer() };
}

export class ServerStore {
  shared = true;
  async call(method, path, body) {
    const send = body && await packed(body);
    let res;
    try {
      res = await fetch(`/api/${path}`, { method, headers: send ? { 'content-type': send.type } : {}, body: send?.body });
    } catch {
      throw new StoreError('offline', '通信できませんでした。電波やネットの接続を確かめてください');
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new StoreError(data?.error?.code ?? 'server', data?.error?.message ?? `通信に失敗しました（${res.status}）`, { plan: data?.error?.plan });
    return data;
  }
  async me() { return (await this.call('GET', 'me')).me; }
  async list() { return (await this.call('GET', 'plans')).plans; }
  async get(id) { return this.call('GET', `plans/${id}`); }
  async create(title, data) { return (await this.call('POST', 'plans', { title, data })).plan; }
  async update(id, title, data, baseVersion) { return (await this.call('PUT', `plans/${id}`, { title, data, baseVersion })).plan; }
  async copy(id, title) { return (await this.call('POST', `plans/${id}/copy`, { title })).plan; }
  async remove(id) { return (await this.call('DELETE', `plans/${id}`)).plan; }
  async deleted() { return (await this.call('GET', 'deleted')).plans; }
  async restore(id) { return (await this.call('POST', `plans/${id}/restore`, {})).plan; }
  async importOne(entry) { return (await this.call('POST', 'import', entry)).restored; }
  async logout() { await this.call('POST', 'logout', {}); }
}

const KEY = 'sakusen:plans', KEEP = 30 * 86400_000, ME = { id: 'local', name: '自分', isAdmin: false };
export class LocalStore {
  shared = false;
  load() {
    try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; }
  }
  store(all) {
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { throw new StoreError('full', 'ブラウザの保存領域がいっぱいです。「ファイルに書き出す」で保存してください'); }
  }
  meta({ data, ...rest }) { return { ...rest, author: { id: ME.id, name: ME.name }, mine: true }; }
  entry(all, id) {
    if (!all[id]) throw new StoreError('not_found', 'この案は見つかりません');
    return all[id];
  }
  add(title, data, source = null) {
    const all = this.load(), id = crypto.randomUUID(), now = Date.now();
    all[id] = { id, title: cleanTitle(title), version: 1, itemCount: countItems(data), createdAt: now, updatedAt: now, source, data };
    this.store(all);
    return this.meta(all[id]);
  }
  async me() { return ME; }
  async list() {
    const all = this.load(), old = Object.values(all).filter(p => p.deletedAt && p.deletedAt < Date.now() - KEEP);
    if (old.length) { for (const p of old) delete all[p.id]; this.store(all); }
    return Object.values(all).filter(p => !p.deletedAt).sort((a, b) => b.updatedAt - a.updatedAt).map(p => this.meta(p));
  }
  async get(id) {
    const p = this.entry(this.load(), id);
    if (p.deletedAt) throw new StoreError('not_found', 'この案は削除されています');
    return { plan: this.meta(p), data: p.data };
  }
  async create(title, data) { return this.add(title, cleanPlan(data)); }
  async update(id, title, data, baseVersion) {
    const all = this.load(), p = this.entry(all, id);
    if (p.deletedAt) throw new StoreError('not_found', 'この案は削除されています');
    if (p.version !== baseVersion) throw new StoreError('conflict', 'この案は別の画面で先に保存されています', { plan: this.meta(p) });
    const clean = cleanPlan(data);
    Object.assign(p, { title: cleanTitle(title), data: clean, itemCount: countItems(clean), version: p.version + 1, updatedAt: Date.now() });
    this.store(all);
    return this.meta(p);
  }
  async copy(id, title) {
    const p = this.entry(this.load(), id);
    return this.add(title ?? p.title, p.data, { author: ME.name, title: p.title });
  }
  async remove(id) { return this.mark(id, { deletedAt: Date.now(), deletedByAuthor: true }); }
  async restore(id) { return this.mark(id, { deletedAt: undefined, deletedByAuthor: undefined }); }
  mark(id, patch) {
    const all = this.load(), p = Object.assign(this.entry(all, id), patch);
    this.store(all);
    return this.meta(p);
  }
  async deleted() { return Object.values(this.load()).filter(p => p.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt).map(p => this.meta(p)); }
}
