import { describe, expect, it } from "vitest";
import { fiscalQuarter, quarterStart, shiftQuarter } from "./api.ts";
import { naicsField, naicsGroups, pscField } from "./codes.ts";
import { splitHistory, takeTurns } from "./index.ts";
import { DEFAULT_WEIGHTS, agencyShort, hook, phaseOf, plainDescription, score, short, weightsFrom, type Facts } from "./score.ts";

const base: Facts = {
  naics: "541512",
  psc: "DA01",
  field: "software",
  pscField: "software",
  phase2: false,
  phase3: false,
  sbir: false,
  agency: "Department of Defense",
  amount: 3_200_000,
  windowAwards: 1,
  windowAmount: 3_200_000,
  daysSinceAward: 60,
  recent: 6_000_000,
  prior: 2_000_000,
  historyMonths: 18,
};

describe("usaspending growth score", () => {
  it("adds up a growing DoD software firm with reasons", () => {
    const s = score({ ...base, windowAwards: 2, windowAmount: 4_000_000 });
    expect(s.reasons).toEqual([
      "software or IT award (NAICS 541512) (+20)",
      "PSC DA01 agrees (+5)",
      "DoD award (+10)",
      "2 new awards in the window, $4M in all (+8)",
      "$3.2M award (+10)",
      "federal work up 3.0x: $6M in the last 18 months, $2M before (+30)",
      "about $4M a year in contracts, sized for about 20 to 500 people (+15)",
    ]);
    expect(s.score).toBe(98);
    expect(s.card).toBe("defense-ai-engineering");
    expect(s.growth).toBe(3);
    expect(s.annual).toBe(4_000_000);
  });

  it("drops a firm too big to be 20 to 500 people", () => {
    const s = score({ ...base, recent: 300_000_000, prior: 250_000_000 });
    expect(s.disqualified).toMatch(/\$200M a year in contracts, likely over 500 people/);
  });

  it("scores new federal work, Phase III and an R&D field, on the builders card", () => {
    const s = score({ ...base, naics: "541715", psc: "AC12", field: "rd", pscField: "rd", phase3: true, sbir: true, amount: 1_800_000, recent: 2_000_000, prior: 0 });
    expect(s.reasons).toContain("SBIR Phase III, moving toward production (+20)");
    expect(s.reasons).toContain("new federal work: $2M in the last 18 months, $0 before (+15)");
    expect(s.card).toBe("defense-tech-builders");
  });

  it("puts aerospace and manufacturing codes on their own card", () => {
    expect(score({ ...base, naics: "336413", psc: "1560", field: "aerospace", pscField: "aerospace" }).card).toBe("aerospace-manufacturing");
    expect(score({ ...base, naics: "423430", field: null, psc: "1560", pscField: "aerospace" }).reasons).toContain("aerospace or manufacturing work (PSC 1560) (+10)");
  });

  it("marks IT product resale and shrinking or tiny firms down", () => {
    const s = score({ ...base, psc: "7B20", pscField: null, recent: 300_000, prior: 900_000 });
    expect(s.reasons).toContain("IT products (PSC 7B20), likely resale (-25)");
    expect(s.reasons).toContain("federal work down to $300k from $900k (-10)");
    expect(s.reasons).toContain("about $200k a year in contracts, likely under 20 people (-15)");
  });

  it("marks license and renewal buys down as resale", () => {
    const s = score({ ...base, psc: "DA10", description: "ONE BASE YEAR AND TWO OPTION YEARS OF INGRES SOFTWARE LICENSE" });
    expect(s.reasons).toContain("software licenses or renewals, likely resale (-25)");
    expect(score({ ...base, description: "DATA INTEGRATION SUPPORT" }).reasons.some((r) => r.includes("resale"))).toBe(false);
  });

  it("skips history points when the lookup was skipped", () => {
    const s = score({ ...base, recent: null, prior: null });
    expect(s.annual).toBeNull();
    expect(s.reasons.some((r) => r.includes("a year"))).toBe(false);
  });

  it("reads weights from config and keeps defaults for the rest", () => {
    const w = weightsFrom({ field: { software: 40 }, phase3: 50 });
    expect(w.field.software).toBe(40);
    expect(w.field.rd).toBe(DEFAULT_WEIGHTS.field.rd);
    expect(w.step_up).toEqual(DEFAULT_WEIGHTS.step_up);
    expect(score(base, w).reasons[0]).toBe("software or IT award (NAICS 541512) (+40)");
  });
});

describe("usaspending hook", () => {
  it("names the real award, the growth and why engineering time may be tight, in plain words", () => {
    const facts = { ...base };
    const h = hook(facts, { subAgency: "Department of the Army", agency: "Department of Defense", signedOn: "2026-09-20", description: "DATA INTEGRATION AND DASHBOARD SUPPORT FOR ARMY LOGISTICS." }, score(facts));
    expect(h).toBe(
      "The Army awarded them $3.2M in September 2026 for data integration and dashboard support for army logistics. Their federal work is up about 3x on the 18 months before. New work like this usually lands on the same engineers who run their core programs.",
    );
    expect(h).not.toMatch(/[—·!]/);
  });

  it("says new federal work and falls back to the award count", () => {
    const fresh = { ...base, recent: 2_000_000, prior: 0 };
    expect(hook(fresh, { agency: "National Aeronautics and Space Administration", signedOn: "2026-10-01", description: "" }, score(fresh))).toContain("NASA awarded them $3.2M in October 2026. Their federal work went from almost none to $2M in 18 months.");
    const flat = { ...base, recent: 2_000_000, prior: 2_000_000, windowAwards: 3 };
    expect(hook(flat, { signedOn: "2026-10-01", description: "X" }, score(flat))).toContain("It is one of 3 new awards in recent months.");
    const steep = { ...base, recent: 18_900_000, prior: 110_000 };
    expect(hook(steep, { subAgency: "U.S. Coast Guard", signedOn: "2026-07-01", description: "X" }, score(steep))).toContain(
      "The Coast Guard awarded them $3.2M in July 2026 for x. Their federal work went from $110k to $18.9M, comparing the last 18 months with the 18 before.",
    );
  });

  it("cleans descriptions and agency names", () => {
    expect(plainDescription("IGF::OT::IGF BASE AWARD FOR SBIR PHASE II TOPIC NO. N231-033.")).toBe("sbir phase ii topic no. n231-033");
    expect(plainDescription("A ".repeat(80)).length).toBeLessThanOrEqual(90);
    expect(agencyShort("Department of the Air Force", "Department of Defense")).toBe("the Air Force");
    expect(agencyShort("Some Office", "Department of Defense")).toBe("DoD");
    expect(agencyShort("Some Office", "Department of Commerce")).toBe("Some Office");
    expect(short(2_450_000)).toBe("$2.5M");
    expect(short(350_400)).toBe("$350k");
  });
});

describe("usaspending codes and quarters", () => {
  it("maps NAICS and PSC codes to a field, longest prefix first", () => {
    expect(naicsField("541512")).toBe("software");
    expect(naicsField("541330")).toBe("engineering");
    expect(naicsField("541715")).toBe("rd");
    expect(naicsField("336413")).toBe("aerospace");
    expect(naicsField("236220")).toBeNull();
    expect(pscField("DA01")).toBe("software");
    expect(pscField("R425")).toBe("engineering");
    expect(pscField("AC12")).toBe("rd");
    expect(pscField("1560")).toBe("aerospace");
    expect(pscField("7B20")).toBeNull();
    expect(naicsGroups({ rd: ["54171", "541715"] }).rd).toEqual(["541715"]);
  });

  it("takes lookups in turns across fields", () => {
    const items = ["rd1", "rd2", "rd3", "rd4", "sw1", "aero1"];
    expect(takeTurns(items, (s) => s.replace(/\d/, ""), 4)).toEqual(["rd1", "sw1", "aero1", "rd2"]);
  });

  it("works in federal fiscal quarters", () => {
    expect(fiscalQuarter(new Date("2026-12-01T00:00:00Z"))).toEqual({ fy: 2027, q: 1 });
    expect(fiscalQuarter(new Date("2026-02-01T00:00:00Z"))).toEqual({ fy: 2026, q: 2 });
    expect(fiscalQuarter(new Date("2026-09-30T00:00:00Z"))).toEqual({ fy: 2026, q: 4 });
    expect(quarterStart(2027, 1)).toBe("2026-10-01");
    expect(quarterStart(2026, 2)).toBe("2026-01-01");
    expect(quarterStart(2026, 4)).toBe("2026-07-01");
    expect(shiftQuarter(2027, 1, -11)).toEqual({ fy: 2024, q: 2 });
  });

  it("splits history into the recent span and the one before", () => {
    const rows = [
      { fy: 2027, q: 1, amount: 1 },
      { fy: 2025, q: 4, amount: 10 },
      { fy: 2025, q: 3, amount: 100 },
      { fy: 2024, q: 2, amount: 1000 },
      { fy: 2024, q: 1, amount: 10000 },
    ];
    expect(splitHistory(rows, new Date("2026-12-01T00:00:00Z"), 6)).toEqual({ recent: 11, prior: 1100 });
  });

  it("finds Phase II and III in descriptions", () => {
    expect(phaseOf("BASE AWARD FOR SBIR PHASE II TOPIC NO. N231-033.")).toEqual({ sbir: true, phase2: true, phase3: false });
    expect(phaseOf("SBIR PHASE III R&D FOR LIMITED MOBILITY PASSENGERS")).toEqual({ sbir: true, phase2: false, phase3: true });
    expect(phaseOf("PHASE II TOPIC AF241-D012 HYPERSONIC SEEKER")).toEqual({ sbir: true, phase2: true, phase3: false });
    expect(phaseOf("PHASE II OF THE BUILDING RENOVATION")).toEqual({ sbir: false, phase2: false, phase3: false });
    expect(phaseOf("STTR PHASE 2 BATTERY CARBON")).toEqual({ sbir: true, phase2: true, phase3: false });
  });
});
