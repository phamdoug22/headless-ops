/** Which kind of work an award is, from its NAICS and PSC codes. */
export type Field = "software" | "engineering" | "rd" | "aerospace";

export const FIELD_LABEL: Record<Field, string> = {
  software: "software or IT",
  engineering: "engineering services",
  rd: "R&D",
  aerospace: "aerospace or manufacturing",
};

/**
 * NAICS prefixes per field. The award search only takes 2, 4 or 6 digit codes, so these are what the pull asks for.
 * Longest match wins when two fields share a prefix.
 */
export const DEFAULT_NAICS: Record<Field, string[]> = {
  software: ["5415", "518210", "513210", "511210", "519290"],
  engineering: ["541330", "541380", "541690", "541990"],
  rd: ["541713", "541715"],
  aerospace: ["3364", "3345", "3344", "3342", "3341", "3336", "3329", "3327", "336992"],
};

/**
 * PSC prefixes per field. D is IT services; IT products (7) count against a lead, see isResale. R425 is engineering support, R408 program
 * management. A is R&D. 10 to 16 and 58 to 66 are weapons, aircraft, missiles, communications, electrical and instruments.
 */
export const PSC_PREFIXES: Record<Field, string[]> = {
  software: ["D"],
  engineering: ["R425", "R408", "R414", "R499", "B5", "H"],
  rd: ["A"],
  aerospace: ["10", "13", "14", "15", "16", "28", "29", "58", "59", "61", "66"],
};

function longest(code: string | undefined, table: Record<Field, string[]>): Field | null {
  if (!code) return null;
  let best: { field: Field; len: number } | null = null;
  for (const [field, prefixes] of Object.entries(table) as Array<[Field, string[]]>) {
    for (const p of prefixes) if (code.startsWith(p) && (!best || p.length > best.len)) best = { field, len: p.length };
  }
  return best?.field ?? null;
}

export function naicsField(naics: string | undefined, table: Record<Field, string[]> = DEFAULT_NAICS): Field | null {
  return longest(naics, table);
}

export function pscField(psc: string | undefined): Field | null {
  return longest(psc?.toUpperCase(), PSC_PREFIXES);
}

/** Every NAICS code the pull searches, with its field. */
export function naicsGroups(raw: unknown): Record<Field, string[]> {
  if (!raw || typeof raw !== "object") return DEFAULT_NAICS;
  const out = { ...DEFAULT_NAICS };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k in out && Array.isArray(v)) out[k as Field] = v.map(String).filter((c) => [2, 4, 6].includes(c.length));
  }
  return out;
}

/** PSC 7 is IT and telecom products: hardware and licenses, mostly bought through resellers rather than built. */
export function isResale(psc: string | undefined): boolean {
  return !!psc && psc.startsWith("7");
}
