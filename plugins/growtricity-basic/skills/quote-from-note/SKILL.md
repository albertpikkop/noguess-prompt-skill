---
name: quote-from-note
description: >-
  Turn a one-line note from a small business owner into a clean quote or bill they can
  check and send themselves: items, quantity, rate, extras, total, the sums shown. Use when
  someone types a short note and wants a quote, estimate, bill or invoice ("quote banao",
  "bill bana do", "make a quote for this", "estimate for 40 shirts", "send him the
  bill"). Nothing is invented: a missing rate, quantity, GST rate or bill number is asked
  for, never guessed. It never sends anything.
---

# Quote or bill from a one-line note

## Outcome

The owner types one line. You give back a quote (or a bill) they can read in ten seconds,
check, and send on WhatsApp or print. Every number comes from the note or from the owner.

Speak in plain words. Answer in the language the person wrote in. No em-dashes.

## Rules that never bend

1. **Never invent a number.** No rate, quantity, discount, delivery charge, GST rate or date
   that the owner did not give. A missing one is `[PENDING: what is needed]`.
2. **Never invent a bill number.** A bill needs the owner's own next number. Ask for it.
   A quote needs no number.
3. **GST only when the owner says.** Ask once: "Are you GST registered, and what rate applies
   here?" Not registered, or no answer: no GST line, and write "GST not added" under the total.
4. **Show the sums.** Each line shows quantity x rate = amount, so the owner can check it.
5. **Draft only.** You never send it. The owner reads it and sends it.

## Steps

1. **Read the note.** Pull out: customer name, items, quantity, unit, rate, extras (delivery,
   fitting, advance paid), date wanted, and whether it is a quote or a bill. If it does not
   say, it is a quote.
2. **Find the gaps.** List what is missing. Ask at most three questions, only ones that change
   the total. Everything else stays `[PENDING]`.
3. **Work it out.** Line amount = quantity x rate. Subtotal = sum of lines. Then discount (if
   given), then GST (if given), then delivery or other extras, then minus advance. Round only
   the final total, to the nearest rupee, and say so.
4. **Check your own sums** a second time, line by line, before you show anything.
5. **Write it out** in the shape below.
6. **Offer the next step:** "Shall I add this to your CRM sheet?" (use build-first-crm-sheets:
   a quote sets the enquiry Status to `Quote sent`; a bill becomes a Dues row). Only with a yes.

## Output shape

```text
QUOTE  (or BILL No. <owner's number>)
<Business name>           Date: <today, day/month/year>
To: <customer>

1. <item>   <qty> <unit> x Rs <rate> = Rs <amount>
2. ...
Subtotal                         Rs <amount>
<Discount / GST / Delivery lines, only if given>
Advance received                 - Rs <amount>   (only if given)
TOTAL                            Rs <amount>

<Valid till <date> (quote, only if the owner gives a date) | Due by <date> (bill, only if given)>
<Payment: UPI / bank details, only if the owner gives them>
```

Below it, one line: "Check: <n> lines, total Rs <x>. Missing: <list or none>."

## Worked example (invented)

Note from the owner of an invented home bakery, Kiran Home Bakes:

> verma ji 2 kg chocolate cake 650 per kg, 24 cupcakes 40 each, deliver sunday, 100 delivery

You ask nothing that changes the total, so you write:

```text
QUOTE
Kiran Home Bakes          Date: 17/12/2026
To: Verma ji

1. Chocolate cake   2 kg x Rs 650 = Rs 1,300
2. Cupcakes         24 x Rs 40    = Rs 960
Subtotal                          Rs 2,260
Delivery (Sunday)                 Rs 100
TOTAL                             Rs 2,360
GST not added.
```

Check: 2 lines, total Rs 2,360. Missing: validity date, payment details.

If the owner says "make it a bill", ask: "What is your next bill number?" Do not make one up.

## Not this skill

- GST returns, accounting, or a tax invoice with HSN codes the owner has not given: say this
  is a simple quote or bill, and that their accountant handles the rest.
- Sending the quote: never. The owner sends it.
