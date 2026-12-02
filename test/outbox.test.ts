import { describe, expect, it } from "vitest";
import { bumpBody, lastCutoff, lint, parts } from "../src/outbox.ts";

const good = `Hi Par,

I'm Douglas, founder of Tentrus. I studied finance at UT Austin, interned at the CIA, and now prepare incurred cost submissions for small government contractors.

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
    expect(lint(good.replace(", and now", " — and now"))).toHaveLength(1);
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
