// Extra nightly job sources:
//   * Adzuna India  (free app id + key, saved with set_adzuna_keys; skipped until they exist)
//   * Remotive      (free public feed of remote jobs, no key; kept only if open to India/Asia/worldwide)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const ADZUNA_DAILY = 12;     // searches per night (each returns up to 50 jobs)
const ADZUNA_MONTHLY = 300;

// deno-lint-ignore no-explicit-any
type Any = any;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);
const stripTags = (s: string) =>
  s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function htmlToText(html: string): string {
  return stripTags(
    html.replace(/<li[^>]*>/gi, "\n• ").replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|ul|ol|tr)>/gi, "\n"),
  ).replace(/[ \t\u00a0]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
}

// ---------------- Adzuna ----------------
function adzunaJob(r: Any) {
  const area = Array.isArray(r.location?.area) ? r.location.area.join(", ") : "";
  const location = str(r.location?.display_name) || area || null;
  const text = `${r.title ?? ""} ${r.description ?? ""}`;
  const predicted = String(r.salary_is_predicted ?? "0") === "1";
  return {
    external_id: String(r.id ?? ""),
    title: stripTags(str(r.title)),
    company: stripTags(str(r.company?.display_name)),
    website: null,
    location,
    country: "IN",
    work_mode: /\bremote\b|work from home|\bwfh\b/i.test(text) ? "remote" : "unknown",
    url: str(r.redirect_url) || null,
    other_links: "",
    posted_at: str(r.created) || null,
    employment_type: str(r.contract_time) || str(r.contract_type) || null,
    salary_min: predicted ? null : num(r.salary_min),
    salary_max: predicted ? null : num(r.salary_max),
    salary_currency: predicted || !num(r.salary_min) ? null : "INR",
    description_text: stripTags(str(r.description)) || null,
    raw: { category: r.category?.label ?? null, adzuna_id: r.id ?? null },
  };
}

async function runAdzuna(): Promise<unknown> {
  const { data: keys } = await db.rpc("get_adzuna_keys");
  const [appId, appKey] = String(keys ?? "").split("|");
  if (!appId || !appKey) return { skipped: "No Adzuna key saved yet" };
  const { data: plan, error } = await db.rpc("search_plan", {
    p_provider: "adzuna", p_daily: ADZUNA_DAILY, p_monthly: ADZUNA_MONTHLY, p_every_days: 2,
  });
  if (error) return { error: error.message };
  const out: unknown[] = [];
  for (const p of (plan ?? []) as { query: string }[]) {
    const [what, where] = p.query.split(/ in /i);
    const url = new URL("https://api.adzuna.com/v1/api/jobs/in/search/1");
    url.searchParams.set("app_id", appId);
    url.searchParams.set("app_key", appKey);
    url.searchParams.set("results_per_page", "50");
    url.searchParams.set("what", what);
    if (where) url.searchParams.set("where", where);
    url.searchParams.set("max_days_old", "14");
    url.searchParams.set("sort_by", "date");
    url.searchParams.set("content-type", "application/json");
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      await res.body?.cancel();
      await db.rpc("record_jsearch_failure", { p_query: p.query, p_status: res.status, p_provider: "adzuna" });
      out.push({ query: p.query, status: res.status });
      if ([401, 403, 429].includes(res.status)) break;
      continue;
    }
    const body = await res.json();
    const jobs = ((body?.results ?? []) as Any[]).map(adzunaJob).filter((j) => j.external_id && j.title && j.company);
    const { data, error: e2 } = await db.rpc("ingest_search_results", {
      p_query: p.query, p_status: res.status, p_jobs: jobs, p_source: "adzuna",
    });
    out.push(e2 ? { query: p.query, error: e2.message } : data);
  }
  return { searches: out.length, results: out };
}

// ---------------- Remotive ----------------
const OPEN_TO = /india|apac|asia|worldwide|anywhere|global|^\s*$/i;

async function runRemotive(): Promise<unknown> {
  const out: unknown[] = [];
  for (const category of ["sales", "customer-support"]) {
    const res = await fetch(`https://remotive.com/api/remote-jobs?category=${category}&limit=100`,
      { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      await res.body?.cancel();
      await db.rpc("record_jsearch_failure", { p_query: `remotive ${category}`, p_status: res.status, p_provider: "remotive" });
      out.push({ category, status: res.status });
      continue;
    }
    const body = await res.json();
    const rows = ((body?.jobs ?? []) as Any[]).filter((r) => OPEN_TO.test(str(r.candidate_required_location)));
    const jobs = rows.map((r) => ({
      external_id: String(r.id ?? ""),
      title: str(r.title),
      company: str(r.company_name),
      website: null,
      location: `Remote · ${str(r.candidate_required_location) || "Worldwide"}`,
      country: "",
      work_mode: "remote",
      url: str(r.url) || null,
      other_links: "",
      posted_at: str(r.publication_date) ? new Date(str(r.publication_date) + "Z").toISOString() : null,
      employment_type: str(r.job_type) || null,
      salary_min: null, salary_max: null, salary_currency: null,
      description_text: r.description ? htmlToText(String(r.description)) : null,
      raw: { category: r.category ?? null, salary_text: r.salary ?? null },
    })).filter((j) => j.external_id && j.title && j.company);
    const { data, error } = await db.rpc("ingest_search_results", {
      p_query: `remotive ${category}`, p_status: res.status, p_jobs: jobs, p_source: "remotive",
    });
    out.push(error ? { category, error: error.message } : { category, ...data });
  }
  return out;
}

Deno.serve(async () => {
  await db.rpc("close_stale_search_jobs");
  const result: Record<string, unknown> = {};
  for (const [name, fn] of [["adzuna", runAdzuna], ["remotive", runRemotive]] as const) {
    try { result[name] = await fn(); } catch (e) { result[name] = { error: e instanceof Error ? e.message : String(e) }; }
  }
  return Response.json(result);
});
