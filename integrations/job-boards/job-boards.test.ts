import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.GTM_DATA_DIR = ".test-data/job-boards";
});
import { DATA_DIR } from "../../src/env.ts";
import { checkCompany, hiringLine, kindOf, names, sameName, slugsFor } from "./boards.ts";
import integration from "./index.ts";

const fx = (f: string) => readFileSync(resolve(import.meta.dirname, "fixtures", f), "utf8");
const notFound = () => new Response(JSON.stringify({ status: 404, error: "Job board not found" }), { status: 404 });

/** Routes board URLs to fixtures. `boards` maps "<board>:<slug>" to the fixture bodies; anything else is a 404. */
function mockBoards(boards: Record<string, string[]>, calls: string[] = [], status: Record<string, number> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(url);
      const gh = url.match(/greenhouse\.io\/v1\/boards\/([^/]+)(\/jobs)?$/);
      const lv = url.match(/api\.lever\.co\/v0\/postings\/([^?]+)/);
      const ab = url.match(/posting-api\/job-board\/([^?]+)/);
      const [board, slug] = gh ? ["greenhouse", gh[1]] : lv ? ["lever", lv[1]] : ab ? ["ashby", ab[1]] : ["", ""];
      const key = `${board}:${slug}`;
      if (status[key]) return new Response("slow down", { status: status[key] });
      const bodies = boards[key];
      if (!bodies) return notFound();
      return new Response(board === "greenhouse" && gh?.[2] ? bodies[1]! : bodies[0]!, { status: 200 });
    }),
  );
}

const fast = { minIntervalMs: 0 };

beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

describe("job-boards slugs and titles", () => {
  it("guesses slugs from the website and the name, most specific first", () => {
    expect(slugsFor("EXAMPLE AVIONICS INC", "https://www.exampleav.com/about")).toEqual(["exampleav", "exampleavionics", "example-avionics"]);
    expect(slugsFor("Toyon Research Corporation")).toEqual(["toyonresearch", "toyon-research"]);
    // One distinctive word is never guessed on its own: "stealth" and "capital" belong to other companies.
    expect(slugsFor("STEALTH SOLUTIONS INC")).toEqual(["stealthsolutions", "stealth-solutions"]);
    // A short generic-looking core word is not guessed on its own.
    expect(slugsFor("Ace Systems LLC")).toEqual(["acesystems", "ace-systems"]);
  });

  it("flags AI, data, integration and software titles and skips interns and other roles", () => {
    expect(kindOf("Senior Machine Learning Engineer")).toBe("ai");
    expect(kindOf("ML Software Engineer")).toBe("ai");
    expect(kindOf("Data Engineer")).toBe("data");
    expect(kindOf("Systems Integration Engineer")).toBe("integration");
    expect(kindOf("Software Engineer II")).toBe("software");
    expect(kindOf("Software Engineering Intern")).toBeNull();
    expect(kindOf("Staff Accountant")).toBeNull();
    expect(kindOf("Mail Clerk")).toBeNull();
  });

  it("matches a board to a company by its distinctive words", () => {
    expect(names("Example Avionics", "EXAMPLE AVIONICS INC")).toBe(true);
    expect(names("Someone Else Inc makes payroll software.", "EXAMPLE AVIONICS INC")).toBe(false);
    // Real false positives from the first live run: one common word is not a match.
    expect(names("We are a startup in stealth building agents.", "STEALTH SOLUTIONS INC")).toBe(false);
    expect(names("Backed by top venture capital firms.", "CAPITAL TECHNOLOGY GROUP LLC")).toBe(false);
    expect(names("Capital Technology Group is hiring.", "CAPITAL TECHNOLOGY GROUP LLC")).toBe(true);
    expect(sameName("Advanced Space", "ADVANCED SPACE LLC")).toBe(true);
    expect(sameName("Toyon Research Corporation", "TOYON RESEARCH CORP")).toBe(true);
    expect(sameName("S.H.I.E.L.D.", "SHIELD AI")).toBe(false);
    expect(sameName("Stealth", "STEALTH SOLUTIONS INC")).toBe(false);
  });
});

describe("job-boards check", () => {
  it("finds a confirmed Greenhouse board, flags engineering posts and caches the misses", async () => {
    const calls: string[] = [];
    mockBoards({ "greenhouse:exampleavionics": [fx("greenhouse-board.json"), fx("greenhouse-jobs.json")] }, calls);
    const c = await checkCompany("EXAMPLE AVIONICS INC", undefined, fast);
    expect(c.boards).toEqual([{ board: "greenhouse", slug: "exampleavionics", url: "https://boards.greenhouse.io/exampleavionics", name: "Example Avionics", confirmed: true, openJobs: 6 }]);
    expect(c.counts).toEqual({ ai: 1, data: 1, integration: 1, software: 1 });
    expect(c.flagged.map((p) => p.title)).not.toContain("Staff Accountant");
    expect(hiringLine(c)).toBe("hiring 1 AI or ML, 1 data, 1 integration or systems and 1 software engineers");
    expect(c.limited).toBe(false);

    const cache = JSON.parse(readFileSync(resolve(DATA_DIR, "state", "job-boards.json"), "utf8"));
    expect(cache["lever:exampleavionics"]).toMatchObject({ status: "miss" });
    expect(cache["greenhouse:exampleavionics"]).toMatchObject({ status: "hit", name: "Example Avionics" });

    const before = calls.length;
    await checkCompany("EXAMPLE AVIONICS INC", undefined, fast);
    expect(calls.length).toBe(before);
  });

  it("retries a cached miss after its time to live", async () => {
    const calls: string[] = [];
    mockBoards({}, calls);
    await checkCompany("Example Robotics", undefined, { ...fast, now: new Date("2026-11-01T00:00:00Z") });
    const first = calls.length;
    await checkCompany("Example Robotics", undefined, { ...fast, now: new Date("2026-11-20T00:00:00Z") });
    expect(calls.length).toBe(first);
    await checkCompany("Example Robotics", undefined, { ...fast, now: new Date("2026-12-05T00:00:00Z") });
    expect(calls.length).toBe(first * 2);
  });

  it("confirms Lever by post text and ignores an Ashby board that names someone else", async () => {
    mockBoards({ "lever:examplerobotics": [fx("lever-postings.json")], "ashby:examplerobotics": [fx("ashby-board.json")] });
    const c = await checkCompany("Example Robotics LLC", undefined, fast);
    expect(c.boards.find((b) => b.board === "lever")).toMatchObject({ confirmed: true, openJobs: 2 });
    expect(c.boards.find((b) => b.board === "ashby")).toMatchObject({ confirmed: false });
    expect(c.counts).toEqual({ ai: 1, data: 0, integration: 0, software: 0 });
    expect(c.flagged.every((p) => p.board === "lever")).toBe(true);
  });

  it("marks a rate-limited board and does not cache it", async () => {
    mockBoards({}, [], { "greenhouse:examplerobotics": 429 });
    const c = await checkCompany("Example Robotics", undefined, fast);
    expect(c.limited).toBe(true);
    const cache = JSON.parse(readFileSync(resolve(DATA_DIR, "state", "job-boards.json"), "utf8"));
    expect(cache["greenhouse:examplerobotics"]).toBeUndefined();
    expect(cache["lever:examplerobotics"]).toMatchObject({ status: "miss" });
  });

  it("the check action returns a plain line", async () => {
    mockBoards({ "greenhouse:exampleav": [fx("greenhouse-board.json"), fx("greenhouse-jobs.json")] });
    const out = (await integration.actions!.check!({ company: "Example Avionics, Inc.", website: "exampleav.com" }, { min_interval_ms: 0 })) as { line: string; slugs: string[] };
    expect(out.slugs[0]).toBe("exampleav");
    expect(out.line).toMatch(/^hiring /);
  });
});
