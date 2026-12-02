import { saveDraft } from "./drafts.ts";
import { getIntegration, notEnabledReason } from "./integrations.ts";
import { getJob } from "./jobs.ts";
import type { Completion, Settings, WriteRequest, WriteResult } from "./types.ts";

let settings: Record<string, Settings> = {};

export function configureWrites(s: Record<string, Settings>): void {
  settings = s;
}

/** Run one action of an enabled integration. */
export async function runAction(integration: string, action: string, input: Record<string, unknown>): Promise<unknown> {
  const i = getIntegration(integration);
  if (!i) throw new Error(notEnabledReason(integration));
  const fn = i.actions?.[action];
  if (!fn) throw new Error(`"${integration}" has no action "${action}"`);
  return fn(input, settings[integration] ?? {});
}

/** Writes from a completion. Only `write` integrations may be called this way. */
export async function applyWrites(writes: WriteRequest[]): Promise<WriteResult[]> {
  const results: WriteResult[] = [];
  for (const w of writes) {
    const kind = getIntegration(w.integration)?.manifest.kind;
    try {
      if (!kind) throw new Error(notEnabledReason(w.integration));
      if (kind !== "write") throw new Error(`"${w.integration}" is a ${kind} integration, not a write`);
      results.push({ ...w, ok: true, result: await runAction(w.integration, w.action, w.input ?? {}) });
    } catch (err) {
      results.push({ ...w, ok: false, error: err instanceof Error ? err.message : String(err) });
      console.warn(`[write ${w.integration}.${w.action}] failed: ${results.at(-1)!.error}`);
    }
  }
  return results;
}

export async function applyCompletion(jobId: string, body: Completion): Promise<{ writes: WriteResult[]; draftIds: string[] }> {
  const writes = await applyWrites(body.writes ?? []);
  const draftIds = (body.drafts ?? []).map((d) => saveDraft(jobId, d).id);
  if (getIntegration("gmail")) {
    const { queueFirstEmail } = await import("./outbox.ts");
    const job = getJob(jobId);
    const input = job?.input ?? {};
    for (const d of body.drafts ?? []) {
      if (job?.skill !== "draft-first-email" || d.kind !== "email" || !d.to) continue;
      if (!recipientMatchesLead(d.to, input)) {
        console.warn(`[outbox] refused ${d.to}: not the lead's email or domain`);
        continue;
      }
      await queueFirstEmail({
        to: d.to, subject: d.subject ?? "", body: d.body,
        company: typeof input.company === "string" ? input.company : undefined,
        linkedin: typeof input.linkedin === "string" ? input.linkedin : undefined,
      }).catch((err) => console.warn(`[outbox] ${err instanceof Error ? err.message : err}`));
    }
  }
  return { writes, draftIds };
}

/**
 * The drafter reads web pages, so a page could try to steer it to another inbox.
 * Only the email the job was given, or an address at the lead's own domain, may go to the outbox.
 */
const SHARED = /^(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|zoho|yandex|fastmail|hey)\.[a-z.]+$|(^|\.)(wixsite|squarespace|godaddysites|weebly|wordpress|blogspot|github|vercel|netlify|webflow|carrd|sites\.google)\.(com|io|app|co|site)$/;

export function recipientMatchesLead(to: string, input: Record<string, unknown>): boolean {
  const addr = to.trim().toLowerCase();
  const given = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (given && addr === given) return true;
  const raw = typeof input.domain === "string" ? input.domain.trim().toLowerCase() : "";
  const domain = raw.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0] ?? "";
  // Domain matching only for a real company hostname, never a free-mail or shared-hosting one.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || SHARED.test(domain)) return false;
  const at = addr.split("@")[1] ?? "";
  return at === domain || at.endsWith(`.${domain}`);
}

export function parseCompletion(body: unknown): Completion {
  if (!body || typeof body !== "object") throw new Error("body must be a JSON object");
  const b = body as Record<string, unknown>;
  if (typeof b.summary !== "string" || !b.summary.trim()) throw new Error("summary is required");
  if (b.writes !== undefined && !Array.isArray(b.writes)) throw new Error("writes must be a list");
  if (b.drafts !== undefined && !Array.isArray(b.drafts)) throw new Error("drafts must be a list");
  for (const w of (b.writes ?? []) as unknown[]) {
    const o = w as Record<string, unknown>;
    if (typeof o?.integration !== "string" || typeof o?.action !== "string") throw new Error("each write needs integration and action");
  }
  for (const d of (b.drafts ?? []) as unknown[]) {
    const o = d as Record<string, unknown>;
    if (!["email", "message", "note"].includes(String(o?.kind)) || typeof o?.body !== "string") {
      throw new Error("each draft needs kind (email|message|note) and body");
    }
  }
  return b as unknown as Completion;
}
