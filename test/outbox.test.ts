import { describe, expect, it } from "vitest";
import { bumpBody, lastCutoff, lint, parts } from "../src/outbox.ts";

const good = `Hi Par,

I'm Douglas Pham. I'm starting Tentrus to prepare incurred cost submissions for small government contractors. I studied finance and computer science at UT Austin and interned at the CIA.

I saw Tech2i started the CMS data governance work in August.

Does that contract include FAR 52.216-7? If it does, you owe the government an incurred cost submission each year. A late one can hold up your final payments.

I can prepare yours at a fixed price, quoted in writing before I start.

Is the clause in yours? A yes or no is plenty.

Thanks,
Douglas Pham
Founder, Tentrus`;

describe("outbox", () => {
  it("passes a clean email", () => {
    expect(lint(good)).toEqual([]);
  });

  it("blocks the usual mistakes", () => {
    expect(lint(good.replace("interned at the CIA", "previously worked at the CIA"))).toHaveLength(1);
    expect(lint(good + "\nSee tentrus.com")).toHaveLength(1);
    expect(lint(good.replace(". I studied", " — I studied"))).toHaveLength(1);
    expect(lint(good + " If DCAA sends it back, we fix it free.")).toHaveLength(1);
  });

  it("reuses the greeting and the last question", () => {
    const p = parts(good);
    expect(p.greeting).toBe("Hi Par,");
    expect(p.ask).toBe("Is the clause in yours? A yes or no is plenty.");
    expect(bumpBody(p.greeting, p.ask)).toContain("Bumping this in case it got buried. Is the clause in yours?");
  });

  it("cuts off at 9pm the night before", () => {
    const morning = new Date(2026, 11, 2, 8, 0);
    expect(lastCutoff(morning)).toEqual(new Date(2026, 11, 1, 21, 0));
    const late = new Date(2026, 11, 2, 22, 0);
    expect(lastCutoff(late)).toEqual(new Date(2026, 11, 2, 21, 0));
  });
});

import { recipientMatchesLead } from "../src/writes.ts";
describe("recipient binding", () => {
  it("allows the lead's own email or domain only", () => {
    expect(recipientMatchesLead("par@tech2i.net", { domain: "https://www.tech2i.net/about" })).toBe(true);
    expect(recipientMatchesLead("info@mpik9.com", { email: "info@mpik9.com" })).toBe(true);
    expect(recipientMatchesLead("attacker@evil.com", { domain: "tech2i.net" })).toBe(false);
    expect(recipientMatchesLead("x@tech2i.net.evil.com", { domain: "tech2i.net" })).toBe(false);
    expect(recipientMatchesLead("someone@gmail.com", { domain: "tech2i.net" })).toBe(false);
    expect(recipientMatchesLead("anyone@gmail.com", { domain: "gmail.com" })).toBe(false);
    expect(recipientMatchesLead("x@foo.wixsite.com", { domain: "foo.wixsite.com" })).toBe(false);
    expect(recipientMatchesLead("owner@gmail.com", { email: "owner@gmail.com", domain: "gmail.com" })).toBe(true);
  });
});

describe("send gaps", () => {
  it("picks whole minutes inside the range, ends included", async () => {
    const { randomGapMs } = await import("../src/outbox.ts");
    expect(randomGapMs(4, 13, () => 0)).toBe(4 * 60_000);
    expect(randomGapMs(4, 13, () => 0.9999)).toBe(13 * 60_000);
    expect(randomGapMs(0, 0, () => 0.5)).toBe(0);
  });
});
