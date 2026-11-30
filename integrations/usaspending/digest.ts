import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { writeJson } from "../../src/persist.ts";

/** The hand-built list's columns, in order (marketing/prospects/ics-sbir-phase2.csv), then our own. */
export const COLUMNS = [
  "Fit",
  "Company",
  "Website",
  "HQ",
  "Employees",
  "Decision maker",
  "Title",
  "Name verified",
  "Person LinkedIn",
  "Find on LinkedIn",
  "Company LinkedIn",
  "Finance or contracts contact",
  "Their LinkedIn",
  "Public email or phone",
  "Agency",
  "Award",
  "Award start",
  "Award record",
  "Hook for outreach",
  "Why this fit",
  "In-house gov accounting",
  "Status",
  "Last touch",
  "Notes",
  "Sources",
  "UEI",
  "Score",
  "Score reasons",
  "ICP card",
] as const;

export type Row = Partial<Record<(typeof COLUMNS)[number], string>>;

export interface Dropped {
  company: string;
  uei?: string;
  why: string;
}

/** Every cell quoted. A leading =, +, -, @, tab or CR gets a ' so Sheets reads text, not a formula. */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

function mdCell(v: string): string {
  return v.replace(/\|/g, "\\|").replace(/\n+/g, " ");
}

export function toCsv(rows: Row[]): string {
  return [COLUMNS.map(csvCell).join(","), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c] ?? "")).join(","))].join("\n") + "\n";
}

/** One short card per lead (easy to read), then the full table with every column. */
export function toMarkdown(date: string, rows: Row[], dropped: Dropped[]): string {
  const out = [`# Daily leads ${date}`, "", `${rows.length} new lead${rows.length === 1 ? "" : "s"} from USAspending. Nothing was sent. Same columns as the hand-built list; the CSV next to this file pastes straight into the sheet.`, ""];
  rows.forEach((r, i) => {
    out.push(`## ${i + 1}. ${r.Company ?? "(no name)"} (Fit ${r.Fit ?? "?"}, score ${r.Score ?? "?"})`, "");
    const line = (k: (typeof COLUMNS)[number]) => (r[k] ? out.push(`- ${k}: ${r[k]}`) : undefined);
    for (const k of ["Website", "HQ", "Employees", "Decision maker", "Title", "Name verified", "Find on LinkedIn", "Finance or contracts contact", "Public email or phone", "Agency", "Award", "Award start", "Award record", "Hook for outreach", "Why this fit", "Score reasons"] as const) line(k);
    out.push("");
  });
  if (dropped.length) {
    out.push("## Dropped after research", "");
    for (const d of dropped) out.push(`- ${d.company}${d.uei ? ` (${d.uei})` : ""}: ${d.why}`);
    out.push("");
  }
  out.push("## Table", "", `| ${COLUMNS.join(" | ")} |`, `|${COLUMNS.map(() => "---").join("|")}|`);
  for (const r of rows) out.push(`| ${COLUMNS.map((c) => mdCell(r[c] ?? "")).join(" | ")} |`);
  return out.join("\n") + "\n";
}

/** Write data/digests/<date>.md, .csv and .json. The JSON is the hook for drafting and sheet sync. */
export function writeDigest(date: string, rows: Row[], dropped: Dropped[]): { md: string; csv: string; json: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`date must be YYYY-MM-DD, got "${date}"`);
  const dir = resolve(DATA_DIR, "digests");
  mkdirSync(dir, { recursive: true });
  const paths = { md: resolve(dir, `${date}.md`), csv: resolve(dir, `${date}.csv`), json: resolve(dir, `${date}.json`) };
  writeFileSync(paths.md, toMarkdown(date, rows, dropped));
  writeFileSync(paths.csv, toCsv(rows));
  writeJson(paths.json, { date, rows, dropped });
  return paths;
}

/** Input for the `write-digest` action: inline, or `{ file }` pointing at a JSON file with the same shape. */
export function readDigestInput(input: Record<string, unknown>): { date: string; rows: Row[]; dropped: Dropped[] } {
  const src = typeof input.file === "string" ? (JSON.parse(readFileSync(input.file, "utf8")) as Record<string, unknown>) : input;
  const date = String(src.date ?? localDay());
  const rows = Array.isArray(src.rows) ? (src.rows as Row[]) : [];
  const dropped = Array.isArray(src.dropped) ? (src.dropped as Dropped[]) : [];
  return { date, rows, dropped };
}

function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
