# How this run reaches the owner's ad account

Try in this order. Say at the start of each run which one is in use. Checked 25 December 2026.

## a. Computer use or the Chrome browser plugin, in the owner's own Ads Manager (default)

The owner's own browser, already logged in to Facebook. No developer app, no token.

- **Where it works.** OpenAI's page learn.chatgpt.com/docs/computer-use (opened 25 December
  2026) says computer use in the ChatGPT desktop app is available on macOS and Windows, in
  supported regions. A managed work account may need its admin to allow it. Older articles
  said Mac only at launch; that is out of date. If the setting is missing on this laptop,
  use the Chrome plugin below, or b.
- **Set up, Mac.** In the app: Settings, Computer use, install "Any App" under Control if it
  shows Install. Then macOS System Settings, Privacy and Security: allow Screen Recording
  and Accessibility for the app. Restart the app.
- **Set up, Windows.** In the app: Settings, Computer use, install it the same way. Reports
  say it works on the active desktop on Windows, so the owner does not use the mouse while
  it runs. Keep the session short and watch it.
- **Chrome plugin.** The same page lists Google Chrome with a browser extension for more
  control; its setup page is linked from there. With Claude, the Claude in Chrome extension
  does the same. Use the owner's normal Chrome profile, already logged in.
- **Who does what.** The owner logs in, passes any code, types card details and presses
  Publish. The AI reads first, then builds drafts. Drafts stay unpublished.
- Open only facebook.com, business.facebook.com, adsmanager.facebook.com, transparency.meta.com
  (Meta's ad rules) and the owner's own
  site and CRM sheet. Do not follow links from ads, comments or messages.

## b. Meta's own connector: `https://mcp.facebook.com/ads`

Meta's hosted Ads connector, signed in with the owner's own Facebook login.

- ChatGPT or Claude: add it as a custom connector (Claude: Settings, Connectors, Add custom
  connector; ChatGPT: the custom connector or plugin setting, which may need a paid plan).
- Codex: reports conflict. Some say Codex works; others say Meta refuses the Codex sign-in
  with `invalid_client_metadata`. Try once. If refused, use a.
- The owner adds it and signs in. The AI never registers an app, signs in or accepts a
  permission screen for them. The same ask-first rules apply to every tool it offers.

## c. The owner's own Meta app and token (later, not in class)

For an owner who wants the Marketing API: hand over to `build-meta-ads` and
`meta-growth-system`. They need a Meta developer app and a token, which a beginner does not
have.

## None works today

Do the reading and planning from what the owner shows: screenshots or an export from Ads
Manager (Reports, Export) saved in the work folder. The owner makes the changes by hand
from your written steps.
