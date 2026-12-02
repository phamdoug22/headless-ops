import { env, requireEnv } from "../../src/env.ts";
import { fetchJson } from "../../src/http.ts";
import type { Integration } from "../../src/types.ts";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

let cached: { token: string; until: number } | undefined;

async function accessToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const res = await fetchJson<{ access_token: string; expires_in: number }>("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requireEnv("GMAIL_CLIENT_ID"),
      client_secret: requireEnv("GMAIL_CLIENT_SECRET"),
      refresh_token: requireEnv("GMAIL_REFRESH_TOKEN"),
      grant_type: "refresh_token",
    }),
  });
  cached = { token: res.access_token, until: Date.now() + res.expires_in * 1000 };
  return cached.token;
}

async function gmail<T>(method: string, path: string, body?: unknown): Promise<T> {
  return fetchJson<T>(`${API}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${await accessToken()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Header-safe: non-ASCII subjects and names use RFC 2047 encoded words. */
function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

export interface Mime {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
}

export function buildRaw(m: Mime, from = sender()): string {
  const lines = [
    `From: ${encodeHeader(env("GMAIL_SENDER_NAME") ?? "Douglas Pham")} <${from}>`,
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  if (m.inReplyTo) lines.push(`In-Reply-To: ${m.inReplyTo}`, `References: ${m.inReplyTo}`);
  const mime = `${lines.join("\r\n")}\r\n\r\n${Buffer.from(m.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64")}`;
  return Buffer.from(mime, "utf8").toString("base64url");
}

export function sender(): string {
  return requireEnv("GMAIL_SENDER").toLowerCase();
}

export async function createDraft(m: Mime, threadId?: string): Promise<{ draftId: string; messageId: string; threadId: string }> {
  const res = await gmail<{ id: string; message: { id: string; threadId: string } }>("POST", "/drafts", {
    message: { raw: buildRaw(m), ...(threadId ? { threadId } : {}) },
  });
  return { draftId: res.id, messageId: res.message.id, threadId: res.message.threadId };
}

/** True while the draft still exists. A human deleting it in Gmail means skip. */
export async function draftExists(draftId: string): Promise<boolean> {
  try {
    await gmail("GET", `/drafts/${draftId}?format=minimal`);
    return true;
  } catch (err) {
    if (err instanceof Error && / -> 404:/.test(err.message)) return false;
    throw err;
  }
}

export async function sendDraft(draftId: string): Promise<{ messageId: string; threadId: string }> {
  const res = await gmail<{ id: string; threadId: string }>("POST", "/drafts/send", { id: draftId });
  return { messageId: res.id, threadId: res.threadId };
}

export interface ThreadMessage {
  id: string;
  from: string;
  messageIdHeader?: string;
  labels: string[];
}

export async function getThread(threadId: string): Promise<ThreadMessage[]> {
  const res = await gmail<{ messages?: Array<{ id: string; labelIds?: string[]; payload?: { headers?: Array<{ name: string; value: string }> } }> }>(
    "GET",
    `/threads/${threadId}?format=metadata&metadataHeaders=From&metadataHeaders=Message-ID`,
  );
  return (res.messages ?? []).map((m) => {
    const h = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value;
    return { id: m.id, from: (h("From") ?? "").toLowerCase(), messageIdHeader: h("Message-ID"), labels: m.labelIds ?? [] };
  });
}

const integration: Integration = {
  actions: {
    /** { to, subject, body }. Goes through the outbox so caps, checks and the footer apply. */
    async "create-draft"(input) {
      const { queueFirstEmail } = await import("../../src/outbox.ts");
      return queueFirstEmail({ to: String(input.to ?? ""), subject: String(input.subject ?? ""), body: String(input.body ?? "") });
    },
  },
};

export default integration;
