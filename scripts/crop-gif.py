#!/usr/bin/env python3
"""Crop / rotate an animated GIF while preserving every frame.

Usage: python scripts/crop-gif.py <src.gif> <dest.gif> <x> <y> <w> <h> <rotate>
x/y/w/h are normalized 0..1 crop values relative to the rotated frame;
rotate is a multiple of 90 degrees clockwise.
"""
import sys
from PIL import Image, ImageSequence


def main():
    src, dest = sys.argv[1], sys.argv[2]
    x, y, w, h = (float(v) for v in sys.argv[3:7])
    rotate = int(sys.argv[7]) % 360

    im = Image.open(src)
    loop = im.info.get("loop", 0)
    frames = []
    durations = []

    for frame in ImageSequence.Iterator(im):
        duration = frame.info.get("duration", im.info.get("duration", 100))
        durations.append(int(duration) if duration else 100)
        rgba = frame.convert("RGBA")
        if rotate:
            # Pillow rotates counter-clockwise for positive angles; match the
            # clockwise convention used by sharp and the admin preview.
            rgba = rgba.rotate(-rotate, expand=True, resample=Image.Resampling.BICUBIC)
        fw, fh = rgba.size
        left = max(0, min(fw - 1, round(x * fw)))
        top = max(0, min(fh - 1, round(y * fh)))
        width = max(1, min(fw - left, round(w * fw)))
        height = max(1, min(fh - top, round(h * fh)))
        cropped = rgba.crop((left, top, left + width, top + height))
        frames.append(cropped.convert("P", palette=Image.Palette.ADAPTIVE, colors=256))

    frames[0].save(
        dest,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=loop,
        disposal=2,
        optimize=False,
    )


if __name__ == "__main__":
    main()
