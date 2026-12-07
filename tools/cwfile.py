"""Reader for base.cw object trees (observed layout).
File: u32 string_pool_offset, u32 object_count, object_count x u32 offsets (relative to the end of that table).
Object: u32 array_len, u32 hash_len, (array_len+hash_len) type bytes padded to 4,
        array_len x u32 values, hash_len x (u32 key string offset, u32 value).
Value types: 1 int32, 2 float32, 3 (raw, 11k uses; meaning unconfirmed), 4 object reference, 5 string offset."""
import struct
class CWFile:
    def __init__(self, data):
        self.d = data
        self.pool, self.n = struct.unpack_from('<II', data, 0)
        self.base = 8 + 4 * self.n
        self.offsets = struct.unpack_from(f'<{self.n}I', data, 8)
        self._s = {}
    def string(self, off):
        s = self._s.get(off)
        if s is None:
            start = self.pool + off; end = self.d.find(b'\0', start)
            s = self.d[start:end].decode('utf-8', 'replace') if 0 <= start < len(self.d) and end >= 0 else None
            self._s[off] = s
        return s
    def parts(self, idx):
        o = self.base + self.offsets[idx]
        a, b = struct.unpack_from('<II', self.d, o)
        types = self.d[o + 8:o + 8 + a + b]
        p = o + 8 + ((a + b + 3) & ~3)
        arr = [(types[i], struct.unpack_from('<I', self.d, p + 4 * i)[0]) for i in range(a)]
        q = p + 4 * a
        hsh = [(self.string(struct.unpack_from('<I', self.d, q + 8 * i)[0]), types[a + i], struct.unpack_from('<I', self.d, q + 8 * i + 4)[0]) for i in range(b)]
        return arr, hsh
    def value(self, t, v, depth):
        if t == 1: return struct.unpack('<i', struct.pack('<I', v))[0]
        if t == 2: return round(struct.unpack('<f', struct.pack('<I', v))[0], 6)
        if t == 5: return self.string(v)
        if t == 4: return self.obj(v, depth - 1) if depth > 0 else ('ref', v)
        return ('t%d' % t, v)
    def obj(self, idx, depth=50):
        arr, hsh = self.parts(idx)
        if arr and not hsh: return [self.value(t, v, depth) for t, v in arr]
        out = {}
        for i, (t, v) in enumerate(arr, 1): out[i] = self.value(t, v, depth)
        for k, t, v in hsh: out[k] = self.value(t, v, depth)
        return out
    def table(self, name, depth=50):
        for k, t, v in self.parts(0)[1]:
            if k == name: return self.obj(v, depth)
        raise KeyError(name)
