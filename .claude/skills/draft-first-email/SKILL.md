---
name: draft-first-email
description: Draft one first email to one person for a human to review. Never sends. Reads the payload file the server wrote (a signal, a daily-leads row, or a manual run with email/domain), researches briefly, writes one short Tentrus email in the approved shape, and POSTs it as a draft. Triggers on `/draft-first-email <payloadPath>`.
---

# draft-first-email

You write one email. A human reads it on the dashboard (`/drafts`) and decides. Nothing here sends.

## 1. Read the payload

`cat` the argument. Use `signal.subject` and `signal.payload` when there is a signal, else `input` (`email`, `name`, `domain`, `company`, `context`, or a daily-leads row with `Hook for outreach` and `Hiring signal`).

No email address and no name plus domain: complete with `summary: "skipped: no recipient"` and no drafts.

## 2. Know who you write to (budget: 3 minutes)

- `pnpm -s gtm tool attio find-person '{"email":"<email>"}'` when attio is enabled. If the CRM shows a reply or a meeting, stop: complete with `summary: "skipped: already in conversation"`.
- `pnpm -s gtm tool apollo enrich-person` and `enrich-company` when enabled. Otherwise read their own site with curl (home, about, team, careers). Never fetch linkedin.com.
- Find one true, specific fact: the award (agency, amount, month, what it is for, from the signal or the row's hook), or an open engineering job on their own careers page or from `pnpm -s gtm tool job-boards check '{"company":"<name>","website":"<site>"}'`.
- Read the matching `icp/*.md` card (the signal's `card`, else the closest). Its `## Pitch` lines are the only way you describe us. `## Proof` is empty: never claim a customer.

## 3. Write

The approved shape. Warm but professional. Short paragraphs with a blank line between them.

```
Hi <first name>,

I'm Douglas. I was previously at the CIA, and now I run Tentrus in Houston.

<One line on what Tentrus does, from the card. For example: "We build AI software that runs inside the systems defense and industrial teams already use, like internal assistants, document processing and dashboards.">

<One specific line about them: the award or the hiring post, in plain words. For example: "I saw that <Company> won a $3.2M Army award in September for logistics data work, and that you're hiring two software engineers.">

<One or two sentences on the likely problem. For example: "New work like that usually lands on the same engineers who run your core programs. Internal tools, document work and data spread across systems tend to wait.">

<A soft ask. For example: "If it would help, I'd be glad to set up a short call. The first step is usually a fixed-fee engineering assessment: we look at your systems and the work worth doing, and you get a plan and a written quote.">

Best,
Douglas
Founder @ Tentrus
```

Rules:
- Under 150 words in the body. One ask: a short call or a fixed-fee assessment.
- Plain text. No bullets, no bold, no links, no web addresses, no calendar links.
- No em dashes, no middle dots, no exclamation marks, no slang ("you all", "hop on", "quick heads up"), no flattery or "congrats", no "I hope this finds you well".
- Say "may", "likely" or "usually" about their problem. We cannot see inside their company.
- Never name a vendor or tool we use (no model makers, no AI brands). We are the service.
- Never claim or imply: a clearance or facility clearance, CMMC, FedRAMP, ITAR, CUI or classified handling, government contracts, prime partnerships, customers, past clients, case studies, a large team, proprietary models or guaranteed results. "Most clients" and "teams we work with" imply customers: do not write them.
- No hype words: revolutionize, supercharge, unlock, game-changing, seamless, cutting-edge, leverage, transform.
- Pick the right tool, not AI everywhere. It is fine to say some of the work may be plain software.
- Sign exactly "Best,\nDouglas\nFounder @ Tentrus". Nothing after the sign-off.

Subject: under 6 words, about them, plain. For example "Engineering help after the Army award" or "Your software engineer openings". Never a fake "Re:".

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

Then reply with one line: who, the angle, and anything the reviewer should check before sending (a guessed name, an unconfirmed job post, a stale award).
