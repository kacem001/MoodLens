/* The published pages: links, files, titles and the security rules. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const pub = new URL("../public/", import.meta.url);
const text = (p) => readFileSync(new URL(p, pub), "utf8");
const pages = readdirSync(pub, { recursive: true }).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".html"));
const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
const attributes = (html) => [...html.matchAll(/\s(?:href|src)="([^"]+)"/g)].map((m) => m[1]);

test("every page is there", () => {
  assert.deepEqual([...pages].sort(), ["404.html", "about/index.html", "contact/index.html", "how-it-works/index.html", "index.html", "privacy/index.html", "terms/index.html"]);
});

for (const page of pages) test(`${page}: links and files exist`, () => {
  const html = text(page);
  for (const link of attributes(html)) {
    if (/^(https:|mailto:)/.test(link)) continue;
    const [path, hash] = link.split("#"), file = !path ? page : path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1).split("?")[0];
    assert.ok(existsSync(new URL(file, pub)), `${link} is missing`);
    if (hash) assert.match(text(file), new RegExp(`id="${hash}"`), `${link} points nowhere`);
  }
});

for (const page of pages) test(`${page}: nothing the security policy would block`, () => {
  const html = text(page);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)(?![^>]*application\/ld\+json)/, "inline script");
  assert.doesNotMatch(html, /<style|\sstyle="|\son\w+="/, "inline style or handler");
  assert.doesNotMatch(html, /<(?:script|img|iframe|source)[^>]*\ssrc="https?:/, "file from another site");
  assert.doesNotMatch(html, /\{\{/, "unfilled template");
});

test("titles and descriptions are all different", () => {
  for (const find of [/<title>([^<]+)/, /<meta name="description" content="([^"]+)/]) {
    const all = pages.map((p) => text(p).match(find)?.[1]);
    assert.ok(all.every(Boolean));
    assert.equal(new Set(all).size, pages.length);
  }
});

test("the footer name opens the portfolio on every page", () => {
  for (const p of pages) assert.match(text(p), /<a[^>]+href="https:\/\/[^"]+"[^>]*>Kacem El Amine Latrach<\/a>/, p);
});

test("the policy allows the camera here and nothing from elsewhere", () => {
  const headers = Object.fromEntries(config.headers[0].headers.map((h) => [h.key, h.value]));
  assert.match(headers["Permissions-Policy"], /camera=\(self\)/);
  assert.doesNotMatch(headers["Content-Security-Policy"], /'unsafe-inline'|'unsafe-eval'|https?:|\*/);
});

test("old addresses lead to pages that exist", () => {
  for (const { destination } of config.redirects) assert.ok(existsSync(new URL(`${destination.slice(1)}index.html`, pub)), destination);
});
