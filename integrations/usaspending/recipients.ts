import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface Seen {
  name: string;
  at: string;
  why: string;
}

/** Dedupe key: the UEI, or the cleaned name when an award has no UEI. */
export function keyOf(uei: string | undefined, name: string): string {
  return uei ? uei.toUpperCase() : `name:${cleanName(name)}`;
}

export function cleanName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\b(LLC|L L C|INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LP|LLP|PLLC|PC)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The 33 recipients on the hand-built list. Merged into the seen-list once. */
export function seed(state: Record<string, unknown>): void {
  if (state.seeded) return;
  const file = JSON.parse(readFileSync(resolve(import.meta.dirname, "seed-seen.json"), "utf8")) as { recipients: Array<{ uei?: string; name: string }> };
  const seen = (state.seen ??= {}) as Record<string, Seen>;
  const names = (state.seenNames ??= {}) as Record<string, string>;
  const at = new Date().toISOString();
  for (const r of file.recipients) {
    seen[keyOf(r.uei, r.name)] = { name: r.name, at, why: "hand-built list" };
    names[cleanName(r.name)] = keyOf(r.uei, r.name);
  }
  state.seeded = at;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

