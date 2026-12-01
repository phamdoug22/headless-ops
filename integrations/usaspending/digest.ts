import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DATA_DIR } from "../../src/env.ts";
import { writeJson } from "../../src/persist.ts";

/** The outreach sheet's columns, in order, then our own. Same shape as the old hand-built list, with engineering columns in place of the accounting ones. */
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
  "Technical lead",
  "Their LinkedIn",
  "Public email or phone",
  "Agency",
  "Award",
  "Award start",
  "Award record",
  "Hook for outreach",
  "Hiring signal",
  "Why this fit",
  "Engineering team",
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

/** The held-money lens's part of the digest: same columns, its own section and CSV. */
export interface Held {
  rows: Row[];
  dropped: Dropped[];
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

const CARD_FIELDS = ["Website", "HQ", "Employees", "Decision maker", "Title", "Name verified", "Find on LinkedIn", "Technical lead", "Public email or phone", "Agency", "Award", "Award start", "Award record", "Hook for outreach", "Hiring signal", "Why this fit", "Engineering team", "Score reasons"] as const;

/** One short card per lead, then what research dropped, then the full table. */
function section(out: string[], rows: Row[], dropped: Dropped[], h: string): void {
  rows.forEach((r, i) => {
    out.push(`${h} ${i + 1}. ${r.Company ?? "(no name)"} (Fit ${r.Fit ?? "?"}, score ${r.Score ?? "?"})`, "");
    for (const k of CARD_FIELDS) if (r[k]) out.push(`- ${k}: ${r[k]}`);
    out.push("");
  });
  if (dropped.length) {
    out.push(`${h} Dropped after research`, "");
    for (const d of dropped) out.push(`- ${d.company}${d.uei ? ` (${d.uei})` : ""}: ${d.why}`);
    out.push("");
  }
  out.push(`${h} Table`, "", `| ${COLUMNS.join(" | ")} |`, `|${COLUMNS.map(() => "---").join("|")}|`);
  for (const r of rows) out.push(`| ${COLUMNS.map((c) => mdCell(r[c] ?? "")).join(" | ")} |`);
}

const plural = (n: number) => `${n} new lead${n === 1 ? "" : "s"}`;

/** New-award leads first, then the held-money section when there is one. */
export function toMarkdown(date: string, rows: Row[], dropped: Dropped[], held?: Held): string {
  const out = [`# Daily leads ${date}`, "", `${plural(rows.length)} from USAspending. Nothing was sent. The CSV next to this file pastes straight into the outreach sheet.`, ""];
  section(out, rows, dropped, "##");
  if (held) {
    out.push(
      "",
      "# Held money",
      "",
      `${plural(held.rows.length)} on older cost-plus contracts, ended or started 2+ years ago. Part of their fee can be held until they file and close out. Same columns; the CSV is ${date}-held-money.csv.`,
      "",
    );
    section(out, held.rows, held.dropped, "###");
  }
  return out.join("\n") + "\n";
}

/** Write data/digests/<date>.md, .csv and .json. The JSON is the hook for drafting and sheet sync. */
export function writeDigest(date: string, rows: Row[], dropped: Dropped[], held?: Held): { md: string; csv: string; json: string; heldCsv?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`date must be YYYY-MM-DD, got "${date}"`);
  const dir = resolve(DATA_DIR, "digests");
  mkdirSync(dir, { recursive: true });
  const paths = { md: resolve(dir, `${date}.md`), csv: resolve(dir, `${date}.csv`), json: resolve(dir, `${date}.json`) };
  writeFileSync(paths.md, toMarkdown(date, rows, dropped, held));
  writeFileSync(paths.csv, toCsv(rows));
  writeJson(paths.json, { date, rows, dropped, ...(held ? { held } : {}) });
  if (!held) return paths;
  const heldCsv = resolve(dir, `${date}-held-money.csv`);
  writeFileSync(heldCsv, toCsv(held.rows));
  return { ...paths, heldCsv };
}

/** Input for the `write-digest` action: inline, or `{ file }` pointing at a JSON file with the same shape. */
export function readDigestInput(input: Record<string, unknown>): { date: string; rows: Row[]; dropped: Dropped[]; held?: Held } {
  const src = typeof input.file === "string" ? (JSON.parse(readFileSync(input.file, "utf8")) as Record<string, unknown>) : input;
  const date = String(src.date ?? localDay());
  const rows = Array.isArray(src.rows) ? (src.rows as Row[]) : [];
  const dropped = Array.isArray(src.dropped) ? (src.dropped as Dropped[]) : [];
  const h = src.held && typeof src.held === "object" ? (src.held as Record<string, unknown>) : undefined;
  const held = h ? { rows: Array.isArray(h.rows) ? (h.rows as Row[]) : [], dropped: Array.isArray(h.dropped) ? (h.dropped as Dropped[]) : [] } : undefined;
  return { date, rows, dropped, ...(held ? { held } : {}) };
}

function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
