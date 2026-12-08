"""Draws the Agent Tycoon mark (a pixel isometric office block with lit windows) on a 32x32 grid.
usage: python3 logo.py <out-dir>   writes mark.svg, mark-tile.svg, PNGs and icon.ico"""
import math
import sys
from pathlib import Path
from PIL import Image

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def oklch(l, c, h):
    a, b = c * math.cos(math.radians(h)), c * math.sin(math.radians(h))
    l_, m_, s_ = l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.2914855480 * b
    l3, m3, s3 = l_**3, m_**3, s_**3
    rgb = (
        4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3,
    )

    def enc(v):
        v = min(1, max(0, v))
        return round(255 * (12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055))

    return tuple(enc(v) for v in rgb)


PAPER = oklch(0.14, 0.04, 312)
TOP = oklch(0.80, 0.15, 55)
EMBER = oklch(0.66, 0.215, 40)
DARK = oklch(0.46, 0.16, 35)
ACID = oklch(0.88, 0.195, 115)
SHADE = oklch(0.30, 0.10, 30)
INK = oklch(0.95, 0.014, 315)

N = 32
grid = [[None] * N for _ in range(N)]
H = 11  # wall height
for x in range(2, 30):
    dx = int(abs(x - 15.5))  # 0..13
    ytop = 3 + dx // 2
    ymid = 16 - dx // 2
    left = x < 16
    for y in range(ytop, ymid + 1):
        grid[y][x] = TOP
    for y in range(ymid + 1, ymid + 1 + H):
        grid[y][x] = EMBER if left else DARK

# Windows: 2x3 panes following the wall's slope; lit ones in acid.
def pane(x0, row, lit, left):
    for i in range(2):
        x = x0 + i
        dx = int(abs(x - 15.5))
        ymid = 16 - dx // 2
        y0 = ymid + 2 + row * 5
        for y in range(y0, y0 + 3):
            grid[y][x] = ACID if lit else (SHADE if left else SHADE)

for x0, lits in ((4, (1, 0)), (8, (1, 1)), (12, (0, 1))):
    for row, lit in enumerate(lits):
        pane(x0, row, lit, True)
for x0, lits in ((18, (1, 0)), (22, (0, 1)), (26, (1, 1))):
    for row, lit in enumerate(lits):
        pane(x0, row, lit, False)

# The agent on the roof: a four-point spark in ink.
for y, (x0, x1) in {6: (15, 16), 7: (15, 16), 8: (14, 17), 9: (12, 19), 10: (14, 17), 11: (15, 16), 12: (15, 16)}.items():
    for x in range(x0, x1 + 1):
        grid[y][x] = INK


def hexc(c):
    return '#%02x%02x%02x' % c


def rects(ox=0, oy=0):
    parts = []
    for y in range(N):
        x = 0
        while x < N:
            c = grid[y][x]
            if c is None:
                x += 1
                continue
            x1 = x
            while x1 < N and grid[y][x1] == c:
                x1 += 1
            parts.append(f'<rect x="{x + ox}" y="{y + oy}" width="{x1 - x}" height="1" fill="{hexc(c)}"/>')
            x = x1
    return ''.join(parts)


(out / 'mark.svg').write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">'
    f'<title>Agent Tycoon</title>{rects()}</svg>\n'
)
(out / 'mark-tile.svg').write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" shape-rendering="crispEdges">'
    f'<title>Agent Tycoon</title><rect width="40" height="40" rx="8" fill="{hexc(PAPER)}"/>{rects(4, 4)}</svg>\n'
)


def raster(size, tile):
    from PIL import ImageDraw
    cells = 40 if tile else N
    scale = max(1, size * 4 // cells) if tile else max(1, size // cells)
    mark = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    px = mark.load()
    for y in range(N):
        for x in range(N):
            if grid[y][x]:
                px[x, y] = grid[y][x] + (255,)
    if not tile:
        return mark.resize((N * scale, N * scale), Image.NEAREST).resize((size, size), Image.NEAREST)
    big = Image.new('RGBA', (cells * scale, cells * scale), (0, 0, 0, 0))
    ImageDraw.Draw(big).rounded_rectangle((0, 0, cells * scale - 1, cells * scale - 1), radius=8 * scale, fill=PAPER + (255,))
    m = mark.resize((N * scale, N * scale), Image.NEAREST)
    big.paste(m, (4 * scale, 4 * scale), m)
    return big.resize((size, size), Image.LANCZOS)


for size in (64, 256, 512, 1024):
    raster(size, True).save(out / f'icon-{size}.png')
raster(512, False).save(out / 'mark-512.png')
raster(1024, True).save(out / 'icon.ico', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print({k: hexc(v) for k, v in dict(PAPER=PAPER, TOP=TOP, EMBER=EMBER, DARK=DARK, ACID=ACID, INK=INK).items()})
