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
| C | Phone | text, always with a leading apostrophe |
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
| H | Balance (auto) | never write; write A to G and I to K as two separate ranges |
| I, J | Next follow-up, Last reminder sent | day/month/year |
| K | Notes | text |
| L | (auto) | never write |

## Who to remind about money

The same rule as the kit's Today tab. Remind a bill only when all are true: Balance above zero,
Due date today plus 2 days or earlier, and Next follow-up blank, unreadable, or not after today.

Worked example, today 07/01/2027:

| Customer | Balance | Due date | Next follow-up | Say |
|---|---|---|---|---|
| Farhan | 13000 | 25/12/2026 | (blank) | overdue, remind |
| Gita | 7500 | 12/01/2027 | (blank) | due later, no reminder |
| Isha | 9000 | 05/01/2027 | 10/01/2027 | given more time until 10 January, no reminder |
| Jyoti | 2600 | 08/01/2027 | 07/01/2027 | due within 2 days, remind |
| Hari | 0 | 30/12/2026 | (blank) | paid, leave out |

Total pending is 32100: all bills with a balance, Isha's too.

## Choosing an empty row

A row is empty only when every cell you may write in it is empty: Enquiries A to I; Dues A to G
and I to K. Read all of them for rows 2 to 1001. A row with anything in it is taken.

- **No WhatsApp link:** use the first empty row.
- **A WhatsApp link is used** (the owner says so, or any Notes start with `WhatsApp link:`):
  in Enquiries use the **sixth** empty row from the top. The link fills the first empty row at
  any moment, and this keeps you out of its way. The rows you skip fill up later.
- Read the chosen row again just before writing. If it is no longer empty, choose again.
- No empty row left: stop and tell the owner the sheet is full.

## Writing

- Write an exact range such as `Enquiries!A7:I7`, or only the cells that change. Never append,
  insert or delete rows. A Dues row is two writes: `A7:G7` and `I7:K7`.
- The values are read as if typed: a date string becomes a date, `09876...` loses its zero, and
  `=...`, `+...`, `-...` or `@...` becomes a formula. Turn tabs and line breaks into spaces, and
  put an apostrophe in front of every phone number and of text starting with a digit, `=`, `+`,
  `-` or `@`. Dates and amounts in their own columns get no apostrophe. This holds for text the owner passes on from a customer too.
- Read the row back after writing. If it is not what you wrote, stop and show both.

## Emptying a row

Only after a yes to the exact row. Write empty strings to **Enquiries A to I**, or **Dues A to G
and I to K**. Never H, J (Enquiries) or L, so the formulas stay.

## Rows a WhatsApp link wrote

Their Notes start with `WhatsApp link:`. The link finds its row by that exact text to update
the last message time. Change Status, dates and other columns freely. Do not change these Notes
or empty such a row unless the owner asks, and say first: the link will stop updating it, and
will not add that person again.

## A new sheet, only when the owner has none

Tabs `Enquiries` and `Dues`, locale India, time zone India, with these headers in row 1:

```text
Enquiries A1:I1  Date | Name | Phone | Came from | What they want | Value (Rs) | Status | Next follow-up | Notes
Dues A1:K1       Customer | Phone | Bill no. | Bill date | Due date | Bill amount (Rs) | Received (Rs) | Balance (auto) | Next follow-up | Last reminder sent | Notes
```

In `Dues!H2`, copied down to H1001:

```text
=IF(AND(TRIM(F2&"")="",TRIM(G2&"")=""),"",IFERROR(IF(ISNUMBER(F2),F2,IF(SUMPRODUCT(--ISNUMBER(SEARCH({0,1,2,3,4,5,6,7,8,9},F2&"")))=0,VALUE("?"),VALUE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""),",","")," ",""),CHAR(160),""),"/","?"),"-","?"),"%","?"),":","?"))))-IF(TRIM(G2&"")="",0,IF(ISNUMBER(G2),G2,IF(SUMPRODUCT(--ISNUMBER(SEARCH({0,1,2,3,4,5,6,7,8,9},G2&"")))=0,VALUE("?"),VALUE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""),",","")," ",""),CHAR(160),""),"/","?"),"-","?"),"%","?"),":","?"))))),"Fix amount"))
```

It reads plain numbers, `Rs 1,200` and `₹1,200`. Worked example:

| Bill amount (F) | Received (G) | Balance (H) |
|---|---|---|
| 1200 | (blank) | 1200 |
| Rs 1,200 | 200 | 1000 |
| ₹1,200 | ₹200 | 1000 |
| twelve hundred | (blank) | Fix amount |

The (auto) columns J, K and L of the kit's file only feed its Today and Daily report tabs. A new
sheet has none of these, and this skill does not need them.
