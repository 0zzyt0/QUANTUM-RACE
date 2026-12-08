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


def nebula(seed, colors, w=1024, h=576):
    """Soft, layered gas cloud with alpha (fades to nothing at the edges)."""
    rng = np.random.default_rng(seed)
    n = max(w, h)
    base = fbm(rng, n, 6, 3)[:h, :w]
    detail = fbm(rng, n, 5, 8)[:h, :w]
    yy, xx = np.mgrid[0:h, 0:w]
    dx, dy = (xx - w / 2) / (w / 2), (yy - h / 2) / (h / 2)
    fall = np.clip(1 - np.hypot(dx * 0.9, dy), 0, 1) ** 1.4
    dens = np.clip((base - 0.3) * 3.2, 0, 1) * fall
    dens = dens * (0.6 + 0.7 * detail)
    mix = np.clip((detail - 0.3) * 1.8, 0, 1)[..., None]
    c0, c1, c2 = (np.array(c, dtype=float) for c in colors)
    rgb = c0 * (1 - mix) + c1 * mix
    core = np.clip(dens * 1.6 - 0.6, 0, 1)[..., None]
    rgb = rgb * (1 - core) + c2 * core
    alpha = np.clip(dens * 1.7, 0, 1) * 245
    rgb = rgb * (0.85 + 0.6 * dens[..., None])
    img = np.dstack([np.clip(rgb, 0, 255), alpha]).astype(np.uint8)
    return Image.fromarray(img, 'RGBA')


def planet(seed, kind, size=512):
    rng = np.random.default_rng(seed)
    n = size * SS
    c = n / 2
    R = n * (0.22 if kind == 'ringed' else 0.42)
    yy, xx = np.mgrid[0:n, 0:n]
    dx, dy = (xx - c) / R, (yy - c) / R
    d = np.hypot(dx, dy)
    inside = d <= 1
    z = np.sqrt(np.clip(1 - d ** 2, 0, 1))
    L = np.array([-0.6, -0.45, 0.66])
    L = L / np.linalg.norm(L)
    lit = np.clip(dx * L[0] + dy * L[1] + z * L[2], 0, 1)
    noise = fbm(rng, n, 6, 4)
    if kind == 'ringed':  # gas giant: bands
        lat = dy + 0.08 * (noise - 0.5)
        bands = 0.5 + 0.5 * np.sin(lat * 14 + 2 * np.sin(lat * 5))
        base = np.array([214, 170, 120]) * bands[..., None] + np.array([150, 95, 70]) * (1 - bands[..., None])
    elif kind == 'red':
        t = np.clip((noise - 0.35) * 2.2, 0, 1)[..., None]
        base = np.array([120, 45, 35]) * (1 - t) + np.array([205, 110, 70]) * t
    else:  # icy blue world with clouds
        t = np.clip((noise - 0.4) * 2.5, 0, 1)[..., None]
        clouds = np.clip((fbm(rng, n, 5, 6) - 0.55) * 3, 0, 1)[..., None]
        base = np.array([40, 90, 170]) * (1 - t) + np.array([110, 190, 220]) * t
        base = base * (1 - clouds) + np.array([235, 245, 255]) * clouds
    shade = 0.06 + 1.0 * lit ** 0.9
    rgb = base * shade[..., None]
    # Atmosphere rim glow on the lit side.
    rim = np.clip((d - 0.86) / 0.14, 0, 1) * inside
    glow_col = np.array([120, 200, 255]) if kind == 'ice' else np.array([255, 170, 120])
    rgb = rgb + glow_col * (rim * (0.3 + lit) * 0.6)[..., None]
    alpha = np.clip((1 - d) * R * 0.5, 0, 1)
    halo = np.clip(1 - (d - 1) / 0.08, 0, 1) * (d > 1) * 0.5 * (kind != 'red')
    rgb = np.where(inside[..., None], rgb, glow_col * 0.9)
    alpha = np.maximum(alpha, halo * np.clip(lit + 0.3, 0, 1))
    if kind == 'ringed':  # tilted ring (front part over the planet, back part hidden by it)
        rx, ry = dx * np.cos(0.35) + dy * np.sin(0.35), -dx * np.sin(0.35) + dy * np.cos(0.35)
        e = np.hypot(rx / 2.1, ry / 0.42)
        ring = ((e > 0.72) & (e < 1.0)).astype(float)
        ring *= 0.55 + 0.45 * np.sin(e * 60) ** 2
        front = ry > 0
        visible = ring * np.where(inside & ~front, 0, 1)
        ring_rgb = np.array([225, 205, 170]) * (0.5 + 0.5 * np.clip(-rx * 0.4 + 0.6, 0, 1))[..., None]
        rgb = rgb * (1 - visible[..., None] * 0.85) + ring_rgb * (visible[..., None] * 0.85)
        alpha = np.maximum(alpha, visible * 0.85)
    img = np.dstack([np.clip(rgb, 0, 255), alpha * 255]).astype(np.uint8)
    return Image.fromarray(img, 'RGBA').resize((size, size), Image.LANCZOS)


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
    nebula(201, ((90, 40, 160), (30, 90, 200), (255, 120, 220))).save(
        os.path.join(OUT, 'nebula-1.png'), optimize=True)
    nebula(202, ((20, 110, 140), (60, 40, 150), (120, 255, 230))).save(
        os.path.join(OUT, 'nebula-2.png'), optimize=True)
    nebula(203, ((150, 50, 60), (160, 90, 30), (255, 200, 120))).save(
        os.path.join(OUT, 'nebula-3.png'), optimize=True)
    planet(301, 'ringed').save(os.path.join(OUT, 'planet-ringed.png'), optimize=True)
    planet(302, 'red').save(os.path.join(OUT, 'planet-red.png'), optimize=True)
    planet(303, 'ice').save(os.path.join(OUT, 'planet-ice.png'), optimize=True)
    print('ok')
