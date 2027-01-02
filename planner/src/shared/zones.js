// Areas the map data does not contain, added from what the game shows (zones.json).
import spec from '../../zones.json' with { type: 'json' };
import { MAP_W, cellKey } from './map.js';

/** Gates whose level after they are taken is known: name -> levels they go up (0: none). GATE_GUESS: not yet seen after it went up. */
export const GATE_PLUS = new Map(spec.gates.map(g => [g.place, g.plus])), GATE_GUESS = new Set(spec.gates.filter(g => g.guess).map(g => g.place));
const sure = new Set([...spec.war, ...spec.strategic].flatMap(z => z.confirmed.map(([x, y]) => cellKey(x, y))));

/** What lies on each cell: the map data plus the war zones. `cells` is changed in place, so the picture shows them too. */
export function groundOf(cells, classes) {
  const land = classes.findIndex(c => c.id === 'land'), war = classes.findIndex(c => c.id === 'contest');
  const guess = { ...classes[war], name: `${classes[war].name}（推定）`, estimated: true }, guessed = new Set();
  for (const { area: a } of spec.war) for (let y = a.y0; y <= a.y1; y++) for (let x = a.x0; x <= a.x1; x++) {
    const key = cellKey(x, y);
    if (cells[key] !== land) continue;
    cells[key] = war;
    if (!sure.has(key)) guessed.add(key);
  }
  return (x, y) => guessed.has(y * MAP_W + x) ? guess : classes[cells[y * MAP_W + x]];
}

/** Areas around castles where the main castle cannot be moved to. */
export function strategicAreas(places) {
  return spec.strategic.flatMap(z => {
    const p = places.find(q => q.name === z.place);
    return p ? [{ name: z.place, x0: p.xmin - z.cells, y0: p.ymin - z.cells, x1: p.xmax + z.cells, y1: p.ymax + z.cells }] : [];
  });
}
export const inArea = (areas, x, y) => areas.find(a => x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1) ?? null;
/** Inside a war zone, its roads included: nothing but defences is ever built there. */
export const inWar = (x, y) => !!inArea(spec.war.map(z => z.area), x, y);
