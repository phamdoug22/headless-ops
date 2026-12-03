import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/usaspending-set-aside";
});
import { DATA_DIR } from "../../src/env.ts";
import { pull } from "./index.ts";
import { NO_KEY_LOG, SET_ASIDE_EVENT, pullSetAside } from "./set-aside.ts";
import { isServices, matchBids, openBids, plainAgency, samDate, toOpportunity } from "./sam.ts";

const dir = resolve(import.meta.dirname, "fixtures");
const awards = readFileSync(resolve(dir, "awards-set-aside.json"), "utf8");
const sam = readFileSync(resolve(dir, "sam-opportunities.json"), "utf8");
const NOW = new Date("2026-12-02T12:00:00Z");
const KEY = "test-sam-key-not-real";
const settings = { min_interval_ms: 0, set_aside: { naics_prefixes: ["561", "541"] } };

interface Call { url: string; headers: Record<string, string>; body?: Record<string, unknown> }
function mockApis(calls: Call[], samStatus = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith("https://api.sam.gov/")) {
        return samStatus === 200 ? new Response(sam, { status: 200 }) : new Response('{"error":{"code":"API_KEY_INVALID"}}', { status: samStatus });
      }
      return new Response(awards, { status: 200 });
    }),
  );
}

beforeEach(() => {
  rmSync(DATA_DIR, { recursive: true, force: true });
  delete process.env.SAM_API_KEY;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.SAM_API_KEY;
});

describe("sam.gov opportunities", () => {
  const opps = (JSON.parse(sam).opportunitiesData as Array<Record<string, unknown>>).map(toOpportunity);

  it("reads a notice into plain fields", () => {
    expect(opps[0]).toMatchObject({ noticeId: "a001", agency: "Department of Veterans Affairs", setAsideCode: "SBA", naics: "561720", psc: "S201", state: "TX", city: "Laredo", active: true });
    expect(plainAgency("DEPT OF DEFENSE.DEPT OF THE ARMY.W6QK ACC-PICA")).toBe("Dept of the Army");
    expect(samDate(NOW)).toBe("12/02/2026");
    expect(isServices({ psc: "S201" })).toBe(true);
    expect(isServices({ psc: "5306" })).toBe(false);
    expect(isServices({ naics: "332722" })).toBe(false);
  });

  it("keeps open services set-asides under the cap with time left, never DLA", () => {
    const open = openBids(opps, NOW, { minDaysLeft: 5, maxValue: 350_000, excludeAgencies: /DEFENSE LOGISTICS/i, setAsideOnly: true });
    expect(open.map((o) => o.noticeId)).toEqual(["a001", "a002", "a003", "a008", "a009"]);
  });

  it("matches by NAICS or PSC family, in state or with no place named", () => {
    const open = openBids(opps, NOW, { minDaysLeft: 5, maxValue: 350_000, excludeAgencies: /DEFENSE LOGISTICS/i, setAsideOnly: true });
    const got = matchBids({ naics: ["561720"], psc: ["S201"], state: "TX" }, open, 3);
    expect(got.map((b) => b.title)).toEqual([
      "Janitorial Services, Example VA Outpatient Clinic",
      "Custodial Services, Example Army Reserve Center",
      "Floor Care, Example Federal Building",
    ]);
    expect(got[0]).toMatchObject({ agency: "Department of Veterans Affairs", dueDate: "2026-12-19", place: "Laredo, TX" });
    expect(matchBids({ naics: ["541512"], psc: ["DA01"], state: "ID" }, open, 3)).toEqual([]);
  });
});

describe("fed-set-aside-services lens", () => {
  it("skips with a clear log line and no calls when SAM_API_KEY is missing", async () => {
    const calls: Call[] = [];
    mockApis(calls);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const state: Record<string, unknown> = {};
    expect(await pullSetAside({ settings, state }, NOW)).toEqual([]);
    expect(log).toHaveBeenCalledWith(NO_KEY_LOG);
    expect(calls).toHaveLength(0);
    expect(state.setAsideLastRun).toMatchObject({ skipped: "SAM_API_KEY is not set" });
  });

  it("finds small set-aside services firms and names open bids that fit", async () => {
    process.env.SAM_API_KEY = KEY;
    vi.spyOn(console, "log").mockImplementation(() => {});
    const calls: Call[] = [];
    mockApis(calls);
    const state: Record<string, unknown> = {};
    const signals = await pullSetAside({ settings, state }, NOW);
    expect(signals.map((s) => s.payload.name)).toEqual(["EXAMPLE JANITORIAL GROUP LLC", "SAMPLE GROUNDS CO"]);
    const jan = signals[0]!;
    expect(jan.event).toBe(SET_ASIDE_EVENT);
    expect(jan.payload).toMatchObject({ uei: "EXJAN0000001", state: "TX", windowAwards: 2, card: "fed-set-aside-services", score: 70 });
    expect((jan.payload.bids as Array<{ title: string }>).map((b) => b.title)[0]).toBe("Janitorial Services, Example VA Outpatient Clinic");
    expect((signals[1]!.payload.bids as unknown[]).length).toBe(2);

    const samCalls = calls.filter((c) => c.url.startsWith("https://api.sam.gov/"));
    expect(samCalls).toHaveLength(2);
    for (const c of samCalls) {
      expect(c.url).not.toContain(KEY);
      expect(c.headers["X-Api-Key"]).toBe(KEY);
    }
    const search = calls.find((c) => c.url.endsWith("/spending_by_award/"))!;
    expect(search.body!.filters).toMatchObject({ recipient_type_names: ["small_business"], naics_codes: { require: ["561", "541"] } });
    expect((search.body!.filters as Record<string, unknown>).set_aside_type_codes).toContain("SBA");

    // Seen firms stay quiet, the IT firm with no fit stays unseen, and SAM is served from cache.
    calls.length = 0;
    expect(await pullSetAside({ settings, state }, NOW)).toEqual([]);
    expect(calls.filter((c) => c.url.startsWith("https://api.sam.gov/"))).toHaveLength(0);
    expect(Object.keys(state.setAsideSeen as object).sort()).toEqual(["EXGRD0000002", "EXJAN0000001"]);
  });

  it("skips the lens, without leaking the key, when SAM.gov refuses", async () => {
    process.env.SAM_API_KEY = KEY;
    mockApis([], 403);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await pullSetAside({ settings, state: {} }, NOW)).toEqual([]);
    const said = warn.mock.calls.flat().join(" ");
    expect(said).toMatch(/SAM\.gov fetch failed, lens skipped: .*403/);
    expect(said).not.toContain(KEY);
  });

  it("runs from the main pull only when set_aside is set, and the ICS lenses can be turned off", async () => {
    process.env.SAM_API_KEY = KEY;
    vi.spyOn(console, "log").mockImplementation(() => {});
    const calls: Call[] = [];
    mockApis(calls);
    const signals = await pull({ settings: { ...settings, new_award: { enabled: false }, held_money: { enabled: false } }, state: {} });
    expect(signals.every((s) => s.event === SET_ASIDE_EVENT)).toBe(true);
    expect(calls.some((c) => c.url.endsWith("/spending_by_award_count/"))).toBe(false);
    expect(calls.every((c) => !(c.body?.filters as Record<string, unknown> | undefined)?.contract_pricing_type_codes)).toBe(true);
  });
});
