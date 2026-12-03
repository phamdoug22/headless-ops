---
name: daily-leads
description: Turn the day's top scored USAspending leads (new cost-type awards, plus the held-money lens) into a researched digest at data/digests/YYYY-MM-DD.md (plus .csv, -held-money.csv and .json), in the same columns as the hand-built list. Light research only: the company's own site and team page with curl. Never contacts anyone and never scrapes LinkedIn. Runs after the usaspending pull on the weekday schedule. Triggers on `/daily-leads <payloadPath>`.
---

# daily-leads

> Paused Dec 2 2026 with the ICS offer. Its schedule is commented out in `gtm.config.yaml` and the usaspending `new_award` and `held_money` lenses are off. The bid team runs `/daily-bids` instead.

You run headless. Nobody is watching. Never ask a question; make the call and say what you assumed. Nothing here sends an email, fills a form or posts anything.

## 1. Read the payload

`cat` the argument. It holds `jobId`, `token`, `completeUrl` and `input`. `input.top` is how many new-award leads to keep (default 15). `input.held_top` is how many held-money leads to keep (default 10; 0 skips that lens). Run by hand with no payload: use 15 and 10 and skip step 6's POST.

## 2. Get the leads

```bash
pnpm -s gtm tool usaspending top '{"n": 30}'
```

You get more than you keep, so you can drop bad fits and still reach `top`. Each lead has: `uei`, `name`, `location`, `naics`, `naicsDescription`, `agency`, `subAgency`, `amount`, `signedOn`, `startDate`, `awardUrl`, `pricingType`, `description`, `phase2`, `priorContracts`, `priorCostType`, `score`, `reasons`, `card`, `findOnLinkedIn`. Work them in score order. An empty list: write an empty digest (step 5) and complete with "no new leads".

Then the held-money lens:

```bash
pnpm -s gtm tool usaspending top '{"n": 20, "lens": "held"}'
```

These are small firms on older fee-bearing cost-plus contracts (fixed fee, award fee, incentive fee) that ended or started 2+ years ago. Same fields, plus `endDate`, `ended`, `contractsSinceFy2021` (also in `priorContracts`; it counts all contracts since FY2021, not only earlier ones) and `hook`, a plain line such as "Navy cost-plus contract ended March 2025. Fee may be held until closeout." The pull already left out joint ventures, firms over 27 contracts and subsidiaries whose USAspending profile names another parent. Research them the same way. Their card is `icp/held-money.md`.

Read every card in `icp/*.md` first. `card` names the best match. The `## Pitch` lines are the only way you describe us. `## Proof` is empty: never claim a customer.

## 3. Research each lead (budget: about 2 minutes each)

Find the website. Use WebSearch for `"<name>" <city> <state>` when you have it, or `curl -sL "https://html.duckduckgo.com/html/?q=<name>+<city>"` and read the result links. Confirm the site is the same company (name, town, field of work). No confident match: leave Website empty and say so in Notes.

Then fetch with curl, following redirects, with a 15 second timeout:

```bash
curl -sL --max-time 15 -A "Mozilla/5.0" "<site>" | sed -e 's/<[^>]*>/ /g' | tr -s ' \n' | head -c 6000
```

Try the home page, then the team page (`/team`, `/about`, `/about-us`, `/leadership`, `/company`, or the link on the home page), then `/contact` and `/careers` if they exist. Find:

- **Decision maker:** founder, CEO or president, with title. Mark `Name verified` as `verified (company <page> page)` when the site names them, `unverified (<source>)` otherwise.
- **Finance or contracts staff:** any CFO, controller, VP finance, finance manager, contracts manager or director of contracts. Put the name and source in `Finance or contracts contact`. Summarise in `In-house gov accounting` ("None seen. Team is CEO, CTO and engineers." or "Controller listed on team page").
- **Employees:** from the team page count or the site's own words. Say how you know. Unknown is fine.
- **One-line description** of what they do, plain words, for `Why this fit`.
- **A specific hook** for `Hook for outreach`: the award itself in plain words (agency, Phase II, what it is for, from `description`) plus one true fact from their site (a product, a second award, a hiring post). Never invent one. Held-money leads: start from `hook` as given, then add the true fact. Keep "may be held" or "can be held"; never say their fee is held, never give a dollar amount we have not seen, and never say late filers get unilateral rates.
- **Public email or phone** from their contact page.
- **Company LinkedIn** only if their own site links to it. **Person LinkedIn** stays empty unless their site links to it.

Never log in anywhere. Never fetch linkedin.com. `Find on LinkedIn` is a people-search URL a human clicks:
`https://www.linkedin.com/search/results/people/?keywords=<First%20Last%20COMPANY>` with the decision maker's name, or `findOnLinkedIn` as given when you have no name.

Never invent a person, a title, a headcount or a fact. A short, true row beats a full, guessed one.

## 4. Judge fit and drop

Drop the lead (list it under `dropped` with one clause why) when research shows a disqualifier from the card: a large firm, a CFO, controller or contracts staff, a university or nonprofit, a big govcon CPA named as their accountant, or only fixed-price work. Also drop a joint venture (its members keep the books), a subsidiary of a larger family of companies (for example an Alaska Native or tribal holding company with a shared back office), and a firm that is plainly not the recipient (a parent company, a different firm with the same name).

Keep the rest until you have `top` rows (and `held_top` held-money rows). Grade each kept row:

- `A`: founder-run, no finance or contracts staff seen, cost-type award, few prior contracts.
- `B`: likely fit with one open question (headcount unknown, T&M only, site thin).
- `C`: weak: some back office, or many prior contracts.

Held-money rows use the same grades, with "ended contract" in place of "cost-type award": `A` is founder-run, no finance or contracts staff seen, contract ended, few contracts since FY2021.

## 5. Write the digest

Build one JSON file in the scratch dir (`data/tmp/daily-leads.json`) and hand it to the writer, which renders the markdown, the CSV and the JSON and marks every lead (kept and dropped) so tomorrow skips them:

```json
{ "date": "<today, YYYY-MM-DD>",
  "rows": [ { "Fit": "A", "Company": "...", "Website": "...", "HQ": "...", "Employees": "...",
    "Decision maker": "...", "Title": "...", "Name verified": "...", "Person LinkedIn": "",
    "Find on LinkedIn": "...", "Company LinkedIn": "...", "Finance or contracts contact": "",
    "Their LinkedIn": "", "Public email or phone": "...", "Agency": "<subAgency or agency>",
    "Award": "$1,234,567", "Award start": "<signedOn>", "Award record": "<awardUrl>",
    "Hook for outreach": "...", "Why this fit": "...", "In-house gov accounting": "...",
    "Status": "Not contacted", "Last touch": "", "Notes": "...", "Sources": "<urls, space separated>",
    "UEI": "<uei>", "Score": "<score>", "Score reasons": "<reasons joined with '; '>", "ICP card": "<card>" } ],
  "dropped": [ { "company": "...", "uei": "...", "why": "..." } ],
  "held": { "rows": [ <same columns; "Award start" is startDate, end date goes in Notes as "Ended YYYY-MM-DD" or "Runs to YYYY-MM-DD"> ],
            "dropped": [ { "company": "...", "uei": "...", "why": "..." } ] } }
```

Leave `held` out when you skipped that lens. With it, the writer adds a "Held money" section to the markdown and writes `data/digests/<date>-held-money.csv` in the same columns.

```bash
pnpm -s gtm tool usaspending write-digest '{"file":"data/tmp/daily-leads.json"}'
```

Copy rules for every cell: short, plain, everyday words. No em dashes. No middle dots. Do not name any of our vendors or tools. Use `HQ` as "City, ST" from the site or from `location`.

## 5b. Hand the best rows to the drafter

`input.draft_top` (default 5, 0 skips this) is how many emails to start today. Take A rows first, then B, across both lenses. Skip any row with no decision maker and no public email. For each, queue one draft:

```bash
pnpm -s gtm run draft-first-email '{"name":"<Decision maker>","company":"<Company>","domain":"<website domain>","email":"<public email if any>","context":"<Hook for outreach>","card":"<ICP card>","linkedin":"<Find on LinkedIn>"}'
```

The drafter finds the email, writes it and the outbox puts it in Gmail drafts. It goes out the next weekday at 8am unless the human deletes it. You never send anything yourself.

## 6. Complete

One POST, then stop.

```bash
curl -s -X POST "$completeUrl" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d @- <<'JSON'
{ "summary": "<n> leads in data/digests/<date>.md (<a> A, <b> B, <c> C), <d> dropped. <h> held money. Top: <company>, <hook in six words>" }
JSON
```

Then reply with that one line.

## Later steps (not here yet)

- Follow-ups and sheet sync: read `Status` and `Last touch` from the same rows.
