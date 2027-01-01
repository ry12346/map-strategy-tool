import spec from '../../facilities.json' with { type: 'json' };

export const FACILITIES = spec.facilities;
export const FACILITY = new Map(FACILITIES.map(f => [f.id, f]));
export const MAX_RANGE = 30;

export const FACTIONS = [
  { id: 'own', name: '自軍', color: '#2f6fed', dark: '#173f94' },
  { id: 'ally', name: '同盟', color: '#0f8f5f', dark: '#075438' },
  { id: 'enemy', name: '敵', color: '#dc3a2f', dark: '#86170f' },
  { id: 'neutral', name: '中立', color: '#6d7885', dark: '#3b444e' }
];
export const FACTION = new Map(FACTIONS.map(f => [f.id, f]));

/** Occupied cells as an inclusive rectangle, from the cell the game uses as the coordinate. */
export function footprint(spec, x, y) {
  const off = spec.anchor === 'center' ? (spec.size - 1) / 2 : 0;
  return { x0: x - off, y0: y - off, x1: x - off + spec.size - 1, y1: y - off + spec.size - 1 };
}

/** Range in cells outside the footprint: confirmed value, else the value typed into the plan, else null. */
export function effectCells(spec, ranges) {
  if (spec.range.status === 'confirmed') return spec.range.cells;
  if (spec.range.status === 'unconfirmed') return ranges?.[spec.id] ?? null;
  return null;
}
export function effectRect(spec, x, y, ranges) {
  const n = effectCells(spec, ranges);
  if (!n) return null;
  const f = footprint(spec, x, y);
  return { x0: f.x0 - n, y0: f.y0 - n, x1: f.x1 + n, y1: f.y1 + n };
}
