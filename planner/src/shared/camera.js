// The game's camera: where a cell appears in a screenshot, and the way back.
// Measured on four screenshots: the lens never changes, and the further the camera is away the flatter it looks.
// p = { f: lens in pixels, cu, cv: middle of the game picture, tilt, far: distance in cells, x0, y0: the spot in the middle }

const R2 = Math.SQRT2, LENS = 1.8215; // lens length as a multiple of the height of the game picture
const TILT = [[9, 0.806], [36.1, 0.782], [85.8, 0.613]]; // distance -> tilt
/** The tilt the game uses at this distance. */
export function usualTilt(far) {
  const i = far < TILT[1][0] ? 0 : 1, [a, b] = [TILT[i], TILT[i + 1]];
  return Math.min(0.82, Math.max(0.45, a[1] + (b[1] - a[1]) * (far - a[0]) / (b[0] - a[0])));
}

// The wheel moves the game's camera away by about 9.6 % a step, from 8.7 cells. Castles are drawn up to step 25 (86 cells), then only
// symbols; measured on screenshots and with the counts of a player. The rest is room for spots that were pressed roughly.
export const MAX_FAR = 115;

/** Grid position -> picture. `depth` is the distance along the view; nothing is visible when it is not positive. */
export function toPicture(p, x, y) {
  const r = (x - p.x0 - (y - p.y0)) / R2, a = -(x - p.x0 + y - p.y0) / R2, depth = p.far + a * Math.cos(p.tilt);
  return { u: p.cu + p.f * r / depth, v: p.cv - p.f * a * Math.sin(p.tilt) / depth, depth };
}
/** Picture -> grid position, or null above the horizon. */
export function toMap(p, u, v) {
  const k = (p.cv - v) / (p.f * Math.sin(p.tilt)), rest = 1 - k * Math.cos(p.tilt);
  if (rest < 0.05) return null;
  const a = k * p.far / rest, r = (u - p.cu) * (p.far + a * Math.cos(p.tilt)) / p.f;
  return { x: p.x0 + (r - a) / R2, y: p.y0 - (r + a) / R2 };
}
/** Length of one cell side near this spot, in pixels. */
export const cellSize = (p, x, y) => p.f / Math.max(1, toPicture(p, x, y).depth);

/** The game's camera at this distance, placed so that the known spot {x, y} appears at its {u, v}. */
export function cameraAt(point, far, frame) {
  const p = { f: LENS * frame.height, cu: frame.left + frame.width / 2, cv: frame.top + frame.height / 2, tilt: usualTilt(far), far, x0: 0, y0: 0 }, at = toMap(p, point.u, point.v);
  return at && { ...p, x0: point.x - at.x, y0: point.y - at.y };
}

const pack = p => [Math.log(p.f), p.cu, p.cv, p.tilt, Math.log(p.far), p.x0, p.y0];
const unpack = q => ({ f: Math.exp(q[0]), cu: q[1], cv: q[2], tilt: q[3], far: Math.exp(q[4]), x0: q[5], y0: q[6] });

/**
 * Camera that puts each point {x, y} of the map on its {u, v} in the picture. Two points are enough, because the lens
 * and the usual tilt are known; `frame` is the game picture inside the image: {left, top, width, height}.
 */
export function fitCamera(points, frame, { start = null, loose = false } = {}) {
  if (points.length < 2) return null;
  const unit = frame.height / 715, cu = frame.left + frame.width / 2, cv = frame.top + frame.height / 2, lens = Math.log(LENS * frame.height);
  const residuals = q => {
    const p = unpack(q), out = [];
    for (const o of points) {
      const s = toPicture(p, o.x, o.y), w = (o.weight ?? 1) / (1.5 * unit);
      if (s.depth < 0.5) out.push(1e3, 1e3); else out.push((s.u - o.u) * w, (s.v - o.v) * w);
    }
    const k = loose ? 0.1 : 1;
    out.push((q[0] - lens) / 0.02 * k, (q[1] - cu) / (4 * unit) * k, (q[2] - cv) / (4 * unit) * k, (q[3] - usualTilt(p.far)) / 0.015 * k);
    return out;
  };
  let best = null;
  const starts = start ? [pack(start)] : [5, 9, 18, 36, 60, 86, 130].map(far => {
    const p = { f: Math.exp(lens), cu, cv, tilt: usualTilt(far), far, x0: 0, y0: 0 }, at = toMap(p, points[0].u, points[0].v) ?? { x: 0, y: 0 };
    return pack({ ...p, x0: points[0].x - at.x, y0: points[0].y - at.y });
  });
  for (const q of starts) { const r = minimize(residuals, q); if (!best || r.cost < best.cost) best = r; }
  const p = unpack(best.q);
  const miss = points.map(o => { const s = toPicture(p, o.x, o.y); return Math.hypot(s.u - o.u, s.v - o.v) / cellSize(p, o.x, o.y); });
  return { camera: p, miss, worst: Math.max(...miss) }; // miss: distance of each point in cells
}

/** Levenberg-Marquardt with numeric derivatives; the problem has seven unknowns. */
function minimize(residuals, q) {
  const n = q.length, sum = r => r.reduce((s, v) => s + v * v, 0);
  let r = residuals(q), cost = sum(r), damp = 1e-2;
  for (let round = 0; round < 80; round++) {
    const cols = q.map((v, i) => { const step = 1e-5 * Math.max(1, Math.abs(v)), t = [...q]; t[i] += step; return residuals(t).map((b, k) => (b - r[k]) / step); });
    const H = cols.map(a => cols.map(b => a.reduce((s, v, k) => s + v * b[k], 0))), g = cols.map(a => a.reduce((s, v, k) => s + v * r[k], 0));
    let better = false;
    for (let t = 0; t < 8 && !better; t++) {
      const d = solve(H.map((row, i) => row.map((v, k) => i === k ? v * (1 + damp) + 1e-12 : v)), g.map(v => -v)), next = q.map((v, i) => v + d[i]), nr = residuals(next), c = sum(nr);
      if (c < cost) { better = cost - c > 1e-9 * cost; q = next; r = nr; cost = c; damp = Math.max(1e-9, damp / 6); if (!better) return { q, cost }; } else damp *= 5;
    }
    if (!better) break;
  }
  return { q, cost };
}
function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let top = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[top][c])) top = i;
    [M[c], M[top]] = [M[top], M[c]];
    for (let i = 0; i < n; i++) if (i !== c) { const k = M[i][c] / (M[c][c] || 1e-12); for (let j = c; j <= n; j++) M[i][j] -= k * M[c][j]; }
  }
  return M.map((row, i) => row[n] / (row[i] || 1e-12));
}

/** The game picture without the title bar of its window: the bar is a strip of one plain colour. */
export function gameFrame({ data, width, height }) {
  let top = 0;
  for (let y = 0; y < Math.min(90, height >> 2); y++) {
    let same = 0, n = 0;
    const at = (x, c) => data[(y * width + x) * 4 + c], mid = Math.round(width * 0.6);
    for (let x = Math.round(width * 0.3); x < width * 0.85; x += 7) { n++; if (Math.abs(at(x, 0) - at(mid, 0)) + Math.abs(at(x, 1) - at(mid, 1)) + Math.abs(at(x, 2) - at(mid, 2)) < 12) same++; }
    if (same < n * 0.98) break;
    top = y + 1;
  }
  return { left: 0, top: top > height * 0.01 ? top : 0, width, height: height - top };
}
