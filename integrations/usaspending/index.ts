import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { readJson, readJsonl, writeJson } from "../../src/persist.ts";
import { makeSignal } from "../../src/signals.ts";
import type { Integration, PullContext, Settings, Signal } from "../../src/types.ts";
import { checkCompany, hiringLine } from "../job-boards/boards.ts";
import { optionsFrom } from "../job-boards/index.ts";
import { fiscalQuarter, isoDay, naicsAwards, obligationsByQuarter, pace, quarterStart, shiftQuarter, type Award } from "./api.ts";
import { naicsField, naicsGroups, pscField, type Field } from "./codes.ts";
import { readDigestInput, writeDigest } from "./digest.ts";
import { hook, phaseOf, score, weightsFrom, type Facts } from "./score.ts";
import { cleanName, keyOf, mapLimit, seed, type Seen } from "./recipients.ts";
import { HELD_EVENT, pullHeld } from "./held.ts";

export { cleanName, keyOf } from "./recipients.ts";

/** The AI engineering lens: growing small and midsized firms in software, engineering, R&D and aerospace codes. */
export const EVENT = "usaspending.award.growth";
/** The retired incurred cost lens. Kept so `top` can still read old signals with `lens: "ics"`. */
export const ICS_EVENT = "usaspending.award.new";

interface Group {
  key: string;
  awards: Award[];
  best: Award;
  amount: number;
  phase2: boolean;
  phase3: boolean;
  sbir: boolean;
}

/** One group per recipient. The lead award is a Phase III or II if any, then the biggest. */
export function groupByRecipient(awards: Award[]): Group[] {
  const byKey = new Map<string, Award[]>();
  for (const a of awards) {
    const k = keyOf(a.uei, a.name);
    const list = byKey.get(k) ?? [];
    if (!list.some((x) => x.generatedId === a.generatedId)) list.push(a);
    byKey.set(k, list);
  }
  return [...byKey].map(([key, list]) => {
    const rank = (a: Award) => {
      const p = phaseOf(a.description);
      return (p.phase3 ? 2 : 0) + (p.phase2 ? 1 : 0);
    };
    const sorted = [...list].sort((a, b) => rank(b) - rank(a) || b.amount - a.amount);
    const phases = list.map((a) => phaseOf(a.description));
    return {
      key,
      awards: list,
      best: sorted[0]!,
      amount: list.reduce((n, a) => n + a.amount, 0),
      phase2: phases.some((p) => p.phase2),
      phase3: phases.some((p) => p.phase3),
      sbir: phases.some((p) => p.sbir),
    };
  });
}

/** Both lenses: the growth lens, then held money when `held_money` is set and not disabled. */
export async function pull(ctx: PullContext): Promise<Signal[]> {
  const fresh = await pullGrowth(ctx);
  const h = ctx.settings.held_money as Record<string, unknown> | undefined;
  if (!h || h.enabled === false) return fresh;
  return [...fresh, ...(await pullHeld(ctx))];
}

const DEFAULT_EXCLUDE = "UNIVERSITY|COLLEGE|SCHOOL OF|RESEARCH FOUNDATION|REGENTS|INSTITUTE OF TECHNOLOGY|\\bJV\\d*\\b|JOINT VENTURE";

/** Sum of obligations in the last `quarters` fiscal quarters (this one included), and in the same span before. */
export function splitHistory(rows: Array<{ fy: number; q: number; amount: number }>, now: Date, quarters: number): { recent: number; prior: number } {
  const cur = fiscalQuarter(now);
  const idx = (fy: number, q: number) => fy * 4 + q - 1;
  const c = idx(cur.fy, cur.q);
  let recent = 0;
  let prior = 0;
  for (const r of rows) {
    const back = c - idx(r.fy, r.q);
    if (back >= 0 && back < quarters) recent += r.amount;
    else if (back >= quarters && back < quarters * 2) prior += r.amount;
  }
  return { recent: Math.round(recent), prior: Math.round(prior) };
}

/** Up to `n` items, one from each bucket in turn, keeping each bucket's order. */
export function takeTurns<T>(items: T[], bucket: (t: T) => string, n: number): T[] {
  const queues = new Map<string, T[]>();
  for (const t of items) {
    const k = bucket(t);
    queues.set(k, [...(queues.get(k) ?? []), t]);
  }
  const out: T[] = [];
  while (out.length < n && [...queues.values()].some((q) => q.length)) {
    for (const q of queues.values()) if (q.length && out.length < n) out.push(q.shift()!);
  }
  return out;
}

/**
 * The growth lens. New awards in the lookback window to small businesses in software, engineering, R&D and aerospace NAICS
 * codes, any pricing. Each recipient's contract history (by quarter) gives growth and a rough size. Firms that scored too low
 * are checked again after `recheck_days`; firms that were emitted never come back.
 */
export async function pullGrowth(ctx: PullContext, now = new Date()): Promise<Signal[]> {
  const s = ctx.settings;
  const lookbackDays = Number(s.lookback_days ?? 210);
  const groups = naicsGroups(s.naics_groups);
  const maxPages = Number(s.max_pages ?? 5);
  const minAward = Number(s.min_award ?? 250_000);
  const maxAward = Number(s.max_award ?? 50_000_000);
  const maxLookups = Number(s.max_lookups ?? 150);
  const historyMonths = Number(s.history_months ?? 18);
  const quarters = Math.max(1, Math.round(historyMonths / 3));
  const recheckDays = Number(s.recheck_days ?? 90);
  const minScore = Number(s.min_score ?? 0);
  const concurrency = Number(s.concurrency ?? 2);
  pace(Number(s.min_interval_ms ?? 2000));
  const exclude = new RegExp(String(s.exclude_names ?? DEFAULT_EXCLUDE), "i");
  const weights = weightsFrom(s.weights);
  const end = isoDay(now);
  const start = isoDay(new Date(now.getTime() - lookbackDays * 86_400_000));

  seed(ctx.state);
  const handBuilt = ctx.state.seen as Record<string, Seen>;
  const handNames = ctx.state.seenNames as Record<string, string>;
  const seen = (ctx.state.growthSeen ??= {}) as Record<string, Seen>;
  const isSeen = (g: Group) => {
    if (handBuilt[g.key]?.why === "hand-built list" || handBuilt[handNames[cleanName(g.best.name)] ?? ""]?.why === "hand-built list") return true;
    const e = seen[g.key];
    if (!e) return false;
    return e.why.startsWith("emitted") || now.getTime() - Date.parse(e.at) < recheckDays * 86_400_000;
  };
  const mark = (g: Group, why: string) => {
    seen[g.key] = { name: g.best.name, at: now.toISOString(), why };
  };

  const awards: Award[] = [];
  for (const [field, codes] of Object.entries(groups) as Array<[Field, string[]]>) {
    if (!codes.length) continue;
    try {
      awards.push(...(await naicsAwards(codes, start, end, maxPages, minAward, maxAward)));
    } catch (err) {
      console.warn(`[usaspending] ${field} search failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  const fresh = groupByRecipient(awards).filter((g) => !isSeen(g));
  for (const g of fresh.filter((g) => exclude.test(g.best.name))) mark(g, "excluded name");

  const factsOf = (g: Group, recent: number | null, prior: number | null): Facts => {
    const a = g.best;
    return {
      naics: a.naics,
      psc: a.psc,
      description: a.description,
      field: naicsField(a.naics, groups),
      pscField: pscField(a.psc),
      phase2: g.phase2,
      phase3: g.phase3,
      sbir: g.sbir,
      agency: a.agency,
      amount: a.amount,
      windowAwards: g.awards.length,
      windowAmount: g.amount,
      daysSinceAward: Math.max(0, Math.round((now.getTime() - Date.parse(`${a.signedOn}T00:00:00Z`)) / 86_400_000)),
      recent,
      prior,
      historyMonths,
    };
  };

  // The history lookups are the slow part, so spend them on the firms that already look best from their awards alone,
  // taking turns across fields so SBIR-heavy R&D does not crowd out software, engineering and aerospace.
  const ranked = fresh
    .filter((g) => !exclude.test(g.best.name))
    .map((g) => ({ g, pre: score(factsOf(g, null, null), weights).score }))
    .sort((a, b) => b.pre - a.pre || b.g.amount - a.g.amount);
  const candidates = takeTurns(ranked, (x) => naicsField(x.g.best.naics, groups) ?? pscField(x.g.best.psc) ?? "other", maxLookups).map((x) => x.g);

  const cur = fiscalQuarter(now);
  const first = shiftQuarter(cur.fy, cur.q, -(quarters * 2 - 1));
  const historyStart = quarterStart(first.fy, first.q);

  const signals: Signal[] = [];
  await mapLimit(candidates, concurrency, async (g) => {
    const a = g.best;
    let recent: number | null = null;
    let prior: number | null = null;
    if (a.uei) {
      try {
        ({ recent, prior } = splitHistory(await obligationsByQuarter(a.uei, historyStart, end), now, quarters));
      } catch (err) {
        // Not marked seen, so the next run tries again.
        console.warn(`[usaspending] history ${a.uei} failed: ${err instanceof Error ? err.message : err}`);
        return;
      }
    }
    const facts = factsOf(g, recent, prior);
    const result = score(facts, weights);
    if (result.disqualified || result.score < minScore) {
      mark(g, result.disqualified ?? `scored ${result.score}`);
      return;
    }
    mark(g, `emitted, scored ${result.score}`);
    signals.push(
      makeSignal(
        "usaspending",
        EVENT,
        { company: a.name, url: a.url },
        {
          uei: a.uei,
          name: a.name,
          location: [a.city, a.state].filter(Boolean).join(", "),
          city: a.city,
          state: a.state,
          naicsDescription: a.naicsDescription,
          subAgency: a.subAgency,
          signedOn: a.signedOn,
          startDate: a.startDate,
          endDate: a.endDate,
          awardId: a.awardId,
          awardUrl: a.url,
          description: a.description,
          ...facts,
          annual: result.annual,
          growth: result.growth,
          score: result.score,
          reasons: result.reasons,
          card: result.card,
          hook: hook(facts, a, result, weights),
        },
        a.signedOn ? `${a.signedOn}T00:00:00Z` : undefined,
      ),
    );
  });

  signals.sort((x, y) => Number(y.payload.score) - Number(x.payload.score));
  const hired = await addHiring(signals, s.hiring);
  ctx.state.lastRun = { at: now.toISOString(), window: [start, end], awards: awards.length, recipients: fresh.length, looked_up: candidates.length, emitted: signals.length, hiring_checked: hired };
  return signals.sort((x, y) => Number(y.payload.score) - Number(x.payload.score));
}

/**
 * The hiring lens: public job boards for the best `max_checks` leads, by name only (the pull has no website).
 * Points only for boards confirmed to be this company. Off unless `hiring.enabled`. Returns how many firms it checked.
 */
export async function addHiring(signals: Signal[], raw: unknown): Promise<number> {
  const h = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (h.enabled !== true) return 0;
  const maxChecks = Number(h.max_checks ?? 40);
  const aiPoints = Number(h.ai_points ?? 15);
  const otherPoints = Number(h.other_points ?? 10);
  const maxPoints = Number(h.max_points ?? 20);
  const opts = optionsFrom(h);
  const picked = signals.slice(0, maxChecks);
  for (const sig of picked) {
    const p = sig.payload;
    let c;
    try {
      c = await checkCompany(String(p.name ?? ""), undefined, opts);
    } catch (err) {
      console.warn(`[usaspending] hiring check ${p.name} failed: ${err instanceof Error ? err.message : err}`);
      continue;
    }
    const line = hiringLine(c);
    const confirmed = c.boards.filter((b) => b.confirmed);
    p.hiring = { line, boards: c.boards, flagged: c.flagged.slice(0, 6), limited: c.limited };
    if (!line) continue;
    const where = confirmed.map((b) => b.url).join(" ");
    let pts = 0;
    if (c.counts.ai) pts += aiPoints;
    if (c.counts.data + c.counts.software + c.counts.integration) pts += otherPoints;
    pts = Math.min(pts, maxPoints);
    p.score = Number(p.score) + pts;
    (p.reasons as string[]).push(`${line} on ${where} (+${pts})`);
    p.hook = `${String(p.hook ?? "")} They are ${line} right now.`.trim();
  }
  return picked.length;
}

const DIGESTED = () => resolve(DATA_DIR, "state", "usaspending-digested.json");

/** The top `n` scored leads from recent pulls that no digest has used yet. `lens: "held"` or `"ics"` reads a retired lens. */
export async function top(input: Record<string, unknown>, _settings: Settings): Promise<unknown> {
  const n = Number(input.n ?? 15);
  const event = input.lens === "held" || input.lens === "held-money" ? HELD_EVENT : input.lens === "ics" || input.lens === "new" ? ICS_EVENT : EVENT;
  const days = Number(input.days ?? 14);
  const cutoff = Date.now() - days * 86_400_000;
  const used = readJson<Record<string, string>>(DIGESTED(), {});
  const best = new Map<string, Signal>();
  for (const sig of readJsonl<Signal>(resolve(DATA_DIR, "signals.jsonl"))) {
    if (sig.event !== event || Date.parse(sig.receivedAt) < cutoff) continue;
    const key = keyOf(sig.payload.uei as string | undefined, String(sig.payload.name ?? ""));
    if (used[key]) continue;
    best.set(key, sig);
  }
  return [...best.values()]
    .sort((a, b) => Number(b.payload.score) - Number(a.payload.score))
    .slice(0, n)
    .map((sig) => ({
      ...sig.payload,
      signalId: sig.id,
      findOnLinkedIn: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(String(sig.payload.name ?? ""))}`,
    }));
}

/** Record that a digest used these UEIs, so `top` skips them next time. */
export async function markDigested(input: Record<string, unknown>): Promise<unknown> {
  const ueis = Array.isArray(input.ueis) ? (input.ueis as string[]) : [];
  const digest = String(input.digest ?? "");
  const used = readJson<Record<string, string>>(DIGESTED(), {});
  for (const u of ueis) used[u.startsWith("name:") ? u : u.toUpperCase()] = digest;
  writeJson(DIGESTED(), used);
  return { marked: ueis.length, total: Object.keys(used).length };
}

/** Write the day's digest (md, csv, json, plus the held-money csv) and mark every lead in it, kept or dropped, as digested. */
export async function writeDigestAction(input: Record<string, unknown>): Promise<unknown> {
  const { date, rows, dropped, held } = readDigestInput(input);
  const paths = writeDigest(date, rows, dropped, held);
  const all = [...rows, ...(held?.rows ?? [])];
  const gone = [...dropped, ...(held?.dropped ?? [])];
  const ueis = [...all.map((r) => r.UEI), ...gone.map((d) => d.uei)].filter((u): u is string => !!u);
  await markDigested({ ueis, digest: paths.md });
  return { ...paths, rows: rows.length, dropped: dropped.length, ...(held ? { held: held.rows.length, heldDropped: held.dropped.length } : {}) };
}

const integration: Integration = { pull, actions: { top, "mark-digested": markDigested, "write-digest": writeDigestAction } };
export default integration;
