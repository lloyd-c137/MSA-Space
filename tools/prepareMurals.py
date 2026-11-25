"""Offline asset conversion for the inner-ring wall murals (owner-supplied MSA-wall-textures, 2026-11-05).

Trims the white margin around each source picture, scales it to fit 2048 x 1024 and writes a WebP plus a size
manifest the derivation tool (tools/deriveMuralsCli.ts) reads. Source pictures are not committed; run with the
unpacked archive folder:

    python3 -I tools/prepareMurals.py /path/to/MSA-wall-textures
"""

import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

# Published name -> source file in the archive.
SOURCES = {
    'f01-north-gate': '022-e0ff01dd-9c1a-4309-8ce9-a697eae6fc6a.jpg',
    'f02-self-caring': '021-91b67edb-dd25-452a-bebc-602d39749555.jpg',
    'f03-s308-s309': '019-9f9c699a-2ac6-4ae5-9fea-86fb9c2b1fa9.jpg',
    'f05-imagination': '1c173eae34794b5071511c5874d2fa98.png',
    'f06-s406': '003-panel-s406.png',
    'f07-s100': '002-panel-s100.png',
    'f08-restrooms': '001-panel-bathroom.png',
    'f12-lighting-room': 'a3faf5f795922effdff9bdb64ff4e750.png',
    'l4-left': '004-panel-0-left.png',
    'l4-door': '006-panel-0-door.png',
    'l4-right': '005-panel-0-right.png',
}
MAX_W, MAX_H = 2048, 1024


def trim(image: Image.Image) -> Image.Image:
    """Crops the near-white margin the exports were padded with."""
    rgb = image.convert('RGB')
    diff = ImageChops.difference(rgb, Image.new('RGB', rgb.size, (255, 255, 255))).convert('L')
    box = diff.point(lambda v: 255 if v > 18 else 0).getbbox()
    return rgb.crop(box) if box else rgb


def main() -> None:
    source = Path(sys.argv[1])
    out = Path(__file__).resolve().parent.parent / 'public/assets/campus/murals'
    out.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for name, file in SOURCES.items():
        picture = trim(Image.open(source / file))
        scale = min(1.0, MAX_W / picture.width, MAX_H / picture.height)
        size = (round(picture.width * scale), round(picture.height * scale))
        picture = picture.resize(size, Image.LANCZOS)
        picture.save(out / f'{name}.webp', 'WEBP', quality=82, method=6)
        manifest[name] = {'width': size[0], 'height': size[1], 'source': file}
    (out / 'images.json').write_text(json.dumps(manifest, indent=2) + '\n')


if __name__ == '__main__':
    main()
