/**
 * Parsers for Texas ESBD (Electronic State Business Daily) listings: the CSV from the page's
 * "Export to CSV" button, and the listing page saved from a browser. Both give the same EsbdBid.
 */

export interface EsbdBid {
  id: string;
  title: string;
  /** Agency or member name when known, else the Texas SmartBuy member number. */
  agency: string;
  agencyNumber?: string;
  status?: string;
  /** ISO day, YYYY-MM-DD. */
  dueDate?: string;
  dueTime?: string;
  postedDate?: string;
  nigp?: string;
  url: string;
}

export const ESBD_BASE = "https://www.txsmartbuy.gov/esbd";

/** "11/30/2026" or "11/30/2026 1:56 pm" -> "2026-11-30". ISO input passes through. */
export function isoFromUs(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const t = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
  if (!m) return undefined;
  return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
function text(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m))
    .replace(/\s+/g, " ")
    .trim();
}

/** "<strong>Label: </strong> value" pairs inside one result row. */
function fields(rowHtml: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<strong>\s*([^<:]+?)\s*:\s*<\/strong>([\s\S]*?)<\/p>/g;
  for (let m = re.exec(rowHtml); m; m = re.exec(rowHtml)) out[m[1]!.trim().toLowerCase()] = text(m[2]!);
  return out;
}

/** Agency select options read "Name - Number". Number -> name. */
export function agencyNames(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const sel = /<select name="agency">([\s\S]*?)<\/select>/.exec(html)?.[1] ?? "";
  const re = /<option value="([^"]+)">/g;
  for (let m = re.exec(sel); m; m = re.exec(sel)) {
    const v = text(m[1]!);
    const at = v.lastIndexOf(" - ");
    if (at > 0) out[v.slice(at + 3).trim()] = v.slice(0, at).trim();
  }
  return out;
}

/** The listing page as saved from a browser (or as served). */
export function parseEsbdHtml(html: string): { bids: EsbdBid[]; agencies: Record<string, string> } {
  const agencies = agencyNames(html);
  const bids: EsbdBid[] = [];
  const chunks = html.split('<div class="esbd-result-row">').slice(1);
  for (const chunk of chunks) {
    const link = /<div class="esbd-result-title">\s*<a href="([^"]+)">([\s\S]*?)<\/a>/.exec(chunk);
    const f = fields(chunk);
    const id = f["solicitation id"] ?? (link ? decodeURIComponent(link[1]!.split("/").pop() ?? "") : "");
    if (!id) continue;
    const num = f["agency/texas smartbuy member number"];
    bids.push({
      id,
      title: link ? text(link[2]!) : id,
      agency: (num && agencies[num]) ?? num ?? "",
      agencyNumber: num,
      status: f.status,
      dueDate: isoFromUs(f["due date"]),
      dueTime: f["due time"],
      postedDate: isoFromUs(f["posting date"]),
      url: `${ESBD_BASE}/${encodeURIComponent(id)}`,
    });
  }
  return { bids, agencies };
}

/** RFC 4180 CSV: quoted cells, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = input.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9/#]+/g, " ").trim();

/**
 * Header names we accept for each field. The export's exact headers were not confirmed (the site disallows
 * crawlers, so we did not download one); these cover the labels the listing page uses and common variants.
 */
const ALIASES: Record<keyof Omit<EsbdBid, "url" | "agencyNumber">, string[]> = {
  id: ["solicitation id", "solicitation number", "solicitation #", "solicitation no", "solicitation"],
  title: ["title", "solicitation title", "solicitation name", "name", "description"],
  agency: ["agency/texas smartbuy member name", "agency name", "member name", "agency", "agency/texas smartbuy member number", "agency number"],
  status: ["status", "solicitation status"],
  dueDate: ["due date", "response due date", "closing date", "due date/time"],
  dueTime: ["due time"],
  postedDate: ["posting date", "posted date", "post date", "created date"],
  nigp: ["nigp codes", "nigp code", "nigp", "class/item code", "class item code", "class/item codes"],
};

export function parseEsbdCsv(input: string, agencies: Record<string, string> = {}): EsbdBid[] {
  const [header, ...rows] = parseCsv(input);
  if (!header) return [];
  const cols = header.map(norm);
  const at = (k: keyof typeof ALIASES) => {
    for (const a of ALIASES[k]) {
      const i = cols.indexOf(a);
      if (i >= 0) return i;
    }
    return -1;
  };
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, at(k as keyof typeof ALIASES)])) as Record<keyof typeof ALIASES, number>;
  if (idx.id < 0 || idx.title < 0) throw new Error(`ESBD CSV: no solicitation ID or title column in [${header.join(", ")}]`);
  const get = (r: string[], k: keyof typeof ALIASES) => (idx[k] >= 0 ? r[idx[k]]?.trim() || undefined : undefined);
  return rows
    .map((r) => {
      const id = get(r, "id") ?? "";
      const agencyRaw = get(r, "agency") ?? "";
      const due = get(r, "dueDate");
      return {
        id,
        title: get(r, "title") ?? id,
        agency: agencies[agencyRaw] ?? agencyRaw,
        agencyNumber: /^[A-Z]?\d+$/.test(agencyRaw) ? agencyRaw : undefined,
        status: get(r, "status"),
        dueDate: isoFromUs(due),
        dueTime: get(r, "dueTime") ?? (due && /\d:\d\d/.test(due) ? due.replace(/^\S+\s*/, "") || undefined : undefined),
        postedDate: isoFromUs(get(r, "postedDate")),
        nigp: get(r, "nigp"),
        url: `${ESBD_BASE}/${encodeURIComponent(id)}`,
      };
    })
    .filter((b) => b.id);
}
