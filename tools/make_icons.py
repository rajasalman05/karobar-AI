"""Make the app icons from tools/logo-source.png (run: python3 tools/make_icons.py)."""
import pathlib
from PIL import Image, ImageDraw

root = pathlib.Path(__file__).resolve().parent.parent
logo = Image.open(root / 'tools/logo-source.png').convert('RGB')
out = root / 'dist'
GREEN = (6, 57, 31)

def round_logo(size):
    """The logo is a circle that fills its square; cut the white corners away, antialiased."""
    big = logo.resize((size * 4, size * 4), Image.LANCZOS)
    mask = Image.new('L', big.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, big.size[0] - 1, big.size[1] - 1), fill=255)
    big.putalpha(mask)
    return big.resize((size, size), Image.LANCZOS)

def on_green(size, share):
    """Full-bleed square for launchers that apply their own mask (maskable, iOS)."""
    canvas = Image.new('RGB', (size, size), GREEN)
    d = round(size * share)
    mark = round_logo(d)
    canvas.paste(mark, ((size - d) // 2, (size - d) // 2), mark)
    return canvas

round_logo(512).save(out / 'icon-512.png')
round_logo(192).save(out / 'icon-192.png')
round_logo(48).save(out / 'favicon-48.png')
on_green(512, 0.78).save(out / 'icon-maskable-512.png')
on_green(180, 0.86).save(out / 'apple-touch-icon.png')
print('icons done')
