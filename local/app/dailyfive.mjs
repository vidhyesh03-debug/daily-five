// Daily Five on this PC.
// One program that starts the local copy, fetches jobs while the PC is on, keeps backups,
// and copies your data across from the online version.
//
//   node dailyfive.mjs start         start everything, open the app, fetch jobs when due, keep running
//   node dailyfive.mjs import        copy your data from the online version (asks for the connection string)
//   node dailyfive.mjs set-key       save the JSearch key (or: set-key adzuna)
//   node dailyfive.mjs fetch-now     fetch jobs now, even if it already ran today
//   node dailyfive.mjs backup        save a backup into data\backups
//   node dailyfive.mjs restore       put a backup back (replaces what's on this PC)
//   node dailyfive.mjs stop          back up, then stop the database
//   node dailyfive.mjs status        show what's running
//
// Everything this program writes stays inside the Daily Five folder (app, data, home, tmp).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const APP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.DF_ROOT ? path.resolve(process.env.DF_ROOT) : path.resolve(APP, "..");
const DATA = path.join(ROOT, "data");
const BACKUPS = path.join(DATA, "backups");
const IMPORTS = path.join(DATA, "imports");
const LOGS = path.join(DATA, "logs");
const STATE_FILE = path.join(DATA, "state.json");
const WEB = path.join(APP, "web");

const PROJECT = "daily-five";
const DB = `supabase_db_${PROJECT}`;
const KONG = `supabase_kong_${PROJECT}`;
const NET = `supabase_network_${PROJECT}`;
const API = "http://127.0.0.1:54321";
const WEB_PORT = Number(process.env.DF_WEB_PORT || 5173);
const APP_URL = `http://127.0.0.1:${WEB_PORT}/`;
const DAILY_EVERY_HOURS = 20;   // fetch jobs again once the last fetch is this old
const KEEP_BACKUPS = 30;
const WIN = process.platform === "win32";

for (const d of [DATA, BACKUPS, IMPORTS, LOGS]) fs.mkdirSync(d, { recursive: true });

// ---------------------------------------------------------------- small helpers
const stamp = () => new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
// a new folder name that no earlier backup or import uses
function freshFolder(parent) {
  let name = stamp(), n = 1;
  while (fs.existsSync(path.join(parent, name))) name = `${stamp()}-${++n}`;
  return path.join(parent, name);
}
function log(msg) {
  const line = `[${new Date().toLocaleString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(path.join(LOGS, `dailyfive-${new Date().toISOString().slice(0, 7)}.log`), line + "\n"); } catch { /* */ }
}
class Stop extends Error {}
const fail = (msg) => { throw new Stop(msg); };

function readState() { try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; } }
function writeState(patch) { fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...patch }, null, 2)); }

// Run a program and wait. quiet = capture output instead of showing it.
function run(cmd, args, { quiet = false, env, input, allowFail = false } = {}) {
  const r = spawnSync(cmd, args, {
    cwd: APP, env: { ...process.env, ...env }, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
    stdio: quiet ? ["pipe", "pipe", "pipe"] : [input ? "pipe" : "inherit", "inherit", "inherit"],
    shell: WIN && /\.(cmd|bat)$/i.test(cmd), windowsHide: true,
  });
  if (r.error) {
    if (allowFail) return { status: 1, stdout: "", stderr: String(r.error.message) };
    fail(`Couldn't run ${path.basename(cmd)}: ${r.error.message}`);
  }
  if (r.status !== 0 && !allowFail) {
    fail(`${path.basename(cmd)} ${args.slice(0, 2).join(" ")} failed.\n${(r.stderr || r.stdout || "").trim().slice(-2000)}`);
  }
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

const supabaseCli = () => process.env.DF_SUPABASE || "supabase";
const sb = (args, opts) => run(supabaseCli(), args, opts);

function ask(question) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => { rl.close(); res(a.trim()); });
  });
}
// Like ask, but doesn't show what is typed or pasted
function askHidden(question) {
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let asked = false;
    rl._writeToOutput = (s) => { if (!asked) { process.stdout.write(s); asked = true; } };
    rl.question(question, (a) => { rl.close(); process.stdout.write("\n"); res(a.trim()); });
  });
}

// ---------------------------------------------------------------- docker + database
function checkDocker() {
  const r = run("docker", ["info", "--format", "{{.ServerVersion}}"], { quiet: true, allowFail: true });
  if (r.status !== 0) {
    fail("Docker isn't running. Open Docker Desktop, wait until it says \"Engine running\", then try again.");
  }
}

// The database must only be reachable from this PC, never from other devices on your Wi-Fi.
function ensureLocalOnlyNetwork() {
  const r = run("docker", ["network", "inspect", NET, "--format", '{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}'],
    { quiet: true, allowFail: true });
  if (r.status === 0 && r.stdout.trim() === "127.0.0.1") return;
  if (r.status === 0) {
    log("Fixing the network so the database is reachable from this PC only…");
    sb(["stop"], { allowFail: true });
    run("docker", ["network", "rm", NET], { quiet: true, allowFail: true });
  }
  run("docker", ["network", "create", "-o", "com.docker.network.bridge.host_binding_ipv4=127.0.0.1", NET], { quiet: true });
}

function verifyLocalOnly() {
  for (const c of [KONG, DB]) {
    const out = run("docker", ["port", c], { quiet: true, allowFail: true }).stdout.trim();
    const lines = out.split(/\r?\n/).filter(Boolean);
    if (!lines.length || lines.some((l) => !/->\s*127\.0\.0\.1:\d+$/.test(l.trim()))) {
      sb(["stop"], { allowFail: true });
      fail(`Safety stop: ${c} was reachable from outside this PC (${lines.join(", ") || "no ports"}). Nothing was exposed for long; it has been stopped.`);
    }
  }
}

function isRunning() {
  const r = run("docker", ["inspect", "-f", "{{.State.Running}}", DB], { quiet: true, allowFail: true });
  return r.status === 0 && r.stdout.trim() === "true";
}

function startDatabase() {
  checkDocker();
  if (!isRunning()) {
    ensureLocalOnlyNetwork();
    log("Starting the database (the first time takes a while: Docker downloads about 2 GB)…");
    sb(["start"]);
  }
  verifyLocalOnly();
  return keys();
}

function keys() {
  const out = sb(["status", "-o", "json"], { quiet: true }).stdout;
  const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
  if (!json.ANON_KEY || !json.SERVICE_ROLE_KEY) fail("Couldn't read the local keys from `supabase status`.");
  return { anon: json.ANON_KEY, service: json.SERVICE_ROLE_KEY };
}

// SQL inside the database container (nothing leaves this PC)
function psql(sql, { user = "postgres", quiet = true } = {}) {
  const r = run("docker", ["exec", "-i", DB, "psql", "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-At"],
    { quiet, input: sql });
  return r.stdout.trim();
}
function psqlFile(hostFile, { user = "postgres" } = {}) {
  const inBox = `/tmp/df_${path.basename(hostFile)}`;
  run("docker", ["cp", hostFile, `${DB}:${inBox}`], { quiet: true });
  try {
    const reader = (hostFile.endsWith(".gz") ? `gunzip -c ${inBox}` : `cat ${inBox}`) +
      // the dump re-creates the built-in "public" schema, which already exists here
      ` | sed -e '/^CREATE SCHEMA public;$/d'`;
    run("docker", ["exec", DB, "bash", "-c", `set -o pipefail; ${reader} | psql -U ${user} -d postgres -v ON_ERROR_STOP=1 -X -q -o /dev/null`], { quiet: true });
  } finally {
    run("docker", ["exec", DB, "rm", "-f", inBox], { quiet: true, allowFail: true });
  }
}
const hasData = () => psql("select to_regclass('public.jobs') is not null") === "t";
// anything at all on this PC (also a half-finished earlier import)
const hasAnything = () => psql("select exists(select 1 from pg_tables where schemaname = 'public') or exists(select 1 from auth.users)") === "t";

// ---------------------------------------------------------------- backups, import, restore
// pg_dump inside the database container, gzipped, then copied into the given folder
function dumpPair(folder, conn) {
  fs.mkdirSync(folder, { recursive: true });
  const where = conn
    ? ["-h", conn.host, "-p", conn.port, "-U", conn.user, "-d", conn.db]
    : ["-U", "supabase_admin", "-d", "postgres"];
  const env = conn ? { PGPASSWORD: conn.password, PGSSLMODE: process.env.DF_PGSSLMODE || "require" } : {};
  const envArgs = conn ? ["-e", "PGPASSWORD", "-e", "PGSSLMODE"] : [];
  const jobs = [
    ["public.sql.gz", ["--schema=public", "--no-owner", "--no-privileges"]],
    ["auth.sql.gz", ["--data-only", "--disable-triggers", "-t", "auth.users", "-t", "auth.identities"]],
  ];
  for (const [file, opts] of jobs) {
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const cmd = `pg_dump ${[...where, ...opts].map(q).join(" ")} | gzip > /tmp/df_out.gz && test -s /tmp/df_out.gz`;
    // `set -o pipefail` so a failed pg_dump isn't hidden by gzip succeeding
    run("docker", ["exec", ...envArgs, DB, "bash", "-c", `set -o pipefail; ${cmd}`], { quiet: true, env });
    run("docker", ["cp", `${DB}:/tmp/df_out.gz`, path.join(folder, file)], { quiet: true });
    run("docker", ["exec", DB, "rm", "-f", "/tmp/df_out.gz"], { quiet: true, allowFail: true });
  }
}

function backup(reason = "backup") {
  if (!isRunning() || !hasData()) return null;
  const folder = freshFolder(BACKUPS);
  dumpPair(folder);
  writeState({ lastBackup: new Date().toISOString() });
  // keep the newest KEEP_BACKUPS
  const all = fs.readdirSync(BACKUPS).filter((d) => /^\d{4}-/.test(d)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP_BACKUPS))) {
    fs.rmSync(path.join(BACKUPS, old), { recursive: true, force: true });
  }
  log(`Backup saved (${reason}): ${folder}`);
  return folder;
}

function counts() {
  return psql("select format('%s jobs, %s companies, %s people', (select count(*) from jobs), (select count(*) from companies), (select count(*) from auth.users))");
}

// Replaces this PC's database with the backup in `folder`
function restoreFolder(folder) {
  for (const f of ["public.sql.gz", "auth.sql.gz"]) {
    if (!fs.existsSync(path.join(folder, f))) fail(`${folder} is missing ${f}`);
  }
  // saved keys live in the database vault, which backups leave out on purpose; carry them over
  let keep = [];
  if (hasAnything()) {
    keep = JSON.parse(psql("select coalesce(json_agg(json_build_object('name', name, 'value', decrypted_secret)), '[]') " +
      "from vault.decrypted_secrets where name in ('jsearch_api_key', 'adzuna_keys')"));
    log("Clearing this PC's database before putting the data back…");
    sb(["db", "reset"], { quiet: true });
    verifyLocalOnly();
  }
  log("Loading accounts…");
  psqlFile(path.join(folder, "auth.sql.gz"), { user: "supabase_admin" });
  log("Loading jobs, companies and settings (a minute or two)…");
  psqlFile(path.join(folder, "public.sql.gz"));
  psqlFile(path.join(APP, "sql", "lockdown.sql"));
  for (const k of keep) {
    const tag = "k" + Math.random().toString(36).slice(2);
    psql(`select vault.create_secret($${tag}$${k.value}$${tag}$, '${k.name}')`);
  }
  log(`Done: ${counts()}.${keep.length ? " Your saved keys were kept." : ""}`);
}

function parseConnection(text) {
  let u;
  try { u = new URL(text.replace(/^postgres:\/\//, "postgresql://")); } catch { fail("That doesn't look like a connection string. It starts with postgresql://"); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) fail("The connection string should start with postgresql://");
  if (!/\.supabase\.(com|co)$/i.test(u.hostname) && !process.env.DF_TEST_ANY_HOST) fail(`Expected a Supabase address, got ${u.hostname}`);
  return { host: u.hostname, port: u.port || "5432", user: decodeURIComponent(u.username), db: u.pathname.slice(1) || "postgres",
           password: decodeURIComponent(u.password) };
}

async function importFromCloud() {
  startDatabase();
  if (hasData()) {
    const a = await ask("This PC already has Daily Five data. Type REPLACE to overwrite it with the online data, or press Enter to cancel: ");
    if (a !== "REPLACE") return log("Cancelled. Nothing changed.");
    backup("before import");
  }
  console.log(`
In the Supabase dashboard: open your project, click "Connect" at the top, choose "Session pooler",
and copy the connection string (it starts with postgresql://postgres.…).`);
  const conn = parseConnection(await askHidden("Paste it here and press Enter (it stays hidden): "));
  if (!conn.password || /YOUR-PASSWORD/i.test(conn.password)) {
    conn.password = await askHidden("Now type or paste the database password (hidden): ");
  }
  if (!conn.password) fail("No password given. Nothing changed.");
  const folder = freshFolder(IMPORTS);
  log("Downloading your data from the online version… (nothing is stored online by this step)");
  dumpPair(folder, conn);
  conn.password = "";
  restoreFolder(folder);
  log(`A copy of what was downloaded is in ${folder}. It includes the sign-in records, so keep the drive safe.`);
  log("Next: choose \"Save my JSearch key\" from the menu (online keys are not copied), then \"Start Daily Five\".");
}

async function restoreBackup(arg) {
  startDatabase();
  let folder = arg;
  if (!folder) {
    const list = fs.readdirSync(BACKUPS).filter((d) => /^\d{4}-/.test(d)).sort().reverse().slice(0, 10);
    if (!list.length) fail(`No backups in ${BACKUPS}`);
    list.forEach((d, i) => console.log(`  ${i + 1}. ${d}`));
    const n = Number(await ask("Which backup? (number, or Enter to cancel): "));
    if (!n || !list[n - 1]) return log("Cancelled. Nothing changed.");
    folder = path.join(BACKUPS, list[n - 1]);
  }
  const a = await ask(`This replaces everything on this PC with ${path.basename(folder)}. Type REPLACE to go ahead: `);
  if (a !== "REPLACE") return log("Cancelled. Nothing changed.");
  backup("before restore");
  restoreFolder(path.resolve(folder));
}

// ---------------------------------------------------------------- jobs (what the online schedule used to do)
async function callApi(k, url, body, timeoutMs = 240_000) {
  const res = await fetch(`${API}${url}`, {
    method: "POST",
    headers: { apikey: k.service, Authorization: `Bearer ${k.service}`, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}: ${text.slice(0, 300)}`);
  return json;
}
const fn = (k, name) => callApi(k, `/functions/v1/${name}`, {});
const rpc = (k, name, args) => callApi(k, `/rest/v1/rpc/${name}`, args ?? {});

async function step(label, work) {
  try { const r = await work(); log(`${label}: ${summary(r)}`); return r; }
  catch (e) { log(`${label}: didn't work (${e.message}). The next run will try again.`); return null; }
}
function summary(r) {
  if (r == null || typeof r !== "object") return String(r ?? "done");
  if ("skipped" in r) return `skipped (${r.skipped})`;
  if ("boards_processed" in r) return `${r.boards_processed} boards read`;
  if ("checked" in r) return `${r.checked} companies checked, ${r.boards_found} new boards`;
  if ("searches" in r) return `${r.searches} searches`;
  return JSON.stringify(r).slice(0, 160);
}

let busy = false;
async function fetchJobs(k, why) {
  if (busy) return;
  busy = true;
  try {
    log(`Fetching new jobs (${why})…`);
    await step("Finding company careers pages", () => fn(k, "discover-boards"));
    for (let i = 0; i < 20; i++) {            // each call reads boards for ~100 s; stop when none are left
      const r = await step(`Reading careers pages (round ${i + 1})`, () => fn(k, "ingest-boards"));
      if (!r || !r.boards_processed) break;
    }
    await step("Remotive and Adzuna", () => fn(k, "ingest-feeds"));
    await step("JSearch (LinkedIn, Naukri, Indeed)", () => fn(k, "ingest-jsearch"));
    await step("Scoring jobs", () => rpc(k, "keyword_score_new_jobs"));
    await step("Choosing today's picks", () => rpc(k, "build_all_daily_picks"));
    writeState({ lastFetch: new Date().toISOString() });
    backup("after fetching jobs");
    notify("Daily Five", "Today's picks are ready. Open Daily Five to see them.");
  } finally {
    busy = false;
  }
}
const fetchDue = () => {
  const last = Date.parse(readState().lastFetch ?? "");
  return !last || Date.now() - last > DAILY_EVERY_HOURS * 3600_000;
};

function notify(title, body) {
  try {
    if (WIN) {
      const ps = "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null;" +
        "$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);" +
        "$t = $x.GetElementsByTagName('text'); $t.Item(0).AppendChild($x.CreateTextNode($env:DF_T)) | Out-Null;" +
        "$t.Item(1).AppendChild($x.CreateTextNode($env:DF_B)) | Out-Null;" +
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))";
      spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
        { env: { ...process.env, DF_T: title, DF_B: body }, stdio: "ignore", windowsHide: true }).on("error", () => {});
    } else if (process.platform === "darwin") {
      spawn("osascript", ["-e", `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`], { stdio: "ignore" }).on("error", () => {});
    }
  } catch { /* a missed pop-up is fine */ }
}

// ---------------------------------------------------------------- the app's web page (this PC only)
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" };

function serveWeb(k) {
  const configJs = `window.DAILY_FIVE = ${JSON.stringify({
    supabaseUrl: API, supabaseAnonKey: k.anon, appUrl: APP_URL, apkUrl: "", vapidPublicKey: "", local: true,
  }, null, 2)};\n`;
  const okHosts = new Set([`127.0.0.1:${WEB_PORT}`, `localhost:${WEB_PORT}`]);
  const server = http.createServer((req, res) => {
    // Only this PC's own browser, by its own address (blocks DNS-rebinding tricks from websites)
    if (!okHosts.has(String(req.headers.host))) { res.writeHead(403).end("Forbidden"); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    let p = decodeURIComponent(new URL(req.url, APP_URL).pathname);
    if (p === "/") p = "/index.html";
    const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
    if (p === "/config.js") { res.writeHead(200, { ...headers, "Content-Type": TYPES[".js"] }).end(req.method === "HEAD" ? undefined : configJs); return; }
    const file = path.join(WEB, p);
    if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, headers).end("Not found"); return; }
    let body = fs.readFileSync(file);
    if (p === "/index.html") {
      // the page may only talk to this PC's database
      body = Buffer.from(body.toString("utf8").replace(/https:\/\/[a-z0-9]+\.supabase\.co/g, API));
    }
    res.writeHead(200, { ...headers, "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" })
      .end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (e) => reject(new Stop(e.code === "EADDRINUSE"
      ? `Port ${WEB_PORT} is in use. Is Daily Five already open in another window?` : e.message)));
    server.listen(WEB_PORT, "127.0.0.1", () => resolve(server));
  });
}

function openBrowser(url) {
  if (process.env.DF_NO_BROWSER) return;
  const [cmd, args] = WIN ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
}

// ---------------------------------------------------------------- commands
async function start() {
  const k = startDatabase();
  if (!hasData()) fail("There's no data on this PC yet. Choose \"Copy my data from the online version\" first.");
  await serveWeb(k);
  log(`Daily Five is open at ${APP_URL} (only this PC can reach it).`);
  log("Keep this window open (minimise it). Closing it stops job fetching; your data stays safe.");
  openBrowser(APP_URL);
  if (fetchDue()) await fetchJobs(k, "first start today");
  else await step("Refreshing today's picks", () => rpc(k, "build_all_daily_picks"));
  // While the PC is on: refresh picks every hour, and fetch again once the last fetch is ~a day old
  const hourly = async () => {
    if (!isRunning()) { log("The database isn't running (was Docker closed?). Restart Daily Five."); return; }
    if (fetchDue()) await fetchJobs(k, "a day since the last fetch");
    else {
      await step("Refreshing today's picks", () => rpc(k, "build_all_daily_picks"));
      await step("Finding company careers pages", () => fn(k, "discover-boards"));
    }
  };
  setInterval(() => { hourly().catch((e) => log(e.message)); }, 3600_000);
  const bye = () => { log("Daily Five window closed. The database keeps running in Docker until you choose Stop."); process.exit(0); };
  process.on("SIGINT", bye);
  process.on("SIGTERM", bye);
}

async function setKey(which = "jsearch") {
  const k = startDatabase();
  if (!hasData()) fail("Copy your data across first, then save the key.");
  if (which === "adzuna") {
    const id = await askHidden("Adzuna app id (hidden): ");
    const key = await askHidden("Adzuna app key (hidden): ");
    if (!id || !key) return log("Nothing saved.");
    await rpc(k, "set_adzuna_keys", { p_app_id: id, p_app_key: key });
  } else {
    const key = await askHidden("Paste your JSearch (RapidAPI) key and press Enter (hidden): ");
    if (!key) return log("Nothing saved.");
    await rpc(k, "set_jsearch_key", { p_key: key });
  }
  log("Saved in this PC's database vault. It's used the next time jobs are fetched.");
}

function status() {
  checkDocker();
  console.log(`Folder:    ${ROOT}`);
  console.log(`Database:  ${isRunning() ? "running" : "stopped"}`);
  if (isRunning()) {
    console.log(`Ports:     ${[KONG, DB].map((c) => run("docker", ["port", c], { quiet: true, allowFail: true }).stdout.trim().replace(/\r?\n/g, ", ")).join(" | ")}`);
    if (hasData()) console.log(`Data:      ${counts()}`);
  }
  const s = readState();
  console.log(`Last fetch: ${s.lastFetch ? new Date(s.lastFetch).toLocaleString() : "never"}`);
  console.log(`Last backup: ${s.lastBackup ? new Date(s.lastBackup).toLocaleString() : "never"}`);
}

async function main() {
  const [cmd = "start", arg] = process.argv.slice(2);
  switch (cmd) {
    case "start": return start();
    case "import": return importFromCloud();
    case "set-key": return setKey(arg);
    case "fetch-now": { const k = startDatabase(); return fetchJobs(k, "asked for"); }
    case "backup": startDatabase(); return void (backup("asked for") ?? log("Nothing to back up yet."));
    case "restore": return restoreBackup(arg);
    case "stop": {
      checkDocker();
      if (isRunning()) { backup("before stopping"); sb(["stop"]); }
      return log("Daily Five's database is stopped. Your data is kept.");
    }
    case "status": return status();
    default: fail(`Unknown command "${cmd}".`);
  }
}

main().catch((e) => {
  if (e instanceof Stop) console.error(`\n${e.message}\n`);
  else console.error(e);
  process.exitCode = 1;
});
