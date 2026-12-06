"""Generate the small geometric extension icon with only Python's standard library."""
import math
import pathlib
import struct
import zlib


def rounded(x, y, left, top, right, bottom, radius):
    dx = max(left + radius - x, 0, x - (right - radius))
    dy = max(top + radius - y, 0, y - (bottom - radius))
    return left <= x <= right and top <= y <= bottom and dx * dx + dy * dy <= radius * radius


def icon(size):
    pixels = bytearray()
    for y in range(size):
        pixels.append(0)
        for x in range(size):
            channels = [0, 0, 0, 0]
            for sy in range(4):
                for sx in range(4):
                    px = (x + (sx + .5) / 4) / size * 128
                    py = (y + (sy + .5) / 4) / size * 128
                    color = (0, 0, 0, 0)
                    if rounded(px, py, 2, 2, 126, 126, 29):
                        color = (49, 95, 69, 255)
                    for left, top, right, bottom, fill in [
                        (29, 29, 61, 64, (218, 230, 188, 255)),
                        (68, 29, 100, 48, (164, 191, 139, 255)),
                        (68, 55, 100, 99, (218, 230, 188, 255)),
                        (29, 71, 61, 99, (164, 191, 139, 255)),
                    ]:
                        if rounded(px, py, left, top, right, bottom, 6):
                            color = fill
                    for c in range(4):
                        channels[c] += color[c]
            pixels.extend(round(v / 16) for v in channels)

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(pixels, 9)) + chunk(b'IEND', b'')


root = pathlib.Path(__file__).resolve().parent.parent / 'public' / 'icons'
root.mkdir(exist_ok=True)
for size in [16, 48, 128]:
    (root / f'{size}.png').write_bytes(icon(size))
print('Generated extension icons')
