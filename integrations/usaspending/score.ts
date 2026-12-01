/**
 * Deterministic lead scoring for the AI engineering lens. No LLM. Every point comes with a reason a person can check.
 * Weights come from `settings.usaspending.weights` in gtm.config.yaml; missing keys use DEFAULT_WEIGHTS.
 */
import { FIELD_LABEL, isResale, type Field } from "./codes.ts";
import { monthYear } from "./held-score.ts";

export interface Facts {
  naics?: string;
  psc?: string;
  /** The lead award's description, for spotting license and hardware resale. */
  description?: string;
  /** Field from the lead award's NAICS code. */
  field: Field | null;
  /** Field from its PSC code. */
  pscField: Field | null;
  phase2: boolean;
  phase3: boolean;
  sbir: boolean;
  agency?: string;
  /** The lead award's amount. */
  amount: number;
  /** New awards this recipient got inside the lookback window, in the searched codes. */
  windowAwards: number;
  windowAmount: number;
  daysSinceAward: number;
  /** Contract obligations in the last `historyMonths`, and in the same span before that. Null when the lookup was skipped. */
  recent: number | null;
  prior: number | null;
  historyMonths: number;
}

export interface Tier {
  max: number;
  points: number;
}

export interface MinTier {
  min: number;
  points: number;
  /** Past this tier the firm is dropped. */
  drop?: boolean;
  label?: string;
}

export interface Weights {
  field: Record<Field, number>;
  psc_agrees: number;
  psc_only: number;
  /** IT products (PSC 7): resale, not engineering. */
  resale: number;
  phase3: number;
  phase2: number;
  sbir_other: number;
  target_agency: number;
  target_agencies: string[];
  window_awards: MinTier[];
  big_award: MinTier[];
  /** Ratio of recent to prior obligations. */
  step_up: MinTier[];
  step_up_min_recent: number;
  new_to_federal: number;
  new_to_federal_below: number;
  shrinking: number;
  shrinking_below: number;
  /** Yearly contract obligations, a rough proxy for headcount. Checked biggest first. */
  size: MinTier[];
  recent: number;
  recent_days: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  field: { software: 20, engineering: 15, rd: 15, aerospace: 15 },
  psc_agrees: 5,
  psc_only: 10,
  resale: -25,
  phase3: 20,
  phase2: 15,
  sbir_other: 5,
  target_agency: 10,
  target_agencies: ["Department of Defense", "Department of Homeland Security", "National Aeronautics and Space Administration", "Department of Energy"],
  window_awards: [
    { min: 4, points: 15 },
    { min: 2, points: 8 },
  ],
  big_award: [
    { min: 5_000_000, points: 15 },
    { min: 1_000_000, points: 10 },
  ],
  step_up: [
    { min: 3, points: 30 },
    { min: 2, points: 20 },
    { min: 1.5, points: 10 },
  ],
  step_up_min_recent: 1_000_000,
  new_to_federal: 15,
  new_to_federal_below: 100_000,
  shrinking: -10,
  shrinking_below: 0.5,
  size: [
    { min: 150_000_000, points: -50, drop: true, label: "likely over 500 people" },
    { min: 80_000_000, points: 0, label: "large for us" },
    { min: 2_000_000, points: 15, label: "sized for about 20 to 500 people" },
    { min: 500_000, points: 5, label: "small" },
    { min: 0, points: -15, label: "likely under 20 people" },
  ],
  recent: 5,
  recent_days: 30,
};

export type Card = "defense-ai-engineering" | "aerospace-manufacturing" | "defense-tech-builders";

export interface Score {
  score: number;
  reasons: string[];
  card: Card;
  /** Yearly contract obligations from the history lookup. */
  annual: number | null;
  /** Recent over prior obligations, when both are known and prior is above zero. */
  growth: number | null;
  disqualified?: string;
}

export function weightsFrom(raw: unknown): Weights {
  const o = raw && typeof raw === "object" ? (raw as Partial<Weights>) : {};
  return { ...DEFAULT_WEIGHTS, ...o, field: { ...DEFAULT_WEIGHTS.field, ...(o.field ?? {}) } };
}

/** $2.4M, $350k. */
export function short(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}k`;
  return `$${Math.round(n)}`;
}

/** Award descriptions that read as buying licenses or subscriptions, not engineering. */
const RESALE_WORDS = /\b(licen[cs]es?|subscriptions?|renewals?|maintenance and support|brand name)\b/i;

const byMin = (tiers: MinTier[]) => [...tiers].sort((a, b) => b.min - a.min);

export function score(f: Facts, w: Weights = DEFAULT_WEIGHTS): Score {
  const reasons: string[] = [];
  let total = 0;
  const add = (points: number, why: string) => {
    if (!points) return;
    total += points;
    reasons.push(`${why} (${points > 0 ? "+" : ""}${points})`);
  };

  if (f.field) {
    add(w.field[f.field], `${FIELD_LABEL[f.field]} award (NAICS ${f.naics})`);
    if (f.pscField === f.field) add(w.psc_agrees, `PSC ${f.psc} agrees`);
  } else if (f.pscField) add(w.psc_only, `${FIELD_LABEL[f.pscField]} work (PSC ${f.psc})`);
  if (isResale(f.psc)) add(w.resale, `IT products (PSC ${f.psc}), likely resale`);
  else if (f.description && RESALE_WORDS.test(f.description)) add(w.resale, "software licenses or renewals, likely resale");

  if (f.phase3) add(w.phase3, "SBIR Phase III, moving toward production");
  else if (f.phase2) add(w.phase2, "SBIR or STTR Phase II");
  else if (f.sbir) add(w.sbir_other, "SBIR or STTR award");

  if (f.agency && w.target_agencies.includes(f.agency)) add(w.target_agency, `${agencyShort(undefined, f.agency)} award`);

  const win = byMin(w.window_awards).find((t) => f.windowAwards >= t.min);
  if (win) add(win.points, `${f.windowAwards} new awards in the window, ${short(f.windowAmount)} in all`);
  const big = byMin(w.big_award).find((t) => f.amount >= t.min);
  if (big) add(big.points, `${short(f.amount)} award`);

  let growth: number | null = null;
  let annual: number | null = null;
  let disqualified: string | undefined;
  const span = `${f.historyMonths} months`;
  if (f.recent !== null && f.prior !== null) {
    if (f.prior > 0) growth = f.recent / f.prior;
    if (f.recent >= w.step_up_min_recent && f.prior < w.new_to_federal_below) {
      add(w.new_to_federal, `new federal work: ${short(f.recent)} in the last ${span}, ${short(f.prior)} before`);
    } else if (growth !== null && f.recent >= w.step_up_min_recent) {
      const step = byMin(w.step_up).find((t) => growth! >= t.min);
      if (step) add(step.points, `federal work up ${growth.toFixed(1)}x: ${short(f.recent)} in the last ${span}, ${short(f.prior)} before`);
    }
    if (growth !== null && growth < w.shrinking_below) add(w.shrinking, `federal work down to ${short(f.recent)} from ${short(f.prior)}`);

    annual = f.recent / (f.historyMonths / 12);
    const size = byMin(w.size).find((t) => annual! >= t.min);
    if (size) {
      add(size.points, `about ${short(annual)} a year in contracts${size.label ? `, ${size.label}` : ""}`);
      if (size.drop) disqualified = `about ${short(annual)} a year in contracts, ${size.label ?? "too big"}`;
    }
  }

  if (f.daysSinceAward <= w.recent_days) add(w.recent, `signed in the last ${w.recent_days} days`);

  const aero = f.field === "aerospace" || (!f.field && f.pscField === "aerospace");
  const card: Card = aero ? "aerospace-manufacturing" : (f.phase2 || f.phase3) && (annual === null || annual < 30_000_000) ? "defense-tech-builders" : "defense-ai-engineering";
  return { score: total, reasons, card, annual, growth, ...(disqualified ? { disqualified } : {}) };
}

const SHORT: Record<string, string> = {
  "Department of the Army": "the Army",
  "Department of the Navy": "the Navy",
  "Department of the Air Force": "the Air Force",
  "Defense Advanced Research Projects Agency": "DARPA",
  "Defense Logistics Agency": "DLA",
  "Defense Information Systems Agency": "DISA",
  "Missile Defense Agency": "the Missile Defense Agency",
  "U.S. Special Operations Command": "SOCOM",
  "Defense Health Agency": "the Defense Health Agency",
  "Department of Defense": "DoD",
  "National Aeronautics and Space Administration": "NASA",
  "Department of Homeland Security": "DHS",
  "Department of Energy": "DOE",
  "U.S. Coast Guard": "the Coast Guard",
  "U.S. Customs and Border Protection": "CBP",
  "U.S. Citizenship and Immigration Services": "USCIS",
  "U.S. Immigration and Customs Enforcement": "ICE",
  "Cybersecurity and Infrastructure Security Agency": "CISA",
  "General Services Administration": "GSA",
};

/** A short, plain name for the buyer: the sub-agency when we know it, else the agency. */
export function agencyShort(subAgency: string | undefined, agency: string | undefined): string {
  if (subAgency && SHORT[subAgency]) return SHORT[subAgency];
  if (agency && SHORT[agency]) return SHORT[agency];
  return subAgency ?? agency ?? "A federal agency";
}

/** The award description in lower case, without contract boilerplate, cut at a word near `max` characters. */
export function plainDescription(d: string, max = 90): string {
  let s = d
    .replace(/IGF::\w+::IGF/gi, " ")
    .replace(/^\s*(BASE AWARD|NEW CONTRACT|NEW AWARD|AWARD|CONTRACT|TASK ORDER|DELIVERY ORDER)\s+(FOR|TO)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;,:\s]+$/, "")
    .toLowerCase();
  if (s.length > max) {
    const cut = s.lastIndexOf(" ", max);
    s = s.slice(0, cut > 40 ? cut : max).replace(/[.;,:\s]+$/, "");
  }
  return s;
}

const CAPACITY: Record<Field, string> = {
  software: "New work like this usually lands on the same engineers who run their core programs.",
  engineering: "New work like this usually lands on the same engineers who run their core programs.",
  rd: "Delivering it usually pulls the same engineers who are building the core product.",
  aerospace: "More orders usually mean more quoting, documents and reporting for a thin engineering and IT team.",
};

/** Plain words: the real award, how their federal work is moving, and why engineering time may be tight. */
export function hook(
  f: Facts,
  a: { agency?: string; subAgency?: string; signedOn: string; description: string },
  s: Pick<Score, "growth">,
  w: Weights = DEFAULT_WEIGHTS,
): string {
  const desc = plainDescription(a.description);
  const when = a.signedOn ? ` in ${monthYear(a.signedOn)}` : "";
  const who = agencyShort(a.subAgency, a.agency);
  const out = [`${who.charAt(0).toUpperCase()}${who.slice(1)} awarded them ${short(f.amount)}${when}${desc ? ` for ${desc}` : ""}.`];
  if (f.recent !== null && f.prior !== null && f.recent >= w.step_up_min_recent && f.prior < w.new_to_federal_below) {
    out.push(`Their federal work went from almost none to ${short(f.recent)} in ${f.historyMonths} months.`);
  } else if (s.growth !== null && s.growth >= 5 && f.recent !== null && f.prior !== null && f.recent >= w.step_up_min_recent) {
    out.push(`Their federal work went from ${short(f.prior)} to ${short(f.recent)}, comparing the last ${f.historyMonths} months with the ${f.historyMonths} before.`);
  } else if (s.growth !== null && s.growth >= 1.5 && f.recent !== null && f.recent >= w.step_up_min_recent) {
    out.push(`Their federal work is up about ${s.growth >= 3 ? Math.round(s.growth) : s.growth.toFixed(1)}x on the ${f.historyMonths} months before.`);
  } else if (f.windowAwards >= 2) {
    out.push(`It is one of ${f.windowAwards} new awards in recent months.`);
  }
  out.push(CAPACITY[f.field ?? f.pscField ?? "software"]);
  return out.join(" ");
}

/** Phase II and III from the award description. FPDS has a research field (SR2, SR3) but the search API does not return it. */
export function phaseOf(description: string): { sbir: boolean; phase2: boolean; phase3: boolean } {
  const d = description.toUpperCase();
  const sbir = /\b(SBIR|STTR)\b/.test(d);
  const phase2 = /\bPHASE[\s-]*(II|2)(?![I\d])/.test(d) && (sbir || TOPIC.test(d));
  const phase3 = /\bPHASE[\s-]*(III|3)(?![I\d])/.test(d) && (sbir || TOPIC.test(d));
  return { sbir: sbir || phase2 || phase3, phase2, phase3 };
}

/** DoD SBIR topic numbers such as N231-033, AF241-D012, A23-045, SOCOM234-001. */
const TOPIC = /\b(N|AF|A|SF|SOCOM|DTRA|MDA|DLA|CBD|OSD|HR|DHA|NGA|DMEA|SB)\d{3}-[A-Z]?\d{2,4}\b/;
