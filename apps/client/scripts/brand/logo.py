"""MD Super Market logo, redrawn as vectors from the store sign (orange M, purple D, cart, rings).

Writes logo.svg (full), logo-mark.svg (no tagline), logo-icon.svg (app icon), favicon.svg and
logo-receipt.svg (black only, for thermal printers) into <out_dir>. Letters come from Inter
(SIL Open Font License) as outlines, so the logo looks the same without the font installed.

Needs: python3, fontTools (pip install fonttools), the Inter .otf files in /usr/share/fonts/opentype/inter/.
Usage: python3 apps/client/scripts/brand/logo.py apps/client/scripts/brand/svg
Then:  node apps/client/scripts/brand/assets.mjs   (PNG icons, receipt bitmap, Android/desktop icons)
"""
import math
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

ORANGE = '#EE8A10'
PURPLE = '#3B0F8F'
GREEN = '#22A447'
INK = '#2E2E38'

FONTS = '/usr/share/fonts/opentype/inter/'


class Font:
    def __init__(self, file):
        self.f = TTFont(FONTS + file)
        self.gs = self.f.getGlyphSet()
        self.cmap = self.f.getBestCmap()
        self.upm = self.f['head'].unitsPerEm
        self.hmtx = self.f['hmtx']

    def advance(self, ch, size):
        return self.hmtx[self.cmap[ord(ch)]][0] * size / self.upm

    def width(self, text, size, tracking=0.0):
        return sum(self.advance(c, size) for c in text) + tracking * size * (len(text) - 1)

    def path(self, text, size, x, baseline, tracking=0.0):
        """SVG path data for `text` starting at x on `baseline` (y down)."""
        s = size / self.upm
        out = []
        for ch in text:
            name = self.cmap[ord(ch)]
            pen = SVGPathPen(self.gs)
            self.gs[name].draw(TransformPen(pen, (s, 0, 0, -s, x, baseline)))
            out.append(pen.getCommands())
            x += self.advance(ch, size) + tracking * size
        return ' '.join(p for p in out if p)

    def bounds(self, ch, size):
        """Glyph ink box (xMin, yMin, xMax, yMax) in px, y up."""
        from fontTools.pens.boundsPen import BoundsPen
        bp = BoundsPen(self.gs)
        self.gs[self.cmap[ord(ch)]].draw(bp)
        return tuple(v * size / self.upm for v in bp.bounds)


BLACK = Font('Inter-Black.otf')
MEDIUM = Font('Inter-Medium.otf')
SEMI = Font('Inter-SemiBold.otf')


def f(v):
    return f'{v:.1f}'.rstrip('0').rstrip('.')


def swoosh(cx, cy, r, a0, a1, tmax, power=0.85, steps=90):
    """Crescent along a circle from angle a0 to a1 (degrees, clockwise from 3 o'clock, y down):
    outer edge on radius r, thickness growing from 0 to tmax in the middle and back to 0."""
    outer, inner = [], []
    for i in range(steps + 1):
        u = i / steps
        a = math.radians(a0 + (a1 - a0) * u)
        t = tmax * math.sin(math.pi * u) ** power
        outer.append((cx + r * math.cos(a), cy + r * math.sin(a)))
        inner.append((cx + (r - t) * math.cos(a), cy + (r - t) * math.sin(a)))
    pts = outer + inner[::-1]
    return 'M' + ' L'.join(f'{f(x)} {f(y)}' for x, y in pts) + ' Z'


def rings(cx=256, cy=256, r=238, t=18, mono=None, accent=True):
    purple = mono or PURPLE
    green = mono or GREEN
    out = (
        f'<path fill="{purple}" d="{swoosh(cx, cy, r, 62, 232, t)}"/>'
        f'<path fill="{green}" d="{swoosh(cx, cy, r, 246, 404, t)}"/>'
    )
    if accent:  # thin inner green accent at the bottom, as on the store sign
        out += f'<path fill="{green}" d="{swoosh(cx, cy, r - 24, 64, 118, t * 0.45)}"/>'
    return out


def cart(x, y, s, ink=INK, fill='#FFFFFF', halo='#FFFFFF'):
    """Shopping cart, 100 x 84 units at scale s, top-left (x, y). Drawn twice: a white halo first
    so it sits cleanly on the letters, then the ink."""
    def shape(stroke, width, body_fill):
        return (
            f'<g transform="translate({f(x)} {f(y)}) scale({s})" fill="none" stroke="{stroke}" '
            f'stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round">'
            f'<path d="M2 6 H14 L24 22"/>'
            f'<path d="M22 20 H98 L88 54 H32 Z" fill="{body_fill}"/>'
            f'<path d="M32 54 L36 64 H90"/>'
            f'<circle cx="44" cy="75" r="7" fill="{body_fill}"/>'
            f'<circle cx="84" cy="75" r="7" fill="{body_fill}"/>'
            f'</g>'
        )
    bars = ''.join(
        f'<path d="M{bx} 27 V47"/>' for bx in (40, 51, 62, 73, 84)
    )
    return (
        (shape(halo, 16, halo) if halo else '')
        + shape(ink, 7, fill)
        + f'<g transform="translate({f(x)} {f(y)}) scale({s})" stroke="{ink}" stroke-width="5" stroke-linecap="round">{bars}</g>'
    )


def md(cx, cap_top, cap_h, m_color=ORANGE, d_color=PURPLE, ink=INK, cart_fill='#FFFFFF', halo='#FFFFFF'):
    """'MD' with the cart over the top of the M/D junction; returns (svg, baseline, left, right)."""
    cap_ratio = BLACK.bounds('H', 1000)[3] / 1000
    size = cap_h / cap_ratio
    tracking = -0.035
    w = BLACK.width('MD', size, tracking)
    m_box = BLACK.bounds('M', size)
    x = cx - w / 2 - m_box[0] / 2
    baseline = cap_top + cap_h
    m_adv = BLACK.advance('M', size) + tracking * size
    svg = (
        f'<path fill="{m_color}" d="{BLACK.path("M", size, x, baseline)}"/>'
        f'<path fill="{d_color}" d="{BLACK.path("D", size, x + m_adv, baseline)}"/>'
    )
    # Cart over the M's right stem, basket touching the D, as on the store sign.
    d_left = x + m_adv + BLACK.bounds('D', size)[0]
    s = cap_h * 0.0080
    cart_x = d_left - 0.025 * cap_h - 98 * s
    cart_y = cap_top - 0.03 * cap_h - 20 * s
    svg += cart(cart_x, cart_y, s, ink=ink, fill=cart_fill, halo=halo)
    return svg, baseline, x, x + w


def svg_doc(body, size=512, bg=None, radius=0):
    back = ''
    if bg:
        back = f'<rect width="{size}" height="{size}" rx="{radius}" fill="{bg}"/>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">'
        f'{back}{body}</svg>\n'
    )


def tagline(cx, baseline, size, color=INK, font=MEDIUM):
    text = 'Super market'
    tracking = 0.01
    w = font.width(text, size, tracking)
    return f'<path fill="{color}" d="{font.path(text, size, cx - w / 2, baseline, tracking)}"/>'


# Full logo: rings, MD + cart, "Super market".
body, base, *_ = md(256, 150, 138)
full = rings() + body + tagline(256, base + 66, 46)
(OUT / 'logo.svg').write_text(svg_doc(full))

# Mark: rings + MD + cart, no tagline (small sizes: top bar, favicon).
body, *_ = md(256, 176, 158)
mark = rings(t=24, accent=False) + body
(OUT / 'logo-mark.svg').write_text(svg_doc(mark))

# App icon: the mark on a white rounded square.
icon = f'<g transform="translate(256 256) scale(0.9) translate(-256 -256)">{mark}</g>'
(OUT / 'logo-icon.svg').write_text(svg_doc(icon, bg='#FFFFFF', radius=112))

# Favicon / tiniest sizes: the two letters only, on a white rounded square.
cap_ratio = BLACK.bounds('H', 1000)[3] / 1000
tr = -0.04
fsize = 392 / BLACK.width('MD', 1, tr)
fw = BLACK.width('MD', fsize, tr)
fx = 256 - fw / 2 - BLACK.bounds('M', fsize)[0] / 2
fcap = fsize * cap_ratio
fbase = 236 + fcap / 2
fm = BLACK.advance('M', fsize) + tr * fsize
fav = (
    f'<path fill="{ORANGE}" d="{BLACK.path("M", fsize, fx, fbase)}"/>'
    f'<path fill="{PURPLE}" d="{BLACK.path("D", fsize, fx + fm, fbase)}"/>'
    f'<rect x="{f(256 - fw / 2)}" y="{f(fbase + 30)}" width="{f(fw)}" height="24" rx="12" fill="{GREEN}"/>'
)
(OUT / 'favicon.svg').write_text(svg_doc(fav, bg='#FFFFFF', radius=96))

# Thermal receipt: black only. The gray M is dithered at the printer's resolution (assets.mjs),
# so the two letters still read apart.
body, base, *_ = md(256, 150, 138, m_color='#8C8C8C', d_color='#000', ink='#000')
receipt = rings(mono='#000', t=20) + body + tagline(256, base + 66, 46, color='#000', font=SEMI)
(OUT / 'logo-receipt.svg').write_text(svg_doc(receipt))

print('ok', sorted(p.name for p in OUT.iterdir()))
