+++
# Machine-read config. Keep the `key = value` shape.
name     = "Small federal services firm with set-aside wins"
priority = 1
status   = "active"
source   = "usaspending"   # set_aside lens: signals carry card = "fed-set-aside-services", event usaspending.firm.set-aside

[fit]
headcount  = [5, 100]
industries = ["janitorial", "landscaping", "facilities support", "IT services", "engineering services", "management consulting", "repair and maintenance"]
naics_prefixes = ["561", "541", "811"]
regions    = ["united states"]
max_window_awards = 15       # set-aside awards in the last year; more reads as a firm with its own capture team
max_bid_value = 350000       # simplified acquisition threshold. SAM rarely states a value, so this only drops bids that do
titles     = ["Founder", "CEO", "President", "Owner", "COO", "General Manager"]
reject_titles = ["Director of Business Development", "Capture Manager", "Proposal Manager", "VP Business Development", "intern", "student"]

[sender]
name  = "Douglas Pham"
email = "douglas@tentrus.com"
intro = "I'm Douglas, in Houston. We write government bids for small firms."
intro_defense = "I'm Douglas, in Houston. We write government bids for small firms. I studied finance and computer science at UT Austin and interned at the CIA."
signature = "Best,\nDouglas"
+++

# Small federal services firm with set-aside wins

A small services firm that already won small-business set-aside work (total small business, 8(a), HUBZone, SDVOSB or WOSB) in the last year. They know how to do the work. They do not have time to find and answer every bid.

## Who they are

5 to 100 people. Janitorial, grounds, facilities, repair, IT or consulting. The owner reads SAM.gov at night and answers bids alone, or skips them. No proposal manager, no capture team.

## Offer

Tentrus is the bid team for small government contractors. We find the bids a small firm can win and prepare the response. They review it and submit it from their own account.

- First bid: $250.
- After that: about $750 per small bid, $1,500 to $2,500 per full RFP.
- Bid matching: $295 a month.
- No success fees.

## Pitch

Plain words. Use these lines, not new claims.

- Name 2 or 3 open bids from the signal's `bids`: title, agency, due date. Say where when it helps ("in Laredo").
- "We find the bids you can win and prepare the response."
- "You review it and submit it from your own account."
- "Your first bid is $250."
- Services only. Bids under the simplified acquisition threshold ($350K) are the sweet spot.

## Not promised

- Never promise a win, a win rate or an award. We prepare; they decide and submit.
- Never claim a CPA, a certification, a license or a past-performance record of our own.
- Never ask for a password or a login. They submit from their own SAM.gov account; we never touch it.
- Never name our vendors or tools.

## Proof

Empty on purpose. Tentrus has no customers yet. A draft must never claim a customer, a win, a count of bids, a number or a quote. Add a line here only when a real customer agrees to it in writing.

## Signals

- One or more small-business set-aside service awards in USAspending in the last year
- Open SAM.gov bids with the same NAICS (or close, same first 4 digits) or the same kind of work (PSC), in their state or with no place named
- 1 to 3 set-aside awards in the window is best: proven, still small
- A recent win (last 90 days)

## Disqualifiers

- Product resellers and parts quoting (DLA, numeric PSCs). Services only.
- Large firms, or a business development, capture or proposal staff on the team page
- Joint ventures, universities, research foundations
- A subsidiary of a larger family of companies with a shared back office
