import { makeSignal } from "../../src/signals.ts";
import type { PullContext, Signal } from "../../src/types.ts";
import { PRICING, countContracts, isoDay, pace, parentUeis, signedAwards, type Award } from "./api.ts";
import { HELD_CARD, heldHook, heldWeightsFrom, isEnded, scoreHeld, type HeldFacts } from "./held-score.ts";
import { cleanName, keyOf, mapLimit, seed, type Seen } from "./recipients.ts";

export const HELD_EVENT = "usaspending.award.held";
const FY2021 = "2020-10-01";

/** Fee-bearing cost-plus codes only: award fee, fixed fee, incentive fee. No-fee, cost sharing and T&M carry no fee to hold. */
export const FEE_CODES = ["R", "U", "V"];

const DEFAULT_EXCLUDE = "UNIVERSITY|COLLEGE|SCHOOL OF|RESEARCH FOUNDATION|REGENTS|\\bJV\\d*\\b|JOINT VENTURE";

export interface HeldGroup {
  key: string;
  awards: Award[];
  best: Award;
}

/** One group per recipient. The lead award is an ended one if any, then the biggest. */
export function groupHeld(awards: Award[], now: Date): HeldGroup[] {
  const byKey = new Map<string, Award[]>();
  for (const a of awards) {
    const k = keyOf(a.uei, a.name);
    const list = byKey.get(k) ?? [];
    if (!list.some((x) => x.generatedId === a.generatedId)) list.push(a);
    byKey.set(k, list);
  }
  return [...byKey].map(([key, list]) => {
    const sorted = [...list].sort((a, b) => Number(isEnded(b.endDate, now)) - Number(isEnded(a.endDate, now)) || b.amount - a.amount);
    return { key, awards: list, best: sorted[0]! };
  });
}

/** Started at least `minStartAgeDays` ago, or already ended. */
export function oldEnough(a: Award, now: Date, minStartAgeDays: number): boolean {
  if (isEnded(a.endDate, now)) return true;
  const start = a.startDate ?? a.signedOn;
  return !!start && now.getTime() - Date.parse(`${start}T00:00:00Z`) >= minStartAgeDays * 86_400_000;
}

/** Who gets the limited lookups first: ended contracts, then awards up to `checkLastOver`, then the biggest award. */
export function lookupOrder(now: Date, checkLastOver: number): (a: HeldGroup, b: HeldGroup) => number {
  const big = (g: HeldGroup) => Number(g.best.amount > checkLastOver);
  return (a, b) => Number(isEnded(b.best.endDate, now)) - Number(isEnded(a.best.endDate, now)) || big(a) - big(b) || b.best.amount - a.best.amount;
}

const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? (v as string[]) : fallback);

/**
 * The held-money lens. Small firms on older fee-bearing cost-plus contracts, ended or started 2+ years ago.
 * Shares the seen-list with the new-award lens, so nobody is surfaced twice.
 */
export async function pullHeld(ctx: PullContext, now = new Date()): Promise<Signal[]> {
  const s = ctx.settings;
  const h = (s.held_money && typeof s.held_money === "object" ? s.held_money : {}) as Record<string, unknown>;
  const codes = list(h.pricing_codes, FEE_CODES).filter((c) => FEE_CODES.includes(c));
  const signedFrom = String(h.signed_from ?? "2021-01-01");
  const minStartAgeDays = Number(h.min_start_age_days ?? 730);
  const maxPages = Number(h.max_pages ?? 100);
  const minAward = Number(h.min_award ?? 250_000);
  const maxAward = Number(h.max_award ?? 20_000_000);
  const checkLastOver = Number(h.check_last_over ?? 10_000_000);
  const maxLookups = Number(h.max_lookups ?? 120);
  const maxWindowAwards = Number(h.max_window_awards ?? 27);
  const minScore = Number(h.min_score ?? 0);
  const checkParent = h.check_parent !== false;
  const concurrency = Number(s.concurrency ?? 2);
  pace(Number(s.min_interval_ms ?? 2000));
  const exclude = new RegExp(String(s.exclude_names ?? DEFAULT_EXCLUDE), "i");
  const weights = heldWeightsFrom(h.weights);
  const today = isoDay(now);
  const signedTo = isoDay(new Date(now.getTime() - minStartAgeDays * 86_400_000));

  seed(ctx.state);
  const seen = ctx.state.seen as Record<string, Seen>;
  const seenNames = ctx.state.seenNames as Record<string, string>;
  const mark = (g: HeldGroup, why: string) => {
    seen[g.key] = { name: g.best.name, at: now.toISOString(), why: `held money: ${why}` };
    seenNames[cleanName(g.best.name)] = g.key;
  };

  const awards: Award[] = [];
  for (const code of codes) awards.push(...(await signedAwards(code, signedFrom, signedTo, maxPages, minAward)));
  const old = awards.filter((a) => oldEnough(a, now, minStartAgeDays));

  const fresh = groupHeld(old, now).filter((g) => !seen[g.key] && !seenNames[cleanName(g.best.name)]);
  for (const g of fresh.filter((g) => exclude.test(g.best.name))) mark(g, "excluded name");
  for (const g of fresh.filter((g) => g.awards.length > maxWindowAwards)) mark(g, `${g.awards.length} cost-plus awards in the window`);
  // Firms with an award over max_award are left out before any lookup, so the checks go to smaller firms.
  // Not marked seen: the new-award lens may still judge them on its own terms.
  const tooBig = (g: HeldGroup) => g.awards.some((a) => a.amount > maxAward);
  const candidates = fresh
    .filter((g) => !exclude.test(g.best.name) && g.awards.length <= maxWindowAwards && !tooBig(g))
    .sort(lookupOrder(now, checkLastOver))
    .slice(0, maxLookups);

  const ceiling = weights.prior_contracts.at(-1)?.max ?? Infinity;
  const signals: Signal[] = [];
  let parentsDropped = 0;
  await mapLimit(candidates, concurrency, async (g) => {
    const a = g.best;
    let contracts: number | null = null;
    let parents: string[] = [];
    try {
      contracts = a.uei ? await countContracts(a.uei, FY2021, today) : null;
      if (checkParent && a.recipientId && (contracts === null || contracts <= ceiling)) parents = await parentsOf(a.recipientId);
    } catch (err) {
      // Not marked seen, so the next run tries again.
      console.warn(`[usaspending held] lookup ${a.uei ?? a.name} failed: ${err instanceof Error ? err.message : err}`);
      return;
    }
    const other = parents.find((p) => p !== a.uei?.toUpperCase());
    if (other) {
      parentsDropped++;
      mark(g, `subsidiary (parent UEI ${other})`);
      return;
    }
    const facts: HeldFacts = {
      pricing: a.pricing,
      startDate: a.startDate ?? a.signedOn,
      endDate: a.endDate,
      contractsSinceFy2021: contracts,
      amount: a.amount,
      agency: a.agency,
      windowAwards: g.awards.length,
    };
    const result = scoreHeld(facts, now, weights);
    mark(g, result.disqualified ?? `scored ${result.score}`);
    if (result.disqualified || result.score < minScore) return;
    signals.push(
      makeSignal(
        "usaspending",
        HELD_EVENT,
        { company: a.name, url: a.url },
        {
          lens: HELD_CARD,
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
          awardId: a.awardId,
          awardUrl: a.url,
          pricingType: PRICING[a.pricing],
          description: a.description,
          ...facts,
          ended: result.ended,
          // Same name the new-award lens uses, so the skill reads one field.
          priorContracts: contracts,
          hook: heldHook(a, now),
          score: result.score,
          reasons: result.reasons,
          card: result.card,
        },
        a.signedOn ? `${a.signedOn}T00:00:00Z` : undefined,
      ),
    );
  });

  ctx.state.lastHeldRun = {
    at: now.toISOString(),
    window: [signedFrom, signedTo],
    awards: awards.length,
    old_enough: old.length,
    recipients: fresh.length,
    over_max_award: fresh.filter(tooBig).length,
    looked_up: candidates.length,
    subsidiaries: parentsDropped,
    emitted: signals.length,
  };
  return signals.sort((x, y) => Number(y.payload.score) - Number(x.payload.score));
}

/** Parents from the recipient profile. A missing profile means no known parent. */
async function parentsOf(recipientId: string): Promise<string[]> {
  try {
    return await parentUeis(recipientId);
  } catch (err) {
    if (err instanceof Error && /-> 404/.test(err.message)) return [];
    throw err;
  }
}
