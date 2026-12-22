// Daily job-board ingestion (Greenhouse, Lever, Ashby, Workable, SmartRecruiters).
// Each call works through boards not fetched in the last 20 hours for ~100 seconds.
// A schedule calls it every 10 minutes overnight, so any number of boards gets covered.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { type Ats, boardUrl, buildFilter, type LocationFilter, type NormJob, parseBoard, smartRecruitersDetail } from "./sources.ts";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const TIME_BUDGET_MS = 100_000;

type Board = { board_id: number; company_id: number; ats_type: Ats; slug: string };

// Locations that matter to at least one member (plus starting settings on open invites,
// so the first night after someone is invited already fetches their area).
async function loadFilter(): Promise<LocationFilter | null> {
  const [{ data: people, error: e1 }, { data: invites, error: e2 }] = await Promise.all([
    db.from("settings").select("city_names, country_name, country_code, remote_regions").eq("configured", true),
    db.from("invites").select("settings").is("accepted_at", null).is("revoked_at", null).not("settings", "is", null),
  ]);
  if (e1 || e2) throw new Error(`loading settings: ${(e1 ?? e2)!.message}`);
  const all = [...(people ?? []), ...(invites ?? []).map((i) => i.settings as Record<string, never>)];
  if (!all.length) return null;
  return buildFilter(all);
}

async function ingest(b: Board, filter: LocationFilter) {
  const url = boardUrl(b.ats_type, b.slug);
  const res = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    await db.rpc("record_failed_run", {
      p_board_id: b.board_id,
      p_error: `HTTP ${res.status} from ${url}`,
      // 404 = this company doesn't use this careers system (stop checking it daily)
      p_not_found: res.status === 404,
    });
    return { board: `${b.ats_type}/${b.slug}`, status: res.status };
  }
  let body = await res.json();
  // SmartRecruiters lists 100 at a time; read up to 3 pages
  if (b.ats_type === "smartrecruiters") {
    const content = [...(body?.content ?? [])];
    for (let off = 100; off < Math.min(Number(body?.totalFound ?? 0), 300); off += 100) {
      const r2 = await fetch(`${url}&offset=${off}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
      if (!r2.ok) { await r2.body?.cancel(); break; }
      content.push(...((await r2.json())?.content ?? []));
    }
    body = { ...body, content };
  }
  const parsed = parseBoard(b.ats_type, body, filter);
  const total = parsed.total;
  let relevant: NormJob[] = parsed.relevant;
  if (b.ats_type === "smartrecruiters") {
    // Description and apply link come from each posting's own page. Fetch them for sales-type titles first
    // (up to 40); other roles are kept with just their title and link so nothing is lost.
    const SALESISH = /account|sales|customer|client|business|partner|success|revenue|growth|commercial|relationship|key|onboarding|operations|ops\b/i;
    const wanted = relevant.filter((j) => SALESISH.test(j.title)).slice(0, 40);
    const wantedIds = new Set(wanted.map((j) => j.external_id));
    const detailed = await Promise.all(wanted.map(async (job) => {
      try {
        const r = await fetch(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(b.slug)}/postings/${encodeURIComponent(job.external_id)}`,
          { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
        if (!r.ok) { await r.body?.cancel(); return job; }
        return smartRecruitersDetail(job, await r.json());
      } catch { return job; }
    }));
    const rest = relevant.filter((j) => !wantedIds.has(j.external_id)).map((j) => ({
      ...j, url: j.url ?? `https://jobs.smartrecruiters.com/${encodeURIComponent(b.slug)}/${encodeURIComponent(j.external_id)}`,
    }));
    relevant = [...detailed, ...rest];
  }
  const { data, error } = await db.rpc("ingest_board", {
    p_board_id: b.board_id, p_jobs_on_board: total, p_jobs: relevant,
  });
  if (error) throw new Error(`ingest_board: ${error.message}`);
  return { board: `${b.ats_type}/${b.slug}`, on_board: total, relevant: relevant.length, ...data };
}

Deno.serve(async () => {
  const started = Date.now();
  const results: unknown[] = [];
  let filter: LocationFilter | null;
  try {
    filter = await loadFilter();
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  // Nobody has set their city yet: don't claim boards, or they'd be skipped for 20 hours
  if (!filter) return Response.json({ skipped: "no member has saved their settings yet" });
  const f: LocationFilter = filter;
  while (Date.now() - started < TIME_BUDGET_MS) {
    // 4 boards at a time, in parallel
    const { data: boards, error } = await db.rpc("claim_boards", { p_limit: 4 });
    if (error) return Response.json({ error: error.message, results }, { status: 500 });
    if (!boards?.length) break; // all boards done for today
    const settled = await Promise.allSettled((boards as Board[]).map((b) => ingest(b, f)));
    for (const [i, s] of settled.entries()) {
      if (s.status === "fulfilled") { results.push(s.value); continue; }
      const b = (boards as Board[])[i];
      const msg = s.reason instanceof Error ? s.reason.message : String(s.reason);
      await db.rpc("record_failed_run", { p_board_id: b.board_id, p_error: msg, p_not_found: false });
      results.push({ board: `${b.ats_type}/${b.slug}`, error: msg });
    }
  }
  return Response.json({ boards_processed: results.length, results });
});
