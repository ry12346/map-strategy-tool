// Everything that is painted on the map canvas, and the conversion between screen and cells.
import { DISPLAY, MAP_H, MAP_W, T, gridToWorld, inMap, worldToGrid } from '../shared/map.js';
import { FACILITY, FACTION, FACTIONS, effectRect, footprint } from '../shared/facilities.js';
import { DRAW_COLORS } from '../shared/plan.js';

const FONT = '"Noto Sans JP","Hiragino Sans","Yu Gothic UI",system-ui,sans-serif';
const MAX = 44;
export const CELL = 1.2; // screen pixels per cell side at scale 1, roughly
const LINE_W = [0, 2.5, 4.5, 8], TEXT_PX = [0, 14, 20, 30];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class MapView {
  constructor(canvas, state) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.state = state; // filled by main.js: scene, ranges, overlay, selection, show, ghosts, draft, box, flash
    this.view = { x: 0, y: 0, scale: 1 };
    this.terrain = null;
    this.places = [];
    this.areas = [];
    this.pending = false;
    this.widths = new Map();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5), w = Math.max(1, Math.round(r.width * dpr)), hh = Math.max(1, Math.round(r.height * dpr));
    // Keep the middle of the map in the middle when a panel opens or the phone is turned.
    if (this.width) { this.view.x += (r.width - this.width) / 2; this.view.y += (r.height - this.height) / 2; }
    Object.assign(this, { dpr, width: r.width, height: r.height });
    if (this.canvas.width !== w || this.canvas.height !== hh) { this.canvas.width = w; this.canvas.height = hh; }
    this.draw();
  }
  request() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }
  // ---- coordinates ----
  toScreen(gx, gy, v = this.view) { const w = gridToWorld(gx, gy); return { x: v.x + w.x * v.scale, y: v.y + w.y * v.scale }; }
  toGrid(px, py, v = this.view) { return worldToGrid((px - v.x) / v.scale, (py - v.y) / v.scale); }
  toCell(px, py) { const g = this.toGrid(px, py); return [Math.floor(g.x), Math.floor(g.y)]; }
  local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  get cellPx() { return this.view.scale * CELL; }

  /** The whole map in sight; like in the game, there is nothing further out. */
  get least() { return Math.max(0.05, Math.min((this.width - 24) / DISPLAY.width, (this.height - 24) / DISPLAY.height)); }
  fit() {
    const scale = this.least;
    this.view = { scale, x: (this.width - DISPLAY.width * scale) / 2, y: (this.height - DISPLAY.height * scale) / 2 };
    this.request();
  }
  zoomAt(factor, px, py) {
    const v = this.view, scale = Math.min(v.scale * factor, MAX), k = scale / v.scale;
    if (scale <= this.least) return this.fit();
    this.view = { scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    this.request();
  }
  pan(dx, dy) { this.view.x += dx; this.view.y += dy; this.request(); }
  goTo(gx, gy, minScale = 0) {
    const scale = Math.max(this.view.scale, minScale), w = gridToWorld(gx, gy);
    this.view = { scale, x: this.width / 2 - w.x * scale, y: this.height / 2 - w.y * scale };
    this.request();
  }

  // ---- picking ----
  pickItem(px, py) {
    const { scene, show } = this.state, [cx, cy] = this.toCell(px, py);
    let best = null, near = 11;
    for (const it of scene.items) {
      if (!show.factions[it.f]) continue;
      const spec = FACILITY.get(it.t), r = footprint(spec, it.x, it.y);
      if (cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1) return it;
      if (this.cellPx * spec.size < 18) {
        const c = this.toScreen((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2), d = Math.hypot(c.x - px, c.y - py);
        if (d < near) { near = d; best = it; }
      }
    }
    return best;
  }
  pickDrawing(px, py, inside = true) {
    const list = this.state.scene.drawings;
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i], pts = this.points(d.p);
      if (d.k === 'text') {
        const w = this.textWidth(d.s, `700 ${TEXT_PX[d.w]}px ${FONT}`) / 2 + 6;
        if (Math.abs(px - pts[0].x) < w && Math.abs(py - pts[0].y) < TEXT_PX[d.w] * 0.8) return d;
        continue;
      }
      const n = d.k === 'area' ? pts.length : pts.length - 1;
      for (let k = 0; k < n; k++) if (segmentDistance(px, py, pts[k], pts[(k + 1) % pts.length]) < 7 + LINE_W[d.w] / 2) return d;
      if (inside && d.k === 'area' && insidePolygon(px, py, pts)) return d;
    }
    return null;
  }
  points(p, v) { const out = []; for (let i = 0; i < p.length; i += 2) out.push(this.toScreen(p[i], p[i + 1], v)); return out; }

  // ---- painting ----
  draw() { if (this.width) this.paint(this.ctx, { width: this.width, height: this.height, dpr: this.dpr, view: this.view, live: true }); }

  paint(ctx, o) {
    const { view: v, dpr, width, height } = o, s = this.state, cellPx = v.scale * CELL;
    const screen = () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = dpr * v.scale;
    const grid = () => ctx.setTransform(k * T.m00, k * T.m10, k * T.m01, k * T.m11, dpr * v.x + k * T.tx, dpr * v.y + k * T.ty);
    const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => this.toGrid(x, y, v));
    const see = { x0: Math.floor(Math.min(...corners.map(c => c.x))) - 1, x1: Math.ceil(Math.max(...corners.map(c => c.x))) + 1, y0: Math.floor(Math.min(...corners.map(c => c.y))) - 1, y1: Math.ceil(Math.max(...corners.map(c => c.y))) + 1 };
    const visible = r => r.x1 >= see.x0 && r.x0 <= see.x1 && r.y1 >= see.y0 && r.y0 <= see.y1;
    const env = { ctx, screen, grid, v, cellPx, visible, width, height };

    screen();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#24465c'; // same as the sea
    ctx.fillRect(0, 0, width, height);
    this.paintTerrain(env, see);
    grid();
    ctx.beginPath();
    ctx.rect(0, 0, MAP_W, MAP_H);
    screen();
    ctx.strokeStyle = 'rgba(255,255,255,.22)'; // edge of the map
    ctx.lineWidth = 1;
    ctx.stroke();
    if (s.show.grid) this.paintGrid(env, see);
    if (s.show.zones) this.paintAreas(env);
    if (s.show.range) { if (s.overlay) this.paintRanges(env, s.overlay.scene.items, s.overlay.ranges, 0.5); this.paintRanges(env, s.scene.items, s.ranges, 1); }
    if (s.overlay) { ctx.globalAlpha = 0.45; this.paintDrawings(env, s.overlay.scene.drawings); this.paintItems(env, s.overlay.scene.items, { overlay: true }); ctx.globalAlpha = 1; }
    if (s.overlay) { ctx.globalAlpha = 0.45; this.paintCastles(env, s.overlay.scene.castles, true); ctx.globalAlpha = 1; }
    this.paintCastles(env, s.scene.castles);
    this.paintPlaceNames(env);
    this.paintItems(env, s.scene.items, { live: o.live });
    this.paintDrawings(env, s.scene.drawings, o.live);
    if (s.overlay) { ctx.globalAlpha = 0.7; this.paintItemNames(env, s.overlay.scene.items, true); ctx.globalAlpha = 1; }
    this.paintItemNames(env, s.scene.items);
    if (o.live) this.paintLive(env);
    screen();
  }

  paintTerrain({ ctx, grid, cellPx }, see) {
    if (!this.terrain) return;
    const level = cellPx > 0.9 ? 0 : cellPx > 0.45 ? 1 : 2, img = this.terrain.levels[level], q = 1 << level;
    const x0 = clamp(see.x0, 0, MAP_W), y0 = clamp(see.y0, 0, MAP_H), x1 = clamp(see.x1, 0, MAP_W), y1 = clamp(see.y1, 0, MAP_H);
    if (x1 <= x0 || y1 <= y0) return;
    const ax = Math.floor(x0 / q), ay = Math.floor(y0 / q), bx = Math.min(img.width, Math.ceil(x1 / q)), by = Math.min(img.height, Math.ceil(y1 / q));
    grid();
    ctx.imageSmoothingEnabled = cellPx < 2.4;
    ctx.drawImage(img, ax, ay, bx - ax, by - ay, ax * q, ay * q, (bx - ax) * q, (by - ay) * q);
  }
  paintGrid({ ctx, grid, screen, cellPx }, see) {
    const x0 = clamp(see.x0, 0, MAP_W), y0 = clamp(see.y0, 0, MAP_H), x1 = clamp(see.x1, 0, MAP_W), y1 = clamp(see.y1, 0, MAP_H);
    for (const [step, min, color] of [[1, 9, 'rgba(20,28,38,.20)'], [10, 3, 'rgba(20,28,38,.34)']]) {
      if (cellPx < min) continue;
      grid();
      ctx.beginPath();
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
      for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
      screen();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  /** Strategic areas: where the main castle cannot be moved to. */
  paintAreas(env) {
    const { ctx, grid, cellPx, visible, v } = env;
    if (cellPx < 1.5) return;
    for (const a of this.areas) {
      if (!visible(a)) continue;
      grid();
      ctx.fillStyle = 'rgba(122,62,160,.16)';
      ctx.fillRect(a.x0, a.y0, a.x1 - a.x0 + 1, a.y1 - a.y0 + 1);
      this.outline(env, a, '#7a3ea0', 1.6, [7, 4]);
      if (cellPx < 5) continue;
      const c = this.toScreen((a.x0 + a.x1 + 1) / 2, a.y0 + 0.8, v);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 11px ${FONT}`;
      this.label(ctx, '戦略要地', c.x, c.y, '#f0dcff', '#4a2166');
    }
  }
  paintRanges({ ctx, grid, screen, visible }, items, ranges, alpha) {
    for (const f of FACTIONS) {
      if (!this.state.show.factions[f.id]) continue;
      for (const sure of [true, false]) {
        let any = false;
        grid();
        ctx.beginPath();
        for (const it of items) {
          if (it.f !== f.id) continue;
          const spec = FACILITY.get(it.t);
          if ((spec.range.status === 'confirmed') !== sure) continue;
          const r = effectRect(spec, it.x, it.y, ranges);
          if (!r || !visible(r)) continue;
          ctx.rect(r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
          any = true;
        }
        if (!any) continue;
        ctx.globalAlpha = 0.24 * alpha;
        ctx.fillStyle = f.color;
        ctx.fill();
        screen();
        ctx.globalAlpha = 0.85 * alpha;
        ctx.strokeStyle = f.color;
        ctx.lineWidth = 1.4;
        ctx.setLineDash(sure ? [] : [6, 4]); // dashed: the size was typed in, not confirmed
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
    }
  }
  paintItems(env, items, { overlay = false, live = false } = {}) {
    const { ctx, grid, screen, cellPx, visible, v } = env, { show, selection, warned } = this.state;
    for (const f of FACTIONS) {
      if (!show.factions[f.id]) continue;
      const big = [], marks = [], dots = [];
      for (const it of items) {
        if (it.f !== f.id) continue;
        const spec = FACILITY.get(it.t), r = footprint(spec, it.x, it.y);
        if (!visible(r)) continue;
        (cellPx * spec.size >= (spec.size > 1 ? 17 : 7) ? big : spec.drag ? dots : marks).push([it, spec, r]);
      }
      if (big.length) {
        grid();
        ctx.beginPath();
        for (const [, , r] of big) ctx.rect(r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
        ctx.fillStyle = f.color;
        ctx.fill();
        screen();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = overlay ? f.dark : '#fff';
        ctx.lineWidth = cellPx > 12 ? 2 : 1.2;
        if (overlay) ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const [it, spec, r] of big) {
          const px = Math.min(30, cellPx * spec.size * 0.5);
          if (px < 7) continue;
          const c = this.toScreen((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2, v);
          ctx.font = `800 ${Math.round(px)}px ${FONT}`;
          ctx.fillText(spec.glyph, c.x, c.y + px * 0.04);
        }
      }
      screen();
      if (dots.length) {
        ctx.beginPath();
        for (const [, , r] of dots) { const c = this.toScreen(r.x0 + 0.5, r.y0 + 0.5, v); ctx.rect(c.x - 2, c.y - 2, 4, 4); }
        ctx.fillStyle = f.color;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fill();
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const [, spec, r] of marks) {
        const c = this.toScreen((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2, v), w = spec.size > 1 ? 9 : 6.5;
        ctx.beginPath();
        ctx.roundRect(c.x - w, c.y - w, w * 2, w * 2, 4);
        ctx.fillStyle = f.color;
        ctx.fill();
        ctx.strokeStyle = overlay ? f.dark : '#fff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = `800 ${w * 1.35}px ${FONT}`;
        ctx.fillText(spec.glyph, c.x, c.y + 0.5);
      }
    }
    if (overlay) return;
    for (const it of items) {
      if (!show.factions[it.f]) continue;
      const on = live && selection.has(it.id), warn = warned(it);
      if (!on && !warn) continue;
      const spec = FACILITY.get(it.t), r = footprint(spec, it.x, it.y);
      if (visible(r)) this.outline(env, r, on ? '#ffe14d' : '#ff2d1f', on ? 3.5 : 2.5, warn && !on ? [4, 3] : []);
    }
  }
  outline({ ctx, grid, screen, cellPx, v }, r, color, width, dash = []) {
    if (cellPx * (r.x1 - r.x0 + 1) < 9) {
      const c = this.toScreen((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2, v);
      screen();
      ctx.beginPath();
      ctx.arc(c.x, c.y, 10, 0, Math.PI * 2);
    } else {
      grid();
      ctx.beginPath();
      ctx.rect(r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
      screen();
    }
    ctx.setLineDash(dash);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  /** Castles and gates that somebody owns in this scene, in the colour of that side. */
  paintCastles(env, castles, overlay = false) {
    if (!castles) return;
    const { ctx, grid, screen, cellPx, visible, v } = env, base = ctx.globalAlpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of this.places) {
      const f = FACTION.get(castles[p.id]), r = { x0: p.xmin, y0: p.ymin, x1: p.xmax, y1: p.ymax };
      if (!f || !this.state.show.factions[f.id] || !visible(r)) continue;
      const n = p.xmax - p.xmin + 1, c = this.toScreen((p.xmin + p.xmax + 1) / 2, (p.ymin + p.ymax + 1) / 2, v), small = cellPx * n < 17, px = small ? 9 : Math.min(30, cellPx * n * 0.42);
      if (small) { screen(); ctx.beginPath(); ctx.roundRect(c.x - 7, c.y - 7, 14, 14, 3); } else { grid(); ctx.beginPath(); ctx.rect(r.x0, r.y0, n, n); }
      ctx.fillStyle = f.color;
      ctx.globalAlpha = base * (small ? 1 : 0.82);
      ctx.fill();
      ctx.globalAlpha = base;
      screen();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = overlay ? f.dark : '#ffd166';
      ctx.lineWidth = small ? 1.6 : 2.4;
      if (overlay) ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${Math.round(px)}px ${FONT}`;
      ctx.fillText(p.kind === 'gate' ? '関' : '城', c.x, c.y + px * 0.04);
    }
  }
  textWidth(text, font) {
    const key = font + text;
    let w = this.widths.get(key);
    if (w === undefined) {
      if (this.widths.size > 5000) this.widths.clear();
      this.ctx.save();
      this.ctx.font = font;
      w = this.ctx.measureText(text).width;
      this.ctx.restore();
      this.widths.set(key, w);
    }
    return w;
  }
  label(ctx, text, x, y, color = '#fff', halo = 'rgba(12,18,25,.92)') {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3.4;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
  paintPlaceNames({ ctx, screen, v, width, height }) {
    const { show } = this.state;
    screen();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const min = v.scale < 0.3 ? 8 : v.scale < 0.5 ? 7 : v.scale < 0.8 ? 6 : 0, font = `700 12px ${FONT}`, placed = [];
    ctx.font = font;
    for (const p of this.places) { // sorted by importance in main.js
      if (p.level < min || !(p.kind === 'gate' ? show.gates : show.cities)) continue;
      const c = this.toScreen((p.xmin + p.xmax + 1) / 2, (p.ymin + p.ymax + 1) / 2, v);
      if (c.x < -60 || c.y < -30 || c.x > width + 60 || c.y > height + 30) continue;
      const text = `${p.name}${p.kind === 'gate' ? ` Lv.${p.level}${p.taken ? `（占領後${p.taken}）` : ''}` : ''}`, w = this.textWidth(text, font) / 2 + 3;
      const y = c.y + Math.max(13, (p.ymax - p.ymin + 1) * v.scale * 0.62 + 11), box = [c.x - w, y - 9, c.x + w, y + 9];
      if (placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      this.label(ctx, text, c.x, y, p.kind === 'gate' ? '#ffd166' : '#f8fbff');
    }
  }
  paintItemNames({ ctx, screen, cellPx, visible, v }, items, overlay = false) {
    if (!this.state.show.names) return;
    screen();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 12px ${FONT}`;
    for (const it of items) {
      if (!it.n || !this.state.show.factions[it.f]) continue;
      const r = footprint(FACILITY.get(it.t), it.x, it.y);
      if (!visible(r)) continue;
      const c = this.toScreen((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2, v), half = Math.max(9, (r.y1 - r.y0 + 1) * v.scale * 0.6);
      this.label(ctx, it.n, c.x, c.y - half - 9, overlay ? '#d8e0e8' : '#fff', FACTION.get(it.f).dark);
    }
    void cellPx;
  }
  paintDrawings({ ctx, screen, v }, drawings, live = false) {
    screen();
    for (const d of drawings) {
      this.paintDrawing(ctx, d, v);
      if (live && this.state.selection.has(d.id)) {
        const pts = this.points(d.p, v), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        const padX = d.k === 'text' ? this.textWidth(d.s, `700 ${TEXT_PX[d.w]}px ${FONT}`) / 2 + 8 : 10, padY = d.k === 'text' ? TEXT_PX[d.w] * 0.8 : 10;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#ffe14d';
        ctx.lineWidth = 2;
        ctx.strokeRect(Math.min(...xs) - padX, Math.min(...ys) - padY, Math.max(...xs) - Math.min(...xs) + padX * 2, Math.max(...ys) - Math.min(...ys) + padY * 2);
        ctx.setLineDash([]);
      }
    }
  }
  paintDrawing(ctx, d, v) {
    const pts = this.points(d.p, v), color = DRAW_COLORS[d.c], halo = d.c === 5 ? 'rgba(255,255,255,.85)' : 'rgba(12,18,25,.75)', w = LINE_W[d.w];
    if (d.k === 'text') {
      ctx.font = `700 ${TEXT_PX[d.w]}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      this.label(ctx, d.s, pts[0].x, pts[0].y, color, halo);
      return;
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    const trace = () => { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); };
    if (d.k === 'area') {
      trace();
      ctx.closePath();
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * 0.28;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = a;
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.stroke();
      return;
    }
    let head = null;
    if (d.k === 'arrow') {
      const b = pts.at(-1), a = pts.at(-2), len = Math.hypot(b.x - a.x, b.y - a.y) || 1, size = Math.min(w * 3.2 + 6, len), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
      head = [b, { x: b.x - ux * size - uy * size * 0.55, y: b.y - uy * size + ux * size * 0.55 }, { x: b.x - ux * size + uy * size * 0.55, y: b.y - uy * size - ux * size * 0.55 }];
      pts[pts.length - 1] = { x: b.x - ux * size * 0.8, y: b.y - uy * size * 0.8 };
    }
    const tip = () => { ctx.beginPath(); head.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); };
    ctx.strokeStyle = halo;
    ctx.lineWidth = w + 2.5;
    trace();
    ctx.stroke();
    if (head) { ctx.lineWidth = 2.5; tip(); ctx.stroke(); }
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = w;
    trace();
    ctx.stroke();
    if (head) { tip(); ctx.fill(); }
  }
  /** Previews and helpers that exist only while working, never in a PNG. */
  paintLive(env) {
    const { ctx, grid, screen, cellPx, v } = env, s = this.state;
    for (const g of s.ghosts) {
      const { rect, bad, ok, warnings } = g.check, spec = FACILITY.get(g.type), color = ok ? FACTION.get(g.faction).color : '#ff2d1f';
      const n = rect.x1 - rect.x0 + 1;
      grid();
      ctx.globalAlpha = 0.62;
      ctx.fillStyle = color;
      ctx.fillRect(rect.x0, rect.y0, n, n);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = '#ff2d1f';
      for (const [x, y] of bad) ctx.fillRect(x, y, 1, 1);
      ctx.globalAlpha = 1;
      if (cellPx >= 6) {
        ctx.beginPath();
        for (let i = 0; i <= n; i++) { ctx.moveTo(rect.x0 + i, rect.y0); ctx.lineTo(rect.x0 + i, rect.y1 + 1); ctx.moveTo(rect.x0, rect.y0 + i); ctx.lineTo(rect.x1 + 1, rect.y0 + i); }
        screen();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      this.outline(env, rect, ok && !warnings.length ? '#fff' : '#ff2d1f', 2.5);
      const er = s.show.range && effectRect(spec, g.x, g.y, s.ranges);
      if (er) this.outline(env, er, color, 1.6, [6, 4]);
      if (g.anchor && cellPx >= 6) { // the cell whose coordinate is used
        this.outline(env, { x0: g.x, y0: g.y, x1: g.x, y1: g.y }, '#111820', 5);
        this.outline(env, { x0: g.x, y0: g.y, x1: g.x, y1: g.y }, '#ffe14d', 3);
        if (cellPx >= 20) {
          const c = this.toScreen(g.x + 0.5, g.y + 0.5, v);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `700 ${Math.min(14, cellPx * 0.36)}px ${FONT}`;
          this.label(ctx, '基準', c.x, c.y);
        }
      }
    }
    if (s.cell && !s.selection.size) this.outline(env, { x0: s.cell[0], y0: s.cell[1], x1: s.cell[0], y1: s.cell[1] }, '#ffe14d', 2.5);
    if (s.hover && !s.ghosts.length && cellPx >= 6 && inMap(...s.hover)) this.outline(env, { x0: s.hover[0], y0: s.hover[1], x1: s.hover[0], y1: s.hover[1] }, 'rgba(255,255,255,.9)', 1.5);
    if (s.draft) { screen(); this.paintDrawing(ctx, s.draft, v); }
    if (s.flash) { this.outline(env, s.flash, '#111820', 6); this.outline(env, s.flash, '#ffe14d', 3.5); }
    if (s.box) {
      screen();
      const { x0, y0, x1, y1 } = s.box;
      ctx.fillStyle = 'rgba(255,225,77,.14)';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = '#ffe14d';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    }
  }

  /** The current view, or the whole map, with a caption underneath. */
  exportImage({ whole, caption }) {
    const width = whole ? 1900 : Math.round(this.width), height = whole ? 1240 : Math.round(this.height), dpr = 2, bar = 34;
    let view = this.view;
    if (whole) { const scale = Math.min((width - 20) / DISPLAY.width, (height - 20) / DISPLAY.height); view = { scale, x: (width - DISPLAY.width * scale) / 2, y: (height - DISPLAY.height * scale) / 2 }; }
    const c = document.createElement('canvas');
    c.width = width * dpr;
    c.height = (height + bar) * dpr;
    const ctx = c.getContext('2d', { alpha: false });
    this.paint(ctx, { width, height, dpr, view, live: false });
    ctx.fillStyle = '#121820';
    ctx.fillRect(0, height, width, bar);
    ctx.font = `700 14px ${FONT}`;
    ctx.fillStyle = '#f5f7fa';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(caption, 14, height + bar / 2 + 1, width - 28);
    return new Promise((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(new Error('png')), 'image/png'));
  }
}

function segmentDistance(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, t = clamp(((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(px - a.x - dx * t, py - a.y - dy * t);
}
function insidePolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > py) !== (b.y > py) && px < (b.x - a.x) * (py - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Fewer points for a freehand stroke, within `tolerance` cells of the original. */
export function simplify(p, tolerance, maxPoints) {
  const pts = [];
  for (let i = 0; i < p.length; i += 2) pts.push({ x: p[i], y: p[i + 1] });
  const run = tol => {
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let far = -1, max = tol;
      for (let i = a + 1; i < b; i++) { const d = segmentDistance(pts[i].x, pts[i].y, pts[a], pts[b]); if (d > max) { max = d; far = i; } }
      if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  };
  let out = run(tolerance);
  for (let t = tolerance * 1.6; out.length > maxPoints; t *= 1.6) out = run(t);
  return out.flatMap(q => [q.x, q.y]);
}
