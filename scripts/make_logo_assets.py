# Prepare the CampusRide logo assets from the uploaded image:
#   public/logo.png        — full logo, edge-white made transparent (works on cream/dark)
#   src/app/icon.png       — square favicon cropped from the circular emblem
#   public/og.png          — 1200x630 social preview card on the brand cream background
from PIL import Image, ImageDraw, ImageOps

SRC = 'upload/Gemini_Generated_Image_2eruig2eruig2eru.jfif'
CREAM = (243, 241, 234)  # #f3f1ea

im = Image.open(SRC).convert('RGB')
w, h = im.size

# ---- 1. Edge-connected white -> transparent (flood fill from borders) ----
# Only the OUTER white background becomes transparent; white letters inside
# the emblem ring (enclosed by navy) keep their color.
rgba = im.convert('RGBA')
px = rgba.load()
TOL = 242  # near-white threshold (JPEG artifacts stay below this)

from collections import deque
seen = [[False] * w for _ in range(h)]
q = deque()
for x in range(w):
    for y in (0, h - 1):
        r, g, b, _ = px[x, y]
        if r >= TOL and g >= TOL and b >= TOL and not seen[y][x]:
            seen[y][x] = True
            q.append((x, y))
for y in range(h):
    for x in (0, w - 1):
        r, g, b, _ = px[x, y]
        if r >= TOL and g >= TOL and b >= TOL and not seen[y][x]:
            seen[y][x] = True
            q.append((x, y))

filled = 0
while q:
    x, y = q.popleft()
    px[x, y] = (255, 255, 255, 0)
    filled += 1
    for nx, ny in ((x+1,y),(x-1,y),(x,y+1),(x,y-1)):
        if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx]:
            r, g, b, _ = px[nx, ny]
            if r >= TOL and g >= TOL and b >= TOL:
                seen[ny][nx] = True
                q.append((nx, ny))

# Tight bbox of visible pixels
bbox = rgba.getbbox()
logo = rgba.crop(bbox)
logo.save('public/logo.png')
print('logo.png', logo.size, 'transparent px:', filled)

# ---- 2. Square favicon: crop the circular emblem (left section) ----
# The emblem is the dark, dense region on the left; find where its column
# density drops off (the gap before the wordmark).
gray = im.convert('L')
import numpy as np
a = np.array(gray)
dark = a < 200  # non-white content
col = dark.sum(axis=0)
# emblem spans from x=0; find first x > 100 where density collapses for a stretch
run = 0
split = None
for x in range(100, w):
    if col[x] < h * 0.02:
        run += 1
        if run >= 20:
            split = x - run + 1
            break
    else:
        run = 0
if split is None:
    split = h
print('emblem split at x =', split)

emblem = logo.crop((0, 0, split, logo.size[1]))
# center on transparent square
s = max(emblem.size)
sq = Image.new('RGBA', (s, s), (0, 0, 0, 0))
sq.paste(emblem, ((s - emblem.size[0]) // 2, (s - emblem.size[1]) // 2), emblem)
sq = sq.resize((512, 512), Image.LANCZOS)
sq.save('src/app/icon.png')
print('icon.png', sq.size)

# ---- 3. OG card: cream brand background, logo centered ----
og = Image.new('RGB', (1200, 630), CREAM)
lw, lh = logo.size
scale = min(1000 / lw, 420 / lh)
logo_scaled = logo.resize((int(lw * scale), int(lh * scale)), Image.LANCZOS)
og.paste(logo_scaled, ((1200 - logo_scaled.size[0]) // 2, (630 - logo_scaled.size[1]) // 2), logo_scaled)
og.save('public/og.png', quality=90)
print('og.png', og.size)
