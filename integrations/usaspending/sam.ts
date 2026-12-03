/**
 * Open bids from the SAM.gov Get Opportunities API (public, free key). The key goes in a header so it
 * never lands in a URL, a log line or an error. A personal key allows few calls a day, so a run makes a
 * handful of requests at most and caches the result.
 */
import { str, obj } from "../../src/http.ts";

export const SAM_API = "https://api.sam.gov/opportunities/v2/search";

export interface Opportunity {
  noticeId: string;
  title: string;
  solicitationNumber?: string;
  agency: string;
  type?: string;
  setAside?: string;
  setAsideCode?: string;
  postedDate?: string;
  /** Response deadline, ISO, as SAM gives it. */
  dueAt?: string;
  naics?: string;
  psc?: string;
  state?: string;
  city?: string;
  url: string;
  active: boolean;
  /** Only known when the notice states it. SAM has no estimate field for open notices. */
  value?: number;
}

/** "VETERANS AFFAIRS, DEPARTMENT OF" -> "Department of Veterans Affairs", in plain case. */
export function plainAgency(path: string | undefined): string {
  const parts = (path ?? "").split(".").map((p) => p.trim()).filter(Boolean);
  const raw = parts[1] ?? parts[0] ?? "";
  const flipped = raw.replace(/^(.*), (DEPARTMENT|DEPT) OF( THE)?$/i, "Department of $1");
  return flipped
    .toLowerCase()
    .replace(/\b([a-z])/g, (c) => c.toUpperCase())
    .replace(/\b(Of|The|And|For|In|On)\b/g, (w) => w.toLowerCase())
    .replace(/^./, (c) => c.toUpperCase());
}

export function toOpportunity(r: Record<string, unknown>): Opportunity {
  const place = obj(r.placeOfPerformance);
  const award = obj(r.award);
  const amount = Number(award.amount);
  return {
    noticeId: str(r.noticeId) ?? "",
    title: str(r.title) ?? "(untitled)",
    solicitationNumber: str(r.solicitationNumber),
    agency: plainAgency(str(r.fullParentPathName) ?? str(r.department)),
    type: str(r.type),
    setAside: str(r.typeOfSetAsideDescription),
    setAsideCode: str(r.typeOfSetAside),
    postedDate: str(r.postedDate),
    dueAt: str(r.responseDeadLine),
    naics: str(r.naicsCode),
    psc: str(r.classificationCode),
    state: str(obj(place.state).code),
    city: str(obj(place.city).name),
    url: str(r.uiLink) ?? `https://sam.gov/opp/${str(r.noticeId) ?? ""}/view`,
    active: str(r.active) !== "No",
    value: Number.isFinite(amount) && amount > 0 ? amount : undefined,
  };
}

/** SAM wants MM/dd/yyyy. */
export function samDate(d: Date): string {
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getUTCFullYear()}`;
}

export interface FetchOptions {
  postedDays: number;
  ptypes: string[];
  maxRequests: number;
  limit?: number;
}

/**
 * Notices posted in the last `postedDays`, one notice type at a time, paged until `maxRequests` is spent.
 * Returns what it got plus a note when it stopped early.
 */
export async function fetchOpportunities(key: string, o: FetchOptions, now = new Date()): Promise<{ opportunities: Opportunity[]; requests: number; note?: string }> {
  const limit = o.limit ?? 1000;
  const from = samDate(new Date(now.getTime() - o.postedDays * 86_400_000));
  const to = samDate(now);
  const out: Opportunity[] = [];
  let requests = 0;
  for (const ptype of o.ptypes) {
    for (let offset = 0; ; offset += limit) {
      if (requests >= o.maxRequests) return { opportunities: out, requests, note: `stopped at ${o.maxRequests} requests` };
      const qs = new URLSearchParams({ postedFrom: from, postedTo: to, ptype, limit: String(limit), offset: String(offset) });
      requests++;
      const res = await fetch(`${SAM_API}?${qs}`, { headers: { "X-Api-Key": key, accept: "application/json", "user-agent": "headless-ops/0.1 (sam.gov opportunities)" } });
      const text = await res.text();
      // No URL and no headers in the message, so the key cannot leak through it.
      if (!res.ok) throw new Error(`SAM.gov opportunities -> ${res.status}: ${text.slice(0, 200).replace(key, "[key]")}`);
      const body = JSON.parse(text) as { totalRecords?: number; opportunitiesData?: Array<Record<string, unknown>> };
      const page = (body.opportunitiesData ?? []).map(toOpportunity);
      out.push(...page);
      if (page.length < limit || offset + limit >= Number(body.totalRecords ?? 0)) break;
    }
  }
  return { opportunities: out, requests };
}

export interface BidFilter {
  minDaysLeft: number;
  maxValue: number;
  excludeAgencies: RegExp;
  setAsideOnly: boolean;
}

/** Product PSCs are numeric; services start with a letter. Without a PSC, manufacturing and wholesale NAICS mean goods. */
export function isServices(o: { psc?: string; naics?: string }): boolean {
  if (o.psc) return /^[A-Z]/i.test(o.psc);
  return !!o.naics && !/^(3|42)/.test(o.naics);
}

const NO_SET_ASIDE = /^(NONE|)$/i;

/** Open, services, small-business set-aside, under the value cap when a value is stated, with time left to prepare. */
export function openBids(opps: Opportunity[], now: Date, f: BidFilter): Opportunity[] {
  const seen = new Set<string>();
  return opps.filter((o) => {
    if (!o.noticeId || seen.has(o.noticeId)) return false;
    seen.add(o.noticeId);
    if (!o.active || !o.dueAt) return false;
    const due = Date.parse(o.dueAt);
    if (!Number.isFinite(due) || due - now.getTime() < f.minDaysLeft * 86_400_000) return false;
    if (!isServices(o)) return false;
    if (f.excludeAgencies.test(o.agency)) return false;
    if (f.setAsideOnly && NO_SET_ASIDE.test(o.setAsideCode ?? "")) return false;
    if (o.value !== undefined && o.value > f.maxValue) return false;
    return true;
  });
}

export interface FirmProfile {
  naics: string[];
  psc: string[];
  state?: string;
}

export interface BidMatch {
  title: string;
  agency: string;
  dueDate: string;
  solicitationNumber?: string;
  setAside?: string;
  place?: string;
  url: string;
  why: string;
  score: number;
}

/**
 * Up to `n` bids that fit the firm's past work. A bid needs the same 4-digit NAICS or the same PSC family
 * (first two characters). With `requirePlace`, it must also be in the firm's state or name no place.
 */
export function matchBids(firm: FirmProfile, bids: Opportunity[], n: number, requirePlace = true): BidMatch[] {
  const out: BidMatch[] = [];
  for (const b of bids) {
    const why: string[] = [];
    let score = 0;
    if (b.naics && firm.naics.includes(b.naics)) {
      score += 3;
      why.push(`same NAICS ${b.naics}`);
    } else if (b.naics && firm.naics.some((x) => x.slice(0, 4) === b.naics!.slice(0, 4))) {
      score += 2;
      why.push(`close NAICS ${b.naics}`);
    }
    if (b.psc && firm.psc.some((p) => p.slice(0, 2) === b.psc!.slice(0, 2))) {
      score += 1;
      why.push(`same kind of work (PSC ${b.psc})`);
    }
    if (score === 0) continue;
    if (b.state && firm.state && b.state === firm.state) {
      score += 2;
      why.push(`in ${b.state}`);
    } else if (!b.state) {
      score += 1;
      why.push("no place named");
    } else if (requirePlace) continue;
    out.push({
      title: b.title,
      agency: b.agency,
      dueDate: (b.dueAt ?? "").slice(0, 10),
      solicitationNumber: b.solicitationNumber,
      setAside: b.setAside,
      place: [b.city, b.state].filter(Boolean).join(", ") || undefined,
      url: b.url,
      why: why.join(", "),
      score,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.dueDate.localeCompare(b.dueDate)).slice(0, n);
}
