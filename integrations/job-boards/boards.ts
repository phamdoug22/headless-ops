import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { readJson, writeJson } from "../../src/persist.ts";

/**
 * Open job posts from public ATS boards with open JSON endpoints: Greenhouse, Lever and Ashby. No keys, no scraping,
 * never LinkedIn. We guess the board slug from the company name and website, so a hit is only "confirmed" when the
 * board's own name or its post text names the company.
 */

export type Board = "greenhouse" | "lever" | "ashby";
export type Kind = "ai" | "data" | "integration" | "software";

export interface Post {
  board: Board;
  title: string;
  kind: Kind | null;
  location?: string;
  url?: string;
}

export interface Hit {
  board: Board;
  slug: string;
  url: string;
  name?: string;
  confirmed: boolean;
  openJobs: number;
}

export interface Check {
  company: string;
  slugs: string[];
  boards: Hit[];
  flagged: Post[];
  counts: Record<Kind, number>;
  /** A board answered 429 or failed, so some slugs were not checked. Nothing about them was cached. */
  limited: boolean;
}

export interface Options {
  /** Milliseconds between calls to the same board. */
  minIntervalMs?: number;
  missTtlDays?: number;
  hitTtlHours?: number;
  maxSlugs?: number;
  boards?: Board[];
  now?: Date;
}

interface CacheEntry {
  at: string;
  status: "miss" | "hit";
  name?: string;
  posts?: Array<Omit<Post, "kind" | "board"> & { text?: string }>;
}

const CACHE = () => resolve(DATA_DIR, "state", "job-boards.json");
const HEADERS = { accept: "application/json", "user-agent": "headless-ops/0.1 (job-boards check)" };
const BOARD_URL: Record<Board, (slug: string) => string> = {
  greenhouse: (s) => `https://boards.greenhouse.io/${s}`,
  lever: (s) => `https://jobs.lever.co/${s}`,
  ashby: (s) => `https://jobs.ashbyhq.com/${s}`,
};

/** Words that say nothing about which company a board belongs to. */
const GENERIC = new Set(
  "the and of a an inc llc corp corporation co company ltd lp llp pllc pc group holdings technologies technology tech systems solutions services research labs lab laboratories engineering international global usa us america american national federal defense advanced applied integrated innovations innovation industries enterprises associates partners consulting software sciences science dynamics analytics aerospace".split(" "),
);

export function words(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** The distinctive words of a company name: suffixes and generic words dropped. */
export function core(name: string): string[] {
  return words(name).filter((w) => !GENERIC.has(w));
}

const LEGAL = /^(inc|llc|l|c|corp|corporation|co|company|ltd|lp|llp|pllc|pc|the)$/;

/** Likely board slugs, most specific first: the website's domain label, the full name joined, hyphenated, then the core words. */
export function slugsFor(company: string, website?: string, max = 4): string[] {
  const out: string[] = [];
  const push = (s: string | undefined) => {
    if (s && s.length >= 3 && /^[a-z0-9-]+$/.test(s) && !out.includes(s)) out.push(s);
  };
  if (website) {
    const host = website.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0]!.toLowerCase().replace(/^www\./, "");
    push(host.split(".").slice(0, -1).join("").replace(/[^a-z0-9-]/g, "") || undefined);
  }
  const full = words(company).filter((w) => !LEGAL.test(w));
  push(full.join(""));
  if (full.length > 1) push(full.join("-"));
  // The core words alone only when two or more are left. One word ("stealth", "capital") is a slug other companies own.
  const c = core(company);
  if (c.length > 1) push(c.join(""));
  return out.slice(0, max);
}

const KINDS: Array<[Kind, RegExp]> = [
  ["ai", /\b(machine learning|ml|ai|artificial intelligence|llm|nlp|computer vision|deep learning|mlops|gen ?ai|generative)\b/i],
  ["data", /\b(data (engineer|scientist|architect|analyst|platform)|analytics engineer|data science)\b/i],
  ["integration", /\b(integration|integrator|systems engineer|solutions engineer|interface engineer|mbse)\b/i],
  ["software", /\b(software|full[- ]?stack|back[- ]?end|front[- ]?end|devops|devsecops|platform engineer|cloud engineer|site reliability|sre|developer|programmer)\b/i],
];

/** What a job title signals, or null. Internships and non-engineering roles are null. */
export function kindOf(title: string): Kind | null {
  if (/\bintern(ship)?\b|\bco-?op\b/i.test(title)) return null;
  for (const [k, re] of KINDS) if (re.test(title)) return k;
  return null;
}

/** The name without legal suffixes, as a phrase: "capital technology group". */
export function phrase(name: string): string {
  return words(name)
    .filter((w) => !LEGAL.test(w))
    .join(" ");
}

/**
 * True when the text names the company: its full name as a phrase, or its distinctive words as a phrase when two or more
 * are left. A single common word ("stealth", "capital") never counts on its own.
 */
export function names(text: string, company: string): boolean {
  const t = ` ${words(text).join(" ")} `;
  const full = phrase(company);
  if (full && t.includes(` ${full} `)) return true;
  const c = core(company);
  return c.length > 1 && t.includes(` ${c.join(" ")} `);
}

/** A board's own name is this company: the same name, or one name is the other plus suffix words like "Inc" or "Group". */
export function sameName(board: string, company: string): boolean {
  const a = phrase(board);
  const b = phrase(company);
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.split(" ").length >= 2 && ` ${longer} `.includes(` ${shorter} `)) return true;
  return core(company).length >= 2 && core(board).join(" ") === core(company).join(" ");
}

const lastCall: Partial<Record<Board, number>> = {};

async function paced(board: Board, ms: number): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, (lastCall[board] ?? 0) + ms);
  lastCall[board] = at;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

type Fetched = { status: "hit"; name?: string; posts: NonNullable<CacheEntry["posts"]> } | { status: "miss" } | { status: "limited" };

async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, { headers: HEADERS });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

const plain = (s: unknown) => (typeof s === "string" ? s.replace(/<[^>]*>/g, " ").slice(0, 4000) : "");

async function fetchBoard(board: Board, slug: string, ms: number): Promise<Fetched> {
  const s = encodeURIComponent(slug);
  try {
    await paced(board, ms);
    if (board === "greenhouse") {
      const meta = await getJson(`https://boards-api.greenhouse.io/v1/boards/${s}`);
      if (meta.status === 404) return { status: "miss" };
      if (meta.status !== 200) return { status: "limited" };
      await paced(board, ms);
      const jobs = await getJson(`https://boards-api.greenhouse.io/v1/boards/${s}/jobs`);
      if (jobs.status !== 200) return { status: "limited" };
      const list = ((jobs.body as { jobs?: unknown[] })?.jobs ?? []) as Array<Record<string, unknown>>;
      return {
        status: "hit",
        name: String((meta.body as { name?: string })?.name ?? "") || undefined,
        posts: list.map((j) => ({ title: String(j.title ?? "").trim(), location: (j.location as { name?: string })?.name, url: j.absolute_url as string | undefined })),
      };
    }
    if (board === "lever") {
      const r = await getJson(`https://api.lever.co/v0/postings/${s}?mode=json`);
      if (r.status === 404) return { status: "miss" };
      if (r.status !== 200 || !Array.isArray(r.body)) return { status: "limited" };
      return {
        status: "hit",
        posts: (r.body as Array<Record<string, unknown>>).map((j) => ({
          title: String(j.text ?? "").trim(),
          location: (j.categories as { location?: string })?.location,
          url: j.hostedUrl as string | undefined,
          text: `${plain(j.openingPlain)} ${plain(j.descriptionPlain)} ${plain(j.additionalPlain)}`.slice(0, 4000),
        })),
      };
    }
    const r = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${s}`);
    if (r.status === 404) return { status: "miss" };
    if (r.status !== 200) return { status: "limited" };
    const list = ((r.body as { jobs?: unknown[] })?.jobs ?? []) as Array<Record<string, unknown>>;
    return {
      status: "hit",
      posts: list
        .filter((j) => j.isListed !== false)
        .map((j) => ({ title: String(j.title ?? "").trim(), location: j.location as string | undefined, url: j.jobUrl as string | undefined, text: plain(j.descriptionPlain) })),
    };
  } catch {
    return { status: "limited" };
  }
}

/** Check every likely slug on every board, reading and filling the cache. One company at a time; calls to a board are paced. */
export async function checkCompany(company: string, website?: string, o: Options = {}): Promise<Check> {
  const now = o.now ?? new Date();
  const ms = o.minIntervalMs ?? 1000;
  const missTtl = (o.missTtlDays ?? 30) * 86_400_000;
  const hitTtl = (o.hitTtlHours ?? 20) * 3_600_000;
  const boards = o.boards ?? (["greenhouse", "lever", "ashby"] as Board[]);
  const slugs = slugsFor(company, website, o.maxSlugs ?? 4);
  const cache = readJson<Record<string, CacheEntry>>(CACHE(), {});
  const out: Check = { company, slugs, boards: [], flagged: [], counts: { ai: 0, data: 0, integration: 0, software: 0 }, limited: false };
  const domain = website?.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0]!.toLowerCase().replace(/^www\./, "");

  for (const board of boards) {
    for (const slug of slugs) {
      const key = `${board}:${slug}`;
      let entry = cache[key];
      const age = entry ? now.getTime() - Date.parse(entry.at) : Infinity;
      if (!entry || age > (entry.status === "miss" ? missTtl : hitTtl)) {
        const got = await fetchBoard(board, slug, ms);
        if (got.status === "limited") {
          out.limited = true;
          continue;
        }
        entry = got.status === "miss" ? { at: now.toISOString(), status: "miss" } : { at: now.toISOString(), status: "hit", name: got.name, posts: got.posts };
        cache[key] = entry;
      }
      if (entry.status !== "hit") continue;
      const posts = entry.posts ?? [];
      const confirmed = entry.name ? sameName(entry.name, company) : posts.some((p) => (p.text && names(p.text, company)) || (!!domain && !!p.text?.includes(domain)));
      out.boards.push({ board, slug, url: BOARD_URL[board](slug), name: entry.name, confirmed, openJobs: posts.length });
      if (!confirmed) continue;
      for (const p of posts) {
        const kind = kindOf(p.title);
        if (!kind) continue;
        out.counts[kind]++;
        out.flagged.push({ board, title: p.title, kind, location: p.location, url: p.url });
      }
      break; // one confirmed board per ATS is enough
    }
  }
  writeJson(CACHE(), cache);
  out.flagged = out.flagged.slice(0, 15);
  return out;
}

/** "hiring 2 AI or ML and 3 software engineers", or "" when nothing was flagged. */
export function hiringLine(c: Pick<Check, "counts">): string {
  const parts: string[] = [];
  const label: Record<Kind, string> = { ai: "AI or ML", data: "data", integration: "integration or systems", software: "software" };
  for (const k of ["ai", "data", "integration", "software"] as Kind[]) if (c.counts[k]) parts.push(`${c.counts[k]} ${label[k]}`);
  if (!parts.length) return "";
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]!;
  const n = Object.values(c.counts).reduce((a, b) => a + b, 0);
  return `hiring ${list} engineer${n === 1 ? "" : "s"}`;
}
