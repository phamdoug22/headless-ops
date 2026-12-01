import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, phaseOf, score, weightsFrom, type Facts } from "./score.ts";

const base: Facts = { pricing: "U", phase2: false, sbir: false, priorContracts: 12, priorCostType: 3, daysSinceAward: 60, amount: 900_000, agency: "Department of Energy", naics: "541715", windowAwards: 1 };

describe("usaspending score", () => {
  it("adds up a first cost-type DoD Phase II with reasons", () => {
    const s = score({ ...base, phase2: true, sbir: true, priorContracts: 3, priorCostType: 0, daysSinceAward: 34, agency: "Department of Defense" });
    expect(s.reasons).toEqual([
      "first cost-type award 34 days ago (+40)",
      "Phase II (+30)",
      "3 prior contracts since FY2021 (+20)",
      "DoD award (+10)",
      "cost-reimbursement pricing (+5)",
    ]);
    expect(s.score).toBe(105);
    expect(s.card).toBe("sbir-phase2");
  });

  it("disqualifies a firm with too many prior contracts", () => {
    const s = score({ ...base, priorContracts: 40 });
    expect(s.disqualified).toMatch(/more than 27/);
    expect(s.score).toBeLessThan(0);
  });

  it("tags a services firm on T&M", () => {
    const s = score({ ...base, pricing: "Y", naics: "541611", priorContracts: 1, daysSinceAward: 10, amount: 100_000 });
    expect(s.card).toBe("services-small");
    expect(s.reasons).toContain("services firm on T&M or labor hours (+10)");
    expect(s.reasons).toContain("small award ($100,000) (-15)");
  });

  it("reads weights from config and keeps defaults for the rest", () => {
    const w = weightsFrom({ phase2: 50 });
    expect(w.phase2).toBe(50);
    expect(w.first_cost_type).toBe(DEFAULT_WEIGHTS.first_cost_type);
    expect(score({ ...base, phase2: true }, w).reasons).toContain("Phase II (+50)");
  });

  it("finds Phase II in descriptions", () => {
    expect(phaseOf("BASE AWARD FOR SBIR PHASE II TOPIC NO. N231-033.")).toEqual({ sbir: true, phase2: true });
    expect(phaseOf("SBIR PHASE III R&D FOR LIMITED MOBILITY PASSENGERS")).toEqual({ sbir: true, phase2: false });
    expect(phaseOf("PHASE II TOPIC AF241-D012 HYPERSONIC SEEKER")).toEqual({ sbir: true, phase2: true });
    expect(phaseOf("PHASE II OF THE BUILDING RENOVATION")).toEqual({ sbir: false, phase2: false });
    expect(phaseOf("STTR PHASE 2 BATTERY CARBON")).toEqual({ sbir: true, phase2: true });
  });
});
