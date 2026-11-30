import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Own data dir, so clearing it never races the other test files.
vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/usaspending";
});
import { appendJsonl } from "../../src/persist.ts";
import { DATA_DIR } from "../../src/env.ts";
import { cleanName, groupByRecipient, markDigested, pull, top } from "./index.ts";
import { toAward } from "./api.ts";

const dir = resolve(import.meta.dirname, "fixtures");
const cpff = readFileSync(resolve(dir, "awards-cpff.json"), "utf8");
const tm = readFileSync(resolve(dir, "awards-tm.json"), "utf8");
const count = readFileSync(resolve(dir, "count.json"), "utf8");
const empty = JSON.stringify({ results: [], page_metadata: { hasNext: false } });

/** Replays recorded USAspending responses. Search by pricing code; counts return 1 (or 0 for cost-type history). */
function mockApi(calls: Array<Record<string, unknown>> = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { filters: Record<string, unknown> };
      calls.push({ url, ...body });
      if (url.endsWith("/spending_by_award_count/")) {
        if (body.filters.contract_pricing_type_codes) return new Response(JSON.stringify({ results: { contracts: 0 } }), { status: 200 });
        return new Response(count, { status: 200 });
      }
      const code = (body.filters.contract_pricing_type_codes as string[])[0];
      const page = (code === "U" ? cpff : code === "Y" ? tm : empty).replace('"hasNext": true', '"hasNext": false');
      return new Response(page, { status: 200 });
    }),
  );
}

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

describe("usaspending", () => {
  it("emits one scored signal per new recipient, Phase II first", async () => {
    const calls: Array<Record<string, unknown>> = [];
    mockApi(calls);
    const state: Record<string, unknown> = {};
    const signals = await pull({ settings: { pricing_codes: ["U", "Y"], min_interval_ms: 0 }, state });
    expect(signals.map((s) => s.payload.name)).toEqual(expect.arrayContaining(["PENDAR TECHNOLOGIES LLC", "A1 LANGUAGE PROFESSIONALS LLC"]));
    expect(signals).toHaveLength(5);
    const pendar = signals.find((s) => s.payload.uei === "EVJWXL9HAYN5")!;
    expect(pendar.event).toBe("usaspending.award.new");
    expect(pendar.payload).toMatchObject({ phase2: true, pricing: "U", pricingType: "cost plus fixed fee", priorContracts: 1, priorCostType: 0, card: "sbir-phase2", naics: "541720" });
    expect(pendar.payload.awardUrl).toMatch(/^https:\/\/www\.usaspending\.gov\/award\/CONT_AWD_/);
    expect(pendar.payload.reasons).toContain("Phase II (+30)");
    expect(signals[0]!.payload.phase2).toBe(true);
    const a1 = signals.find((s) => s.payload.uei === "GENLGMXSKMB4")!;
    expect(a1.payload.windowAwards).toBe(3);
    expect(a1.payload.card).toBe("first-cost-type");
    const search = calls.find((c) => String(c.url).endsWith("/spending_by_award/"))!;
    expect(search.filters).toMatchObject({ recipient_type_names: ["small_business"], award_type_codes: ["A", "B", "C", "D"] });
  });

  it("never resurfaces a recipient it has seen, and seeds the hand-built list", async () => {
    mockApi();
    const state: Record<string, unknown> = {};
    await pull({ settings: { pricing_codes: ["U", "Y"], min_interval_ms: 0 }, state });
    const seen = state.seen as Record<string, unknown>;
    expect(seen.UXNVMEZDFNF7).toMatchObject({ why: "hand-built list" });
    expect(Object.keys(seen)).toHaveLength(33 + 5);
    expect(await pull({ settings: { pricing_codes: ["U", "Y"], min_interval_ms: 0 }, state })).toEqual([]);
  });

  it("skips a seeded recipient even when the UEI is missing but the name matches", async () => {
    const award = toAward({ "Recipient Name": "Akita Innovations, L.L.C.", "Base Obligation Date": "2026-11-01", generated_internal_id: "X" }, "U");
    expect(cleanName(award.name)).toBe(cleanName("AKITA INNOVATIONS LLC"));
    expect(groupByRecipient([award, award])[0]!.awards).toHaveLength(1);
  });

  it("top returns the best undigested leads and mark-digested hides them", async () => {
    mockApi();
    const signals = await pull({ settings: { pricing_codes: ["U", "Y"], min_interval_ms: 0 }, state: {} });
    for (const s of signals) appendJsonl(resolve(DATA_DIR, "signals.jsonl"), s);
    const first = (await top({ n: 2 }, {})) as Array<Record<string, unknown>>;
    expect(first).toHaveLength(2);
    expect(Number(first[0]!.score)).toBeGreaterThanOrEqual(Number(first[1]!.score));
    expect(first[0]!.findOnLinkedIn).toMatch(/^https:\/\/www\.linkedin\.com\/search\/results\/people\/\?keywords=/);
    await markDigested({ ueis: first.map((l) => String(l.uei)), digest: "data/digests/x.md" });
    const next = (await top({ n: 10 }, {})) as Array<Record<string, unknown>>;
    expect(next).toHaveLength(3);
    expect(next.map((l) => l.uei)).not.toContain(first[0]!.uei);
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
