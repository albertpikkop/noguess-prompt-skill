---
name: one-page-website
description: >-
  Build a simple one-page website for a small business owner who does not code: one
  index.html file, works on a phone, says what the business sells, where it is, when it is
  open and how to reach it on WhatsApp, with nothing invented. Use when someone says "make
  my website", "ek simple website chahiye", "one page site", "landing page for my shop",
  "I need a website for my business". Reads BUSINESS-TRUTH.md when it exists. It puts the
  site online only after the owner says yes, and never on a paid plan without asking.
---

# A simple one-page website

## Outcome

One file, `index.html`, in the owner's business folder. It opens in any browser, reads well on
a phone, and every line on it comes from the owner. Putting it online is a separate step the
owner says yes to.

Speak in plain words. Answer in the language the person wrote in. The website itself is in the
language the owner chooses. No em-dashes on the page or in your replies.

## Rules that never bend

1. **Nothing invented.** No made-up reviews, customer counts, years in business, awards,
   prices or photos. A missing fact is left out, or shown to the owner as `[PENDING]` before
   the page is finished. Never `[PENDING]` on a page that goes online.
2. **One file.** All the styling inside `index.html`. No frameworks, no build step, no
   tracking scripts. Images only from the owner, saved next to the file.
3. **Phone first.** Most customers open it on a phone. Text at least 16px, buttons big enough
   for a thumb, no sideways scrolling.
4. **Ask before anything leaves the computer:** an account, a domain, a payment, or a deploy.

## Steps

1. **Get the facts.** Read `BUSINESS-TRUTH.md` if it is there. Otherwise ask, at most five
   questions at a time: business name, what you sell (three main things), area or address,
   opening days and hours, WhatsApp number, and one line on why people choose you (in the
   owner's own words). Prices only if the owner wants them shown.
2. **Show the plan in plain text first**, section by section, with the exact words. Wait for
   a yes or changes. This is where the owner catches mistakes.
3. **Build `index.html`** with these sections, in this order, and only the ones with facts:
   - Top: business name, one line on what you sell, a big "Chat on WhatsApp" button.
   - What we offer: up to six items, a short line each, price only if given.
   - Why us: the owner's own line, not a slogan you wrote.
   - Find us: address, a Google Maps link if the owner gives one, opening hours.
   - Contact: the WhatsApp button again, phone number as a tap-to-call link (`tel:`).
   - Footer: business name and the year.
   The WhatsApp button uses the `wa.me` link (see listing-and-whatsapp-link).
   Add a `<title>` and a `<meta name="description">` with the business name and area, so
   search engines have a title and a description to show.
4. **Check it yourself** before you show it:
   - Open it in a browser at phone width (about 390px) and at laptop width. No sideways
     scroll, nothing cut off.
   - Every sentence on the page traces back to the owner's answers. List any that do not and
     remove them.
   - The WhatsApp button and the phone link open the right number.
5. **Show the owner** the file, and tell them how to open it: double-click `index.html`.
6. **Putting it online, only after a yes.** Recommend one free option and give the steps:
   Cloudflare Pages or Netlify, where the folder can be dragged onto their website. Check the
   host's current free plan first. The owner makes the account. A custom domain costs money every year: say the cost
   is theirs to check, and wait for their yes.

## Worked example (invented)

An invented tailoring shop, Sui Dhaaga Tailors, Sector 22, Chandigarh. Facts from the owner:
ladies suits, blouses, alterations; open Monday to Saturday, 10 am to 8 pm; WhatsApp number
given; "We finish alterations in two days" in their words. No prices, no photos yet.

Plan shown, owner says yes. The page has: the name and "Ladies suits, blouses and alterations
in Sector 22", a WhatsApp button, three offer items with no prices, "We finish alterations in
two days", the address and hours, the contact block. There is no reviews section, because the
owner gave no reviews.

## Not this skill

- Online payments, logins, a booking system or an enquiry form with a database: that is
  build-first-crm.
- A multi-page site, a blog or a shop: say this is one page, and that it can grow later.
