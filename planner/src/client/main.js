import placesData from '../../data/pk3-places.json' with { type: 'json' };
import { Editor } from '../shared/editor.js';
import { FACILITIES, FACILITY, FACTIONS, FACTION, MAX_RANGE, effectCells, footprint } from '../shared/facilities.js';
import { inMap, parseCoordinate } from '../shared/map.js';
import { DRAW_COLORS, DRAW_KINDS, LIMITS, PlanError, cleanPlan, cleanTitle, emptyPlan } from '../shared/plan.js';
import { MEMBER_GOAL, castleFacts, castleTotals } from '../shared/castles.js';
import { GATE_GUESS, GATE_PLUS, inArea } from '../shared/zones.js';
import { ask, dialog, download, formatDate, h, icon, pickFile, toast } from './dom.js';
import { attachInput } from './input.js';
import { factLines, memberState, openClan, sumText } from './clan.js';
import { imageIn, openPhoto } from './photo.js';
import { LocalStore, ServerStore } from './stores.js';
import { loadTerrain } from './terrain.js';
import { MapView } from './view.js';

const $ = id => document.getElementById(id);
const store = __LOCAL__ ? new LocalStore() : new ServerStore();
const PREFS = 'sakusen:prefs';
const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS)) ?? {}; } catch { return {}; } })();
const keep = (k, v) => { prefs[k] = v; try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* private mode */ } };

const state = {
  tool: 'select', faction: 'own', color: 0, width: 2, ghosts: [], draft: null, box: null, flash: null, hover: null, cell: null, touchCell: null, overlay: null,
  show: { range: true, names: true, cities: true, gates: true, grid: true, zones: true, ...prefs.show, factions: Object.fromEntries(FACTIONS.map(f => [f.id, true])) },
  get scene() { return editor.scene; }, get ranges() { return editor.doc.ranges; }, get selection() { return editor.selection; },
  warned: item => terrainWarnings(item).length > 0
};
let me = null, plans = [], current = null, terrain = null; // current: server meta of the open plan, or {id: null} before the first save
const editor = new Editor({ places: placesData, terrainAt: (x, y) => terrain?.at(x, y) });
const view = new MapView($('map'), state);
view.areas = editor.strategic;
view.places = placesData.map(p => GATE_PLUS.get(p.name) ? { ...p, taken: p.level + GATE_PLUS.get(p.name) } : p).sort((a, b) => b.level - a.level || a.id - b.id);

const warnCache = new WeakMap();
function terrainWarnings(item) {
  if (!terrain) return [];
  let w = warnCache.get(item);
  if (!w) { w = editor.check(item.t, item.x, item.y, new Map()).warnings; warnCache.set(item, w); }
  return w;
}
const groundNames = (x, y) => [terrain?.at(x, y)?.name, inArea(editor.strategic, x, y) ? '戦略要地' : ''].filter(Boolean);
const planName = p => `${p.mine && store.shared ? '自分' : p.author.name}の案`;
const sourceText = p => p?.source ? `元: ${p.source.author}の案「${p.source.title}」` : '';

// ---------------------------------------------------------------- map feedback
const app = {
  view, editor, state,
  say(text, kind = '') { const el = $('status'); el.textContent = text; el.className = `status ${text ? 'show' : ''} ${kind}`; },
  setTool(tool) {
    state.tool = tool;
    state.ghosts = [];
    state.touchCell = null;
    app.lookAt(null);
    const type = tool.startsWith('place:') ? FACILITY.get(tool.slice(6)) : null;
    app.say(type ? `${type.name}: ${type.drag ? 'クリックかドラッグで置く' : `地図をクリックして置く（${type.anchor === 'top' ? '上のマス' : type.size > 1 ? '中心のマス' : 'そのマス'}を指定）`}`
      : { box: 'ドラッグした範囲の設備を選びます', 'draw:text': '文字を置く場所をクリックしてください', 'draw:area': '塗りたい範囲を囲むようにドラッグしてください' }[tool] ?? (tool.startsWith('draw:') ? '地図の上をドラッグしてください' : ''));
    renderPalette();
    renderTouchBar();
    view.canvas.dataset.tool = tool === 'select' ? 'select' : 'work';
    view.request();
  },
  hover(cell) {
    state.hover = cell;
    if (!state.touchCell) state.ghosts = [];
    const ok = cell && inMap(...cell), place = ok && editor.placeIndex.get(cell[1] * 2000 + cell[0]);
    $('coord').textContent = ok ? `${cell[0]},${cell[1]}` : '--,--';
    $('ground').textContent = ok ? place?.name ?? groundNames(...cell).join('・') : '';
    if (cell && state.tool.startsWith('place:') && !editor.readonly && !state.touchCell) app.ghost(cell);
    else if (ok && state.tool === 'select') {
      const it = editor.occupancy().get(cell[1] * 2000 + cell[0]);
      app.say(it ? [`${FACTION.get(it.f).name}の${FACILITY.get(it.t).name}（${it.x},${it.y}）`, it.n, it.m?.replace(/\n/g, ' ')].filter(Boolean).join('　') : '');
    }
    view.request();
  },
  ghost([x, y]) {
    const type = state.tool.slice(6), check = editor.check(type, x, y), r = check.rect, spec = FACILITY.get(type);
    state.ghosts = [{ type, x, y, faction: state.faction, check, anchor: true }];
    const span = spec.size > 1 ? `占有 ${r.x0}〜${r.x1}, ${r.y0}〜${r.y1}` : '';
    const reason = check.errors[0] ?? check.warnings[0];
    app.say([`${spec.name}　基準 ${x},${y}`, span, reason ? `${check.ok ? '注意: ' : '置けません: '}${reason}` : '置けます'].filter(Boolean).join('　'), check.ok ? (reason ? 'warn' : 'ok') : 'bad');
  },
  async moveBy(dx, dy) {
    if (!await app.allowTerrain(editor.checkMove(dx, dy).map(k => ({ ...k, type: k.item.t })))) return { ok: false, cancelled: true };
    return editor.move(dx, dy);
  },
  /** The cell whose description is shown while nothing is selected. */
  lookAt(cell) {
    state.cell = cell && inMap(...cell) ? cell : null;
    if (current) renderPanel();
    view.request();
  },
  preview(cell) { state.touchCell = cell; app.ghost(cell); renderTouchBar(); view.request(); },
  /** The main castle on ground that normally cannot be built on: only after the person says so. */
  async allowTerrain(checks) {
    const risky = checks.filter(k => k.ok && k.warnings.length && FACILITY.get(k.type).confirmTerrain);
    if (!risky.length) return true;
    return await dialog({
      title: '置けない場所が含まれています',
      body: [...risky.slice(0, 5).map(k => `${k.x},${k.y}: ${k.warnings.join(' ')}`), 'それでも置きますか？'],
      buttons: [{ id: 'no', label: 'やめる' }, { id: 'yes', label: 'このまま置く', kind: 'primary' }]
    }) === 'yes';
  },
  async placeAt([x, y]) {
    const type = state.tool.slice(6);
    if (!await app.allowTerrain([{ type, x, y, ...editor.check(type, x, y) }])) return app.say('置くのをやめました');
    const res = editor.place(type, x, y, state.faction);
    state.touchCell = null;
    state.ghosts = [];
    renderTouchBar();
    if (!res.ok) return app.say(`置けません: ${res.errors[0]}`, 'bad');
    if (!FACILITY.get(state.tool.slice(6)).drag) { editor.selection = new Set([res.item.id]); editor.changed(); }
    app.say(`${FACILITY.get(res.item.t).name}を置きました（${x},${y}）${res.warnings.length ? `　注意: ${res.warnings[0]}` : ''}`, res.warnings.length ? 'warn' : 'ok');
  },
  added(drawing) {
    if (!drawing) return app.say(`書き込みは1つの場面に${LIMITS.drawings}個までです`, 'bad');
    editor.selection = new Set([drawing.id]);
    editor.changed();
  },
  async addText(at) {
    const s = await ask({ title: '文字を書き込む', label: '地図に置く文字', max: LIMITS.text, ok: '置く' });
    if (s) app.added(editor.addDrawing({ k: 'text', p: [at.x, at.y], c: state.color, w: state.width, s }));
  },
  removeSelected() {
    const n = editor.removeSelected();
    if (n) app.say(`${n}個を削除しました（元に戻せます）`, 'ok');
  },
  save
};
function renderTouchBar() {
  $('touchbar').hidden = !state.touchCell;
  $('touch-place').disabled = !state.ghosts[0]?.check.ok;
}

// ---------------------------------------------------------------- plans
const draftKey = id => `sakusen:draft:${me.id}:${id ?? 'new'}`;
const readDraft = id => { try { return JSON.parse(localStorage.getItem(draftKey(id))); } catch { return null; } };
const dropDraft = id => { try { localStorage.removeItem(draftKey(id)); } catch { /* ignore */ } };
let draftTimer = 0;
function writeDraft() {
  clearTimeout(draftTimer);
  draftTimer = 0;
  if (!editor.dirty || !current) return;
  try { localStorage.setItem(draftKey(current.id), JSON.stringify({ title: editor.doc.title, data: editor.plan, baseVersion: current.version ?? 0, at: Date.now() })); } catch { /* storage full: saving still works */ }
}

function showProblem(e) {
  if (e.code === 'login') return loginAgain();
  if (!e.code && !(e instanceof PlanError)) console.error(e);
  toast(e.code || e instanceof PlanError ? e.message : '予期しない問題が起きました。ページを開き直してください', 'bad');
}
async function loginAgain() {
  writeDraft();
  const id = await dialog({
    title: 'もう一度ログインしてください', body: ['ログインの期限（24時間）が切れました。', editor.dirty ? '保存していない変更はこの端末に残してあり、ログイン後に復元できます。' : ''].filter(Boolean),
    buttons: [{ id: 'later', label: 'あとで' }, { id: 'go', label: 'ログインする', kind: 'primary' }]
  });
  if (id === 'go') { leaving = true; location.href = `/auth/login?next=${encodeURIComponent(location.pathname + location.search)}`; }
}
async function refreshList() {
  plans = (await store.list()).sort((a, b) => b.mine - a.mine || a.author.name.localeCompare(b.author.name, 'ja') || b.updatedAt - a.updatedAt);
  renderTabs();
  if (current) renderPanel();
}
/** false when the person decided to stay. */
async function leaveCurrent() {
  if (!editor.dirty) return true;
  const id = await dialog({
    title: '保存していない変更があります', body: [`「${editor.doc.title}」の変更は、まだ自分にしか見えません。`],
    buttons: [{ id: 'stay', label: '編集に戻る' }, { id: 'drop', label: '保存せずに移る', kind: 'danger' }, { id: 'save', label: '保存して移る', kind: 'primary' }]
  });
  if (id === 'save') return save();
  if (id !== 'drop') return false;
  clearTimeout(draftTimer);
  dropDraft(current.id);
  return true;
}
/** Swap the open plan. The map position, zoom and display switches stay exactly as they are. */
function show(meta, plan, { dirty = false, title = meta.title } = {}) {
  current = meta;
  state.touchCell = state.cell = null;
  state.ghosts = [];
  editor.load({ title, plan, readonly: !meta.mine, dirty });
  if (editor.readonly || state.tool === 'box') app.setTool('select'); else renderTouchBar();
  if (state.overlay?.plan.id === meta.id) setOverlay(null);
  if (meta.id) keep('last', meta.id);
  try { history.replaceState(null, '', meta.id && store.shared ? `?plan=${meta.id}` : location.pathname); } catch { /* file:// */ }
  renderTabs();
  $('tabs').querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function openPlan(id, { check = true } = {}) {
  if (id === current?.id && !editor.dirty && check) return refreshAll();
  if (check && !await leaveCurrent()) return false;
  try {
    const [{ plan, data }] = await Promise.all([store.get(id), refreshList()]);
    const draft = plan.mine ? readDraft(id) : null;
    if (draft && await offerDraft(draft)) { show({ ...plan, version: draft.baseVersion }, cleanPlan(draft.data), { dirty: true, title: draft.title }); return true; }
    if (draft) dropDraft(id);
    show(plan, cleanPlan(data));
    return true;
  } catch (e) { showProblem(e); return false; }
}
const offerDraft = async draft => 'yes' === await dialog({
  title: '保存していない変更が残っています', body: [`「${draft.title}」を ${formatDate(draft.at)} に編集した内容が、この端末に残っています。`, '別の画面で今も編集中の場合は、そちらで保存してください。'],
  buttons: [{ id: 'no', label: '破棄する', kind: 'danger' }, { id: 'yes', label: '復元する', kind: 'primary' }]
});
function blank(title = '新しい案') { show({ id: null, title, mine: true, author: { id: me.id, name: me.name }, version: 0, source: null }, emptyPlan()); }
async function newPlan() {
  if (!await leaveCurrent()) return;
  const title = await ask({ title: '新しい案を作る', label: '案の名前', value: '', max: LIMITS.title, ok: '作る' });
  if (title === null) return;
  blank(cleanTitle(title || '新しい案'));
  editor.saved = null; // a plan that exists only here counts as unsaved
  editor.changed();
}
let saving = null;
function save() {
  document.activeElement?.blur?.(); // takes over a name that is still being typed
  saving ??= doSave().finally(() => { saving = null; renderToolbar(); });
  renderToolbar();
  return saving;
}
async function doSave({ force = false } = {}) {
  if (editor.readonly || !editor.dirty) return true;
  const doc = editor.doc, { title, ...data } = doc, was = current;
  try {
    const plan = was.id ? await store.update(was.id, title, data, force ? force : was.version) : await store.create(title, data);
    dropDraft(was.id);
    if (current !== was) return true;
    current = plan;
    editor.markSaved(doc);
    if (editor.dirty) writeDraft(); // edited again while it was being sent
    keep('last', plan.id);
    try { if (store.shared) history.replaceState(null, '', `?plan=${plan.id}`); } catch { /* file:// */ }
    await refreshList().catch(() => {});
    toast(store.shared ? '保存しました。全員に公開されています' : '保存しました（このパソコンのブラウザに保存）', 'good');
    return true;
  } catch (e) {
    if (e.code === 'conflict') return resolveConflict(e.plan);
    if (e.code === 'not_found') {
      const id = await dialog({ title: 'この案は削除されています', body: ['別の画面か管理者が、この案を削除しました。今の内容は新しい案として残せます。'], buttons: [{ id: 'no', label: 'あとで決める' }, { id: 'new', label: '新しい案として保存', kind: 'primary' }] });
      return id === 'new' ? saveAsNew() : false;
    }
    showProblem(e);
    return false;
  }
}
async function resolveConflict(latest) {
  const id = await dialog({
    title: '別の画面で先に保存されています', wide: true,
    body: [`この案は、あなたが開いたあとに別の画面で保存されました（${formatDate(latest.updatedAt)}）。黙って上書きはしていません。`, 'どうするか選んでください。'],
    buttons: [{ id: 'stay', label: '編集に戻る' }, { id: 'theirs', label: '先に保存された内容を開く', kind: 'danger' }, { id: 'mine', label: 'この内容で上書きする', kind: 'danger' }, { id: 'new', label: '別の案として保存', kind: 'primary' }]
  });
  if (id === 'new') return saveAsNew();
  if (id === 'mine') return doSave({ force: latest.version });
  if (id === 'theirs') { dropDraft(current.id); await openPlan(current.id, { check: false }); }
  return false;
}
async function saveAsNew() {
  const was = current;
  current = { ...current, id: null, version: 0, source: null };
  editor.saved = null;
  const ok = await doSave();
  if (ok) dropDraft(was.id); else current = was;
  return ok;
}
async function copyPlan(plan) {
  if (!await leaveCurrent()) return;
  try {
    const copy = await store.copy(plan.id, plan.title);
    if (await openPlan(copy.id, { check: false })) toast('コピーして自分の案を作りました。元の案には影響しません', 'good');
  } catch (e) { showProblem(e); }
}
async function deletePlan(plan) {
  const other = !plan.mine;
  const id = await dialog({
    title: '案を削除しますか？', body: [`${planName(plan)}「${plan.title}」を全員の画面から消します。`, `30日間は「削除した案」から復元できます。${other ? '管理者が削除した案を復元できるのは管理者だけです。' : ''}`],
    buttons: [{ id: 'no', label: 'やめる' }, { id: 'yes', label: '削除する', kind: 'danger' }]
  });
  if (id !== 'yes') return false;
  try {
    await store.remove(plan.id);
    dropDraft(plan.id);
    await refreshList();
    if (current?.id === plan.id) { editor.markSaved(); await openFirst(); }
    toast('削除しました');
    return true;
  } catch (e) { showProblem(e); return false; }
}
async function openFirst() {
  const first = plans.find(p => p.mine) ?? plans[0];
  if (!first || !await openPlan(first.id, { check: false })) blank();
}
async function refreshAll() {
  $('refresh').classList.add('busy');
  try {
    await refreshList();
    const latest = plans.find(p => p.id === current?.id);
    if (current?.id && !latest) toast('開いている案は削除されています。今の表示は残しています', 'bad');
    else if (latest && latest.version !== current.version) {
      if (editor.dirty) toast('この案は別の画面で保存されています。保存するときにどちらを残すか選べます', 'bad');
      else { const { plan, data } = await store.get(latest.id), scene = editor.sceneIndex; show(plan, cleanPlan(data)); editor.goScene(editor.doc.scenes[Math.min(scene, editor.doc.scenes.length - 1)].id); toast(`「${plan.title}」を最新の内容にしました`, 'good'); }
    } else toast('最新の一覧です');
    if (state.overlay) await setOverlay(state.overlay.plan.id, state.overlay.index);
  } catch (e) { showProblem(e); } finally { $('refresh').classList.remove('busy'); }
}
async function setOverlay(id, index = 0) {
  state.overlay = null;
  if (id) try {
    const { plan, data } = await store.get(id), doc = cleanPlan(data);
    index = Math.min(index, doc.scenes.length - 1);
    state.overlay = { plan, doc, index, scene: doc.scenes[index], ranges: doc.ranges };
  } catch (e) { showProblem(e); }
  renderPanel(true);
  view.request();
}

// ---------------------------------------------------------------- top bars
function renderTabs() {
  const tab = p => h('button', { type: 'button', class: 'tab', role: 'tab', 'aria-selected': String(p.id === current?.id), title: `${planName(p)}「${p.title}」${sourceText(p) ? `\n${sourceText(p)}` : ''}`, onclick: () => p.id !== current?.id && openPlan(p.id) },
    h('small', {}, planName(p)), h('b', {}, p.id === current?.id && !editor.readonly ? editor.doc.title || '無題の案' : p.title), p.id === current?.id && editor.dirty ? h('i', { class: 'dot', title: '未保存の変更あり' }) : null);
  const list = current && !current.id ? [current, ...plans] : plans;
  $('tabs').replaceChildren(...list.map(tab));
}
function renderToolbar() {
  const ro = editor.readonly, title = $('title');
  title.hidden = ro;
  $('title-ro').hidden = !ro;
  if (document.activeElement !== title) title.value = editor.doc.title;
  $('title-ro').textContent = editor.doc.title;
  $('source').textContent = sourceText(current);
  $('source').hidden = !current?.source;
  $('undo').disabled = ro || !editor.past.length;
  $('redo').disabled = ro || !editor.future.length;
  $('save').hidden = ro;
  $('save').disabled = !editor.dirty || !!saving;
  $('save-label').textContent = saving ? '保存中…' : editor.dirty || !current?.id ? '保存' : '保存済み';
  $('readonly').hidden = !ro;
  if (ro) $('readonly-text').textContent = `${planName(current)}を見ています（編集できません）`;
  document.body.classList.toggle('is-readonly', ro);
}
function renderPalette() {
  sink = paletteLive = [];
  const tool = (id, label, sign, extra = {}) => h('button', { type: 'button', class: `tool ${extra.class ?? ''}`, 'aria-pressed': String(state.tool === id), 'data-tool': id, title: extra.title ?? label, onclick: () => app.setTool(state.tool === id && id !== 'select' ? 'select' : id) }, sign, h('span', {}, label));
  const color = FACTION.get(state.faction).color, drawing = state.tool.startsWith('draw:');
  $('palette').replaceChildren(
    h('div', { class: 'tools two' }, tool('select', '選択・移動', icon('cursor')), tool('box', '範囲選択', icon('box'))),
    h('div', { class: 'edit-only group' }, h('h3', {}, '勢力'),
      h('div', { class: 'factions', role: 'group', 'aria-label': '置く設備の勢力' }, FACTIONS.map(f => h('button', { type: 'button', 'aria-pressed': String(state.faction === f.id), style: { '--c': f.color }, onclick: () => { state.faction = f.id; renderPalette(); } }, f.name)))),
    ...[['設備', false], ['一門設備', true]].map(([label, clan]) => h('div', { class: 'edit-only group' }, h('h3', {}, label),
      h('div', { class: 'tools two' }, FACILITIES.filter(f => !!f.clan === clan).map(f => tool(`place:${f.id}`, f.name, h('i', { class: `glyph s${f.size}`, style: { '--c': color } }, f.glyph), { title: `${f.name}（${f.size}x${f.size}）` }))))),
    h('div', { class: 'edit-only group' }, h('button', { type: 'button', class: 'tool wide', id: 'from-photo', onclick: () => placeFromPhoto() }, icon('photo'), h('span', {}, '画像からまとめて配置'))),
    h('div', { class: 'edit-only group' }, h('h3', {}, '書き込み'),
      h('div', { class: 'tools two' }, [['arrow', '矢印'], ['line', '直線'], ['free', '自由線'], ['area', '範囲塗り'], ['text', '文字']].map(([k, l]) => tool(`draw:${k}`, l, icon(k)))),
      drawing ? pens(() => state.color, () => state.width, c => { state.color = c; refreshPens(); }, w => { state.width = w; refreshPens(); }) : null));
  refreshPens();
}
async function placeFromPhoto(file = null) {
  if (editor.readonly || !terrain || document.querySelector('dialog[open]')) return;
  app.setTool('select');
  const list = await openPhoto({ file, places: view.places, editor, terrain });
  if (!list?.length) return;
  const { added, skipped, full } = editor.addMany(list);
  if (!added.length) return toast('置ける設備がありませんでした', 'bad');
  editor.selection = new Set(added.map(i => i.id));
  editor.changed();
  view.goTo(added.reduce((s, i) => s + i.x, 0) / added.length, added.reduce((s, i) => s + i.y, 0) / added.length, 5);
  toast(`${added.length}個を置きました（元に戻せます）${skipped ? `。重なる${skipped}個は置いていません` : ''}${full ? `。上限のため${full}個は置いていません` : ''}`, full ? 'bad' : 'good');
}
window.addEventListener('paste', e => {
  const file = imageIn(e.clipboardData);
  if (file && current && !document.querySelector('dialog[open]')) { e.preventDefault(); placeFromPhoto(file); }
});
function refreshPens() { for (const f of paletteLive) f(); }
function pens(color, width, onColor, onWidth) {
  return h('div', { class: 'pens' },
    choices('swatches', '色', DRAW_COLORS.map((c, i) => ({ color: c, aria: ['黄', '赤', '青', '緑', '白', '黒'][i] })), false, i => i === color(), onColor),
    choices('segmented', '太さ・大きさ', ['小', '中', '大'].map(text => ({ text })), false, i => i + 1 === width(), i => onWidth(i + 1)));
}

// ---------------------------------------------------------------- right panel
// The panel is rebuilt only when its make-up changes. Values are refreshed in place by `live`, so a field never
// disappears under the pointer or the keyboard while something else is being saved into the plan.
let panelKey = '', overlayKey = '', live = [], paletteLive = [], sink = live;
function renderPanel(force = false) {
  const items = editor.selectedItems(), drawings = editor.selectedDrawings();
  const key = JSON.stringify([current?.id, editor.readonly, items.map(i => i.id), drawings.map(d => d.id), state.cell]);
  if (force || key !== panelKey) {
    if ($('panel-body').contains(document.activeElement)) document.activeElement.blur(); // finishes the edit before its field goes away
    panelKey = key;
    sink = live = [];
    $('panel-body').replaceChildren(selectionSection(items, drawings), clanSection(), rangeSection(), showSection(), h('section'));
    overlayKey = '';
  }
  // on its own, so that a refreshed list of plans does not disturb a field that is being typed in
  const o = JSON.stringify([current?.id, state.overlay && [state.overlay.plan.id, state.overlay.index], plans.map(p => p.id + p.version)]);
  if (o !== overlayKey) { overlayKey = o; $('panel-body').lastChild.replaceWith(overlaySection()); }
  for (const f of live) f();
}
/** Text field that changes the plan while typing; the whole visit to the field is one undo step. */
function typed(el, get, set) {
  el.addEventListener('focus', () => editor.begin());
  el.addEventListener('input', () => set(el.value));
  el.addEventListener('blur', () => { set(el.value.trim()); editor.end(); });
  if (el.tagName === 'INPUT') el.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); el.blur(); } });
  live.push(() => { if (document.activeElement !== el) el.value = get(); });
  return el;
}
function choices(cls, label, options, disabled, isOn, pick) {
  const buttons = options.map((o, i) => h('button', { type: 'button', disabled, style: o.color ? { '--c': o.color } : {}, 'aria-label': o.aria, onclick: () => pick(i) }, o.text ?? ''));
  sink.push(() => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(isOn(i)))));
  return h('div', { class: cls, role: 'group', 'aria-label': label }, buttons);
}
function selectionSection(items, drawings) {
  const ro = editor.readonly, n = items.length + drawings.length, del = ro ? null : h('button', { type: 'button', class: 'btn danger', onclick: app.removeSelected }, icon('trash'), n > 1 ? `${n}個を削除` : '削除');
  if (!n && state.cell) return cellSection(...state.cell);
  if (!n) return h('section', {}, h('h3', {}, '選んだもの'), h('p', { class: 'note' }, `${ro ? '設備を選ぶと、名前とメモを見られます。' : '設備を選ぶと、名前・メモ・勢力を変えられます。Shiftを押しながらドラッグすると、まとめて選べます。'}城や何もないマスを押すと、その場所の説明を見られます。`));
  const faction = () => choices('segmented colored', '勢力', FACTIONS.map(f => ({ text: f.name, color: f.color })), ro, i => editor.selectedItems().every(x => x.f === FACTIONS[i].id), i => editor.updateSelected({ f: FACTIONS[i].id }));
  if (items.length === 1 && !drawings.length) {
    const spec = FACILITY.get(items[0].t), item = () => editor.selectedItems()[0] ?? items[0], place = h('dd'), range = h('dd'), warn = h('p', { class: 'note bad' });
    const coord = h('input', { type: 'text', class: 'field', id: 'item-coord', inputmode: 'numeric', disabled: ro, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }, onchange: async e => {
      const c = parseCoordinate(e.target.value), it = item(), m = c && await app.moveBy(c[0] - it.x, c[1] - it.y);
      if (m?.ok) return view.goTo(c[0] + 0.5, c[1] + 0.5);
      e.target.value = `${it.x},${it.y}`;
      if (m?.cancelled) return app.say('移動をやめました');
      app.say(c ? `移動できません: ${m.errors[0]}` : '座標は「1000,1500」の形で入力してください', 'bad');
    } });
    live.push(() => {
      const it = item(), r = footprint(spec, it.x, it.y), eff = effectCells(spec, editor.doc.ranges), w = terrainWarnings(it);
      if (document.activeElement !== coord) coord.value = `${it.x},${it.y}`;
      place.textContent = spec.size === 1 ? '1マス' : `x ${r.x0}〜${r.x1}、y ${r.y0}〜${r.y1}`;
      range.textContent = spec.range.status === 'none' ? 'なし' : spec.range.status === 'confirmed' ? `周囲${eff}マス` : eff ? `周囲${eff}マス（仮の値・未確認）` : '未確認';
      warn.textContent = w.join(' ');
      warn.hidden = !w.length;
    });
    return h('section', {}, h('h3', {}, `${spec.name}（${spec.size}x${spec.size}）`),
      h('label', { class: 'stack', for: 'item-name' }, '名前', typed(h('input', { type: 'text', class: 'field', id: 'item-name', maxlength: LIMITS.name, disabled: ro, placeholder: ro ? 'なし' : '例: 太郎の本城' }), () => item().n ?? '', v => editor.updateSelected({ n: v }))),
      h('label', { class: 'stack', for: 'item-memo' }, 'メモ', typed(h('textarea', { class: 'field', id: 'item-memo', rows: 3, maxlength: LIMITS.memo, disabled: ro }), () => item().m ?? '', v => editor.updateSelected({ m: v }))),
      faction(),
      h('label', { class: 'stack', for: 'item-coord' }, `座標（${spec.size === 1 ? 'そのマス' : spec.anchor === 'top' ? '上のマス' : '中心のマス'}）`, coord),
      h('dl', {}, h('dt', {}, '占有'), place, h('dt', {}, '効果範囲'), range, spec.vision ? [h('dt', {}, '視界'), h('dd', {}, `周囲${spec.vision}マス`)] : null),
      spec.about ? h('p', { class: 'note' }, spec.about) : null, warn, del);
  }
  if (!items.length) {
    const d = drawings[0], now = () => editor.selectedDrawings()[0] ?? d;
    return h('section', {}, h('h3', {}, drawings.length > 1 ? `書き込み ${drawings.length}個` : `書き込み（${DRAW_KINDS[d.k]}）`),
      d.k === 'text' && drawings.length === 1 ? h('label', { class: 'stack', for: 'draw-text' }, '文字', typed(h('input', { type: 'text', class: 'field', id: 'draw-text', maxlength: LIMITS.text, disabled: ro }), () => now().s, s => s.trim() && s !== now().s && editor.updateDrawings({ s }))) : null,
      ro ? null : pens(() => now().c, () => now().w, c => editor.updateDrawings({ c }), w => editor.updateDrawings({ w })), del);
  }
  const counts = new Map();
  for (const i of items) counts.set(i.t, (counts.get(i.t) ?? 0) + 1);
  return h('section', {}, h('h3', {}, `${n}個を選択中`), h('p', { class: 'note' }, [...counts].map(([t, c]) => `${FACILITY.get(t).name} ${c}`).concat(drawings.length ? [`書き込み ${drawings.length}`] : []).join('、')), faction(), del);
}
/** What the game says about a place, for a cell or castle that was pressed. */
function cellSection(x, y) {
  const place = view.places.find(p => x >= p.xmin && x <= p.xmax && y >= p.ymin && y <= p.ymax), ground = terrain?.at(x, y);
  if (place) return placeSection(place);
  const about = [...(ground?.about ?? (ground?.rule === 'normal' ? [] : ['基本的に建設できません。'])), ground?.estimated ? 'ここが戦争地帯かどうかは、ゲームの画面からの推定です。' : '', inArea(editor.strategic, x, y) ? '戦略要地には遷城できません。' : ''];
  return h('section', { id: 'cell-info' }, h('h3', {}, `${groundNames(x, y).join('・')}（${x},${y}）`), about.filter(Boolean).map(t => h('p', { class: 'note' }, t)),
    about.some(Boolean) ? null : h('p', { class: 'note' }, '設備を置ける普通の土地です。'));
}
/** A castle or gate of the game: its numbers, and who owns it in this scene. */
function placeSection(place) {
  const gate = place.kind === 'gate', sides = [null, ...FACTIONS.map(f => f.id)], owner = () => editor.scene.castles?.[place.id] ?? null;
  return h('section', { id: 'cell-info' }, h('h3', {}, `${place.name}（${place.cx},${place.cy}）`), h('p', { class: 'note' }, `${gate ? '関所など' : '城'}　Lv.${place.level}　${place.province.replace('|', '・')}`),
    h('span', { class: 'note' }, 'この場面の持ち主'), choices('segmented colored', 'この場面の持ち主', [{ text: 'なし', color: 'var(--accent)' }, ...FACTIONS.map(f => ({ text: f.name, color: f.color }))], editor.readonly, i => owner() === sides[i], i => editor.setCastles([place.id], sides[i])),
    place.taken ? h('p', { class: 'note' }, `占領するとLv.${place.taken}になり、耐久度が最大まで回復します。敵に取り返されると、元のレベルに下がります。「→」の右が、占領した後の数字です。${GATE_GUESS.has(place.name) ? 'ゲームに「関所昇格」と出ていることからの推定です。' : ''}`)
      : gate && !GATE_PLUS.has(place.name) ? h('p', { class: 'note' }, '出生地方の関所などは、占領するとレベルが2上がります。この関所が当てはまるかは未確認です。') : null,
    h('dl', {}, factLines(castleFacts(place)).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
}
function clanSection() {
  const count = h('dd'), resource = h('dd'), treasury = h('dd'), members = h('dd');
  live.push(() => {
    const t = castleTotals(editor.scene.castles, view.places), m = memberState(editor.doc.clan, t);
    count.textContent = sumText(t);
    resource.textContent = `+${t.resource.toLocaleString('ja-JP')}/時間`;
    treasury.textContent = `+${(t.treasury + (editor.doc.clan?.treasury ?? 0)).toLocaleString('ja-JP')}/時間`;
    members.textContent = m ? `${m.total} / ${MEMBER_GOAL}${m.left ? `（あと${m.left}）` : ''}` : `城の分 +${t.members}`;
  });
  return h('section', { id: 'clan' }, h('h3', {}, '自軍の城と一門'), h('dl', {}, h('dt', {}, '持っている所'), count, h('dt', {}, '資源'), resource, h('dt', {}, '一門蔵入金'), treasury, h('dt', {}, 'メンバー上限'), members),
    h('button', { type: 'button', class: 'btn', id: 'open-clan', onclick: () => openClan({ editor, places: view.places, goTo: p => { view.goTo(p.cx + 0.5, p.cy + 0.5, 5); app.lookAt([p.cx, p.cy]); } }) }, icon('castle'), '城を選ぶ・計算する'));
}
function rangeSection() {
  return h('section', {}, h('h3', {}, '未確認の効果範囲'), h('p', { class: 'note' }, 'ゲームで確認できていない範囲です。設備の外側へ何マスかを入れると、仮の範囲を破線で表示します。'),
    FACILITIES.filter(f => f.range.status === 'unconfirmed').map(f => h('label', { class: 'row', for: `range-${f.id}` }, h('span', {}, f.name),
      h('span', { class: 'unit' }, rangeField(f), 'マス'))));
}
function rangeField(f) {
  const el = h('input', { type: 'number', class: 'field small', id: `range-${f.id}`, min: 0, max: MAX_RANGE, step: 1, inputmode: 'numeric', placeholder: '未確認', disabled: editor.readonly, onchange: e => {
        const n = Number(e.target.value || 0);
        if (Number.isInteger(n) && n >= 0 && n <= MAX_RANGE) editor.setRange(f.id, n);
        else { e.target.value = editor.doc.ranges[f.id] ?? ''; app.say(`0〜${MAX_RANGE}の整数で入力してください`, 'bad'); }
      } });
  live.push(() => { if (document.activeElement !== el) el.value = editor.doc.ranges[f.id] ?? ''; });
  return el;
}
function showSection() {
  const toggle = (label, get, set, color) => h('label', { class: 'check', style: color ? { '--c': color } : {} }, h('input', { type: 'checkbox', checked: get(), onchange: e => { set(e.target.checked); const { factions, ...rest } = state.show; keep('show', rest); view.request(); } }), label);
  const s = state.show, flag = (k, l) => toggle(l, () => s[k], v => { s[k] = v; });
  return h('section', {}, h('h3', {}, '表示'),
    h('div', { class: 'checks' }, FACTIONS.map(f => toggle(f.name, () => s.factions[f.id], v => { s.factions[f.id] = v; editor.selection = new Set(editor.selectedItems().filter(i => s.factions[i.f]).map(i => i.id)); editor.changed(); }, f.color))),
    h('div', { class: 'checks' }, flag('range', '効果範囲'), flag('names', '設備の名前'), flag('cities', '城の名前'), flag('gates', '関所の名前'), flag('grid', 'マス目'), flag('zones', '戦略要地')));
}
function overlaySection() {
  const o = state.overlay, others = plans.filter(p => p.id !== current?.id);
  return h('section', {}, h('h3', {}, '他の案を重ねる'),
    h('select', { class: 'field', 'aria-label': '重ねる案', id: 'overlay-plan', onchange: e => setOverlay(e.target.value) },
      h('option', { value: '' }, others.length ? '重ねない' : '重ねられる案がありません'), others.map(p => h('option', { value: p.id, selected: p.id === o?.plan.id }, `${planName(p)}「${p.title}」`))),
    o && o.doc.scenes.length > 1 ? h('select', { class: 'field', 'aria-label': '重ねる場面', onchange: e => setOverlay(o.plan.id, Number(e.target.value)) }, o.doc.scenes.map((s, i) => h('option', { value: i, selected: i === o.index }, s.name))) : null,
    o ? h('p', { class: 'note' }, '重ねた案は半透明・破線で表示しています。') : null);
}

// ---------------------------------------------------------------- scenes
function renderScenes() {
  const ro = editor.readonly;
  $('scenes').replaceChildren(
    ...editor.doc.scenes.map(s => h('button', { type: 'button', class: 'scene', role: 'tab', 'aria-selected': String(s === editor.scene), onclick: () => s === editor.scene ? !ro && sceneMenu() : (app.setTool(ro ? 'select' : state.tool), editor.goScene(s.id)), title: s === editor.scene && !ro ? '押すと名前の変更や並べ替えができます' : '' }, s.name, s === editor.scene && !ro ? icon('more') : null)),
    ro ? '' : h('button', { type: 'button', class: 'scene add', id: 'add-scene', onclick: addScene, disabled: editor.doc.scenes.length >= LIMITS.scenes }, icon('plus'), '場面を追加'));
}
async function addScene() {
  const days = editor.doc.scenes.map(s => s.name.match(/^(\d+)日目$/)?.[1]).filter(Boolean).map(Number);
  const name = await ask({ title: '場面を追加', label: '今の場面の配置を引き継いだ、新しい場面を作ります。', value: `${Math.max(0, ...days) + 1}日目`, max: LIMITS.sceneName, ok: '追加' });
  if (name && !editor.addScene(name)) toast('場面か設備の数が上限に達しています', 'bad');
}
async function sceneMenu() {
  const input = h('input', { type: 'text', class: 'field', id: 'scene-name', maxlength: LIMITS.sceneName, value: editor.scene.name }), i = editor.sceneIndex, n = editor.doc.scenes.length;
  const id = await dialog({
    title: '場面の設定', body: [h('label', { class: 'stack', for: 'scene-name' }, '場面の名前', input)],
    buttons: [n > 1 ? { id: 'del', label: 'この場面を削除', kind: 'danger' } : null, i > 0 ? { id: 'left', label: '左へ移す' } : null, i < n - 1 ? { id: 'right', label: '右へ移す' } : null, { id: 'ok', label: '決定', kind: 'primary' }].filter(Boolean)
  });
  if (!id) return;
  editor.begin();
  editor.renameScene(input.value.trim());
  if (id === 'del') { editor.removeScene(); app.say('場面を削除しました（元に戻せます）', 'ok'); }
  if (id === 'left') editor.shiftScene(-1);
  if (id === 'right') editor.shiftScene(1);
  editor.end();
}

// ---------------------------------------------------------------- list, trash, menu
async function openList() {
  try { await refreshList(); } catch (e) { return showProblem(e); }
  const box = h('div', { class: 'plan-list' }), search = h('input', { type: 'search', class: 'field', placeholder: '作者名・案の名前で探す', 'aria-label': '作者名・案の名前で探す' });
  let close = () => {};
  const row = p => h('div', { class: 'plan-row' },
    h('button', { type: 'button', class: 'plan-open', onclick: () => { close(null); openPlan(p.id); } }, h('b', {}, p.title), h('small', {}, `${planName(p)}　設備${p.itemCount}　${formatDate(p.updatedAt)} 保存`), p.source ? h('small', {}, sourceText(p)) : null),
    h('button', { type: 'button', class: 'btn small', onclick: () => { close(null); copyPlan(p); } }, p.mine ? '複製' : 'コピー'),
    p.mine || me.isAdmin ? h('button', { type: 'button', class: 'btn small danger', onclick: async () => { if (await deletePlan(p)) fill(); } }, '削除') : null);
  const fold = s => s.normalize('NFKC').toLowerCase();
  function fill() {
    const words = fold(search.value).split(/\s+/).filter(Boolean), hit = plans.filter(p => words.every(w => fold(`${p.author.name} ${planName(p)} ${p.title}`).includes(w)));
    box.replaceChildren(...(hit.length ? hit.map(row) : [h('p', { class: 'note' }, plans.length ? '見つかりません。' : '保存された案はまだありません。')]));
  }
  search.addEventListener('input', fill);
  fill();
  await dialog({ title: '案の一覧', wide: true, body: [search, box, h('button', { type: 'button', class: 'btn', onclick: () => { close(null); openTrash(); } }, '削除した案を見る')], buttons: [], onOpen: (_, c) => { close = c; search.focus(); } });
}
async function openTrash() {
  let list;
  try { list = await store.deleted(); } catch (e) { return showProblem(e); }
  const box = h('div', { class: 'plan-list' });
  const row = p => h('div', { class: 'plan-row' }, h('div', { class: 'plan-open' }, h('b', {}, p.title), h('small', {}, `${planName(p)}　${formatDate(p.deletedAt)} に削除${p.deletedByAuthor ? '' : '（管理者）'}　あと${Math.max(1, Math.ceil((p.deletedAt + 30 * 86400_000 - Date.now()) / 86400_000))}日`)),
    h('button', { type: 'button', class: 'btn small', onclick: async () => { try { await store.restore(p.id); list = list.filter(x => x !== p); fill(); await refreshList(); toast('復元しました', 'good'); } catch (e) { showProblem(e); } } }, '復元'));
  const fill = () => box.replaceChildren(...(list.length ? list.map(row) : [h('p', { class: 'note' }, '復元できる案はありません。')]));
  fill();
  await dialog({ title: '削除した案（30日間）', wide: true, body: [box], buttons: [] });
}
async function openMenu() {
  const items = [
    current?.id && { id: 'copy', label: editor.readonly ? 'コピーして自分の案を作る' : 'この案を複製' },
    current?.id && store.shared && { id: 'link', label: 'この案のリンクをコピー' },
    { id: 'png', label: '画像（PNG）: 今の表示範囲' }, { id: 'png-all', label: '画像（PNG）: マップ全体' },
    { id: 'export', label: 'ファイルに書き出す' }, { id: 'import', label: 'ファイルから読み込む' },
    { id: 'trash', label: '削除した案' },
    me.isAdmin && { id: 'backup', label: '【管理者】全員の案をバックアップ' }, me.isAdmin && { id: 'restore', label: '【管理者】バックアップから戻す' },
    { id: 'help', label: '使い方' },
    current?.id && (current.mine || me.isAdmin) && { id: 'delete', label: 'この案を削除', kind: 'danger' },
    store.shared && { id: 'logout', label: 'ログアウト' }
  ].filter(Boolean);
  let close;
  const id = await dialog({ title: 'メニュー', body: [h('div', { class: 'menu' }, items.map(i => h('button', { type: 'button', class: `btn ${i.kind ?? ''}`, 'data-id': i.id, onclick: () => close(i.id) }, i.label)))], onOpen: (_, c) => { close = c; } });
  await ({
    copy: () => copyPlan(current), link: copyLink, png: () => savePng(false), 'png-all': () => savePng(true), export: exportFile, import: importFile,
    trash: openTrash, backup, restore: restoreBackup, help, delete: () => deletePlan(current), logout
  })[id]?.();
}
async function copyLink() {
  const url = `${location.origin}/?plan=${current.id}`;
  try { await navigator.clipboard.writeText(url); toast('リンクをコピーしました。開けるのはサーバーのメンバーだけです', 'good'); } catch { await dialog({ title: 'この案のリンク', body: [h('input', { class: 'field', value: url, readonly: true, 'aria-label': 'リンク' })], buttons: [{ id: 'ok', label: '閉じる' }] }); }
}
async function savePng(whole) {
  try {
    const caption = [`${current.mine && !store.shared ? '' : `${current.author.name}の案`}「${editor.doc.title}」`, editor.scene.name, sourceText(current), formatDate(Date.now())].filter(Boolean).join('　');
    download(await view.exportImage({ whole, caption }), `${editor.doc.title}_${editor.scene.name}.png`);
    toast('画像を保存しました', 'good');
  } catch { toast('画像を作れませんでした。表示範囲を狭くしてやり直してください', 'bad'); }
}
function exportFile() { download(new Blob([JSON.stringify({ kind: 'sakusen-plan', title: editor.doc.title, data: editor.plan })], { type: 'application/json' }), `${editor.doc.title}.json`); }
async function readJson() {
  const file = await pickFile('.json,application/json');
  if (!file) return null;
  try { return JSON.parse(await file.text()); } catch { toast('このファイルは読み込めません', 'bad'); return null; }
}
async function importFile() {
  const raw = await readJson();
  if (!raw) return;
  try {
    if (raw.kind !== 'sakusen-plan') throw new PlanError('「ファイルに書き出す」で作ったファイルを選んでください');
    const plan = cleanPlan(raw.data), title = cleanTitle(raw.title);
    if (!await leaveCurrent()) return;
    blank(title);
    editor.load({ title, plan, dirty: true });
    toast('読み込みました。保存すると自分の案になります', 'good');
  } catch (e) { showProblem(e); }
}
async function backup() {
  try {
    await refreshList();
    const out = [];
    for (const p of plans) { toast(`バックアップ中 ${out.length + 1}/${plans.length}`); out.push(await store.get(p.id)); }
    download(new Blob([JSON.stringify({ kind: 'sakusen-backup', at: new Date().toISOString(), plans: out })], { type: 'application/json' }), `backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast(`${out.length}件をバックアップしました（削除した案は含みません）`, 'good');
  } catch (e) { showProblem(e); }
}
async function restoreBackup() {
  const raw = await readJson();
  if (!raw) return;
  if (raw.kind !== 'sakusen-backup' || !Array.isArray(raw.plans)) return toast('バックアップのファイルではありません', 'bad');
  const ok = await dialog({ title: 'バックアップから戻しますか？', body: [`${raw.plans.length}件のうち、今は存在しない案だけを戻します。残っている案は変更しません。`], buttons: [{ id: 'no', label: 'やめる' }, { id: 'yes', label: '戻す', kind: 'primary' }] });
  if (ok !== 'yes') return;
  let n = 0;
  try { for (const [i, p] of raw.plans.entries()) { toast(`復元中 ${i + 1}/${raw.plans.length}`); if (await store.importOne(p)) n++; } await refreshList(); toast(`${n}件を戻しました`, 'good'); } catch (e) { showProblem(e); }
}
async function logout() {
  if (!await leaveCurrent()) return;
  try { await store.logout(); leaving = true; location.href = '/'; } catch (e) { showProblem(e); }
}
function help() {
  const li = (...t) => h('ul', {}, t.map(x => h('li', {}, x)));
  return dialog({
    title: '使い方', wide: true, buttons: [{ id: 'ok', label: '閉じる', kind: 'primary' }], body: [
      h('h3', {}, '地図'), li('ドラッグで移動、ホイールか2本指で拡大・縮小します。', '上の検索欄に「1000,1500」や城の名前を入れると、その場所へ移ります。', '馬防柵や書き込みの最中に地図を動かすときは、右ボタンか、スペースキーを押しながらドラッグします（スマホは2本指）。'),
      h('h3', {}, '設備'), li('勢力と設備を選び、地図をクリックして置きます。黄色い枠が座標の基準になるマスです。', '馬防柵はドラッグで続けて置けます。', 'スマホでは、1回目のタップで場所を確かめ、「ここに置く」で置きます。', '重なりとマップの外には置けません。', '山や川、戦争地帯で建設できない設備は、赤い破線で注意します。本城は、戦略要地も含めて、置く前に確認します。', '設備を選んでいないときに何もないマスを押すと、ゲーム内の説明が右に出ます。', '土地の資源の種類は表示しません。最後はゲームで確かめてください。'),
      h('h3', {}, '画像からまとめて配置'), li('ゲームのスクリーンショットから、本城・支城・営所・幕舎・稽古場・馬防柵・櫓を読み取って置きます。Ctrl+Vで貼り付けても始められます。', '青と緑は自軍、エメラルドは同盟、赤と黄色（捕虜にした敵の一門）は敵として置きます。置く前に変えられます。', '画像の中で、座標のわかる場所を1か所教えると（「930,1507」「稽古場 930,1507」、城の名前のどれでも入ります）、残りの位置は建物の並びと地形から自動で決まります。', 'いちばん近づいた画面から、ホイールを15回ほど引くと幕舎・稽古場・馬防柵・櫓まで、20〜25回引くと主城を広く読み取れます。26回からは主城が消えるので使えません。', '画像はこの端末の中だけで使い、どこにも送りません。'),
      h('h3', {}, '城と一門の計算'), li('城や関所を押すと、耐久度・駐城部隊・占領報酬が右に出ます。そこで、場面ごとに持ち主を決められます。', '右の「城を選ぶ・計算する」で、自軍の城の資源・一門蔵入金・メンバー上限を合計します。150人まであと何人か、必要な蔵入金がいつたまるかもわかります。', '場面を「今」「3日目」のように分けると、城を取った後の数字と比べられます。'),
      h('h3', {}, '選択'), li('クリックで選び、ドラッグで動かします。', 'Shiftを押しながらクリックすると追加、ドラッグすると範囲でまとめて選べます。', 'Deleteで削除、Ctrl+Zで元に戻す、Ctrl+Yでやり直し、Ctrl+Sで保存です。'),
      h('h3', {}, '場面'), li('下の「場面を追加」で、今の配置を引き継いだ次の場面を作ります。開いている場面の名前を押すと、名前の変更や並べ替えができます。'),
      h('h3', {}, '保存'), store.shared ? li('「保存」を押すと全員に公開されます。それまでの変更は自分にしか見えません。', '他の人の案は見るだけです。「コピーして自分の案を作る」で自由に変えられます。', '他の人の保存は、タブの切り替えか更新ボタンで反映されます。')
        : li('この版は、案をこのパソコンのブラウザの中に保存します。他の人には見えません。', 'ブラウザの履歴やデータを消すと案も消えます。大事な案は「ファイルに書き出す」で残してください。')]
  });
}

// ---------------------------------------------------------------- search
function setupSearch() {
  const input = $('search'), box = $('search-results');
  let hits = [];
  const go = hit => {
    const r = hit.place ? { x0: hit.place.xmin, y0: hit.place.ymin, x1: hit.place.xmax, y1: hit.place.ymax } : { x0: hit.x, y0: hit.y, x1: hit.x, y1: hit.y };
    view.goTo((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2, hit.place ? 5 : 15);
    state.flash = r;
    setTimeout(() => { if (state.flash === r) { state.flash = null; view.request(); } }, 2600);
    app.hover(hit.place ? [hit.place.cx, hit.place.cy] : [hit.x, hit.y]);
    box.hidden = true;
    input.blur();
  };
  const fill = () => {
    const text = input.value.normalize('NFKC').trim(), c = parseCoordinate(text);
    if (c) hits = inMap(...c) ? [{ x: c[0], y: c[1], label: `${c[0]},${c[1]} へ移動`, note: terrain?.at(...c)?.name ?? '' }] : [];
    else hits = text ? view.places.filter(p => p.name.includes(text)).slice(0, 12).map(p => ({ place: p, label: p.name, note: `${p.kind === 'gate' ? '関所など' : '城'} Lv.${p.level}${p.taken ? `（占領後${p.taken}）` : ''}　${p.province}　${p.cx},${p.cy}` })) : [];
    box.hidden = !text;
    box.replaceChildren(...(hits.length ? hits.map(x => h('button', { type: 'button', onpointerdown: e => e.preventDefault(), onclick: () => go(x) }, h('b', {}, x.label), h('small', {}, x.note))) : [h('p', { class: 'note' }, c ? 'マップの外の座標です（x: 0〜1999、y: 0〜3249）' : '見つかりません')]));
  };
  input.addEventListener('input', fill);
  input.addEventListener('focus', fill);
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 120));
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { fill(); if (hits[0]) go(hits[0]); } if (e.key === 'Escape') input.blur(); });
}

// ---------------------------------------------------------------- start
let leaving = false, queued = false;
editor.onChange = () => {
  if (editor.dirty && !draftTimer) draftTimer = setTimeout(writeDraft, 700);
  view.request();
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; if (!current) return; renderToolbar(); renderTabs(); renderScenes(); renderPanel(); });
};
window.addEventListener('beforeunload', e => { writeDraft(); if (editor.dirty && !leaving) e.preventDefault(); });
window.addEventListener('pagehide', writeDraft);

$('undo').onclick = () => editor.undo();
$('redo').onclick = () => editor.redo();
$('save').onclick = () => save();
$('refresh').onclick = refreshAll;
$('list').onclick = openList;
$('new').onclick = newPlan;
$('menu').onclick = openMenu;
$('copy').onclick = () => copyPlan(current);
$('title').onfocus = () => editor.begin();
$('title').oninput = e => editor.setTitle(e.target.value);
$('title').onblur = e => { editor.setTitle(e.target.value.trim() || '無題の案'); editor.end(); };
$('title').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.target.blur(); } };
$('zoom-in').onclick = () => view.zoomAt(1.5, view.width / 2, view.height / 2);
$('zoom-out').onclick = () => view.zoomAt(1 / 1.5, view.width / 2, view.height / 2);
$('zoom-fit').onclick = () => view.fit();
$('touch-place').onclick = () => state.touchCell && app.placeAt(state.touchCell);
$('touch-cancel').onclick = () => { state.touchCell = null; state.ghosts = []; renderTouchBar(); app.say(''); view.request(); };
$('panel-toggle').onclick = () => document.body.classList.toggle('panel-open');
$('panel-close').onclick = () => document.body.classList.remove('panel-open');
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon));

attachInput(app);
setupSearch();
renderPalette();
view.fit();
(async () => {
  try {
    const loading = loadTerrain();
    me = await store.me();
    await refreshList();
    terrain = await loading;
    view.terrain = terrain;
    const wanted = new URLSearchParams(location.search).get('plan');
    const first = wanted ?? (plans.some(p => p.id === prefs.last) ? prefs.last : null);
    if (!first || !await openPlan(first, { check: false })) {
      const draft = readDraft(null);
      if (draft && await offerDraft(draft)) { blank(draft.title); editor.load({ title: draft.title, plan: cleanPlan(draft.data), dirty: true }); } else { dropDraft(null); await openFirst(); }
    }
    view.request();
    $('loading').remove();
    document.body.dataset.ready = '1';
  } catch (e) {
    if (e.code === 'login') { location.reload(); return; }
    console.error(e);
    $('loading').textContent = e.code ? e.message : '読み込めませんでした。新しいChrome・Edge・Safari・Firefoxで開いてください。';
  }
})();
if (__TEST__) window.__app = { view, editor, state, app, get current() { return current; }, get plans() { return plans; } };
