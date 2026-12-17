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

## One bill, one row

Before a new Dues row, read A to K of rows 2 to 1001 and look for the same customer with the same bill number, or with
the same bill date and amount. If one is there, show it and ask. Add nothing until the owner says it is a different bill.

A write that fails or gives no answer may still have landed. Before writing anywhere again, read the whole tab again
and look for that bill, not only the row you chose:

- found, complete: it is done, write nothing;
- found with `A:G` as written and `I:K` empty: write `I:K` to that row only;
- not found: write it once, to an empty row;
- you cannot read the tab, or you find something else: stop, write nothing, and ask the owner.

The same holds for a new enquiry: after an unclear write, look for that phone number on the whole tab first.

## Checking a payment

Rows move when the owner inserts or sorts. Worked example: the yes was for row 5, Asha, bill
INV-12, dated 02/01/2027, amount 1000, Received 200, new total 700. The write gives no answer.
Row 5 now reads Balu, bill INV-9, amount 3000, Received 200. G matches the old value but the
bill does not: write nothing to row 5. Find Asha's INV-12 again, show it, and get a yes. If two
rows carry the same customer, bill number, date and amount, stop and ask which.

## Choosing an empty row

A row is empty only when every cell you may write in it is empty: Enquiries A to I; Dues A to G
and I to K. Read all of them for rows 2 to 1001. A row with anything in it is taken.

- **No WhatsApp link:** use the first empty row.
- **A WhatsApp link is used** (the owner says so, or any Notes start with `WhatsApp link:`;
  if you do not know, ask): in Enquiries use the **last** empty row of the sheet, row 1001
  first, then 1000, and so on. The link always takes the first empty row from the top, so the
  two of you work from opposite ends. Tell the owner the row number: it sits at the bottom of
  the tab, and the Today tab lists it like any other row.
- With a link, if fewer than 20 rows are empty, do not write a new enquiry: say the sheet is
  nearly full, and that rows remain but cannot be taken safely while the link runs. The owner
  starts a new sheet, or switches the link off first.
- Read the chosen row again just before writing. If it is no longer empty, choose again.
- No empty row left: stop and tell the owner the sheet is full.

## Writing

- Write an exact range such as `Enquiries!A7:I7`, or only the cells that change. Never append,
  insert or delete rows. A Dues row is two writes: `A7:G7` and `I7:K7`. Before the second one,
  read `A7:G7` again: if it is no longer the same customer, bill number, date and amount (compare the
  bill, not the exact text), rows have moved, so write nothing more and follow "One bill, one row"
  above. If either write fails or gives no answer, follow it too. Never start a second row for the
  same bill.
- Write values as typed (`USER_ENTERED`), never raw.
- The values are read as if typed: a date string becomes a date, `09876...` loses its zero, and
  `=...`, `+...`, `-...` or `@...` becomes a formula. Turn tabs and line breaks into spaces, and
  put an apostrophe in front of every phone number and of text starting with a digit, `=`, `+`,
  `-` or `@`. Dates and amounts in their own columns get no apostrophe. This holds for text the owner passes on from a customer too.
- A date column takes only day/month/year in digits. An amount column takes only a number:
  digits and at most one decimal point. Take `Rs`, `₹` and commas off yourself, and only when
  the commas group thousands or lakhs (`1,200`, `1,20,000`). Anything else, such as `12,50`,
  `about 500` or text starting with `=`, is not written: ask the owner, or keep it in Notes.
  The same checks apply when the owner types it by hand.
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

This needs tools that can create tabs, set the locale and time zone, give both tabs rows down to 1001 and write
formulas. Where one is missing, the owner does that step by hand (File, Settings for locale and time zone; adding rows;
pasting the formula in `H2` and dragging it down). Writing the formula into `H2:H1001` of a sheet you have just made is
the one time H is written.

Tabs `Enquiries` and `Dues`, locale India, time zone India. Format `Dues!F2:G1001` as **Plain text** (Format,
Number, Plain text): without it the sheet turns a slip such as `1,2 00` into a date before any formula sees it.
Headers in row 1:

```text
Enquiries A1:I1  Date | Name | Phone | Came from | What they want | Value (Rs) | Status | Next follow-up | Notes
Dues A1:K1       Customer | Phone | Bill no. | Bill date | Due date | Bill amount (Rs) | Received (Rs) | Balance (auto) | Next follow-up | Last reminder sent | Notes
```

In `Dues!H2`, copied down to H1001:

```text
=IF(AND(TRIM(F2&"")="",TRIM(G2&"")=""),"",IFERROR(IF(ISNUMBER(F2),F2,IF(SUMPRODUCT(--ISNUMBER(SEARCH({0,1,2,3,4,5,6,7,8,9},F2&"")))=0,VALUE("?"),IF(IF(ISNUMBER(SEARCH(" ",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))),FALSE,IF(ISNUMBER(SEARCH(",",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))),AND(LEFT(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))),1)<>",",SUMPRODUCT(--(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))),"0","9"),"1","9"),"2","9"),"3","9"),"4","9"),"5","9"),"6","9"),"7","9"),"8","9")=RIGHT({"99,99,99,99,999","999,999,999,999"},LEN(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))))))>0,ISERROR(SEARCH(",",MID(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),LEN(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))))+1,99)))),TRUE)),VALUE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(F2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),",",""),"/","?"),"-","?"),"%","?"),":","?")),VALUE("?"))))-IF(TRIM(G2&"")="",0,IF(ISNUMBER(G2),G2,IF(SUMPRODUCT(--ISNUMBER(SEARCH({0,1,2,3,4,5,6,7,8,9},G2&"")))=0,VALUE("?"),IF(IF(ISNUMBER(SEARCH(" ",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))),FALSE,IF(ISNUMBER(SEARCH(",",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))),AND(LEFT(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))),1)<>",",SUMPRODUCT(--(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))),"0","9"),"1","9"),"2","9"),"3","9"),"4","9"),"5","9"),"6","9"),"7","9"),"8","9")=RIGHT({"99,99,99,99,999","999,999,999,999"},LEN(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))))))>0,ISERROR(SEARCH(",",MID(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),LEN(IFERROR(LEFT(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),SEARCH(".",TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")))-1),TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR",""))))+1,99)))),TRUE)),VALUE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(TRIM(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(UPPER(G2),CHAR(160)," "),"₹",""),"INR",""),"RS.",""),"RS",""),"/-","")," DR","")),",",""),"/","?"),"-","?"),"%","?"),":","?")),VALUE("?"))))),"Fix amount"))
```

It reads plain numbers, `Rs 1,200`, `₹1,200`, `12,000`, `1,20,000` and `120,000`. Every comma must sit where the Indian or
the international grouping puts it, with no space inside the number: `1,2,000`, `1,2 00`, `Rs 1,2` and `12,50` say
`Fix amount`. Worked example:

| Bill amount (F) | Received (G) | Balance (H) |
|---|---|---|
| 1200 | (blank) | 1200 |
| Rs 1,200 | 200 | 1000 |
| ₹1,200 | ₹200 | 1000 |
| twelve hundred | (blank) | Fix amount |
| Rs 1,2 | (blank) | Fix amount |

The (auto) columns J, K and L of the kit's file only feed its Today and Daily report tabs. A new
sheet has none of these, and this skill does not need them.
