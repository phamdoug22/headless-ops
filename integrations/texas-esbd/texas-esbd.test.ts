import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/texas-esbd";
});
import { DATA_DIR } from "../../src/env.ts";
import { writeJson } from "../../src/persist.ts";
import integration, { EVENT, LIVE_FETCH_NOTE, inboxDir, pull } from "./index.ts";
import { agencyNames, isoFromUs, parseCsv, parseEsbdCsv, parseEsbdHtml } from "./parse.ts";
import { isOpen, matchTrade, tradesOf } from "./trades.ts";

const fx = (f: string) => resolve(import.meta.dirname, "fixtures", f);
const html = readFileSync(fx("esbd-page.html"), "utf8");
const csv = readFileSync(fx("esbd-export.csv"), "utf8");
const NOW = new Date("2026-12-02T12:00:00Z");
const drop = (f: string) => {
  mkdirSync(inboxDir({}), { recursive: true });
  copyFileSync(fx(f), resolve(inboxDir({}), f));
};

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

describe("texas-esbd parsing", () => {
  it("reads rows and agency names from a saved listing page", () => {
    const { bids, agencies } = parseEsbdHtml(html);
    expect(agencies).toMatchObject({ "529": "Health & Human Services Commission", C9990: "Example County" });
    expect(bids).toHaveLength(6);
    expect(bids[0]).toEqual({
      id: "HHS0019001",
      title: "Janitorial Services at the Example State Supported Living Center",
      agency: "Health & Human Services Commission",
      agencyNumber: "529",
      status: "Posted",
      dueDate: "2026-12-18",
      dueTime: "2:00 PM",
      postedDate: "2026-11-20",
      url: "https://www.txsmartbuy.gov/esbd/HHS0019001",
    });
  });

  it("reads the CSV export, quotes and all, and names agencies it knows", () => {
    expect(parseCsv('a,"b ""c"", d"\r\n1,2\n')).toEqual([["a", 'b "c", d'], ["1", "2"]]);
    const bids = parseEsbdCsv(csv, agencyNames(html));
    expect(bids).toHaveLength(4);
    expect(bids[0]).toMatchObject({ id: "C9990-27-11", agency: "Example County", agencyNumber: "C9990", dueDate: "2027-01-08", nigp: "910-39" });
    expect(bids[2]!.title).toBe('Tree Trimming and Removal, "Lake Example" State Park');
    expect(() => parseEsbdCsv("Foo,Bar\n1,2")).toThrow(/no solicitation ID or title/);
  });

  it("converts US dates", () => {
    expect(isoFromUs("1/8/2027")).toBe("2027-01-08");
    expect(isoFromUs("11/29/2026 12:01 pm")).toBe("2026-11-29");
    expect(isoFromUs("soon")).toBeUndefined();
  });
});

describe("texas-esbd trades", () => {
  it("tags service work and skips goods buys", () => {
    expect(tradesOf({ title: "Janitorial Services at the Example Center" })).toEqual(["janitorial"]);
    expect(tradesOf({ title: "Mowing and Grounds Maintenance" })).toContain("landscaping");
    expect(tradesOf({ title: "Janitorial Supplies and Paper Products" })).toEqual([]);
    expect(tradesOf({ title: "Program Evaluation Consulting Services" })).toEqual([]);
  });

  it("needs an open status and time left", () => {
    const b = { id: "x", title: "t", agency: "a", url: "u", dueDate: "2026-12-10" };
    expect(isOpen(b, "2026-12-02", 5)).toBe(true);
    expect(isOpen(b, "2026-12-08", 5)).toBe(false);
    expect(isOpen({ ...b, status: "Cancelled" }, "2026-12-02", 0)).toBe(false);
  });

  it("puts bids near the firm first", () => {
    const { bids } = parseEsbdHtml(html);
    const got = matchTrade(bids, { near: ["example county"], n: 2 });
    expect(got.map((b) => b.id)[0]).toBe("IFB-C9990-27-04");
  });
});

describe("texas-esbd pull", () => {
  it("says how to feed it when the inbox is empty, and never fetches", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await pull({ settings: { live_fetch: true }, state: {} }, NOW)).toEqual([]);
    expect(log.mock.calls.flat().join(" ")).toMatch(/inbox is empty.*Export to CSV/);
    expect(warn).toHaveBeenCalledWith(LIVE_FETCH_NOTE);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("emits each open bid in our trades once, across a page and a later CSV", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const state: Record<string, unknown> = {};
    drop("esbd-page.html");
    const first = await pull({ settings: {}, state }, NOW);
    expect(first.map((s) => s.payload.id)).toEqual(["HHS0019001", "IFB-C9990-27-04"]);
    expect(first[0]!.event).toBe(EVENT);
    expect(first[0]!.payload).toMatchObject({ trades: ["janitorial"], card: "tx-hub-facilities", agency: "Health & Human Services Commission" });

    expect(await pull({ settings: {}, state }, NOW)).toEqual([]);

    drop("esbd-export.csv");
    const second = await pull({ settings: {}, state }, NOW);
    expect(second.map((s) => s.payload.id)).toEqual(["802-27-0200", "C9990-27-11"]);
    expect(second[1]!.payload.agency).toBe("Example County");

    writeJson(resolve(DATA_DIR, "state", "texas-esbd.json"), state);
    const open = (await integration.actions!.open!({ trade: "janitorial", n: 5 }, {})) as Array<{ id: string }>;
    expect(open.map((b) => b.id).sort()).toEqual(["C9990-27-11", "HHS0019001"]);
    await expect(integration.actions!.open!({ trade: "plumbing" }, {})).rejects.toThrow(/unknown trade/);
  });

  it("drops bids once they are past due", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const state: Record<string, unknown> = {};
    drop("esbd-page.html");
    await pull({ settings: {}, state }, NOW);
    await pull({ settings: {}, state }, new Date("2026-12-21T12:00:00Z"));
    expect(Object.keys(state.bids as object).sort()).toEqual(["IFB-C9990-27-04", "RFP-529-27-0007"]);
  });
});
