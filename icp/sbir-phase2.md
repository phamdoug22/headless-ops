+++
# Machine-read config. Keep the `key = value` shape.
name     = "Small firm with a new SBIR or STTR Phase II"
priority = 1          # 1 is highest. 0 means retired: never source or draft for it.
status   = "paused"   # paused Dec 2 2026: the offer is now the bid team (fed-set-aside-services, tx-hub-facilities)
source   = "usaspending"   # the pull that finds them; its signals carry card = "sbir-phase2"

[fit]
headcount  = [1, 50]
industries = ["defense R&D", "space", "advanced materials", "energy and batteries", "sensors and photonics", "software and AI R&D"]
agencies   = ["Department of Defense", "NASA", "Space Force"]
regions    = ["united states"]
max_prior_contracts = 27     # federal contracts since FY2021, before this award
titles     = ["Founder", "Co-Founder", "CEO", "President", "Chief Scientist", "CTO", "Principal Investigator", "Owner"]
reject_titles = ["CFO", "Controller", "Contracts Manager", "Director of Contracts", "VP Finance", "intern", "student"]

[sender]
name  = "Douglas Pham"
email = "douglas@tentrus.com"
intro = "I'm Douglas Pham. I'm starting Tentrus to prepare incurred cost submissions for small government contractors. I studied finance and computer science at UT Austin and interned at the CIA."
signature = "Douglas Pham\nFounder, Tentrus"
+++

# Small firm with a new SBIR or STTR Phase II

> Paused Dec 2 2026. Tentrus now sells bid preparation, not incurred cost submissions. Do not source or draft for this card. Kept for reference.

A founder-run tech company that just won a cost-type Phase II from DoD, NASA or Space Force. Often its first cost-plus contract.

## Who they are

1 to 50 people. Scientists and engineers. The founder or CEO is often the principal investigator too. Phase I was fixed price, so this is the first time they live under FAR 52.216-7. Nobody on staff does government accounting. The books are in QuickBooks, kept by a bookkeeper or an outside CPA who does taxes, not DCAA.

They rarely know yet that they owe an incurred cost submission every year, due 6 months after fiscal year end. They also need provisional billing rates before the first invoice.

## Pitch

In the site's words. Use these lines, not new claims.

- "Just won a Phase II. Rates set before your first invoice."
- "We work out your overhead rates and file your incurred cost submission."
- "If your contract has FAR 52.216-7 in it, you file one every year." Calendar-year FY2026 is due June 30, 2027.
- "I've never filed one." "That's who we built this for. We walk you through what to send, set up your fringe, overhead and G&A pools, and explain every choice before you sign."
- NASA and Space Force awards: "Same rules, same filing."
- Free rate check: "Your true rates, and what you owe or are owed."
- Fixed price, "quoted in writing before we start."
- "We prepare the filing, and your company signs and submits it. We don't audit or give an opinion on your books." We are not a CPA firm.
- "We never ask for passwords, files are encrypted, and we'll sign your NDA before you send anything."

## Not promised

No free-fix guarantee. The site does not offer one (GUARANTEE is off in apps/web) until it is in the Terms. Never imply a CPA, an audit or certification.

## Proof

Empty on purpose. Tentrus has no customers yet. A draft must never claim a customer, a count of filings, a result, a number or a quote. Add a line here only when a real customer agrees to it in writing.

## Signals

- A new cost-plus (CPFF, cost no fee, cost sharing) SBIR or STTR Phase II in USAspending, signed in the last 120 days
- No earlier cost-type contract in USAspending (first cost-type award)
- Few prior federal contracts: 3 or fewer is best, 27 is the ceiling
- A second Phase II or a Phase III in the same year (more filings, more pools)
- A team page with only founders, scientists and engineers
- Job posts for engineers, none for finance or contracts

## Disqualifiers

- Large firms, or more than 50 people
- A controller, CFO, VP Finance or contracts staff on the team page or LinkedIn
- Only fixed-price work (Phase I alone, firm fixed price)
- OTAs only (other transaction agreements are not cost-type contracts)
- Clients of big govcon CPA firms that already prepare their ICE
- Universities and university research foundations
- Recipients already on the hand-built list (the pull's seen-list handles this)
