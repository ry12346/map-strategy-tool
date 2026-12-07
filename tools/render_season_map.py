"""Render a season's map image from its terrain raster (needs numpy and Pillow).

The image uses the linear part of the app's PK2 game-to-image transform (gameToWorld without its offset),
so both seasons are oriented alike. The offset is chosen so that the playable land (every non-sea cell, mountains and
rivers included, connected to a facility without crossing open sea) fits with a margin. Land that is
not connected to any facility (neighbouring provinces outside play) is drawn muted. Markers and labels are drawn
by the app, not baked in.

This is not how the PK2 map.png was made: that image has been the same finished PNG since the first release,
and its generator, palette and interpolation are unknown (the app's transform only places game coordinates on
the finished image). The colours here are per-terrain-class medians sampled from map.png through that transform,
and the sampling (nearest cell, 2x2 supersampling, per-cell grain) is this tool's own, so the PK3 image only
resembles the PK2 one.

Writes the PNG and prints the display transform to paste into the season config (seasons.js).
"""
import argparse
from collections import deque
import hashlib
import json
from pathlib import Path
import re
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from decode_res_grid import decode  # noqa: E402

PK2_LINEAR = (1.2761893137143974, -1.1086900344981845, 0.6801900753291124, 0.5251276563399424)

PALETTE = {  # RGB per terrain class (PK2 map image medians)
    'sea': (36, 70, 92), 'outside': (78, 88, 90), 'wall': (82, 84, 78), 'river': (64, 119, 154),
    'tributary': (55, 96, 123), 'bank': (143, 120, 94), 'shoal': (120, 155, 158), 'waterway': (86, 127, 144),
    'empty': (180, 187, 159), 'wood': (171, 193, 155), 'stone': (186, 184, 162), 'food': (199, 197, 152),
    'iron': (179, 184, 176), 'silver': (184, 189, 162), 'road': (202, 171, 105), 'town': (175, 132, 92),
    'contest': (150, 112, 92), 'reed': (120, 140, 110), 'city': (132, 43, 39), 'gate': (197, 133, 29),
}


def terrain_class(value):
    if value == 0: return 'wall'
    if value == 1: return 'empty'
    if 2 <= value <= 11: return 'wood'
    if 12 <= value <= 21: return 'stone'
    if 22 <= value <= 31: return 'food'
    if 32 <= value <= 41: return 'iron'
    if 42 <= value <= 46: return 'silver'
    if value == 47: return 'river'
    if 48 <= value <= 61: return 'wall'
    if value in (62, 194): return 'waterway'
    if value == 64: return 'bank'
    if 65 <= value <= 70 or value == 200: return 'reed'
    if value == 195: return 'shoal'
    if value == 196: return 'tributary'
    if value == 197: return 'sea'
    if value == 198: return 'road'
    if value == 199: return 'town'
    if value == 201: return 'contest'
    return 'wall'


def load_embedded(path):
    text = path.read_text(encoding='utf-8')
    data, _ = json.JSONDecoder().raw_decode(text[text.index('=') + 1:])
    name = re.match(r'window\.(\w+)\s*=', text)[1]
    for key, value in re.findall(r'window\.' + name + r'\.(\w+)\s*=\s*([^\n]*);', text):
        data[key] = json.loads(value)
    return data


def playable_mask(data, grid, width, height, sea_value=197):
    """Non-sea cells 8-connected to a facility centre; sea-route cells count as connections."""
    size = width * height
    runs = data.get('seaRouteRuns') or []
    mask = bytearray(b'\x01' * size)
    for i, v in enumerate(grid):
        if v == sea_value: mask[i] = 0
    for k in range(0, len(runs), 2):
        mask[runs[k]:runs[k] + runs[k + 1]] = b'\x01' * runs[k + 1]
    seen = bytearray(size)
    queue = deque()
    for f in data['cities'] + data['gates']:
        i = int(f['center_y']) * width + int(f['center_x'])
        if mask[i] and not seen[i]:
            seen[i] = 1
            queue.append(i)
    while queue:
        i = queue.popleft()
        x, y = i % width, i // width
        for dy in (-1, 0, 1):
            ny = y + dy
            if ny < 0 or ny >= height: continue
            for dx in (-1, 0, 1):
                nx = x + dx
                if (dx or dy) and 0 <= nx < width:
                    j = ny * width + nx
                    if mask[j] and not seen[j]:
                        seen[j] = 1
                        queue.append(j)
    return np.frombuffer(bytes(seen), np.uint8).astype(bool).reshape(height, width)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--res', type=Path, required=True)
    ap.add_argument('--embedded', type=Path, required=True, help='season data written by build_season_data.py')
    ap.add_argument('--out', type=Path, required=True)
    ap.add_argument('--margin', type=int, default=90, help='display pixels around the playable land')
    ap.add_argument('--allow-short-res', action='store_true')
    a = ap.parse_args()
    width, height, grid, short = decode(a.res.read_bytes(), allow_short=True)
    if short and not a.allow_short_res:
        raise SystemExit(f'res.sbytes has missing cells {short[:4]}; pass --allow-short-res')
    data = load_embedded(a.embedded)
    g = np.frombuffer(bytes(grid), np.uint8).reshape(height, width)
    playable = playable_mask(data, grid, width, height)

    names = list(PALETTE)
    lut_class = np.array([names.index(terrain_class(v)) for v in range(256)], np.uint8)
    cls = lut_class[g]
    land = (g != 0) & (g != 197)
    cls[land & ~playable] = names.index('outside')
    for f in data['cities'] + data['gates']:
        k = names.index('city' if str(f.get('kind')) == '1' else 'gate')
        cls[int(f['ymin']):int(f['ymax']) + 1, int(f['xmin']):int(f['xmax']) + 1] = k
    colors = np.array([PALETTE[n] for n in names], np.float32)
    ys, xs = np.mgrid[0:height, 0:width].astype(np.int64)
    noise = ((xs * 73856093) ^ (ys * 19349663)) & 1023
    noise = (noise.astype(np.float32) / 1023.0 - 0.5) * 14.0
    flat = np.isin(cls, [names.index(n) for n in ('sea', 'outside', 'city', 'gate')])
    noise[flat] = 0

    m00, m01, m10, m11 = PK2_LINEAR
    py, px = np.nonzero(playable)
    cx = np.concatenate([px, px + 1, px, px + 1]).astype(np.float64)
    cy = np.concatenate([py, py, py + 1, py + 1]).astype(np.float64)
    wx, wy = m00 * cx + m01 * cy, m10 * cx + m11 * cy
    tx = -float(np.floor(wx.min())) + a.margin
    ty = -float(np.floor(wy.min())) + a.margin
    out_w = int(np.ceil(wx.max() + tx)) + a.margin
    out_h = int(np.ceil(wy.max() + ty)) + a.margin
    det = m00 * m11 - m01 * m10
    im00, im01, im10, im11 = m11 / det, -m01 / det, -m10 / det, m00 / det

    image = np.zeros((out_h, out_w, 3), np.float32)
    ss = 2  # 2x2 supersampling
    for row0 in range(0, out_h, 256):
        row1 = min(out_h, row0 + 256)
        acc = np.zeros((row1 - row0, out_w, 3), np.float32)
        for sy in range(ss):
            for sx in range(ss):
                v, u = np.mgrid[row0:row1, 0:out_w].astype(np.float64)
                u = u + (sx + 0.5) / ss - tx
                v = v + (sy + 0.5) / ss - ty
                gx = np.floor(im00 * u + im01 * v).astype(np.int64)
                gy = np.floor(im10 * u + im11 * v).astype(np.int64)
                inside = (gx >= 0) & (gx < width) & (gy >= 0) & (gy < height)
                gxc, gyc = np.clip(gx, 0, width - 1), np.clip(gy, 0, height - 1)
                c = colors[cls[gyc, gxc]] + noise[gyc, gxc][..., None]
                c[~inside] = PALETTE['sea']
                acc += c
        image[row0:row1] = acc / (ss * ss)
    png = Image.fromarray(np.clip(image + 0.5, 0, 255).astype(np.uint8), 'RGB')
    png.save(a.out, optimize=True)
    transform = {'m00': m00, 'm01': m01, 'm10': m10, 'm11': m11, 'tx': tx, 'ty': ty,
                 'im00': im00, 'im01': im01, 'im10': im10, 'im11': im11}
    print(json.dumps({'image': str(a.out), 'displayWidth': out_w, 'displayHeight': out_h, 'transform': transform,
                      'playable_cells': int(playable.sum()), 'png_sha256': hashlib.sha256(a.out.read_bytes()).hexdigest()}, ensure_ascii=False))


if __name__ == '__main__':
    main()
