/* Finding, framing and cutting out faces. */
import test from "node:test";
import assert from "node:assert/strict";
import { FACE, Relaxed, closerLooks, compare, cropFace, cropFor, fixLight, logScores, mainFace, networkInput } from "../src/vision.js";

const face = (x, y, w, lift = 0) => ({ x, y, w, h: w, eyes: [x + w * 0.3, y + w * 0.4, x + w * 0.7, y + w * 0.4 + lift] });

test("the largest face is chosen, and nothing when there is none", () => {
  const small = face(0, 0, 50), big = face(200, 0, 120);
  assert.equal(mainFace([small, big]), big);
  assert.equal(mainFace([]), null);
});

test("the followed face is kept when another one is only slightly larger", () => {
  const mine = face(0, 0, 100), other = face(300, 0, 110);
  assert.equal(mainFace([mine, other], face(4, 2, 100)), mine);
  const huge = face(300, 0, 180);
  assert.equal(mainFace([mine, huge], face(4, 2, 100)), huge);
});

test("a small tilt is left alone and a large one is corrected", () => {
  assert.equal(cropFor(face(0, 0, 100, 2)).angle, 0);
  const tilted = cropFor(face(0, 0, 100, 40)).angle;
  assert.ok(tilted > 0.3 && tilted < Math.PI / 4);
});

test("a face at the edge of the picture still gives 48 × 48 values", () => {
  const rgba = new Uint8ClampedArray(64 * 64 * 4).fill(200);
  const grey = cropFace(rgba, 64, 64, { cx: 2, cy: 2, side: 60, angle: 0.4 });
  assert.equal(grey.length, FACE * FACE);
  assert.ok(grey.every((v) => Math.abs(v - 200) < 0.01));
});

test("dark faces gain contrast, normal ones are untouched", () => {
  const ramp = (lo, hi) => Float32Array.from({ length: FACE * FACE }, (_, i) => lo + ((hi - lo) * i) / (FACE * FACE - 1));
  const range = (a) => Math.max(...a) - Math.min(...a), normal = ramp(20, 230), dark = ramp(10, 40);
  assert.equal(fixLight(normal), normal);
  assert.ok(range(fixLight(dark)) > range(dark) * 3);
  assert.ok(fixLight(dark).every((v) => v >= 0 && v <= 255));
});

test("mirroring flips each row and values go from 0 to 1", () => {
  const grey = Float32Array.from({ length: FACE * FACE }, (_, i) => (i % FACE) * 5);
  const plain = networkInput(grey, false), mirrored = networkInput(grey, true);
  assert.equal(plain[1], mirrored[FACE - 2]);
  assert.ok(plain.every((v) => v >= 0 && v <= 1));
});

const calm = [0.2, 0.01, 0.05, 0.01, 0.35, 0.01, 0.37]; // a resting face that looks a little sad and stern

test("scores are compared with the person's own relaxed face", () => {
  const top = (s) => s.indexOf(Math.max(...s)), mine = logScores(calm);
  assert.deepEqual(compare(calm, null), calm);
  assert.equal(top(compare(calm, mine)), 6, "the relaxed face itself is neutral");
  const angry = [0.33, 0.02, 0.05, 0.01, 0.23, 0.01, 0.35];
  assert.equal(top(angry), 6);
  assert.equal(top(compare(angry, mine)), 0, "a clear step towards angry is seen");
  assert.ok(Math.abs(compare(angry, mine).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test("the relaxed face is learned in two seconds, never from a smile, and gives up in the end", () => {
  const smile = [0, 0, 0, 0.9, 0, 0, 0.1], r = new Relaxed();
  for (let t = 100; t <= 1500; t += 100) r.add(calm, t);
  r.add(smile, 1600); // starts again
  for (let t = 1700; t <= 3600; t += 100) r.add(calm, t);
  assert.ok(r.learning);
  for (let t = 3700; t <= 3800; t += 100) r.add(calm, t);
  assert.ok(!r.learning && Math.abs(r.face[0] - logScores(calm)[0]) < 1e-9);
  r.forget();
  for (let t = 5000; t <= 18000; t += 100) r.add(smile, t);
  assert.ok(!r.learning && r.face === null);
});

test("closer looks at a photo stay inside it and reach its corners", () => {
  for (const [w, h] of [[1200, 800], [600, 1600], [150, 100]]) {
    const areas = closerLooks(w, h);
    assert.ok(areas.every((a) => a.x >= 0 && a.y >= 0 && a.x + a.w <= w && a.y + a.h <= h), `${w}×${h}`);
    assert.ok(areas.some((a) => a.x === 0 && a.y === 0) && areas.some((a) => a.x + a.w === w && a.y + a.h === h), `${w}×${h} corners`);
  }
});
