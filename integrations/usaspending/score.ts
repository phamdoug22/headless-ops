/**
 * Deterministic lead scoring. No LLM. Every point comes with a reason a person can check.
 * Weights come from `settings.usaspending.weights` in gtm.config.yaml; missing keys use DEFAULT_WEIGHTS.
 */

export interface Facts {
  pricing: string;
  phase2: boolean;
  sbir: boolean;
  /** Contracts signed since FY2021, before this award. Null when the lookup was skipped. */
  priorContracts: number | null;
  /** Cost-type or T&M contracts signed before this award, back to FY2008. */
  priorCostType: number | null;
  daysSinceAward: number;
  amount: number;
  agency?: string;
  naics?: string;
  /** New cost-type awards this recipient got inside the lookback window. */
  windowAwards: number;
}

export interface Tier {
  max: number;
  points: number;
}

export interface Weights {
  first_cost_type: number;
  first_cost_type_days: number;
  phase2: number;
  sbir_other: number;
  prior_contracts: Tier[];
  /** More prior contracts than the last tier's max means a firm too big or too busy for us. */
  too_many_contracts: number;
  target_agency: number;
  target_agencies: string[];
  services_tm: number;
  services_naics: string[];
  recent: number;
  recent_days: number;
  small_award: number;
  small_award_below: number;
  cost_reimbursement: number;
}

export const DEFAULT_WEIGHTS: Weights = {
  first_cost_type: 40,
  first_cost_type_days: 120,
  phase2: 30,
  sbir_other: 10,
  prior_contracts: [
    { max: 3, points: 20 },
    { max: 10, points: 10 },
    { max: 27, points: 0 },
  ],
  too_many_contracts: -50,
  target_agency: 10,
  target_agencies: ["Department of Defense", "National Aeronautics and Space Administration"],
  services_tm: 10,
  services_naics: ["54", "56", "51"],
  recent: 10,
  recent_days: 30,
  small_award: -15,
  small_award_below: 150_000,
  cost_reimbursement: 5,
};

export interface Score {
  score: number;
  reasons: string[];
  card: "sbir-phase2" | "first-cost-type" | "services-small" | "none";
  disqualified?: string;
}

export function weightsFrom(raw: unknown): Weights {
  const o = raw && typeof raw === "object" ? (raw as Partial<Weights>) : {};
  return { ...DEFAULT_WEIGHTS, ...o };
}

const TM = new Set(["Y", "Z"]);

export function score(f: Facts, w: Weights = DEFAULT_WEIGHTS): Score {
  const reasons: string[] = [];
  let total = 0;
  const add = (points: number, why: string) => {
    if (!points) return;
    total += points;
    reasons.push(`${why} (${points > 0 ? "+" : ""}${points})`);
  };

  const firstCost = f.priorCostType === 0;
  if (firstCost && f.daysSinceAward <= w.first_cost_type_days) add(w.first_cost_type, `first cost-type award ${f.daysSinceAward} days ago`);
  else if (firstCost) add(Math.round(w.first_cost_type / 2), `first cost-type award, ${f.daysSinceAward} days ago`);

  if (f.phase2) add(w.phase2, "Phase II");
  else if (f.sbir) add(w.sbir_other, "SBIR or STTR award");

  let disqualified: string | undefined;
  if (f.priorContracts !== null) {
    const tier = w.prior_contracts.find((t) => f.priorContracts! <= t.max);
    const label = `${f.priorContracts} prior contract${f.priorContracts === 1 ? "" : "s"} since FY2021`;
    if (tier) add(tier.points, label);
    else {
      add(w.too_many_contracts, label);
      disqualified = `more than ${w.prior_contracts.at(-1)?.max ?? 0} prior contracts`;
    }
  }

  if (f.agency && w.target_agencies.includes(f.agency)) add(w.target_agency, f.agency === "Department of Defense" ? "DoD award" : `${f.agency} award`);
  if (!TM.has(f.pricing)) add(w.cost_reimbursement, "cost-reimbursement pricing");
  const services = !!f.naics && w.services_naics.some((p) => f.naics!.startsWith(p));
  if (services && TM.has(f.pricing)) add(w.services_tm, "services firm on T&M or labor hours");
  if (f.daysSinceAward <= w.recent_days) add(w.recent, `signed in the last ${w.recent_days} days`);
  if (f.amount < w.small_award_below) add(w.small_award, `small award ($${Math.round(f.amount).toLocaleString("en-US")})`);

  const card: Score["card"] = f.phase2 ? "sbir-phase2" : firstCost ? "first-cost-type" : services && TM.has(f.pricing) ? "services-small" : f.sbir ? "sbir-phase2" : "none";
  return { score: total, reasons, card, ...(disqualified ? { disqualified } : {}) };
}

/** Phase II from the award description. FPDS has a research field (SR2, ST2) but the search API does not return it. */
export function phaseOf(description: string): { sbir: boolean; phase2: boolean } {
  const d = description.toUpperCase();
  const sbir = /\b(SBIR|STTR)\b/.test(d);
  const phase2 = /\bPHASE[\s-]*(II|2)(?![I\d])/.test(d) && (sbir || TOPIC.test(d));
  return { sbir: sbir || phase2, phase2 };
}

/** DoD SBIR topic numbers such as N231-033, AF241-D012, A23-045, SOCOM234-001. */
const TOPIC = /\b(N|AF|A|SF|SOCOM|DTRA|MDA|DLA|CBD|OSD|HR|DHA|NGA|DMEA|SB)\d{3}-[A-Z]?\d{2,4}\b/;
