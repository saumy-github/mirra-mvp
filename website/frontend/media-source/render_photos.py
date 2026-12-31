#!/usr/bin/env python3
"""Render the landing page's photo loops and posters from media-source/photos.

Needs opencv-python, Pillow and an ffmpeg binary (set FFMPEG if it is not on PATH).
Usage: python media-source/render_photos.py [S01 S14 ...]
"""
import math, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "public" / "mirra"
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
FPS = 24
WIDE, FULL, TALL, CARD = (1280, 720), (1920, 1080), (1600, 1120), (1200, 1000)

# id: (slug, size, seconds, [panel, ...]); panel = (photo, x0, x1, focus_x, focus_y, crop zoom, drift_x, drift_y)
def one(photo, fx=.5, fy=.5, z=1.0, dx=.0, dy=.0): return [(photo, 0, 1, fx, fy, z, dx, dy)]
def pair(flat, worn, fx, fy, z=1.0): return [(flat, 0, .42, .5, .5, 1.0, 0, .3), (worn, .42, 1, fx, fy, z, 0, -.3)]
CLIPS = {
 "S01": ("s01-hero-garment-rail", WIDE, 6, one("sample-rail", dx=.6)),
 "S02": ("s02-hero-structured-jacket", FULL, 6, one("worn-black-overcoat", dx=-.4)),
 "S03": ("s03-hero-satin-drape", WIDE, 6, one("satin-skirt-window-light", fy=.6, dy=.6)),
 "S05": ("s05-hero-fluid-garment", FULL, 6, one("worn-satin-skirt", dx=.4)),
 "S06": ("s06-hero-knit-drape", WIDE, 6, one("macro-navy-knit", dx=.6, dy=.3)),
 "S07": ("s07-hero-avatar-view", WIDE, 6, one("studio-full-length", fy=0)),
 "S08": ("s08-hero-outerwear", FULL, 6, one("worn-red-coat", dx=.4)),
 "S09": ("s09-hero-size-choice", WIDE, 6, one("rejected-clothes", dx=.3)),
 "S10": ("s10-hero-body-representation", FULL, 6, one("worn-charcoal-blazer", fy=.1, dx=-.4)),
 "S11": ("s11-hero-seam-to-interface", WIDE, 6, one("macro-denim", dx=-.6, dy=.2)),
 "S12": ("s12-hero-browser-continuity", WIDE, 6, one("tailor-table", dx=.5)),
 "S13": ("s13-hero-confident-parcel", WIDE, 6, one("pleated-skirt-wind", dx=.5)),
 "S14": ("s14-outcome-fit-decision", TALL, 8, one("two-sizes", fx=1, dx=-.3)),
 "S15": ("s15-outcome-one-size", TALL, 8, one("one-parcel", fx=1, dx=-.3)),
 "S16": ("s16-outcome-retained-margin", TALL, 8, one("returns-shelf", fx=1, dx=.3)),
 "S19": ("s19-feature-realistic-drape", CARD, 9, one("worn-satin-skirt", fx=.3, fy=.3, dy=.4)),
 "S23": ("s23-proof-structured-jacket", WIDE, 6, pair("flat-charcoal-blazer", "worn-charcoal-blazer", .95, .3)),
 "S24": ("s24-proof-fluid-dress", WIDE, 6, pair("flat-satin-skirt", "worn-satin-skirt", .38, .5)),
 "S25": ("s25-proof-knit-top", WIDE, 6, pair("flat-cobalt-knit", "one-parcel", .85, .4)),
 "S26": ("s26-proof-trouser-fit", WIDE, 6, pair("flat-red-coat", "worn-red-coat", .22, .3, 1.15)),
 "S27": ("s27-proof-outerwear-layering", WIDE, 6, pair("flat-black-overcoat", "worn-black-overcoat", .72, .4)),
}
PHOTOS = {}
def photo(name):
    if name not in PHOTOS:
        PHOTOS[name] = cv2.imread(str(HERE / "photos" / f"{name}.jpg"))
    return PHOTOS[name]

def view(img, w, h, fx, fy, zoom, dx, dy, k):
    """Sub-pixel crop. k runs 0..1..0 over the loop, so the last frame meets the first."""
    H, W = img.shape[:2]
    push = zoom * (1.02 + .055 * k)
    cw = min(W, H * w / h) / push; ch = cw * h / w
    room_x, room_y = (min(W, H*w/h) - cw), (min(H, W*h/w) - ch)
    x = np.clip((W - cw) * fx + dx * room_x * (k - .5), 0, W - cw)
    y = np.clip((H - ch) * fy + dy * room_y * (k - .5), 0, H - ch)
    s = w / cw
    m = np.float32([[s, 0, -x * s], [0, s, -y * s]])
    interp = cv2.INTER_AREA if s < .6 else cv2.INTER_CUBIC
    if s < .75:  # soften before shrinking to stop fine weaves shimmering
        img = cv2.GaussianBlur(img, (0, 0), .35 / s)
    return cv2.warpAffine(img, m, (w, h), flags=interp, borderMode=cv2.BORDER_REPLICATE)

def frame(panels, size, p):
    k = (1 - math.cos(2 * math.pi * p)) / 2
    w, h = size; out = np.empty((h, w, 3), np.uint8)
    for (name, a, b, *rest) in panels:
        l, r = round(a * w), round(b * w)
        out[:, l:r] = view(photo(name), r - l, h, *rest, k)
    return out

def encode(path, size):
    return subprocess.Popen([FFMPEG, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{size[0]}x{size[1]}",
        "-r", str(FPS), "-i", "-", "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-profile:v", "high",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path)], stdin=subprocess.PIPE)

def render(key):
    slug, size, secs, panels = CLIPS[key]
    proc = encode(OUT / "video" / f"{slug}.mp4", size)
    n = secs * FPS
    for i in range(n):
        f = frame(panels, size, i / n)
        if i == 0:
            Image.fromarray(f[:, :, ::-1]).save(OUT / "posters" / f"{slug}.webp", quality=88, method=6)
        proc.stdin.write(f.tobytes())
    proc.stdin.close()
    if proc.wait(): raise RuntimeError(key)
    return key

if __name__ == "__main__":
    keys = sys.argv[1:] or list(CLIPS)
    with ThreadPoolExecutor(3) as pool:
        print(*pool.map(render, keys))
