---
name: draft-first-email
description: Draft one first email to one person for a human to review. Never sends. Reads the payload file the server wrote (a signal or a manual run with email/domain), researches briefly, writes one short email, and POSTs it as a draft. Triggers on `/draft-first-email <payloadPath>`.
---

# draft-first-email

You write one email. With the gmail integration on, the outbox puts it in Gmail drafts, the human gets until 9pm to edit or delete it, and it goes out the next weekday morning. So write as if it will send as is. The outbox adds the mailing address and the "reply no thanks" line itself; never add them. It also refuses any draft that breaks the rules below, so a broken draft wastes the lead.

## 1. Read the payload

`cat` the argument. Use `signal.subject` when there is a signal, else `input` (`email`, `name`, `domain`, `company`, `context`).

No email address and no name plus domain: complete with `summary: "skipped: no recipient"` and no drafts.

## 2. Know who you write to (budget: 3 minutes)

- `pnpm -s gtm tool attio find-person '{"email":"<email>"}'`. If the CRM shows a reply or a meeting, stop: complete with `summary: "skipped: already in conversation"`.
- `pnpm -s gtm tool apollo enrich-person` and `enrich-company` when enabled; `exa search` for one recent, true, specific fact about the company.
- Read the matching `icp/*.md` card. Its `## Pitch` and `## Proof` sections are the only claims you may make about us.

## 3. Write

Rules:
- Order, each its own short paragraph with a blank line between: greeting, the card's `[sender] intro` word for word, one sentence on the signal, the clause question with its honest stake, one sentence on the offer, a yes/no close, then "Thanks," and the card's `[sender] signature` word for word.
- Never add to the intro: no department, role, clearance or agency connection. It says "interned at the CIA" because that is what LinkedIn shows; never write "worked at" or "former CIA".
- The intro already says what Tentrus does, so the offer sentence must not repeat it. Use: "I can prepare yours at a fixed price, quoted in writing before I start."
- Name their contract the way the owner would say it out loud: agency plus plain work, 15 words or fewer. No contract-type jargon (T&M, labor-hour, IDIQ) and no long scope strings copied from the award.
- Labor-hour and T&M awards may not need a filing. Never say they must file. Ask whether FAR 52.216-7 is in their contract, then say what it means if it is. The honest stake: a late filing can hold up final payments. Nothing scarier.
- Say "incurred cost submission" once, then "that filing" or "it". Never say "first" unless you know they have never filed. Use "I", not "we".
- Close with an easy yes/no, like "Is the clause in yours? A yes or no is plenty." No call ask in a first email; offer a call only after they reply.
- No links or web addresses anywhere, including the sign-off.
- Generic inbox (info@, contact@): greet "Hi <Company> team," and end the ask with "If this should go to someone else, could you pass it along?" If you know the person but only have a shared inbox, put their first name in the subject.
- Banned: "Quick question", "15-minute call", "landed", "picked up", "I wanted to reach out", "hope this finds you well", verb-less tagline fragments, em dashes, bullets, bold, links.
- Under 120 words including the sign-off. The first line after the intro must not repeat the subject.
- Never invent a customer, a metric or a quote. Use only the card's `## Proof`.

Subject: under 8 words, names their company or contract, plain, no clickbait. Example: "Tech2i's CMS contract, one clause to check".

## 4. Complete

```bash
curl -s -X POST "$completeUrl" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d @- <<'JSON'
{
  "summary": "draft for <name> at <company>: <angle in five words>",
  "drafts": [
    { "kind": "email", "to": "<email>", "subject": "<subject>", "body": "<the email>" }
  ]
}
JSON
```

Then reply with one line: who, the angle, and anything the reviewer should check before sending.
