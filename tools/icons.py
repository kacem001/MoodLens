"""Writes public/icons: the icon sheet, the logo and the favicon. Run: python tools/icons.py"""
import math, os, re

OUT = os.path.join(os.path.dirname(__file__), "..", "public", "icons")

# 24 unit grid, 1.75 stroke, round ends. Faces share one head and follow the muscles FER2013 labels describe.
LINE = {
    "menu": '<path d="M4 7h16M4 12h16M4 17h10"/>',
    "close": '<path d="M6 6l12 12M18 6 6 18"/>',
    "camera": '<path d="M4.500 7.500h3L9 5h6l1.500 2.500h3A1.500 1.500 0 0 1 21 9v9a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 18V9a1.500 1.500 0 0 1 1.500-1.500z"/><circle cx="12" cy="13" r="3.500"/>',
    "camera-off": '<path d="M9.200 5H15l1.500 2.500h3A1.500 1.500 0 0 1 21 9v8.200M17.500 19.500h-13A1.500 1.500 0 0 1 3 18V9a1.500 1.500 0 0 1 1.500-1.500h1M9.600 10.500a3.500 3.500 0 0 0 4.900 4.900M3 3l18 18"/>',
    "photo": '<rect x="3" y="4.500" width="18" height="15" rx="1.500"/><circle cx="8.500" cy="9.500" r="1.500"/><path d="M3.500 17.500 9 13l3.500 3 3.500-4 4.500 5"/>',
    "upload": '<path d="M12 15.500V4M7.500 8.500 12 4l4.500 4.500M4 15v3.500A1.500 1.500 0 0 0 5.500 20h13a1.500 1.500 0 0 0 1.500-1.500V15"/>',
    "flip": '<path d="M4 10a8 8 0 0 1 14.500-3L20 9M20 4.500V9h-4.500M20 14a8 8 0 0 1-14.500 3L4 15M4 19.500V15h4.500"/>',
    "stop": '<rect x="6" y="6" width="12" height="12" rx="1.500"/>',
    "scan": '<path d="M4 8.500V6a2 2 0 0 1 2-2h2.500M15.500 4H18a2 2 0 0 1 2 2v2.500M20 15.500V18a2 2 0 0 1-2 2h-2.500M8.500 20H6a2 2 0 0 1-2-2v-2.500"/><circle cx="12" cy="10.500" r="2.500"/><path d="M7.800 16.500c.8-1.800 2.300-2.700 4.200-2.700s3.400.9 4.200 2.700"/>',
    "bars": '<path d="M5 19v-6M12 19V5M19 19v-9"/>',
    "light": '<circle cx="12" cy="12" r="3.500"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400"/>',
    "person": '<circle cx="12" cy="8.500" r="4"/><path d="M4.500 20c1-3.800 3.700-5.700 7.500-5.700s6.500 1.900 7.500 5.700"/>',
    "people": '<circle cx="9.500" cy="9" r="3.500"/><path d="M3 19c.8-3.300 3-5 6.500-5s5.700 1.700 6.500 5M15.500 5.800a3.500 3.500 0 0 1 0 6.400M18 14.700c1.600.8 2.600 2.200 3 4.300"/>',
    "lock": '<rect x="5" y="10.500" width="14" height="9.500" rx="1.500"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500M12 14.500v1.500"/>',
    "mail": '<rect x="3" y="5" width="18" height="14" rx="1.500"/><path d="M3.700 6.500 12 13l8.300-6.500"/>',
    "copy": '<rect x="8.500" y="8.500" width="11.500" height="11.500" rx="1.500"/><path d="M15.500 8.500v-3A1.500 1.500 0 0 0 14 4H5.500A1.500 1.500 0 0 0 4 5.500V14a1.500 1.500 0 0 0 1.500 1.500h3"/>',
    "globe": '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.600 2.600 3.800 5.600 3.800 9s-1.200 6.400-3.800 9c-2.600-2.600-3.800-5.600-3.800-9S9.400 5.600 12 3z"/>',
    "heart": '<path d="M12 20C6.500 16.200 3.500 12.900 3.500 9.300 3.500 6.600 5.500 4.500 8 4.500c1.700 0 3.100.9 4 2.500.9-1.600 2.300-2.500 4-2.500 2.500 0 4.500 2.100 4.500 4.800 0 3.600-3 6.900-8.500 10.700z"/>',
    "chevron": '<path d="M6 9.500l6 6 6-6"/>',
}
DOT = 'stroke-width="2.700"'
FACE = {
    "angry": f'<path d="M6.800 8l3.700 1.900M17.200 8l-3.700 1.900M8.500 16.500c1-1.200 2.100-1.700 3.500-1.700s2.500.5 3.500 1.700"/><path d="M9 11.700h.01M15 11.700h.01" {DOT}/>',
    "disgust": f'<path d="M7.200 9.700l3 .9-3 .9M16.800 9.700l-3 .9 3 .9M7.800 16.200c1.200-1.400 2.500-1.600 4.200-1 1.500.5 2.900.4 4.200-.7M11 12.700l1-.7 1 .7"/>',
    "fear": f'<path d="M6.900 7.800l3-1.500M17.100 7.800l-3-1.500M8 16.800c.5-1.300 1.200-1.300 1.700-.6.500.7 1.100.7 1.600 0 .4-.7 1-.7 1.400 0 .5.700 1.100.7 1.600 0 .5-.7 1.200-.7 1.700.6"/><circle cx="9" cy="11" r="1.300"/><circle cx="15" cy="11" r="1.300"/>',
    "happy": '<path d="M7.200 10.700c.5-1.100 2.500-1.100 3 0M13.800 10.700c.5-1.100 2.500-1.100 3 0M7.500 13.700h9c-.4 2.500-2.100 4-4.500 4s-4.100-1.500-4.500-4z"/>',
    "sad": f'<path d="M7 9.200l3-1.200M17 9.200 14 8M8.300 17c.9-1.700 2.100-2.500 3.700-2.500s2.800.8 3.700 2.500"/><path d="M9 11.500h.01M15 11.500h.01" {DOT}/>',
    "surprise": f'<path d="M7.200 7.600c.8-1 2.200-1 3 0M13.800 7.600c.8-1 2.200-1 3 0"/><path d="M9 10.700h.01M15 10.700h.01" {DOT}/><ellipse cx="12" cy="16" rx="1.900" ry="2.400"/>',
    "neutral": f'<path d="M8.700 15.500h6.600"/><path d="M9 10.500h.01M15 10.500h.01" {DOT}/>',
}
BRANDS = {}  # filled from tools/brands.txt: the services' own marks


def blades(hole=44, rim=116, gap=9, c=128, n=7):
    turn = 2 * math.pi / n
    corner = lambda i: (hole * math.cos(i * turn - math.pi / 2), hole * math.sin(i * turn - math.pi / 2))

    def edge(i, shift=0):
        (x1, y1), (x2, y2) = corner(i), corner(i + 1)
        d = math.hypot(x2 - x1, y2 - y1)
        dx, dy = (x2 - x1) / d, (y2 - y1) / d
        return x1 + dy * shift, y1 - dx * shift, dx, dy

    def to_rim(e):
        x, y, dx, dy = e
        b = x * dx + y * dy
        s = -b + math.sqrt(b * b - (x * x + y * y - rim * rim))
        return x + dx * s, y + dy * s

    def meet(e, f):
        x, y, a, b = e
        u, v, p, q = f
        s = ((u - x) * q - (v - y) * p) / (a * q - b * p)
        return x + a * s, y + b * s

    at = lambda p: f"{c + p[0]:.2f} {c + p[1]:.2f}"
    out = []
    for i in range(n):
        own, before = edge(i), edge(i - 1, -gap)
        out.append(f"M{at(meet(before, own))}L{at(to_rim(own))}A{rim} {rim} 0 0 0 {at(to_rim(before))}Z")
    return out


RAMP = ["#22d3ee", "#3bb9f1", "#549ff3", "#6e85f5", "#8b5cf6", "#6e85f5", "#3bb9f1"]


def logo(colors, tile=None, **k):
    back = f'<rect width="256" height="256" rx="{tile[1]}" fill="{tile[0]}"/>' if tile else ""
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><title>MoodLens</title>' + back
            + "".join(f'<path fill="{c}" d="{d}"/>' for d, c in zip(blades(**k), colors)) + "</svg>\n")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for line in open(os.path.join(os.path.dirname(__file__), "brands.txt"), encoding="utf8"):
        name, path = line.strip().split(" ", 1)
        BRANDS[name] = path
    g = '<g fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'
    sheet = ['<svg xmlns="http://www.w3.org/2000/svg">']
    for name, art in LINE.items():
        sheet.append(f'<symbol id="{name}" viewBox="0 0 24 24">{g}{art}</g></symbol>')
    for name, art in FACE.items():
        sheet.append(f'<symbol id="{name}" viewBox="0 0 24 24">{g}<circle cx="12" cy="12" r="9.250"/>{art}</g></symbol>')
    for name, path in BRANDS.items():
        sheet.append(f'<symbol id="{name}" viewBox="0 0 24 24"><path fill="currentColor" d="{path}"/></symbol>')
    text = "\n".join(sheet + ["</svg>\n"])
    text = re.sub(r"(\.\d*?[1-9])0+(?=\D)|\.0+(?=\D)", r"\1", text)
    write = lambda name, body: open(os.path.join(OUT, name), "w", encoding="utf8", newline="\n").write(body)
    write("icons.svg", text)
    write("logo.svg", logo(RAMP))
    write("logo-white.svg", logo(["#fff"] * 7))
    write("logo-black.svg", logo(["#000"] * 7))
    write("favicon.svg", logo(RAMP, rim=124, hole=50, gap=15))
    write("app.svg", logo(RAMP, ("#070b16", 0), rim=88, hole=33, gap=8))
    print("icons:", len(LINE) + len(FACE) + len(BRANDS))
