/* Serves public/ the way Vercel does: same headers, redirects and 404 page. Run: npm start */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../public"), config = JSON.parse(fs.readFileSync(path.resolve(root, "../vercel.json"), "utf8")), port = +process.env.PORT || 5190;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".xml": "application/xml", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };

http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname), moved = config.redirects.find((r) => r.source === p);
  if (moved) return res.writeHead(308, { Location: moved.destination }).end();
  for (const rule of config.headers) if (new RegExp(`^${rule.source}$`).test(p)) for (const h of rule.headers) res.setHeader(h.key, h.value);
  res.setHeader("Content-Security-Policy", res.getHeader("Content-Security-Policy").replace("; upgrade-insecure-requests", "")); // http on this computer
  res.removeHeader("Strict-Transport-Security");
  let file = path.join(root, p);
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!p.endsWith("/")) return res.writeHead(308, { Location: `${p}/` }).end();
    file = path.join(file, "index.html");
  }
  const found = fs.existsSync(file);
  if (!found) file = path.join(root, "404.html");
  res.writeHead(found ? 200 : 404, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
