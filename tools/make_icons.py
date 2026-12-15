# Generates app icons (Android adaptive layers + Windows .ico) from code.
from PIL import Image, ImageDraw, ImageFilter
import os
S = 1024; SS = 2
out = os.path.join(os.path.dirname(__file__), '..', 'assets'); os.makedirs(out, exist_ok=True)

def gradient(size):
    im = Image.new('RGB', (size, size)); px = im.load()
    a, b = (200, 88, 80), (118, 40, 36)
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * size)
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return im

def cursor(size, scale=1.0):
    n = size * SS
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    # pointer arrow, tip at top-left
    pts = [(0.30, 0.25), (0.74, 0.43), (0.545, 0.50), (0.47, 0.70)]
    c = 0.5
    P = [((c + (x - c) * scale) * n, (c + (y - c) * scale) * n) for x, y in pts]
    w = int(0.062 * n * scale)
    d.polygon(P, fill=(255, 255, 255, 255))
    d.line(P + [P[0]], fill=(255, 255, 255, 255), width=w, joint='curve')
    for p in P: d.ellipse([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2], fill=(255, 255, 255, 255))
    # signal arcs bottom-right
    for i, r in enumerate((0.13, 0.22)):
        cx, cy = (c + (0.60 - c) * scale) * n, (c + (0.60 - c) * scale) * n
        rr = r * n * scale
        d.arc([cx - rr, cy - rr, cx + rr, cy + rr], 8, 82, fill=(255, 255, 255, 235 - i * 60), width=int(0.04 * n * scale))
    return im.resize((size, size), Image.LANCZOS)

bg = gradient(S); bg.save(os.path.join(out, 'icon-background.png'))
cursor(S, 0.62).save(os.path.join(out, 'icon-foreground.png'))
full = bg.convert('RGBA'); full.alpha_composite(cursor(S, 0.92))
full.save(os.path.join(out, 'icon-only.png'))
# rounded version for Windows / web
mask = Image.new('L', (S * SS, S * SS), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S * SS - 1, S * SS - 1], radius=int(S * SS * 0.225), fill=255)
mask = mask.resize((S, S), Image.LANCZOS)
rounded = Image.new('RGBA', (S, S), (0, 0, 0, 0)); rounded.paste(full, (0, 0), mask)
rounded.save(os.path.join(out, 'icon.png'))
rounded.save(os.path.join(out, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
rounded.resize((192, 192), Image.LANCZOS).save(os.path.join(out, 'icon-192.png'))
print('icons ok')
