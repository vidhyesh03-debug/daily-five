// Finds the real careers board of companies that don't have a working one yet.
// For each company it tries likely addresses (company name, website name, common variations) on the
// public job-board services (Greenhouse, Lever, Ashby, Workable, SmartRecruiters). A board counts
// only if the service answers with a real board. Each company is looked at once every 3 weeks.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const TIME_BUDGET_MS = 110_000;
const COMPANIES_PER_CALL = 40;
const CONCURRENCY = 10;

type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters";
const SERVICES: Ats[] = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"];

// deno-lint-ignore no-explicit-any
type Any = any;

const NOISE = new Set(["inc", "ltd", "llc", "pvt", "private", "limited", "technologies", "technology", "tech",
  "labs", "solutions", "systems", "software", "india", "corp", "corporation", "co", "company", "group", "services"]);

// Likely board addresses for a company, best guesses first (at most 8)
export function slugCandidates(name: string, website: string | null): string[] {
  const words = name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/).filter(Boolean);
  const core = words.filter((w) => !NOISE.has(w));
  const noThe = (core[0] === "the" ? core.slice(1) : core);
  const out: string[] = [];
  const add = (s: string) => { if (s.length >= 2 && s.length <= 40 && !out.includes(s)) out.push(s); };
  add(core.join(""));
  add(core.join("-"));
  add(noThe.join(""));
  add(noThe.join("-"));
  if (noThe.length === 1) add(noThe[0]);
  add(words.join(""));
  try {
    if (website) {
      const host = new URL(website.startsWith("http") ? website : `https://${website}`).hostname
        .replace(/^www\./, "").split(".")[0];
      add(host);
    }
  } catch { /* ignore a bad website */ }
  const base = out[0];
  if (base) { add(base + "hq"); add(base + "india"); add(base + "careers"); }
  return out.slice(0, 8);
}

const norm = (x: string) => x.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

// Does a board really belong to this company? Services that tell us the board's name must agree with
// the company's name; Lever/Ashby give no name, so only the company's full name (or website name) counts.
function belongs(name: string, website: string | null, slug: string, boardName: string): boolean {
  const words = name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
  const core = words.filter((w) => !NOISE.has(w));
  const full = [norm(core.join("")), norm((core[0] === "the" ? core.slice(1) : core).join(""))].filter((x) => x.length >= 3);
  let host = "";
  try { if (website) host = norm(new URL(website.startsWith("http") ? website : `https://${website}`).hostname.replace(/^www\./, "").split(".")[0]); } catch { /* */ }
  const sl = norm(slug);
  if (boardName) {
    const bw = boardName.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/).filter(Boolean);
    const b = norm(bw.filter((w) => !NOISE.has(w)).join(""));
    return b.length >= 3 && full.includes(b);
  }
  return full.includes(sl) || (host !== "" && host === sl);
}

async function get(url: string): Promise<{ status: number; body: Any }> {
  try {
    const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
    if (!res.ok) { await res.body?.cancel(); return { status: res.status, body: null }; }
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

// A real board answers 200 with the service's own shape; unknown names give 404 (or an empty answer)
async function probe(ats: Ats, slug: string): Promise<{ ok: boolean; jobs: number; name: string }> {
  const s = encodeURIComponent(slug);
  switch (ats) {
    case "greenhouse": {
      const r = await get(`https://boards-api.greenhouse.io/v1/boards/${s}/jobs`);
      const ok = r.status === 200 && Array.isArray(r.body?.jobs) && r.body.jobs.length > 0;
      // the board's own name is on its info page
      const info = ok ? await get(`https://boards-api.greenhouse.io/v1/boards/${s}`) : { body: null };
      return { ok, jobs: r.body?.jobs?.length ?? 0, name: String(info.body?.name ?? "") };
    }
    case "lever": {
      const r = await get(`https://api.lever.co/v0/postings/${s}?mode=json&limit=5`);
      return { ok: r.status === 200 && Array.isArray(r.body) && r.body.length > 0, jobs: r.body?.length ?? 0, name: "" };
    }
    case "ashby": {
      const r = await get(`https://api.ashbyhq.com/posting-api/job-board/${s}`);
      return { ok: r.status === 200 && Array.isArray(r.body?.jobs) && r.body.jobs.length > 0, jobs: r.body?.jobs?.length ?? 0, name: "" };
    }
    case "workable": {
      // Workable answers "200, no jobs" for names it doesn't know, so an empty board doesn't count
      const r = await get(`https://apply.workable.com/api/v1/widget/accounts/${s}`);
      const n = r.body?.jobs?.length ?? 0;
      return { ok: r.status === 200 && n > 0, jobs: n, name: String(r.body?.name ?? "") };
    }
    case "smartrecruiters": {
      const r = await get(`https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=1`);
      const n = Number(r.body?.totalFound ?? 0);
      const first = r.body?.content?.[0];
      return { ok: r.status === 200 && n > 0, jobs: n, name: String(first?.company?.name ?? first?.company?.identifier ?? "") };
    }
  }
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const x = items[i++]; await fn(x); }
  }));
}

Deno.serve(async () => {
  const started = Date.now();
  const { data, error } = await db.rpc("boards_to_discover", { p_limit: COMPANIES_PER_CALL });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const companies = (data ?? []) as { company_id: number; name: string; website: string | null; tried: string[] }[];
  const report: unknown[] = [];

  for (const c of companies) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    const tried = new Set(c.tried);
    const pairs: [Ats, string][] = [];
    for (const slug of slugCandidates(c.name, c.website)) {
      for (const ats of SERVICES) if (!tried.has(`${ats}:${slug}`)) pairs.push([ats, slug]);
    }
    const found: { ats: Ats; slug: string; jobs: number }[] = [];
    await pool(pairs, CONCURRENCY, async ([ats, slug]) => {
      // one board per careers system is enough
      if (found.some((f) => f.ats === ats)) return;
      const r = await probe(ats, slug);
      if (r.ok && belongs(c.name, c.website, slug, r.name) && !found.some((f) => f.ats === ats)) found.push({ ats, slug, jobs: r.jobs });
    });
    const { error: e2 } = await db.rpc("record_discovery", {
      p_company_id: c.company_id, p_probes: pairs.length, p_found: found,
    });
    report.push(e2 ? { company: c.name, error: e2.message } : { company: c.name, found: found.map((f) => `${f.ats}/${f.slug} (${f.jobs})`) });
  }
  return Response.json({
    checked: report.length,
    boards_found: report.filter((r: Any) => r.found?.length).length,
    report,
  });
});
