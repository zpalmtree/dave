#!/usr/bin/env python3
"""OALGO meme GIF: angry point at the camera, text flashing up chunk by chunk.

Edit the settings below and re-run:  python3 make_gif.py
Output goes to OUTPUT (default oalgo-meme.gif next to this file).
"""
import math
import os
import random
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont

# ---------------------------------------------------------------- settings --
TEXT = "GO JEWS GO JEWS GO JEWS GO JEWS"
WORDS_PER_FLASH = 2         # words shown per flash; 0 = whole TEXT at once
FLASH_FRAMES = 6            # frames each chunk stays on screen
GAP_FRAMES = 1              # blank frames between chunks (0 = back to back)
HOLD_FULL_FRAMES = 14       # frames showing the whole TEXT at the end (0 = skip)
TEXT_POSITION = "bottom"    # "bottom", "top" or "center"
TEXT_COLORS = ["#FFFFFF", "#FFE600", "#FF2A2A"]  # cycles per chunk
OUTLINE = "#000000"
FONT_PATHS = [              # first one that exists wins
    "/mnt/c/Windows/Fonts/impact.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
IMAGE = "src/point-china.png"  # or "src/point.png" for the Mexican-flag shirt
SIZE = 480                  # output width/height in px
FPS = 15
SHAKE_PX = 6                # camera shake strength on each hit
PUNCH_ZOOM = 0.10           # extra zoom on each hit, decays over the chunk
RED_FLASH = True            # brief red tint on each hit
OUTPUT = "oalgo-meme.gif"
SEED = 7
# ---------------------------------------------------------------------------

HERE = os.path.dirname(os.path.abspath(__file__))


def font_path():
    for path in FONT_PATHS:
        if os.path.exists(path):
            return path
    raise SystemExit("No font found; add one to FONT_PATHS.")


def chunks(text, n):
    words = text.split()
    if n <= 0:
        return [" ".join(words)]
    return [" ".join(words[i:i + n]) for i in range(0, len(words), n)]


def wrap_to_fit(draw, text, path, max_w, max_h):
    """Largest font size (and line wrap) that fits the box."""
    words = text.split()
    for size in range(int(max_h), 10, -2):
        font = ImageFont.truetype(path, size)
        lines, line = [], ""
        for word in words:
            trial = f"{line} {word}".strip()
            if draw.textlength(trial, font=font) <= max_w or not line:
                line = trial
            else:
                lines.append(line)
                line = word
        lines.append(line)
        widest = max(draw.textlength(l, font=font) for l in lines)
        height = len(lines) * size * 1.05
        if widest <= max_w and height <= max_h:
            return font, lines
    return ImageFont.truetype(path, 12), [text]


def draw_caption(frame, text, color, scale, width=0.84):
    draw = ImageDraw.Draw(frame)
    box_w = SIZE * width  # 0.84 leaves room for the slam-in overshoot
    box_h = SIZE * (0.30 if len(text.split()) <= 3 else 0.40)
    font, lines = wrap_to_fit(draw, text, font_path(), box_w * scale, box_h * scale)
    line_h = font.size * 1.05
    total = line_h * len(lines)
    if TEXT_POSITION == "top":
        y = SIZE * 0.04
    elif TEXT_POSITION == "center":
        y = (SIZE - total) / 2
    else:
        y = SIZE - total - SIZE * 0.05
    stroke = max(2, font.size // 14)
    for line in lines:
        w = draw.textlength(line, font=font)
        draw.text(((SIZE - w) / 2, y), line, font=font, fill=color,
                  stroke_width=stroke, stroke_fill=OUTLINE)
        y += line_h


def base_frame(src, zoom, dx, dy, tint):
    w, h = src.size
    crop = min(w, h) / (1 + zoom)
    cx, cy = w / 2 + dx * w / SIZE, h / 2 + dy * h / SIZE
    cx = min(max(cx, crop / 2), w - crop / 2)
    cy = min(max(cy, crop / 2), h - crop / 2)
    box = (cx - crop / 2, cy - crop / 2, cx + crop / 2, cy + crop / 2)
    frame = src.resize((SIZE, SIZE), Image.LANCZOS, box=box)
    if tint > 0:
        red = Image.new("RGB", frame.size, (255, 0, 0))
        frame = Image.blend(frame, red, tint)
    return frame


def build_frames():
    rng = random.Random(SEED)
    src = Image.open(os.path.join(HERE, IMAGE)).convert("RGB")
    base_zoom = 0.04  # headroom so shake never shows an edge
    frames = []
    for index, chunk in enumerate(chunks(TEXT, WORDS_PER_FLASH)):
        color = TEXT_COLORS[index % len(TEXT_COLORS)]
        for f in range(FLASH_FRAMES):
            decay = math.exp(-f / 1.6)
            shake = SHAKE_PX * decay
            frame = base_frame(src, base_zoom + PUNCH_ZOOM * decay,
                               rng.uniform(-shake, shake), rng.uniform(-shake, shake),
                               0.28 if RED_FLASH and f == 0 else 0)
            # text slams in big and settles
            draw_caption(frame, chunk, color, 1.0 + 0.15 * math.exp(-f / 0.8) if f < 3 else 1.0)
            frames.append(frame)
        for _ in range(GAP_FRAMES):
            frames.append(base_frame(src, base_zoom, 0, 0, 0))
    for f in range(HOLD_FULL_FRAMES):
        shake = SHAKE_PX * 0.5
        frame = base_frame(src, base_zoom + PUNCH_ZOOM * 0.5,
                           rng.uniform(-shake, shake), rng.uniform(-shake, shake), 0)
        draw_caption(frame, TEXT, TEXT_COLORS[(f // 2) % len(TEXT_COLORS)], 1.0, width=0.96)
        frames.append(frame)
    return frames


def save_gif(frames, out):
    if shutil.which("ffmpeg"):
        with tempfile.TemporaryDirectory() as tmp:
            for i, frame in enumerate(frames):
                frame.save(os.path.join(tmp, f"{i:04d}.png"))
            pattern = os.path.join(tmp, "%04d.png")
            subprocess.run([
                "ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", pattern,
                "-filter_complex",
                "[0:v]split[a][b];[a]palettegen=stats_mode=full[p];"
                "[b][p]paletteuse=dither=bayer:bayer_scale=3",
                "-loop", "0", out], check=True)
    else:
        frames[0].save(out, save_all=True, append_images=frames[1:], loop=0,
                       duration=int(1000 / FPS), optimize=True)


if __name__ == "__main__":
    out = os.path.join(HERE, OUTPUT)
    frames = build_frames()
    save_gif(frames, out)
    print(f"wrote {out}: {len(frames)} frames, {len(frames) / FPS:.1f} s, "
          f"{os.path.getsize(out) / 1024:.0f} KB")
