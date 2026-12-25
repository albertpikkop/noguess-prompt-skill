# Part 2: run the ads like a pro

## 1. Read before anything (every new account, and every monthly review)

From Ads Manager (Reports, last 30 days and last 90 days, by campaign) write down: amount
spent, results (leads or WhatsApp chats started), cost per result, reach, frequency, and
which campaigns are on now. Then from the owner's CRM sheet, the same dates: how many of
those leads were qualified, how many became a sale.

| | 30 days | 90 days |
|---|---|---|
| Spent (Rs) | | |
| Leads | | |
| Cost per lead (Rs) | | |
| Qualified leads (CRM) | | |
| Cost per qualified lead (Rs) | | |
| Sales (CRM) | | |
| Cost per sale (Rs) | | |

Cost per qualified lead = spent / qualified leads. Cost per sale = spent / sales. If the CRM
does not record the source of a lead, say so, and add a Source column first
(build-first-crm-sheets). Never fill a cell by guessing; write "not known".

## 2. The first campaign

- One goal: leads (form or WhatsApp). One audience: the area the owner serves and the age
  range of real buyers; leave the rest to Meta. Two or three creatives, made with
  remotion-ffmpeg-video or create-meta-content from the owner's own videos.
- Names: `<yyyy-mm> | <goal> | <offer> | <audience>`, for example
  `2027-01 | leads | free counselling call | Pune 40km`. Ad names: `<creative>-v1`.
- UTM on any website link: `utm_source=meta&utm_medium=paid&utm_campaign=<campaign name>&utm_content=<ad name>`.
  Lowercase, hyphens, no spaces. The CRM sheet keeps the source of each lead.
- Check Meta's current defaults (Advantage+ audience and placements) in the setup screen,
  and say what each one does before the owner accepts it: [meta-rules.md](meta-rules.md).

## 3. How much budget is enough to learn

Work it out from the owner's own cost per lead, never from a benchmark:

```text
Your cost per lead (last 90 days, or the agency's report): Rs C
Leads you want to see before judging: N   (the owner picks; check Meta's learning-phase
                                           number in meta-rules.md, otherwise "check in Ads Manager")
Days for the test: D
Daily budget to learn = C x N / D
```

No history at all: say there is no number to work from yet. Ask the owner what amount they
can lose in full while learning, run at that for a fixed period, and use the first real cost
per lead for the next sum. Show the total for the period. The owner decides the amount.

## 4. Rules written BEFORE launch

Write these in `ADS-LOG.md` and get the owner's yes before Publish. Use the owner's own
numbers; mark any suggestion as a suggestion.

```text
Judge after: <date>, or after <N> leads, whichever comes later.
KEEP if cost per qualified lead is at or below Rs <owner's number>.
STOP an ad if it spent Rs <amount> with no qualified lead.
SCALE only if KEEP held for <period>: raise the budget by a step the owner sets, one step at a time.
Never: change the audience, the goal and the budget in the same week.
```

**A campaign already live with no written rules** (an agency's, or one the owner made
before): change nothing yet. Do step 1, write these rules from those numbers with the
owner, log them, and only then judge any change, including a budget increase. For an
agency's campaign, the change is a written request the owner sends to the agency. The AI
never makes it in Ads Manager.

## 5. During the learning phase

No edits to a live ad set while it learns: no budget, audience, goal or creative changes,
unless the owner says stop for a real problem (wrong number, wrong offer, a complaint). Meta
says which edits restart learning: check meta-rules.md or the ad set's Delivery column.

## 6. The rhythm

- **Daily, 5 minutes.** Spent today versus the daily budget, any ad rejected, leads
  arrived, and has each new lead had a reply. Lead follow-up speed matters more than any ad
  setting: read new WhatsApp chats with whatsapp-gateway, put each lead in the CRM sheet,
  draft the reply; the owner sends it. Write one line in `ADS-LOG.md`. No changes.
- **Weekly, 20 minutes.** Fill the weekly report (templates.md). Compare with the rules from
  step 4. Choose ONE change, or no change. Ask the owner in the ask-first shape. Log it.
- **Monthly.** Step 1 again, 30 and 90 days. If an agency runs ads: put the agency's
  campaigns and the owner's own side by side, cost per qualified lead and per sale from the
  CRM, plus the agency fee. Only the agency's ads, none of the owner's own: compare the
  agency's cost per qualified lead and per sale, fee included, with the most the owner says
  one qualified lead or one sale is worth to them. Show the numbers only; the owner decides. Never pause, edit or
  report on the agency's work to anyone but the owner.

## 7. Creative fatigue

Signs: frequency rising week on week, click rate falling, cost per lead rising on the same
ad. Then plan a new creative from a new recording (remotion-ffmpeg-video), add it as a new ad
after the owner's yes, and stop the tired one only after the new one has its first leads.
Thresholds come from this account's own history, not a benchmark.
