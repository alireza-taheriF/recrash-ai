"""Generate held-out synthetic clips and separate truth files for seeds 101-103.

Uses the same fixed-camera projective geometry as research/generate.py but with
unseen random seeds, different trajectories/speeds/headings, and distinct
occlusion/illumination conditions. Outputs are written to
research/benchmarks/heldout/ and kept strictly separate from public/0..5.mp4.
"""

from pathlib import Path
from PIL import Image, ImageDraw
import json
import math
import random
import subprocess
import numpy as np

W, H = 960, 540
OUT_DIR = Path("research/benchmarks/heldout")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def project(x, y, z=0):
    return round(480 + 26 * x - 15 * y), round(270 + 10 * x + 18 * y - 22 * z)


def build_background(seed):
    random.seed(seed)
    im = Image.new("RGB", (W, H), "#8b9260")
    d = ImageDraw.Draw(im)

    def poly(pts, color):
        d.polygon([project(*pt) for pt in pts], color)

    def rect(x, y, w, h, color):
        poly([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], color)

    for r, c in [
        (8, "#676962"),
        (7.9, "#c7c3b4"),
        (6.3, "#555555"),
        (6.2, "#dcd7ca"),
        (6, "#616467"),
    ]:
        rect(-50, -r, 100, r * 2, c)
        rect(-r, -50, r * 2, 100, c)

    for i in range(-40, 40):
        if abs(i) < 7:
            continue
        for a in [-0.11, 0.11, 5.6, -5.7, -3, 3]:
            if abs(a) == 3 and i % 3:
                continue
            c = "#efbe65" if abs(a) < 1 else "#deded4"
            rect(i, a, 1.1, 0.09, c)
            rect(a, i, 0.09, 1.1, c)

    def draw_tree(x, y, draw_ctx):
        X, Y = project(x, y)
        for _ in range(420):
            ang = random.random() * 6.28
            rad = random.random() * 62
            u = X + rad * math.cos(ang)
            v = Y + rad * math.sin(ang) * 0.78
            b = random.randrange(25, 65) + int((Y - v) * 0.55)
            draw_ctx.ellipse((u - 9, v - 9, u + 9, v + 9), (b + 15, b + 38, b))

    for s in [-1, 1]:
        for t in [-1, 1]:
            for i in [11, 15]:
                draw_tree(s * i, t * 11, d)
                draw_tree(s * 11, t * i, d)

    arr = np.asarray(im).astype(float) + np.random.default_rng(seed).normal(
        0, 6.5, (H, W, 1)
    )
    return Image.fromarray(np.clip(arr, 0, 255).astype("uint8")), draw_tree


def draw_car(d, x, y, a, c):
    def q(u, v, z):
        return (
            x + u * math.cos(a) - v * math.sin(a),
            y + v * math.cos(a) + u * math.sin(a),
            z,
        )

    def layer(l, w, z, o=0):
        return [q(o + i * l, j * w, z) for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]

    def poly(pts, color):
        d.polygon([project(*pt) for pt in pts], color)

    poly(layer(2.42, 1.08, 0, 0.18), "#35383a")
    L = layer(2.24, 0.94, 0.18)
    U = layer(2.24, 0.94, 0.82)
    for j in range(4):
        poly([L[j - 1], L[j], U[j], U[j - 1]], ["#123574", "#8e2427"][c])
    paint = ["#197aff", "#fc3930"][c]
    poly(U, paint)
    poly(layer(1.63, 0.88, 0.84, -0.13), "#162533")
    poly(layer(0.97, 0.73, 1.26, -0.18), paint)
    for s in [-1, 1]:
        poly([q(i, s * j, 0.86) for i, j in [(2, 0.4), (2, 0.85), (2.24, 0.85), (2.24, 0.4)]], "#fff4d2")
        for i in [-1.4, 1.4]:
            u, v = project(*q(i, s * 0.94, 0.25))
            if (s == 1) == (abs(a) < 0.5):
                d.ellipse((u - 8, v - 8, u + 8, v + 8), "#191d22")
                d.ellipse((u - 4, v - 4, u + 4, v + 4), "#aaaeb1")


def trajectory(seed, t):
    if seed == 101:
        # Unseen faster crossing with slight lateral offset
        h = min(t - 3.6, 0.0)
        return [
            (-2.0 + h * 5.6, -1.8, 0.0),
            (-1.8, 2.2 - h * 4.5, -math.pi / 2),
        ]
    if seed == 102:
        # Decelerating merge with non-zero curvature
        v0 = 6.0
        a = -0.75
        s = v0 * t + 0.5 * a * t * t
        return [
            (-15.0 + s, 2.8 - 0.28 * t, -0.08),
            (-12.0 + 3.2 * t, -1.2, 0.0),
        ]
    # seed == 103: dim + partial tree occlusion
    h = min(t - 4.2, 0.0)
    return [
        (-1.2 + h * 4.7, 1.8, 0.0),
        (2.1, -1.4 + h * 3.8, math.pi / 2),
    ]


def main():
    for seed in [101, 102, 103]:
        bg, draw_tree = build_background(seed)
        mp4_path = OUT_DIR / f"heldout_{seed}.mp4"
        truth_path = OUT_DIR / f"truth_{seed}.json"
        proc = subprocess.Popen(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-s",
                f"{W}x{H}",
                "-r",
                "20",
                "-i",
                "-",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "faststart",
                str(mp4_path),
            ],
            stdin=subprocess.PIPE,
        )
        frames = []
        for n in range(121):
            t = n / 20.0
            pair = trajectory(seed, t)
            im = bg.copy()
            d = ImageDraw.Draw(im)
            for idx, pose in enumerate(pair):
                draw_car(d, *pose, idx)
            if seed == 103:
                random.seed(seed + 999)
                draw_tree(-5.5, 1.5, d)
                im = im.point(lambda px: int(px * 0.58))
            frames.append([t, pair])
            proc.stdin.write(im.tobytes())
        proc.stdin.close()
        assert proc.wait() == 0, f"FFmpeg failed for held-out seed {seed}"
        with open(truth_path, "w", encoding="utf-8") as fh:
            json.dump(
                {
                    "seed": seed,
                    "split": "held-out",
                    "frames": frames,
                    "size": [4.48, 1.88],
                },
                fh,
            )
        print(f"Generated held-out seed {seed}: {mp4_path} & {truth_path}")


if __name__ == "__main__":
    main()
