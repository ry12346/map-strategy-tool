"""Decode a PK map resource raster (res.sbytes): per-column interval runs + literals.
Strict by default. With allow_short=True a column that ends early leaves the missing
trailing cells as 0 (outside the map) and returns their coordinates, so the caller can report them.
Seen once: PK3 (2026-12 data) column 567 lacks the literal for y=3249 (an edge cell outside the playable land)."""
import struct

def decode(data, allow_short=False):
    if len(data) < 6: raise ValueError('Truncated resource header')
    width, height = struct.unpack_from('>HH', data, 2)
    header_end = 6 + width * 3
    if not width or not height or header_end > len(data): raise ValueError('Invalid resource dimensions')
    offsets = [int.from_bytes(data[6 + x * 3:9 + x * 3], 'big') - 1 for x in range(width)]
    if offsets[0] != header_end: raise ValueError('Unexpected first resource column offset')
    grid = bytearray(width * height); short = []
    for x, start in enumerate(offsets):
        finish = offsets[x + 1] if x + 1 < width else len(data)
        if not header_end <= start < finish <= len(data): raise ValueError(f'Invalid column offsets: {x}')
        count = struct.unpack_from('>H', data, start)[0]
        cursor = start + 2 + count * 5
        if cursor > finish: raise ValueError(f'Truncated column intervals: {x}')
        y = 0
        def literals(y0, y1):
            nonlocal cursor
            take = max(0, min(y1 - y0, finish - cursor))
            grid[y0 * width + x:(y0 + take) * width + x:width] = data[cursor:cursor + take]
            for yy in range(y0 + take, y1): short.append((x, yy))
            cursor += y1 - y0
        for n in range(count):
            low, high, value = struct.unpack_from('>HHB', data, start + 2 + n * 5)
            if not y <= low <= high < height: raise ValueError(f'Invalid resource interval in column {x}')
            literals(y, low)
            grid[low * width + x:(high + 1) * width + x:width] = bytes([value]) * (high - low + 1)
            y = high + 1
        literals(y, height)
        if cursor < finish: raise ValueError(f'Resource column {x} has unused bytes')
        if short and not allow_short: raise ValueError(f'Resource column {x} does not end at its declared offset')
    return (width, height, grid, short) if allow_short else (width, height, grid)
