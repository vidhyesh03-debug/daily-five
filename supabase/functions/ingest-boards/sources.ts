// Turn each careers system's job format into one common shape,
// and decide which jobs are relevant to at least one member (their city, or remote jobs open to them).

export type WorkMode = "remote" | "hybrid" | "onsite" | "unknown";
export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters";

export type NormJob = {
  external_id: string;
  title: string;
  location: string | null;
  url: string | null;
  posted_at: string | null;
  department: string | null;
  employment_type: string | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  description_text: string | null;
  work_mode: WorkMode;
  raw: Record<string, unknown>;
};

// Extra text used only for filtering (offices, secondary locations, country code)
type Candidate = { job: NormJob; extraLocations: string; workplace: string; country: string };

// ---------------- location filter (built from every member's settings) ----------------
export type LocationFilter = {
  city: RegExp | null;          // any member's city names
  wholeCountry: RegExp | null;  // a location that is just a country name, e.g. "India"
  region: RegExp | null;        // places a remote job must be open to (countries + remote regions)
  countryCodes: Set<string>;    // e.g. IN (Lever gives a country code)
};

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const anyWord = (words: string[]) => {
  const list = [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))];
  return list.length ? new RegExp("(?<![a-z0-9])(?:" + list.map(esc).join("|") + ")", "i") : null;
};

export function buildFilter(people: {
  city_names?: string[] | null; country_name?: string | null;
  country_code?: string | null; remote_regions?: string[] | null;
}[]): LocationFilter {
  const countries = people.map((p) => p.country_name ?? "").filter(Boolean);
  const list = [...new Set(countries.map((c) => c.trim().toLowerCase()).filter(Boolean))];
  return {
    city: anyWord(people.flatMap((p) => p.city_names ?? [])),
    wholeCountry: list.length ? new RegExp("^\\s*(?:" + list.map(esc).join("|") + ")\\s*$", "i") : null,
    region: anyWord([...countries, ...people.flatMap((p) => p.remote_regions ?? [])]),
    countryCodes: new Set(people.map((p) => (p.country_code ?? "").toUpperCase()).filter(Boolean)),
  };
}

const REMOTE = /remote|work from home|\bwfh\b|anywhere/i;
const HYBRID = /hybrid/i;
const ONSITE = /on-?site|in[- ]office/i;

export function isRelevant(c: Candidate, f: LocationFilter): boolean {
  const loc = c.job.location ?? "";
  if (f.city && (f.city.test(loc) || f.city.test(c.extraLocations))) return true;
  if (f.wholeCountry && f.wholeCountry.test(loc)) return true;
  const remoteish = REMOTE.test(loc) || REMOTE.test(c.workplace);
  return remoteish && (
    (f.region !== null && (f.region.test(loc) || f.region.test(c.extraLocations))) ||
    (c.country !== "" && f.countryCodes.has(c.country)));
}

export function workMode(workplace: string, location: string | null): WorkMode {
  for (const text of [workplace, location ?? ""]) {
    if (HYBRID.test(text)) return "hybrid";
    if (REMOTE.test(text)) return "remote";
    if (ONSITE.test(text)) return "onsite";
  }
  return "unknown";
}

// ---------------- HTML -> plain text ----------------
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");
}

export function htmlToText(html: string): string {
  return decodeEntities(
    decodeEntities(html) // Greenhouse double-escapes its HTML
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<li[^>]*>/gi, "\n• ")
      .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|li|ul|ol|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const isoFromMs = (v: unknown): string | null =>
  typeof v === "number" ? new Date(v).toISOString() : null;

// ---------------- per-source adapters ----------------
export function boardUrl(ats: Ats, slug: string): string {
  const s = encodeURIComponent(slug);
  switch (ats) {
    case "greenhouse": return `https://boards-api.greenhouse.io/v1/boards/${s}/jobs?content=true`;
    case "lever": return `https://api.lever.co/v0/postings/${s}?mode=json`;
    case "ashby": return `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true`;
    case "workable": return `https://apply.workable.com/api/v1/widget/accounts/${s}?details=true`;
    case "smartrecruiters": return `https://api.smartrecruiters.com/v1/companies/${s}/postings?limit=100`;
  }
}

// deno-lint-ignore no-explicit-any
type Any = any;

function fromGreenhouse(j: Any): Candidate {
  const { content, ...raw } = j; // keep raw minus the big HTML body
  const meta = ((j.metadata ?? []) as Any[])
    .filter((m) => /workplace|work type|remote|location type|arrangement/i.test(str(m?.name)))
    .map((m) => (Array.isArray(m.value) ? m.value.join(" ") : String(m.value ?? "")))
    .join(" ");
  const location = str(j.location?.name) || null;
  return {
    job: {
      external_id: String(j.id),
      title: str(j.title).trim(),
      location,
      url: str(j.absolute_url) || null,
      posted_at: str(j.first_published) || null,
      department: ((j.departments ?? []) as Any[]).map((d) => str(d?.name)).filter(Boolean).join(", ") || null,
      employment_type: null,
      salary_min: null, salary_max: null, salary_currency: null,
      description_text: content ? htmlToText(String(content)) : null,
      work_mode: workMode(meta, location),
      raw,
    },
    extraLocations: ((j.offices ?? []) as Any[]).map((o) => `${str(o?.name)} ${str(o?.location)}`).join(" "),
    workplace: meta,
    country: "",
  };
}

function fromLever(j: Any): Candidate {
  const { description, descriptionBody, lists, additional, ...raw } = j;
  const cats = j.categories ?? {};
  const location = str(cats.location) || null;
  const listsText = ((lists ?? []) as Any[])
    .map((l) => `${str(l?.text)}\n${htmlToText(str(l?.content))}`).join("\n\n");
  const desc = [str(j.descriptionPlain), listsText, str(j.additionalPlain)]
    .filter((s) => s.trim()).join("\n\n").trim();
  const workplace = str(j.workplaceType) === "unspecified" ? "" : str(j.workplaceType);
  return {
    job: {
      external_id: String(j.id),
      title: str(j.text).trim(),
      location,
      url: str(j.hostedUrl) || null,
      posted_at: isoFromMs(j.createdAt),
      department: [str(cats.department), str(cats.team)].filter(Boolean).join(" / ") || null,
      employment_type: str(cats.commitment) || null,
      salary_min: num(j.salaryRange?.min),
      salary_max: num(j.salaryRange?.max),
      salary_currency: str(j.salaryRange?.currency) || null,
      description_text: desc || null,
      work_mode: workMode(workplace, location),
      raw,
    },
    extraLocations: ((cats.allLocations ?? []) as unknown[]).map(str).join(" "),
    workplace,
    country: str(j.country).toUpperCase(),
  };
}

function fromAshby(j: Any): Candidate {
  const { descriptionHtml, descriptionPlain, ...raw } = j;
  const location = str(j.location) || null;
  const workplace = [str(j.workplaceType), j.isRemote === true ? "remote" : ""].join(" ").trim();
  const salary = ((j.compensation?.summaryComponents ?? []) as Any[])
    .find((c) => /salary/i.test(str(c?.compensationType)));
  const addr = j.address?.postalAddress ?? {};
  return {
    job: {
      external_id: String(j.id),
      title: str(j.title).trim(),
      location,
      url: str(j.jobUrl) || str(j.applyUrl) || null,
      posted_at: str(j.publishedAt) || null,
      department: [str(j.department), str(j.team)].filter(Boolean).join(" / ") || null,
      employment_type: str(j.employmentType) || null,
      salary_min: num(salary?.minValue),
      salary_max: num(salary?.maxValue),
      salary_currency: str(salary?.currencyCode) || null,
      description_text: str(descriptionPlain).trim() ||
        (descriptionHtml ? htmlToText(String(descriptionHtml)) : null),
      work_mode: workMode(workplace, location),
      raw,
    },
    extraLocations: [
      ...((j.secondaryLocations ?? []) as Any[]).map((s) => str(s?.location)),
      str(addr.addressLocality), str(addr.addressRegion), str(addr.addressCountry),
    ].join(" "),
    workplace,
    country: "", // Ashby gives a country name; it is matched through extraLocations
  };
}


// Workable's public widget feed (jobs come with their description)
function fromWorkable(j: Any): Candidate {
  const { description, requirements, benefits, ...raw } = j;
  const locs = ((j.locations ?? []) as Any[]);
  const where = [str(j.city), str(j.state), str(j.country)].filter(Boolean).join(", ");
  const location = where || null;
  const workplace = j.telecommuting === true ? "remote" : "";
  const text = [description, requirements, benefits].map((x) => (x ? htmlToText(String(x)) : "")).filter(Boolean).join("\n\n");
  return {
    job: {
      external_id: String(j.shortcode ?? j.code ?? j.id ?? ""),
      title: str(j.title).trim(),
      location,
      url: str(j.url) || str(j.shortlink) || str(j.application_url) || null,
      posted_at: str(j.published_on) || str(j.created_at) || null,
      department: str(j.department) || null,
      employment_type: str(j.employment_type) || null,
      salary_min: null, salary_max: null, salary_currency: null,
      description_text: text || null,
      work_mode: workMode(workplace, location),
      raw,
    },
    extraLocations: locs.map((l) => `${str(l?.city)} ${str(l?.region)} ${str(l?.country)}`).join(" "),
    workplace,
    country: str(j.country_code ?? locs[0]?.countryCode).toUpperCase(),
  };
}

// SmartRecruiters list entries have no description; the nightly job fetches it for relevant ones.
function fromSmartRecruiters(j: Any): Candidate {
  const loc = j.location ?? {};
  const where = [str(loc.city), str(loc.region), str(loc.country).toUpperCase()].filter(Boolean).join(", ");
  const location = str(loc.fullLocation) || where || null;
  const workplace = loc.remote === true ? "remote" : "";
  return {
    job: {
      external_id: String(j.id ?? j.uuid ?? ""),
      title: str(j.name).trim(),
      location,
      url: null, // filled in from the posting detail
      posted_at: str(j.releasedDate) || null,
      department: str(j.department?.label) || null,
      employment_type: str(j.typeOfEmployment?.label) || null,
      salary_min: null, salary_max: null, salary_currency: null,
      description_text: null,
      work_mode: workMode(workplace, location),
      raw: { ...j },
    },
    extraLocations: where,
    workplace,
    country: str(loc.country).toUpperCase(),
  };
}

export function smartRecruitersDetail(job: NormJob, d: Any): NormJob {
  const sec = d?.jobAd?.sections ?? {};
  const text = ["companyDescription", "jobDescription", "qualifications", "additionalInformation"]
    .map((k) => (sec[k]?.text ? `${str(sec[k]?.title)}\n${htmlToText(String(sec[k].text))}`.trim() : ""))
    .filter(Boolean).join("\n\n");
  return { ...job, description_text: text || job.description_text,
           url: str(d?.postingUrl) || str(d?.applyUrl) || job.url };
}

// Returns every job on the board and the relevant subset.
export function parseBoard(ats: Ats, body: Any, filter: LocationFilter): { total: number; relevant: NormJob[] } {
  let candidates: Candidate[];
  if (ats === "greenhouse") candidates = ((body?.jobs ?? []) as Any[]).map(fromGreenhouse);
  else if (ats === "lever") candidates = (Array.isArray(body) ? body : []).map(fromLever);
  else if (ats === "workable") candidates = ((body?.jobs ?? []) as Any[]).map(fromWorkable);
  else if (ats === "smartrecruiters") candidates = ((body?.content ?? []) as Any[]).map(fromSmartRecruiters);
  else {
    candidates = ((body?.jobs ?? []) as Any[])
      .filter((j) => j?.isListed !== false)
      .map(fromAshby);
  }
  return {
    total: candidates.length,
    relevant: candidates.filter((c) => c.job.title && c.job.external_id && isRelevant(c, filter)).map((c) => c.job),
  };
}
