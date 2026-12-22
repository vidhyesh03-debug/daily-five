// Sends Daily Five alerts as web push notifications (iPhone home-screen app, Android Chrome, laptops).
//   POST {}              -> morning run: everyone whose local time is 7-11 am and hasn't had today's alert
//   POST {"mode":"test"} -> sends a test alert to the signed-in caller's own devices
// The schedule calls the morning run hourly; the app's "Send a test alert" button calls test mode.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const APP_URL = "https://vidhyesh03-debug.github.io/daily-five/";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Device = { id: number; endpoint: string; keys: { p256dh: string; auth: string } };
type Payload = { title: string; body: string; url: string; tag: string };

let vapidReady = false;
async function setupVapid() {
  if (vapidReady) return;
  const { data, error } = await db.rpc("get_vapid_keys"); // kept in Supabase Vault
  if (error || !data) throw new Error("Alert keys are missing from the Vault");
  const k = JSON.parse(data as string);
  webpush.setVapidDetails(APP_URL, k.publicKey, k.privateKey);
  vapidReady = true;
}

async function sendTo(devices: Device[], payload: Payload) {
  const ok: number[] = [], gone: number[] = [];
  let failed = 0;
  for (const d of devices) {
    try {
      await webpush.sendNotification({ endpoint: d.endpoint, keys: d.keys }, JSON.stringify(payload),
        { TTL: 6 * 3600, urgency: "normal" });
      ok.push(d.id);
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) gone.push(d.id); // phone unsubscribed: stop using it
      else failed++;
    }
  }
  return { ok, gone, failed };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

type Due = {
  user_id: string; date: string; count: number; open?: number; devices: Device[];
  top: null | { job_id: number; company: string; title: string; location: string | null; score: number | null; snippet: string };
};
function morningPayload(a: Due): Payload {
  const t = a.top;
  if (!t) {
    // no picks today: say so, and point at what's still open
    const open = a.open ?? 0;
    return {
      title: "Daily Five: no new picks today",
      body: open ? `${open} matching role${open === 1 ? " is" : "s are"} still open. Tap to browse them, or check back tomorrow.`
                 : "Nothing new matched your roles overnight. We'll keep looking.",
      url: `${APP_URL}#jobs`,
      tag: "daily-five-morning",
    };
  }
  const lead = [t.location, t.score != null ? `Fit ${t.score}` : null].filter(Boolean).join(" · ");
  const more = a.count > 1 ? ` (+${a.count - 1} more picks today)` : "";
  return {
    title: clip(`${t.company} is hiring: ${t.title}`, 90),
    body: clip(`${lead ? lead + ". " : ""}${t.snippet || ""}`, 170) + more,
    url: `${APP_URL}#job-${t.job_id}`,
    tag: "daily-five-morning",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    await setupVapid();
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
  let body: { mode?: string } = {};
  try { body = await req.json(); } catch { /* empty body = morning run */ }

  if (body.mode === "test") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: "Sign in first" }, 401);
    const { data: devices, error } = await db.rpc("alert_devices", { p_uid: user.id });
    if (error) return json({ error: error.message }, 500);
    if (!devices?.length) return json({ sent: 0, message: "No devices have alerts turned on" });
    const r = await sendTo(devices, {
      title: "Daily Five alerts are on",
      body: "Each morning you'll get your top pick here. Tap an alert to open the job.",
      url: `${APP_URL}#today`, tag: "daily-five-test",
    });
    await db.rpc("record_alert", {
      p_uid: user.id, p_kind: "test", p_date: new Date().toISOString().slice(0, 10),
      p_job_id: null, p_ok: r.ok, p_gone: r.gone, p_failed: r.failed,
    });
    return json({ sent: r.ok.length, gone: r.gone.length, failed: r.failed });
  }

  const { data: due, error } = await db.rpc("due_morning_alerts");
  if (error) return json({ error: error.message }, 500);
  const results = [];
  for (const a of (due ?? []) as Due[]) {
    const r = await sendTo(a.devices, morningPayload(a));
    await db.rpc("record_alert", {
      p_uid: a.user_id, p_kind: "morning", p_date: a.date, p_job_id: a.top?.job_id ?? null,
      p_ok: r.ok, p_gone: r.gone, p_failed: r.failed,
    });
    results.push({ sent: r.ok.length, gone: r.gone.length, failed: r.failed });
  }
  return json({ people: results.length, results });
});
