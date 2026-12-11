#!/usr/bin/env python3
"""Find landmark coordinates that avoid map-label collisions.

Replicates MapView.tsx geometry (units: viewBox 100x72) and greedily moves
landmarks to eliminate overlaps between labels (which alternate above/below
pins by alphabetical index parity, matching the component).
"""
import json
import math
import random

PPU = 4.52          # measured: map svg is 452 px wide for a 100-unit viewBox
FONT_H = 10 / PPU   # rendered glyph box height in units
DY_ABOVE = -3.2
DY_BELOW = 5.4

# name -> rendered label width in px (measured from the live DOM)
WIDTH_PX = {
    '2FK Cafeteria': 61,
    '3in1 Lecture Theatre': 94,
    'Admin Block': 57,  # shortened form of the long Admin Block name
    'BMS': 20,
    'Chapel': 31,
    'Container': 44,
    'CRM': 20,
    'Double Portion (DP)': 89,
    'Engineering Faculty': 89,
    'Engineering Hostel (Male)': 117,
    'Event Centre': 59,
    'Faculty of Law': 64,
    'Faculty of Natural Science': 118,
    'Family Forum': 60,
    'Female Hostel (Engineering)': 128,
    'Female Hostel (Numbers)': 115,
    'Female Hostel (Queen Esther)': 135,
    'Field (Main field)': 74,
    'Field (Unity field)': 77,
    'FoodMart': 43,
    'Guesthouse': 54,
    'ICT Lab (Zenith)': 73,
    'Library': 32,
    'Main Gate': 46,
    'Male Hostel (Extension)': 107,
    'Male Hostel (Prophet Moses)': 128,
    'Manna Palace': 63,
    'Medical Centre': 68,
    'National Kitchen (NK)': 97,
    'Sapetro': 36,
    'School Area': 53,
    'Staff Quarters': 64,
    'Tourism': 36,
}

# Current coordinates from geo.ts (index order = alphabetical, as rendered).
CURRENT = [
    ('2FK Cafeteria', 7.7548, 4.4355),
    ('3in1 Lecture Theatre', 7.7587, 4.4345),
    ('Admin Block', 7.7532, 4.4340),
    ('BMS', 7.7576, 4.4325),
    ('Chapel', 7.7555, 4.4370),
    ('Container', 7.7545, 4.4325),
    ('CRM', 7.7573, 4.4375),
    ('Double Portion (DP)', 7.7557, 4.4322),
    ('Engineering Faculty', 7.7584, 4.4320),
    ('Engineering Hostel (Male)', 7.7608, 4.4340),
    ('Event Centre', 7.7590, 4.4385),
    ('Faculty of Law', 7.7585, 4.4395),
    ('Faculty of Natural Science', 7.7581, 4.4370),
    ('Family Forum', 7.7538, 4.4405),
    ('Female Hostel (Engineering)', 7.7563, 4.4368),
    ('Female Hostel (Numbers)', 7.7569, 4.4343),
    ('Female Hostel (Queen Esther)', 7.7566, 4.4318),
    ('Field (Main field)', 7.7593, 4.4325),
    ('Field (Unity field)', 7.7596, 4.4355),
    ('FoodMart', 7.7550, 4.4398),
    ('Guesthouse', 7.7600, 4.4410),
    ('ICT Lab (Zenith)', 7.7579, 4.4350),
    ('Library', 7.7575, 4.4400),
    ('Main Gate', 7.7525, 4.4355),
    ('Male Hostel (Extension)', 7.7602, 4.4365),
    ('Male Hostel (Prophet Moses)', 7.7605, 4.4315),
    ('Manna Palace', 7.7560, 4.4348),
    ('Medical Centre', 7.7535, 4.4365),
    ('National Kitchen (NK)', 7.7554, 4.4372),
    ('Sapetro', 7.7542, 4.4380),
    ('School Area', 7.7528, 4.4370),
    ('Staff Quarters', 7.7606, 4.4390),
    ('Tourism', 7.7570, 4.4408),
]

BOUNDS_LAT = (7.7515, 7.7615)
BOUNDS_LNG = (4.4295, 4.4420)

# The long name renders as 'Admin Block' on the map; everything else as-is.
def label_key(name):
    return 'Admin Block' if name.startswith('Admin Block') else name


def layout(pts):
    """pts: list of (name, lat, lng) in render order -> label rects + pins."""
    la = [p[1] for p in pts]
    lo = [p[2] for p in pts]
    lat0 = (min(la) + max(la)) / 2
    c = math.cos(math.radians(lat0))
    min_lo, max_lo = min(lo), max(lo)
    max_la, min_la = max(la), min(la)
    W = max((max_lo - min_lo) * c, 2e-4)
    H = max(max_la - min_la, 2e-4)
    sc = min(86 / W, 58 / H)

    rects, pins = [], []
    for i, (name, lat, lng) in enumerate(pts):
        x = 50 - (W * sc) / 2 + (lng - min_lo) * c * sc
        y = 36 - (H * sc) / 2 + (max_la - lat) * sc
        dy = DY_BELOW if i % 2 == 1 else DY_ABOVE
        w = WIDTH_PX[label_key(name)] / PPU
        rects.append((x - w / 2, y + dy - FONT_H, w, FONT_H))
        pins.append((x, y))
    return rects, pins


def score(pts):
    rects, pins = layout(pts)
    s = 0.0
    for i in range(len(rects)):
        ax, ay, aw, ah = rects[i]
        # keep labels inside the viewBox
        if ax < 1:
            s += (1 - ax) * 4
        if ax + aw > 99:
            s += (ax + aw - 99) * 4
        for j in range(i + 1, len(rects)):
            bx, by, bw, bh = rects[j]
            ox = min(ax + aw, bx + bw) - max(ax, bx)
            oy = min(ay + ah, by + bh) - max(ay, by)
            if ox > 0 and oy > 0:
                s += ox * oy * 30  # overlap area, weighted
        # pins should not merge into each other
        for j in range(i + 1, len(pins)):
            dx = pins[i][0] - pins[j][0]
            dyv = pins[i][1] - pins[j][1]
            d = math.hypot(dx, dyv)
            if d < 3.0:
                s += (3.0 - d) * 6
    return s


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def optimize(pts, rounds=300):
    pts = [list(p) for p in pts]
    best = score(pts)
    steps = [0.0002, 0.0004, 0.0008, 0.0012, 0.0018]
    rnd = random.Random(42)
    for _ in range(rounds):
        improved = False
        order = list(range(len(pts)))
        rnd.shuffle(order)
        for idx in order:
            for sgn in (1, -1):
                for step in steps:
                    for axis in (1, 2):
                        cand = [list(p) for p in pts]
                        cand[idx][axis] = clamp(cand[idx][axis] + sgn * step,
                                                BOUNDS_LAT[0] if axis == 1 else BOUNDS_LNG[0],
                                                BOUNDS_LAT[1] if axis == 1 else BOUNDS_LNG[1])
                        sc = score(cand)
                        if sc < best - 1e-9:
                            pts, best = cand, sc
                            improved = True
        if not improved:
            break
    return pts, best


if __name__ == '__main__':
    result, final = optimize(CURRENT)
    print('final score:', round(final, 3))
    rects, pins = layout(result)
    overlaps = 0
    for i in range(len(rects)):
        ax, ay, aw, ah = rects[i]
        for j in range(i + 1, len(rects)):
            bx, by, bw, bh = rects[j]
            ox = min(ax + aw, bx + bw) - max(ax, bx)
            oy = min(ay + ah, by + bh) - max(ay, by)
            if ox > 0.2 and oy > 0.2:
                overlaps += 1
                print('  overlap:', result[i][0], '<->', result[j][0], round(ox, 2), round(oy, 2))
    print('overlapping pairs (>0.2u):', overlaps)
    out = {name: {'lat': round(lat, 5), 'lng': round(lng, 5)} for name, lat, lng in result}
    with open('/tmp/optimized-landmarks.json', 'w') as f:
        json.dump(out, f, indent=2)
    print('saved /tmp/optimized-landmarks.json')
    for name, lat, lng in result:
        print(f"  {{ name: '{name}', lat: {lat:.5f}, lng: {lng:.5f} }},")
