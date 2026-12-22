/* The MoodLens mark: a lens iris with seven blades, one for each emotion. */
const N = 7;

/** The seven blade shapes. `hole` is how far the iris is open, from 0 to `rim`. */
export function blades(hole = 44, { size = 256, rim = 116, gap = 9 } = {}) {
  const c = size / 2, turn = (2 * Math.PI) / N, r = Math.max(1, Math.min(hole, rim - 2));
  const corner = (i) => [r * Math.cos(i * turn - Math.PI / 2), r * Math.sin(i * turn - Math.PI / 2)];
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

const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** An iris in the page whose opening can be moved. */
export class Iris {
  /** `moved` is told about every new opening, so the page can move with the blades. */
  constructor(svg, hole = 44, options, moved) {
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
  to(hole, ms = 450) {
    cancelAnimationFrame(this.frame);
    if (hole === this.hole) return;
    if (calm.matches || document.hidden) return this.set(hole);
    const from = this.hole, t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, Math.max(0, (t - t0) / ms));
      this.set(from + (hole - from) * (1 - (1 - p) ** 3));
      if (p < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}
