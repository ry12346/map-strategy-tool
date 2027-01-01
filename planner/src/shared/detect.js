// Finds castles and camps in a screenshot of the game. Zoomed out, the game paints them in one colour per side: red for enemies,
// blue for the player's clan, emerald for allies, yellow for a captured enemy clan, light green for the player. Zoomed in they look like real buildings, and then nothing is found here.
import { MAX_FAR, cameraAt, cellSize, fitCamera, toMap, toPicture, usualTilt } from './camera.js';

export const TINTS = ['red', 'blue', 'teal', 'yellow', 'green'];
const GREEN = TINTS.indexOf('green'), LIT = { red: 210, blue: 185, teal: 170, yellow: 186, green: 200 }; // brightest part of a building, strongest channel
const SURE = 0.45; // below this line-up the known spots are taken to be wrong
const S = 6, WHITE = TINTS.length; // samples per cell side on the straightened picture; index of the table that counts white
// Half sizes in cells: the building, the gap around it, and the ring that has to be free. `lean`: where its middle appears,
// seen from the middle of its cells (roofs stand a little further up in the picture). `least`: how much has to be coloured;
// `cells`: the same once the exact place is known.
const SHAPES = {
  honjo: { w: 0.85, h: 0.95, gap: 0.3, ring: 0.28, least: 0.27, apart: 2.5, keep: 1.7, px: 9, lean: [-0.06, -0.06], cells: 0.28, size: 3 },
  shijo: { w: 0.55, h: 0.5, gap: 0.2, ring: 0.3, least: 0.55, apart: 1.6, keep: 1.1, px: 12, lean: [-0.06, -0.06], cells: 0.68, size: 2 },
  bakusha: { w: 0.17, h: 0.19, gap: 0.12, ring: 0.16, least: 0.5, apart: 0.8, keep: 0.5, px: 24, lean: [-0.16, -0.27], cells: 0.5, size: 1 }
};

function tintOf(r, g, b) {
  if (r > 34 && r > 1.55 * g && r > 1.45 * b) return r > 110 && g < 0.25 * r ? -1 : 0; // the flags next to names are a purer red and blue
  if (b > 60 && b > 1.35 * g && b > 1.5 * r) return b > 110 && b > 2.2 * g ? -1 : 1;
  if (b > 70 && g > 1.25 * r && b > 1.25 * r && Math.abs(g - b) < 0.28 * Math.max(g, b)) return 2;
  if (r > 45 && r > 0.89 * g && r < 1.12 * g && b < 0.58 * r) return 3; // roads are more orange, the ground is greener
  if (g > 130 && g > 1.2 * r && g > 1.2 * b && Math.abs(r - b) < 0.18 * g) return GREEN; // only the sunny side: the dark one looks like ground
  return r > 200 && g > 200 && b > 200 ? WHITE : -1;
}

/**
 * Two cells wide: a branch castle ('shijo'), a clan camp ('eisho'), or null for a part of something else behind a banner. Seen from
 * far away the game writes the name right below a camp but not below a branch castle; closer by both have one, and the camp is the
 * duller one: it is hollow, while the roof of a branch castle is bright.
 */
function campOrBranch({ data, width, height }, camera, { x, y, tint }) {
  const light = [], at = (u, v) => { const k = (Math.floor(v) * width + Math.floor(u)) * 4; return u >= 0 && v >= 0 && u < width && v < height ? [data[k], data[k + 1], data[k + 2]] : null; };
  let banner = 0, seen = 0, white = 0, dark = 0, n = 0;
  for (let b = -1.1; b <= 1.1; b += 0.05) for (let a = -1.1; a <= 1.1; a += 0.05) {
    const s = toPicture(camera, x + 0.94 + a, y + 0.94 + b), c = at(s.u, s.v);
    if (!c) continue;
    seen++;
    if ((c[2] >= 196 && c[0] < 140) || Math.min(...c) > 200) banner++;
    if (Math.abs(a) < 0.51 && Math.abs(b) < 0.51) light.push(Math.max(...c));
  }
  if (!light.length || banner > seen * 0.1) return null;
  const mid = toPicture(camera, x + 1, y + 1), unit = camera.f / 1302, bright = light.sort((p, q) => p - q)[Math.floor(light.length * 0.8)] / LIT[tint];
  if (bright < 0.7) return null;
  for (let v = mid.v + 7 * unit; v < mid.v + 25 * unit; v++) for (let u = mid.u - 30 * unit; u < mid.u + 30 * unit; u++) { const c = at(u, v); if (!c) continue; n++; if (Math.min(...c) > 185) white++; if (Math.max(...c) < 75) dark++; }
  const named = white > n * 0.08 && dark > n * 0.45;
  return named && (cellSize(camera, x + 1, y + 1) < 22 * unit || bright < 0.9) ? 'eisho' : 'shijo';
}

/** The ground seen from straight above, S samples per cell, as one summed table per colour. */
function straighten({ data, width, height }, camera, frame) {
  const edge = [], reach = 130;
  for (let k = 0; k <= 10; k++) for (const [u, v] of [[k / 10, 0], [k / 10, 1], [0, k / 10], [1, k / 10]]) { const m = toMap(camera, frame.left + u * frame.width, frame.top + v * frame.height); if (m) edge.push(m); }
  const span = (c, mid) => [Math.floor(Math.max(mid - reach, Math.min(...edge.map(e => e[c])))), Math.ceil(Math.min(mid + reach, Math.max(...edge.map(e => e[c]))))];
  const [x0, x1] = span('x', camera.x0), [y0, y1] = span('y', camera.y0), W = (x1 - x0) * S, H = (y1 - y0) * S, N = TINTS.length + 1;
  const sums = Array.from({ length: N }, () => new Float32Array((W + 1) * (H + 1)));
  for (let j = 0; j < H; j++) {
    const row = new Float32Array(N);
    for (let i = 0; i < W; i++) {
      const s = toPicture(camera, x0 + (i + 0.5) / S, y0 + (j + 0.5) / S), u = Math.floor(s.u), v = Math.floor(s.v);
      if (s.depth > 1 && u >= frame.left && v >= frame.top && u < Math.min(width, frame.left + frame.width) && v < Math.min(height, frame.top + frame.height)) {
        const k = (v * width + u) * 4, t = tintOf(data[k], data[k + 1], data[k + 2]);
        if (t >= 0) row[t]++;
      }
      const at = (j + 1) * (W + 1) + i + 1;
      for (let t = 0; t < N; t++) sums[t][at] = sums[t][at - W - 1] + row[t];
    }
  }
  return { x0, y0, W, H, sums };
}
function scorer({ W, H, sums }, shape) {
  const half = v => Math.round(v * S), box = more => [half(shape.w + more), half(shape.h + more)], a = box(0), b = box(shape.gap), c = box(shape.gap + shape.ring);
  const count = (t, i, j, [p, q]) => { const s = sums[t], n = W + 1; return s[(j + q) * n + i + p] - s[(j - q) * n + i + p] - s[(j + q) * n + i - p] + s[(j - q) * n + i - p]; };
  const size = ([p, q]) => 4 * p * q, free = size(c) - size(b);
  const score = (t, i, j) => {
    if (i < c[0] || j < c[1] || i > W - c[0] || j > H - c[1]) return 0;
    const inside = count(t, i, j, a) / size(a);
    if (inside < shape.least) return 0;
    if (inside > 0.5 && count(WHITE, i, j, a) / size(a) > 0.035) return 0; // a banner: plain colour with a white sign on it
    return inside - 1.5 * (count(t, i, j, c) - count(t, i, j, b)) / free;
  };
  /** How much of the gap around the building is coloured: a lot when the building is really larger than this outline. */
  score.spill = (t, i, j) => (count(t, i, j, b) - count(t, i, j, a)) / (size(b) - size(a));
  return score;
}
const near = (o, p, d) => Math.abs(o.x - p.x) < d && Math.abs(o.y - p.y) < d;
function search(flat, camera, kind, taken) {
  const shape = SHAPES[kind], score = scorer(flat, shape), smaller = kind === 'honjo' ? scorer(flat, SHAPES.shijo) : null, found = [];
  for (let t = 0; t < TINTS.length; t++) for (let j = 0; j <= flat.H; j++) for (let i = 0; i <= flat.W; i++) {
    const s = score(t, i, j);
    if (s < shape.least) continue;
    const x = flat.x0 + i / S, y = flat.y0 + j / S;
    if (cellSize(camera, x, y) >= shape.px) found.push({ kind, x, y, i, j, tint: t, score: s });
  }
  found.sort((p, q) => q.score - p.score);
  const kept = [];
  for (const f of found) {
    if (kept.some(o => near(o, f, shape.apart)) || taken.some(o => near(o, f, SHAPES[o.kind].keep))) continue;
    if (smaller) { // a small castle also fills a good part of the large outline
      let best = 0;
      for (let dj = -3; dj <= 3; dj++) for (let di = -3; di <= 3; di++) best = Math.max(best, smaller(f.tint, f.i + di, f.j + dj));
      if (best > 0.68 && best > f.score + 0.12) continue;
    }
    kept.push({ ...f, spill: score.spill(f.tint, f.i, f.j) });
  }
  return kept;
}
/** The cell a building belongs to, and how far its picture is from where it should be, in cells. */
function snap(o) {
  const { lean, size } = SHAPES[o.kind], off = size === 2 ? 0 : 0.5; // middle of 2x2 cells is a corner, otherwise the middle of a cell
  const x = Math.round(o.x - lean[0] - off), y = Math.round(o.y - lean[1] - off);
  return { at: size === 2 ? [x - 1, y - 1] : [x, y], ideal: [x + off + lean[0], y + off + lean[1]], miss: Math.max(Math.abs(o.x - lean[0] - off - x), Math.abs(o.y - lean[1] - off - y)) };
}
function findAll(image, camera, frame) {
  const flat = straighten(image, camera, frame), all = [];
  for (const kind of ['honjo', 'shijo', 'bakusha']) all.push(...search(flat, camera, kind, all));
  return all.map(o => ({ ...o, ...snap(o) }));
}

/** Where the game keeps its buttons. They hang on the edges and grow with the height of the picture: [side they hang on, width, top, bottom]. */
const BUTTONS = [['left', 99, 0, 0.105], ['left', 0.44, 0.12, 0.225], ['left', 0.185, 0.22, 0.84], ['left', 0.61, 0.87, 1], ['middle', 0.26, 0.8, 0.88], ['right', 0.31, 0.1, 0.19], ['right', 0.235, 0.19, 0.78]];
function onButton(frame, { u, v }) {
  const x = (u - frame.left) / frame.height, y = (v - frame.top) / frame.height, right = frame.width / frame.height - x;
  return BUTTONS.some(([side, w, a, b]) => (side === 'left' ? x : side === 'right' ? right : (right > x ? (right - x) / 2 : 99)) < w && y >= a && y <= b);
}

/** The final list. The camera is exact by now, so only real cells are looked at, and a castle half hidden by its name still counts. */
function onCells(image, camera, frame, fits) {
  const flat = straighten(image, camera, frame), found = [], used = new Set();
  const cells = (kind, x, y) => { const n = SHAPES[kind].size, from = n === 3 ? -1 : 0, out = []; for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) out.push(`${x + from + a},${y + from + b}`); return out; };
  const best = (score, kind, t, x, y, room) => { // the highest score close to where the building has to be
    const { lean, size } = SHAPES[kind], off = size === 2 ? 1 : 0.5, i = Math.round((x + off + lean[0] - flat.x0) * S), j = Math.round((y + off + lean[1] - flat.y0) * S);
    let top = 0;
    for (let b = -room; b <= room; b++) for (let a = -room; a <= room; a++) top = Math.max(top, score(t, i + a, j + b));
    return top;
  };
  const inside = (kind, x, y) => { // a building cut off by the edge of the picture could stand on several cells
    const { lean, size } = SHAPES[kind], off = size === 2 ? 1 : 0.5, [w, h] = size === 3 ? [SHAPES.honjo.w, SHAPES.honjo.h] : [size / 2, size / 2]; // half a large castle looks like a small one
    let n = 0;
    for (const b of [-1, -0.5, 0, 0.5, 1]) for (const a of [-1, -0.5, 0, 0.5, 1]) { const s = toPicture(camera, x + off + lean[0] + a * w, y + off + lean[1] + b * h); if (s.depth > 1 && s.u >= frame.left && s.v >= frame.top && s.u < frame.left + frame.width && s.v < frame.top + frame.height) n++; }
    return n >= 20; // of 25
  };
  const small = scorer(flat, SHAPES.shijo);
  for (const [kind, room] of [['honjo', 2], ['shijo', 2], ['bakusha', 1]]) {
    const shape = SHAPES[kind], score = scorer(flat, { ...shape, least: shape.cells }), hits = [];
    for (let y = flat.y0 + 1; y < flat.y0 + flat.H / S - 1; y++) for (let x = flat.x0 + 1; x < flat.x0 + flat.W / S - 1; x++) {
      if (cellSize(camera, x, y) < shape.px) continue;
      for (let t = 0; t < TINTS.length; t++) {
        const v = best(score, kind, t, x, y, room);
        if (v < (kind === 'bakusha' && t > 2 ? 0.75 : shape.cells)) continue; // sunny grass and gold buttons look a little green and yellow
        if (kind === 'honjo' && Math.max(...[[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([a, b]) => best(small, 'shijo', t, x + a, y + b, 2))) > Math.max(0.68, v + 0.12)) continue; // a small castle
        hits.push({ kind, x, y, tint: TINTS[t], score: v });
      }
    }
    // the best cell first, and only then whether it counts: otherwise the cell next to it would take its place
    const mid = shape.size === 2 ? 1 : 0.5, refused = new Set();
    for (const o of hits.sort((a, b) => b.score - a.score)) {
      const c = cells(kind, o.x, o.y);
      if (c.some(k => used.has(k) || refused.has(k))) continue;
      const hidden = !inside(kind, o.x, o.y) || onButton(frame, toPicture(camera, o.x + mid, o.y + mid));
      if (kind === 'shijo' && !hidden) o.kind = campOrBranch(image, camera, o);
      if (hidden || !o.kind || !fits(o.kind, o.x, o.y)) { for (const k of c) (hidden ? used : refused).add(k); continue; } // a hidden castle is no small castle either
      for (const k of c) used.add(k);
      found.push(o);
    }
  }
  const own = found.find(o => o.tint === 'green' && o.kind === 'honjo'); // the best one: the player has one castle
  return found.filter(o => o.tint !== 'green' || o === own || o.kind === 'bakusha');
}

/**
 * The camera for which the buildings line up best with the cells. Every building stands on the same spot of its cells, so
 * their positions inside a cell all agree when distance and tilt are right; the shift then follows from that spot.
 * `agree` is 1 for a perfect line-up and near 0 for random positions.
 */
function lineUp(list, start, points, { far = 0.15, tilt = 0.06, steps = 40, near = null } = {}) {
  const marks = list.map(o => ({ u: o.u, v: o.v, ideal: SHAPES[o.kind].lean.map(l => l + (SHAPES[o.kind].size === 2 ? 0 : 0.5)) }));
  let best = { score: -1, camera: start, agree: 0 };
  for (let a = -steps; a <= steps; a++) for (let b = -steps; b <= steps; b++) {
    const d = start.far * Math.exp(far * a / steps), p = { ...start, far: d, tilt: (near ?? usualTilt(d)) + tilt * b / steps };
    const at = toMap(start, points[0].u, points[0].v), now = toMap(p, points[0].u, points[0].v); // keeps the first known spot where it was
    if (!at || !now) continue;
    p.x0 += at.x - now.x;
    p.y0 += at.y - now.y;
    const sum = [0, 0, 0, 0];
    for (const m of marks) {
      const g = toMap(p, m.u, m.v);
      if (!g) continue;
      const x = (g.x - m.ideal[0]) * 2 * Math.PI, y = (g.y - m.ideal[1]) * 2 * Math.PI;
      sum[0] += Math.cos(x); sum[1] += Math.sin(x); sum[2] += Math.cos(y); sum[3] += Math.sin(y);
    }
    const rx = Math.hypot(sum[0], sum[1]) / marks.length, ry = Math.hypot(sum[2], sum[3]) / marks.length, score = rx * ry;
    if (score <= best.score) continue;
    best = { score, agree: Math.min(rx, ry), camera: { ...p, x0: p.x0 - Math.atan2(sum[1], sum[0]) / 2 / Math.PI, y0: p.y0 - Math.atan2(sum[3], sum[2]) / 2 / Math.PI } };
  }
  // the line-up fixes the camera up to whole cells; the known spots decide which cell it is
  let shift = null;
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) {
    const p = { ...best.camera, x0: best.camera.x0 + dx, y0: best.camera.y0 + dy };
    const off = points.reduce((s, o) => { const g = toMap(p, o.u, o.v); return s + Math.min(4, Math.abs(g.x - o.x)) + Math.min(4, Math.abs(g.y - o.y)); }, 0);
    if (!shift || off < shift.off) shift = { off, p };
  }
  return { camera: shift.p, agree: best.agree, weight: best.score * list.length }; // the weight compares line-ups of different size: a few buildings agree by chance
}

/** Camera from two or more known spots alone. With three or more, one that does not go with the others is left out. */
function firstFit(points, frame) {
  const off = (camera, o) => { const g = toMap(camera, o.u, o.v); return g ? Math.hypot(g.x - o.x, g.y - o.y) : 99; };
  const possible = r => r && r.worst < 3 && r.camera.far < MAX_FAR && Object.values(r.camera).every(Number.isFinite);
  let use = points;
  if (points.length > 2) {
    let best = null;
    for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
      const r = fitCamera([points[a], points[b]], frame);
      if (!possible(r)) continue;
      const cost = points.reduce((s, o) => s + Math.min(4, off(r.camera, o)), 0);
      if (!best || cost < best.cost) best = { cost, camera: r.camera };
    }
    if (best) use = points.filter(o => off(best.camera, o) < 2.5);
  }
  const r = fitCamera(use, frame);
  return possible(r) ? { camera: r.camera, use } : { camera: null, use, far: r?.worst < 3 && r.camera.far >= MAX_FAR };
}

/** Buildings that are clear enough to measure with. The buttons of the game are at the edges of the picture. */
function marks(image, camera, frame) {
  return findAll(image, camera, frame).map(o => { const s = toPicture(camera, o.x, o.y); return { ...o, u: s.u, v: s.v }; })
    .filter(o => o.score > 0.5 && o.tint !== GREEN && o.u > frame.left + frame.width * 0.14 && o.u < frame.left + frame.width * 0.9 && o.v > frame.top + frame.height * 0.2 && o.v < frame.top + frame.height * 0.88);
}

/**
 * Cameras from one known spot, the best first: of all distances the game allows, only the right one lines the buildings up. Castles in
 * even rows line up at other distances too; there they are larger than their outlines, or look like small castles, and a picture of
 * almost nothing but small castles is unlikely.
 */
function fromOne(image, point, frame) {
  const all = [];
  for (let far = MAX_FAR / 1.2; far > 12; far /= 1.25) {
    const camera = cameraAt(point, far, frame), list = camera ? marks(image, camera, frame) : [];
    if (list.length < 8) continue;
    const r = lineUp(list, camera, [point], { far: 0.13, tilt: 0.03, steps: 24 });
    all.push({ camera: r.camera, weight: r.weight * (1 - 0.6 * list.filter(o => o.kind === 'shijo').length / list.length) * (1 - list.reduce((n, o) => n + o.spill, 0) / list.length) });
  }
  all.sort((a, b) => b.weight - a.weight);
  return all.filter((o, i) => o.weight > all[0].weight * 0.5 && !all.slice(0, i).some(b => Math.abs(Math.log(b.camera.far / o.camera.far)) < 0.2)).slice(0, 3);
}

/** Puts the camera in its exact place with the buildings. `agree` is null when there are too few of them to tell. */
function exactCamera(image, start, use, frame) {
  let camera = start, agree = null;
  for (let round = 0; round < 2; round++) {
    const list = marks(image, camera, frame);
    if (list.length < 8) return { camera: start, agree: null, lined: false, few: list };
    // one colour at a time as well: in some pictures one colour is mostly grid lines and buttons
    const groups = [list, ...TINTS.flatMap((_, t) => [list.filter(o => o.tint === t), list.filter(o => o.tint === t && o.kind === 'bakusha')])].filter((l, i, all) => l.length >= 8 && l.length !== all[i - 1]?.length);
    const r = groups.map(l => ({ ...lineUp(l, camera, use, round ? { far: 0.02, tilt: 0.015, steps: 16, near: camera.tilt } : {}), list: l })).reduce((a, b) => b.weight > a.weight ? b : a);
    if (r.list.length < 25 && r.agree < 2.4 / Math.sqrt(r.list.length)) return { camera: start, agree: null, lined: false, few: list }; // so few can line up by chance
    agree = r.agree;
    if (agree < (round ? SURE : 0.3)) return { camera: start, agree, lined: false, few: [] };
    camera = r.camera;
    for (let k = 0; k < 2; k++) {
      const ties = r.list.map(o => ({ ...o, ...toMap(camera, o.u, o.v) })).map(o => ({ u: o.u, v: o.v, ...snap(o) })).filter(o => o.miss < (k ? 0.22 : 0.32)).map(o => ({ u: o.u, v: o.v, x: o.ideal[0], y: o.ideal[1], weight: 0.5 }));
      if (ties.length >= 8) camera = fitCamera(ties, frame, { start: camera, loose: ties.length > 25 }).camera;
    }
  }
  return { camera, agree, lined: true, few: [] };
}

/**
 * The line-up leaves open which cell is which, and a spot may be pressed or typed a little off. Buildings keep clear of rivers,
 * mountains and castles, so on the right cells hardly any is in the way (1 to 5 % on real pictures) and one cell beside it far more.
 * `sure`: one shift within ten cells stands out like that; the camera is then moved there. Otherwise only a much better one close by
 * is taken. `share`: buildings in the way, 0 to 1.
 */
function onGround(image, camera, frame, fits) {
  const list = marks(image, camera, frame).map(o => ({ ...o, ...snap(o) })).filter(o => o.miss < 0.3), known = new Map(), tries = [];
  const clear = (kind, x, y) => { const k = `${kind} ${x},${y}`; if (!known.has(k)) known.set(k, !!fits(kind, x, y)); return known.get(k); };
  for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) { const n = list.reduce((n, o) => n + !clear(o.kind, o.at[0] + dx, o.at[1] + dy), 0); tries.push({ dx, dy, n, cost: n + Math.hypot(dx, dy) / 2 }); } // a small mistake is more likely than a big one
  const now = tries.find(t => !t.dx && !t.dy), [best, next] = tries.sort((a, b) => a.cost - b.cost);
  const sure = list.length >= 20 && best.n <= list.length * 0.12 && next.cost - best.cost >= Math.max(4, list.length * 0.03);
  const close = tries.find(t => Math.max(Math.abs(t.dx), Math.abs(t.dy)) < 3), to = sure ? best : now.n - close.n >= 5 && close.n <= now.n / 2 ? close : now;
  return { camera: { ...camera, x0: camera.x0 + to.dx, y0: camera.y0 + to.dy }, sure, share: list.length < 20 ? 0 : to.n / list.length };
}

/**
 * Buildings in a picture. `points` are known spots {x, y, u, v}: one is enough when many buildings are in sight, and they only have to be
 * roughly right, because the buildings themselves put the camera in its exact place. `fits(kind, x, y)` tells whether a building
 * can stand there.
 * `problem`: 'more' when one spot is not enough, 'far' when the game does not draw castles at this distance, 'spots' when no
 * line-up goes with the spots, 'apart' when the spots do not go with each other and the ground does not tell which one is right, 'ground' when
 * many buildings would stand in rivers and mountains (then the place is probably wrong), otherwise ''.
 * `miss`: how far each spot is off, in cells. `agree` is null with too few buildings to tell.
 */
export function readPicture(image, points, frame, fits = () => true) {
  const missed = camera => points.map(o => { const g = toMap(camera, o.u, o.v); return g ? Math.hypot(g.x - o.x, g.y - o.y) : 99; });
  const placed = r => { if (r?.lined) Object.assign(r, onGround(image, r.camera, frame, fits)); return r; };
  const together = r => missed(r.camera).filter(m => m < 1.6).length > 1;
  const first = points.length > 1 ? firstFit(points, frame) : { camera: null };
  let r = first.camera && placed(exactCamera(image, first.camera, first.use, frame));
  if (!r || (r.agree !== null && !r.sure && !(r.lined && together(r)))) for (const p of points.slice(0, 4)) { // one of the spots may be wrong
    for (const { camera } of fromOne(image, p, frame)) {
      const exact = placed(exactCamera(image, camera, [p], frame));
      if (exact.lined && (exact.sure || !r?.lined)) r = exact;
      if (r?.sure) break;
    }
    if (r?.sure) break;
  }
  if (!r) return { camera: null, found: [], agree: null, miss: [], problem: points.length < 2 ? 'more' : first.far ? 'far' : 'spots' };
  const { camera } = r, miss = missed(camera);
  // with only a few buildings there is no line-up to rely on: read them only if most stand where buildings have to stand
  const exact = r.few.filter(o => o.miss < 0.25), plain = new Set(exact.map(o => `${o.kind} ${o.at}`));
  const found = r.lined ? onCells(image, camera, frame, fits) : r.agree === null && exact.length > r.few.length * 0.6 ? onCells(image, camera, frame, fits).filter(o => plain.has(`${o.kind} ${o.x},${o.y}`)) : [];
  const problem = r.agree !== null && !r.lined ? 'spots' : r.sure ? '' : points.length > 1 && !together(r) ? 'apart' : r.share > 0.2 ? 'ground' : '';
  return { camera, found, agree: r.agree, sure: !!r.sure, miss, problem };
}
