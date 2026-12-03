/**
 * Texas ESBD bids for the Texas HUB lens.
 *
 * The listing at txsmartbuy.gov/esbd is public and needs no login, but the site's robots.txt says
 * "Disallow: /" to every crawler, so this pull does not fetch it. A person clicks "Export to CSV" (or saves
 * the page) and drops the file in data/inbox/esbd/. The pull reads new files there, keeps the open bids in
 * its state, and emits one signal per new bid in a trade we serve.
 *
 * TODO: a live feed. Options, in order: a public data feed or API from the Comptroller (none found on
 * data.texas.gov as of Dec 2026), written permission to fetch the listing, or the city and county portals
 * that publish open bids with no crawler ban. Until then `live_fetch: true` only logs this note.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { readJson } from "../../src/persist.ts";
import { makeSignal } from "../../src/signals.ts";
import type { Integration, PullContext, Signal } from "../../src/types.ts";
import { parseEsbdCsv, parseEsbdHtml, type EsbdBid } from "./parse.ts";
import { TRADES, isOpen, matchTrade, tradesOf } from "./trades.ts";

export const EVENT = "texas-esbd.bid.open";
export const CARD = "tx-hub-facilities";

export const LIVE_FETCH_NOTE =
  "[texas-esbd] live fetch is off: txsmartbuy.gov robots.txt disallows all crawlers. " +
  "Open https://www.txsmartbuy.gov/esbd, click Export to CSV, and drop the file in data/inbox/esbd/.";

export function inboxDir(settings: Record<string, unknown>): string {
  return resolve(DATA_DIR, String(settings.inbox_dir ?? "inbox/esbd"));
}

const today = (now: Date) => now.toISOString().slice(0, 10);

/** Read one dropped file. `.csv` is the export; `.html`/`.htm` is the saved listing page. */
export function readDrop(path: string, agencies: Record<string, string>): { bids: EsbdBid[]; agencies: Record<string, string> } {
  const body = readFileSync(path, "utf8");
  if (/\.html?$/i.test(path)) return parseEsbdHtml(body);
  return { bids: parseEsbdCsv(body, agencies), agencies: {} };
}

export async function pull(ctx: PullContext, now = new Date()): Promise<Signal[]> {
  const s = ctx.settings;
  if (s.live_fetch === true) console.warn(LIVE_FETCH_NOTE);
  const dir = inboxDir(s);
  const minDaysLeft = Number(s.min_days_left ?? 5);
  const trades = Array.isArray(s.trades) ? (s.trades as string[]).filter((t) => TRADES[t]) : Object.keys(TRADES);
  const processed = ((ctx.state.processed ??= {}) as Record<string, string>);
  const agencies = ((ctx.state.agencies ??= {}) as Record<string, string>);
  const bids = ((ctx.state.bids ??= {}) as Record<string, EsbdBid>);
  const seen = ((ctx.state.seen ??= {}) as Record<string, string>);

  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(csv|html?)$/i.test(f)).sort() : [];
  const fresh = files.filter((f) => {
    const st = statSync(resolve(dir, f));
    return processed[f] !== `${st.size}:${st.mtimeMs}`;
  });
  if (!fresh.length) {
    console.log(files.length ? "[texas-esbd] no new files in the inbox" : `[texas-esbd] inbox is empty (${dir}). ${LIVE_FETCH_NOTE.replace("[texas-esbd] ", "")}`);
  }

  // HTML pages first: they carry the agency number -> name list that the CSV may lack.
  for (const f of [...fresh].sort((a, b) => Number(/\.csv$/i.test(a)) - Number(/\.csv$/i.test(b)))) {
    const path = resolve(dir, f);
    try {
      const got = readDrop(path, agencies);
      Object.assign(agencies, got.agencies);
      for (const b of got.bids) bids[b.id] = { ...bids[b.id], ...b, agency: b.agency || bids[b.id]?.agency || "" };
      const st = statSync(path);
      processed[f] = `${st.size}:${st.mtimeMs}`;
      console.log(`[texas-esbd] read ${got.bids.length} bids from ${f}`);
    } catch (err) {
      console.warn(`[texas-esbd] could not read ${f}: ${err instanceof Error ? err.message : err}`);
    }
  }

  const day = today(now);
  for (const [id, b] of Object.entries(bids)) if (!isOpen(b, day, 0)) delete bids[id];

  const signals: Signal[] = [];
  for (const b of Object.values(bids)) {
    if (seen[b.id] || !isOpen(b, day, minDaysLeft)) continue;
    const t = tradesOf(b).filter((x) => trades.includes(x));
    if (!t.length) continue;
    seen[b.id] = now.toISOString();
    signals.push(makeSignal("texas-esbd", EVENT, { company: b.agency, url: b.url }, { ...b, trades: t, card: CARD }, b.postedDate ? `${b.postedDate}T00:00:00Z` : undefined));
  }
  ctx.state.lastRun = { at: now.toISOString(), files: fresh.length, open: Object.keys(bids).length, emitted: signals.length };
  return signals.sort((a, b) => String(a.payload.dueDate).localeCompare(String(b.payload.dueDate)));
}

const STATE = () => resolve(DATA_DIR, "state", "texas-esbd.json");

const integration: Integration = {
  pull,
  actions: {
    /** { trade?, keywords?, near?, n? } -> open bids with time left to prepare, near ones first, then soonest due. */
    async open(input, settings) {
      const st = readJson<{ bids?: Record<string, EsbdBid> }>(STATE(), {});
      const day = today(new Date());
      const minDaysLeft = Number(settings.min_days_left ?? 5);
      const open = Object.values(st.bids ?? {}).filter((b) => isOpen(b, day, minDaysLeft));
      const trade = typeof input.trade === "string" && input.trade ? input.trade : undefined;
      if (trade && !TRADES[trade]) throw new Error(`unknown trade "${trade}". Known: ${Object.keys(TRADES).join(", ")}`);
      const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : []);
      return matchTrade(open, { trade, keywords: strs(input.keywords), near: strs(input.near), n: Number(input.n ?? 3) });
    },
    async trades() {
      return Object.keys(TRADES);
    },
  },
};
export default integration;
