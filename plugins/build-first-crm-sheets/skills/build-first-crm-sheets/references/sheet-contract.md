# Sheet contract

Read this before the first read or write.

## Tabs

`Enquiries` and `Dues` hold the data. `Today`, `Daily report` and `Start here`, when present,
are views for the owner: read them if useful, never write to them. Work out lists from
`Enquiries` and `Dues`.

## Enquiries (rows 2 to 1001)

| Column | Header | Write |
|---|---|---|
| A | Date | day/month/year, for example 05/01/2027 |
| B | Name | text |
| C | Phone | text; a number starting with + gets a leading apostrophe |
| D | Came from | WhatsApp, Phone call, Walk-in, Instagram, Facebook, Google, Meta ad, Referral, Other |
| E | What they want | text |
| F | Value (Rs) | number; empty if unknown |
| G | Status | New, Talking, Quote sent, Won, Lost |
| H | Next follow-up | day/month/year |
| I | Notes | text |
| J, K | (auto) | never write |

## Dues (rows 2 to 1001)

| Column | Header | Write |
|---|---|---|
| A to C | Customer, Phone, Bill no. | text; never make up a bill number |
| D, E | Bill date, Due date | day/month/year |
| F, G | Bill amount (Rs), Received (Rs) | numbers |
| H | Balance (auto) | never write; skip it (send null) or write A to G and I to K separately |
| I, J | Next follow-up, Last reminder sent | day/month/year |
| K | Notes | text |
| L | (auto) | never write |

## Writing

- **First empty row:** read A2:B1001. It is the first row where both are empty.
- Read that row again just before writing: a WhatsApp link may have filled it meanwhile.
- Write an exact range such as `Enquiries!A7:I7`. Never append, insert or delete rows.
- The values are read as if typed: a date string becomes a date, and `=...`, `+...`, `-...`
  or `@...` becomes a formula. Put an apostrophe in front of such text.
- To empty a row, write empty strings to A to I only, so the formulas stay.

## Rows a WhatsApp link wrote

Their Notes start with `WhatsApp link:`. The link finds its row by that exact text to update
the last message time. Change Status, dates and other columns freely. Change these Notes only
if the owner asks, and say the link will then stop updating that row.

## A new sheet, only when the owner has none

Tabs `Enquiries` and `Dues` with the headers above, locale India, time zone India. In
`Dues!H2`, copied down to H1001:

```text
=IF(AND(TRIM(F2&"")="",TRIM(G2&"")=""),"",IFERROR(VALUE(F2)-IF(TRIM(G2&"")="",0,VALUE(G2)),"Fix amount"))
```
