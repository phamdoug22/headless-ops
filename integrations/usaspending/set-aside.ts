/**
 * The fed-set-aside-services lens. Small services firms that won small-business set-aside work in the
 * last year (USAspending, no key), matched to open SAM.gov bids under the simplified acquisition threshold.
 * The email names live bids, so with no SAM_API_KEY the whole lens skips before any call.
 */
import { env } from "../../src/env.ts";
import { makeSignal } from "../../src/signals.ts";
import type { PullContext, Signal } from "../../src/types.ts";
import { CONTRACT_TYPES, isoDay, pace, post, toAward, type Award } from "./api.ts";
import { cleanName, keyOf, type Seen } from "./recipients.ts";
import { fetchOpportunities, isServices, matchBids, openBids, type BidMatch, type Opportunity } from "./sam.ts";

export const SET_ASIDE_EVENT = "usaspending.firm.set-aside";
export const SET_ASIDE_CARD = "fed-set-aside-services";

/** FPDS set-aside codes for small-business programs: total and partial SB, 8(a), HUBZone, SDVOSB, WOSB, EDWOSB. */
export const SET_ASIDE_CODES = ["SBA", "SBP", "8A", "8AN", "HZC", "HZS", "SDVOSBC", "SDVOSBS", "WOSB", "WOSBSS", "EDWOSB", "EDWOSBSS"];

const DEFAULT_EXCLUDE = "UNIVERSITY|COLLEGE|SCHOOL OF|RESEARCH FOUNDATION|REGENTS|\\bJV\\d*\\b|JOINT VENTURE";
const FIELDS = [
  "Award ID", "Recipient Name", "Recipient UEI", "Recipient Location", "Base Obligation Date", "Start Date", "End Date",
  "Award Amount", "Awarding Agency", "Awarding Sub Agency", "NAICS", "PSC", "Description", "generated_internal_id", "recipient_id",
];

export const NO_KEY_LOG =
  "[usaspending set-aside] SAM_API_KEY is not set, so the fed-set-aside-services lens is skipped. " +
  "Get a free public key at sam.gov (Account Details, API Key) and add SAM_API_KEY to .env.";

const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? (v as string[]) : fallback);
const o = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Set-aside contract awards to small businesses, signed in [start, end], newest first. */
export async function setAsideAwards(start: string, end: string, naics: string[], minAmount: number, maxAmount: number, maxPages: number): Promise<Award[]> {
  const out: Award[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await post<{ results: Array<Record<string, unknown>>; page_metadata?: { hasNext?: boolean } }>("/search/spending_by_award/", {
      filters: {
        award_type_codes: CONTRACT_TYPES,
        time_period: [{ start_date: start, end_date: end, date_type: "date_signed" }],
        recipient_type_names: ["small_business"],
        set_aside_type_codes: SET_ASIDE_CODES,
        ...(naics.length ? { naics_codes: { require: naics } } : {}),
        award_amounts: [{ lower_bound: minAmount, upper_bound: maxAmount }],
      },
      fields: FIELDS,
      limit: 100,
      page,
      sort: "Base Obligation Date",
      order: "desc",
    });
    out.push(...res.results.map((r) => toAward(r, "")));
    if (!res.page_metadata?.hasNext) break;
  }
  return out;
}

export interface Firm {
  key: string;
  awards: Award[];
  latest: Award;
}

/** One firm per recipient, services awards only, never DLA. The latest award leads. */
export function groupFirms(awards: Award[], excludeAgencies: RegExp): Firm[] {
  const byKey = new Map<string, Award[]>();
  for (const a of awards) {
    if (!isServices(a) || excludeAgencies.test(`${a.agency ?? ""} ${a.subAgency ?? ""}`)) continue;
    const k = keyOf(a.uei, a.name);
    const l = byKey.get(k) ?? [];
    if (!l.some((x) => x.generatedId === a.generatedId)) l.push(a);
    byKey.set(k, l);
  }
  return [...byKey].map(([key, l]) => ({ key, awards: l, latest: [...l].sort((a, b) => b.signedOn.localeCompare(a.signedOn))[0]! }));
}

export function scoreFirm(f: Firm, bids: BidMatch[], now: Date, homeState?: string): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const add = (pts: number, why: string) => {
    score += pts;
    reasons.push(`${why} (${pts >= 0 ? "+" : ""}${pts})`);
  };
  const n = f.awards.length;
  if (n <= 3) add(20, `${n} set-aside award${n === 1 ? "" : "s"} in the window: small and still growing`);
  else if (n <= 8) add(10, `${n} set-aside awards in the window`);
  const days = Math.round((now.getTime() - Date.parse(`${f.latest.signedOn}T00:00:00Z`)) / 86_400_000);
  if (days <= 90) add(10, "won one in the last 90 days");
  add(Math.min(bids.length, 3) * 10, `${bids.length} open bid${bids.length === 1 ? "" : "s"} that fit`);
  const st = f.latest.state;
  if (st && bids.some((b) => b.place?.endsWith(st))) add(10, "a bid in their state");
  if (homeState && f.latest.state === homeState) add(5, `based in ${homeState}`);
  return { score, reasons };
}

/** Cached open notices, refetched after `cacheHours`. */
async function opportunities(key: string, sam: Record<string, unknown>, state: Record<string, unknown>, now: Date): Promise<Opportunity[]> {
  const cache = o(state.samCache) as { fetchedAt?: string; opportunities?: Opportunity[] };
  const cacheHours = Number(sam.cache_hours ?? 20);
  if (cache.fetchedAt && cache.opportunities && now.getTime() - Date.parse(cache.fetchedAt) < cacheHours * 3_600_000) return cache.opportunities;
  const got = await fetchOpportunities(
    key,
    { postedDays: Number(sam.posted_days ?? 30), ptypes: list(sam.ptypes, ["o", "k"]), maxRequests: Number(sam.max_requests ?? 4) },
    now,
  );
  if (got.note) console.warn(`[usaspending set-aside] SAM.gov: ${got.note}; some open bids may be missing`);
  state.samCache = { fetchedAt: now.toISOString(), requests: got.requests, opportunities: got.opportunities };
  return got.opportunities;
}

export async function pullSetAside(ctx: PullContext, now = new Date()): Promise<Signal[]> {
  const s = o(ctx.settings.set_aside);
  const key = env("SAM_API_KEY");
  if (!key) {
    console.log(NO_KEY_LOG);
    ctx.state.setAsideLastRun = { at: now.toISOString(), skipped: "SAM_API_KEY is not set" };
    return [];
  }
  const sam = o(s.sam);
  const lookbackDays = Number(s.lookback_days ?? 365);
  const naics = list(s.naics_prefixes, ["561", "541", "811"]);
  const exclude = new RegExp(String(s.exclude_names ?? DEFAULT_EXCLUDE), "i");
  const excludeAgencies = new RegExp(String(s.exclude_agencies ?? "DEFENSE LOGISTICS"), "i");
  const maxWindowAwards = Number(s.max_window_awards ?? 15);
  const maxFirms = Number(s.max_firms ?? 100);
  const bidsPerFirm = Number(sam.bids_per_firm ?? 3);
  const homeState = typeof s.home_state === "string" ? s.home_state : undefined;
  pace(Number(ctx.settings.min_interval_ms ?? 2000));

  let open: Opportunity[];
  try {
    open = openBids(await opportunities(key, sam, ctx.state, now), now, {
      minDaysLeft: Number(sam.min_days_left ?? 5),
      maxValue: Number(sam.max_value ?? 350_000),
      excludeAgencies,
      setAsideOnly: sam.set_aside_only !== false,
    });
  } catch (err) {
    console.warn(`[usaspending set-aside] SAM.gov fetch failed, lens skipped: ${err instanceof Error ? err.message : err}`);
    ctx.state.setAsideLastRun = { at: now.toISOString(), skipped: "SAM.gov fetch failed" };
    return [];
  }
  if (!open.length) {
    console.log("[usaspending set-aside] no open SAM.gov bids passed the filters; nothing to match");
    ctx.state.setAsideLastRun = { at: now.toISOString(), openBids: 0, emitted: 0 };
    return [];
  }

  const end = isoDay(now);
  const start = isoDay(new Date(now.getTime() - lookbackDays * 86_400_000));
  const awards = await setAsideAwards(start, end, naics, Number(s.min_award ?? 10_000), Number(s.max_award ?? 2_000_000), Number(s.max_pages ?? 10));

  const seen = ((ctx.state.setAsideSeen ??= {}) as Record<string, Seen>);
  const seenNames = ((ctx.state.setAsideSeenNames ??= {}) as Record<string, string>);
  const firms = groupFirms(awards, excludeAgencies)
    .filter((f) => !seen[f.key] && !seenNames[cleanName(f.latest.name)])
    .filter((f) => !exclude.test(f.latest.name) && f.awards.length <= maxWindowAwards)
    .slice(0, maxFirms);

  const signals: Signal[] = [];
  for (const f of firms) {
    const a = f.latest;
    const profile = { naics: [...new Set(f.awards.map((x) => x.naics).filter((x): x is string => !!x))], psc: [...new Set(f.awards.map((x) => x.psc).filter((x): x is string => !!x))], state: a.state };
    const bids = matchBids(profile, open, bidsPerFirm, sam.require_place !== false);
    // No fit today: left unseen, so a later run with new bids can try again.
    if (!bids.length) continue;
    const { score, reasons } = scoreFirm(f, bids, now, homeState);
    seen[f.key] = { name: a.name, at: now.toISOString(), why: `scored ${score}` };
    seenNames[cleanName(a.name)] = f.key;
    signals.push(
      makeSignal("usaspending", SET_ASIDE_EVENT, { company: a.name, url: a.url }, {
        uei: a.uei,
        name: a.name,
        location: [a.city, a.state].filter(Boolean).join(", "),
        city: a.city,
        state: a.state,
        naics: a.naics,
        naicsDescription: a.naicsDescription,
        psc: a.psc,
        naicsAll: profile.naics,
        pscAll: profile.psc,
        agency: a.agency,
        subAgency: a.subAgency,
        amount: a.amount,
        signedOn: a.signedOn,
        awardId: a.awardId,
        awardUrl: a.url,
        description: a.description,
        windowAwards: f.awards.length,
        bids,
        score,
        reasons,
        card: SET_ASIDE_CARD,
      }, a.signedOn ? `${a.signedOn}T00:00:00Z` : undefined),
    );
  }
  ctx.state.setAsideLastRun = { at: now.toISOString(), window: [start, end], awards: awards.length, firms: firms.length, openBids: open.length, emitted: signals.length };
  console.log(`[usaspending set-aside] ${open.length} open bids, ${firms.length} new firms, ${signals.length} with a fit`);
  return signals.sort((x, y) => Number(y.payload.score) - Number(x.payload.score));
}
