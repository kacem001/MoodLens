/* Runs both networks away from the page, so the video and the buttons never wait for them. */
import * as tf from "@tensorflow/tfjs-core";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { Network } from "./engine.js";
import { Relaxed, closerLooks, compare, cropFace, cropFor, detectorInput, fixLight, mainFace, networkInput, readFaces } from "./vision.js";

let face, emotion;
let last = null; // face being followed
let smooth = null; // blended scores
let seen = 0, misses = 0, mirror = false;
const relaxed = new Relaxed(); // this person's resting face, kept in memory only
const AWAY = 3000; // gone for longer than this: it may be someone else

async function load(name) {
  const graph = await (await get(`/model/${name}.json`)).json();
  let buffer = await (await get(`/model/${graph.file}`)).arrayBuffer();
  if (!(await intact(buffer, graph.sha256))) {
    buffer = await (await get(`/model/${graph.file}`, "reload")).arrayBuffer(); // a cut-off download: ask once more
    if (!(await intact(buffer, graph.sha256))) throw new Error("The model file is damaged");
  }
  return new Network(graph, buffer);
}

async function get(url, cache = "default") {
  const r = await fetch(url, { cache });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}

async function intact(buffer, sha256) {
  if (!self.crypto?.subtle) return true;
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return Array.from(sum, (b) => b.toString(16).padStart(2, "0")).join("") === sha256;
}

async function start() {
  // One thread is enough (about 25 ms a frame on a laptop) and works on every phone.
  tf.env().set("WASM_HAS_MULTITHREAD_SUPPORT", false);
  setWasmPaths("/wasm/");
  if (!(await tf.setBackend("wasm"))) throw new Error("WebAssembly is not available");
  await tf.ready();
  [face, emotion] = await Promise.all([load("face"), load("emotion")]);
  face.run(new Float32Array(128 * 128 * 3)); // first runs are slow: do them before the camera starts
  emotion.run(new Float32Array(48 * 48));
}

function detect(rgba, W, H, area, least) {
  const fit = detectorInput(rgba, W, H, area), [boxes, scores] = face.run(fit.data);
  return readFaces(boxes, scores, fit, least);
}

function reset() {
  last = smooth = null;
  misses = 0;
}

function follow(found) {
  if (!last) return found;
  // Hold still when the face is still, keep up when it moves.
  const moved = Math.hypot(found.x + found.w / 2 - last.x - last.w / 2, found.y + found.h / 2 - last.y - last.h / 2) / found.w + Math.abs(found.w - last.w) / found.w;
  const k = Math.min(1, 0.35 + moved * 6), mix = (a, b) => a + (b - a) * k;
  return { ...found, x: mix(last.x, found.x), y: mix(last.y, found.y), w: mix(last.w, found.w), h: mix(last.h, found.h), eyes: found.eyes.map((v, i) => mix(last.eyes[i], v)) };
}

function live(rgba, W, H) {
  const now = performance.now();
  let found = mainFace(detect(rgba, W, H, undefined, last ? 0.4 : 0.6), last);
  if (!found) {
    if (last && ++misses < 3) return { hold: true }; // one blurred frame is not a missing face
    reset();
    if (now - seen > AWAY) relaxed.forget();
    return null;
  }
  misses = 0;
  found = last = follow(found);
  const crop = fixLight(cropFace(rgba, W, H, cropFor(found)));
  // Every other frame is mirrored. Blended over time this gives the accuracy of two looks for the price of one.
  mirror = !mirror;
  const [plain] = emotion.run(networkInput(crop, mirror));
  relaxed.add(Array.from(plain), now);
  const now7 = compare(plain, relaxed.face);
  const k = smooth ? 1 - Math.exp(-(now - seen) / 130) : 1;
  smooth = smooth ? smooth.map((v, i) => v + (now7[i] - v) * k) : Array.from(now7);
  seen = now;
  return { face: found, scores: smooth, crop, learning: relaxed.learning };
}

function photo(rgba, W, H) {
  let faces = detect(rgba, W, H, undefined, 0.6);
  if (!faces.length) for (const area of closerLooks(W, H)) faces.push(...detect(rgba, W, H, area, 0.75));
  const found = mainFace(faces);
  if (!found) return null;
  const crop = fixLight(cropFace(rgba, W, H, cropFor(found)));
  const [a] = emotion.run(networkInput(crop, false)), [b] = emotion.run(networkInput(crop, true));
  return { face: found, scores: Array.from(a, (v, i) => (v + b[i]) / 2), crop };
}

self.onmessage = ({ data: m }) => {
  if (m.type === "reset") { relaxed.forget(); return reset(); }
  if (m.type !== "frame") return;
  try {
    const t = performance.now(), rgba = new Uint8ClampedArray(m.buffer);
    const result = m.live ? live(rgba, m.w, m.h) : photo(rgba, m.w, m.h);
    self.postMessage({ type: "result", id: m.id, result, w: m.w, h: m.h, ms: performance.now() - t });
  } catch (e) {
    self.postMessage({ type: "failed", id: m.id, message: String(e?.message || e) });
  }
};

start().then(() => self.postMessage({ type: "ready" }), (e) => self.postMessage({ type: "broken", message: String(e?.message || e) }));
