+++
# Machine-read config. Keep the `key = value` shape.
name     = "Fee held on an older cost-plus contract"
priority = 1
status   = "paused"   # paused Dec 2 2026: the offer is now the bid team (fed-set-aside-services, tx-hub-facilities)
source   = "usaspending"   # signals carry card = "held-money", event usaspending.award.held

[fit]
headcount  = [1, 100]
industries = ["any"]
regions    = ["united states"]
pricing    = ["cost plus fixed fee", "cost plus award fee", "cost plus incentive fee"]
max_prior_contracts = 27     # contracts since FY2021, all of them
min_start_age_days  = 730    # ended, or started 2+ years ago
titles     = ["Founder", "CEO", "President", "Owner", "COO", "Managing Partner"]
reject_titles = ["CFO", "Controller", "Contracts Manager", "Director of Contracts", "VP Finance", "intern", "student"]

[sender]
name  = "Douglas Pham"
email = "douglas@tentrus.com"
intro = "I'm Douglas Pham. I'm starting Tentrus to prepare incurred cost submissions for small government contractors. I studied finance and computer science at UT Austin and interned at the CIA."
signature = "Douglas Pham\nFounder, Tentrus"
+++

# Fee held on an older cost-plus contract

> Paused Dec 2 2026. Tentrus now sells bid preparation, not incurred cost submissions. Do not source or draft for this card. Kept for reference.

A small firm with a cost-plus fixed fee, award fee or incentive fee contract that ended, or started 2 or more years ago. Part of their fee can be held until they file and close out.

## Who they are

1 to 100 people. They did the work. The contract ended or is well along. The owner runs the money side with a bookkeeper. Incurred cost filings slipped, or were never done, so closeout is stuck.

How the fee hold works, from the FAR (check your words against this, never go past it):

- FAR 52.216-8 (fixed fee) and 52.216-10 (incentive fee): the contracting officer may hold a reserve of up to 15% of the fee or $100,000, whichever is less.
- The same clauses say 75% of the held fee is released once an adequate final incurred cost submission comes in for the year the contract ended (plus final patent and royalty reports, and no late vouchers from past years).
- FAR 52.216-7: the filing is due 6 months after each fiscal year ends. Final payment waits on settled rates and a completion voucher.

We cannot see their contract. Say "can be held" or "may be held", never "is held". Do not quote a dollar amount we have not seen. Do not say late filers get unilateral rates or have payments stopped; 52.216-7 does not say that about a late filing.

## Pitch

Plain words. Use these lines, not new claims.

- "Part of your fee can be held until you file and close out. We help you get it released."
- "Contract ended? The filing for that last year is the one that frees the fee."
- "Behind on filings? We catch you up, oldest year first, and you can tell your contracting officer it's in progress."
- "We work out your overhead rates and file your incurred cost submission."
- Fixed price, "quoted in writing before we start."
- "We prepare the filing, and your company signs and submits it." We are not a CPA firm. We don't audit or give an opinion on your books.
- "We never ask for passwords, files are encrypted, and we'll sign your NDA before you send anything."

## Not promised

No free-fix guarantee. The site does not offer one (GUARANTEE is off in apps/web) until it is in the Terms. Never imply a CPA, an audit or certification.

## Proof

## Signals

- A fee-bearing cost-plus award (fixed fee, award fee, incentive fee) in USAspending, signed 2021 to 2 years ago
- Period of performance has ended (best), or started 2+ years ago
- Few contracts since FY2021: 3 or fewer is best, 27 is the ceiling
- A bigger award, so a bigger fee base
- A team page with no finance or contracts person

## Disqualifiers

- Large firms, or more than 27 contracts since FY2021
- A controller, CFO, VP Finance or contracts staff
- Joint ventures (their members keep the books)
- A subsidiary of a larger family of companies, such as an Alaska Native or tribal holding company with a shared back office
- Universities and research foundations
- Clients of big govcon CPA firms
- T&M, labor-hour, cost no fee or cost sharing only (no fee to hold)
