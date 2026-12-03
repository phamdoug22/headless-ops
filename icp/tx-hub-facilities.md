+++
# Machine-read config. Keep the `key = value` shape.
name     = "Texas HUB firm in facilities, janitorial or grounds"
priority = 1
status   = "active"
source   = "texas-esbd"   # bids come from the texas-esbd pull; firms are found by hand or in research (see Signals)

[fit]
headcount  = [5, 100]
industries = ["janitorial", "landscaping", "facilities maintenance", "pest control", "security guard services", "waste hauling", "moving"]
trades     = ["janitorial", "landscaping", "facilities", "security", "waste", "moving"]
certifications = ["Texas HUB"]
regions    = ["texas"]
titles     = ["Founder", "CEO", "President", "Owner", "General Manager", "Operations Manager"]
reject_titles = ["Director of Business Development", "Proposal Manager", "intern", "student"]

[sender]
name  = "Douglas Pham"
email = "douglas@tentrus.com"
intro = "I'm Douglas Pham. I'm starting Tentrus, a bid team for small government contractors. I studied finance and computer science at UT Austin and interned at the CIA."
signature = "Best,\nDouglas"
+++

# Texas HUB firm in facilities, janitorial or grounds

A small Texas firm certified as a HUB (Historically Underutilized Business) by the Comptroller, doing janitorial, grounds, facilities or similar trade work. State agencies, cities and counties post bids they could win every week. They miss most of them.

## Who they are

5 to 100 people, mostly crews in the field. The owner runs sales, payroll and bids. They hold the HUB certificate but rarely bid on the Texas ESBD because each response takes nights of paperwork.

## Offer

Tentrus is the bid team for small government contractors. We find the bids a small firm can win and prepare the response. They review it and submit it themselves, from their own account.

- First bid: $250.
- After that: about $750 per small bid, $1,500 to $2,500 per full RFP.
- Bid matching: $295 a month.
- No success fees.

## Pitch

Plain words. Use these lines, not new claims.

- Name 2 or 3 open bids from `pnpm -s gtm tool texas-esbd open '{"trade":"<trade>","near":["<city>","<county>"]}'`: title, agency, due date.
- "We find the bids you can win and prepare the response."
- "You review it and submit it yourself."
- "Your first bid is $250."
- Mention the HUB certificate only as a fact about them ("as a HUB firm"), never as a promise that it wins.

## Not promised

- Never promise a win, a win rate, an award, or that HUB status wins a bid.
- Never claim a CPA, a certification, a license or past performance of our own.
- Never ask for a password or a login. They submit from their own account; we never touch it.
- Never name our vendors or tools.

## Proof

Empty on purpose. Tentrus has no customers yet. A draft must never claim a customer, a win, a count of bids, a number or a quote. Add a line here only when a real customer agrees to it in writing.

## Signals

- Listed as a HUB in the Comptroller's CMBL/HUB directory search (public; search and export by hand)
- A trade that matches open ESBD bids (janitorial, landscaping, facilities, security, waste, moving)
- Based near the agency that posted the bid
- A website with crews, trucks and service areas, and no bids or proposal staff

## Disqualifiers

- Large firms, national franchises, or a proposal or business development staff
- Product sellers (supplies, chemicals, equipment) with no service crew
- No HUB certificate and no other small-business status

## Sources not wired yet

- Big Texas cities and counties (Houston, Dallas, San Antonio, Austin, Fort Worth, Harris County and others) post on their own portals. Some also post on the ESBD. Add a pull per portal only after checking its terms and robots.txt.
