/**
 * The outbox: drafts go to Gmail, a human has until the cutoff (9pm) to edit or delete them,
 * and whatever is left goes out the next weekday morning. Follow-ups are drafted the same way.
 * Fails closed: no footer address, paused, over the cap, or a failed copy check means nothing sends.
 */
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DATA_DIR, env } from "./env.ts";
import { getIntegration } from "./integrations.ts";
import { readJson, writeJson } from "./persist.ts";
import { runAction } from "./writes.ts";

export type Kind = "first" | "bump" | "final";
export type Status = "drafted" | "sent" | "skipped" | "replied" | "bounced";

export interface OutboxItem {
  id: string;
  kind: Kind;
  parentId?: string;
  to: string;
  subject: string;
  greeting: string;
  ask: string;
  draftId: string;
  threadId: string;
  createdAt: string;
  status: Status;
  sentAt?: string;
  messageIdHeader?: string;
  note?: string;
  company?: string;
  linkedin?: string;
}

interface State {
  paused?: boolean;
  /** No send before this time. Set after each send so gaps vary and the mail looks hand-sent. */
  nextSendAt?: string;
  items: OutboxItem[];
}

export interface OutboxSettings {
  daily_cap?: number;
  cutoff_hour?: number;
  bump_after_days?: number;
  final_after_days?: number;
  /** Random wait after each send, [min, max] minutes. Unset means send on every tick. */
  send_gap_minutes?: [number, number];
  /** Random delay before the day's first send, up to this many minutes. */
  start_delay_minutes?: number;
}

let settings: OutboxSettings = {};
export function configureOutbox(s: OutboxSettings | undefined): void {
  settings = s ?? {};
}

const cap = () => Number(settings.daily_cap ?? 5);
/** A whole number of minutes from min to max, inclusive, as milliseconds. */
export function randomGapMs(min: number, max: number, rand = Math.random): number {
  return (min + Math.floor(rand() * (max - min + 1))) * 60_000;
}

const cutoffHour = () => Number(settings.cutoff_hour ?? 21);
const PATH = () => resolve(DATA_DIR, "state", "outbox.json");
const load = (): State => readJson<State>(PATH(), { items: [] });
const save = (s: State) => writeJson(PATH(), s);

const FREE_MAIL = /@(gmail|yahoo|outlook|hotmail|icloud|aol|proton(mail)?|me)\./i;

/** Copy rules the drafter must follow. Any problem blocks the draft from the outbox. */
export function lint(body: string): string[] {
  const problems: string[] = [];
  if (/[—–]/.test(body)) problems.push("has an em or en dash");
  if (/https?:\/\/|www\.|\.com\b/i.test(body)) problems.push("has a link or web address");
  if (/worked (at|for) the CIA|former CIA|ex-CIA/i.test(body)) problems.push('overstates the CIA internship (say "interned at the CIA")');
  if (/quick question|15[- ]minute|hope this finds you|wanted to reach out/i.test(body)) problems.push("uses a banned phrase");
  if (/free fix|fix it free|guarantee/i.test(body)) problems.push("promises a guarantee");
  if (/[·•]/.test(body)) problems.push("has a middle dot or bullet");
  if (/\b(you('ll| will)|we('ll| will)|you're going to) win\b|\bwin rate\b|\bsure (win|thing)\b/i.test(body)) problems.push("promises a win");
  if (/\b(we are|we're|i am|i'm|as) (a |an )?(cpa|certified|licensed|accredited)\b|\bcertified (bid|proposal|grant) (writer|team|professional|manager)/i.test(body)) {
    problems.push("claims a CPA or a certification");
  }
  if (/\b(anthropic|telnyx|retell|openai|chatgpt)\b/i.test(body)) problems.push("names a vendor");
  if (/\bpasswords?\b|\bcredentials\b/i.test(body)) problems.push("mentions passwords or credentials");
  const words = body.trim().split(/\s+/).length;
  if (words > 130) problems.push(`too long (${words} words)`);
  return problems;
}

export function footer(): string | undefined {
  const address = env("OUTBOX_POSTAL_ADDRESS");
  if (!address) return undefined;
  return `\n\n--\nTentrus, ${address}\nIf you'd rather not hear from me, just reply "no thanks" and I won't write again.`;
}

function domainOf(email: string): string | undefined {
  return FREE_MAIL.test(email) ? undefined : email.split("@")[1]?.toLowerCase();
}

/** The greeting line and the last question before the sign-off, reused by follow-ups. */
export function parts(body: string): { greeting: string; ask: string } {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const greeting = lines[0]?.endsWith(",") ? lines[0] : "Hi,";
  const signoff = lines.findIndex((l) => /^(thanks|best),?$/i.test(l));
  const before = signoff > 0 ? lines.slice(0, signoff) : lines;
  const ask = [...before].reverse().find((l) => l.includes("?")) ?? "Is this worth a look? A yes or no is plenty.";
  return { greeting, ask };
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The latest cutoff (9pm) at or before `now`. Drafts made before it are fair game to send. */
export function lastCutoff(now: Date): Date {
  const c = new Date(now);
  c.setHours(cutoffHour(), 0, 0, 0);
  if (c > now) c.setDate(c.getDate() - 1);
  return c;
}

async function slack(text: string): Promise<void> {
  if (!getIntegration("slack")) return;
  await runAction("slack", "post", { text }).catch((err) => console.warn(`[outbox] slack: ${err instanceof Error ? err.message : err}`));
}

async function gmail() {
  if (!getIntegration("gmail")) throw new Error("gmail integration is not enabled");
  return import("../integrations/gmail/index.ts");
}

export interface FirstEmail {
  to: string;
  subject: string;
  body: string;
  company?: string;
  linkedin?: string;
}

/** A first email from the drafter. Lands in Gmail drafts, or is refused with a reason. */
export async function queueFirstEmail(e: FirstEmail, now = new Date()): Promise<{ queued: boolean; reason?: string; draftId?: string }> {
  const s = load();
  const to = e.to.trim().toLowerCase();
  const refuse = async (reason: string) => {
    await slack(`Outbox skipped a draft to ${to || "(no address)"}: ${reason}.`);
    return { queued: false, reason };
  };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return refuse("no valid email address");
  const foot = footer();
  if (!foot) return refuse("OUTBOX_POSTAL_ADDRESS is not set, so nothing can go out yet");
  const domain = domainOf(to);
  if (s.items.some((i) => i.to === to || (domain && domainOf(i.to) === domain))) return refuse("already emailed this person or company");
  const today = s.items.filter((i) => i.kind === "first" && sameDay(new Date(i.createdAt), now)).length;
  if (today >= cap()) return refuse(`daily cap of ${cap()} reached`);
  const problems = lint(e.body);
  if (problems.length) return refuse(`copy check failed (${problems.join("; ")})`);

  const g = await gmail();
  const d = await g.createDraft({ to, subject: e.subject, body: e.body.trim() + foot });
  const { greeting, ask } = parts(e.body);
  s.items.push({
    id: randomUUID(), kind: "first", to, subject: e.subject, greeting, ask, draftId: d.draftId, threadId: d.threadId,
    createdAt: now.toISOString(), status: "drafted", company: e.company, linkedin: e.linkedin,
  });
  save(s);
  const li = e.linkedin ? `\nLinkedIn: ${e.linkedin}` : "";
  await slack(`New draft in Gmail for ${e.company ?? to}: "${e.subject}". It goes out the next weekday at 8am unless you delete it.${li}`);
  return { queued: true, draftId: d.draftId };
}

/** Walk sent threads. A message from anyone but us stops the sequence. */
export async function checkReplies(): Promise<number> {
  const s = load();
  const g = await gmail();
  const me = g.sender();
  let found = 0;
  for (const first of s.items.filter((i) => i.kind === "first" && i.status === "sent")) {
    const msgs = await g.getThread(first.threadId).catch(() => []);
    const other = msgs.find((m) => !m.from.includes(me));
    if (!other) continue;
    first.status = /mailer-daemon|postmaster/.test(other.from) ? "bounced" : "replied";
    first.note = `from ${other.from}`;
    for (const f of s.items.filter((i) => i.parentId === first.id && i.status === "drafted")) f.status = "skipped";
    found++;
    await slack(first.status === "replied" ? `Reply from ${first.company ?? first.to}! Follow-ups stopped. Check Gmail.` : `Bounced: ${first.to}. Follow-ups stopped.`);
  }
  save(s);
  return found;
}

/** One send per tick, so a morning's batch goes out a few minutes apart. */
export async function sendTick(now = new Date()): Promise<string> {
  const s = load();
  if (s.paused) return "paused";
  if (!footer()) return "no footer address";
  const gap = settings.send_gap_minutes;
  if (gap) {
    if (!s.nextSendAt || !sameDay(new Date(s.nextSendAt), now)) {
      s.nextSendAt = new Date(now.getTime() + randomGapMs(0, Number(settings.start_delay_minutes ?? 0))).toISOString();
      save(s);
    }
    if (now < new Date(s.nextSendAt)) return `waiting until ${new Date(s.nextSendAt).toLocaleTimeString()}`;
  }
  const cutoff = lastCutoff(now);
  const sentFirstsToday = s.items.filter((i) => i.kind === "first" && i.sentAt && sameDay(new Date(i.sentAt), now)).length;
  const next = s.items.find(
    (i) => i.status === "drafted" && new Date(i.createdAt) < cutoff && (i.kind !== "first" || sentFirstsToday < cap()),
  );
  if (!next) return "nothing due";
  const g = await gmail();

  if (next.kind !== "first") {
    const parent = s.items.find((i) => i.id === next.parentId);
    if (parent && parent.status !== "sent") {
      next.status = "skipped";
      next.note = `parent is ${parent.status}`;
      save(s);
      return `skipped follow-up to ${next.to}`;
    }
    const msgs = await g.getThread(next.threadId);
    if (msgs.some((m) => !m.from.includes(g.sender()))) {
      save(s);
      await checkReplies();
      const fresh = load();
      const item = fresh.items.find((i) => i.id === next.id);
      if (item && item.status === "drafted") {
        item.status = "skipped";
        save(fresh);
      }
      return `stopped follow-up to ${next.to}: they replied`;
    }
  }

  if (!(await g.draftExists(next.draftId))) {
    const msgs = await g.getThread(next.threadId).catch(() => []);
    const sentByHand = msgs.some((m) => m.labels.includes("SENT"));
    next.status = sentByHand ? "sent" : "skipped";
    next.note = sentByHand ? "sent by hand" : "draft deleted";
    if (sentByHand) next.sentAt = now.toISOString();
    save(s);
    return `${next.to}: ${next.note}`;
  }

  const sent = await g.sendDraft(next.draftId);
  next.status = "sent";
  next.sentAt = now.toISOString();
  next.threadId = sent.threadId;
  const msgs = await g.getThread(sent.threadId).catch(() => []);
  next.messageIdHeader = msgs.find((m) => m.id === sent.messageId)?.messageIdHeader;
  if (gap) s.nextSendAt = new Date(now.getTime() + randomGapMs(gap[0], gap[1])).toISOString();
  save(s);
  return `sent ${next.kind} to ${next.to}`;
}

const DAY = 86_400_000;

export function bumpBody(greeting: string, ask: string): string {
  return `${greeting}\n\nBumping this in case it got buried. ${ask}\n\nBest,\nDouglas`;
}

export function finalBody(greeting: string): string {
  return `${greeting}\n\nI'll stop here so I'm not crowding your inbox. If it's ever useful down the road, just reply.\n\nBest,\nDouglas`;
}

/** Midday: catch replies, then draft day-4 bumps and day-10 last notes for the next morning. */
export async function followupTick(now = new Date()): Promise<number> {
  await checkReplies();
  const s = load();
  if (s.paused || !footer()) return 0;
  const g = await gmail();
  const bumpDays = Number(settings.bump_after_days ?? 3);
  const finalDays = Number(settings.final_after_days ?? 6);
  let made = 0;
  for (const first of s.items.filter((i) => i.kind === "first" && i.status === "sent")) {
    const kids = s.items.filter((i) => i.parentId === first.id);
    const bump = kids.find((k) => k.kind === "bump");
    const final = kids.find((k) => k.kind === "final");
    let kind: Kind | undefined;
    if (!bump && now.getTime() - new Date(first.sentAt!).getTime() >= bumpDays * DAY) kind = "bump";
    else if (bump?.status === "sent" && !final && now.getTime() - new Date(bump.sentAt!).getTime() >= finalDays * DAY) kind = "final";
    if (!kind) continue;
    const last = bump?.status === "sent" ? bump : first;
    const body = (kind === "bump" ? bumpBody(first.greeting, first.ask) : finalBody(first.greeting)) + footer();
    const subject = first.subject.startsWith("Re:") ? first.subject : `Re: ${first.subject}`;
    const d = await g.createDraft({ to: first.to, subject, body, inReplyTo: last.messageIdHeader }, first.threadId);
    s.items.push({
      id: randomUUID(), kind, parentId: first.id, to: first.to, subject, greeting: first.greeting, ask: first.ask,
      draftId: d.draftId, threadId: first.threadId, createdAt: now.toISOString(), status: "drafted", company: first.company,
    });
    made++;
  }
  save(s);
  if (made) await slack(`${made} follow-up draft(s) in Gmail. They go out tomorrow at 8am unless you delete them.`);
  return made;
}

/** 9pm: say what goes out in the morning, while there is still time to delete. */
export async function headsUp(now = new Date()): Promise<number> {
  const s = load();
  const due = s.items.filter((i) => i.status === "drafted" && new Date(i.createdAt) <= now);
  if (!due.length) return 0;
  if (s.paused) {
    await slack(`Outbox is paused. ${due.length} draft(s) are waiting in Gmail.`);
    return due.length;
  }
  if (!footer()) {
    await slack(`${due.length} draft(s) are waiting, but nothing sends until OUTBOX_POSTAL_ADDRESS is set.`);
    return due.length;
  }
  const lines = due.map((i) => `- ${i.kind === "first" ? "" : `(${i.kind}) `}${i.company ?? i.to}: ${i.subject}`).join("\n");
  await slack(`${due.length} email(s) go out tomorrow from 8am. Delete any in Gmail drafts to skip.\n${lines}`);
  return due.length;
}

export function setPaused(paused: boolean): void {
  const s = load();
  s.paused = paused;
  save(s);
}

export function status(): { paused: boolean; counts: Record<string, number>; items: OutboxItem[] } {
  const s = load();
  const counts: Record<string, number> = {};
  for (const i of s.items) counts[`${i.kind}:${i.status}`] = (counts[`${i.kind}:${i.status}`] ?? 0) + 1;
  return { paused: !!s.paused, counts, items: s.items };
}

/** Schedule tasks the config can name with `task:`. */
const whenGmail = (fn: () => Promise<unknown>) => async () => (getIntegration("gmail") ? fn() : "nothing due");
export const TASKS: Record<string, () => Promise<unknown>> = {
  "outbox-send": whenGmail(() => sendTick()),
  "outbox-followups": whenGmail(() => followupTick()),
  "outbox-heads-up": whenGmail(() => headsUp()),
};
