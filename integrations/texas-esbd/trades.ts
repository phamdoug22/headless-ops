import type { EsbdBid } from "./parse.ts";

/** Trades we bid for, matched on the title (and NIGP text when the export has it). Keywords, not NIGP codes: titles are what every row has. */
export const TRADES: Record<string, RegExp> = {
  janitorial: /janitor|custodial|cleaning services?|housekeeping|floor care|carpet clean|window (wash|clean)|pressure wash|power wash/i,
  landscaping: /landscap|mowing|grounds (maint|keeping|care)|groundskeep|lawn|tree (trim|removal|service)|irrigation|vegetation|brush (clear|removal)|right.of.way maint/i,
  facilities: /facilit(y|ies) (maint|serv|repair|operat)|building (maint|repair)|\bhvac\b|plumbing|electrical (serv|repair|maint)|painting|roof(ing)? (repair|replace|serv)|pest control|concrete repair|fenc(e|ing)|flooring|generator (maint|serv)|elevator maint|handyman|repair services|maintenance services/i,
  security: /security guard|guard services|security services|unarmed|armed security|patrol services/i,
  waste: /waste (removal|collection|hauling)|trash|recycling (serv|collection)|refuse|debris removal|portable toilet|grease trap/i,
  moving: /moving services|relocation services|furniture (install|moving)|records? (storage|shredding)|shredding/i,
};

/** A goods buy, not a service: supplies, chemicals or equipment with no service word. */
const GOODS = /\b(supplies|chemicals?|products|materials|equipment|parts|vehicles?|uniforms)\b/i;
const SERVICE = /\bservices?\b|maint|repair|removal|install|mowing|clean/i;

export function tradesOf(b: Pick<EsbdBid, "title" | "nigp">): string[] {
  const hay = `${b.title} ${b.nigp ?? ""}`;
  if (GOODS.test(b.title) && !SERVICE.test(b.title)) return [];
  return Object.keys(TRADES).filter((t) => TRADES[t]!.test(hay));
}

const CLOSED = /cancel|clos|award|archiv|withdraw|expired/i;

/** Still open, and due at least `minDaysLeft` days from `today` (YYYY-MM-DD) so there is time to prepare. */
export function isOpen(b: EsbdBid, today: string, minDaysLeft: number): boolean {
  if (b.status && CLOSED.test(b.status)) return false;
  if (!b.dueDate) return false;
  const days = (Date.parse(`${b.dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days >= minDaysLeft;
}

export interface MatchInput {
  trade?: string;
  keywords?: string[];
  /** Words that mark a bid as near the firm: a city, a county, an agency. */
  near?: string[];
  n?: number;
}

/** Open bids for a trade or keywords, near ones first, then soonest due. */
export function matchTrade(bids: EsbdBid[], m: MatchInput): Array<EsbdBid & { trades: string[]; near: boolean }> {
  const kw = (m.keywords ?? []).map((k) => k.toLowerCase()).filter(Boolean);
  const near = (m.near ?? []).map((k) => k.toLowerCase()).filter(Boolean);
  return bids
    .map((b) => ({ ...b, trades: tradesOf(b), near: near.some((w) => `${b.agency} ${b.title}`.toLowerCase().includes(w)) }))
    .filter((b) => (m.trade ? b.trades.includes(m.trade) : b.trades.length > 0) && (!kw.length || kw.some((k) => b.title.toLowerCase().includes(k))))
    .sort((a, b) => Number(b.near) - Number(a.near) || (a.dueDate ?? "").localeCompare(b.dueDate ?? ""))
    .slice(0, m.n ?? 3);
}
