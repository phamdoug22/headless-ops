import { fetchJson, obj, str } from "../../src/http.ts";

export const API = "https://api.usaspending.gov/api/v2";
export const CONTRACT_TYPES = ["A", "B", "C", "D"];

/** FPDS "type of contract pricing" codes we sell to. Fixed-price codes (J, K, L, M, A, B) are left out on purpose. */
export const PRICING: Record<string, string> = {
  R: "cost plus award fee",
  S: "cost no fee",
  T: "cost sharing",
  U: "cost plus fixed fee",
  V: "cost plus incentive fee",
  Y: "time and materials",
  Z: "labor hours",
};
export const TM_CODES = new Set(["Y", "Z"]);

/** One contract award, trimmed to what scoring and the skill need. */
export interface Award {
  awardId: string;
  generatedId: string;
  url: string;
  uei?: string;
  name: string;
  city?: string;
  state?: string;
  signedOn: string;
  startDate?: string;
  /** Period of performance end (current). */
  endDate?: string;
  amount: number;
  agency?: string;
  subAgency?: string;
  awardType?: string;
  naics?: string;
  naicsDescription?: string;
  psc?: string;
  description: string;
  pricing: string;
  /** USAspending recipient hash, used to look up the recipient's parent. */
  recipientId?: string;
}

const FIELDS = [
  "Award ID",
  "Recipient Name",
  "Recipient UEI",
  "Recipient Location",
  "Base Obligation Date",
  "Start Date",
  "End Date",
  "Award Amount",
  "Awarding Agency",
  "Awarding Sub Agency",
  "Contract Award Type",
  "NAICS",
  "PSC",
  "Description",
  "generated_internal_id",
  "recipient_id",
];

const HEADERS = { "content-type": "application/json", "user-agent": "headless-ops/0.1 (usaspending pull)" };

let gapMs = 0;
let nextAt = 0;

/** Space requests at least `ms` apart across the whole pull. The API drops clients that burst. */
export function pace(ms: number): void {
  gapMs = ms;
}

async function waitTurn(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextAt);
  nextAt = at + gapMs;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/** POST with a few retries; the API drops connections and returns 5xx under load now and then. */
export async function post<T>(path: string, body: unknown, tries = 4): Promise<T> {
  return request<T>(path, { method: "POST", headers: HEADERS, body: JSON.stringify(body) }, tries);
}

export async function get<T>(path: string, tries = 4): Promise<T> {
  return request<T>(path, { method: "GET", headers: HEADERS }, tries);
}

async function request<T>(path: string, init: RequestInit, tries: number): Promise<T> {
  for (let i = 1; ; i++) {
    await waitTurn();
    try {
      return await fetchJson<T>(`${API}${path}`, init);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (i >= tries || !/-> (5\d\d|429)|fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(msg)) throw err;
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}

export function toAward(r: Record<string, unknown>, pricing: string): Award {
  const loc = obj(r["Recipient Location"]);
  const naics = obj(r.NAICS);
  const psc = obj(r.PSC);
  const gid = str(r.generated_internal_id) ?? "";
  return {
    awardId: str(r["Award ID"]) ?? gid,
    generatedId: gid,
    url: `https://www.usaspending.gov/award/${gid}`,
    uei: str(r["Recipient UEI"]),
    name: str(r["Recipient Name"]) ?? "(unknown)",
    city: str(loc.city_name),
    state: str(loc.state_code),
    signedOn: str(r["Base Obligation Date"]) ?? str(r["Start Date"]) ?? "",
    startDate: str(r["Start Date"]),
    endDate: str(r["End Date"]),
    amount: Number(r["Award Amount"] ?? 0),
    agency: str(r["Awarding Agency"]),
    subAgency: str(r["Awarding Sub Agency"]),
    awardType: str(r["Contract Award Type"]),
    naics: str(naics.code),
    naicsDescription: str(naics.description),
    psc: str(psc.code),
    description: str(r.Description) ?? "",
    pricing,
    recipientId: str(r.recipient_id),
  };
}

/** New contract awards to small businesses with one pricing code, signed in [start, end], worth at least `minAmount`. */
export async function newAwards(code: string, start: string, end: string, maxPages: number, minAmount = 0): Promise<Award[]> {
  return searchAwards(code, start, end, maxPages, minAmount, "new_awards_only", "Base Obligation Date");
}

/** Contract awards to small businesses with one pricing code, first signed in [start, end], biggest first. */
export async function signedAwards(code: string, start: string, end: string, maxPages: number, minAmount = 0): Promise<Award[]> {
  return searchAwards(code, start, end, maxPages, minAmount, "date_signed", "Award Amount");
}

async function searchAwards(code: string, start: string, end: string, maxPages: number, minAmount: number, dateType: string, sort: string): Promise<Award[]> {
  return search({ contract_pricing_type_codes: [code] }, code, start, end, maxPages, minAmount, 0, dateType, sort);
}

/** New contract awards to small businesses in these NAICS codes (2, 4 or 6 digits), any pricing, biggest first. */
export async function naicsAwards(naics: string[], start: string, end: string, maxPages: number, minAmount = 0, maxAmount = 0): Promise<Award[]> {
  return search({ naics_codes: { require: naics } }, "", start, end, maxPages, minAmount, maxAmount, "new_awards_only", "Award Amount");
}

async function search(
  extra: Record<string, unknown>,
  pricing: string,
  start: string,
  end: string,
  maxPages: number,
  minAmount: number,
  maxAmount: number,
  dateType: string,
  sort: string,
): Promise<Award[]> {
  const out: Award[] = [];
  const amounts = minAmount > 0 || maxAmount > 0 ? { award_amounts: [{ ...(minAmount > 0 ? { lower_bound: minAmount } : {}), ...(maxAmount > 0 ? { upper_bound: maxAmount } : {}) }] } : {};
  for (let page = 1; page <= maxPages; page++) {
    const res = await post<{ results: Array<Record<string, unknown>>; page_metadata?: { hasNext?: boolean } }>("/search/spending_by_award/", {
      filters: {
        award_type_codes: CONTRACT_TYPES,
        time_period: [{ start_date: start, end_date: end, date_type: dateType }],
        recipient_type_names: ["small_business"],
        ...extra,
        ...amounts,
      },
      fields: FIELDS,
      limit: 100,
      page,
      sort,
      order: "desc",
    });
    out.push(...res.results.map((r) => toAward(r, pricing)));
    if (!res.page_metadata?.hasNext) break;
  }
  return out;
}

/** Contract obligations for this UEI by federal fiscal quarter, oldest first. FY Q1 is October to December. */
export async function obligationsByQuarter(uei: string, start: string, end: string): Promise<Array<{ fy: number; q: number; amount: number }>> {
  const res = await post<{ results: Array<{ aggregated_amount?: number; time_period?: { fiscal_year?: string; quarter?: string } }> }>("/search/spending_over_time/", {
    group: "quarter",
    filters: { recipient_search_text: [uei], award_type_codes: CONTRACT_TYPES, time_period: [{ start_date: start, end_date: end }] },
  });
  return res.results
    .map((r) => ({ fy: Number(r.time_period?.fiscal_year), q: Number(r.time_period?.quarter), amount: Number(r.aggregated_amount ?? 0) }))
    .filter((r) => r.fy && r.q)
    .sort((a, b) => a.fy - b.fy || a.q - b.q);
}

/** The federal fiscal quarter a day falls in. */
export function fiscalQuarter(day: Date): { fy: number; q: number } {
  const m = day.getUTCMonth();
  const y = day.getUTCFullYear();
  return m >= 9 ? { fy: y + 1, q: 1 } : { fy: y, q: Math.floor(m / 3) + 2 };
}

/** First day of a fiscal quarter, as YYYY-MM-DD. */
export function quarterStart(fy: number, q: number): string {
  const month = (q - 1) * 3 + 9; // 0-based: Q1 starts in October of the year before
  const year = month >= 12 ? fy : fy - 1;
  return `${year}-${String((month % 12) + 1).padStart(2, "0")}-01`;
}

/** Add `n` quarters to a fiscal quarter (n may be negative). */
export function shiftQuarter(fy: number, q: number, n: number): { fy: number; q: number } {
  const i = fy * 4 + (q - 1) + n;
  return { fy: Math.floor(i / 4), q: (i % 4) + 1 };
}

/** The recipient's parent UEIs from its USAspending profile. A UEI other than its own means it belongs to a larger family of companies. */
export async function parentUeis(recipientId: string): Promise<string[]> {
  const res = await get<{ parent_uei?: string | null; parents?: Array<{ parent_uei?: string | null }> }>(`/recipient/${encodeURIComponent(recipientId)}/`);
  const all = [res.parent_uei, ...(res.parents ?? []).map((p) => p.parent_uei)].filter((u): u is string => !!u).map((u) => u.toUpperCase());
  return [...new Set(all)];
}

/** Contracts signed by this UEI in [start, end], optionally only with the given pricing codes. */
export async function countContracts(uei: string, start: string, end: string, pricing?: string[]): Promise<number> {
  if (end < start) return 0;
  const filters: Record<string, unknown> = {
    recipient_search_text: [uei],
    award_type_codes: CONTRACT_TYPES,
    time_period: [{ start_date: start, end_date: end, date_type: "date_signed" }],
  };
  if (pricing) filters.contract_pricing_type_codes = pricing;
  const res = await post<{ results: { contracts?: number } }>("/search/spending_by_award_count/", { filters });
  return Number(res.results.contracts ?? 0);
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function dayBefore(day: string): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000));
}
