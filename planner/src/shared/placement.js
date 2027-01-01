import { MAP_W, MAP_H, cellKey, inMap } from './map.js';
import { FACILITY, footprint } from './facilities.js';

/** cell -> item, for every item except the ones in `skip`. */
export function buildOccupancy(items, skip) {
  const map = new Map();
  for (const it of items) {
    if (skip?.has(it.id)) continue;
    const r = footprint(FACILITY.get(it.t), it.x, it.y);
    for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) map.set(cellKey(x, y), it);
  }
  return map;
}

/** cell -> castle or gate that belongs to the game itself. */
export function buildPlaceIndex(places) {
  const map = new Map();
  for (const p of places) for (let y = p.ymin; y <= p.ymax; y++) for (let x = p.xmin; x <= p.xmax; x++) map.set(cellKey(x, y), p);
  return map;
}

/**
 * Can this facility stand here?
 * errors forbid the placement (overlap, off the map); warnings only mark it red, because the terrain data
 * says nothing certain about what the game lets you build on.
 */
export function checkPlacement(spec, x, y, { occupied, placeIndex, terrainAt } = {}) {
  const rect = footprint(spec, x, y);
  const errors = new Set(), warnings = new Set(), bad = [];
  for (let cy = rect.y0; cy <= rect.y1; cy++) for (let cx = rect.x0; cx <= rect.x1; cx++) {
    if (!inMap(cx, cy)) {
      errors.add(`マップの外です（x: 0〜${MAP_W - 1}、y: 0〜${MAP_H - 1}）`);
      bad.push([cx, cy]);
      continue;
    }
    const key = cellKey(cx, cy);
    const other = occupied?.get(key);
    const place = placeIndex?.get(key);
    const terrain = terrainAt?.(cx, cy);
    if (other) errors.add(`${FACILITY.get(other.t).name}${other.n ? `「${other.n}」` : ''}（${other.x},${other.y}）と重なっています`);
    if (place) errors.add(`${place.name}と重なっています`);
    if (terrain && !place) {
      if (terrain.rule === 'blocked') warnings.add(`通れない地形です（${terrain.name}）`);
      else if (terrain.rule === 'unconfirmed') warnings.add(terrain.reason);
    }
    if (other || place || (terrain && !place && terrain.rule !== 'normal')) bad.push([cx, cy]);
  }
  return { rect, bad, errors: [...errors], warnings: [...warnings], ok: errors.size === 0 };
}
