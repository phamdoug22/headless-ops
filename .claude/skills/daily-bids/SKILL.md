---
name: daily-bids
description: The bid team's morning run. Takes small federal services firms with set-aside wins (already matched to open SAM.gov bids by the usaspending set_aside lens) and open Texas ESBD bids (texas-esbd pull), finds the right firm and person for each, writes a digest at data/digests/YYYY-MM-DD-bids.md, and hands the best ones to draft-first-email. Light research only, with curl on the firm's own site. Never contacts anyone and never scrapes LinkedIn. Triggers on `/daily-bids <payloadPath>`.
---

# daily-bids

You run headless. Nobody is watching. Never ask a question; make the call and say what you assumed. Nothing here sends an email, fills a form, logs in or posts anything.

Read `icp/fed-set-aside-services.md` and `icp/tx-hub-facilities.md` first. Their `## Pitch` and `## Not promised` sections are the only way you describe us. `## Proof` is empty: never claim a customer, a win or a count. Skip any card whose `status` is `paused`.

## 1. Read the payload

`cat` the argument. It holds `jobId`, `token`, `completeUrl` and `input`. `input.fed_top` (default 10) and `input.tx_top` (default 10) are how many firms to keep per segment. `input.draft_top` (default 5, 0 skips) is how many emails to start today. Run by hand with no payload: use the defaults and skip step 6's POST.

`today` below is today's date. A bid is usable only if it is due at least 5 days after today.

## 2. Federal firms

```bash
pnpm -s gtm tool usaspending top '{"n": 25, "lens": "set-aside"}'
```

Each lead is a small services firm with set-aside wins and 1 to 3 matched open bids: `uei`, `name`, `location`, `state`, `naics`, `naicsDescription`, `psc`, `agency`, `subAgency`, `amount`, `signedOn`, `awardUrl`, `description`, `windowAwards`, `bids` (each: `title`, `agency`, `dueDate`, `solicitationNumber`, `setAside`, `place`, `url`, `why`), `score`, `reasons`, `card`, `findOnLinkedIn`. Work them in score order.

An empty list may mean SAM_API_KEY is not set (the lens skips without it). Say so in the summary and go on to Texas.

Drop any bid now due less than 5 days out. Drop the firm if none are left.

## 3. Texas bids and firms

```bash
pnpm -s gtm tool texas-esbd trades '{}'
pnpm -s gtm tool texas-esbd open '{"trade": "janitorial", "n": 10}'
```

Run `open` for each trade. An empty result for every trade means no ESBD export was dropped in `data/inbox/esbd/` lately. Say so in the summary ("Texas: no fresh ESBD export") and skip to step 4.

Find firms for the bids, in this order:

1. A HUB directory export dropped by hand in `data/inbox/tx-hub/` (CSV). Read it with `cat`. Use firms whose trade and city fit the bids.
2. Otherwise, for the best bids, WebSearch `"<trade> company" <agency city> Texas HUB` and pick small local firms with their own website.

Then for each firm, call `open` again with `near` set to its city and county, so its 2 or 3 bids are the closest ones:

```bash
pnpm -s gtm tool texas-esbd open '{"trade": "landscaping", "near": ["Killeen", "Bell County"], "n": 3}'
```

HUB status counts only when the directory export or the firm's own site says so. If neither does, write "HUB not verified" in Notes and never mention HUB in the email.

Skip a firm already in an earlier digest: `grep -il "<domain>" data/digests/*-bids.md`.

## 3b. Put a dollar figure on each bid (budget: 1 minute per bid)

Owners decide on money first, so try to size every bid you keep. In order:
1. The solicitation itself: search its text for "historical", "estimated", "not to exceed", "budget" or "annual". TWC-style IFBs often say what past contracts paid.
2. SAM.gov notices: an "estimated value" or a prior award number in the notice.
3. The last award for the same work at the same agency on USAspending (`pnpm -s gtm tool usaspending top` data, or the award search) when the title and place clearly match.

Set `value` (for example "$15K to $21K a year") and `valueSource` (for example "TWC IFB section 3.22") on the bid. Nothing solid: leave both empty. Never estimate from scratch.

## 4. Research each firm (budget: about 2 minutes each)

Find the website: WebSearch `"<name>" <city> <state>`, or `curl -sL "https://html.duckduckgo.com/html/?q=<name>+<city>"`. Confirm it is the same company (name, town, kind of work). No confident match: leave Website empty and say so.

```bash
curl -sL --max-time 15 -A "Mozilla/5.0" "<site>" | sed -e 's/<[^>]*>/ /g' | tr -s ' \n' | head -c 6000
```

Try the home page, then `/about`, `/team`, `/contact`, `/careers`. Find:

- **Decision maker:** owner, founder, CEO or president, with title. `verified (<page>)` when the site names them, else `unverified (<source>)`.
- **Bid staff:** any business development, capture or proposal manager. One of these is a disqualifier (they have a bid team).
- **Employees**, with how you know. Unknown is fine.
- **Public email or phone** from the contact page.
- **One true fact** from their site (a service area, a fleet, a past client they name).

Never log in anywhere. Never fetch linkedin.com. Never invent a person, a title, a headcount or a fact.

Drop (with one clause why): large firms, franchises, product sellers with no crews, a business development or proposal staff, joint ventures, a subsidiary of a larger family of companies, or a firm plainly not the one in the record.

Grade: `A` owner-run, no bid staff, 2 or 3 good bids. `B` one open question (headcount, thin site, 1 bid). `C` weak.

## 5. Write the digest

Write `data/digests/<today>-bids.md` with a heredoc. One section per segment ("Federal set-aside firms", "Texas HUB firms"), one block per firm:

```
## 1. <Company> (Fit A, score 70)
- Website, HQ, Employees, Decision maker, Title, Name verified, Public email or phone
- Find on LinkedIn: <people-search URL a human clicks>
- Award record: <awardUrl> (federal only)
- Bids:
  - <title>, <agency>, due <YYYY-MM-DD> (<url>)
- Why this fit: <one line>
- Notes: <HUB not verified, open questions>
```

Then a "Dropped" list. Copy rules for every line: short, plain, everyday words. No em dashes. No middle dots. Never name our vendors or tools.

Mark every federal firm you looked at, kept or dropped, so tomorrow skips it:

```bash
pnpm -s gtm tool usaspending mark-digested '{"ueis": ["<uei>", "..."], "digest": "data/digests/<today>-bids.md"}'
```

## 5b. Hand the best firms to the drafter

Take A rows first, then B, across both segments, up to `draft_top`. Skip a row with no decision maker and no public email. For each:

```bash
pnpm -s gtm run draft-first-email '{"name":"<Decision maker>","company":"<Company>","domain":"<website domain>","email":"<public email if any>","card":"<fed-set-aside-services or tx-hub-facilities>","context":"<one true fact and their past work, plain>","bids":[{"title":"...","agency":"...","dueDate":"YYYY-MM-DD","place":"..."}],"hub":<true only if verified>,"linkedin":"<Find on LinkedIn>"}'
```

The drafter writes the email and the outbox puts it in Gmail drafts. Nothing goes out while the outbox is paused, and you never send anything yourself.

## 6. Complete

```bash
curl -s -X POST "$completeUrl" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d @- <<'JSON'
{ "summary": "<f> federal and <t> Texas firms in data/digests/<today>-bids.md (<a> A, <b> B), <d> dropped, <n> drafts started. Top: <company>, <bid title>" }
JSON
```

Then reply with that one line.
