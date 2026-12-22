/* Pure image maths: no DOM and no TensorFlow, so it can run in the worker and in tests. */

export const EMOTIONS = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"];
export const DETECT = 128; // the face detector looks at 128 × 128 pixels
export const FACE = 48; // the emotion network looks at 48 × 48 pixels

/* Where faces sit inside FER2013 pictures, measured on 8,225 of them with this same detector:
   the face box is 40.8 pixels wide out of 48 and its middle is 3.6 pixels below the centre.
   Live faces are cropped the same way, so the network sees what it was trained on. */
const FRAME = FACE / 40.8;
const LIFT = 3.6 / FACE;

/* The network was trained with tilts up to 10°. Only the part of a head tilt beyond this is undone. */
const FREE_TILT = 12 * (Math.PI / 180);

const ANCHORS = (() => {
  const a = [];
  for (const [size, each] of [[16, 2], [8, 6]])
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let k = 0; k < each; k++) a.push((x + 0.5) / size, (y + 0.5) / size);
  return Float32Array.from(a);
})();

/** Fits an area of the frame into the detector's square input, values from -1 to 1. */
export function detectorInput(rgba, W, H, area = { x: 0, y: 0, w: W, h: H }) {
  const out = new Float32Array(DETECT * DETECT * 3);
  const side = Math.max(area.w, area.h), step = side / DETECT, n = Math.min(3, Math.max(1, Math.round(step)));
  const left = area.x + area.w / 2 - side / 2, top = area.y + area.h / 2 - side / 2;
  const x1 = Math.min(W, area.x + area.w), y1 = Math.min(H, area.y + area.h);
  let o = 0;
  for (let y = 0; y < DETECT; y++)
    for (let x = 0; x < DETECT; x++, o += 3) {
      let r = 0, g = 0, b = 0, hit = 0;
      for (let j = 0; j < n; j++) {
        const sy = Math.floor(top + (y + (j + 0.5) / n) * step);
        if (sy < area.y || sy >= y1) continue;
        for (let i = 0; i < n; i++) {
          const sx = Math.floor(left + (x + (i + 0.5) / n) * step);
          if (sx < area.x || sx >= x1) continue;
          const p = (sy * W + sx) * 4;
          r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; hit++;
        }
      }
      const k = hit ? 1 / (hit * 127.5) : 0;
      out[o] = r * k - 1; out[o + 1] = g * k - 1; out[o + 2] = b * k - 1;
    }
  return { data: out, side, left, top };
}

const overlap = (a, b) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

/** Turns the detector's raw numbers into faces, in frame pixels, best first. */
export function readFaces(boxes, scores, fit, least = 0.5) {
  const raw = [];
  for (let i = 0; i < scores.length; i++) {
    const score = 1 / (1 + Math.exp(-Math.max(-60, Math.min(60, scores[i]))));
    if (score < least) continue;
    const at = i * 16, ax = ANCHORS[i * 2], ay = ANCHORS[i * 2 + 1];
    const px = (k) => fit.left + (boxes[at + k] / DETECT + ax) * fit.side, py = (k) => fit.top + (boxes[at + k] / DETECT + ay) * fit.side;
    const w = (boxes[at + 2] / DETECT) * fit.side, h = (boxes[at + 3] / DETECT) * fit.side;
    if (!(w > 0 && h > 0)) continue;
    raw.push({ score, x: px(0) - w / 2, y: py(1) - h / 2, w, h, eyes: [px(4), py(5), px(6), py(7)] });
  }
  raw.sort((a, b) => b.score - a.score);
  // Several anchors see the same face: blend them, weighted by score, for a steady box.
  const faces = [];
  while (raw.length) {
    const best = raw[0], group = [];
    for (let i = raw.length - 1; i >= 0; i--) if (overlap(raw[i], best) > 0.3) group.push(...raw.splice(i, 1));
    const sum = group.reduce((s, f) => s + f.score, 0), mean = (get) => group.reduce((s, f) => s + get(f) * f.score, 0) / sum;
    faces.push({ score: best.score, x: mean((f) => f.x), y: mean((f) => f.y), w: mean((f) => f.w), h: mean((f) => f.h), eyes: [0, 1, 2, 3].map((k) => mean((f) => f.eyes[k])) });
  }
  return faces;
}

/** The largest face, but stay with the one already being followed unless another is clearly larger. */
export function mainFace(faces, last) {
  if (!faces.length) return null;
  const big = faces.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a));
  const same = last && faces.find((f) => overlap(f, last) > 0.25);
  return same && same.w * same.h * 1.6 > big.w * big.h ? same : big;
}

/** The tilted square to cut out for the emotion network. */
export function cropFor(face) {
  const [rx, ry, lx, ly] = face.eyes, tilt = Math.atan2(ly - ry, lx - rx);
  const angle = Math.sign(tilt) * Math.max(0, Math.abs(tilt) - FREE_TILT);
  const side = Math.max(face.w, face.h) * FRAME;
  return {
    side, angle,
    cx: face.x + face.w / 2 + Math.sin(angle) * LIFT * side,
    cy: face.y + face.h / 2 - Math.cos(angle) * LIFT * side,
  };
}

/** Cuts the face out as 48 × 48 grey values from 0 to 255. */
export function cropFace(rgba, W, H, { cx, cy, side, angle }) {
  const out = new Float32Array(FACE * FACE);
  const step = side / FACE, n = Math.min(4, Math.max(1, Math.round(step))), c = Math.cos(angle) * step, s = Math.sin(angle) * step;
  const grey = (x, y) => {
    const p = ((y < 0 ? 0 : y >= H ? H - 1 : y) * W + (x < 0 ? 0 : x >= W ? W - 1 : x)) * 4;
    return 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  };
  for (let y = 0; y < FACE; y++)
    for (let x = 0; x < FACE; x++) {
      let sum = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const u = x + (i + 0.5) / n - FACE / 2, v = y + (j + 0.5) / n - FACE / 2;
          const fx = cx + u * c - v * s - 0.5, fy = cy + u * s + v * c - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), a = fx - x0, b = fy - y0;
          sum += (grey(x0, y0) * (1 - a) + grey(x0 + 1, y0) * a) * (1 - b) + (grey(x0, y0 + 1) * (1 - a) + grey(x0 + 1, y0 + 1) * a) * b;
        }
      out[y * FACE + x] = sum / (n * n);
    }
  return out;
}

/** Brings back detail in dark or washed-out faces. Normal faces are left alone: stretching them lowers accuracy. */
export function fixLight(grey) {
  const sorted = Float32Array.from(grey).sort(), lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)], range = hi - lo;
  const WANTED = 110;
  if (range >= WANTED || range < 8) return grey;
  const gain = WANTED / range, mid = (lo + hi) / 2, to = Math.min(170, Math.max(85, mid));
  return grey.map((v) => Math.min(255, Math.max(0, (v - mid) * gain + to)));
}

/** Values from 0 to 1 for the network, mirrored if asked. */
export function networkInput(grey, mirror) {
  const out = new Float32Array(FACE * FACE);
  for (let y = 0; y < FACE; y++) for (let x = 0; x < FACE; x++) out[y * FACE + x] = grey[y * FACE + (mirror ? FACE - 1 - x : x)] / 255;
  return out;
}

/* Everyone's resting face is different: some look a little sad or stern without feeling so.
   Live scores are therefore compared with the same person's relaxed face. On selfies of 19 people,
   moved a little like a live camera, right answers rose from 55% to 63%. A larger OWN makes relaxed faces flicker. */
const OWN = 0.5, SHARPEN = 1.2;
export const logScores = (scores) => Array.from(scores, (v) => Math.log(v + 1e-3));

/** Scores compared with the person's relaxed face (its average logScores). Without one they stay as they are. */
export function compare(scores, relaxed) {
  if (!relaxed) return Array.from(scores);
  const e = logScores(scores).map((v, i) => Math.exp(SHARPEN * (v - OWN * relaxed[i]))), sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

/** Learns the relaxed face from about two seconds of live scores. Smiles and surprise start it again. */
export class Relaxed {
  constructor() { this.forget(); }
  forget() { this.face = null; this.first = 0; this.over = false; this.again(); }
  again() { this.sum = new Array(7).fill(0); this.n = 0; this.since = 0; }
  get learning() { return !this.face && !this.over; }
  add(scores, now) {
    if (!this.learning) return;
    this.first ||= now;
    if (now - this.first > 12000) { this.over = true; return; } // never relaxed: use the plain scores
    const top = scores.indexOf(Math.max(...scores));
    if (top === 3 || top === 5) return this.again();
    this.since ||= now;
    if (now - this.since < 400) return; // the face is still settling
    logScores(scores).forEach((v, i) => { this.sum[i] += v; });
    if (++this.n >= 6 && now - this.since >= 2000) this.face = this.sum.map((v) => v / this.n);
  }
}

/** Areas to search in a photo when the whole picture shows no face: small faces need a closer look. */
export function closerLooks(W, H) {
  const areas = [], short = Math.min(W, H);
  for (const part of [0.6, 0.36]) {
    const side = Math.max(DETECT, Math.round(short * part)), nx = Math.max(1, Math.ceil((W - side) / (side * 0.6)) + 1), ny = Math.max(1, Math.ceil((H - side) / (side * 0.6)) + 1);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
      areas.push({ x: nx > 1 ? Math.round(((W - side) * i) / (nx - 1)) : 0, y: ny > 1 ? Math.round(((H - side) * j) / (ny - 1)) : 0, w: Math.min(side, W), h: Math.min(side, H) });
  }
  return areas;
}
