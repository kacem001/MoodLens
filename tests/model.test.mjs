/* The published model files are intact and give the same answers as the trained model. */
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as tf from "@tensorflow/tfjs-core";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import { Network } from "../src/engine.js";
import { EMOTIONS, networkInput } from "../src/vision.js";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const load = (name) => {
  const graph = JSON.parse(read(`public/model/${name}.json`)), bytes = read(`public/model/${graph.file}`);
  return { graph, bytes, buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
};
const faces = JSON.parse(read("tests/faces.json"));

before(async () => {
  setWasmPaths(decodeURIComponent(new URL("node_modules/@tensorflow/tfjs-backend-wasm/dist/", root).pathname).replace(/^\/(\w:)/, "$1"));
  await tf.setBackend("wasm");
  await tf.ready();
});

for (const name of ["emotion", "face"]) test(`${name}: the weights match their checksum`, () => {
  const { graph, bytes } = load(name);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), graph.sha256);
});

/* faces.json holds seven average faces with the scores the PyTorch weights give them.
   Blurring hundreds of angry or scared faces together leaves an unclear face, so the scores are compared, not the names. */
test("the browser network gives the same scores as the trained PyTorch weights", () => {
  const { graph, buffer } = load("emotion"), net = new Network(graph, buffer);
  for (const name of EMOTIONS) {
    const { pixels, scores } = faces[name], [got] = net.run(networkInput(pixels, false));
    assert.ok(Math.abs(got.reduce((x, y) => x + y, 0) - 1) < 1e-3, "scores add up to 1");
    scores.forEach((s, i) => assert.ok(Math.abs(got[i] - s) < 0.005, `${name}, ${EMOTIONS[i]}: ${got[i]} instead of ${s}`));
  }
});

test("the emotion network frees its memory after each picture", () => {
  const { graph, buffer } = load("emotion"), net = new Network(graph, buffer);
  net.run(networkInput(faces.happy.pixels, false));
  const kept = tf.memory().numTensors;
  for (let i = 0; i < 5; i++) net.run(networkInput(faces.happy.pixels, false));
  assert.equal(tf.memory().numTensors, kept);
});
