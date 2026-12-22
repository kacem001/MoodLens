/* The MoodLens mark: a lens iris with seven blades, one for each emotion. */
const N = 7;
/** The o's in the name are small, so they have wider gaps and a wider opening than the logo. */
export const O = { hole: 58, rim: 124, gap: 15 };

/** The seven blade shapes. `hole` is how far the iris is open, in `unit`s, up to `rim`. `twist` turns the blades as they open. */
export function blades(hole = 44, { size = 256, rim = 116, gap = 9, unit = 1, twist = 0 } = {}) {
  const c = size / 2, turn = (2 * Math.PI) / N, r = Math.max(1, Math.min(hole * unit, rim - 2)), from = hole * twist - Math.PI / 2;
  const corner = (i) => [r * Math.cos(i * turn + from), r * Math.sin(i * turn + from)];
  const edge = (i, shift = 0) => {
    const [x1, y1] = corner(i), [x2, y2] = corner(i + 1), d = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / d, dy = (y2 - y1) / d;
    return [x1 + dy * shift, y1 - dx * shift, dx, dy];
  };
  const toRim = ([x, y, dx, dy]) => { const b = x * dx + y * dy, s = -b + Math.sqrt(Math.max(0, b * b - (x * x + y * y - rim * rim))); return [x + dx * s, y + dy * s]; };
  const meet = ([x, y, a, b], [u, v, p, q]) => { const s = ((u - x) * q - (v - y) * p) / (a * q - b * p); return [x + a * s, y + b * s]; };
  const at = ([x, y]) => `${(c + x).toFixed(2)} ${(c + y).toFixed(2)}`;
  return Array.from({ length: N }, (_, i) => {
    const own = edge(i), before = edge(i - 1, -gap);
    return `M${at(meet(before, own))}L${at(toRim(own))}A${rim} ${rim} 0 0 0 ${at(toRim(before))}Z`;
  });
}

const settle = (p) => 1 - (1 - p) ** 3;
export const swing = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2);

/** An iris in the page whose opening can be moved. */
export class Iris {
  /** `moved` is told about every new opening, so the page can move with the blades. */
  constructor(svg, hole = 44, options = {}, moved) {
    this.options = options;
    this.moved = moved;
    this.paths = [...svg.querySelectorAll("path")];
    this.set(hole);
  }
  set(hole) {
    this.hole = hole;
    blades(hole, this.options).forEach((d, i) => this.paths[i].setAttribute("d", d));
    this.moved?.(hole);
  }
  /** Moves to `hole`, starting from wherever the blades are now. */
  to(hole, ms = 450, ease = settle) {
    cancelAnimationFrame(this.frame);
    if (hole === this.hole) return;
    if (document.hidden) return this.set(hole);
    const from = this.hole, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, Math.max(0, (t - t0) / ms));
      this.set(from + (hole - from) * ease(p));
      if (p < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}
