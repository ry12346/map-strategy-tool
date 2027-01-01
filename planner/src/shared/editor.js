// Editing state of one plan: an immutable document plus undo history. No DOM here, so it is unit tested directly.
import { checkPlacement, buildOccupancy, buildPlaceIndex } from './placement.js';
import { FACILITY } from './facilities.js';
import { LIMITS, emptyPlan, newId } from './plan.js';
import { cellKey } from './map.js';
import { strategicAreas } from './zones.js';

const HISTORY = 200;

export class Editor {
  constructor({ places = [], terrainAt = null } = {}) {
    this.placeIndex = buildPlaceIndex(places);
    this.strategic = strategicAreas(places);
    this.terrainAt = terrainAt;
    this.onChange = () => {};
    this.load({ title: '', plan: emptyPlan() });
  }

  load({ title, plan, readonly = false, dirty = false }) {
    this.doc = { title, ...plan };
    this.saved = dirty ? null : this.doc;
    this.readonly = readonly;
    this.sceneId = plan.scenes[0].id;
    this.selection = new Set();
    this.past = [];
    this.future = [];
    this.batch = null;
    this.changed();
  }
  changed() { this.onChange(); }

  get dirty() { return !this.readonly && this.doc !== this.saved; }
  get scene() { return this.doc.scenes.find(s => s.id === this.sceneId) ?? this.doc.scenes[0]; }
  get sceneIndex() { return this.doc.scenes.indexOf(this.scene); }
  get plan() { const { title, ...plan } = this.doc; return plan; }
  markSaved(doc = this.doc) { this.saved = doc; this.changed(); }

  // ---- history ----
  commit(doc) {
    if (this.readonly || doc === this.doc) return false;
    if (!this.batch) { this.past.push({ doc: this.doc, sceneId: this.sceneId }); this.trim(); this.future = []; }
    this.doc = doc;
    this.keepValid();
    this.changed();
    return true;
  }
  trim() { if (this.past.length > HISTORY) this.past.shift(); }
  keepValid() {
    if (!this.doc.scenes.some(s => s.id === this.sceneId)) this.sceneId = this.doc.scenes[0].id;
    const s = this.scene, ids = new Set([...s.items, ...s.drawings].map(o => o.id));
    for (const id of this.selection) if (!ids.has(id)) this.selection.delete(id);
  }
  /** Everything between begin() and end() becomes one undo step. */
  begin() { if (!this.batch) this.batch = { doc: this.doc, sceneId: this.sceneId }; }
  end() {
    const b = this.batch;
    this.batch = null;
    if (b && b.doc !== this.doc) { this.past.push(b); this.trim(); this.future = []; }
    this.changed();
  }
  cancel() {
    const b = this.batch;
    this.batch = null;
    if (b) { this.doc = b.doc; this.keepValid(); this.changed(); }
  }
  step(from, to) {
    if (this.batch || !from.length || this.readonly) return false;
    const e = from.pop();
    to.push({ doc: this.doc, sceneId: e.sceneId });
    this.doc = e.doc;
    this.sceneId = e.sceneId;
    this.keepValid();
    this.changed();
    return true;
  }
  undo() { return this.step(this.past, this.future); }
  redo() { return this.step(this.future, this.past); }

  setScene(patch) {
    const cur = this.scene;
    return this.commit({ ...this.doc, scenes: this.doc.scenes.map(s => s === cur ? { ...s, ...patch } : s) });
  }

  // ---- facilities ----
  occupancy(skip) {
    if (skip?.size) return buildOccupancy(this.scene.items, skip);
    if (this.occupancyOf !== this.scene.items) { this.occupancyOf = this.scene.items; this.occupancyMap = buildOccupancy(this.scene.items); }
    return this.occupancyMap;
  }
  check(type, x, y, occupied = this.occupancy()) {
    return checkPlacement(FACILITY.get(type), x, y, { occupied, placeIndex: this.placeIndex, terrainAt: this.terrainAt, strategic: this.strategic });
  }
  roomFor(n) {
    const total = this.doc.scenes.reduce((sum, s) => sum + s.items.length, 0);
    if (this.scene.items.length + n > LIMITS.items) return `1つの場面に置ける設備は${LIMITS.items}個までです`;
    if (total + n > LIMITS.itemsTotal) return `全場面の設備の合計は${LIMITS.itemsTotal}個までです`;
    return '';
  }
  place(type, x, y, faction) {
    const res = this.check(type, x, y), full = this.roomFor(1);
    if (full) return { ...res, ok: false, errors: [full] };
    if (!res.ok || this.readonly) return { ...res, ok: false };
    const item = { id: newId(), t: type, x, y, f: faction };
    this.setScene({ items: [...this.scene.items, item] });
    return { ...res, item };
  }
  /** Continuous placement: cells that are taken or cannot be built on are skipped and counted. */
  placeMany(type, cells, faction) {
    const occupied = new Map(this.occupancy()), added = [];
    let skipped = 0;
    for (const [x, y] of cells) {
      const res = this.check(type, x, y, occupied);
      if (!res.ok || res.warnings.length || this.roomFor(added.length + 1)) { skipped++; continue; }
      const item = { id: newId(), t: type, x, y, f: faction };
      added.push(item);
      occupied.set(cellKey(x, y), item);
    }
    if (added.length && !this.readonly) this.setScene({ items: [...this.scene.items, ...added] });
    return { added: added.length, skipped };
  }
  /** Many facilities at once as one undo step, in the given order. What is already taken is left out and counted. */
  addMany(list) {
    const occupied = new Map(this.occupancy()), added = [];
    let skipped = 0, full = 0;
    for (const { t, x, y, f } of this.readonly ? [] : list) {
      const { ok, rect } = this.check(t, x, y, occupied);
      if (!ok) { skipped++; continue; }
      if (this.roomFor(added.length + 1)) { full++; continue; }
      const item = { id: newId(), t, x, y, f };
      added.push(item);
      for (let cy = rect.y0; cy <= rect.y1; cy++) for (let cx = rect.x0; cx <= rect.x1; cx++) occupied.set(cellKey(cx, cy), item);
    }
    if (added.length) this.setScene({ items: [...this.scene.items, ...added] });
    return { added, skipped, full };
  }
  selectedItems() { return this.scene.items.filter(i => this.selection.has(i.id)); }
  selectedDrawings() { return this.scene.drawings.filter(d => this.selection.has(d.id)); }

  /** Result of moving the selection by whole cells; nothing is changed. */
  checkMove(dx, dy) {
    const others = this.occupancy(this.selection);
    return this.selectedItems().map(i => ({ item: i, x: i.x + dx, y: i.y + dy, ...this.check(i.t, i.x + dx, i.y + dy, others) }));
  }
  move(dx, dy) {
    if (!dx && !dy) return { ok: true, errors: [] };
    const errors = [...new Set(this.checkMove(dx, dy).flatMap(r => r.errors))];
    if (errors.length || this.readonly) return { ok: false, errors };
    const sel = this.selection;
    this.setScene({
      items: this.scene.items.map(i => sel.has(i.id) ? { ...i, x: i.x + dx, y: i.y + dy } : i),
      drawings: this.scene.drawings.map(d => sel.has(d.id) ? { ...d, p: d.p.map((v, k) => Math.round((v + (k % 2 ? dy : dx)) * 100) / 100) } : d)
    });
    return { ok: true, errors: [] };
  }
  removeSelected() {
    const sel = new Set(this.selection);
    if (!sel.size) return 0;
    this.setScene({ items: this.scene.items.filter(i => !sel.has(i.id)), drawings: this.scene.drawings.filter(d => !sel.has(d.id)) });
    return sel.size;
  }
  /** patch: {f, n, m}; an empty name or memo removes the field. */
  updateSelected(patch) {
    let changed = false;
    const items = this.scene.items.map(i => {
      if (!this.selection.has(i.id)) return i;
      const next = { ...i, ...patch };
      for (const k of ['n', 'm']) if (!next[k]) delete next[k];
      if (next.f === i.f && next.n === i.n && next.m === i.m) return i;
      changed = true;
      return next;
    });
    return changed && this.setScene({ items });
  }

  // ---- drawings ----
  addDrawing(d) {
    if (this.scene.drawings.length >= LIMITS.drawings) return null;
    const drawing = { id: newId(), ...d, p: d.p.map(v => Math.round(v * 100) / 100) };
    return this.setScene({ drawings: [...this.scene.drawings, drawing] }) ? drawing : null;
  }
  updateDrawings(patch) {
    return this.setScene({ drawings: this.scene.drawings.map(d => this.selection.has(d.id) ? { ...d, ...patch } : d) });
  }

  // ---- plan ----
  setTitle(title) { return title !== this.doc.title && this.commit({ ...this.doc, title }); }
  setRange(type, n) {
    const ranges = { ...this.doc.ranges };
    if (n) ranges[type] = n; else delete ranges[type];
    return (this.doc.ranges[type] ?? null) !== (n || null) && this.commit({ ...this.doc, ranges });
  }

  /** Who owns these castles in this scene; null: nobody. */
  setCastles(ids, side) {
    const castles = { ...this.scene.castles }, before = JSON.stringify(castles);
    for (const id of ids) if (side) castles[id] = side; else delete castles[id];
    return JSON.stringify(castles) !== before && this.setScene({ castles });
  }
  /** A number about the clan (plan.js, CLAN_FIELDS); null removes it. */
  setClan(field, n) {
    const clan = { ...this.doc.clan };
    if (n === null) delete clan[field]; else clan[field] = n;
    return (this.doc.clan?.[field] ?? null) !== n && this.commit({ ...this.doc, clan });
  }

  // ---- scenes ----
  goScene(id) { this.sceneId = id; this.keepValid(); this.changed(); }
  /** A new scene starts as a copy of the current one and is put right after it. */
  addScene(name) {
    if (this.doc.scenes.length >= LIMITS.scenes) return null;
    const cur = this.scene;
    const total = this.doc.scenes.reduce((sum, s) => sum + s.items.length, 0);
    if (total + cur.items.length > LIMITS.itemsTotal) return null;
    const scene = { ...cur, id: newId(), name }, scenes = [...this.doc.scenes];
    scenes.splice(this.sceneIndex + 1, 0, scene);
    if (!this.commit({ ...this.doc, scenes })) return null;
    this.goScene(scene.id);
    return scene;
  }
  renameScene(name) { return name && name !== this.scene.name && this.setScene({ name }); }
  removeScene() {
    if (this.doc.scenes.length < 2) return false;
    const i = this.sceneIndex, scenes = this.doc.scenes.filter((_, k) => k !== i);
    const next = scenes[Math.max(0, i - 1)].id;
    this.commit({ ...this.doc, scenes });
    this.goScene(next);
    return true;
  }
  shiftScene(by) {
    const i = this.sceneIndex, j = i + by, scenes = [...this.doc.scenes];
    if (j < 0 || j >= scenes.length) return false;
    [scenes[i], scenes[j]] = [scenes[j], scenes[i]];
    return this.commit({ ...this.doc, scenes });
  }
}
