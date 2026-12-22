"""Draws the README banner and button in assets/readme. Needs fonttools and brotli. Run: python tools/readme_art.py

GitHub shows these as images, where web fonts and scripts don't work: the text is turned into shapes,
and the blades move with SVG's own <animate>. The lens is the one in src/iris.js."""
import math, os, re
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "assets", "readme")
COLORS = {"happy": "#facc15", "surprise": "#f472b6", "sad": "#60a5fa", "angry": "#ef4444", "disgust": "#84cc16", "fear": "#a78bfa", "neutral": "#94a3b8"}
LOGO = re.findall(r'fill="(#\w+)"', open(os.path.join(ROOT, "public/icons/logo.svg"), encoding="utf8").read())
SHEET = open(os.path.join(ROOT, "public/icons/icons.svg"), encoding="utf8").read()


def font(name, weight):
    return instantiateVariableFont(TTFont(os.path.join(ROOT, "public/fonts", name)), {"wght": weight})


def text(f, words, x, y, size, spacing=0):
    """The words as one path, and where they end."""
    glyphs, names, k = f.getGlyphSet(), f.getBestCmap(), size / f["head"].unitsPerEm
    pen = SVGPathPen(glyphs, lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
    for c in words:
        g = glyphs[names[ord(c)]]
        g.draw(TransformPen(pen, (k, 0, 0, -k, x, y)))
        x += g.width * k + spacing * size
    return pen.getCommands(), x


def blades(hole, rim, gap=0.0, twist=0.0, n=7):
    turn, r = 2 * math.pi / n, max(1, min(hole, rim - 2))
    corner = lambda i: (r * math.cos(i * turn - math.pi / 2 + twist), r * math.sin(i * turn - math.pi / 2 + twist))
    def edge(i, shift=0.0):
        (x1, y1), (x2, y2) = corner(i), corner(i + 1)
        d = math.hypot(x2 - x1, y2 - y1); dx, dy = (x2 - x1) / d, (y2 - y1) / d
        return x1 + dy * shift, y1 - dx * shift, dx, dy
    def to_rim(e):
        x, y, dx, dy = e; b = x * dx + y * dy; s = -b + math.sqrt(max(0, b * b - (x * x + y * y - rim * rim)))
        return x + dx * s, y + dy * s
    def meet(e, f):
        x, y, a, b = e; u, v, p, q = f; s = ((u - x) * q - (v - y) * p) / (a * q - b * p)
        return x + a * s, y + b * s
    at = lambda p: f"{p[0]:.1f} {p[1]:.1f}"
    out = []
    for i in range(n):
        own, before = edge(i), edge(i - 1, -gap)
        out.append(f"M{at(meet(before, own))}L{at(to_rim(own))}A{rim} {rim} 0 0 0 {at(to_rim(before))}Z")
    return out


ease = lambda p: 4 * p ** 3 if p < .5 else 1 - (2 - 2 * p) ** 3 / 2


def moving(rest, shut, rim, gap, spin, seconds, times, fills, extra=""):
    """An iris that goes shut, open, shut. `times` says when it starts opening, is open, starts closing and is shut."""
    a, b, c, d = times; steps = 8
    keys = [(0, 0)] * (a > 0) + [(a + (b - a) * i / steps, ease(i / steps)) for i in range(steps + 1)] + [(c + (d - c) * i / steps, 1 - ease(i / steps)) for i in range(steps + 1)] + [(1, 0)] * (d < 1)
    frames = [blades(shut + (rest - shut) * o, rim, gap, spin * o) for _, o in keys]
    still = blades(rest, rim, gap, spin); when = ";".join(f"{t:.4f}".rstrip("0").rstrip(".") or "0" for t, _ in keys)
    return "".join(f'<path fill="{fills[i]}" d="{still[i]}"{extra}><animate attributeName="d" dur="{seconds}s" begin="-{seconds * (b + c) / 2:.2f}s" repeatCount="indefinite" keyTimes="{when}" values="{";".join(f[i] for f in frames)}"/></path>' for i in range(7))


def save(name, svg):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), "w", encoding="utf8", newline="\n") as f: f.write(svg)
    print(name, len(svg) // 1024, "KB")


sora, inter, bold = font("sora-latin-wght-normal.woff2", 800), font("inter-latin-wght-normal.woff2", 500), font("inter-latin-wght-normal.woff2", 700)

# ---- banner ----
SIZE, BASE, LEFT = 92, 178, 200
O = 0.80 * SIZE
m, x = text(sora, "M", LEFT, BASE, SIZE, -.02)
o1 = x + .03 * SIZE + O / 2; o2 = o1 + O + .06 * SIZE; oy = BASE - O / 2 + .11 * SIZE
rest, _ = text(sora, "dLens", o2 + O / 2 + .03 * SIZE, BASE, SIZE, -.02)
by, _ = text(inter, "by KacemLabs", LEFT + 4, BASE + 48, 28)
lines = [text(inter, t, 64, y, 33)[0] for t, y in (("Reads the expression on your face live,", 312), ("inside your browser. Nothing is uploaded.", 358))]
W, H, CX, CY = 372, 316, 950, 210
corner = math.hypot(W, H) / 2; T = 3.0; k = 7.2
order = list(COLORS)
faces = ""
for i, e in enumerate(order):
    art = re.search(rf'<symbol id="{e}"[^>]*>(.*?)</symbol>', SHEET).group(1).replace("currentColor", COLORS[e])
    shows = ("1;0", f"0;{1 / 7:.4f}") if i == 0 else ("0;1;0", f"0;{i / 7:.4f};{(i + 1) / 7:.4f}") if i < 6 else ("0;1", f"0;{6 / 7:.4f}")
    faces += f'<g opacity="{int(i == 0)}">{art}<animate attributeName="opacity" calcMode="discrete" dur="{7 * T}s" begin="-{T * .5:.2f}s" repeatCount="indefinite" values="{shows[0]}" keyTimes="{shows[1]}"/></g>'
lens = moving(128, 0, round(corner * 1.3), 0, .55, T, (.06, .4, .6, .94), ["url(#blade)"] * 7, ' stroke="#02050c" stroke-width="2" stroke-linejoin="round"')
save("banner.svg", f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 420" role="img" aria-labelledby="title desc">
<title id="title">MoodLens by KacemLabs</title>
<desc id="desc">Reads the expression on your face live, inside your browser. Nothing is uploaded. A camera lens opens on the seven faces MoodLens knows, one after another.</desc>
<defs>
<radialGradient id="teal" cx="0" cy=".2" r=".6"><stop stop-color="#0d3a44"/><stop offset="1" stop-color="#070b16" stop-opacity="0"/></radialGradient>
<radialGradient id="violet" cx="1" cy=".5" r=".55"><stop stop-color="#2c1850"/><stop offset="1" stop-color="#070b16" stop-opacity="0"/></radialGradient>
<linearGradient id="blade" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1f2d50"/><stop offset="1" stop-color="#0a1020"/></linearGradient>
<radialGradient id="glow"><stop stop-color="#123a63"/><stop offset=".6" stop-color="#2a1f63"/><stop offset="1" stop-color="#0a1020"/></radialGradient>
<clipPath id="box"><rect x="{-W / 2}" y="{-H / 2}" width="{W}" height="{H}" rx="26"/></clipPath>
<g id="o" transform="scale({O / 256:.4f})">{moving(58, 6, 124, 15, 0, 4.5, (.02, .2, .88, .98), LOGO)}</g>
</defs>
<rect width="1200" height="420" rx="28" fill="#070b16"/><rect width="1200" height="420" rx="28" fill="url(#teal)"/><rect width="1200" height="420" rx="28" fill="url(#violet)"/>
<g id="logo" transform="translate(124 {BASE - 16}) scale(.47)">{moving(44, 6, 116, 9, 0, 4.5, (.02, .2, .88, .98), LOGO)}</g>
<g id="name" fill="#e8ecf7"><path d="{m}"/><use href="#o" x="0" y="0" transform="translate({o1:.1f} {oy:.1f})"/><use href="#o" transform="translate({o2:.1f} {oy:.1f})"/><path d="{rest}"/></g>
<path id="maker" fill="#a5aec4" d="{by}"/>
<g id="promise" fill="#c9d1e4">{"".join(f'<path d="{d}"/>' for d in lines)}</g>
<g id="lens" transform="translate({CX} {CY})"><g clip-path="url(#box)"><circle r="{corner:.0f}" fill="url(#glow)"/><g transform="scale({k}) translate(-12 -12)">{faces}</g>{lens}</g><rect x="{-W / 2}" y="{-H / 2}" width="{W}" height="{H}" rx="26" fill="none" stroke="#2f4068" stroke-width="3"/></g>
</svg>
''')

# ---- button ----
label, end = text(bold, "Open MoodLens", 72, 45, 25)
w = round(end + 32)
cam = re.search(r'<symbol id="camera"[^>]*>(.*?)</symbol>', SHEET).group(1).replace("currentColor", "#06101c")
save("open.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} 72" width="{w}" height="72" role="img" aria-labelledby="t"><title id="t">Open MoodLens</title><defs><linearGradient id="g"><stop stop-color="#22d3ee"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs><rect width="{w}" height="72" rx="18" fill="url(#g)"/><g transform="translate(28 20) scale(1.33)">{cam}</g><path fill="#06101c" d="{label}"/></svg>\n')
