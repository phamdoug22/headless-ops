import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/usaspending-held";
});
import { appendJsonl } from "../../src/persist.ts";
import { DATA_DIR } from "../../src/env.ts";
import { toAward } from "./api.ts";
import { HELD_EVENT, lookupOrder, oldEnough, pullHeld, type HeldGroup } from "./held.ts";
import { DEFAULT_HELD_WEIGHTS, agencyShort, heldHook, scoreHeld, type HeldFacts } from "./held-score.ts";
import { pull, top } from "./index.ts";

const NOW = new Date("2026-11-30T12:00:00Z");
const held = readFileSync(resolve(import.meta.dirname, "fixtures", "awards-held.json"), "utf8");
const empty = JSON.stringify({ results: [], page_metadata: { hasNext: false } });

/** Contracts since FY2021 by UEI, and parent UEIs by recipient id. */
const COUNTS: Record<string, number> = { CQJFK8JL6MM7: 5, KESTREL00001: 2, FD7JDCJ4AMF9: 12, BUSYBEE00001: 40 };
const PARENTS: Record<string, string[]> = {
  "72067fac-0ca1-c385-07a1-3db3b8f3411f-C": ["FD7JDCJ4AMF9", "CY16XXPHX213"],
  "31a48083-38b6-288f-93a4-acb371f700ab-C": ["CQJFK8JL6MM7"],
};

function mockApi(calls: Array<{ url: string; body?: Record<string, any> }> = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, any>) : undefined;
      calls.push({ url, body });
      if (url.includes("/recipient/")) {
        const id = decodeURIComponent(url.split("/recipient/")[1]!.replace(/\/$/, ""));
        if (!PARENTS[id]) return new Response(JSON.stringify({ detail: "not found" }), { status: 404 });
        return new Response(JSON.stringify({ parent_uei: PARENTS[id]![0], parents: PARENTS[id]!.map((u) => ({ parent_uei: u })) }), { status: 200 });
      }
      if (url.endsWith("/spending_by_award_count/")) {
        const uei = body!.filters.recipient_search_text[0] as string;
        return new Response(JSON.stringify({ results: { contracts: COUNTS[uei] ?? 0 } }), { status: 200 });
      }
      const code = body!.filters.contract_pricing_type_codes?.[0] as string | undefined; // the growth lens searches by NAICS and gets nothing here
      return new Response(code === "V" ? held : empty, { status: 200 });
    }),
  );
}

const settings = { min_interval_ms: 0, held_money: { pricing_codes: ["U", "V", "Y", "S"] } };

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

describe("held-money pull", () => {
  it("emits scored leads with a plain hook, ended first", async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    mockApi(calls);
    const signals = await pullHeld({ settings, state: {} }, NOW);
    expect(signals.map((s) => s.payload.name)).toEqual(["NAVARRO RESEARCH AND ENGINEERING, INC.", "KESTREL FIELD LABS LLC"]);
    const nav = signals[0]!;
    expect(nav.event).toBe(HELD_EVENT);
    expect(nav.payload).toMatchObject({
      card: "held-money",
      ended: true,
      endDate: "2022-11-30",
      contractsSinceFy2021: 5,
      priorContracts: 5,
      windowAwards: 2,
      hook: "Army cost-plus incentive fee contract ended November 2022. Fee may be held until closeout.",
      score: 80,
    });
    expect(signals[1]!.payload.hook).toBe("NASA cost-plus incentive fee contract running since June 2022. Part of the fee can be held until you file and close out.");
    expect(signals[1]!.payload.ended).toBe(false);
  });

  it("asks only for fee-bearing pricing codes and signed 2+ years ago", async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    mockApi(calls);
    await pullHeld({ settings, state: {} }, NOW);
    const searches = calls.filter((c) => c.url.endsWith("/spending_by_award/")).map((c) => c.body!.filters);
    expect(searches.map((f) => f.contract_pricing_type_codes[0])).toEqual(["U", "V"]);
    expect(searches[0]).toMatchObject({
      recipient_type_names: ["small_business"],
      time_period: [{ start_date: "2021-01-01", end_date: "2024-11-30", date_type: "date_signed" }],
      award_amounts: [{ lower_bound: 250000 }],
    });
  });

  it("drops subsidiaries, joint ventures, the hand-built list and busy firms, and remembers them", async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    mockApi(calls);
    const state: Record<string, unknown> = {};
    await pullHeld({ settings, state }, NOW);
    const seen = state.seen as Record<string, { why: string }>;
    expect(seen.FD7JDCJ4AMF9!.why).toBe("held money: subsidiary (parent UEI CY16XXPHX213)");
    expect(seen.TIDEJV000001!.why).toBe("held money: excluded name");
    expect(seen.UXNVMEZDFNF7!.why).toBe("hand-built list");
    expect(seen.BUSYBEE00001!.why).toMatch(/more than 27 contracts/);
    // No parent lookup for a firm already over the ceiling.
    expect(calls.some((c) => c.url.includes("0000000busy"))).toBe(false);
    expect(state.lastHeldRun).toMatchObject({ awards: 8, subsidiaries: 1, emitted: 2 });
    mockApi();
    expect(await pullHeld({ settings, state }, NOW)).toEqual([]);
  });

  it("leaves out firms with any award over max_award before any lookup, without marking them seen", async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    mockApi(calls);
    const state: Record<string, unknown> = {};
    // Navarro's biggest award is $6.1M, Kestrel's $820k.
    const signals = await pullHeld({ settings: { ...settings, held_money: { ...settings.held_money, max_award: 6_000_000 } }, state }, NOW);
    expect(signals.map((s) => s.payload.uei)).toEqual(["KESTREL00001"]);
    expect(calls.some((c) => c.body?.filters?.recipient_search_text?.[0] === "CQJFK8JL6MM7")).toBe(false);
    expect((state.seen as Record<string, unknown>).CQJFK8JL6MM7).toBeUndefined();
    expect(state.lastHeldRun).toMatchObject({ over_max_award: 2 });
  });

  it("skips recipients the new-award lens already surfaced", async () => {
    mockApi();
    const state: Record<string, unknown> = { seen: { CQJFK8JL6MM7: { name: "NAVARRO", at: "x", why: "scored 60" } }, seenNames: {} };
    const signals = await pullHeld({ settings, state }, NOW);
    expect(signals.map((s) => s.payload.uei)).toEqual(["KESTREL00001"]);
  });

  it("runs from the main pull only when held_money is set", async () => {
    const calls: Array<{ url: string; body?: Record<string, any> }> = [];
    mockApi(calls);
    await pull({ settings: { pricing_codes: ["U"], min_interval_ms: 0 }, state: {} });
    expect(calls.some((c) => c.body?.filters?.time_period?.[0]?.date_type === "date_signed" && c.url.endsWith("/spending_by_award/"))).toBe(false);
    await pull({ settings: { pricing_codes: ["U"], min_interval_ms: 0, held_money: { enabled: false } }, state: {} });
    expect(calls.some((c) => c.body?.filters?.time_period?.[0]?.date_type === "date_signed" && c.url.endsWith("/spending_by_award/"))).toBe(false);
  });

  it("top reads one lens at a time", async () => {
    mockApi();
    const signals = await pullHeld({ settings, state: {} }, NOW);
    for (const s of signals) appendJsonl(resolve(DATA_DIR, "signals.jsonl"), s);
    expect((await top({ n: 10 }, {})) as unknown[]).toHaveLength(0);
    const leads = (await top({ n: 10, lens: "held" }, {})) as Array<Record<string, unknown>>;
    expect(leads.map((l) => l.uei)).toEqual(["CQJFK8JL6MM7", "KESTREL00001"]);
    expect(leads[0]!.hook).toMatch(/Fee may be held/);
  });
});

describe("held-money score", () => {
  const base: HeldFacts = { pricing: "U", startDate: "2022-03-01", endDate: "2025-03-31", contractsSinceFy2021: 2, amount: 1_200_000, agency: "Department of Defense", windowAwards: 1 };

  it("adds up an ended DoD contract with reasons", () => {
    const s = scoreHeld(base, NOW);
    expect(s.reasons).toEqual([
      "ended March 2025 (+30)",
      "ended in the last 3 years (+10)",
      "started March 2022, 4+ years ago (+10)",
      "2 contracts since FY2021 (+20)",
      "award $1,200,000 (+15)",
      "DoD award (+5)",
    ]);
    expect(s.score).toBe(90);
    expect(s.ended).toBe(true);
  });

  it("ranks ended over running, older over newer, bigger over smaller", () => {
    const ended = scoreHeld(base, NOW).score;
    const running = scoreHeld({ ...base, endDate: "2027-12-31" }, NOW).score;
    expect(ended).toBeGreaterThan(running);
    expect(scoreHeld({ ...base, startDate: "2021-02-01" }, NOW).score).toBeGreaterThan(scoreHeld({ ...base, startDate: "2024-06-01" }, NOW).score);
    expect(scoreHeld({ ...base, amount: 6_000_000 }, NOW).score).toBeGreaterThan(scoreHeld({ ...base, amount: 300_000 }, NOW).score);
  });

  it("caps size points at $2M, so a $2M to $10M award scores like a bigger one", () => {
    const at = (amount: number) => scoreHeld({ ...base, amount }, NOW).score;
    expect(at(2_000_000)).toBe(at(10_000_000));
    expect(at(10_000_000)).toBe(at(19_000_000));
    expect(at(2_000_000)).toBeGreaterThan(at(1_500_000));
  });

  it("drops a firm with more than 27 contracts", () => {
    const s = scoreHeld({ ...base, contractsSinceFy2021: 28 }, NOW);
    expect(s.disqualified).toMatch(/more than 27/);
    expect(s.reasons).toContain("28 contracts since FY2021 (-50)");
    expect(DEFAULT_HELD_WEIGHTS.prior_contracts.at(-1)!.max).toBe(27);
  });

  it("writes short plain hooks with no em dash or middle dot", () => {
    const a = { agency: "Department of Defense", subAgency: "Department of the Navy", pricing: "U", startDate: "2022-01-10", endDate: "2025-03-31" };
    expect(heldHook(a, NOW)).toBe("Navy cost-plus contract ended March 2025. Fee may be held until closeout.");
    expect(heldHook({ ...a, pricing: "R", subAgency: undefined, agency: "Department of Energy", endDate: "2028-01-01" }, NOW)).toBe(
      "Energy Department cost-plus award fee contract running since January 2022. Part of the fee can be held until you file and close out.",
    );
    expect(agencyShort("Some New Agency")).toBe("Federal");
    for (const h of [heldHook(a, NOW), heldHook({ ...a, endDate: undefined }, NOW)]) expect(h).not.toMatch(/[—·]/);
  });

  it("checks ended $250k to $10M awards first, ended ones over $10M next, then running ones", () => {
    const g = (key: string, amount: number, endDate: string): HeldGroup => {
      const a = { ...toAward({ generated_internal_id: key }, "U"), amount, endDate };
      return { key, awards: [a], best: a };
    };
    const groups = [g("run-small", 3_000_000, "2028-01-01"), g("ended-big", 18_000_000, "2025-01-01"), g("ended-1m", 1_000_000, "2025-01-01"), g("ended-9m", 9_000_000, "2025-01-01"), g("run-big", 15_000_000, "2028-01-01")];
    expect(groups.sort(lookupOrder(NOW, 10_000_000)).map((x) => x.key)).toEqual(["ended-9m", "ended-1m", "ended-big", "run-small", "run-big"]);
  });

  it("treats a contract as old enough when ended or started 2+ years ago", () => {
    const a = toAward({ "Start Date": "2025-01-01", "End Date": "2026-01-01", generated_internal_id: "X" }, "U");
    expect(oldEnough(a, NOW, 730)).toBe(true);
    expect(oldEnough({ ...a, endDate: "2027-01-01" }, NOW, 730)).toBe(false);
    expect(oldEnough({ ...a, startDate: "2024-11-01", endDate: "2027-01-01" }, NOW, 730)).toBe(true);
  });
});
