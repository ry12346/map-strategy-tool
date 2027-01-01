// Draws a picture like a zoomed-out game screen: green ground, one colour per side, every building on its cells.
// Real screenshots show the names of other players, so none is kept in the repository.
import { crc32, deflateSync } from 'node:zlib';
import { toMap, toPicture } from '../src/shared/camera.js';

const COLORS = { red: [204, 84, 62], blue: [70, 116, 180], teal: [76, 164, 150], yellow: [176, 176, 84], green: [136, 190, 136] };
const SIZE = { eisho: [2, 0.55, 0.5, -0.06, -0.06], honjo: [3, 0.85, 0.95, -0.06, -0.06], shijo: [2, 0.55, 0.5, -0.06, -0.06], bakusha: [1, 0.17, 0.19, -0.16, -0.27] }; // cells, half width and height, lean
export const CAMERA = { f: 1302.4, cu: 774.5, cv: 388.5, tilt: 0.782, far: 36.1 };

/** `list`: {kind, x, y, tint}; `camera` needs x0 and y0, the spot of the map in the middle of the picture. */
export function gamePicture(camera, list, { width = 1549, height = 746, bar = 31 } = {}) {
  const data = new Uint8ClampedArray(width * height * 4), at = new Map();
  for (const o of list) {
    const [n, w, h, lx, ly] = SIZE[o.kind], off = n === 2 ? 1 : 0.5, b = { cx: o.x + off + lx, cy: o.y + off + ly, w, h, color: COLORS[o.tint].map(c => o.kind === 'eisho' ? c * 0.82 : c) }; // a clan camp is duller
    for (let y = o.y - 2; y <= o.y + 2; y++) for (let x = o.x - 2; x <= o.x + 2; x++) { const k = `${x},${y}`; at.set(k, [...(at.get(k) ?? []), b]); }
  }
  for (let v = 0; v < height; v++) for (let u = 0; u < width; u++) {
    let c = [243, 243, 243];
    if (v >= bar) {
      const g = toMap(camera, u + 0.5, v + 0.5), hit = g && at.get(`${Math.floor(g.x)},${Math.floor(g.y)}`)?.find(b => Math.abs(g.x - b.cx) < b.w && Math.abs(g.y - b.cy) < b.h);
      c = hit ? hit.color : [58 + (u * 7 + v * 3) % 9, 92 + (u * 5 + v * 11) % 11, 44];
    }
    data.set([...c, 255], (v * width + u) * 4);
  }
  for (const o of list.filter(o => o.kind === 'eisho' || o.named)) { // its name: white signs on a dark strip right below
    const s = toPicture(camera, o.x + 1, o.y + 1);
    for (let v = Math.round(s.v) + 9; v < s.v + 25; v++) for (let u = Math.round(s.u) - 34; u < s.u + 34; u++) if (u >= 0 && v >= bar && u < width && v < height) data.set(v % 16 > 3 && u % 9 < 2 ? [240, 240, 240, 255] : [30, 40, 34, 255], (v * width + u) * 4);
  }
  return { data, width, height };
}
export function png({ data, width, height }) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(data.buffer, y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  const chunk = (type, body) => { const b = Buffer.concat([Buffer.from(type), body]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(body.length); crc.writeUInt32BE(crc32(b)); return Buffer.concat([len, b, crc]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
