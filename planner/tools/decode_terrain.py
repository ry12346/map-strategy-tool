"""Recover the terrain class of every PK3 cell from pk3_map.png (needs numpy and Pillow).

The embedded PK3 data only says whether a cell is passable. The terrain class itself is not stored anywhere,
but pk3_map.png was drawn by ../tools/render_season_map.py with a fixed palette, a fixed per-cell grain and 2x2
supersampling, so each pixel is the mean of four known cells. This tool solves that backwards and then
re-renders the image from the result: the output is written only if every pixel matches.

Resource types are then thrown away: the picture shows them, but they do not match the live game (checked in the game at
1055,1686, which is empty ground there and iron here), while castles, towns and roads line up with the facility
list. Every ordinary cell becomes "land".

Input files are read only. Output: data/pk3-terrain.bin.gz (one byte per cell, row by row, gzip).
"""
import gzip
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'tools'))
from render_season_map import PALETTE, PK2_LINEAR, load_embedded  # noqa: E402

W, H, TX, TY = 2000, 3250, 1836.0, -633.0  # seasons.js, pk3
NAMES = list(PALETTE)
FLAT = ('sea', 'outside', 'city', 'gate')
UNKNOWN = 255
RESOURCES = ('empty', 'wood', 'stone', 'food', 'iron', 'silver')
KEPT = ['land' if n == 'empty' else n for n in NAMES if n == 'empty' or n not in RESOURCES] + ['unseen']  # order of terrain.json


def sample_cells(out_w, out_h):
    """Flat cell index of each of the four samples of each pixel (-1 outside the grid)."""
    m00, m01, m10, m11 = PK2_LINEAR
    det = m00 * m11 - m01 * m10
    im00, im01, im10, im11 = m11 / det, -m01 / det, -m10 / det, m00 / det
    cells = np.empty((out_h * out_w, 4), np.int32)
    k = 0
    for sy in range(2):
        for sx in range(2):
            v, u = np.mgrid[0:out_h, 0:out_w].astype(np.float64)
            u = u + (sx + 0.5) / 2 - TX
            v = v + (sy + 0.5) / 2 - TY
            gx = np.floor(im00 * u + im01 * v).astype(np.int64)
            gy = np.floor(im10 * u + im11 * v).astype(np.int64)
            ok = (gx >= 0) & (gx < W) & (gy >= 0) & (gy < H)
            cells[:, k] = np.where(ok, gy * W + gx, -1).ravel()
            k += 1
    return cells


def main():
    data = load_embedded(ROOT / 'pk3_embedded_data.js')
    image = np.asarray(Image.open(ROOT / 'pk3_map.png').convert('RGB'))
    out_h, out_w = image.shape[:2]
    pixels = image.reshape(-1, 3).astype(np.float32)
    colors = np.array([PALETTE[n] for n in NAMES], np.float32)
    ys, xs = np.mgrid[0:H, 0:W].astype(np.int64)
    noise = ((xs * 73856093) ^ (ys * 19349663)) & 1023
    noise = ((noise.astype(np.float32) / 1023.0 - 0.5) * 14.0).ravel()
    grainy = np.array([n not in FLAT for n in NAMES])

    cells = sample_cells(out_w, out_h)
    cls = np.full(W * H + 1, UNKNOWN, np.uint8)  # the extra slot stands for "outside the grid"
    cls[W * H] = NAMES.index('sea')
    cells[cells < 0] = W * H
    noise = np.append(noise, np.float32(0))
    for f in data['cities'] + data['gates']:
        k = NAMES.index('city' if str(f.get('kind')) == '1' else 'gate')
        for y in range(int(f['ymin']), int(f['ymax']) + 1):
            cls[y * W + int(f['xmin']):y * W + int(f['xmax']) + 1] = k

    covered = np.zeros(W * H + 1, bool)
    covered[cells.ravel()] = True
    allowed = np.full(W * H + 1, (1 << len(NAMES)) - 1, np.uint32)
    for round_no in range(200):
        unknown = cls[cells] == UNKNOWN
        count = unknown.sum(1)
        rows = np.nonzero(count)[0]
        first = cells[rows, unknown[rows].argmax(1)]
        single = ((cells[rows] == first[:, None]) | ~unknown[rows]).all(1)
        rows, first = rows[single], first[single]
        if not len(rows):
            break
        n = count[rows].astype(np.float32)
        known_cls = np.where(unknown[rows], 0, cls[cells[rows]])
        value = colors[known_cls] + (noise[cells[rows]] * grainy[known_cls])[..., None]
        value[unknown[rows]] = 0
        rest = (pixels[rows] * 4 - value.sum(1)) / n[:, None]
        tol = (2.0 / n + 0.01)[:, None]
        mask = np.zeros(len(rows), np.uint32)
        for c in range(len(NAMES)):
            expect = colors[c] + (noise[first] if grainy[c] else 0 * noise[first])[:, None]
            mask |= ((np.abs(rest - expect) <= tol).all(1).astype(np.uint32) << c)
        before = allowed.copy()
        np.bitwise_and.at(allowed, first, mask)
        if (allowed[first] == 0).any():
            raise SystemExit('A cell has no possible terrain class: the image was not drawn by this recipe')
        one = (allowed & (allowed - 1)) == 0
        fresh = one & (cls == UNKNOWN)
        cls[fresh] = np.log2(allowed[fresh]).astype(np.uint8)
        if not fresh.any() and (before == allowed).all():
            break
    left = int(((cls[:-1] == UNKNOWN) & covered[:-1]).sum())
    for i in np.nonzero((cls[:-1] == UNKNOWN) & covered[:-1])[0]:
        rows = np.nonzero((cells == i).any(1))[0]
        names = [n for c, n in enumerate(NAMES) if allowed[i] >> c & 1]
        print('undecided', (int(i % W), int(i // W)), names, 'pixels', [(int(r % out_w), int(r // out_w), int((cells[r] == i).sum())) for r in rows])
    print(f'rounds {round_no}, cells seen in the image {int(covered[:-1].sum())}, undecided {left}')

    safe = np.where(cls == UNKNOWN, NAMES.index('sea'), cls)
    acc = np.zeros_like(pixels)
    for k in range(4):
        c = cells[:, k]
        acc += colors[safe[c]] + (noise[c] * grainy[safe[c]])[:, None]
    redrawn = np.clip(acc / 4 + 0.5, 0, 255).astype(np.uint8)
    decided = (cls[cells] != UNKNOWN).all(1)
    wrong = int((redrawn != image.reshape(-1, 3)).any(1)[decided].sum())
    print(f'pixels that differ after re-rendering: {wrong} of {int(decided.sum())} ({int((~decided).sum())} skipped)')

    grid = cls[:-1]
    passable = np.unpackbits(np.frombuffer(__import__('base64').b64decode(data['passableLandB64']), np.uint8), bitorder='little')[:W * H].astype(bool)
    table = {}
    for c, name in enumerate(NAMES):
        sel = grid == c
        if sel.any():
            table[name] = {'cells': int(sel.sum()), 'passable': int((sel & passable).sum())}
    sel = grid == UNKNOWN
    table['(not in the image)'] = {'cells': int(sel.sum()), 'passable': int((sel & passable).sum())}
    print(json.dumps(table, ensure_ascii=False, indent=1))
    # Two image corners show two sea cells each in a single pixel, which cannot be told apart.
    if left > 4 or wrong:
        raise SystemExit('Not written: the recovered terrain does not reproduce the image exactly')
    # Cells the image does not show lie outside the playable land; keep only what the passable data says.
    grid = np.where(grid == UNKNOWN, np.where(passable, NAMES.index('outside'), len(NAMES)), grid).astype(np.uint8)
    grid = np.array([KEPT.index('land' if n in RESOURCES else n) for n in NAMES + ['unseen']], np.uint8)[grid]
    out = HERE.parent / 'data' / 'pk3-terrain.bin.gz'
    raw = grid.tobytes()
    out.write_bytes(gzip.compress(raw, 9, mtime=0))
    print(json.dumps({'out': str(out.relative_to(ROOT)), 'bytes': out.stat().st_size, 'classes': KEPT,
                      'raw_sha256': hashlib.sha256(raw).hexdigest()}))


if __name__ == '__main__':
    main()
