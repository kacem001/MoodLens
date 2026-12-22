/* Builds public/ from src/ and site/. Run: npm run make */
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { O, blades } from "../src/iris.js";

const ORIGIN = process.env.SITE || "https://moodlens-mu.vercel.app";
const root = path.resolve(import.meta.dirname, ".."), at = (...p) => path.join(root, ...p), read = (...p) => fs.readFileSync(at(...p), "utf8");
const write = (file, text) => { fs.mkdirSync(path.dirname(at("public", file)), { recursive: true }); fs.writeFileSync(at("public", file), text); };

await build({
  entryPoints: ["detector", "site"].map((n) => at("src", `${n}.js`)),
  outdir: at("public/js"), bundle: true, minify: true, format: "esm", target: ["es2020", "safari15"], legalComments: "none",
  logLevel: "warning",
});
// The worker is loaded as a plain script: module workers are missing on older phones.
await build({ entryPoints: [at("src/worker.js")], outfile: at("public/js/worker.js"), bundle: true, minify: true, format: "iife", platform: "browser", target: ["es2020", "safari15"], legalComments: "none", external: ["fs", "path", "worker_threads", "perf_hooks", "os", "util", "crypto"], logLevel: "error" });
fs.mkdirSync(at("public/wasm"), { recursive: true });
for (const f of ["tfjs-backend-wasm.wasm", "tfjs-backend-wasm-simd.wasm"]) fs.copyFileSync(at("node_modules/@tensorflow/tfjs-backend-wasm/dist", f), at("public/wasm", f));

/* ---------- pieces the pages use ---------- */
const NAMES = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"], title = (n) => n[0].toUpperCase() + n.slice(1);
const COLORS = ["#ef4444", "#84cc16", "#a78bfa", "#facc15", "#60a5fa", "#f472b6", "#94a3b8"];
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="/icons/icons.svg#${n}"/></svg>`;
const iris = (id) => (id === "lens"
  ? `<svg id="lens"><defs><linearGradient id="blade" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1b2745"/><stop offset="1" stop-color="#0a1020"/></linearGradient><radialGradient id="glow"><stop stop-color="#123a63"/><stop offset=".55" stop-color="#2a1f63"/><stop offset="1" stop-color="#0a1020"/></radialGradient></defs><circle class="light" r="50%" fill="url(#glow)"/>${'<path fill="url(#blade)"/>'.repeat(7)}</svg>`
  : `<svg id="${id}" viewBox="0 0 256 256">${COLORS.map((c) => `<path fill="${c}" opacity=".2"/>`).join("")}</svg>`);
/* The logo and the two o's of the name are in the page, not in images, so that site.js can move their blades. */
const logo = () => read("public/icons/logo.svg").trim().replace(/<title>.*?<\/title>/, "").replace("<svg ", '<svg class="mark" aria-hidden="true" ');
const LOGO = [...logo().matchAll(/fill="(#\w+)"/g)].map((m) => m[1]);
const o = () => `<svg class="o" viewBox="0 0 256 256">${blades(O.hole, O).map((d, i) => `<path fill="${LOGO[i]}" d="${d}"/>`).join("")}</svg>`;
const name = () => `<span class="word"><span class="hear">MoodLens</span><span aria-hidden="true">M${o()}${o()}dLens</span> <small>by KacemLabs</small></span>`;
const rows = () => NAMES.map((n) => `<li class="${n}" data-emotion="${n}"><span class="name">${icon(n)}${title(n)}</span><span class="track"><span class="fill"></span></span><span class="value">0%</span></li>`).join("\n        ");

/* All faces are in the page from the start: changing one <use> would ask the server again on every mood. */
const faces = () => ["scan", ...NAMES].map((n) => `<svg class="i" id="face-${n}"${n === "scan" ? "" : " hidden"}><use href="/icons/icons.svg#${n}"/></svg>`).join("");

const { confusion } = JSON.parse(read("site/results.json"));
const sum = (a) => a.reduce((x, y) => x + y, 0), share = (r, c) => Math.round((confusion[r][c] / sum(confusion[r])) * 100);
const recall = () => NAMES.map((n, i) => [n, share(i, i), i]).sort((a, b) => b[1] - a[1])
  .map(([n, v, i]) => `<li class="${n}"><span class="name">${icon(n)}${title(n)}</span><svg class="b" aria-hidden="true"><rect width="${v}%" height="100%" rx="4" fill="${COLORS[i]}"/></svg><span class="value">${v}%</span></li>`).join("");
const table = () => `<table class="grid7"><caption>Each row is the emotion most of the ten people chose and shows, out of 100 pictures, what the model answered. Bright squares on the diagonal are correct answers.</caption><thead><tr><td></td>${NAMES.map((n) => `<th scope="col">${icon(n)}<span>${title(n)}</span></th>`).join("")}</tr></thead><tbody>${NAMES.map((n, r) => `<tr><th scope="row">${title(n)}</th>${NAMES.map((_, c) => `<td class="h${Math.min(9, Math.floor(share(r, c) / 10))}">${share(r, c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

/* One drawing per stage: the square is the picture size, the depth is the number of patterns. */
const layers = () => [["Input", "48 × 48, grey", 48, 1], ["Two convolutions", "32 patterns, 48 × 48", 48, 32], ["Four convolutions", "64 patterns, 24 × 24", 24, 64], ["Four convolutions", "128 patterns, 12 × 12", 12, 128], ["Four convolutions", "256 patterns, 6 × 6", 6, 256], ["Answer", "7 scores", 0, 7]]
  .map(([a, b, size, depth], i) => {
    const t = i / 5, color = `rgb(${[[34, 139], [211, 92], [238, 246]].map(([x, y]) => Math.round(x + (y - x) * t)).join(" ")})`;
    let art;
    if (size) {
      const s = 34 + size * 1.25, n = Math.max(1, Math.round(depth / 32)), off = 7;
      art = Array.from({ length: n }, (_, k) => { const x = 4 + (n - 1 - k) * off, y = 146 - s - (n - 1 - k) * off; return `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="3" fill="#0b1120" stroke="${color}" stroke-width="1.5"/>`; }).join("");
    } else {
      const n = depth === 7 ? 7 : 12, h = depth === 7 ? 11 : 6;
      art = Array.from({ length: n }, (_, k) => `<rect x="4" y="${146 - (k + 1) * (h + 2)}" width="${depth === 7 ? 48 : 20}" height="${h}" rx="2" fill="${depth === 7 ? COLORS[n - 1 - k] : color}"/>`).join("");
    }
    return `<li><svg viewBox="0 0 160 150" preserveAspectRatio="xMinYMax meet" aria-hidden="true">${art}</svg><b>${a}</b>${b}</li>`;
  }).join("");

/* ---------- pages ---------- */
const layout = read("site/layout.html"), urls = [];
for (const file of fs.readdirSync(at("site/pages")).sort()) {
  const [front, ...rest] = read("site/pages", file).replace(/\r/g, "").split("\n---\n"), page = JSON.parse(front), url = ORIGIN + page.path;
  const schema = page.schema || (page.crumb && { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "MoodLens", item: `${ORIGIN}/` }, { "@type": "ListItem", position: 2, name: page.crumb, item: url }] });
  const head = [page.script && `<script type="module" src="${page.script}"></script>`, schema && `<script type="application/ld+json">${JSON.stringify(schema)}</script>`].filter(Boolean).join("\n  ");
  const put = { title: page.title, description: page.description, url, origin: ORIGIN, head, wrap: page.wide ? "wide" : "", body: page.wide ? ' data-state="off"' : "", robots: page.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`, rows, faces, recall, confusion: table, layers };
  let html = layout.replace("{{content}}", () => rest.join("\n---\n").trim());
  for (let i = 0; i < 2; i++) html = html.replace(/\{\{(\w+)(?::([\w-]+))?\}\}/g, (_, k, v) => {
    if (k === "i") return icon(v);
    if (k === "iris") return iris(v);
    if (k === "logo") return logo() + name();
    if (!(k in put)) throw new Error(`${file}: nothing for {{${k}}}`);
    return typeof put[k] === "function" ? put[k]() : put[k];
  });
  html = html.replace(new RegExp(`(<li>)?<a href="${page.path}">`, "g"), (m) => m.replace("<a ", '<a aria-current="page" '));
  write(page.path.endsWith("/") ? `${page.path}index.html` : page.path, html);
  if (!page.noindex) urls.push(url);
}
const today = process.env.DATE || new Date().toISOString().slice(0, 10);
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.sort().map((u) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod></url>`).join("\n")}\n</urlset>\n`);
write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
write(".well-known/security.txt", `Contact: mailto:kacemlabs.store@gmail.com\nExpires: ${+today.slice(0, 4) + 1}-12-01T00:00:00.000Z\nPreferred-Languages: en, fr, ar\nCanonical: ${ORIGIN}/.well-known/security.txt\n`);
write("site.webmanifest", JSON.stringify({ name: "MoodLens", short_name: "MoodLens", description: "Live facial emotion detector", start_url: "/", display: "standalone", background_color: "#070b16", theme_color: "#070b16", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }] }, null, 2));
console.log(`Built ${urls.length + 1} pages`);
