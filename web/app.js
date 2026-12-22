// FitFive (formerly Daily Five): phone + laptop app. Every data call goes through the app_* database functions,
// which only ever return or change the signed-in person's own data.
(() => {
  "use strict";
  const CFG = window.DAILY_FIVE;
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  const STATUSES = [
    ["saved", "Saved"], ["applied", "Applied"], ["interviewing", "Interviewing"], ["offer", "Offer"],
    ["rejected", "Rejected"], ["withdrawn", "Withdrawn"], ["archived", "Not for me"],
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES);
  const VIEWS = ["today", "jobs", "applied", "resume", "alerts", "privacy", "profile"];
  const ICON = {
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    shield: '<path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z"/><path d="M9 12l2 2 4-4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    device: '<rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M11 18h2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    clip: '<rect x="5" y="4" width="14" height="17" rx="2.5"/><path d="M9 4.5V3h6v1.5M8.5 11l2 2 4-4M8.5 17h7"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  };
  // Icons are fixed strings from this file, never data, so building them from markup is safe.
  function icon(name, cls) {
    const wrap = document.createElement("span"); wrap.className = "icon-badge" + (cls ? " " + cls : "");
    wrap.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
    return wrap;
  }
  const SECTORS = ["AI", "Software & SaaS", "Fintech & payments", "E-commerce & marketplaces", "Food & delivery",
    "Beverages", "Fashion & retail", "Marketing, PR & advertising", "Media, gaming & entertainment",
    "Education", "Travel & mobility", "Other"];
  const state = { me: null, home: null, jobs: null, apps: null, settings: null, admin: null,
                  filter: "all", q: "", jobsMode: "jobs", sector: "all", openSectors: new Set(),
                  focusJob: null, view: null, pendingResume: null, dictionary: null, showSenior: false };

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "checked" || k === "selected" || k === "disabled") n[k] = !!v;
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : String(k));
    return n;
  }
  const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : null);
  const fmtDate = (iso, opts) => { try { return new Date(iso).toLocaleString("en-IN", opts); } catch { return ""; } };
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800);
  }
  const list = (s) => String(s || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const joinList = (a) => (Array.isArray(a) ? a.join(", ") : "");

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw error;
    return data;
  }
  function errText(e) {
    const m = (e && (e.message || e.error_description)) || String(e || "Something went wrong");
    if (/failed to fetch|networkerror|load failed/i.test(m)) return "You seem to be offline. Check your connection and try again.";
    if (/invalid login credentials/i.test(m)) return "Wrong email or password.";
    if (/user already registered/i.test(m)) return "This email already has an account. Choose “I have an account” and sign in.";
    if (/jwt expired/i.test(m)) return "Your sign-in expired. Sign in again.";
    return m;
  }
  function busy(btn, on) { if (btn) btn.disabled = on; }

  // ---------- screens ----------
  function showOnly(id) {
    for (const s of document.querySelectorAll("main section")) s.hidden = s.id !== id;
  }
  function setSignedInChrome(on) {
    $("tabs").hidden = !on; $("who").hidden = !on;
    document.body.classList.toggle("signed-in", on);
    if (on && state.me) {
      $("who-email").textContent = state.me.email || "";
      $("who-avatar").textContent = (state.me.email || "?").trim()[0].toUpperCase();
    }
  }

  async function boot() {
    const { data } = await sb.auth.getSession();
    if (!data.session) return showAuth();
    await afterSignIn();
  }

  async function afterSignIn() {
    try {
      state.me = await rpc("app_me");
    } catch (e) {
      return showAuth(errText(e));
    }
    if (!state.me.member) { setSignedInChrome(false); return showClaim(); }
    setSignedInChrome(true);
    if (!state.me.configured) { location.hash = "profile"; }
    route();
  }

  // ---------- sign in / sign up ----------
  let authMode = "signin";
  function setAuthMode(m) {
    authMode = m;
    $("mode-signin").setAttribute("aria-pressed", m === "signin");
    $("mode-signup").setAttribute("aria-pressed", m === "signup");
    $("code-field").hidden = m !== "signup";
    $("auth-seg").classList.toggle("right", m === "signup");
    $("pw-hint").hidden = m !== "signup";
    $("auth-title").textContent = m === "signup" ? "Create your account" : "Sign in";
    $("auth-sub").textContent = m === "signup"
      ? "Use the email you were invited with, choose a password, and enter your invite code."
      : "Five jobs that fit you, every morning.";
    $("auth-submit").textContent = m === "signup" ? "Create account" : "Sign in";
    $("auth-password").autocomplete = m === "signup" ? "new-password" : "current-password";
    $("auth-error").textContent = "";
  }
  function showAuth(message) {
    setSignedInChrome(false);
    setAuthMode("signin");
    showOnly("view-auth");
    $("auth-error").textContent = message || "";
  }
  function showClaim() {
    showOnly("view-claim");
    $("claim-email").textContent = state.me?.email || "";
  }
  $("mode-signin").addEventListener("click", () => setAuthMode("signin"));
  $("mode-signup").addEventListener("click", () => setAuthMode("signup"));

  $("auth-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("auth-email").value.trim(), password = $("auth-password").value;
    const code = $("auth-code").value.trim();
    const err = $("auth-error"); err.textContent = "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return (err.textContent = "Enter your email address.");
    if (password.length < 8) return (err.textContent = "Your password needs at least 8 characters.");
    if (authMode === "signup" && !code) return (err.textContent = "Enter the invite code you were given.");
    const btn = $("auth-submit"); busy(btn, true);
    try {
      if (authMode === "signup") {
        const { data, error } = await sb.auth.signUp({ email, password });
        if (error) throw error;
        if (!data.session) {
          err.textContent = "Account created, but this app is set to require an email confirmation link. " +
            "Ask the person who invited you to switch off “Confirm email” in Supabase, then sign in.";
          return;
        }
        try {
          state.me = await rpc("app_claim_invite", { p_code: code });
        } catch (claimErr) {
          // The account exists now; let them retry the code without signing up again.
          state.me = await rpc("app_me").catch(() => ({ email }));
          $("auth-password").value = "";
          showClaim();
          $("claim-code").value = code;
          $("claim-error").textContent = errText(claimErr);
          return;
        }
        toast(state.me.configured ? "Welcome!" : "Welcome! Let's set up your profile.");
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
      $("auth-password").value = "";
      await afterSignIn();
    } catch (e) {
      err.textContent = errText(e);
    } finally { busy(btn, false); }
  });

  $("claim-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const err = $("claim-error"); err.textContent = "";
    try {
      state.me = await rpc("app_claim_invite", { p_code: $("claim-code").value.trim() });
      await afterSignIn();
    } catch (e) { err.textContent = errText(e); }
  });

  $("signout").addEventListener("click", async () => {
    await sb.auth.signOut();
    Object.assign(state, { me: null, home: null, jobs: null, apps: null, settings: null, admin: null });
    try { localStorage.removeItem("d5:home"); } catch {}
    showAuth();
  });

  // ---------- job card ----------
  function fitBadge(j) {
    if (j.score == null) return null; // no resume = no score, by design
    const s = Math.max(0, Math.min(100, Number(j.score) || 0));
    return el("div", { class: s >= 75 ? "fit good" : s >= 55 ? "fit ok" : "fit low", title: `Fit score: ${s} out of 100`, style: `--s:${s}` },
      el("span", {}, el("b", { text: String(s) }), el("small", { text: "fit" })));
  }
  function bullets(items, heading) {
    if (!Array.isArray(items) || !items.length) return null;
    return el("div", {}, el("h4", { text: heading }), el("ul", {}, items.map((t) => el("li", { text: t }))));
  }
  // How a job's experience requirement compares with yours
  function myYears() { return state.home?.years_experience ?? state.settings?.years_experience ?? null; }
  function expFit(j) {
    const y = j.years_required, mine = myYears();
    if (y == null) return null;
    if (mine == null) return { cls: "", text: `Asks ${y}+ yrs` };
    if (y <= mine + 1) return { cls: "good", text: `Asks ${y}+ yrs · fits you` };
    if (y <= mine + 2) return { cls: "stretch", text: `Asks ${y}+ yrs · a stretch` };
    return { cls: "warn", text: `Asks ${y}+ yrs · needs more experience` };
  }
  const tooSenior = (j) => { const f = expFit(j); return !!f && f.cls === "warn"; };

  // ---------- Job details (ⓘ) ----------
  // Turns a long job post into short sections: the role, what they want, benefits, about the company.
  function summarizeJob(text, highlights) {
    const out = { role: [], wants: [], perks: [], about: "" };
    const clean = (t) => t.replace(/^\s*(?:[•*\-–·●▪◦]+|\d{1,2}[.)])\s*/, "").replace(/\s+/g, " ").trim();
    const short = (t) => (t.length > 170 ? t.slice(0, 167).trimEnd() + "…" : t);
    if (highlights && typeof highlights === "object") {
      out.role = (highlights.Responsibilities || []).map(clean).filter(Boolean).slice(0, 5).map(short);
      out.wants = (highlights.Qualifications || []).map(clean).filter(Boolean).slice(0, 5).map(short);
      out.perks = (highlights.Benefits || []).map(clean).filter(Boolean).slice(0, 4).map(short);
    }
    const lines = String(text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const H = [
      ["role", /(responsib|what you('|’)ll do|what you will do|the role|your role|day[- ]to[- ]day|key result|in this role|the opportunity|what you('|’)ll be doing)/i],
      ["wants", /(requirement|qualif|what you('|’)ll bring|what we('|’)re looking for|who you are|you have|skills|must have|about you|what you bring|ideal candidate|experience)/i],
      ["perks", /(benefit|perks|what we offer|why join|compensation|why you('|’)ll love)/i],
      ["about", /^(about|who we are|our company|company overview)/i],
    ];
    let section = "intro"; const found = { intro: [], role: [], wants: [], perks: [], about: [] };
    for (const line of lines) {
      const isHeading = line.length < 70 && !/[.!?]$/.test(line) && H.some(([, re]) => re.test(line));
      if (isHeading) { section = H.find(([, re]) => re.test(line))[0]; continue; }
      found[section].push(line);
    }
    if (!out.role.length) out.role = found.role.map(clean).filter((t) => t.length > 3).slice(0, 5).map(short);
    // Text before the first heading usually describes the job, unless it's the company blurb
    if (!out.role.length) out.role = found.intro.map(clean)
      .filter((t) => t.length > 25 && /(you will|you'll|as an? |this role|the role|responsib|we are looking|we're looking|join)/i.test(t))
      .slice(0, 3).map(short);
    if (!out.wants.length) out.wants = found.wants.map(clean).filter((t) => t.length > 3).slice(0, 5).map(short);
    if (!out.perks.length) out.perks = found.perks.map(clean).filter((t) => t.length > 3).slice(0, 4).map(short);
    out.about = short(clean((found.about.join(" ") || "").split(/(?<=[.!?])\s+/).slice(0, 2).join(" ")));
    if (!out.role.length && !out.wants.length) {
      // No headings: take the first few sentences that talk about the job.
      const sentences = String(text || "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).filter((t) => t.length > 30);
      out.role = sentences.filter((t) => /(you will|you'll|responsib|manage|own|drive|build|work with|support)/i.test(t)).slice(0, 4).map(short);
      out.wants = sentences.filter((t) => /(years|experience|degree|skills?|knowledge|ability|proficien)/i.test(t)).slice(0, 4).map(short);
      if (!out.role.length) out.role = sentences.slice(0, 3).map(short);
    }
    return out;
  }
  async function openJobDetails(jobId, btn) {
    const dlg = $("job-dialog"), box = $("job-dialog-body");
    box.replaceChildren(el("div", { class: "skeleton" }));
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    try {
      const d = await rpc("app_job_detail", { p_job_id: jobId });
      if (!d) throw new Error("This job is no longer available.");
      const sum = summarizeJob(d.description, d.highlights);
      const fit = expFit(d);
      const chips = el("div", { class: "chips" },
        d.location ? el("span", { class: "chip", text: d.location }) : null,
        d.work_mode && d.work_mode !== "unknown" ? el("span", { class: "chip", text: d.work_mode[0].toUpperCase() + d.work_mode.slice(1) }) : null,
        d.employment_type ? el("span", { class: "chip", text: String(d.employment_type).replace(/_/g, " ").toLowerCase() }) : null,
        fit ? el("span", { class: "chip " + fit.cls, text: fit.text }) : null,
        d.salary_min || d.salary_max ? el("span", { class: "chip", text: `Pay ${d.salary_min ?? "?"}–${d.salary_max ?? "?"} ${d.salary_currency || ""}`.trim() }) : null,
        d.publisher ? el("span", { class: "chip", text: "via " + d.publisher }) : null);
      const section = (title, items) => items && items.length
        ? el("section", { class: "jd-section" }, el("h4", { text: title }), el("ul", {}, items.map((t) => el("li", { text: t })))) : null;
      const url = safeUrl(d.url);
      box.replaceChildren(...[
        el("p", { class: "co-line" }, el("span", { class: "co", text: d.company }), d.sector ? el("span", { text: "· " + d.sector }) : null),
        el("h2", { class: "title", id: "job-dialog-title", text: d.title }),
        chips,
        d.score != null ? el("p", { class: "summary", text: `Fit ${d.score}/100. ${d.summary || ""}` }) : null,
        section("The role", sum.role),
        section("What they're looking for", sum.wants),
        section("Benefits", sum.perks),
        sum.about ? el("section", { class: "jd-section" }, el("h4", { text: "About " + d.company }), el("p", { text: sum.about })) : null,
        !sum.role.length && !sum.wants.length ? el("p", { class: "hint", text: "This posting has no description we can summarise. Open the posting for full details." }) : null,
        el("p", { class: "hint", text: "A short summary of the job post. Open the posting for the full description." }),
        el("div", { class: "actions" },
          url ? el("a", { class: "btn primary", href: url, target: "_blank", rel: "noopener noreferrer", text: "Open posting ↗" }) : null,
          el("button", { class: "btn", type: "button", "data-act": "close-dialog", text: "Close" }))].filter(Boolean));
    } catch (e) {
      box.replaceChildren(el("p", { class: "formerr", text: errText(e) }),
        el("button", { class: "btn", type: "button", "data-act": "close-dialog", text: "Close" }));
    }
  }

  function jobRow(j, opts = {}) {
    const art = el("article", { class: "job" + (opts.rank ? "" : " norank") + (j.dismissed ? " dim" : ""), "data-job": j.job_id });
    const star = el("button", { class: "star", type: "button", "aria-pressed": j.favourite ? "true" : "false",
      "aria-label": (j.favourite ? "Unstar " : "Star ") + j.company, "data-act": "fav", "data-company": j.company_id, text: "★" });
    art.append(
      el("div", { class: "rank" + (opts.rank === 1 ? " top" : ""), text: opts.rank ? String(opts.rank) : "" }),
      el("div", { class: "co-line" }, star, el("span", { class: "co", text: j.company }), j.industry ? el("span", { text: "· " + j.industry }) : null),
      fitBadge(j) || el("span"),
      el("h3", { class: "title", text: j.title }));

    const chips = el("div", { class: "chips" });
    if (j.location) chips.append(el("span", { class: "chip", text: j.location }));
    if (j.work_mode && j.work_mode !== "unknown") chips.append(el("span", { class: "chip", text: j.work_mode[0].toUpperCase() + j.work_mode.slice(1) }));
    const fit = expFit(j);
    if (fit) chips.append(el("span", { class: "chip " + fit.cls, text: fit.text }));
    if (j.publisher) chips.append(el("span", { class: "chip", text: "via " + j.publisher }));
    if (j.status) chips.append(el("span", { class: "chip status " + j.status, text: STATUS_LABEL[j.status] || j.status }));
    if (j.first_seen) chips.append(el("span", { class: "chip", text: "Found " + fmtDate(j.first_seen, { day: "numeric", month: "short" }) }));

    const body = el("div", { class: "body" }, chips);
    if (opts.pickId && j.reason && j.score == null) body.append(el("p", { class: "reason", text: j.reason }));
    if (j.snippet) body.append(el("p", { class: "snippet", text: j.snippet }));
    if (j.score != null && j.summary) body.append(el("p", { class: "summary", text: j.summary }));
    const plus = j.score != null ? bullets(j.strengths, "Works for you") : null;
    const minus = j.score != null ? bullets(j.gaps, "Watch out for") : null;
    if (plus || minus) body.append(el("details", {}, el("summary", { text: "Why this score" }),
      el("div", { class: "why" }, plus, minus),
      el("p", { class: "by", text: "Scored with simple rules: job title, years asked for, location, and skills from your resume and profile." })));

    const actions = el("div", { class: "actions" });
    const url = safeUrl(j.url);
    actions.append(el("button", { class: "btn info", type: "button", "data-act": "info", "aria-label": "Job details for " + j.title, text: "ⓘ Details" }));
    if (url) actions.append(el("a", { class: "btn primary", href: url, target: "_blank", rel: "noopener noreferrer", text: "Open posting ↗" }));
    if (opts.manage) {
      body.append(actions, manageTools(j));
    } else {
      const st = j.status;
      actions.append(
        el("button", { class: "btn" + (st === "saved" ? " on" : ""), type: "button", "data-act": "status", "data-status": "saved", text: st === "saved" ? "Saved" : "Save" }),
        el("button", { class: "btn" + (st === "applied" ? " on" : ""), type: "button", "data-act": "status", "data-status": "applied", text: st === "applied" ? "Applied ✓" : "Mark applied" }),
        el("span", { class: "spacer" }),
        opts.pickId && !j.dismissed
          ? el("button", { class: "btn ghost", type: "button", "data-act": "skip", "data-pick": opts.pickId, text: "Skip" })
          : opts.pickId ? null : el("button", { class: "btn ghost", type: "button", "data-act": "status", "data-status": "archived", text: "Not for me" }));
      body.append(actions);
    }
    art.append(body);
    return art;
  }
  function manageTools(j) {
    const sel = el("select", { id: "status-" + j.job_id, "data-act": "select-status" },
      STATUSES.map(([v, label]) => el("option", { value: v, text: label, selected: v === j.status })));
    const note = el("textarea", { id: "note-" + j.job_id, placeholder: "Notes: referral, recruiter, interview date…" });
    note.value = j.notes || "";
    const hist = (j.history || []).map((h) => (STATUS_LABEL[h.status] || h.status) + " " + fmtDate(h.at, { day: "numeric", month: "short" })).join("  →  ");
    return el("div", { class: "app-tools" },
      el("div", {}, el("label", { for: "status-" + j.job_id, text: "Status" }), sel),
      el("div", {}, el("label", { for: "note-" + j.job_id, text: "Notes" }), note,
        el("div", { style: "margin-top:6px" }, el("button", { class: "btn", type: "button", "data-act": "save-note", text: "Save note" }))),
      hist ? el("div", { class: "history", style: "grid-column:1/-1", text: hist }) : null);
  }
  function errorPanel(e, retry) {
    const b = el("button", { class: "btn primary", type: "button", text: "Try again" });
    b.addEventListener("click", retry);
    return el("div", { class: "card error", role: "alert" }, el("h2", { text: "Couldn't load this" }), el("p", { text: errText(e) }), b);
  }
  function emptyState(iconName, title, text, ...extra) {
    return el("div", { class: "card empty" }, icon(iconName), el("b", { text: title }), el("span", { text }), ...extra);
  }
  // Numbers count up when they first appear
  function countUp(node, to) {
    if (typeof to !== "number" || matchMedia("(prefers-reduced-motion: reduce)").matches) { node.textContent = String(to ?? "–"); return; }
    const start = performance.now(), dur = 900;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - t, 3);
      node.textContent = String(Math.round(to * e));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  }

  // ---------- Today ----------
  function renderToday() {
    const h = state.home, box = $("today-body");
    if (!h) return;
    const apps = h.applications || {};
    const applied = (apps.applied || 0) + (apps.interviewing || 0) + (apps.offer || 0);
    const live = (h.picks || []).filter((p) => !p.dismissed);
    const nums = [[h.open_matching, "matching jobs open"], [h.new_24h, "new in 24 hours"], [applied, "applied so far"]];
    const stats = el("div", { class: "stats" }, nums.map(([n, label]) => el("div", { class: "stat" }, el("b", { text: String(n ?? "–") }), el("span", { text: label }))));
    if (state.animateToday) [...stats.querySelectorAll("b")].forEach((b, i) => countUp(b, nums[i][0]));
    const kids = [
      el("div", { class: "hero" },
        el("div", { class: "date", text: fmtDate(new Date().toISOString(), { weekday: "long", day: "numeric", month: "long" }) }),
        el("h2", { text: live.length ? `${greeting()}! Here are your ${live.length === 1 ? "top pick" : live.length + " picks"}.`
          : (h.picks || []).length ? "All done for today." : `${greeting()}!` }),
        el("p", { text: live.length
          ? (h.has_resume ? "Companies to apply to today, best fit first. Skip one and we'll find you another." : "Companies hiring for your roles today. Skip one and we'll find you another.")
          : (h.picks || []).length ? "You've cleared today's list. Fresh picks arrive after 7 am tomorrow." : "Your picks appear here each morning." }),
        stats),
      h.last_fetch ? el("div", { class: "updated", text: "Jobs updated " + fmtDate(h.last_fetch, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) }) : null,
    ].filter(Boolean);
    if (h.alerts?.needs_attention && !CFG.local) {
      // Alerts can only be switched on from a secure (https) copy of the app, such as the one on your phone.
      // On the PC copy (http://127.0.0.1) say where to fix it instead of offering a button that can't work.
      const canFixHere = location.protocol === "https:" && !window.Capacitor;
      const go = canFixHere ? el("button", { class: "btn primary", type: "button", text: "Turn alerts back on" }) : null;
      go?.addEventListener("click", () => { location.hash = "alerts"; });
      kids.splice(1, 0, el("div", { class: "card warn", role: "status" },
        el("div", { class: "card-head" }, icon("bell"), el("h2", { text: "Morning alerts have stopped" })),
        el("p", { text: canFixHere
          ? "Your phone is no longer receiving them (this happens after a phone update or clearing browser data). It takes one tap to fix."
          : "Your phone is no longer receiving them (this happens after a phone update or clearing browser data). To fix it, open FitFive on your phone, go to Alerts and tap \"Turn on morning alerts\"." }),
        go));
      healAlerts();
    }
    let guideSeen = true;
    try { guideSeen = !!localStorage.getItem("ff:guide-seen"); } catch {}
    if (!guideSeen) {
      const open = el("button", { class: "btn primary", type: "button", text: "Show me around" });
      const later = el("button", { class: "btn ghost", type: "button", text: "Not now" });
      const card = el("div", { class: "card soft" },
        el("div", { class: "card-head" }, icon("sparkle"), el("div", {}, el("h3", { text: "New to FitFive?" }),
          el("span", { class: "hint", text: "A one-minute guide to picks, Skip, the Tracker and more. You can open it any time from Guide at the top." }))),
        el("div", { class: "actions" }, open, later));
      open.addEventListener("click", () => { location.hash = "guide"; });
      later.addEventListener("click", () => {
        try { localStorage.setItem("ff:guide-seen", "1"); } catch {}
        card.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-8px)" }], { duration: 250, fill: "forwards" }).finished.then(() => card.remove());
      });
      kids.push(card);
    }
    if (!h.has_resume) {
      const add = el("button", { class: "inline-link", type: "button", text: "Add your resume" });
      add.addEventListener("click", () => { location.hash = "resume"; });
      kids.push(el("div", { class: "card soft" }, el("div", { class: "card-head" }, icon("sparkle"),
        el("p", { class: "muted", style: "margin:0" }, "Jobs aren't scored yet. ", add, " to see a fit score out of 100 on every job."))));
    }
    // Skipped picks leave the screen; a card we haven't shown before slides in as "New".
    const seen = state.todaySeen;
    live.forEach((p, i) => {
      const card = jobRow(p, { rank: i + 1, pickId: p.pick_id });
      if (seen && seen.size && !seen.has(p.job_id)) card.classList.add("arriving");
      kids.push(card);
    });
    state.todaySeen = new Set(live.map((p) => p.job_id));
    if (!live.length) kids.push((h.picks || []).length
      ? emptyState("check", "You're all caught up", "Every pick for today is saved, applied or skipped. Browse All jobs for more.")
      : emptyState("sun", "No picks yet today", h.open_matching ? "Picks are built each morning from jobs found overnight."
        : "No matching jobs yet. New members' jobs appear after the next overnight search. Check that your city and roles in Profile are right."));
    box.replaceChildren(...kids);
    state.animateToday = false;
  }

  // ---------- All jobs / Companies ----------
  function jobMatches(j) {
    const f = state.filter, q = state.q.trim().toLowerCase();
    const city = (state.home?.city || "").toLowerCase();
    if (f === "fav" && !j.favourite) return false;
    if (f === "city" && !(city && (j.location || "").toLowerCase().includes(city))) return false;
    if (f === "remote" && j.work_mode !== "remote" && !/remote/i.test(j.location || "")) return false;
    if (f === "new" && j.status) return false;
    if (!state.showSenior && tooSenior(j)) return false;
    if (q && !(j.company + " " + j.title).toLowerCase().includes(q)) return false;
    return true;
  }
  // Group into sector sections. Sections start folded (tap to open) unless the list is short
  // or you're searching, so the screen opens as a tidy table of contents.
  function sectionsOf(rows, keyOf) {
    const by = new Map();
    for (const r of rows) { const k = keyOf(r) || "Other"; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return [...by.entries()].sort((a, b) => SECTORS.indexOf(a[0]) - SECTORS.indexOf(b[0]));
  }
  function sectorChips(all) {
    const counts = new Map();
    for (const j of all) counts.set(j.sector || "Other", (counts.get(j.sector || "Other") || 0) + 1);
    const chips = [el("button", { type: "button", "data-act": "sector", "data-sector": "all", "aria-pressed": state.sector === "all" ? "true" : "false", text: "All sections" })];
    for (const sec of SECTORS) if (counts.has(sec)) chips.push(el("button", { type: "button", "data-act": "sector", "data-sector": sec,
      "aria-pressed": state.sector === sec ? "true" : "false", text: `${sec} · ${counts.get(sec)}` }));
    return el("div", { class: "seg sector-chips", role: "group", "aria-label": "Sections" }, chips);
  }
  function sectionBlock(name, count, unit, children, forceOpen) {
    const d = el("details", { class: "sector", "data-sector": name });
    d.open = forceOpen || state.openSectors.has(name);
    d.append(el("summary", {}, el("span", { class: "sector-name", text: name }), el("span", { class: "sector-count", text: `${count} ${count === 1 ? unit : unit === "company" ? "companies" : unit + "s"}` })),
      el("div", { class: "sector-body" }, children));
    d.addEventListener("toggle", () => { if (d.open) state.openSectors.add(name); else state.openSectors.delete(name); });
    return d;
  }
  function companyButton(c) {
    return el("button", { class: "company", type: "button", "data-act": "open-company", "data-name": c.name },
      el("span", {}, el("b", { text: (c.fav ? "★ " : "") + c.name }),
        el("div", { class: "hint", text: "Newest role found " + fmtDate(c.newest, { day: "numeric", month: "short" }) })),
      el("span", { class: "count", text: c.n + (c.n === 1 ? " role" : " roles") }));
  }
  function renderJobs() {
    if (!state.jobs) return;
    $("n-jobs").textContent = String(state.jobs.length);
    $("f-city-btn").textContent = state.home?.city || "My city";
    const box = $("jobs-body");

    // Opened from an alert: show that one job first
    if (state.focusJob) {
      const j = state.jobs.find((x) => x.job_id === state.focusJob);
      const back = el("button", { class: "btn", type: "button", "data-act": "unfocus", text: "See all jobs" });
      box.replaceChildren(j
        ? el("div", { class: "list" }, el("p", { class: "lede", text: "From your morning alert" }), jobRow(j), back)
        : el("div", { class: "card" }, el("h2", { text: "That job is no longer open" }), el("p", { text: "It was filled or taken down since the alert was sent." }), back));
      return;
    }

    const matching = state.jobs.filter(jobMatches);
    const rows = state.sector === "all" ? matching : matching.filter((j) => (j.sector || "Other") === state.sector);
    const searching = !!state.q.trim() || state.sector !== "all" || rows.length <= 12;
    const kids = [sectorChips(matching)];
    const hidden = state.showSenior ? 0 : state.jobs.filter((j) => tooSenior(j)).length;
    if (hidden || state.showSenior) kids.push(el("p", { class: "hint" },
      state.showSenior ? "Showing roles that ask for more experience than you have. " : `${hidden} role${hidden === 1 ? " needs" : "s need"} more experience than your ${myYears()} years, so they're hidden. `,
      el("button", { class: "linkish", type: "button", "data-act": "show-senior", text: state.showSenior ? "Hide them" : "Show them" })));
    if (!rows.length) {
      kids.push(el("p", { class: "empty", text: "No jobs match this filter." }));
    } else if (state.jobsMode === "companies") {
      for (const [sec, list] of sectionsOf(rows, (j) => j.sector)) {
        const by = new Map();
        for (const j of list) {
          const c = by.get(j.company_id) || { name: j.company, fav: j.favourite, n: 0, newest: j.first_seen };
          c.n++; if (j.first_seen > c.newest) c.newest = j.first_seen; by.set(j.company_id, c);
        }
        const cos = [...by.values()].sort((a, b) => (b.fav - a.fav) || (b.n - a.n) || a.name.localeCompare(b.name));
        kids.push(sectionBlock(sec, cos.length, "company", el("div", { class: "list" }, cos.map(companyButton)), searching));
      }
    } else {
      for (const [sec, list] of sectionsOf(rows, (j) => j.sector)) {
        kids.push(sectionBlock(sec, list.length, "job", el("div", { class: "list grid" }, list.map((j) => jobRow(j))), searching));
      }
    }
    box.classList.remove("grid");
    box.replaceChildren(...kids);
  }

  // ---------- Applications ----------
  function renderApplied() {
    if (!state.apps) return;
    const active = state.apps.filter((a) => !["rejected", "withdrawn", "archived"].includes(a.status));
    $("n-applied").textContent = active.length ? String(active.length) : "";
    if (!state.apps.length) {
      $("applied-body").replaceChildren(emptyState("clip", "Nothing tracked yet",
        "Tap Save or Mark applied on any job and it appears here, with its status history and your notes."));
      return;
    }
    const kids = [];
    for (const s of ["interviewing", "offer", "applied", "saved", "rejected", "withdrawn", "archived"]) {
      const rows = state.apps.filter((a) => a.status === s);
      if (!rows.length) continue;
      kids.push(el("h2", { class: "group-h", text: STATUS_LABEL[s] + " · " + rows.length }), ...rows.map((a) => jobRow(a, { manage: true })));
    }
    $("applied-body").replaceChildren(...kids);
  }

  // ---------- Profile ----------
  function field(id, label, value, hint, attrs = {}) {
    const input = attrs.multiline
      ? el("textarea", { id, rows: attrs.rows || 2, placeholder: attrs.placeholder || "" })
      : el("input", { id, type: attrs.type || "text", placeholder: attrs.placeholder || "", min: attrs.min, max: attrs.max, maxlength: attrs.maxlength });
    input.value = value ?? "";
    return el("div", { class: "field" }, el("label", { for: id, text: label }), input, hint ? el("div", { class: "hint", text: hint }) : null);
  }
  function timezoneSelect(current) {
    let zones = [];
    try { zones = Intl.supportedValuesOf("timeZone"); } catch { zones = []; }
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const value = current && current !== "UTC" ? current : device;
    if (!zones.length) return field("f-tz", "Time zone", value, "For example Asia/Kolkata.");
    if (!zones.includes(value)) zones.unshift(value);
    const sel = el("select", { id: "f-tz" }, zones.map((z) => el("option", { value: z, text: z.replace(/_/g, " "), selected: z === value })));
    return el("div", { class: "field" }, el("label", { for: "f-tz", text: "Time zone" }), sel, el("div", { class: "hint", text: "Your five picks arrive after 7 am in this time zone." }));
  }

  function renderProfile() {
    const s = state.settings || {};
    const first = !s.configured;
    const kids = [];
    if (first) kids.push(el("div", { class: "card soft" },
      el("div", { class: "card-head" }, icon("sparkle"), el("h2", { text: "Welcome! Tell us what you're looking for" })),
      el("p", { text: "Fill in your city and the job titles you want. Every night FitFive searches company job boards and picks five for you each morning. You can add a resume any time from the Resume tab." })));

    const form = el("form", { class: "card", id: "profile-form", novalidate: true },
      el("h2", { text: "Where and what" }),
      el("div", { class: "grid2" },
        field("f-city", "City (and other names for it)", joinList(s.city_names), "Comma separated, e.g. Bengaluru, Bangalore", { placeholder: "Bengaluru, Bangalore" }),
        field("f-country", "Country", s.country_name, null, { placeholder: "India" }),
        field("f-code", "Country code", s.country_code, "2 letters, e.g. IN, US, GB", { placeholder: "IN", maxlength: 2 }),
        timezoneSelect(s.timezone),
        field("f-years", "Years of experience", s.years_experience ?? 0, null, { type: "number", min: 0, max: 50 })),
      field("f-roles", "Job titles you want", joinList(s.role_keywords), "Comma separated. Matches the start of words, so “client servic” finds “client servicing”.",
        { multiline: true, rows: 3, placeholder: "account executive, account manager, customer success, business development, sales" }),
      field("f-best", "Best-fit titles (optional)", joinList(s.best_fit_keywords), "These score a little higher.", { multiline: true, placeholder: "account executive, key account manager" }),
      field("f-exclude", "Words that rule a title out (optional)", joinList(s.exclude_keywords), null, { multiline: true, placeholder: "engineer, developer, intern" }),
      field("f-regions", "Remote jobs open to (optional)", joinList(s.remote_regions), "Countries or regions a remote job must mention.", { placeholder: "india, apac, anywhere, worldwide" }),
      field("f-skills", "Your skills (optional)", joinList(s.skills), "Used for fit scores along with your resume.", { multiline: true, placeholder: "b2b, crm, hubspot, negotiation, lead generation" }),
      el("div", { class: "formerr", id: "profile-error", role: "alert" }),
      el("div", { class: "actions" }, el("button", { class: "btn primary", type: "submit", id: "profile-save", text: first ? "Save and see my jobs" : "Save changes" })));
    form.addEventListener("submit", saveProfile);
    kids.push(form);

    if (!first) {
      const sectorSel = el("select", { id: "c-sector" }, SECTORS.map((x) => el("option", { value: x, text: x, selected: x === "Other" })));
      const addForm = el("form", { class: "card", id: "company-form", novalidate: true },
        el("h2", { text: "Follow a company" }),
        el("p", { text: "Works for companies that post jobs on Greenhouse, Lever or Ashby. Paste their careers link if you have it. New companies are checked overnight." }),
        el("div", { class: "grid2" }, field("c-name", "Company name", "", null, { placeholder: "Acme" }), field("c-url", "Careers link (optional)", "", null, { placeholder: "https://jobs.lever.co/acme", type: "url" }),
          el("div", { class: "field" }, el("label", { for: "c-sector", text: "Section" }), sectorSel)),
        el("div", { class: "formerr", id: "company-error", role: "alert" }),
        el("div", { class: "actions" }, el("button", { class: "btn", type: "submit", text: "Follow" })),
        el("p", { class: "hint", text: `Searching ${s.boards_active ?? "–"} company job boards nightly${s.boards_pending ? `, ${s.boards_pending} waiting for their first check` : ""}.` }));
      addForm.addEventListener("submit", addCompany);
      kids.push(addForm);
    }
    if (state.me?.role === "owner" && !first) kids.push(renderAdmin());
    $("profile-body").replaceChildren(...kids);
  }

  // ---------- Resume page ----------
  const prettySkill = (k) => String(k).replace(/negotiat$/, "negotiation").replace(/client servic$/, "client servicing");
  const settingsPayload = (s) => ({
    city_names: s.city_names || [], country_name: s.country_name || "", country_code: s.country_code || "",
    timezone: s.timezone || "UTC", years_experience: s.years_experience ?? 0, role_keywords: s.role_keywords || [],
    best_fit_keywords: s.best_fit_keywords || [], exclude_keywords: s.exclude_keywords || [],
    remote_regions: s.remote_regions || [], skills: s.skills || [],
  });
  function renderResume() {
    const s = state.settings || {};
    const has = !!s.resume_label;
    state.pendingResume = null;
    const kids = [];
    if (!s.configured) {
      const go = el("button", { class: "btn primary", type: "button", text: "Set up my profile" });
      go.addEventListener("click", () => { location.hash = "profile"; });
      $("resume-body").replaceChildren(emptyState("file", "Set up your profile first", "Tell us your city and the roles you want, then come back to add a resume.", go));
      return;
    }
    if (has) {
      const remove = el("button", { class: "btn danger", type: "button", text: "Remove" });
      remove.addEventListener("click", () => removeResume(remove));
      const skills = s.resume_skills || [];
      kids.push(el("div", { class: "card" },
        el("div", { class: "card-head" }, el("h3", { text: "Your current resume" })),
        el("div", { class: "file-pill" }, icon("file", "good"),
          el("div", { class: "meta" }, el("b", { text: s.resume_label }),
            el("span", { class: "hint", text: s.resume_storage === "skills_only"
              ? `Only the ${skills.length} skill words below are saved. The file never left your device.`
              : "The text is saved privately in your account. Only you can see it." })),
          remove),
        skills.length ? el("div", { class: "skills" }, skills.map((k, i) => el("span", { class: "chip skill", style: `animation-delay:${Math.min(i, 20) * 25}ms`, text: prettySkill(k) }))) : null,
        el("p", { class: "hint", text: "Fit scores use these skills, your job titles and your years of experience." })));
    }

    const fileInput = el("input", { type: "file", id: "f-resume-file", "aria-label": "Choose your resume file",
      accept: ".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" });
    const drop = el("div", { class: "drop" }, icon("upload"),
      el("b", { text: has ? "Upload a newer resume" : "Drop your resume here" }),
      el("span", { class: "muted", text: "or tap to choose a PDF or Word (.docx) file, up to 8 MB" }), fileInput);
    for (const ev of ["dragenter", "dragover"]) drop.addEventListener(ev, () => drop.classList.add("over"));
    for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("over"));
    fileInput.addEventListener("change", () => fileInput.files[0] && resumeFromFile(fileInput.files[0]));

    const pasteBox = el("textarea", { id: "f-resume", rows: 6, placeholder: "Paste the text of your resume here." });
    const pasteWrap = el("div", { class: "field", hidden: true }, el("label", { for: "f-resume", text: "Resume text" }), pasteBox);
    const pasteLink = el("button", { class: "linkish", type: "button", text: "Can't attach the file? Paste the text instead" });
    pasteLink.addEventListener("click", () => { pasteWrap.hidden = false; pasteLink.hidden = true; pasteBox.focus(); });
    pasteBox.addEventListener("input", () => resumeFromText(pasteBox.value.trim(), "Pasted resume"));

    const keepSkills = el("input", { type: "radio", name: "resume-keep", id: "k-skills", value: "skills", checked: true });
    const keepFull = el("input", { type: "radio", name: "resume-keep", id: "k-full", value: "full" });
    const save = el("button", { class: "btn primary", type: "button", id: "resume-save", hidden: true, text: "Save resume" });
    save.addEventListener("click", () => saveResume(save));

    kids.push(el("div", { class: "card" },
      el("div", { class: "card-head" }, icon("lock", "good"),
        el("div", {}, el("h3", { text: has ? "Replace it" : "Add your resume" }),
          el("span", { class: "hint", text: "It's read right here on your device. The file itself is never uploaded." }))),
      drop,
      el("div", { class: "progress", id: "resume-progress", hidden: true }, el("i")),
      el("div", { id: "resume-status", class: "hint", role: "status" }),
      el("div", { id: "resume-skills", class: "skills" }),
      el("div", { id: "resume-keep", class: "stack", hidden: true, style: "gap:10px" },
        el("label", { class: "choice", for: "k-skills" }, keepSkills, el("div", {}, el("b", { text: "Save only the skills found (recommended)" }),
          el("span", { text: "Your resume stays on this device. Only the skill words above are saved, and scores work the same." }))),
        el("label", { class: "choice", for: "k-full" }, keepFull, el("div", {}, el("b", { text: "Save the full resume text" }),
          el("span", { text: "Stored privately in your account. Only you can see it." })))),
      el("div", { class: "formerr", id: "resume-error", role: "alert" }),
      el("div", { class: "actions" }, save, pasteLink),
      pasteWrap));

    if (!has) kids.push(el("div", { class: "card soft" }, el("div", { class: "card-head" }, icon("sparkle"),
      el("p", { class: "muted", style: "margin:0", text: "No resume? No problem. Your picks still come from your job titles, just without fit scores." }))));
    $("resume-body").replaceChildren(...kids);
  }
  async function saveResume(btn) {
    const p = state.pendingResume, err = $("resume-error");
    err.textContent = "";
    if (!p) return (err.textContent = "Attach your resume first.");
    busy(btn, true);
    try {
      state.settings = $("k-full").checked
        ? await rpc("app_save_resume", { p_label: p.name, p_text: p.text })
        : await rpc("app_save_resume_skills", { p_label: p.name, p_skills: p.skills });
      state.pendingResume = null;
      state.me = await rpc("app_me");
      state.home = state.jobs = null;
      toast("Resume saved. Fit scores are on.");
      renderResume(); animateIn($("resume-body"));
    } catch (e) { err.textContent = errText(e); } finally { busy(btn, false); }
  }
  async function removeResume(btn) {
    if (btn.dataset.confirm !== "1") {
      btn.dataset.confirm = "1"; btn.textContent = "Tap again to remove";
      toast("This erases your saved resume and turns off fit scores.");
      return;
    }
    await act(btn, async () => {
      state.settings = await rpc("app_remove_resume");
      state.me = await rpc("app_me");
      state.home = state.jobs = null;
      renderResume(); animateIn($("resume-body"));
    }, "Resume removed");
  }

  // ---------- Alerts page ----------
  function renderAlerts() {
    const s = state.settings || {};
    const top = (state.home?.picks || []).find((p) => !p.dismissed);
    const preview = el("div", { class: "preview-note" }, el("span", { class: "logo", "aria-hidden": "true", text: "5" }),
      el("div", {}, el("b", { text: top ? `${top.company} is hiring: ${top.title}` : "Acme is hiring: Account Executive" }),
        el("span", { text: top ? [top.location, top.score != null ? `Fit ${top.score}` : null].filter(Boolean).join(" · ") + ". Tap to open the job."
          : "Bengaluru · Fit 82. Own the full sales cycle for mid-market clients… (+4 more picks today)" })));
    $("alerts-body").replaceChildren(alertsPanel(s),
      el("div", { class: "card" }, el("h3", { text: "What an alert looks like" }),
        el("p", { text: "One notification after 7 am with today's top pick: the company, the role and a line from the job post. Tap it to open the job. Nothing else, no spam." }),
        preview),
      el("div", { class: "card soft" }, el("h3", { text: "On iPhone" }),
        el("ol", { class: "steps" },
          el("li", { text: "Open FitFive in Safari." }), el("li", { text: "Tap Share, then “Add to Home Screen”." }),
          el("li", { text: "Open FitFive from your Home Screen, come to Alerts and tap “Turn on morning alerts”." }))));
  }

  // ---------- resume reading (on this device) ----------
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const sc = document.createElement("script"); sc.src = src; sc.onload = resolve;
      sc.onerror = () => reject(new Error("Couldn't load the file reader. Check your connection."));
      document.head.append(sc);
    });
  }
  function wordXmlToText(xml) {
    const div = document.createElement("div");
    const t = xml.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "");
    div.innerHTML = t.replace(/</g, "&lt;"); // decode entities only
    return div.textContent.replace(/\n{3,}/g, "\n\n").trim();
  }
  async function readResumeFile(file) {
    const name = file.name.toLowerCase();
    if (file.size > 8 * 1024 * 1024) throw new Error("That file is over 8 MB. Attach a smaller PDF or Word file.");
    if (name.endsWith(".doc")) throw new Error("Older Word files (.doc) can't be read. In Word, use Save As and pick .docx or PDF, then attach that.");
    if (name.endsWith(".docx")) {
      await loadScript("vendor/jszip.min.js");
      const zip = await window.JSZip.loadAsync(file);
      const xml = await zip.file("word/document.xml")?.async("string");
      if (!xml) throw new Error("That doesn't look like a Word document. Try exporting it as PDF.");
      return wordXmlToText(xml);
    }
    if (name.endsWith(".pdf")) {
      const pdfjs = await import("./vendor/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.mjs";
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
      const pages = [];
      for (let i = 1; i <= Math.min(doc.numPages, 15); i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        pages.push(tc.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : " ")).join(""));
      }
      const text = pages.join("\n").replace(/[ \t]+/g, " ").trim();
      if (text.length < 50) throw new Error("This PDF looks like a scanned image, so its words can't be read. Attach the Word version, or a PDF saved from Word.");
      return text;
    }
    if (name.endsWith(".txt") || file.type === "text/plain") return (await file.text()).trim();
    throw new Error("Attach a PDF, a Word (.docx) or a text file.");
  }
  async function findSkills(text) {
    if (!state.dictionary) state.dictionary = await rpc("app_skill_dictionary");
    const t = " " + text.toLowerCase().replace(/\s+/g, " ") + " ";
    const own = (state.settings?.skills || []).map((x) => String(x).toLowerCase());
    return [...new Set([...state.dictionary, ...own])].filter((k) => k && t.includes(k));
  }
  // Years of work experience from date ranges like "Aug 2024 – Present" or "Jan 2022 - Mar 2023".
  // Year-only ranges (usually education) are ignored; overlapping jobs are counted once.
  function estimateYears(text) {
    const M = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
    const re = new RegExp(`${mon}\\s*[’']?(\\d{2,4})\\s*(?:-|–|—|to|till)\\s*(?:(present|current|now|today|date)|${mon}\\s*[’']?(\\d{2,4}))`, "gi");
    const yr = (y) => { const n = Number(y); return n < 100 ? 2000 + n : n; };
    const now = new Date(), nowIdx = now.getFullYear() * 12 + now.getMonth();
    const spans = [];
    for (const m of String(text || "").matchAll(re)) {
      const start = yr(m[2]) * 12 + M[m[1].toLowerCase().slice(0, 3)];
      const end = m[3] ? nowIdx : yr(m[5]) * 12 + M[m[4].toLowerCase().slice(0, 3)];
      if (start >= 1970 * 12 && end >= start && end <= nowIdx + 1) spans.push([start, end]);
    }
    spans.sort((a, b) => a[0] - b[0]);
    let total = 0, cur = null;
    for (const sp of spans) {
      if (!cur || sp[0] > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [...sp]; } else cur[1] = Math.max(cur[1], sp[1]);
    }
    if (cur) total += cur[1] - cur[0];
    return spans.length ? Math.floor(total / 12) : null;
  }
  function showResumeResult(r) {
    const status = $("resume-status"), chips = $("resume-skills"), keep = $("resume-keep"), save = $("resume-save");
    if (!status) return;
    $("resume-progress").hidden = true;
    if (!r) { status.textContent = ""; chips.replaceChildren(); keep.hidden = true; save.hidden = true; return; }
    status.textContent = r.skills.length
      ? `Read “${r.name}” on this device. Found ${r.skills.length} skills:`
      : `Read “${r.name}”, but found none of the common skills we look for. You can still save the full text.`;
    chips.replaceChildren(...r.skills.map((k, i) => el("span", { class: "chip skill", style: `animation-delay:${Math.min(i, 20) * 30}ms`, text: prettySkill(k) })));
    const yrs = estimateYears(r.text);
    const mine = state.settings?.years_experience;
    if (yrs != null) {
      const same = Number(mine) === yrs;
      chips.append(el("p", { class: "hint", style: "flex-basis:100%" },
        `Your resume shows about ${yrs} year${yrs === 1 ? "" : "s"} of work experience` + (same ? ", which matches your profile." : `; your profile says ${mine ?? 0}. `),
        same ? null : el("button", { class: "inline-link", type: "button", "data-act": "use-years", "data-years": yrs, text: `Use ${yrs}` })));
    }
    keep.hidden = false; save.hidden = false;
    if (!r.skills.length) $("k-full").checked = true;
  }
  async function resumeFromFile(file) {
    showResumeResult(null);
    $("resume-error").textContent = "";
    $("resume-progress").hidden = false;
    $("resume-status").textContent = "Reading your resume on this device…";
    try {
      const text = await readResumeFile(file);
      state.pendingResume = { name: file.name, text, skills: await findSkills(text) };
      showResumeResult(state.pendingResume);
    } catch (e) {
      state.pendingResume = null;
      $("resume-progress").hidden = true;
      $("resume-status").textContent = errText(e);
    }
  }
  let pasteTimer;
  function resumeFromText(text, name) {
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(async () => {
      if (text.length < 200) { state.pendingResume = null; return showResumeResult(null); }
      state.pendingResume = { name, text, skills: await findSkills(text).catch(() => []) };
      showResumeResult(state.pendingResume);
    }, 400);
  }

  async function saveProfile(ev) {
    ev.preventDefault();
    const err = $("profile-error"); err.textContent = "";
    const btn = $("profile-save");
    const payload = {
      city_names: list($("f-city").value), country_name: $("f-country").value.trim(),
      country_code: $("f-code").value.trim(), timezone: $("f-tz").value.trim(),
      years_experience: Number($("f-years").value || 0),
      role_keywords: list($("f-roles").value), best_fit_keywords: list($("f-best").value),
      exclude_keywords: list($("f-exclude").value), remote_regions: list($("f-regions").value),
      skills: list($("f-skills").value),
    };
    if (!payload.city_names.length) return (err.textContent = "Add your city.");
    if (!payload.role_keywords.length) return (err.textContent = "Add at least one job title you want.");
    if (payload.country_code && !/^[a-z]{2}$/i.test(payload.country_code)) return (err.textContent = "Country code is 2 letters, like IN.");
    if (!payload.remote_regions.length && payload.country_name) payload.remote_regions = [payload.country_name, "anywhere", "worldwide"];
    busy(btn, true);
    try {
      const first = !state.settings?.configured;
      state.settings = await rpc("app_save_settings", { p: payload });
      state.me = await rpc("app_me");
      state.home = state.jobs = null;
      toast(first ? "All set! Here are your picks." : "Saved");
      if (first) location.hash = "today"; else renderProfile();
    } catch (e) { err.textContent = errText(e); } finally { busy(btn, false); }
  }

  async function addCompany(ev) {
    ev.preventDefault();
    const err = $("company-error"); err.textContent = "";
    const name = $("c-name").value.trim(), url = $("c-url").value.trim();
    if (!name) return (err.textContent = "Enter the company's name.");
    try {
      const r = await rpc("app_add_company", { p_name: name, p_careers_url: url || null, p_sector: $("c-sector").value });
      toast(r.boards_added ? "Following. Its jobs appear after tonight's search." : "Following. Already on the nightly search.");
      $("c-name").value = ""; $("c-url").value = "";
      state.jobs = null;
    } catch (e) { err.textContent = errText(e); }
  }

  // ---------- Morning alerts ----------
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  function keyBytes(b64) {
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function currentSubscription() {
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }
  function deviceName() {
    const ua = navigator.userAgent;
    return /iphone|ipad/i.test(ua) ? "iPhone" : /android/i.test(ua) ? "Android" : /mac/i.test(ua) ? "Mac" : /windows/i.test(ua) ? "Windows" : "Computer";
  }
  // If alerts stopped reaching this device but the browser still allows notifications, sign up again quietly.
  let healTried = false;
  async function healAlerts() {
    if (healTried) return;
    healTried = true;
    try {
      if (window.Capacitor || !pushSupported() || location.protocol !== "https:") return;
      if (isIOS() && !isStandalone()) return;
      if (Notification.permission !== "granted") return;
      const reg = await navigator.serviceWorker.ready;
      const old = await reg.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(CFG.vapidPublicKey) });
      await rpc("app_save_push_subscription", { p: sub.toJSON(), p_device: deviceName() });
      state.home = await rpc("app_home");
      renderToday();
      toast("Morning alerts are working again");
    } catch { /* the banner stays so the person can fix it by hand */ }
  }
  function alertsPanel(s) {
    const dot = el("span", { class: "status-dot" });
    const status = el("span", { id: "alerts-status" });
    const box = el("div", { class: "card", id: "alerts" },
      el("div", { class: "card-head" }, icon("bell"), el("div", {}, el("h2", { text: "Morning alerts" }),
        el("div", { class: "toggle-row hint", style: "gap:8px;margin-top:2px" }, dot, status))));
    const actions = el("div", { class: "actions" });
    box.append(actions);
    const say = (t, on) => { status.textContent = t; dot.classList.toggle("on", !!on); };
    if (window.Capacitor) {
      say("Alerts don't work inside the Android app yet. Open " + CFG.appUrl + " in Chrome, tap ⋮ → Install app, and turn alerts on there.");
      return box;
    }
    if (isIOS() && !isStandalone()) {
      say("On iPhone, alerts work once FitFive is on your Home Screen: in Safari tap Share → Add to Home Screen, open it from there, then come back here.");
      return box;
    }
    if (CFG.local) {
      say("On this PC copy, alerts come as a Windows notification from the FitFive window when new picks are ready. Keep that window open (it can be minimised).");
      return box;
    }
    if (location.protocol !== "https:") {
      say("Alerts can only be turned on from the online app. Open " + CFG.appUrl + " on your phone and turn them on there.");
      return box;
    }
    if (!pushSupported()) {
      say("This browser can't receive alerts. Try Chrome, Edge, Firefox or Safari.");
      return box;
    }
    const on = el("button", { class: "btn primary", type: "button", text: "Turn on morning alerts" });
    const test = el("button", { class: "btn", type: "button", text: "Send a test alert" });
    const off = el("button", { class: "btn ghost", type: "button", text: "Turn off on this device" });
    const refresh = async () => {
      const sub = await currentSubscription().catch(() => null);
      const denied = Notification.permission === "denied";
      on.hidden = !!sub; test.hidden = off.hidden = !sub;
      say(denied ? "Notifications are blocked for this site. Allow them in your browser or phone settings, then try again."
        : sub ? `Alerts are on for this ${deviceName()}${s.push_devices > 1 ? ` (and ${s.push_devices - 1} other device${s.push_devices > 2 ? "s" : ""})` : ""}.`
        : "Alerts are off on this device.", !!sub && !denied);
    };
    on.addEventListener("click", () => act(on, async () => {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { await refresh(); throw new Error("Notifications weren't allowed."); }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(CFG.vapidPublicKey) });
      state.settings = await rpc("app_save_push_subscription", { p: sub.toJSON(), p_device: deviceName() });
      s = state.settings; await refresh();
    }, "Alerts are on"));
    test.addEventListener("click", () => act(test, async () => {
      const { data, error } = await sb.functions.invoke("send-alerts", { body: { mode: "test" } });
      if (error) throw error;
      if (!data?.sent) throw new Error(data?.message || "The test alert couldn't be delivered. Try turning alerts off and on again.");
    }, "Test alert sent"));
    off.addEventListener("click", () => act(off, async () => {
      const sub = await currentSubscription();
      if (sub) { await rpc("app_remove_push_subscription", { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
      state.settings = await rpc("app_settings"); s = state.settings; await refresh();
    }, "Alerts off on this device"));
    actions.append(on, test, off);
    refresh();
    return box;
  }

  // ---------- Your data & privacy ----------
  function renderPrivacy() {
    const s = state.settings || {};
    const resumeLine = !s.resume_label ? "No resume is saved. Your picks come from your job titles only."
      : s.resume_storage === "skills_only" ? "Only the skill words from your resume are saved. The file itself never left your device."
      : "Your resume text is saved privately in your account. Upload it again and pick “skills only” to keep less.";
    const items = [
      ["eye", "Only you can see it", "Your profile, resume, picks and applications are visible to you alone. Not other members, and not the public website."],
      ["file", "Your resume", resumeLine],
      ["device", "Read on your device", "Resume files are read on your phone or laptop. They're never uploaded or stored as files."],
      ["lock", "Encrypted and invite-only", "Everything travels encrypted (HTTPS), and only invited members can sign in."],
      ["globe", "Nothing goes to employers", "Job listings come from companies' public careers pages. Nothing about you is sent to them."],
    ];
    const kids = [el("div", { class: "promise" }, items.map(([ic, t, d]) => el("div", { class: "card" }, icon(ic, "good"), el("b", { text: t }), el("span", { text: d }))))];
    if (state.me?.role !== "owner") {
      const erase = el("button", { class: "btn danger", type: "button", text: "Erase my data and leave" });
      const err = el("div", { class: "formerr", role: "alert" });
      erase.addEventListener("click", async () => {
        if (erase.dataset.confirm !== "1") {
          erase.dataset.confirm = "1"; erase.textContent = "Tap again to erase everything";
          err.textContent = "This wipes your resume, settings, notes and alerts, and signs you out. It can't be undone.";
          return;
        }
        busy(erase, true);
        try { await rpc("app_erase_my_data"); await sb.auth.signOut(); toast("Your data has been erased"); showAuth(); }
        catch (e) { err.textContent = errText(e); busy(erase, false); }
      });
      kids.push(el("div", { class: "card" }, el("div", { class: "card-head" }, icon("trash"), el("h3", { text: "Leave FitFive" })),
        el("p", { text: "Changed your mind? You can erase everything we hold about you in one step." }),
        el("div", { class: "actions" }, erase), err));
    }
    $("privacy-body").replaceChildren(...kids);
  }

  // ---------- Owner: invites ----------
  function shareText(email, code) {
    return `You're invited to FitFive, an app that picks five jobs that fit you, every morning.\n\n` +
      `1. Open ${CFG.appUrl}\n` +
      `   iPhone: open it in Safari, tap Share, then "Add to Home Screen"\n` +
      `   Android: install the app from ${CFG.apkUrl}\n` +
      `2. Tap “First time here”\n3. Email: ${email}\n   Choose a password\n   Invite code: ${code}\n\n` +
      `A resume is optional. Without one you'll still see which companies are hiring for your roles.\n` +
      `Need help? Tap "Guide" at the top of the app.`;
  }
  function renderAdmin() {
    const a = state.admin;
    const box = el("div", { class: "card", id: "admin" }, el("h2", { text: "Invite people" }),
      el("p", { text: "Only people you invite can use the app. Each invite works once, for one email address." }));
    const form = el("form", { novalidate: true, class: "grid2" },
      field("i-email", "Their email", "", null, { type: "email", placeholder: "friend@example.com" }),
      el("div", { class: "field" }, el("span", { class: "label", text: " " }), el("button", { class: "btn primary", type: "submit", text: "Create invite" })));
    const out = el("div", { id: "invite-out" });
    const ierr = el("div", { class: "formerr", role: "alert" });
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault(); ierr.textContent = "";
      try {
        const r = await rpc("app_invite", { p_email: $("i-email").value.trim() });
        const msg = shareText(r.email, r.code);
        const copy = el("button", { class: "btn", type: "button", text: "Copy message" });
        copy.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(msg); toast("Copied. Paste it into WhatsApp or email."); }
          catch { const r2 = document.createRange(); r2.selectNodeContents(pre); getSelection().removeAllRanges(); getSelection().addRange(r2); toast("Selected. Copy it from your keyboard menu."); }
        });
        const pre = el("pre", { class: "share", text: msg });
        out.replaceChildren(el("p", {}, "Code for ", el("b", { text: r.email }), ":"), el("div", { class: "codebox", text: r.code }), pre, copy);
        $("i-email").value = "";
        state.admin = await rpc("app_admin"); fillAdminLists();
      } catch (e) { ierr.textContent = errText(e); }
    });
    box.append(form, ierr, out, el("div", { id: "admin-lists" }));
    setTimeout(fillAdminLists, 0);
    if (!a) rpc("app_admin").then((d) => { state.admin = d; fillAdminLists(); }).catch(() => {});
    return box;
  }
  function fillAdminLists() {
    const host = $("admin-lists"); const a = state.admin;
    if (!host || !a) return;
    const rows = [];
    if (a.invites.length) rows.push(el("h3", { class: "group-h", text: "Waiting to join" }),
      ...a.invites.map((i) => el("div", { class: "row" }, el("span", {}, i.email, el("span", { class: "meta", text: "  code " + i.code })),
        el("button", { class: "btn ghost", type: "button", "data-act": "revoke-invite", "data-id": i.id, text: "Cancel invite" }))));
    rows.push(el("h3", { class: "group-h", text: "Members" }),
      ...a.members.map((m) => el("div", { class: "row" },
        el("span", {}, m.email, el("span", { class: "meta", text: "  " + (m.role === "owner" ? "owner" : m.revoked ? "removed" : m.configured ? "active" : "hasn't set up yet") })),
        m.role !== "owner" && !m.revoked ? el("button", { class: "btn danger", type: "button", "data-act": "remove-member", "data-id": m.user_id, text: "Remove access" }) : null)));
    host.replaceChildren(...rows);
  }

  // ---------- loading & routing ----------
  const loaders = {
    today: async () => { state.home = await rpc("app_home"); try { localStorage.setItem("d5:home", JSON.stringify(state.home)); } catch {} renderToday(); },
    jobs: async () => { if (!state.home) state.home = await rpc("app_home"); state.jobs = await rpc("app_jobs"); renderJobs(); },
    applied: async () => { state.apps = await rpc("app_applications"); renderApplied(); },
    profile: async () => { state.settings = await rpc("app_settings"); renderProfile(); },
    resume: async () => { state.settings = await rpc("app_settings"); renderResume(); },
    alerts: async () => { state.settings = await rpc("app_settings"); renderAlerts(); },
    privacy: async () => { state.settings = await rpc("app_settings"); renderPrivacy(); },
  };
  const renders = { today: renderToday, jobs: renderJobs, applied: renderApplied, profile: renderProfile,
                    resume: renderResume, alerts: renderAlerts, privacy: renderPrivacy };
  const bodies = Object.fromEntries(VIEWS.map((v) => [v, v + "-body"]));
  const loaded = { today: () => state.home, jobs: () => state.jobs, applied: () => state.apps, profile: () => state.settings,
                   resume: () => state.settings, alerts: () => state.settings, privacy: () => state.settings };
  // Cards rise in one after another when a page opens (not on every small update)
  function animateIn(box) {
    if (!box) return;
    box.classList.remove("enter"); void box.offsetWidth; box.classList.add("enter");
    clearTimeout(box._enterT); box._enterT = setTimeout(() => box.classList.remove("enter"), 1200);
  }

  async function load(view, force) {
    const box = $(bodies[view]);
    if (!force && loaded[view]()) { renders[view](); animateIn(box); return; }
    if (!box.querySelector(".job, .card:not(.error), .company, .hero")) box.replaceChildren(el("div", { class: "skeleton" }), el("div", { class: "skeleton short" }), el("div", { class: "skeleton" }));
    try { await loaders[view](); animateIn(box); }
    catch (e) {
      if (/invite to use this app/i.test(e?.message || "")) { state.me = await rpc("app_me").catch(() => null); return showClaim(); }
      box.replaceChildren(errorPanel(e, () => load(view, true)));
    }
  }
  function route() {
    if (!state.me?.member) return;
    let view = location.hash.slice(1);
    if (view === "guide") { openGuide(); return; }
    const m = /^job-(\d+)$/.exec(view);           // opened from a morning alert
    if (m) { state.focusJob = Number(m[1]); view = "jobs"; }
    if (!VIEWS.includes(view)) view = state.me.configured ? "today" : "profile";
    guideFrom = null; $("help-btn").removeAttribute("aria-current");
    if (!state.me.configured && !["profile", "privacy"].includes(view)) view = "profile";
    if (view === "today" && state.view !== "today") { state.animateToday = true; state.todaySeen = null; }
    state.view = view;
    showOnly("view-" + view);
    window.scrollTo({ top: 0 });
    for (const v of VIEWS) $("tab-" + v).setAttribute("aria-selected", v === view ? "true" : "false");
    if (view === "jobs" && state.focusJob && !m) state.focusJob = null;
    load(view, view === "today");
  }
  window.addEventListener("hashchange", route);

  // ---------- Guide: works signed in or out, needs no data ----------
  let guideFrom = null;
  function openGuide() {
    try { localStorage.setItem("ff:guide-seen", "1"); } catch {}
    if (!guideFrom) guideFrom = state.me?.member ? (state.view && state.view !== "guide" ? state.view : "today") : "auth";
    showOnly("view-guide");
    $("help-btn").setAttribute("aria-current", "page");
    for (const v of VIEWS) $("tab-" + v).setAttribute("aria-selected", "false");
    window.scrollTo({ top: 0 });
    animateIn(document.querySelector("#view-guide .guide"));
  }
  function closeGuide() {
    const back = guideFrom; guideFrom = null;
    $("help-btn").removeAttribute("aria-current");
    if (back === "auth" || !state.me?.member) { showOnly("view-auth"); return; }
    state.view = null;
    if (location.hash === "#" + back) route(); else location.hash = back;
  }
  $("help-btn").addEventListener("click", () => {
    if (!$("view-guide").hidden) return closeGuide();
    if (state.me?.member) { if (location.hash === "#guide") openGuide(); else location.hash = "guide"; }
    else openGuide();
  });
  $("auth-guide").addEventListener("click", openGuide);
  $("guide-back").addEventListener("click", closeGuide);

  // ---------- actions ----------
  function patchJob(u) {
    const merge = (arr) => arr && arr.forEach((x, i) => { if (x.job_id === u.job_id) arr[i] = { ...x, ...u }; });
    merge(state.home?.picks); merge(state.jobs); merge(state.apps);
  }
  const findJob = (id) => [...(state.home?.picks || []), ...(state.jobs || []), ...(state.apps || [])].find((j) => j.job_id === id);
  function rerender() { renderToday(); renderJobs(); renderApplied(); }
  async function act(btn, fn, ok) {
    busy(btn, true);
    try { await fn(); if (ok) toast(ok); }
    catch (e) { toast(errText(e)); }
    finally { busy(btn, false); }
  }
  async function setStatus(jobId, status, note, btn) {
    await act(btn, async () => {
      const u = await rpc("app_set_status", { p_job_id: jobId, p_status: status, p_note: note === undefined ? null : note });
      if (u) patchJob(u);
      state.apps = null;
      if (state.view === "applied") await loaders.applied();
      rerender();
      if (state.home) loaders.today().catch(() => {});
    }, "Marked " + (STATUS_LABEL[status] || status).toLowerCase());
  }

  // Skip: the card slides off and its space closes, while the server swaps in the next-best company.
  async function skipPick(card, pickId, btn) {
    busy(btn, true);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leave = async () => {
      if (!card || reduce || !card.animate) return;
      card.classList.add("leaving");
      await card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(-70px) rotate(-2deg) scale(.96)" }],
        { duration: 320, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }).finished;
      const h = card.getBoundingClientRect().height;
      card.style.overflow = "hidden";
      await card.animate([{ height: h + "px", marginBottom: "0px", paddingTop: getComputedStyle(card).paddingTop, paddingBottom: getComputedStyle(card).paddingBottom },
        { height: "0px", marginBottom: "-16px", paddingTop: "0px", paddingBottom: "0px" }],
        { duration: 280, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" }).finished;
    };
    try {
      const before = (state.home?.picks || []).filter((p) => !p.dismissed).length;
      // The animation and the server work run at the same time
      const [, fresh] = await Promise.all([leave(), rpc("app_dismiss_pick", { p_pick_id: pickId }).then(() => rpc("app_home"))]);
      state.home = fresh;
      try { localStorage.setItem("d5:home", JSON.stringify(fresh)); } catch {}
      renderToday();
      const after = (fresh.picks || []).filter((p) => !p.dismissed).length;
      toast(after >= before ? "Skipped. Here's a new one." : "Skipped. That's all the fresh picks for today.");
    } catch (e) {
      if (card) { card.getAnimations().forEach((a) => a.cancel()); card.classList.remove("leaving"); card.style.overflow = ""; }
      toast(errText(e));
      busy(btn, false);
    }
  }

  document.addEventListener("click", async (ev) => {
    const t = ev.target.closest("[data-act], .tab, #job-filter button, #jobs-mode button");
    if (!t) return;
    if (t.classList.contains("tab")) { location.hash = t.dataset.view; return; }
    if (t.closest("#job-filter")) {
      state.filter = t.dataset.f;
      for (const b of document.querySelectorAll("#job-filter button")) b.setAttribute("aria-pressed", b === t ? "true" : "false");
      return renderJobs();
    }
    if (t.closest("#jobs-mode")) {
      state.jobsMode = t.dataset.m;
      for (const b of document.querySelectorAll("#jobs-mode button")) b.setAttribute("aria-pressed", b === t ? "true" : "false");
      return renderJobs();
    }
    const row = t.closest("[data-job]"); const jobId = row ? Number(row.dataset.job) : null;
    switch (t.dataset.act) {
      case "status": {
        const j = findJob(jobId);
        if (j && j.status === t.dataset.status) return toast("Already " + STATUS_LABEL[j.status].toLowerCase() + ". Change it in the Tracker.");
        return setStatus(jobId, t.dataset.status, undefined, t);
      }
      case "skip":
        return skipPick(row, Number(t.dataset.pick), t);
      case "fav":
        return act(t, async () => {
          const fav = await rpc("app_toggle_favourite", { p_company_id: Number(t.dataset.company) });
          for (const arr of [state.home?.picks, state.jobs, state.apps]) (arr || []).forEach((x) => { if (x.company_id === Number(t.dataset.company)) x.favourite = !!fav; });
          rerender();
        }, null);
      case "save-note": {
        const j = findJob(jobId);
        return setStatus(jobId, j?.status || "saved", $("note-" + jobId).value, t);
      }
      case "info":
        return openJobDetails(jobId, t);
      case "close-dialog": {
        const dlg = $("job-dialog"); if (dlg.close) dlg.close(); else dlg.removeAttribute("open");
        return;
      }
      case "show-senior":
        state.showSenior = !state.showSenior;
        return renderJobs();
      case "use-years":
        return act(t, async () => {
          state.settings = await rpc("app_save_settings", { p: { ...settingsPayload(state.settings || {}), years_experience: Number(t.dataset.years) } });
          state.home = state.jobs = null;
          t.closest(".hint").textContent = `Your profile now says ${t.dataset.years} years of experience.`;
        }, "Experience updated");
      case "sector":
        state.sector = t.dataset.sector;
        return renderJobs();
      case "unfocus":
        state.focusJob = null; history.replaceState(null, "", "#jobs");
        return renderJobs();
      case "open-company":
        state.jobsMode = "jobs"; state.q = t.dataset.name; $("job-search").value = t.dataset.name;
        for (const b of document.querySelectorAll("#jobs-mode button")) b.setAttribute("aria-pressed", b.dataset.m === "jobs" ? "true" : "false");
        return renderJobs();
      case "revoke-invite":
        return act(t, async () => { await rpc("app_revoke_invite", { p_invite_id: Number(t.dataset.id) }); state.admin = await rpc("app_admin"); fillAdminLists(); }, "Invite cancelled");
      case "remove-member":
        if (t.dataset.confirm !== "1") { t.dataset.confirm = "1"; t.textContent = "Tap again to remove"; return; }
        return act(t, async () => { await rpc("app_remove_member", { p_user_id: t.dataset.id }); state.admin = await rpc("app_admin"); fillAdminLists(); }, "Access removed");
    }
  });
  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.dataset && t.dataset.act === "select-status") setStatus(Number(t.closest("[data-job]").dataset.job), t.value, undefined, t);
  });
  $("job-search").addEventListener("input", (ev) => { state.q = ev.target.value; renderJobs(); });
  $("job-dialog").addEventListener("click", (ev) => { if (ev.target.id === "job-dialog" && ev.target.close) ev.target.close(); });

  sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") showAuth(); });

  // Show the last saved Today screen instantly while fresh data loads
  try {
    const cached = JSON.parse(localStorage.getItem("d5:home") || "null");
    if (cached && cached.picks) state.home = cached;
  } catch {}

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  boot().catch((e) => showAuth(errText(e)));
})();
