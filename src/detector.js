import { EMOTIONS } from "./vision.js";
import { Iris, swing } from "./iris.js";
import { cameras, help, openCamera, permission, play } from "./camera.js";

const $ = (id) => document.getElementById(id);
const NAMES = { angry: "Angry", disgust: "Disgust", fear: "Fear", happy: "Happy", sad: "Sad", surprise: "Surprise", neutral: "Neutral" };
const COLORS = { angry: "#ef4444", disgust: "#84cc16", fear: "#a78bfa", happy: "#facc15", sad: "#60a5fa", surprise: "#f472b6", neutral: "#94a3b8" };
const LOOK = 480; // longest side of the frames sent to the networks
const PHOTO = 1280;
const HISTORY = 30000;
const OPEN = 950, CLOSE = 650; // the lens, in ms
const calm = matchMedia("(prefers-reduced-motion: reduce)");

const video = $("video"), img = $("photo"), stage = $("stage"), overlay = $("overlay"), pen = overlay.getContext("2d");
const grab = document.createElement("canvas"), hand = grab.getContext("2d", { willReadFrequently: true });
const SHUT = 0, WIDE = 1;
/* The lens in front of the picture: its blades fill the whole stage, whatever its shape. 0 is shut, 1 is open past the corners. */
const lens = new Iris($("lens"), SHUT, { size: 0, gap: 0, twist: calm.matches ? 0 : 0.9 }, (hole) => { $("lensBox").style.visibility = hole === WIDE ? "hidden" : ""; });
let ajar = 0.3;
function fitLens() {
  const w = stage.clientWidth, h = stage.clientHeight, corner = Math.hypot(w, h) / 2;
  if (!corner) return;
  $("lens").setAttribute("viewBox", `${-w / 2} ${-h / 2} ${w} ${h}`);
  Object.assign(lens.options, { unit: corner * 1.13, rim: corner * 1.3 });
  ajar = (Math.min(w, h) * 0.36) / lens.options.unit;
  lens.set(lens.hole);
}
new ResizeObserver(fitLens).observe(stage);

/** While the camera is off, the lens opens a little on a dim light and shuts again. */
let peeking = 0;
function peek(wait) {
  clearTimeout(peeking);
  peeking = setTimeout(() => {
    if (mode !== "live" || !(state === "off" || state === "problem")) return;
    lens.to(ajar, 1100, swing);
    peeking = setTimeout(() => {
      if (state !== "off" && state !== "problem") return;
      lens.to(SHUT, 1100, swing);
      peek(calm.matches ? 10000 : 4500);
    }, 1300);
  }, wait);
}
if (matchMedia("(hover: hover)").matches) stage.addEventListener("pointerenter", () => { if (lens.hole === SHUT) peek(0); });
const still = $("still"), mood = new Iris($("mood"), 50, { gap: 7 });
const rows = EMOTIONS.map((e) => { const r = document.querySelector(`[data-emotion=${e}]`); return { row: r, bar: r.querySelector(".fill"), value: r.querySelector(".value") }; });

let mode = "live"; // or "photo"
let state = "off"; // off, asking, live, paused, problem
let trouble = null;
let stream = null, facing = "user", deviceId = "", mirrored = true;
let turn = 0; // goes up whenever the camera is started or stopped, so late answers can be ignored

/* ---------- the worker ---------- */
let worker = null, ready = false, broken = "", busy = false, sent = 0, sentAt = 0;

function wake() {
  if (worker) return;
  const url = "/js/worker.js";
  const safe = window.trustedTypes ? trustedTypes.createPolicy("moodlens", { createScriptURL: (u) => { if (u !== url) throw new TypeError("Not allowed"); return u; } }).createScriptURL(url) : url;
  worker = new Worker(safe);
  worker.onmessage = ({ data: m }) => {
    if (m.type === "ready") { ready = true; if (mode === "photo") readPhoto(); showIdle(); return; }
    if (m.type === "broken") { broken = m.message; console.error(m.message); showIdle(); return; }
    if (m.id !== sent) return;
    busy = false;
    if (m.type === "failed") { console.error(m.message); if (mode === "photo") nothing("Could not read this photo", "Try another one"); return; }
    if (mode === "live" ? state !== "live" : !img.src) return;
    if (mode === "live" && fresh) look(); // the worker starts on it while this result is drawn
    if (!m.result) return noFace();
    if (!m.result.hold) show(m);
  };
  worker.onerror = () => { broken = "worker"; showIdle(); };
}

/** Draws part of a picture small and sends its pixels. */
function send(source, x, y, w, h, most, live) {
  const k = Math.min(1, most / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  if (grab.width !== W || grab.height !== H) { grab.width = W; grab.height = H; }
  hand.drawImage(source, x, y, w, h, 0, 0, W, H);
  const { buffer } = hand.getImageData(0, 0, W, H).data;
  busy = true; sentAt = performance.now();
  worker.postMessage({ type: "frame", id: ++sent, live, w: W, h: H, buffer }, [buffer]);
}

/* ---------- live loop: always the newest camera picture, never a queue ---------- */
const nextFrame = "requestVideoFrameCallback" in HTMLVideoElement.prototype ? (f) => video.requestVideoFrameCallback(f) : (f) => requestAnimationFrame(f);

function loop(mine) {
  if (mine !== turn || state !== "live") return;
  if (busy && performance.now() - sentAt > 8000) busy = false; // the phone put the worker to sleep
  if (busy) fresh = true; else look();
  nextFrame(() => loop(mine));
}

let fresh = false; // a newer picture arrived while the worker was busy
function look() {
  fresh = false;
  // The whole picture is read, also the edges the stage hides, so a face close to the border still works.
  if (ready && video.readyState >= 2 && video.videoWidth && !document.hidden) send(video, 0, 0, video.videoWidth, video.videoHeight, LOOK, true);
}

/* ---------- camera ---------- */
async function start() {
  if (state === "asking") return;
  wake();
  halt();
  const mine = ++turn;
  setState("asking");
  let next;
  try {
    next = await openCamera({ facing, deviceId });
    if (mine !== turn) return next.getTracks().forEach((t) => t.stop());
    stream = next;
    const [track] = stream.getVideoTracks(), set = track.getSettings ? track.getSettings() : {};
    mirrored = set.facingMode !== "environment" && !(facing === "environment" && !set.facingMode);
    track.onended = () => mine === turn && fail("busy");
    track.onmute = () => mine === turn && state === "live" && setState("paused");
    track.onunmute = () => mine === turn && state === "paused" && resume(mine);
    video.classList.toggle("mirror", mirrored);
    await play(video, stream);
    if (mine !== turn) return;
    resume(mine);
    stayAwake();
    offerCameras(set.deviceId);
  } catch (e) {
    if (mine !== turn) return;
    if (next) next.getTracks().forEach((t) => t.stop());
    fail(e.kind || "failed", e);
  }
}

function resume(mine) {
  busy = false;
  past.length = 0;
  worker.postMessage({ type: "reset" });
  setState("live");
  loop(mine);
}

function halt() {
  turn++;
  if (state === "live") keepLast();
  if (stream) for (const t of stream.getTracks()) { t.onended = t.onmute = t.onunmute = null; t.stop(); }
  stream = null;
  video.srcObject = null;
  target = null;
  lock?.release().catch(() => {});
  lock = null;
}

function stop() { halt(); setState("off"); $("start").focus({ preventScroll: true }); }

function fail(kind, cause) {
  if (cause) console.warn(cause.cause || cause);
  halt();
  trouble = help(kind);
  trouble.kind = kind;
  setState("problem");
}

let lock = null;
async function stayAwake() { try { lock = await navigator.wakeLock.request("screen"); } catch { /* not offered here */ } }

async function offerCameras(current) {
  const all = await cameras(), touch = matchMedia("(pointer: coarse)").matches, list = $("which");
  $("flip").hidden = !(touch && all.length > 1);
  $("whichBox").hidden = touch || all.length < 2;
  list.replaceChildren(...all.map((d, i) => new Option(d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "") || `Camera ${i + 1}`, d.deviceId, false, d.deviceId === current)));
}

/** The lens closes over the last picture. The camera is already off by then, and the picture is wiped once the lens is shut. */
let wipe = 0;
function keepLast() {
  if (document.hidden || !video.videoWidth) return;
  still.width = video.videoWidth;
  still.height = video.videoHeight;
  still.classList.toggle("mirror", mirrored);
  still.getContext("2d").drawImage(video, 0, 0);
  still.hidden = false;
  clearTimeout(wipe);
  wipe = setTimeout(forgetLast, CLOSE + 60);
  $("cover").animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], CLOSE);
}
function forgetLast() { clearTimeout(wipe); still.hidden = true; still.width = still.height = 0; }

/* ---------- what the page says in each state ---------- */
function setState(s) {
  state = s;
  document.body.dataset.state = mode === "photo" ? "photo" : s;
  $("stop").hidden = $("controls").hidden = !(s === "live" || s === "paused");
  const busyNow = s === "asking";
  $("start").disabled = busyNow;
  $("cover").hidden = s === "live" || mode === "photo";
  if (s === "live" || mode === "photo") forgetLast();
  clearTimeout(peeking);
  if (s === "live") lens.to(WIDE, OPEN, swing); else lens.to(s === "asking" ? ajar : SHUT, CLOSE, swing);
  if (s === "off" || s === "problem") peek(1200);
  const status = { off: "Camera off", asking: "Waiting for the camera", live: "Live", paused: "Paused", problem: ["blocked", "dismissed", "system"].includes(trouble?.kind) ? "Not allowed" : "No camera" }[s];
  $("status").textContent = mode === "photo" ? "Photo" : status;

  const p = s === "problem" ? trouble : null;
  $("coverTitle").textContent = p ? p.title : { asking: "Allow the camera", paused: "Camera paused" }[s] || "Camera is off";
  $("coverText").textContent = p ? p.text : { asking: "Your browser is asking to use the camera. Choose Allow.", paused: "Your device paused the camera. It comes back by itself." }[s] || "Start it to see your expression read live. Nothing leaves your device.";
  $("steps").hidden = !p?.steps;
  $("steps").replaceChildren(...(p?.steps || []).map((t) => Object.assign(document.createElement("li"), { textContent: t })));
  $("startText").textContent = p ? p.action || "" : "Start camera";
  $("start").hidden = s === "asking" || s === "paused" || (p && !p.action);
  $("usePhoto").hidden = !p;
  showIdle();
}

function showIdle() {
  const status = $("status").textContent;
  if (mode === "photo") { if (!img.src) nothing("Standby", broken ? modelTrouble() : "Choose a photo to begin"); else if (!ready) nothing("One moment", broken ? modelTrouble() : "Loading the model"); return; }
  if (state === "live") return nothing(ready ? "Looking" : "One moment", ready ? "Finding your face" : broken ? modelTrouble() : "Loading the model");
  nothing({ asking: "Standby", problem: status === "Not allowed" ? "Not allowed" : "No camera", paused: "Paused" }[state] || "Camera off", { asking: "Waiting for your answer", problem: "No results without a picture", paused: "Waiting for the camera" }[state] || (broken ? modelTrouble() : "Start the camera to begin"));
}
const modelTrouble = () => /WebAssembly/.test(broken) ? "This browser can't run the model. Update it and try again." : "The model did not load. Check your connection and reload the page.";

/* ---------- results ---------- */
let shown = "", target = null, drawn = null, steady = { name: "", since: 0, said: "", at: 0 };
const past = [];

function showFace(name) { for (const f of ["scan", ...EMOTIONS]) $(`face-${f}`).toggleAttribute("hidden", f !== name); }

function nothing(title, text) {
  shown = "";
  target = null;
  $("top").textContent = title;
  $("sure").textContent = text;
  showFace("scan");
  rows.forEach((r, i) => { r.row.classList.remove("top"); r.bar.style.transform = "scaleX(0)"; r.value.textContent = "0%"; mood.paths[i].style.opacity = 0.16; });
  $("input").getContext("2d").clearRect(0, 0, 48, 48);
  $("results").classList.add("idle");
  $("hint").hidden = true;
  if (state !== "live") { past.length = 0; drawPast(); }
}

function hint(text) { $("hint").hidden = !text; if (text && $("hint").textContent !== text) $("hint").textContent = text; }

function noFace() {
  nothing("No face", mode === "live" ? "Move into the picture and look at the camera" : "Try a photo where the face is clear and looks forward");
  if (mode === "live") { hint("No face in view"); remember(-1, 0); } else paint();
  say("No face");
}

function show({ result, w, h }) {
  const { face, scores, crop } = result, best = scores.indexOf(Math.max(...scores)), name = EMOTIONS[best], sure = Math.round(scores[best] * 100);
  $("results").classList.remove("idle");
  hint(result.learning ? "Relax your face for a moment" : "");
  if (shown !== name) {
    shown = name;
    $("top").textContent = NAMES[name];
    showFace(name);
    rows.forEach((r, i) => r.row.classList.toggle("top", i === best));
  }
  $("sure").textContent = `${sure}% sure`;
  rows.forEach((r, i) => {
    r.bar.style.transform = `scaleX(${scores[i].toFixed(3)})`;
    r.value.textContent = `${Math.round(scores[i] * 100)}%`;
    mood.paths[i].style.opacity = (0.16 + 0.84 * scores[i]).toFixed(2);
  });
  drawInput(crop);
  target = { x: face.x / w, y: face.y / h, w: face.w / w, h: face.h / h, text: `${NAMES[name]} ${sure}%`, color: COLORS[name] };
  if (mode === "live") { remember(best, scores[best]); if (!painting) { painting = true; requestAnimationFrame(glide); } } else { drawn = target; paint(); }
  say(NAMES[name]);
}

/** Screen readers hear a mood once it has lasted, not thirty times a second. */
function say(text) {
  const now = performance.now();
  if (steady.name !== text) { steady.name = text; steady.since = now; }
  if (mode === "live" && (now - steady.since < 1200 || now - steady.at < 3000)) return;
  if (steady.said === text) return;
  steady.said = text; steady.at = now;
  $("spoken").textContent = text;
}

function drawInput(crop) {
  const c = $("input").getContext("2d"), d = c.createImageData(48, 48);
  for (let i = 0; i < crop.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = crop[i]; d.data[i * 4 + 3] = 255; }
  c.putImageData(d, 0, 0);
}

/* ---------- the frame around the face: moves on every screen refresh, between results ---------- */
let painting = false, before = 0;

function glide(now) {
  if (!target || state !== "live") { painting = false; drawn = null; return paint(); }
  const k = 1 - Math.exp(-Math.min(100, now - before) / 45);
  before = now;
  if (!drawn) drawn = { ...target };
  else for (const p of ["x", "y", "w", "h"]) drawn[p] += (target[p] - drawn[p]) * k;
  drawn.text = target.text; drawn.color = target.color;
  paint();
  requestAnimationFrame(glide);
}

function paint() {
  const ratio = Math.min(2, devicePixelRatio || 1), W = stage.clientWidth, H = stage.clientHeight;
  if (overlay.width !== Math.round(W * ratio) || overlay.height !== Math.round(H * ratio)) { overlay.width = Math.round(W * ratio); overlay.height = Math.round(H * ratio); }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, W, H);
  if (!drawn) return;
  let ox = 0, oy = 0, w = W, h = H;
  // Same fit as the CSS: a photo is shown whole, the video fills the stage and hides more below than above.
  const [nw, nh] = mode === "photo" ? [img.naturalWidth, img.naturalHeight] : [video.videoWidth, video.videoHeight];
  if (!nw || !nh) return;
  const k = Math[mode === "photo" ? "min" : "max"](W / nw, H / nh);
  w = nw * k; h = nh * k; ox = (W - w) / 2; oy = (H - h) * (mode === "photo" ? 0.5 : 0.42);
  // A little taller than the detector's box, so the forehead is inside.
  const bw = drawn.w * w, bh = drawn.h * h * 1.18, by = oy + drawn.y * h - drawn.h * h * 0.18;
  const bx = mode === "live" && mirrored ? ox + w - drawn.x * w - bw : ox + drawn.x * w;
  const arm = Math.min(bw, bh) * 0.2, r = Math.min(14, arm * 0.6);
  pen.strokeStyle = drawn.color; pen.lineWidth = 3; pen.lineCap = "round";
  pen.beginPath();
  for (const [cx, cy, dx, dy] of [[bx, by, 1, 1], [bx + bw, by, -1, 1], [bx + bw, by + bh, -1, -1], [bx, by + bh, 1, -1]]) {
    pen.moveTo(cx + dx * arm, cy); pen.lineTo(cx + dx * r, cy); pen.quadraticCurveTo(cx, cy, cx, cy + dy * r); pen.lineTo(cx, cy + dy * arm);
  }
  pen.stroke();
  const size = W < 520 ? 14 : 17;
  pen.font = `700 ${size}px Inter, system-ui, sans-serif`;
  const tw = pen.measureText(drawn.text).width + 20, th = size + 14;
  const tx = Math.min(W - tw - 8, Math.max(8, bx + bw / 2 - tw / 2));
  let ty = by - th - 10;
  if (ty < 8) ty = Math.min(H - th - 8, by + bh + 10);
  pen.fillStyle = drawn.color;
  pen.beginPath(); if (pen.roundRect) pen.roundRect(tx, ty, tw, th, 8); else pen.rect(tx, ty, tw, th); pen.fill();
  pen.fillStyle = "#06101c"; pen.textBaseline = "middle"; pen.fillText(drawn.text, tx + 10, ty + th / 2 + 1);
}

/* ---------- the last 30 seconds ---------- */
let pastAt = 0;
function remember(emotion, score) {
  const now = performance.now();
  past.push({ now, emotion, score });
  while (past.length && now - past[0].now > HISTORY) past.shift();
  if (now - pastAt > 90) { pastAt = now; drawPast(); }
}

function drawPast() {
  const c = $("past"), ratio = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight;
  if (!W) return;
  if (c.width !== Math.round(W * ratio) || c.height !== Math.round(H * ratio)) { c.width = Math.round(W * ratio); c.height = Math.round(H * ratio); }
  const p = c.getContext("2d"), end = past.length ? past[past.length - 1].now : 0;
  p.setTransform(ratio, 0, 0, ratio, 0, 0);
  p.clearRect(0, 0, W, H);
  for (let i = 0; i < past.length; i++) {
    const a = past[i];
    if (a.emotion < 0) continue;
    const b = past[i + 1], at = (t) => Math.round((W - ((end - t) / HISTORY) * W) * ratio) / ratio, x = at(a.now), x2 = b ? at(b.now) : W, tall = Math.max(3, H * a.score);
    p.fillStyle = COLORS[EMOTIONS[a.emotion]];
    p.fillRect(x, H - tall, Math.max(1 / ratio, x2 - x), tall);
  }
}

/* ---------- photo ---------- */
const TYPES = /^image\/(jpeg|png|webp|avif|gif|bmp|heic|heif)$/;

async function openPhoto(file) {
  if (!file) return;
  if (mode !== "photo") setMode("photo");
  $("photoError").hidden = true;
  const refuse = (text) => { $("photoError").textContent = text; $("photoError").hidden = false; };
  if (!TYPES.test(file.type)) return refuse("That is not a photo this page can read. Use a JPG, PNG or WebP file.");
  if (file.size > 40e6) return refuse("That photo is larger than 40 MB. Use a smaller one.");
  const url = URL.createObjectURL(file), test = new Image();
  test.src = url;
  try { await test.decode(); } catch { URL.revokeObjectURL(url); return refuse("This browser could not open that photo. Use a JPG, PNG or WebP file."); }
  if (img.src) URL.revokeObjectURL(img.src);
  drawn = target = null;
  img.src = url;
  img.hidden = false;
  await img.decode().catch(() => {});
  $("drop").hidden = true;
  $("another").hidden = false;
  wake();
  readPhoto();
}

function readPhoto() {
  if (!img.src) return;
  drawn = null; paint();
  if (!ready) return showIdle();
  nothing("One moment", "Reading the photo");
  send(img, 0, 0, img.naturalWidth, img.naturalHeight, PHOTO, false);
}

/* ---------- live or photo ---------- */
function setMode(m) {
  if (mode === m) return;
  mode = m;
  halt();
  trouble = null;
  drawn = null;
  steady = { name: "", since: 0, said: "", at: 0 };
  $("toLive").setAttribute("aria-pressed", m === "live");
  $("toPhoto").setAttribute("aria-pressed", m === "photo");
  $("photoBox").hidden = m !== "photo";
  setState("off");
  paint();
  if (m === "photo") { wake(); if (img.src) readPhoto(); } else check();
}

/** If the camera was blocked earlier, say so straight away instead of after a useless press. */
async function check() {
  const now = await permission((s) => {
    if (mode !== "live") return;
    if (s === "granted" && state === "problem") start();
    if (s === "denied" && state !== "asking") fail("blocked");
  });
  if (now === "denied" && mode === "live" && state === "off") fail("blocked");
}

/* ---------- buttons ---------- */
$("start").onclick = async () => {
  if (state === "problem" && trouble.copy) {
    try { await navigator.clipboard.writeText(location.href); $("startText").textContent = "Link copied"; } catch { $("startText").textContent = location.host; }
    return;
  }
  start();
};
$("stop").onclick = stop;
$("flip").onclick = () => { facing = facing === "user" ? "environment" : "user"; deviceId = ""; start(); };
$("which").onchange = (e) => { deviceId = e.target.value; start(); };
$("toLive").onclick = () => setMode("live");
$("toPhoto").onclick = $("usePhoto").onclick = () => setMode("photo");
$("file").onchange = (e) => { openPhoto(e.target.files[0]); e.target.value = ""; };
$("choose").onclick = $("another").onclick = () => $("file").click();

stage.addEventListener("dragover", (e) => { e.preventDefault(); stage.classList.add("drag"); });
stage.addEventListener("dragleave", (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove("drag"); });
stage.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); openPhoto(e.dataTransfer.files[0]); });
addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith("image/")); if (f) openPhoto(f); });

/* ---------- phones: locking, switching apps, turning the phone ---------- */
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !stream || mode !== "live") return;
  const [track] = stream.getVideoTracks();
  if (!track || track.readyState === "ended") return start(); // phones often end the camera in the background
  video.play().catch(() => {});
  busy = false;
  stayAwake();
});
addEventListener("pagehide", halt);
addEventListener("pageshow", (e) => { if (e.persisted) setState("off"); });
new ResizeObserver(() => { paint(); drawPast(); }).observe(stage);

setState("off");
check();
// Fetch the model once the page itself is done, unless the visitor is saving data.
if (!navigator.connection?.saveData) { const soon = () => setTimeout(wake, 200); if (document.readyState === "complete") soon(); else addEventListener("load", soon, { once: true }); }
