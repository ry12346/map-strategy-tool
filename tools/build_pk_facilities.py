"""Build a facility list (cities, gates, bases) for one PK season from its base.cw.
Positions come from city_shape_grids (key = x * 65536 + y, value = facility id); centers use
floor((min + max) / 2), the rule all 164 PK2 v12 facilities follow. Display names use the Japanese
dictionary in the common s0/base.cw (same detection as audit_place_names.py); without an entry the
shared string is kept (only a dictionary-translated suffix such as 关所 is replaced, see SUFFIX_TERMS), and
names that still contain characters outside cp932 (likely Simplified Chinese) are listed in the summary."""
import argparse, collections, hashlib, json, struct, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cwfile import CWFile

def japanese_dictionary(data):
    pool = struct.unpack_from('<I', data)[0]
    def string(offset):
        start = pool + offset
        if start >= len(data) or (offset and data[start - 1] != 0): return None
        end = data.find(b'\0', start)
        try: return data[start:end].decode('utf-8') if end >= 0 else None
        except UnicodeDecodeError: return None
    def pair(position):
        if position < 4 or position + 8 > pool: return None
        key, value = struct.unpack_from('<II', data, position)
        if not key or not value: return None
        key, value = string(key), string(value)
        return (key, value) if key is not None and value is not None else None
    anchor = data.index(b'\0' + '五老ヶ滝本陣'.encode() + b'\0', pool) + 1 - pool
    ref = struct.pack('<I', anchor)
    cands = [p for p in range(4, pool - 3, 4) if data[p:p + 4] == ref and pair(p - 4) == ('五老瀑布本阵', '五老ヶ滝本陣')]
    if len(cands) != 1: raise ValueError('Cannot identify a unique Japanese translation dictionary')
    first = last = cands[0] - 4
    while pair(first - 8): first -= 8
    while pair(last + 8): last += 8
    count = (last - first) // 8 + 1
    header = first - count - 8
    if struct.unpack_from('<II', data, header) != (0, count) or data[header + 8:first] != bytes([5]) * count:
        raise ValueError('Translation dictionary header does not match its entries')
    return {pair(p)[0]: pair(p)[1] for p in range(first, last + 1, 8)}, count

# Suffixes translated on their own by the dictionary (关所 -> 関所). A name without its own entry keeps its
# original text except for such a suffix; applied at the user's direction (v13) because every named gate with
# an entry is translated as "...関所" and the dictionary has the entry 关所 -> 関所. Other characters stay as-is.
SUFFIX_TERMS = ('关所',)


def display_name(internal, ja):
    """Return (Japanese display name, source) for a facility's internal name."""
    if internal in ja:
        return ja[internal], 'dictionary'
    for suffix in SUFFIX_TERMS:
        if internal.endswith(suffix) and suffix in ja and len(internal) > len(suffix):
            return internal[:-len(suffix)] + ja[suffix], 'dictionary_suffix'
    return internal, 'shared_string' if is_cp932(internal) else 'no_japanese_entry'


def is_cp932(text):
    try:
        text.encode('cp932')
        return True
    except UnicodeEncodeError:
        return False


def first(v):
    return v[0] if isinstance(v, list) and v else (None if isinstance(v, (list, dict)) else v)

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--season-cw', type=Path, required=True, help='asset/config/cw/<season>/base.cw')
    ap.add_argument('--common-cw', type=Path, required=True, help='asset/config/cw/s0/base.cw (Japanese dictionary)')
    ap.add_argument('--out', type=Path, required=True)
    a = ap.parse_args()
    season_raw = a.season_cw.read_bytes(); common_raw = a.common_cw.read_bytes()
    cw = CWFile(season_raw)
    ja, ja_count = japanese_dictionary(common_raw)
    info = {int(k): v for k, v in cw.table('city', 8)['city_info'].items()}
    cells = collections.defaultdict(list)
    for k, fid in cw.table('city_shape_grids', 2).items():
        k = int(k); cells[int(fid)].append((k >> 16, k & 0xffff))
    provinces = {p['id']: p for p in cw.table('province', 3)}
    areas = {int(r['id']): r for r in cw.table('city_area', 3)}
    out = []
    for fid in sorted(info):
        v = info[fid]; cs = cells.get(fid, [])
        xs = [x for x, _ in cs]; ys = [y for _, y in cs]
        xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
        internal = v['name']; name, name_source = display_name(internal, ja)
        pids = v.get('province_name') or []
        aids = v.get('belong_city_area') or []
        out.append({
            'id': fid, 'name': name, 'internal_name': internal,
            'name_source': name_source,
            'kind': v.get('kind'), 'gate_type': v.get('gate_type'), 'level': v.get('level'), 'city_type': v.get('city_type'),
            'center_x': (xmin + xmax) // 2, 'center_y': (ymin + ymax) // 2,
            'xmin': xmin, 'ymin': ymin, 'xmax': xmax, 'ymax': ymax, 'shape_cell_count': len(cs),
            'rectangular': (xmax - xmin + 1) * (ymax - ymin + 1) == len(cs),
            'map_area_ids': aids, 'map_area_names': [ja.get(areas[i]['name'], areas[i]['name']) for i in aids if i in areas],
            'province_ids': pids, 'province_names': [ja.get(provinces[i]['name'], provinces[i]['name']) for i in pids if i in provinces],
            'terrain': v.get('terrain'),
        })
    summary = {
        'season_cw_sha256': hashlib.sha256(season_raw).hexdigest(), 'common_cw_sha256': hashlib.sha256(common_raw).hexdigest(),
        'japanese_dictionary_entries': ja_count, 'facilities': len(out),
        'by_kind_gate_type': {f'kind{k}_gate{g}': n for (k, g), n in sorted(collections.Counter((f['kind'], f['gate_type']) for f in out).items())},
        'name_source': dict(collections.Counter(f['name_source'] for f in out)),
        'non_rectangular': [f['id'] for f in out if not f['rectangular']],
        'names_with_non_jis_characters': {f['id']: f['name'] for f in out if not is_cp932(f['name'])},
        'provinces': {p['id']: ja.get(p['name'], p['name']) for p in provinces.values()},
    }
    a.out.write_text(json.dumps({'summary': summary, 'facilities': out}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False))

if __name__ == '__main__':
    main()
