// Copy the castle and gate list out of ../pk3_embedded_data.js (read only) into data/pk3-places.json.
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../../pk3_embedded_data.js', import.meta.url), 'utf8'), context);
const d = context.window.PK3_EMBEDDED;
const pick = kind => p => ({
  id: p.id, name: p.name, kind, level: p.level, province: p.province_names,
  cx: p.center_x, cy: p.center_y, xmin: p.xmin, ymin: p.ymin, xmax: p.xmax, ymax: p.ymax
});
const places = [...d.cities.map(pick('city')), ...d.gates.map(pick('gate'))];
writeFileSync(new URL('../data/pk3-places.json', import.meta.url), '[\n' + places.map(p => JSON.stringify(p)).join(',\n') + '\n]\n');
console.log(`${places.length} places`);
