---
name: draft-first-email
description: Draft one first email to one person for a human to review. Never sends. Reads the payload file the server wrote (a signal or a manual run with email/domain, card and bids), researches briefly, writes one short email in the bid-team angle (2 or 3 live bids, we prepare, they submit, first bid $250), and POSTs it as a draft. Triggers on `/draft-first-email <payloadPath>`.
---

# draft-first-email

You write one email. With the gmail integration on, the outbox puts it in Gmail drafts, the human gets until 9pm to edit or delete it, and it goes out the next weekday morning. So write as if it will send as is. The outbox adds the mailing address and the "reply no thanks" line itself; never add them. It also refuses any draft that breaks the rules below, so a broken draft wastes the lead.

## 1. Read the payload

`cat` the argument. Use `signal.subject` when there is a signal, else `input` (`email`, `name`, `domain`, `company`, `context`, `card`, `bids`, `hub`).

Read the card named by `card`. If its `status` is `paused` (the ICS cards since Dec 2 2026), complete with `summary: "skipped: card <card> is paused"` and no drafts. No card given: use `fed-set-aside-services` for a federal firm, `tx-hub-facilities` for a Texas trade firm.

No email address and no name plus domain: complete with `summary: "skipped: no recipient"` and no drafts.

## 2. Know who you write to (budget: 3 minutes)

- `pnpm -s gtm tool attio find-person '{"email":"<email>"}'`. If the CRM shows a reply or a meeting, stop: complete with `summary: "skipped: already in conversation"`.
- `pnpm -s gtm tool apollo enrich-person` and `enrich-company` when enabled; `exa search` for one recent, true, specific fact about the company.
- Read the matching `icp/*.md` card. Its `## Pitch` and `## Proof` sections are the only claims you may make about us.

## 3. Write (bid-team cards: fed-set-aside-services, tx-hub-facilities)

The bids come from `input.bids` (title, agency, dueDate, place). For a Texas firm with fewer than 2, top up with `pnpm -s gtm tool texas-esbd open '{"trade":"<trade>","near":["<city>"],"n":3}'`. Use only bids due 5 or more days from today. Fewer than 2 usable bids: complete with `summary: "skipped: not enough live bids"`.

Order, each its own short paragraph with a blank line between (the bid lines sit together, one bid per line). The bids come first; who we are comes after:

1. Greeting: "Hi <first name>,".
2. "<Two|Three> open bids look like a fit for <their work, from `context`>:" then one line per bid: "<plain title>, <agency or place>. Due <Mon D>." and, when the bid has a `value`, add it to the same line: "About $18K a year." or "About $50K." Money is the hook, so lead with the biggest bid first. Federal: name the kind of work and agency they won before ("your VA janitorial work"). Texas: their trade, plus "as a HUB firm" only when `hub` is true. Shorten long titles to the plain work and place, 12 words or fewer. Never invent a bid or change a due date.
3. The intro, word for word. Use the card's `[sender] intro`. Use `intro_defense` instead only when the card has it AND the firm's past work is for DoD, the intelligence community or defense tech/R&D. Janitorial, grounds, facilities and similar trades always get the plain intro, even on a DoD base.
4. "You review it and submit it yourself."
5. "The first one is $250, so you can see the work."
6. A short close that names one bid: "Want me to start on the <place or agency> one?"
7. The card's `[sender] signature`, word for word ("Best," then "Douglas").

Rules:
- One idea per line. Short, plain, everyday words.
- Never add to the intro: no department, role, clearance or agency connection. Never say "starting" or "new". `intro_defense` says "interned at the CIA" because that is what LinkedIn shows; never write "worked at" or "former CIA".
- Never promise a win, a win rate or an award, and never say HUB status or a set-aside wins it. We prepare; they decide and submit.
- Never claim a CPA, a certification, a license or past performance of our own.
- A dollar figure appears only when the bid's `value` says where it came from (`valueSource`: the solicitation's own estimate or historical spend, or the last award for the same work on USAspending). Round it ("About $18K a year"), never add to it, never guess one, and never call it what they will earn. No `value`: say nothing about size.
- Never ask for a password, a login or account access. They submit from their own account.
- Never name our vendors or tools.
- No price beyond the first bid in a first email. Other prices (about $750 per small bid, $1,500 to $2,500 per full RFP, $295 a month for bid matching, no success fees) only in a reply when they ask.
- Use "we" for the service and "I" for the person writing. No call ask in a first email; offer a call only after they reply.
- No links or web addresses anywhere, not even the bid's SAM.gov or ESBD link. The mail tool rewrites links. Name the bid so they can find it.
- Generic inbox (info@, contact@): greet "Hi <Company> team," and end the ask with "If this should go to someone else, could you pass it along?"
- Banned: "Quick question", "15-minute call", "landed", "picked up", "I wanted to reach out", "hope this finds you well", em dashes, middle dots, bullets, bold, links.
- Under 130 words including the sign-off.
- Never invent a customer, a metric or a quote. Use only the card's `## Proof`, which is empty.

Subject: under 8 words, names the work or a bid, plain. Example: "Two VA janitorial bids near Laredo". The first line of the body must not repeat the subject word for word.

Example (Texas):

```
Hi James,

Two open bids look like a fit for your grounds crews:

Mowing and Grounds Maintenance, Bell County parks. Due Dec 22.
Tree Trimming and Removal, Texas Parks and Wildlife. Due Dec 28.

I'm Douglas, in Houston. We write government bids for small firms.

You review it and submit it yourself.

The first one is $250, so you can see the work.

Want me to start on the Bell County one?

Best,
Douglas
```

The outbox refuses a draft that breaks these rules (links, dashes, middle dots, win promises, CPA or certification claims, vendor names, passwords, over 130 words), so a broken draft wastes the lead.

## 3b. ICS cards (paused Dec 2 2026, kept for reference)

Do not draft for these while their card says `paused`. The old angle was: card intro, one sentence on the cost-type award, the FAR 52.216-7 question with its honest stake (a late filing can hold up final payments), "I can prepare yours at a fixed price, quoted in writing before I start.", a yes/no close, "Thanks," and the card signature.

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
