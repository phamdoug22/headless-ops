/**
 * Held-money lens: older cost-plus contracts whose fee can be held until the firm files and closes out.
 * FAR 52.216-8 and 52.216-10 let the contracting officer keep a fee reserve (up to 15% of the fee or $100,000,
 * whichever is less) and release 75% of it after an adequate final indirect cost rate proposal for the year
 * the contract ends. Deterministic, no LLM. Every point has a reason a person can check.
 */

import type { Tier } from "./score.ts";

export const HELD_CARD = "held-money";

export interface HeldFacts {
  pricing: string;
  /** Period of performance start, YYYY-MM-DD. */
  startDate?: string;
  /** Period of performance current end, YYYY-MM-DD. */
  endDate?: string;
  /** Contracts signed since FY2021, all of them. Null when the lookup was skipped. */
  contractsSinceFy2021: number | null;
  amount: number;
  agency?: string;
  /** Fee-bearing cost-plus awards this recipient has in the lens window. */
  windowAwards: number;
}

export interface MinTier {
  min: number;
  points: number;
}

export interface HeldWeights {
  /** Period of performance has ended: the closeout filing is due or overdue. */
  ended: number;
  /** Ended within this many days: the completion-year filing is the one that frees the fee. */
  ended_recent_days: number;
  ended_recent: number;
  /** Years since the start. Highest matching tier wins. */
  start_age_years: MinTier[];
  prior_contracts: Tier[];
  too_many_contracts: number;
  /** Award amount, a stand-in for the fee base. Highest matching tier wins. Tops out at $2M: bigger awards mean bigger firms, not better leads. */
  fee_base: MinTier[];
  target_agency: number;
  target_agencies: string[];
  more_cost_plus: number;
}

export const DEFAULT_HELD_WEIGHTS: HeldWeights = {
  ended: 30,
  ended_recent_days: 1095,
  ended_recent: 10,
  start_age_years: [
    { min: 4, points: 10 },
    { min: 3, points: 7 },
    { min: 2, points: 4 },
  ],
  prior_contracts: [
    { max: 3, points: 20 },
    { max: 10, points: 10 },
    { max: 27, points: 0 },
  ],
  too_many_contracts: -50,
  fee_base: [
    { min: 2_000_000, points: 20 },
    { min: 1_000_000, points: 15 },
    { min: 500_000, points: 10 },
    { min: 250_000, points: 5 },
  ],
  target_agency: 5,
  target_agencies: ["Department of Defense", "National Aeronautics and Space Administration"],
  more_cost_plus: 5,
};

export interface HeldScore {
  score: number;
  reasons: string[];
  card: typeof HELD_CARD;
  ended: boolean;
  disqualified?: string;
}

export function heldWeightsFrom(raw: unknown): HeldWeights {
  const o = raw && typeof raw === "object" ? (raw as Partial<HeldWeights>) : {};
  return { ...DEFAULT_HELD_WEIGHTS, ...o };
}

const DAY = 86_400_000;
const days = (from: string, to: Date) => Math.floor((to.getTime() - Date.parse(`${from}T00:00:00Z`)) / DAY);
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export function isEnded(endDate: string | undefined, now: Date): boolean {
  return !!endDate && days(endDate, now) > 0;
}

export function scoreHeld(f: HeldFacts, now: Date, w: HeldWeights = DEFAULT_HELD_WEIGHTS): HeldScore {
  const reasons: string[] = [];
  let total = 0;
  const add = (points: number, why: string) => {
    if (!points) return;
    total += points;
    reasons.push(`${why} (${points > 0 ? "+" : ""}${points})`);
  };

  const ended = isEnded(f.endDate, now);
  if (ended) {
    add(w.ended, `ended ${monthYear(f.endDate!)}`);
    if (days(f.endDate!, now) <= w.ended_recent_days) add(w.ended_recent, `ended in the last ${Math.round(w.ended_recent_days / 365)} years`);
  }

  if (f.startDate) {
    const years = days(f.startDate, now) / 365.25;
    const tier = [...w.start_age_years].sort((a, b) => b.min - a.min).find((t) => years >= t.min);
    if (tier) add(tier.points, `started ${monthYear(f.startDate)}, ${Math.floor(years)}+ years ago`);
  }

  let disqualified: string | undefined;
  if (f.contractsSinceFy2021 !== null) {
    const n = f.contractsSinceFy2021;
    const tier = w.prior_contracts.find((t) => n <= t.max);
    const label = `${n} contract${n === 1 ? "" : "s"} since FY2021`;
    if (tier) add(tier.points, label);
    else {
      add(w.too_many_contracts, label);
      disqualified = `more than ${w.prior_contracts.at(-1)?.max ?? 0} contracts since FY2021`;
    }
  }

  const fee = [...w.fee_base].sort((a, b) => b.min - a.min).find((t) => f.amount >= t.min);
  if (fee) add(fee.points, `award ${money(f.amount)}`);

  if (f.agency && w.target_agencies.includes(f.agency)) add(w.target_agency, f.agency === "Department of Defense" ? "DoD award" : `${f.agency} award`);
  if (f.windowAwards > 1) add(w.more_cost_plus, `${f.windowAwards} cost-plus awards since the window start`);

  return { score: total, reasons, card: HELD_CARD, ended, ...(disqualified ? { disqualified } : {}) };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthYear(day: string): string {
  const [y, m] = day.split("-");
  return `${MONTHS[Number(m) - 1] ?? ""} ${y}`.trim();
}

const SUB_AGENCY: Record<string, string> = {
  "Department of the Navy": "Navy",
  "Department of the Army": "Army",
  "Department of the Air Force": "Air Force",
  "Defense Advanced Research Projects Agency": "DARPA",
  "Missile Defense Agency": "Missile Defense Agency",
  "Defense Logistics Agency": "DLA",
  "Defense Health Agency": "Defense Health Agency",
  "Defense Threat Reduction Agency": "DTRA",
  "U.S. Special Operations Command": "SOCOM",
  "Defense Information Systems Agency": "DISA",
  "National Institutes of Health": "NIH",
  "Centers for Disease Control and Prevention": "CDC",
  "Food and Drug Administration": "FDA",
  "Federal Aviation Administration": "FAA",
  "National Oceanic and Atmospheric Administration": "NOAA",
  "National Institute of Standards and Technology": "NIST",
};

const AGENCY: Record<string, string> = {
  "Department of Defense": "DoD",
  "National Aeronautics and Space Administration": "NASA",
  "Department of Energy": "Energy Department",
  "Department of Homeland Security": "DHS",
  "Department of Health and Human Services": "HHS",
  "Department of Transportation": "DOT",
  "Department of Veterans Affairs": "VA",
  "Environmental Protection Agency": "EPA",
  "Department of State": "State Department",
  "Department of Commerce": "Commerce",
  "Department of Agriculture": "USDA",
  "Department of the Interior": "Interior",
  "Department of Justice": "DOJ",
  "National Science Foundation": "NSF",
  "Agency for International Development": "USAID",
  "Department of the Treasury": "Treasury",
  "Department of Education": "Education Department",
  "Department of Labor": "Labor Department",
  "Department of Housing and Urban Development": "HUD",
  "General Services Administration": "GSA",
  "Nuclear Regulatory Commission": "NRC",
};

export function agencyShort(agency?: string, subAgency?: string): string {
  return (subAgency && SUB_AGENCY[subAgency]) || (agency && AGENCY[agency]) || "Federal";
}

const KIND: Record<string, string> = { U: "cost-plus", R: "cost-plus award fee", V: "cost-plus incentive fee" };

/** One plain line for outreach. "Can be held", never "is held": we cannot see their contract. */
export function heldHook(a: { agency?: string; subAgency?: string; pricing: string; startDate?: string; endDate?: string }, now: Date): string {
  const who = `${agencyShort(a.agency, a.subAgency)} ${KIND[a.pricing] ?? "cost-plus"} contract`;
  if (isEnded(a.endDate, now)) return `${who} ended ${monthYear(a.endDate!)}. Fee may be held until closeout.`;
  const since = a.startDate ? ` running since ${monthYear(a.startDate)}` : "";
  return `${who}${since}. Part of the fee can be held until you file and close out.`;
}
