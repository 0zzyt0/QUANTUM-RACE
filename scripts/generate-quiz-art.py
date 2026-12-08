#!/usr/bin/env python3
"""QR-027 art: original procedural asteroid and explosion sprites for the QUIZ! OBS source.

Deterministic (fixed seeds). Output: apps/overlay/src/assets/quiz/*.png (RGBA).
Run: python3 scripts/generate-quiz-art.py  (needs numpy + Pillow)
"""
import math
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', 'apps', 'overlay', 'src', 'assets', 'quiz')
SS = 2  # supersampling


def value_noise(rng, size, cells):
    g = rng.random((cells + 1, cells + 1))
    x = np.linspace(0, cells, size, endpoint=False)
    xi = x.astype(int)
    xf = x - xi
    xf = xf * xf * (3 - 2 * xf)
    a = g[np.ix_(xi, xi)]
    b = g[np.ix_(xi, xi + 1)]
    c = g[np.ix_(xi + 1, xi)]
    d = g[np.ix_(xi + 1, xi + 1)]
    fx = xf[None, :]
    fy = xf[:, None]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fbm(rng, size, octaves=5, base=4):
    total = np.zeros((size, size))
    amp, norm = 1.0, 0.0
    for o in range(octaves):
        total += amp * value_noise(rng, size, base * 2 ** o)
        norm += amp
        amp *= 0.5
    return total / norm


def asteroid(seed, palette):
    rng = np.random.default_rng(seed)
    n = 256 * SS
    c = n / 2
    yy, xx = np.mgrid[0:n, 0:n]
    dx, dy = (xx - c) / c, (yy - c) / c
    ang = np.arctan2(dy, dx)
    dist = np.hypot(dx, dy)
    # Lumpy outline: a few low harmonics.
    r = 0.78 + np.zeros_like(ang)
    for k in range(2, 7):
        r += rng.uniform(0.02, 0.09) / (k * 0.6) * np.sin(k * ang + rng.uniform(0, 2 * math.pi))
    stretch = rng.uniform(0.75, 1.0)
    d2 = np.hypot(dx, dy / stretch)
    # Jagged rim: high-frequency noise on the outline.
    r = r + 0.06 * (fbm(rng, n, 4, 10) - 0.5)
    inside = d2 < r
    t = np.clip(d2 / r, 0, 1)
    h = np.sqrt(np.clip(1 - t ** 2, 0, 1))  # dome
    h = h ** 0.8 + 0.22 * (fbm(rng, n, 6, 3) - 0.5) + 0.05 * (fbm(rng, n, 3, 40) - 0.5)
    ao = np.ones_like(h)
    # Craters.
    for _ in range(rng.integers(4, 9)):
        cr = rng.uniform(0.07, 0.2)
        a0 = rng.uniform(0, 2 * math.pi)
        rr = rng.uniform(0, 0.55)
        cx, cy = rr * math.cos(a0), rr * math.sin(a0) * stretch
        cd = np.hypot(dx - cx, dy - cy) / cr
        bowl = np.where(cd < 1, -np.clip(1 - cd ** 2, 0, 1) ** 1.5 * 0.5, 0)
        rim = np.where((cd >= 0.9) & (cd < 1.3), 0.08 * np.sin((cd - 0.9) * math.pi / 0.4), 0)
        h += (bowl + rim) * cr * 2.2
        ao *= np.where(cd < 1, 0.75 + 0.25 * cd, 1)
    gy, gx = np.gradient(h * 190 / SS)
    nz = np.ones_like(h)
    norm = np.sqrt(gx ** 2 + gy ** 2 + nz ** 2)
    nxv, nyv, nzv = -gx / norm, -gy / norm, nz / norm
    L = np.array([-0.55, -0.6, 0.58])
    L = L / np.linalg.norm(L)
    diff = np.clip(nxv * L[0] + nyv * L[1] + nzv * L[2], 0, 1)
    shade = (0.1 + 1.05 * diff ** 1.4) * ao
    tex = np.clip((fbm(rng, n, 5, 8) - 0.5) * 2.2 + 0.5, 0, 1)
    shade *= 0.85 + 0.3 * fbm(rng, n, 3, 60)
    base = np.array(palette[0]) * (1 - tex[..., None]) + np.array(palette[1]) * tex[..., None]
    rgb = np.clip(base * shade[..., None], 0, 255)
    # Soft edge.
    alpha = np.clip((r - d2) * n * 0.25, 0, 1) * 255
    img = np.dstack([rgb, alpha]).astype(np.uint8)
    img[~inside & (alpha == 0)] = 0
    return Image.fromarray(img, 'RGBA').resize((256, 256), Image.LANCZOS)


def explosion(seed):
    rng = np.random.default_rng(seed)
    n = 256 * SS
    c = n / 2
    yy, xx = np.mgrid[0:n, 0:n]
    d = np.hypot(xx - c, yy - c) / c
    ang = np.arctan2(yy - c, xx - c)
    noise = fbm(rng, n, 5, 5)
    edge = 0.62 + 0.28 * noise + 0.06 * np.sin(9 * ang + 1.3)
    t = np.clip(d / edge, 0, 1.2)
    heat = np.clip(1 - t, 0, 1) ** 0.7 * (0.75 + 0.5 * noise)
    stops = [(0.0, (60, 10, 5)), (0.25, (200, 40, 10)), (0.5, (255, 130, 20)),
             (0.75, (255, 210, 80)), (1.0, (255, 255, 230))]
    rgb = np.zeros((n, n, 3))
    hv = np.clip(heat, 0, 1)
    for (a, ca), (b, cb) in zip(stops, stops[1:]):
        m = (hv >= a) & (hv <= b)
        f = ((hv - a) / (b - a))[..., None]
        rgb[m] = (np.array(ca) * (1 - f) + np.array(cb) * f)[m]
    alpha = np.clip(heat * 2.2, 0, 1) * np.clip((1.05 - t) * 6, 0, 1) * 255
    img = np.dstack([rgb, alpha]).astype(np.uint8)
    return Image.fromarray(img, 'RGBA').resize((256, 256), Image.LANCZOS)


PALETTES = [
    ((70, 58, 50), (140, 120, 100)),
    ((60, 60, 64), (130, 128, 125)),
    ((80, 52, 40), (160, 110, 80)),
    ((55, 50, 48), (115, 105, 95)),
    ((72, 64, 56), (150, 140, 120)),
    ((64, 46, 42), (135, 95, 80)),
]

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for i, pal in enumerate(PALETTES):
        asteroid(1000 + i, pal).save(os.path.join(OUT, f'asteroid-{i + 1}.png'), optimize=True)
    explosion(77).save(os.path.join(OUT, 'explosion.png'), optimize=True)
    print('ok')
