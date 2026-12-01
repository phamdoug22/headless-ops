---
name: daily-leads
description: Turn the day's top scored USAspending leads (small and midsized defense, national security, aerospace and manufacturing firms with growing federal work) into a researched digest at data/digests/YYYY-MM-DD.md (plus .csv and .json), and draft first emails for the best rows. Light research only: the company's own site with curl and the job-boards tool. Never contacts anyone and never scrapes LinkedIn. Runs after the usaspending pull on the weekday schedule. Triggers on `/daily-leads <payloadPath>`.
---

# daily-leads

You run headless. Nobody is watching. Never ask a question; make the call and say what you assumed. Nothing here sends an email, fills a form or posts anything.

## 1. Read the payload

`cat` the argument. It holds `jobId`, `token`, `completeUrl` and `input`. `input.top` is how many leads to keep (default 15). `input.drafts` is how many first-email drafts to write (default 5; 0 skips them). Run by hand with no payload: use 15 and 5 and skip step 7's POST.

## 2. Get the leads

```bash
pnpm -s gtm tool usaspending top '{"n": 30}'
```

You get more than you keep, so you can drop bad fits and still reach `top`. Each lead has: `uei`, `name`, `location`, `naics`, `naicsDescription`, `psc`, `field` (software, engineering, rd or aerospace), `agency`, `subAgency`, `amount`, `signedOn`, `awardUrl`, `description`, `windowAwards` and `windowAmount` (new awards in the window), `recent` and `prior` (contract obligations in the last 18 months and the 18 before), `growth`, `annual` (yearly obligations, a rough size proxy), `phase2`, `phase3`, `score`, `reasons`, `card`, `hook` and `findOnLinkedIn`. Some have `hiring`: job board results with `line` (for example "hiring 2 software engineers"), `boards` and `flagged` posts. Work them in score order. An empty list: write an empty digest (step 5) and complete with "no new leads".

The held-money and incurred cost lenses are retired. Do not use `lens: "held"` or `lens: "ics"`.

Read every card in `icp/*.md` first (not `icp/archive/`). `card` names the best match. The `## Pitch` lines are the only way you describe us. `## Proof` is empty: never claim a customer.

## 3. Research each lead (budget: about 2 minutes each)

Find the website. Use WebSearch for `"<name>" <city> <state>` when you have it, or `curl -sL "https://html.duckduckgo.com/html/?q=<name>+<city>"` and read the result links. Confirm the site is the same company (name, town, field of work). No confident match: leave Website empty and say so in Notes.

Then fetch with curl, following redirects, with a 15 second timeout:

```bash
curl -sL --max-time 15 -A "Mozilla/5.0" "<site>" | sed -e 's/<[^>]*>/ /g' | tr -s ' \n' | head -c 6000
```

Try the home page, then the team page (`/team`, `/about`, `/about-us`, `/leadership`, `/company`, or the link on the home page), then `/careers`, `/jobs` and `/contact` if they exist. Then the job boards, with the website you found:

```bash
pnpm -s gtm tool job-boards check '{"company":"<name>","website":"<site>"}'
```

It tries Greenhouse, Lever and Ashby with slugs guessed from the name and domain, and caches misses for 30 days. Only boards with `confirmed: true` count. Most small contractors post on their own careers page or other sites instead, so an empty result means nothing. Never fetch linkedin.com, indeed.com or clearancejobs.com.

Find:

- **Decision maker:** CEO, president or founder, with title. Mark `Name verified` as `verified (company <page> page)` when the site names them, `unverified (<source>)` otherwise.
- **Technical lead:** CTO, CIO, VP or director of engineering, chief engineer, or director of operations, with title and source. Put it in `Technical lead`. Their LinkedIn goes in `Their LinkedIn` only if their own site links to it.
- **Employees:** from the site's own words ("over 120 employees") or the team page. Say how you know. Unknown is fine; `annual` is only a rough proxy.
- **Engineering team:** one plain line for `Engineering team`: what software or systems they run or deliver and who builds it ("Delivers a mission planning app to the Army. Team page lists 6 software engineers." or "No engineering staff named.").
- **Hiring signal:** open AI or ML, data, software or integration roles, from their careers page or a confirmed job board, with the count and source ("3 software engineer posts on their careers page"). Empty when you found none. Never guess.
- **One-line description** of what they do, plain words, for `Why this fit`.
- **A specific hook** for `Hook for outreach`: start from `hook` as given, then add one true fact from their site (a product, a program, a hiring post). Never invent one. Say "may" or "likely" about their capacity, never "you are stretched".
- **Public email or phone** from their contact page.
- **Company LinkedIn** only if their own site links to it.

`Find on LinkedIn` is a people-search URL a human clicks:
`https://www.linkedin.com/search/results/people/?keywords=<First%20Last%20COMPANY>` with the decision maker's name, or `findOnLinkedIn` as given when you have no name.

Never invent a person, a title, a headcount or a fact. A short, true row beats a full, guessed one.

## 4. Judge fit and drop

Drop the lead (list it under `dropped` with one clause why) when research shows a disqualifier from the card:

- Over about 500 people, a large prime, or a division or subsidiary of one (including Alaska Native or tribal holding company families with a shared engineering group)
- An AI consultancy or custom software shop that sells the same work we do (a competitor, not a buyer)
- A reseller or VAR whose awards are hardware or licenses, with no engineering of its own
- A staffing firm, a construction firm, a university, a lab or a nonprofit
- A joint venture, or a firm that is plainly not the recipient (a parent, a different firm with the same name)
- Work that is classified or CUI at its core, by their own description
- Dry eye, lid hygiene or lash brands (never)

Keep the rest until you have `top` rows. Grade each kept row:

- `A`: 20 to 500 people (or likely), real operations and software they run or deliver, growth or a confirmed hiring signal, a named decision maker.
- `B`: likely fit with one open question (headcount unknown, site thin, no technical lead named).
- `C`: weak: very small, mostly hardware resale, or growth only on paper.

## 5. Write the digest

Build one JSON file in the scratch dir (`data/tmp/daily-leads.json`) and hand it to the writer, which renders the markdown, the CSV and the JSON and marks every lead (kept and dropped) so tomorrow skips them:

```json
{ "date": "<today, YYYY-MM-DD>",
  "rows": [ { "Fit": "A", "Company": "...", "Website": "...", "HQ": "...", "Employees": "...",
    "Decision maker": "...", "Title": "...", "Name verified": "...", "Person LinkedIn": "",
    "Find on LinkedIn": "...", "Company LinkedIn": "...", "Technical lead": "",
    "Their LinkedIn": "", "Public email or phone": "...", "Agency": "<subAgency or agency>",
    "Award": "$1,234,567", "Award start": "<signedOn>", "Award record": "<awardUrl>",
    "Hook for outreach": "...", "Hiring signal": "...", "Why this fit": "...", "Engineering team": "...",
    "Status": "Not contacted", "Last touch": "", "Notes": "...", "Sources": "<urls, space separated>",
    "UEI": "<uei>", "Score": "<score>", "Score reasons": "<reasons joined with '; '>", "ICP card": "<card>" } ],
  "dropped": [ { "company": "...", "uei": "...", "why": "..." } ] }
```

```bash
pnpm -s gtm tool usaspending write-digest '{"file":"data/tmp/daily-leads.json"}'
```

Copy rules for every cell: short, plain, everyday words. No em dashes. No middle dots. Do not name any of our vendors or tools. Never claim or imply clearances, CMMC, FedRAMP, ITAR, CUI or classified handling, government contracts, partnerships, customers or a large team. Use `HQ` as "City, ST" from the site or from `location`.

## 6. Draft first emails

For the best `drafts` rows graded `A` (then `B` if there are not enough), write one first email each, following section 3 of `.claude/skills/draft-first-email/SKILL.md` exactly: the intro line "I'm Douglas. I was previously at the CIA, and now I run Tentrus in Houston.", one line on what Tentrus does, one specific line about them (the award or the hiring signal from the row), one or two sentences on the likely problem, a soft ask for a short call or a fixed-fee assessment, and "Best,\nDouglas\nFounder @ Tentrus". No links, no exclamation marks, no em dashes, no middle dots. Address it to the decision maker by first name. `to` is their public email when the site gives one, else empty. These go to `/drafts` for review. Nothing sends.

## 7. Complete

One POST, then stop.

```bash
curl -s -X POST "$completeUrl" -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d @- <<'JSON'
{ "summary": "<n> leads in data/digests/<date>.md (<a> A, <b> B, <c> C), <d> dropped, <e> drafts. Top: <company>, <hook in six words>",
  "drafts": [ { "kind": "email", "to": "<email or empty>", "subject": "<subject>", "body": "<the email>" } ] }
JSON
```

Then reply with that one line.

## Later steps (not here yet)

- Gmail drafts: a `gmail` write integration would turn an approved draft into a Gmail draft. Never a send.
- Follow-ups and sheet sync: read `Status` and `Last touch` from the same rows.
