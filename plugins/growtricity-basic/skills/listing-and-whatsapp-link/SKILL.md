---
name: listing-and-whatsapp-link
description: >-
  Check a small business's Google Business listing (the Google Maps profile) against a plain
  checklist, then make a WhatsApp click-to-chat link (wa.me) with a ready first message, and
  a QR code for it to print at the counter or put on a visiting card. Use when someone says
  "check my Google listing", "Google pe meri dukaan", "Google Maps profile", "WhatsApp link
  banao", "click to chat link", "QR for my WhatsApp", "customers should message me directly".
  It never logs in to the owner's Google account and never sends a message.
---

# Google listing check, WhatsApp link and QR

## Outcome

Three things the owner keeps:

1. A short list of what to fix on their Google listing, most important first.
2. A WhatsApp link that opens a chat with them, first message already typed.
3. A QR code image of that link, checked by scanning it with a phone.

Speak in plain words. Answer in the language the person wrote in. No em-dashes.

## Rules that never bend

1. **Never log in** to the owner's Google account, and never ask for a password. The owner
   makes changes in their own Google Business Profile or Google Maps app.
2. **Only what you can see or what the owner tells you.** If you cannot open the listing,
   ask the owner to paste the listing link or a screenshot. Never guess a rating, review count
   or opening hours.
3. **The phone number comes from the owner**, typed by them, and you read it back before you
   build the link.
4. **Nothing is sent.** The link opens a chat on the customer's phone; the customer chooses to
   send.

## Part 1: the listing check

Get the listing: the owner's Google Maps link, a screenshot, or a search you can run if your
tools allow it. Then check, and mark each one OK, Fix, or Cannot see:

| Check | Why it matters |
|---|---|
| Business name is the real name on the board, no extra words | Google can suspend stuffed names |
| Main category is the closest one (for example "Bakery", not "Shop") | Decides which searches show it |
| Phone number is right and answers | Missed calls are lost customers |
| Address and map pin are right | People walk to the pin |
| Opening hours, including holidays | Wrong hours make people angry |
| WhatsApp or website link added | Gives the chat link from Part 2 a home |
| At least 5 real photos: front, inside, products | Listings with photos get more visits |
| Recent reviews have a reply from the owner | Shows the business is alive |
| Short description says what you sell and where | Plain words customers search for |

Output: the Fix items first, each with one plain step ("Open Google Maps, tap your
profile, Edit profile, Hours"). Then the OK items in one line. Then the Cannot see items,
with what the owner should check.

## Part 2: the WhatsApp link

1. Ask for the WhatsApp number and the first message a customer should send, for example
   "Hi, I saw you on Google. I want to know the price of".
2. Clean the number: digits only, country code first, no `+`, no spaces, no leading `0`. An
   Indian 10-digit mobile becomes `91` plus the 10 digits. Read it back: "Your link will open
   a chat with +91 98xxxxxx12. Right?"
3. Build `https://wa.me/<number>?text=<message, URL-encoded>`. Encode spaces as `%20`.
   Example with an invented number: `https://wa.me/919800000012?text=Hi%2C%20I%20saw%20you%20on%20Google`.
4. Ask the owner to open the link on their own phone or laptop and check it opens a chat with
   their number and the message. Only then call it done.

## Part 3: the QR code

1. Make a PNG of the link, at least 1000 x 1000 pixels, black on white, with a white border.
   Use what the computer already has. In Python, the small `segno` package does it:
   `python3 -m pip install --user segno` (ask before installing anything), then
   `python3 -c "import segno; segno.make('<link>', error='m').save('whatsapp-qr.png', scale=25, border=4)"`.
   If nothing can be installed, say so, and tell the owner a free QR maker website will do,
   using the exact link.
2. Ask the owner to scan the PNG with their phone camera. It must open the same chat. Only
   then is it done.
3. Suggest one line to print under it: "Scan to WhatsApp us", plus the number in words for
   people who cannot scan.

## Worked example (invented)

An invented paint shop, Rangoli Paints, Ludhiana. The listing shows the name as "Rangoli Paints
Best Paint Shop Ludhiana", category "Store", hours missing, 2 photos, 11 reviews with no
replies. Fix list: name (remove the extra words), category (use "Paint store"), hours, photos,
review replies. Link: the owner's number `+91 98000 00034` becomes
`https://wa.me/919800000034?text=Hi%2C%20I%20need%20a%20paint%20quote`. QR saved as
`whatsapp-qr.png`, scanned by the owner, opens the right chat.

## Not this skill

- Buying ads, fake reviews, or asking customers for reviews in exchange for discounts: never.
- WhatsApp Business API, broadcasts or auto-replies: that is meta-growth-system.
