// PK3 map geometry. A cell (x, y) covers [x, x+1) x [y, y+1), so the cell under a point is floor(), never round().
export const SEASON = 'pk3';
export const MAP_W = 2000;
export const MAP_H = 3250;

// Same orientation as the existing tool (seasons.js, pk3): x+1 goes down-right, y+1 goes down-left.
export const T = {
  m00: 1.2761893137143974, m01: -1.1086900344981845, m10: 0.6801900753291124, m11: 0.5251276563399424, tx: 1836, ty: -633
};
const DET = T.m00 * T.m11 - T.m01 * T.m10;
export const DISPLAY = { width: 2623, height: 1687 }; // frame that holds all playable land

export function gridToWorld(x, y) {
  return { x: T.m00 * x + T.m01 * y + T.tx, y: T.m10 * x + T.m11 * y + T.ty };
}
export function worldToGrid(x, y) {
  const dx = x - T.tx, dy = y - T.ty;
  return { x: (T.m11 * dx - T.m01 * dy) / DET, y: (T.m00 * dy - T.m10 * dx) / DET };
}
export function inMap(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < MAP_W && y >= 0 && y < MAP_H;
}
export const cellKey = (x, y) => y * MAP_W + x;

/** Cells on the straight line between two cells, both ends included. */
export function cellsBetween(x0, y0, x1, y1) {
  const out = [];
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  for (;;) {
    out.push([x, y]);
    if (x === x1 && y === y1) return out;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
}

/** "1000,1500", "1000 1500" or full-width input -> [x, y], otherwise null. */
export function parseCoordinate(text) {
  const t = String(text ?? '').normalize('NFKC'), m = t.match(/(?<![\d.-])(\d{1,4})\s*[,、]\s*(\d{1,4})(?![\d.])/) ?? t.match(/^[（(\s]*(\d{1,4})[\s/]+(\d{1,4})[)）\s]*$/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
