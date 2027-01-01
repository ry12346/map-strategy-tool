import spec from '../../terrain.json' with { type: 'json' };
import { MAP_W, MAP_H } from '../shared/map.js';
import { groundOf } from '../shared/zones.js';

const CLASSES = spec.classes;
const FLAT = new Set(['sea', 'outside', 'city', 'gate', 'unseen']);

async function readBytes() {
  const inline = document.getElementById('terrain-data');
  const packed = inline
    ? new Blob([Uint8Array.from(atob(inline.textContent.trim()), c => c.charCodeAt(0))])
    : await fetch(`/terrain.bin?v=${__TERRAIN_HASH__}`).then(r => { if (!r.ok) throw new Error(`terrain ${r.status}`); return r.blob(); });
  return new Uint8Array(await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
/** One pixel per cell; the view draws it through the slanted map transform, so cells stay sharp at any zoom. */
export async function loadTerrain() {
  const cells = await readBytes();
  if (cells.length !== MAP_W * MAP_H) throw new Error('terrain size');
  const ground = groundOf(cells, CLASSES); // before painting: it adds the war zones
  const full = canvas(MAP_W, MAP_H), ctx = full.getContext('2d'), image = ctx.createImageData(MAP_W, MAP_H);
  const px = new Uint32Array(image.data.buffer);
  const table = CLASSES.map(c => Array.from({ length: 16 }, (_, k) => {
    const grain = FLAT.has(c.id) ? 0 : (k / 15 - 0.5) * 10;
    const [r, g, b] = c.color.map(v => Math.max(0, Math.min(255, Math.round(v + grain))));
    return (255 << 24 | b << 16 | g << 8 | r) >>> 0;
  }));
  for (let y = 0, i = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++, i++) px[i] = table[cells[i]][(Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 7 & 15];
  ctx.putImageData(image, 0, 0);
  const levels = [full];
  for (let k = 1; k < 3; k++) {
    const src = levels[k - 1], c = canvas(src.width >> 1, src.height >> 1), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    levels.push(c);
  }
  return {
    levels,
    at: (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H ? ground(x, y) : null
  };
}
