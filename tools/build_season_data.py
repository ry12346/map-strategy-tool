"""Build (or check) a season's embedded route data from extracted game files (Python 3, no dependencies).

Inputs are the season's asset/map/<season>/res.sbytes and road_info.bytes, the land definitions
(read_land_definitions.py output) and the facility list (build_pk_facilities.py output).

Rules, each reproducing the PK2 v12 data cell for cell (see --compare). They are reconstruction formulas
fitted to the v12 data, not the code that produced it and not the game's own rules; using them for another
season (PK3) assumes they carry over, which cannot be checked without that season's reference data:
  movement  = res != 0 and not is_block and not on_water
  sea route = on_water and not is_block
  station   = road_info cells dilated by dx*dx + dy*dy <= 10, kept only on res 1..46, 198, 199
  capture   = can_be_conquered and can_be_occupied and need_adjacent and not is_block and not on_water,
              minus every facility rectangle; stored as movement cells that are not capture cells
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import struct
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from decode_res_grid import decode  # noqa: E402

STATION_RADIUS2 = 10
STATION_TERRAIN = set(range(1, 47)) | {198, 199}


def runs_of(flags):
    runs, start = [], None
    for i, on in enumerate(flags):
        if on and start is None:
            start = i
        elif not on and start is not None:
            runs.extend((start, i - start))
            start = None
    if start is not None:
        runs.extend((start, len(flags) - start))
    return runs


def bits_of(flags):
    out = bytearray((len(flags) + 7) // 8)
    for i, on in enumerate(flags):
        if on:
            out[i >> 3] |= 1 << (i & 7)
    return bytes(out)


def road_cells(raw, width, height):
    """road_info.bytes: u8 table size n, n x 2-byte table (meaning not established), BE16 width, BE16 height,
    then 5-byte records BE16 y, BE16 x, u8 reference number (1..n in the PK2 and PK3 files seen so far)."""
    count = raw[0]
    dims = 1 + count * 2
    if struct.unpack_from('>HH', raw, dims) != (width, height):
        raise ValueError('road_info dimensions do not match res.sbytes')
    body = raw[dims + 4:]
    if len(body) % 5:
        raise ValueError('road_info record area is not a multiple of 5 bytes')
    cells = []
    for k in range(0, len(body), 5):
        y, x, ref = struct.unpack_from('>HHB', body, k)
        if not (x < width and y < height and 1 <= ref <= count):
            raise ValueError(f'Invalid road_info record at byte {dims + 4 + k}')
        cells.append(y * width + x)
    return cells, count


def build(res_raw, definitions, road_raw, facilities, allow_short):
    decoded = decode(res_raw, allow_short=True)
    width, height, grid, short = decoded
    if short and not allow_short:
        raise ValueError(f'res.sbytes has {len(short)} missing trailing cells {short[:4]}; pass --allow-short-res to keep them as 0')
    size = width * height
    by_id = {}
    for row in definitions:
        value = int(row['res_id'])
        if not 0 < value < 256 or value in by_id:
            raise ValueError(f'Invalid or duplicate resource ID: {value}')
        by_id[value] = row
    missing = set(grid) - set(by_id) - {0}
    if missing:
        raise ValueError(f'Missing resource definitions: {sorted(missing)}')
    move_lut, sea_lut, capture_lut = bytearray(256), bytearray(256), bytearray(256)
    for value, row in by_id.items():
        move_lut[value] = not row['is_block'] and not row['on_water']
        sea_lut[value] = row['on_water'] and not row['is_block']
        capture_lut[value] = row['can_be_conquered'] and row['can_be_occupied'] and row['need_adjacent'] and not row['is_block'] and not row['on_water']
    movement = grid.translate(bytes(move_lut))
    sea = grid.translate(bytes(sea_lut))
    capture = bytearray(grid.translate(bytes(capture_lut)))

    for f in facilities:
        xmin, xmax, ymin, ymax = (int(f[k]) for k in ('xmin', 'xmax', 'ymin', 'ymax'))
        if not (0 <= xmin <= xmax < width and 0 <= ymin <= ymax < height):
            raise ValueError(f'Invalid facility bounds: {f["id"]}')
        for y in range(ymin, ymax + 1):
            row = movement[y * width + xmin:y * width + xmax + 1]
            if not all(row):
                raise ValueError(f'Facility {f["id"]} has impassable cells in its rectangle')
            capture[y * width + xmin:y * width + xmax + 1] = bytes(xmax - xmin + 1)
    for i in range(size):
        if capture[i] and not movement[i]:
            raise ValueError(f'Capture terrain absent from movement at {i % width},{i // width}')
    excluded = bytes(m and not c for m, c in zip(movement, capture))

    roads, table_size = road_cells(road_raw, width, height)
    station = bytearray(size)
    offsets = [(dx, dy) for dy in range(-3, 4) for dx in range(-3, 4) if dx * dx + dy * dy <= STATION_RADIUS2]
    for i in roads:
        x, y = i % width, i // width
        for dx, dy in offsets:
            nx, ny = x + dx, y + dy
            if 0 <= nx < width and 0 <= ny < height:
                j = ny * width + nx
                if grid[j] in STATION_TERRAIN:
                    station[j] = 1
    stats = {
        'width': width, 'height': height, 'movement_cells': sum(movement), 'sea_route_cells': sum(sea),
        'station_cells': sum(station), 'road_info_points': len(roads), 'road_info_table_size': table_size,
        'capture_cells': sum(capture), 'excluded_cells': sum(excluded), 'short_res_cells': [list(c) for c in short],
    }
    return {
        'passableLandB64': base64.b64encode(bits_of(movement)).decode('ascii'),
        'stationRoadRuns': runs_of(station),
        'seaRouteRuns': runs_of(sea),
        'occupationExcludedRuns': runs_of(excluded),
    }, stats


def load_embedded(path):
    text = path.read_text(encoding='utf-8')
    name = re.match(r'window\.(\w+)\s*=', text)[1]
    data, _ = json.JSONDecoder().raw_decode(text[text.index('=') + 1:])
    for key, value in re.findall(r'window\.' + name + r'\.(\w+)\s*=\s*([^\n]*);', text):
        data[key] = json.loads(value)
    return name, data


def facility_record(f):
    join = lambda v: '|'.join(str(x) for x in v) if isinstance(v, list) else str(v)
    return {
        'id': f['id'], 'name': f['name'], 'internal_name': f['internal_name'], 'name_source': f['name_source'],
        'kind': str(f['kind']), 'level': f['level'], 'gate_type': f['gate_type'], 'city_type': f.get('city_type'),
        'center_x': f['center_x'], 'center_y': f['center_y'], 'xmin': f['xmin'], 'ymin': f['ymin'], 'xmax': f['xmax'], 'ymax': f['ymax'],
        'shape_cell_count': str(f['shape_cell_count']), 'map_area_ids': join(f['map_area_ids']), 'map_area_names': join(f['map_area_names']),
        'province_ids': join(f['province_ids']), 'province_names': join(f['province_names']), 'terrain': f.get('terrain'),
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--res', type=Path, required=True)
    ap.add_argument('--road-info', type=Path, required=True)
    ap.add_argument('--definitions', type=Path, required=True)
    ap.add_argument('--facilities', type=Path, help='build_pk_facilities.py output (required unless --compare)')
    ap.add_argument('--out', type=Path, help='embedded data file to write, or to check with --check')
    ap.add_argument('--global-name', default='PK3_EMBEDDED')
    ap.add_argument('--season', default='pk3')
    ap.add_argument('--data-version', default='2026-12-07')
    ap.add_argument('--allow-short-res', action='store_true', help='accept res.sbytes columns that end early (cells stay 0)')
    ap.add_argument('--check', action='store_true', help='rebuild and compare with --out instead of writing it')
    ap.add_argument('--compare', type=Path, help='rebuild the route data of an existing embedded file (e.g. PK2 v12) from its own facilities and compare')
    a = ap.parse_args()
    res_raw, road_raw = a.res.read_bytes(), a.road_info.read_bytes()
    definitions = json.loads(a.definitions.read_text(encoding='utf-8'))
    if isinstance(definitions, dict):
        definitions = definitions['definitions']
    sources = {'res_sha256': hashlib.sha256(res_raw).hexdigest(), 'road_info_sha256': hashlib.sha256(road_raw).hexdigest()}

    if a.compare:
        name, data = load_embedded(a.compare)
        built, stats = build(res_raw, definitions, road_raw, data['cities'] + data['gates'], a.allow_short_res)
        result = {key: built[key] == data.get(key) for key in built}
        print(json.dumps({'compare': str(a.compare), 'global': name, 'equal': result, **stats, **sources}, ensure_ascii=False))
        sys.exit(0 if all(result.values()) else 1)

    if not a.facilities or not a.out:
        ap.error('--facilities and --out are required')
    fac_doc = json.loads(a.facilities.read_text(encoding='utf-8'))
    facilities = fac_doc['facilities']
    kinds = {f['kind'] for f in facilities}
    if not kinds <= {1, 2}:
        raise ValueError(f'Unexpected facility kinds: {sorted(kinds)}')
    built, stats = build(res_raw, definitions, road_raw, facilities, a.allow_short_res)
    data = {
        'season': a.season,
        'cities': [facility_record(f) for f in facilities if f['kind'] == 1],
        'gates': [facility_record(f) for f in facilities if f['kind'] == 2],
        'land': definitions,
        **built,
        'occupationDataVersion': a.data_version,
        'sources': {**sources, 'season_cw_sha256': fac_doc['summary']['season_cw_sha256'],
                    'common_cw_sha256': fac_doc['summary']['common_cw_sha256'], 'short_res_cells': stats['short_res_cells']},
    }
    text = f'window.{a.global_name}=' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n'
    if a.check:
        same = a.out.read_text(encoding='utf-8') == text
        print(json.dumps({'checked': True, 'identical': same, **stats}, ensure_ascii=False))
        sys.exit(0 if same else 1)
    a.out.write_text(text, encoding='utf-8')
    print(json.dumps({'written': str(a.out), 'bytes': len(text.encode()), 'cities': len(data['cities']), 'gates': len(data['gates']), **stats}, ensure_ascii=False))


if __name__ == '__main__':
    main()
