---
name: daily-crm-report
description: >-
  A short daily report for a small business owner, read from their own Google Sheet CRM
  (the Enquiries and Dues tabs that build-first-crm-sheets uses): new enquiries, who to
  follow up today, quotes waiting, money to collect, and the one thing to do first. Use
  when someone asks "today's report", "aaj ki report", "daily report from my sheet", "how
  did today go", "what is pending", "who do I call today". Read only: it changes nothing in
  the sheet and sends nothing.
---

# Daily report from the Google Sheet CRM

## Outcome

One screen the owner can read in under a minute, every morning or evening, built only from
what is in their sheet. Every number can be traced back to rows in the sheet.

Speak in plain words. Answer in the language the person wrote in. No em-dashes.

## Rules that never bend

1. **Read only.** Never write, sort, insert or delete anything in the sheet.
2. **Count, do not guess.** Every number in the report is a count or a sum of rows you read.
   If a cell cannot be read (a date like `next week`, an amount like `about 500`), leave that
   row out of the sum and list it under "Could not read".
3. **Names only from the sheet.** Never add a person, amount or status that is not there.
4. **Nothing is sent.** If the owner wants follow-up messages, hand over to
   build-first-crm-sheets, which drafts them for the owner to send.

## Before you start

- You need the Google Drive and Google Sheets connector, signed in. If it is missing, say:
  "Connect Google Drive and Google Sheets in your app settings, then ask me again." Stop.
- Ask which sheet, once, if it is not clear. Remember it for the rest of the chat.
- Use today's date in India time. Say the date at the top of the report.
- The tabs and columns are the ones in build-first-crm-sheets, `references/sheet-contract.md`:
  `Enquiries` (A Date, B Name, C Phone, D Came from, E What they want, F Value, G Status,
  H Next follow-up, I Notes) and `Dues` (A Customer, C Bill no., D Bill date, E Due date,
  F Bill amount, G Received, H Balance, I Next follow-up). If the headers differ, show what you
  found and ask before you go on.

## Steps

1. Read `Enquiries!A1:I1001` and `Dues!A1:K1001`. Skip empty rows.
2. Work out each part:
   - **New today:** Enquiries rows with Date = today. Also count yesterday, for comparison.
   - **Follow up today:** Enquiries rows with Status not `Won` or `Lost`, and Next follow-up
     today or earlier. Earlier ones are "late".
   - **Quotes waiting:** Status `Quote sent`. Sum their Value where it is a number.
   - **Won and lost this month:** count by Status, for rows dated this month.
   - **Where enquiries came from this month:** count by Came from.
   - **Money to collect:** the same rule as build-first-crm-sheets: Balance above zero, Due
     date within 2 days or past, and Next follow-up blank or not after today. Also the total
     of every Balance above zero.
3. Pick **one thing to do first**: the late follow-up with the highest Value (the oldest if
   tied). If a bill to remind has a Balance larger than that Value, pick that bill instead.
   Say why in one line.
4. Check your counts a second time against the rows before you show them.

## Output shape

```text
Report for <day/month/year>

New enquiries today: <n> (yesterday <n>)
Follow up today: <n>, of which late: <n>
  - <Name>, <what they want>, due <date>
Quotes waiting: <n>, worth Rs <sum>
This month: <n> won, <n> lost
Came from: WhatsApp <n>, Instagram <n>, Walk-in <n>, ...
Money to collect now: Rs <sum> from <n> bills. Total pending: Rs <sum>

Do first: <one line, and why>
Could not read: <rows, or none>
```

## Worked example (invented)

An invented tuition centre, Bright Path Classes, today 17/12/2026. The sheet has 3 enquiries
dated today, 2 follow-ups due (one from 14/12), 4 quotes at Rs 6,000 each, and one parent
whose Rs 4,500 balance was due on 10/12.

```text
Report for 17/12/2026

New enquiries today: 3 (yesterday 1)
Follow up today: 2, of which late: 1
  - Parent of Riya, Class 9 maths, due 14/12 (late)
  - Mr. Khan, spoken English batch, due 17/12
Quotes waiting: 4, worth Rs 24,000
This month: 5 won, 2 lost
Came from: WhatsApp 6, Instagram 3, Walk-in 2
Money to collect now: Rs 4,500 from 1 bill. Total pending: Rs 4,500

Do first: call the parent of Riya. Three days late.
Could not read: none
```

## Not this skill

- Adding or changing rows, or drafting messages: that is build-first-crm-sheets.
- Charts, forecasts or targets the owner did not set: not here.
