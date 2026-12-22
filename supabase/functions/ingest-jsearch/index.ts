// Daily JSearch run: searches Google for Jobs (which includes LinkedIn, Naukri, Indeed and company
// sites) for each member's main roles in their city, and stores the results.
// Runs once a night, a few searches per day, so the free plan's monthly allowance isn't exceeded.
// JSearch v5: the search endpoint is /search-v2 (cursor pagination, no `page` param).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const DAILY_SEARCHES = 6;     // ~180 a month with each search repeated every 3 days
const MONTHLY_CAP = 190;      // stay under the free plan

// deno-lint-ignore no-explicit-any
type Any = any;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);

// v5 returns data.jobs (with data.cursor); older versions returned data as the array itself.
function jobRows(body: Any): Any[] {
  const d = body?.data;
  if (Array.isArray(d)) return d;
  if (Array.isArray(d?.jobs)) return d.jobs;
  if (Array.isArray(d?.data)) return d.data;
  return [];
}

function toJob(r: Any) {
  const where = [str(r.job_city), str(r.job_state), str(r.job_country)].filter(Boolean).join(", ");
  const remote = r.job_is_remote === true;
  const location = remote ? (where ? `Remote · ${where}` : "Remote") : where || str(r.job_location) || null;
  const otherLinks = Array.isArray(r.apply_options)
    ? r.apply_options.map((o: Any) => str(o?.apply_link)).filter(Boolean).join(" ")
    : "";
  const { job_description, employer_logo, ...raw } = r ?? {};
  return {
    external_id: str(r.job_id),
    title: str(r.job_title),
    company: str(r.employer_name),
    website: str(r.employer_website) || null,
    location,
    country: str(r.job_country).toUpperCase(),
    work_mode: remote ? "remote" : "unknown",
    url: str(r.job_apply_link) || str(r.job_google_link) || null,
    other_links: otherLinks,
    posted_at: str(r.job_posted_at_datetime_utc) || null,
    employment_type: str(r.job_employment_type) || null,
    salary_min: num(r.job_min_salary),
    salary_max: num(r.job_max_salary),
    salary_currency: str(r.job_salary_currency) || null,
    description_text: str(job_description) || null,
    raw,
  };
}

Deno.serve(async () => {
  // Key from the function's secrets, or else from the database vault (saved with set_jsearch_key)
  let key = Deno.env.get("JSEARCH_API_KEY") ?? "";
  if (!key) key = ((await db.rpc("get_jsearch_key")).data as string | null) ?? "";
  if (!key) return Response.json({ skipped: "No JSearch key saved yet" });

  await db.rpc("close_stale_search_jobs");
  const { data: plan, error } = await db.rpc("jsearch_plan", { p_daily: DAILY_SEARCHES, p_monthly: MONTHLY_CAP });
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const results: unknown[] = [];
  let sampleFields: string[] | null = null;
  let dataShape: string[] | null = null;
  for (const p of (plan ?? []) as { query: string; country: string }[]) {
    const url = new URL("https://jsearch.p.rapidapi.com/search-v2");
    url.searchParams.set("query", p.query);
    url.searchParams.set("num_pages", "1");
    url.searchParams.set("country", p.country || "in");
    url.searchParams.set("date_posted", "week");
    const res = await fetch(url, {
      headers: { "x-rapidapi-key": key, "x-rapidapi-host": "jsearch.p.rapidapi.com" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      await db.rpc("record_jsearch_failure", { p_query: p.query, p_status: res.status });
      results.push({ query: p.query, status: res.status });
      // bad key, out of quota, or endpoint moved: stop instead of logging the same failure 6 times
      if ([401, 403, 404, 429].includes(res.status)) break;
      continue;
    }
    const body = await res.json();
    if (!dataShape) dataShape = body?.data && typeof body.data === "object" ? Object.keys(body.data).slice(0, 20) : [typeof body?.data];
    const rows = jobRows(body);
    if (!sampleFields && rows[0]) sampleFields = Object.keys(rows[0]).sort();
    const country = (p.country || "in").toUpperCase();
    const jobs = rows.map(toJob).filter((j: Any) => j.external_id && j.title && j.company &&
      (!j.country || j.country === country || j.work_mode === "remote"));
    const { data, error: e2 } = await db.rpc("ingest_search_results", { p_query: p.query, p_status: res.status, p_jobs: jobs });
    results.push(e2 ? { query: p.query, error: e2.message } : { ...(data as object), api_rows: rows.length, kept: jobs.length });
  }
  return Response.json({ searches: results.length, results, data_shape: dataShape, sample_fields: sampleFields });
});
