// Mouse and touch on the map: one finger or button works the current tool, two fingers always move and zoom.
import { cellsBetween } from '../shared/map.js';
import { FACILITY } from '../shared/facilities.js';
import { simplify } from './view.js';

export function attachInput(app) {
  const { view, editor, state } = app, canvas = view.canvas, pointers = new Map();
  let g = null, space = false;
  const editable = () => !editor.readonly;

  function modeFor(e, p) {
    const tool = state.tool;
    if (e.button === 1 || e.button === 2 || space) return 'pan';
    if (tool === 'box' || (tool === 'select' && e.shiftKey && e.pointerType === 'mouse')) return 'box';
    if (!editable()) return 'pan';
    if (tool.startsWith('place:')) return FACILITY.get(tool.slice(6)).drag ? 'paint' : 'pan';
    if (tool.startsWith('draw:')) return tool === 'draw:text' ? 'pan' : 'draw';
    const hit = view.pickItem(p.x, p.y) ?? view.pickDrawing(p.x, p.y, false) ?? view.pickDrawing(p.x, p.y);
    if (!hit) return 'pan';
    if (editor.selection.has(hit.id)) return 'move';
    return e.pointerType === 'mouse' && (hit.t || view.pickDrawing(p.x, p.y, false)) ? 'move' : 'pan';
  }
  function abort() {
    if (g?.mode === 'paint' && g.moved) editor.cancel();
    state.draft = state.box = null;
    state.ghosts = [];
    g = null;
    view.request();
  }

  canvas.addEventListener('pointerdown', e => {
    if (pointers.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    const p = view.local(e);
    pointers.set(e.pointerId, p);
    document.activeElement?.blur?.();
    if (pointers.size === 2) {
      abort();
      const [a, b] = [...pointers.values()];
      g = { mode: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    g = { mode: modeFor(e, p), start: p, last: p, cell: view.toCell(p.x, p.y), moved: false, touch: e.pointerType !== 'mouse', button: e.button, add: e.shiftKey || e.ctrlKey || e.metaKey };
    if (e.button === 1) e.preventDefault();
  });

  canvas.addEventListener('pointermove', e => {
    const p = view.local(e);
    if (!pointers.has(e.pointerId)) { if (e.pointerType === 'mouse') app.hover(view.toCell(p.x, p.y)); return; }
    pointers.set(e.pointerId, p);
    if (g?.mode === 'pinch') {
      const [a, b] = [...pointers.values()];
      if (!b) return;
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      view.pan(x - g.x, y - g.y);
      view.zoomAt(d / g.d, x, y);
      Object.assign(g, { d, x, y });
      return;
    }
    if (!g) return;
    if (!g.moved) {
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < (g.touch ? 9 : 4)) return;
      g.moved = true;
      begin(p);
    }
    drag(p, e);
    g.last = p;
  });

  function begin(p) {
    if (g.mode === 'paint') { editor.begin(); g.added = g.skipped = 0; paintTo(g.cell); }
    if (g.mode === 'move') {
      const hit = view.pickItem(g.start.x, g.start.y) ?? view.pickDrawing(g.start.x, g.start.y);
      if (hit && !editor.selection.has(hit.id)) { editor.selection = new Set([hit.id]); editor.changed(); }
    }
    if (g.mode === 'draw') {
      const s = view.toGrid(g.start.x, g.start.y);
      state.draft = { k: { free: 'line' }[state.tool.slice(5)] ?? state.tool.slice(5), p: [s.x, s.y, s.x, s.y], c: state.color, w: state.width };
    }
    void p;
  }
  function paintTo(cell) {
    const from = g.painted ?? cell, type = state.tool.slice(6);
    const cells = cellsBetween(...from, ...cell).slice(g.painted ? 1 : 0);
    g.painted = cell;
    if (!cells.length) return;
    const r = editor.placeMany(type, cells, state.faction);
    g.added += r.added;
    g.skipped += r.skipped;
    app.say(`${FACILITY.get(type).name} ${g.added}個${g.skipped ? `（重なりや地形のため${g.skipped}マス飛ばしました）` : ''}`, g.skipped ? 'warn' : 'ok');
  }
  function drag(p, e) {
    if (g.mode === 'pan') view.pan(p.x - g.last.x, p.y - g.last.y);
    else if (g.mode === 'box') { state.box = { x0: Math.min(g.start.x, p.x), y0: Math.min(g.start.y, p.y), x1: Math.max(g.start.x, p.x), y1: Math.max(g.start.y, p.y) }; view.request(); }
    else if (g.mode === 'paint') for (const q of e.getCoalescedEvents?.().length ? e.getCoalescedEvents().map(c => view.local(c)) : [p]) paintTo(view.toCell(q.x, q.y));
    else if (g.mode === 'move') {
      const c = view.toCell(p.x, p.y), dx = c[0] - g.cell[0], dy = c[1] - g.cell[1];
      if (dx === g.dx && dy === g.dy) return;
      Object.assign(g, { dx, dy });
      const checks = editor.checkMove(dx, dy);
      state.ghosts = checks.map(k => ({ type: k.item.t, x: k.x, y: k.y, faction: k.item.f, check: k, anchor: checks.length === 1 }));
      const bad = [...new Set(checks.flatMap(k => k.errors))], warn = [...new Set(checks.flatMap(k => k.warnings))];
      app.say(bad[0] ?? warn[0] ?? (checks.length === 1 ? `${checks[0].x},${checks[0].y} へ移動` : `${checks.length}個を移動（x${sign(dx)}、y${sign(dy)}）`), bad.length ? 'bad' : warn.length ? 'warn' : 'ok');
      if (!checks.length) { const d = editor.selectedDrawings()[0]; if (d) state.draft = { ...d, p: d.p.map((v, i) => v + (i % 2 ? dy : dx)) }; }
      view.request();
    } else if (g.mode === 'draw') {
      const q = view.toGrid(p.x, p.y), d = state.draft;
      if (state.tool === 'draw:free' || state.tool === 'draw:area') { if (Math.hypot(p.x - g.last.x, p.y - g.last.y) > 1) d.p.push(q.x, q.y); } else d.p.splice(-2, 2, q.x, q.y);
      view.request();
    }
  }

  canvas.addEventListener('pointerup', e => {
    if (!pointers.delete(e.pointerId)) return;
    const p = view.local(e);
    if (g?.mode === 'pinch') { g = null; for (const q of pointers.values()) g = { mode: 'pan', start: q, last: q, cell: view.toCell(q.x, q.y), moved: true }; return; }
    if (!g) return;
    const was = g;
    g = null;
    if (!was.moved) { if (was.button === 0) tap(p, was); return; }
    if (was.mode === 'paint') editor.end();
    else if (was.mode === 'box') {
      const b = state.box, ids = was.add ? new Set(editor.selection) : new Set();
      for (const it of editor.scene.items) if (state.show.factions[it.f]) {
        const n = FACILITY.get(it.t), off = n.anchor === 'center' ? 0.5 : n.size / 2, c = view.toScreen(it.x + off, it.y + off);
        if (c.x >= b.x0 && c.x <= b.x1 && c.y >= b.y0 && c.y <= b.y1) ids.add(it.id);
      }
      for (const d of editor.scene.drawings) if (view.points(d.p).every(c => c.x >= b.x0 && c.x <= b.x1 && c.y >= b.y0 && c.y <= b.y1)) ids.add(d.id);
      state.box = null;
      editor.selection = ids;
      if (state.tool === 'box') app.setTool('select');
      editor.changed();
      app.say(ids.size ? `${ids.size}個を選びました` : '範囲の中に設備がありません', ids.size ? 'ok' : 'warn');
    } else if (was.mode === 'move') {
      state.ghosts = [];
      state.draft = null;
      app.moveBy(was.dx ?? 0, was.dy ?? 0).then(r => app.say(r.ok ? '' : r.cancelled ? '移動をやめました' : `移動できません: ${r.errors[0]}`, r.cancelled ? '' : 'bad'));
    } else if (was.mode === 'draw') {
      const d = state.draft;
      state.draft = null;
      if (d.p.length > 4) d.p = simplify(d.p, 0.8 / view.view.scale, 380);
      if (d.k === 'area' && d.p.length < 6) app.say('範囲は、囲むようにドラッグしてください', 'warn');
      else app.added(editor.addDrawing(d));
    }
    view.request();
  });
  canvas.addEventListener('pointercancel', e => { pointers.delete(e.pointerId); abort(); });
  canvas.addEventListener('pointerleave', () => { if (!pointers.size) app.hover(null); });

  function tap(p, was) {
    const cell = view.toCell(p.x, p.y), tool = state.tool;
    if (editable() && tool.startsWith('place:')) {
      if (!was.touch) return app.placeAt(cell);
      const at = state.touchCell; // on a touch screen the first tap shows the preview, the second one places
      if (at && at[0] === cell[0] && at[1] === cell[1]) return app.placeAt(cell);
      return app.preview(cell);
    }
    if (editable() && tool === 'draw:text') return app.addText(view.toGrid(p.x, p.y));
    const hit = view.pickItem(p.x, p.y) ?? view.pickDrawing(p.x, p.y);
    const next = was.add ? new Set(editor.selection) : new Set();
    if (hit) { if (was.add && next.has(hit.id)) next.delete(hit.id); else next.add(hit.id); }
    editor.selection = next;
    app.lookAt(hit ? null : cell);
    editor.changed();
    app.hover(cell);
  }

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const p = view.local(e), unit = e.deltaMode === 1 ? 30 : 1;
    view.zoomAt(Math.exp(-Math.max(-240, Math.min(240, e.deltaY * unit)) * (e.ctrlKey ? 0.01 : 0.0018)), p.x, p.y);
    app.hover(view.toCell(p.x, p.y));
  }, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  const typing = e => e.target.closest?.('input, textarea, select') || document.querySelector('dialog[open]');
  window.addEventListener('keydown', e => {
    const key = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && key === 's') { e.preventDefault(); if (!document.querySelector('dialog[open]')) app.save(); return; }
    if (typing(e)) return;
    if (e.key === ' ' && !e.target.closest?.('button')) { space = true; e.preventDefault(); } else if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); } else if (mod && key === 'y') { e.preventDefault(); editor.redo(); } else if (mod && key === 'a' && editable()) { e.preventDefault(); editor.selection = new Set(editor.scene.items.filter(i => state.show.factions[i.f]).map(i => i.id)); editor.changed(); } else if (e.key === 'Delete' || e.key === 'Backspace') { if (editable()) app.removeSelected(); } else if (e.key === 'Escape') {
      if (g?.moved) { abort(); pointers.clear(); } else if (state.tool !== 'select') app.setTool('select'); else { editor.selection = new Set(); app.lookAt(null); editor.changed(); }
    }
  });
  window.addEventListener('keyup', e => { if (e.key === ' ') space = false; });
}
const sign = n => n < 0 ? `−${-n}` : `+${n}`;
