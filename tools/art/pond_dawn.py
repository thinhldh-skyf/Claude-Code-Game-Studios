#!/usr/bin/env python3
"""Chapter 2 pond background: the Chapter 1 ferry art (bg/menu.jpg) turned into the
hour before dawn, so it agrees with the pond's HUD (04:40, "trời sắp sáng").

What it changes:
  * paints out the full moon high in the sky and its glow (on lunar day 13 the moon
    has set or sits on the western horizon by 04:40), using a cloud patch from the
    same sky with its colour matched;
  * takes down the moon's path on the water;
  * grades the night to a cold, grey-blue pre-dawn with a pale band low in the sky;
  * lays mist on the water and along the far shore.

The red-robed effigy and the lit lanterns stay: the scene's hotspots point at them.

Usage: python3 tools/art/pond_dawn.py [src] [dst]
       (defaults: content/assets/bg/menu.jpg → content/assets/bg/c2_pond.jpg)
Needs Pillow and numpy. Deterministic: the mist noise uses a fixed seed.
"""
import sys

import numpy as np
from PIL import Image, ImageFilter

SRC = sys.argv[1] if len(sys.argv) > 1 else "content/assets/bg/menu.jpg"
DST = sys.argv[2] if len(sys.argv) > 2 else "content/assets/bg/c2_pond.jpg"

# Positions are in the 1536×864 source.
MOON = (1077.0, 105.0)  # centre of the disc
MOON_R = 58.0  # disc radius, a little over
GLOW_R = 150.0  # how far its glow brightens the clouds
PATCH_DX = -300  # where the replacement clouds come from (same height, to the left)
PATH_X = (1010, 1130)  # the moon's path on the water, left and right edge
PATH_Y = (420, 820)
HORIZON_Y = 300  # where the sky meets the tree line, roughly
WATER_Y = 420  # the far shore


def blur(a: np.ndarray, r: float) -> np.ndarray:
    """Near-Gaussian blur of a float array (H×W or H×W×C): three box blurs per axis,
    in float, so masks divided by masks stay smooth (no 8-bit banding)."""
    k = max(1, int(round(r * 0.9)))  # three passes of width 2k+1 ≈ a Gaussian of sigma r
    out = a.astype(np.float32)
    for axis in (0, 1):
        for _ in range(3):
            out = _box(out, k, axis)
    return out


def _box(a: np.ndarray, k: int, axis: int) -> np.ndarray:
    pad = [(0, 0)] * a.ndim
    pad[axis] = (k + 1, k)
    c = np.cumsum(np.pad(a, pad, mode="edge"), axis=axis, dtype=np.float64)
    n = a.shape[axis]
    hi = np.take(c, np.arange(2 * k + 1, 2 * k + 1 + n), axis=axis)
    lo = np.take(c, np.arange(0, n), axis=axis)
    return ((hi - lo) / (2 * k + 1)).astype(np.float32)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def main() -> None:
    img = np.asarray(Image.open(SRC).convert("RGB"), dtype=np.float32) / 255
    h, w, _ = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.hypot(xx - MOON[0], yy - MOON[1])

    # 1. The moon. Copy clouds from the left, matched to the local colour without the
    #    moon's light, and blend them in over the disc and (more lightly) its glow.
    src = np.roll(img, -PATCH_DX, axis=1)  # src[y, x] = img[y, x + PATCH_DX]
    keep = (d > GLOW_R).astype(np.float32)[..., None]
    local = blur(img * keep, 60) / np.maximum(blur(keep, 60), 1e-3)  # sky colour, moon left out
    src_local = blur(src, 60)
    patch = np.clip(src - src_local + local, 0, 1)
    m = 1 - smoothstep(MOON_R, GLOW_R, d)  # 1 over the disc, 0 past the glow
    img = img * (1 - m[..., None]) + patch * m[..., None]

    # 2. The moon's path on the water: compress its highlights.
    band = smoothstep(PATH_X[0] - 40, PATH_X[0] + 10, xx) * (1 - smoothstep(PATH_X[1] - 10, PATH_X[1] + 40, xx))
    band *= smoothstep(PATH_Y[0] - 10, PATH_Y[0] + 30, yy) * (1 - smoothstep(PATH_Y[1] - 60, PATH_Y[1], yy))
    lum = img @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    hot = smoothstep(0.18, 0.6, lum) * band
    img = img * (1 - 0.72 * hot[..., None])

    # 3. Pre-dawn grade: less colour, a cold grey-blue cast, shadows lifted a little.
    lum = img @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    grey = lum[..., None]
    img = grey + (img - grey) * 0.62  # desaturate
    cold = np.array([0.80, 0.90, 1.08], dtype=np.float32)
    img = img * cold + np.array([0.035, 0.045, 0.065], dtype=np.float32) * (1 - img)  # lift + tint the darks

    # 4. The sky lightens towards the horizon: pale steel blue with a breath of rose
    #    right above the trees. Screened in where the picture is sky (bright and
    #    bluish relative to the tree line), so silhouettes stay dark.
    sky_mask = 1 - smoothstep(HORIZON_Y - 20, WATER_Y + 10, yy)
    lum = img @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    skyness = smoothstep(0.04, 0.16, blur(lum, 3))  # the trees are near black
    t = np.clip(yy / (WATER_Y - 20), 0, 1)[..., None]
    top = np.array([0.10, 0.13, 0.20], dtype=np.float32)
    low = np.array([0.42, 0.44, 0.50], dtype=np.float32)
    rose = np.array([0.46, 0.41, 0.45], dtype=np.float32)
    glow = top * (1 - t) + low * t
    glow = glow * (1 - smoothstep(0.55, 1.0, t)) + rose * smoothstep(0.55, 1.0, t)
    a = (sky_mask * (0.45 + 0.55 * skyness))[..., None] * (0.30 + 0.45 * t)
    img = 1 - (1 - img) * (1 - glow * a)

    # 5. Mist: a soft band along the far shore and wisps over the water.
    rng = np.random.default_rng(1998)
    noise = rng.random((h // 8, w // 8)).astype(np.float32)
    noise = np.asarray(Image.fromarray(np.uint8(noise * 255)).resize((w, h), Image.BICUBIC), dtype=np.float32) / 255
    noise = blur(noise, 24)
    noise = (noise - noise.min()) / (noise.max() - noise.min())
    shore = np.exp(-(((yy - WATER_Y) / 46.0) ** 2))
    water = smoothstep(WATER_Y, WATER_Y + 60, yy) * (1 - smoothstep(700, 864, yy)) * 0.45
    fog = (shore * 0.75 + water * (0.4 + 0.6 * noise)) * (0.55 + 0.45 * noise)
    fog_col = np.array([0.62, 0.66, 0.72], dtype=np.float32)
    img = 1 - (1 - img) * (1 - fog_col * (fog * 0.42)[..., None])

    out = Image.fromarray(np.uint8(np.clip(img, 0, 1) * 255 + 0.5), "RGB")
    out.save(DST, quality=88, optimize=True, progressive=True)
    print(f"{SRC} → {DST} ({w}×{h})")


if __name__ == "__main__":
    main()
