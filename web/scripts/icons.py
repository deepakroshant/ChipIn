# Builds ChipIn's home-screen icons: the split-circle mark with "ChipIn" under it.
# Run: python3 web/scripts/icons.py ChipIn/ChipIn/Assets.xcassets/ChipInLogo.imageset/ChipInLogo.png web/public
import sys
from PIL import Image, ImageDraw, ImageFont
src = Image.open(sys.argv[1]).convert('RGB')          # iOS ChipInLogo.png, 1024x1024
out = sys.argv[2]
BG = src.getpixel((512, 230))                          # the tile colour behind the mark
mark = src.crop((222, 232, 802, 792))                  # the circle, with its glow
from PIL import ImageFilter
ring = Image.new('L', mark.size, 0)                     # soft round cut-out: drops the old tile's corners
ImageDraw.Draw(ring).ellipse((14, 14, mark.size[0] - 14, mark.size[1] - 14), fill=255)
ring = ring.filter(ImageFilter.GaussianBlur(10))
WHITE, ORANGE = (245, 245, 245), (255, 122, 26)

def font(px):
    f = ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', px)
    try: f.set_variation_by_name('Bold')
    except Exception: pass
    return f

def icon(size, fill):          # fill: share of the icon the mark + word may use (maskable needs a safe zone)
    im = Image.new('RGB', (size, size), BG)
    d = ImageDraw.Draw(im)
    box = size * fill
    m = int(box * 0.66); t = int(box * 0.2)
    f = font(t)
    w1 = d.textlength('Chip', font=f); w2 = d.textlength('In', font=f)
    gap = int(box * 0.04)
    top = int((size - (m + gap + t)) / 2)
    im.paste(mark.resize((m, m), Image.LANCZOS), ((size - m) // 2, top), ring.resize((m, m), Image.LANCZOS))
    x = (size - (w1 + w2)) / 2; y = top + m + gap
    d.text((x, y), 'Chip', font=f, fill=WHITE, anchor='lt')
    d.text((x + w1, y), 'In', font=f, fill=ORANGE, anchor='lt')
    return im

icon(512, 0.86).save(f'{out}/pwa-512.png', optimize=True)
icon(512, 0.86).resize((192, 192), Image.LANCZOS).save(f'{out}/pwa-192.png', optimize=True)
icon(512, 0.62).save(f'{out}/pwa-maskable-512.png', optimize=True)   # Android crops to a circle: stay in the middle 80%
icon(540, 0.86).resize((180, 180), Image.LANCZOS).save(f'{out}/apple-touch-icon.png', optimize=True)
