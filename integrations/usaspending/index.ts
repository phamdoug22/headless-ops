import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { readJson, readJsonl, writeJson } from "../../src/persist.ts";
import { makeSignal } from "../../src/signals.ts";
import type { Integration, PullContext, Settings, Signal } from "../../src/types.ts";
import { PRICING, countContracts, pace, dayBefore, isoDay, newAwards, type Award } from "./api.ts";
import { readDigestInput, writeDigest } from "./digest.ts";
import { phaseOf, score, weightsFrom, type Facts } from "./score.ts";
import { cleanName, keyOf, mapLimit, seed, type Seen } from "./recipients.ts";
import { HELD_EVENT, pullHeld } from "./held.ts";
import { SET_ASIDE_EVENT, pullSetAside } from "./set-aside.ts";

export { cleanName, keyOf } from "./recipients.ts";
export { SET_ASIDE_EVENT } from "./set-aside.ts";

export const EVENT = "usaspending.award.new";
const FY2021 = "2020-10-01";
const FY2008 = "2007-10-01";

interface Group {
  key: string;
  awards: Award[];
  best: Award;
  earliest: string;
  phase2: boolean;
  sbir: boolean;
}

/** One group per recipient. The best award leads: Phase II, then cost-type over T&M, then size. */
export function groupByRecipient(awards: Award[]): Group[] {
  const byKey = new Map<string, Award[]>();
  for (const a of awards) {
    const k = keyOf(a.uei, a.name);
    const list = byKey.get(k) ?? [];
    if (!list.some((x) => x.generatedId === a.generatedId)) list.push(a);
    byKey.set(k, list);
  }
  return [...byKey].map(([key, list]) => {
    const rank = (a: Award) => (phaseOf(a.description).phase2 ? 4 : 0) + (phaseOf(a.description).sbir ? 2 : 0) + (a.pricing === "Y" || a.pricing === "Z" ? 0 : 1);
    const sorted = [...list].sort((a, b) => rank(b) - rank(a) || b.amount - a.amount);
    const phases = list.map((a) => phaseOf(a.description));
    return {
      key,
      awards: list,
      best: sorted[0]!,
      earliest: list.map((a) => a.signedOn).sort()[0]!,
      phase2: phases.some((p) => p.phase2),
      sbir: phases.some((p) => p.sbir),
    };
  });
}

const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? (v as string[]) : fallback);

const lensOn = (v: unknown, unset: boolean) => (v && typeof v === "object" ? (v as Record<string, unknown>).enabled !== false : unset);

/**
 * Three lenses. The ICS lenses (new cost-type awards, held money) and the bid-team lens (set-aside services
 * firms matched to open SAM.gov bids). `new_award` runs unless `enabled: false`; the other two run only when set.
 */
export async function pull(ctx: PullContext): Promise<Signal[]> {
  const out: Signal[] = [];
  if (lensOn(ctx.settings.new_award, true)) out.push(...(await pullNew(ctx)));
  if (lensOn(ctx.settings.held_money, false)) out.push(...(await pullHeld(ctx)));
  if (lensOn(ctx.settings.set_aside, false)) out.push(...(await pullSetAside(ctx)));
  return out;
}

/** The new-award lens: first cost-type, Phase II and T&M awards signed in the lookback window. */
export async function pullNew(ctx: PullContext): Promise<Signal[]> {
  const s = ctx.settings;
  const lookbackDays = Number(s.lookback_days ?? 120);
  const codes = list(s.pricing_codes, Object.keys(PRICING)).filter((c) => PRICING[c]);
  const maxPages = Number(s.max_pages ?? 20);
  const minAward = Number(s.min_award ?? 150_000);
  const maxLookups = Number(s.max_lookups ?? 200);
  const maxWindowAwards = Number(s.max_window_awards ?? 6);
  const minScore = Number(s.min_score ?? 0);
  const concurrency = Number(s.concurrency ?? 2);
  pace(Number(s.min_interval_ms ?? 2000));
  const exclude = new RegExp(String(s.exclude_names ?? "UNIVERSITY|COLLEGE|SCHOOL OF|RESEARCH FOUNDATION|REGENTS|\\bJV\\d*\\b|JOINT VENTURE"), "i");
  const weights = weightsFrom(s.weights);
  const now = new Date();
  const end = isoDay(now);
  const start = isoDay(new Date(now.getTime() - lookbackDays * 86_400_000));

  seed(ctx.state);
  const seen = ctx.state.seen as Record<string, Seen>;
  const seenNames = ctx.state.seenNames as Record<string, string>;
  const mark = (g: Group, why: string) => {
    seen[g.key] = { name: g.best.name, at: now.toISOString(), why };
    seenNames[cleanName(g.best.name)] = g.key;
  };

  const awards: Award[] = [];
  for (const code of codes) awards.push(...(await newAwards(code, start, end, maxPages, minAward)));

  const fresh = groupByRecipient(awards).filter((g) => !seen[g.key] && !seenNames[cleanName(g.best.name)]);
  for (const g of fresh.filter((g) => exclude.test(g.best.name))) mark(g, "excluded name");
  for (const g of fresh.filter((g) => g.awards.length > maxWindowAwards)) mark(g, `${g.awards.length} new awards in the window`);
  const candidates = fresh
    .filter((g) => !exclude.test(g.best.name) && g.awards.length <= maxWindowAwards)
    .sort((a, b) => Number(b.phase2) - Number(a.phase2) || Number(b.sbir) - Number(a.sbir) || b.best.amount - a.best.amount)
    .slice(0, maxLookups);

  const costCodes = Object.keys(PRICING);
  const signals: Signal[] = [];
  await mapLimit(candidates, concurrency, async (g) => {
    const a = g.best;
    const before = dayBefore(g.earliest);
    // The cost-type history only matters for firms under the contract ceiling, so skip that call for the rest.
    const ceiling = weights.prior_contracts.at(-1)?.max ?? Infinity;
    let priorContracts: number | null = null;
    let priorCostType: number | null = null;
    try {
      priorContracts = a.uei ? await countContracts(a.uei, FY2021, before) : null;
      priorCostType = a.uei && priorContracts !== null && priorContracts <= ceiling ? await countContracts(a.uei, FY2008, before, costCodes) : null;
    } catch (err) {
      // Not marked seen, so the next run tries again.
      console.warn(`[usaspending] lookup ${a.uei} failed: ${err instanceof Error ? err.message : err}`);
      return;
    }
    const facts: Facts = {
      pricing: a.pricing,
      phase2: g.phase2,
      sbir: g.sbir,
      priorContracts,
      priorCostType,
      daysSinceAward: Math.max(0, Math.round((now.getTime() - Date.parse(`${a.signedOn}T00:00:00Z`)) / 86_400_000)),
      amount: a.amount,
      agency: a.agency,
      naics: a.naics,
      windowAwards: g.awards.length,
    };
    const result = score(facts, weights);
    mark(g, result.disqualified ?? `scored ${result.score}`);
    if (result.disqualified || result.score < minScore) return;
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
          naics: a.naics,
          naicsDescription: a.naicsDescription,
          agency: a.agency,
          subAgency: a.subAgency,
          signedOn: a.signedOn,
          startDate: a.startDate,
          awardId: a.awardId,
          awardUrl: a.url,
          pricingType: PRICING[a.pricing],
          description: a.description,
          ...facts,
          score: result.score,
          reasons: result.reasons,
          card: result.card,
        },
        a.signedOn ? `${a.signedOn}T00:00:00Z` : undefined,
      ),
    );
  });

  ctx.state.lastRun = { at: now.toISOString(), window: [start, end], awards: awards.length, recipients: fresh.length, looked_up: candidates.length, emitted: signals.length };
  return signals.sort((x, y) => Number(y.payload.score) - Number(x.payload.score));
}

const DIGESTED = () => resolve(DATA_DIR, "state", "usaspending-digested.json");

/** The top `n` scored leads from recent pulls that no digest has used yet. `lens: "held"` or `"set-aside"` reads that lens. */
export async function top(input: Record<string, unknown>, _settings: Settings): Promise<unknown> {
  const n = Number(input.n ?? 15);
  const lens = String(input.lens ?? "");
  const event = lens === "held" || lens === "held-money" ? HELD_EVENT : lens === "set-aside" || lens === "fed-set-aside-services" ? SET_ASIDE_EVENT : EVENT;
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
