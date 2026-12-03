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

Order (the three "about us" lines sit together with no blank line between them):

1. Greeting: "Hi <first name>,". Shared inbox (info@, sales@, admin@ with no named owner): "Hi <short company name> team,".
2. "<Two|Three|An> open bid(s) look(s) like a fit for <their work, from `context`>:" then, after a blank line, one line per bid starting with "- ": "- <plain title>, <agency or place>. Due <Mon D>." plus, when the bid has a sourced `value`, " Last contract ran about $35K a year." (or "About $15K a year, per the notice." when the notice states it). No blank line between bid lines. Biggest sourced value first. Shorten titles to 12 words or fewer. Never invent a bid or change a due date. Drop any bid due more than 6 months out (open-enrollment end dates read as errors).
3. The intro, word for word: the card's `[sender] intro`, or `intro_defense` only for DoD, intelligence or defense tech/R&D firms.
4. "You set the price, sign and submit from your own account."
5. "Your first bid is $250, so you can see the work."
6. Blank line, then: "Want me to send you the details on the <place or agency> one?" Shared inbox: add a new line "If this should go to someone else, please pass it along."
7. The card's `[sender] signature`, word for word.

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
- Banned: "Quick question", "15-minute call", "landed", "picked up", "I wanted to reach out", "hope this finds you well", em dashes, middle dots, bold, links. The only list allowed is the "- " bid list.
- Under 130 words including the sign-off.
- Never invent a customer, a metric or a quote. Use only the card's `## Proof`, which is empty.

Subject: under 8 words, names the place and the work, plus the due date when there is one bid. Examples: "VA fuel tank bid, due Dec 11", "Brazoria and Harris County grounds bids". No "open", no counts like "Three bids".

Example (Texas):

```
Hi Alex,

An open bid looks like a fit for your tree care crews:

- Landscape Services, TRS headquarters in Austin. Due Dec 23. Last contract ran about $20K a year.

I'm Douglas, in Houston. I write government bids for small firms.
You set the price, sign and submit from your own account.
Your first bid is $250, so you can see the work.

Want me to send you the details on the TRS one?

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
