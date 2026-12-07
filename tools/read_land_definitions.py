"""Read normal-capture flags from the supplied build's base.cw tables."""
import argparse
import json
from pathlib import Path
import re
import struct


def read_definitions(data):
    pool = struct.unpack_from('<I', data)[0]
    if not 4 <= pool < len(data):
        raise ValueError('Invalid string pool offset')

    def string(offset):
        start = pool + offset
        if start >= len(data) or (offset and data[start - 1] != 0):
            return None
        end = data.find(b'\0', start, min(len(data), start + 1000))
        if end < 0:
            return None
        try:
            return data[start:end].decode('utf-8')
        except UnicodeDecodeError:
            return None

    def rows(key):
        key_offset = data.index(key.encode() + b'\0', pool) - pool
        needle = struct.pack('<I', key_offset)
        position = 0
        result = {}
        while True:
            position = data.find(needle, position, pool)
            if position < 0:
                break
            row = {}
            for p in range(position, min(position + 800, pool - 7), 8):
                k, v = struct.unpack_from('<II', data, p)
                name = string(k)
                if name is None or not re.fullmatch('[a-zA-Z_][a-zA-Z_0-9]*', name):
                    break
                row[name] = v
            if 'id' in row and 'name' in row:
                row['name'] = string(row['name'])
                result[row['id']] = row
            position += 4
        return result

    resources, land_types = rows('can_be_conquered'), rows('can_be_occupied')
    if not resources or not land_types:
        raise ValueError('No resource or land type definitions found')
    output = []
    for key, row in sorted(resources.items()):
        land_type = land_types[row['land_type']]
        output.append({
            'res_id': key, 'name': row['name'], 'land_type': row['land_type'],
            'can_be_conquered': bool(row['can_be_conquered']),
            'is_block': bool(row['is_block']),
            'can_be_occupied': bool(land_type['can_be_occupied']),
            'need_adjacent': bool(land_type['need_adjacent']),
            'on_water': bool(land_type['on_water']),
        })
    return output


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base_cw', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    definitions = read_definitions(args.base_cw.read_bytes())
    args.output.write_text(json.dumps(definitions, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'Wrote {len(definitions)} resource definitions')
