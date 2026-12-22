// Daily Five: shows the web app on this PC at http://127.0.0.1:5173
// The app itself talks to the online Supabase database (address in web/config.js).
// Only this PC can open the page: it listens on 127.0.0.1 and accepts only its own address.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.DF_WEB_PORT || 5173);
const URL_ = `http://127.0.0.1:${PORT}/`;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" };
const okHosts = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const server = http.createServer((req, res) => {
  // only this PC's own browser, by its own address (blocks DNS-rebinding tricks from websites)
  if (!okHosts.has(String(req.headers.host))) { res.writeHead(403).end("Forbidden"); return; }
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
  let p;
  try { p = decodeURIComponent(new URL(req.url, URL_).pathname); } catch { res.writeHead(400).end(); return; }
  if (p === "/") p = "/index.html";
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
  const file = path.join(WEB, p);
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, headers).end("Not found"); return; }
  res.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" })
    .end(req.method === "HEAD" ? undefined : fs.readFileSync(file));
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `\nPort ${PORT} is in use. Daily Five is probably already open in another window.\n` : e.message);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Daily Five is open at ${URL_}  (only this PC can reach it)`);
  console.log("Keep this window open while you use it. Close it when you're done.");
  if (!process.env.DF_NO_BROWSER) spawn("cmd", ["/c", "start", "", URL_], { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
});
