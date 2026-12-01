import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Own data dir, so clearing it never races the other test files.
vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/usaspending";
});
import { appendJsonl } from "../../src/persist.ts";
import { DATA_DIR } from "../../src/env.ts";
import { cleanName, groupByRecipient, markDigested, pullGrowth, top } from "./index.ts";
import { toAward } from "./api.ts";

const dir = resolve(import.meta.dirname, "fixtures");
const growth = JSON.parse(readFileSync(resolve(dir, "awards-growth.json"), "utf8")) as { results: Array<{ NAICS: { code: string } }> };
const history = JSON.parse(readFileSync(resolve(dir, "history.json"), "utf8")) as { by_uei: Record<string, unknown> };
const ghBoard = readFileSync(resolve(import.meta.dirname, "../job-boards/fixtures/greenhouse-board.json"), "utf8").replace("Example Avionics", "Example Mission Systems");
const ghJobs = readFileSync(resolve(import.meta.dirname, "../job-boards/fixtures/greenhouse-jobs.json"), "utf8");
const NOW = new Date("2026-12-01T12:00:00Z");

/** Replays recorded USAspending shapes: award search filtered by the NAICS codes asked for, quarterly history by UEI, and job boards. */
function mockApi(calls: Array<Record<string, unknown>> = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (/greenhouse|lever|ashby/.test(url)) {
        calls.push({ url });
        if (url.endsWith("/boards/examplemissionsystems")) return new Response(ghBoard, { status: 200 });
        if (url.endsWith("/boards/examplemissionsystems/jobs")) return new Response(ghJobs, { status: 200 });
        return new Response("{}", { status: 404 });
      }
      const body = JSON.parse(String(init.body)) as { filters: Record<string, unknown> };
      calls.push({ url, ...body });
      if (url.endsWith("/spending_over_time/")) {
        const uei = (body.filters.recipient_search_text as string[])[0]!;
        return new Response(JSON.stringify(history.by_uei[uei] ?? { results: [] }), { status: 200 });
      }
      const want = (body.filters.naics_codes as { require: string[] }).require;
      const results = growth.results.filter((r) => want.some((c) => r.NAICS.code.startsWith(c)));
      return new Response(JSON.stringify({ results, page_metadata: { hasNext: false } }), { status: 200 });
    }),
  );
}

const settings = { min_interval_ms: 0, min_score: 30 };

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

describe("usaspending growth lens", () => {
  it("emits growing firms in our codes with reasons, a card and a plain hook, best first", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockApi(calls);
    const state: Record<string, unknown> = {};
    const signals = await pullGrowth({ settings, state }, NOW);
    expect(signals.map((s) => s.payload.name)).toEqual(["EXAMPLE MISSION SYSTEMS LLC", "EXAMPLE AUTONOMY INC", "EXAMPLE AERO WORKS INC"]);
    const [mission, autonomy, aero] = signals.map((s) => s.payload);
    expect(signals[0]!.event).toBe("usaspending.award.growth");
    expect(mission).toMatchObject({ uei: "EXMPL0000001", field: "software", windowAwards: 2, windowAmount: 4_000_000, recent: 6_000_000, prior: 2_000_000, growth: 3, annual: 4_000_000, card: "defense-ai-engineering", score: 98 });
    expect(mission!.hook).toBe(
      "The Army awarded them $3.2M in September 2026 for data integration and dashboard support for army logistics. Their federal work is up about 3x on the 18 months before. New work like this usually lands on the same engineers who run their core programs.",
    );
    expect(autonomy).toMatchObject({ phase3: true, card: "defense-tech-builders" });
    expect(autonomy!.reasons).toContain("new federal work: $2M in the last 18 months, $0 before (+15)");
    expect(aero).toMatchObject({ field: "aerospace", card: "aerospace-manufacturing" });

    const search = calls.filter((c) => String(c.url).endsWith("/spending_by_award/"));
    expect(search).toHaveLength(4);
    expect(search[0]!.filters).toMatchObject({ recipient_type_names: ["small_business"], award_type_codes: ["A", "B", "C", "D"], award_amounts: [{ lower_bound: 250_000, upper_bound: 50_000_000 }] });
    expect(search[0]!.filters).not.toHaveProperty("contract_pricing_type_codes");
    const hist = calls.find((c) => String(c.url).endsWith("/spending_over_time/"))!;
    expect(hist).toMatchObject({ group: "quarter", filters: { time_period: [{ start_date: "2024-01-01", end_date: "2026-12-01" }] } });

    const seen = state.growthSeen as Record<string, { why: string }>;
    expect(seen.EXMPL0000004!.why).toMatch(/likely over 500 people/);
    expect(seen.EXMPL0000006!.why).toBe("scored 20");
    expect(seen.EXMPL0000007!.why).toBe("excluded name");
    expect(seen.EXMPL0000001!.why).toBe("emitted, scored 98");
  });

  it("never resurfaces an emitted firm, rechecks low scorers after recheck_days, and skips the hand-built list", async () => {
    mockApi();
    const state: Record<string, unknown> = {};
    await pullGrowth({ settings, state }, NOW);
    expect((state.seen as Record<string, unknown>).UXNVMEZDFNF7).toMatchObject({ why: "hand-built list" });
    expect(await pullGrowth({ settings, state }, NOW)).toEqual([]);
    const later = await pullGrowth({ settings: { ...settings, min_score: 0 }, state }, new Date(NOW.getTime() + 100 * 86_400_000));
    expect(later.map((s) => s.payload.uei)).toEqual(["EXMPL0000006"]);
  });

  it("adds the hiring lens for the top leads when it is on", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockApi(calls);
    const signals = await pullGrowth({ settings: { ...settings, hiring: { enabled: true, max_checks: 1, min_interval_ms: 0 } }, state: {} }, NOW);
    const mission = signals[0]!.payload;
    expect(mission.score).toBe(118);
    expect(mission.reasons).toContain("hiring 1 AI or ML, 1 data, 1 integration or systems and 1 software engineers on https://boards.greenhouse.io/examplemissionsystems (+20)");
    expect(mission.hook).toMatch(/They are hiring 1 AI or ML, 1 data, 1 integration or systems and 1 software engineers right now\.$/);
    expect(signals[1]!.payload.hiring).toBeUndefined();
    expect(calls.filter((c) => /lever/.test(String(c.url))).length).toBeGreaterThan(0);
  });

  it("leaves the hiring lens off by default", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockApi(calls);
    await pullGrowth({ settings, state: {} }, NOW);
    expect(calls.some((c) => /greenhouse|lever|ashby/.test(String(c.url)))).toBe(false);
  });

  it("skips a seeded recipient even when the UEI is missing but the name matches", async () => {
    const award = toAward({ "Recipient Name": "Akita Innovations, L.L.C.", "Base Obligation Date": "2026-11-01", generated_internal_id: "X" }, "U");
    expect(cleanName(award.name)).toBe(cleanName("AKITA INNOVATIONS LLC"));
    expect(groupByRecipient([award, award])[0]!.awards).toHaveLength(1);
  });

  it("top returns the best undigested leads and mark-digested hides them", async () => {
    mockApi();
    const signals = await pullGrowth({ settings, state: {} }, NOW);
    for (const s of signals) appendJsonl(resolve(DATA_DIR, "signals.jsonl"), s);
    const first = (await top({ n: 2 }, {})) as Array<Record<string, unknown>>;
    expect(first).toHaveLength(2);
    expect(Number(first[0]!.score)).toBeGreaterThanOrEqual(Number(first[1]!.score));
    expect(first[0]!.findOnLinkedIn).toMatch(/^https:\/\/www\.linkedin\.com\/search\/results\/people\/\?keywords=/);
    await markDigested({ ueis: first.map((l) => String(l.uei)), digest: "data/digests/x.md" });
    const next = (await top({ n: 10 }, {})) as Array<Record<string, unknown>>;
    expect(next).toHaveLength(1);
    expect(next.map((l) => l.uei)).not.toContain(first[0]!.uei);
    expect(await top({ n: 10, lens: "ics" }, {})).toEqual([]);
  });
});

describe("usaspending digest", () => {
  it("quotes every CSV cell and defuses formula starts", async () => {
    const { csvCell, toCsv } = await import("./digest.ts");
    expect(csvCell("Example Labs")).toBe('"Example Labs"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    for (const bad of ["=HYPERLINK(\"x\")", "+1", "-2", "@SUM(A1)", "\tx", "\rx"]) expect(csvCell(bad).startsWith(`"'`)).toBe(true);
    expect(csvCell('=1+"2"')).toBe(`"'=1+""2"""`);
    const line = toCsv([{ Company: "=cmd|' /C calc'!A0" }]).split("\n")[1]!;
    expect(line.split(",")[1]).toBe(`"'=cmd|' /C calc'!A0"`);
  });

  it("writes md, csv and json with the hand-built list's columns and marks the leads digested", async () => {
    const { writeDigestAction } = await import("./index.ts");
    const { COLUMNS } = await import("./digest.ts");
    const out = (await writeDigestAction({
      date: "2026-11-30",
      rows: [{ Fit: "A", Company: "Example Labs, Inc", UEI: "EXAMPLE12345", Score: "95", "Hook for outreach": "Navy Phase II | batteries" }],
      dropped: [{ company: "Big Example Corp", uei: "DROPPED00001", why: "CFO on team page" }],
    })) as { md: string; csv: string };
    const csv = readFileSync(out.csv, "utf8").split("\n");
    expect(csv[0]!.startsWith('"Fit","Company","Website","HQ","Employees","Decision maker"')).toBe(true);
    expect(csv[0]!.split(",")).toHaveLength(COLUMNS.length);
    expect(csv[0]).toContain('"Hook for outreach","Hiring signal","Why this fit","Engineering team"');
    expect(csv[0]).not.toContain("gov accounting");
    expect(csv[1]).toContain('"Example Labs, Inc"');
    const md = readFileSync(out.md, "utf8");
    expect(md).toContain("## 1. Example Labs, Inc (Fit A, score 95)");
    expect(md).toContain("Navy Phase II \\| batteries");
    expect(md).toContain("Big Example Corp (DROPPED00001): CFO on team page");
    const used = JSON.parse(readFileSync(resolve(DATA_DIR, "state", "usaspending-digested.json"), "utf8"));
    expect(Object.keys(used)).toEqual(["EXAMPLE12345", "DROPPED00001"]);
  });

  it("adds a held-money section and its own CSV, formula-safe, and marks those leads too", async () => {
    const { writeDigestAction } = await import("./index.ts");
    const { COLUMNS } = await import("./digest.ts");
    const out = (await writeDigestAction({
      date: "2026-11-30",
      rows: [{ Fit: "A", Company: "Example Labs", UEI: "EXAMPLE12345" }],
      dropped: [],
      held: {
        rows: [{ Fit: "B", Company: "=Held Example LLC", UEI: "HELD00000001", Score: "80", "Hook for outreach": "Navy cost-plus contract ended March 2025. Fee may be held until closeout." }],
        dropped: [{ company: "Family Sub LLC", uei: "HELDDROP0001", why: "Alaska Native holding company subsidiary" }],
      },
    })) as { md: string; csv: string; json: string; heldCsv: string; held: number };
    expect(out.heldCsv).toMatch(/2026-11-30-held-money\.csv$/);
    const csv = readFileSync(out.heldCsv, "utf8").split("\n");
    expect(csv[0]!.split(",")).toHaveLength(COLUMNS.length);
    expect(csv[1]).toContain(`"'=Held Example LLC"`);
    expect(readFileSync(out.csv, "utf8")).not.toContain("Held Example");
    const md = readFileSync(out.md, "utf8");
    expect(md.indexOf("# Held money")).toBeGreaterThan(md.indexOf("## 1. Example Labs"));
    expect(md).toContain("### 1. =Held Example LLC (Fit B, score 80)");
    expect(md).toContain("- Hook for outreach: Navy cost-plus contract ended March 2025. Fee may be held until closeout.");
    expect(md).toContain("Family Sub LLC (HELDDROP0001): Alaska Native holding company subsidiary");
    expect(JSON.parse(readFileSync(out.json, "utf8")).held.rows).toHaveLength(1);
    const used = JSON.parse(readFileSync(resolve(DATA_DIR, "state", "usaspending-digested.json"), "utf8"));
    expect(Object.keys(used)).toEqual(["EXAMPLE12345", "HELD00000001", "HELDDROP0001"]);
  });

  it("leaves the held-money CSV out when no held leads were passed", async () => {
    const { writeDigestAction } = await import("./index.ts");
    const out = (await writeDigestAction({ date: "2026-11-30", rows: [], dropped: [] })) as Record<string, unknown>;
    expect(out.heldCsv).toBeUndefined();
    expect(readFileSync(String(out.md), "utf8")).not.toContain("Held money");
  });
});
