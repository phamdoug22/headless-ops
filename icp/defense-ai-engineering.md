+++
# Machine-read config. Keep the `key = value` shape.
name     = "Defense and national security contractor with more engineering work than time"
priority = 1          # 1 is highest. 0 means retired: never source or draft for it.
status   = "active"   # active | experiment | paused
source   = "usaspending"   # signals carry card = "defense-ai-engineering", event usaspending.award.growth

[fit]
headcount  = [20, 500]
industries = ["defense contractor", "intelligence and national security contractor", "government IT and software", "engineering services", "defense R&D"]
agencies   = ["Department of Defense", "Department of Homeland Security", "NASA", "Department of Energy"]
naics_prefixes = ["5415", "5182", "5132", "5112", "54133", "54138", "54169", "54171"]
regions    = ["united states"]
annual_federal_obligations = [2000000, 80000000]   # rough size proxy for 20 to 500 people
titles     = ["CEO", "President", "Founder", "CTO", "COO", "CIO", "Chief Engineer", "VP Engineering", "Director of Engineering", "Director of Operations", "Technical Program Manager", "Program Manager"]
reject_titles = ["recruiter", "talent acquisition", "intern", "student", "sales", "business development"]

[sender]
name  = "Douglas Pham"
email = "douglas@tentrus.com"
+++

# Defense and national security contractor with more engineering work than time

A small or midsized contractor that serves defense, intelligence or national security customers, with real operations, software it already runs or delivers, and an engineering team busy on core programs.

## Who they are

20 to 500 people. Established operations and existing software: an ERP, a document system, program tools, maybe a product they deliver to the government. Their engineers are booked on funded programs. Internal tools, document work and data clean-up wait. Leadership knows AI could help but nobody has the hours to scope it, build it and keep it running.

What often hurts:

- New awards land on the same engineers who run core programs.
- Data is spread across systems that do not talk to each other.
- Proposals, reports, specs and compliance documents are assembled by hand.
- AI pilots that worked in a demo and never made it into daily use.

## Pitch

In the site's words (tentrus.com). Use these lines, not new claims.

- "Forward-deployed AI engineering." We work inside your organization, with your team and on your systems, from the first conversation through deployment. "You get working software, not a slide deck."
- "More engineering capacity, without pulling your team off core programs."
- What we build: "Internal assistants, document processing, knowledge search, dashboards, analysis and decision support tools, and workflow automation, all connected to the software and data you already run."
- "Legacy systems, documents and data connected to modern tools." "Do we have to replace our systems? Usually not."
- "AI pilots turned into software your operators can rely on." People stay in the loop where it matters.
- "We pick the right tool for the problem. Sometimes that is a model, and sometimes conventional software does the job better and costs less."
- How it starts: "Most start with a fixed-fee engineering assessment." Then "a fixed-scope deployment, or fractional engineering each month against an agreed roadmap." Larger embedded work is scoped to the job. "Quoted in writing before we start."
- Data: "Data handling, security and contract requirements are agreed in writing before work starts, and we build within them. We never ask for passwords."
- "Tentrus is a small, engineering-led company. We scope each engagement to what we can deliver well."
- Founder line for email: "I'm Douglas. I was previously at the CIA, and now I run Tentrus in Houston."

Never claim or imply: a clearance or facility clearance, CMMC, FedRAMP, ITAR registration, CUI or classified handling (the site says "we don't take on classified or CUI work today"), government contracts, prime partnerships, customers, case studies, a large team, proprietary models or guaranteed results. Never name a model vendor or tool. No hype words (revolutionize, supercharge, unlock, game-changing, seamless, cutting-edge).

## Proof

## Signals

- Recent award growth in USAspending: several new awards, or federal work up sharply on the 18 months before
- Awards in software, IT, engineering or R&D NAICS and PSC codes
- DoD, DHS, NASA or DOE work
- About $2M to $80M a year in federal obligations (a rough proxy for 20 to 500 people)
- Job posts for AI or ML, data, software or integration engineers (capacity strain)
- A site that names existing products, platforms or programs they deliver

## Disqualifiers

- Large primes, or over about $150M a year in federal work (likely over 500 people)
- A subsidiary of a large prime or holding company with its own engineering group
- Universities, labs, FFRDCs and nonprofits
- Firms whose own business is AI consulting or custom software for others (competitors, not buyers)
- Pure staffing or construction firms
- Work that is classified or CUI at its core (we don't take it on today)
