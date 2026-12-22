/* Opening a camera on as many phones and computers as possible, and saying clearly what went wrong. */

const ua = navigator.userAgent;
export const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/.test(ua);
/* Browsers inside other apps. Many of them never offer the camera. */
const inApp = /FBAN|FBAV|Instagram|Line\/|TikTok|musical_ly|Snapchat|Twitter|; wv\)/.test(ua) || !!window.TelegramWebviewProxy;

const has = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

/** "granted", "denied", "prompt" or "unknown". Firefox and older Safari cannot always tell. */
export async function permission(onChange) {
  try {
    const p = await navigator.permissions.query({ name: "camera" });
    if (onChange) p.onchange = () => onChange(p.state);
    return p.state;
  } catch { return "unknown"; }
}

function tries(facing, deviceId) {
  const small = (navigator.hardwareConcurrency || 8) <= 4;
  // Phones: 4:3 shows more of the face than 16:9 once the picture stands upright.
  const phone = matchMedia("(pointer: coarse)").matches;
  const size = small ? { width: { ideal: 640 }, height: { ideal: 480 } } : phone ? { width: { ideal: 1280 }, height: { ideal: 960 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  const pick = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } };
  // From best to simplest: some cameras refuse a size, some refuse a frame rate, a few refuse both.
  return [{ ...pick, ...size, frameRate: { ideal: 30 } }, { ...pick, width: { ideal: 640 }, height: { ideal: 480 } }, deviceId ? pick : { facingMode: facing }, true];
}

const GIVE_UP = new Set(["NotAllowedError", "SecurityError", "PermissionDeniedError"]);

export async function openCamera({ facing = "user", deviceId } = {}) {
  if (!has()) throw problem(!window.isSecureContext ? "insecure" : inApp ? "in-app" : "unsupported");
  let error;
  for (const video of tries(facing, deviceId)) {
    try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); }
    catch (e) {
      error = e;
      if (GIVE_UP.has(e.name)) break;
      if (e.name === "NotReadableError" || e.name === "AbortError") await new Promise((r) => setTimeout(r, 350)); // Android needs a moment to free the camera
    }
  }
  throw await explain(error);
}

const problem = (kind, cause) => Object.assign(new Error(kind), { kind, cause });

async function explain(e) {
  switch (e.name) {
    case "NotAllowedError": case "PermissionDeniedError": case "SecurityError": {
      if (/system/i.test(e.message)) return problem("system", e);
      const state = await permission();
      if (state === "granted") return problem("system", e); // the site may use it, the computer or phone says no
      if (state === "denied") return problem(inApp ? "in-app" : "blocked", e);
      return problem(inApp ? "in-app" : state === "prompt" ? "dismissed" : "blocked", e);
    }
    case "NotFoundError": case "DevicesNotFoundError": case "OverconstrainedError": return problem("missing", e);
    case "NotReadableError": case "TrackStartError": case "AbortError": return problem("busy", e);
    default: return problem("failed", e);
  }
}

/** Shows the stream and waits for the first picture. */
export async function play(video, stream) {
  // Set as properties too: some iPhones ignore the attributes and open their own player.
  video.muted = true; video.playsInline = true; video.autoplay = true;
  video.srcObject = stream;
  if (video.readyState < 2) await new Promise((done, fail) => {
    const late = setTimeout(() => fail(problem("busy")), 10000), ok = () => { clearTimeout(late); done(); };
    video.addEventListener("loadeddata", ok, { once: true });
    video.play().catch(() => {}); // iPhones only load data once playing
  });
  await video.play().catch((e) => { if (e.name === "NotAllowedError") throw problem("failed", e); });
}

export async function cameras() {
  try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch { return []; }
}

/** What to show for each problem: title, text, steps and which button helps. */
export function help(kind) {
  const site = location.host;
  const unblock = isIOS
    ? ["Tap the button at the left of the address bar.", "Open Website Settings, then Camera, and choose Allow.", "Come back here and try again."]
    : isAndroid
      ? ["Tap the icon at the left of the address bar.", "Open Permissions and turn Camera on.", "Come back here. The camera starts by itself."]
      : /Firefox/.test(ua)
        ? ["Click the crossed-out camera icon in the address bar.", "Remove the block next to Camera.", "Try again and choose Allow."]
        : /Macintosh/.test(ua) && !/Chrome|Edg/.test(ua)
          ? ["Open the Safari menu, then Settings for this website.", "Set Camera to Allow.", "Come back here and try again."]
          : ["Click the icon at the left of the address bar.", "Turn Camera on for this site.", "Come back here. The camera starts by itself."];
  const system = isIOS
    ? ["Open the Settings app.", "Find your browser and turn Camera on.", "Come back here and try again."]
    : isAndroid
      ? ["Open Settings, then Apps, and find your browser.", "Open Permissions and allow Camera.", "Come back here and try again."]
      : /Macintosh/.test(ua)
        ? ["Open System Settings, then Privacy & Security, then Camera.", "Turn your browser on.", "Restart the browser and try again."]
        : ["Open Windows Settings, then Privacy & security, then Camera.", "Turn on camera access for desktop apps.", "Come back here and try again."];
  return {
    blocked: { title: "Camera not allowed", text: `Your browser is blocking the camera for ${site}. Only you can change that:`, steps: unblock, action: "Try again" },
    dismissed: { title: "Camera not allowed yet", text: "Your browser asked to use the camera and got no answer. Press the button and choose Allow.", action: "Ask again" },
    system: { title: "Camera turned off on this device", text: "The site is allowed, but your device keeps the camera from the browser:", steps: system, action: "Try again" },
    missing: { title: "No camera found", text: "Connect a camera and try again, or use a photo instead.", action: "Try again" },
    busy: { title: "Camera is busy", text: "Another app or tab is using it. Close video calls and other camera apps, then try again.", action: "Try again" },
    "in-app": { title: "This app can't open the camera", text: "You are inside another app's browser. Open this page in Chrome, Safari or your usual browser.", action: "Copy the link", copy: true },
    insecure: { title: "Secure page needed", text: "Browsers only allow the camera on https pages. Open the https address of this site.", action: null },
    unsupported: { title: "This browser has no camera access", text: "Update your browser, or use a photo instead.", action: null },
    failed: { title: "The camera did not start", text: "Something went wrong while opening it. Try again, or use a photo instead.", action: "Try again" },
  }[kind] || help("failed");
}
