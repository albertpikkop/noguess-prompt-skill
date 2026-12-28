# Changelog

## whatsapp-gateway v0.2.0: free-flowing WhatsApp, 28 December 2026

No daily send limit by default. `sending.dailyCap` now defaults to `0` (none); an owner may
still set one (`wa-gateway sending on --cap N`, or `config.json`), and it applies to other
people only. The agent no longer stops with "daily send cap reached" in the middle of a
conversation.

The owner's own chat ("Message yourself") flows freely: sending must still be on, but answers
there go at once, with no pause and no "typing...", are never counted against a cap, and are not
blocked by `allowedChats`. The gateway knows that chat from the linked account itself (its phone
id and its `@lid` id); a chat that only looks like it is treated as anyone else's, and so is
every chat when the account's ids are not known. `whatsapp_status` lists the ids under
`sending.selfChat`; a send there returns `selfChat: true`. Messages sent through the gateway now
read back with `sentByAgent: true`, and the skill tells the agent never to answer those (a mark,
not a lock: an agent must skip them itself). `chat: "me"` (or "myself") always means the owner's
own chat, never a contact whose name contains those letters, and is refused while the own
identity is unknown. The
gateway itself has no auto-reply loop; the agent reads the chat when it is asked to.

Existing installs: older versions wrote `"dailyCap": 40` into `config.json`. On the first
install, agent start or service start of this version, a stored `40` with no `configVersion`
becomes `0` and `"configVersion": 2` is added, once. Any other number stays, a `40` set later
stays, every other setting is kept, the file is replaced atomically, and unreadable JSON is
left untouched as before. Codex: run the same install line again. Claude Code:
`claude plugin marketplace update ashishpunj`, then
`claude plugin update whatsapp-gateway@ashishpunj`. The running service restarts on the new
code by itself on the next install or tool call.

Codex updates it by itself. The owner tells Codex `Update my WhatsApp skill from
https://github.com/albertpikkop/noguess-prompt-skill`; the update steps sit at the top of the
repo README and in the skill. Codex runs the line that installed it (the kit line when the skill
copy holds the kit marker, else the gateway line), restarts the service, checks `version` and
`sending.dailyLimit`, then works on the owner's own agent in this order: copies its folder to
`~/.whatsapp-gateway-backups`, makes it skip `sentByAgent` messages and tests that without
sending, and only then removes a copied limit of 40 (never a guard against answering itself),
showing each change; then it says what changed in two lines. The update deletes,
moves or overwrites nothing it did not install there (the owner's own agent folder, `auth/`, so
no new QR, `store.db`, `media/`), and never switches sending on or off. `status` now carries
the service `version`, and `sending.dailyLimit` ("none" or the number) next to the numeric
`dailyCap`. CI runs an update over such a home on Linux, macOS and Windows.

Windows, as a student's Codex runs it. `config.json` with a BOM (Notepad, Windows PowerShell
5.1) is read and migrated; before, the service did not start. Both `install.ps1` files run git
and node through one helper that never turns their progress on stderr into a stopping error in
Windows PowerShell 5.1 with output redirected, and judge them by exit code. A failed
`git pull --ff-only` stops with a plain message before anything is installed, and local edits
are kept (`install.sh` too). A user with no Path variable of their own no longer crashes the
installer. When the migration lifts a stored 40, the install says so in one line, the kit
installers included. On Windows the service is started so that it holds none of the installer's
handles, so the install command returns while the service runs on (before, a caller reading the
installer's output through a pipe, as Codex does, waited for ever). CI runs an update over a running 0.1.0 install, with a BOM config and no
user Path, under Windows PowerShell 5.1 and PowerShell 7 with output redirected.

Unchanged for chats with other people: sending is off until the owner switches it on, the
owner names the chat, one send at a time, the random pause and typing, `allowedChats`, no bulk
or cold messages, and the ban-risk notice. SKILL.md, README, the notice, the tool descriptions
and the CLI wording match. Tests: no cap by default (45 sends), an owner cap for other people,
self-chat by phone id and by lid neither counted nor delayed, look-alike chats, unknown
identity, sending off, a queued self-chat send dropped, the `sentByAgent` mark, every migration
case including the install command and the MCP start, a hand-made `dailyCap: 0` with an
allowlist kept, sending kept on or off, and the owner's own files byte for byte.

## growtricity-basic v0.4.0: Growtricity AI Lab, 25 December 2026

One front door for the whole kit. `growtricity-ai-lab` ("Growtricity AI Lab") replaces
`growtricity-start` and keeps its triggers (`start`, `class 1`, `aaj kya karna hai`, `help`),
plus plain requests such as "connect my WhatsApp" or "set up my ads". A routing table gives the
engine, the first line to type and what the owner gets; the class map follows the six classes
on growtricity.com/syllabus (checked 25 December 2026); a first-run readiness check says which
engines work on this laptop and one next step for each that does not. It hands over and never
copies an engine's steps.

New `run-meta-ads`, for an owner with no developer app. Part 1 sets up Meta from zero, each step
checked first and skipped when done: Page, Instagram, business portfolio, ad account (INR,
Asia/Kolkata, confirmed first), payment (the owner types it), two-factor and verification,
agency partner access (the owner keeps ownership; the agency and its live campaigns are never
touched), Pixel when there is a website, WhatsApp, form or WhatsApp as the destination. Part 2
runs it: 30 and 90 days read first, cost per qualified lead and per sale from the CRM sheet,
one goal and one audience with two or three creatives, naming and UTM, a learning budget worked
out from the owner's own cost per lead, keep, stop and scale rules written before launch, no
edits while learning, a daily look, a weekly review with one change, a monthly agency
comparison, creative fatigue, lead follow-up speed, a weekly report and `ADS-LOG.md`. Access in
order: computer use or the Chrome plugin in the owner's own Ads Manager; Meta's connector at
mcp.facebook.com/ads (try once in Codex); the owner's own app and token through build-meta-ads.
Publish, switch on, budget changes, pauses and live edits each need the owner's yes naming the
account, amount per day and end date; the owner presses Publish. Meta's own help pages did not
open here on 25 December 2026, so the kit gives no learning-phase or policy numbers: it says
"check in Ads Manager".

`install.sh` and `install.ps1` now install `first-mvp` (it was missing for Codex students) and
remove an old `growtricity-start` only when the new front door landed and the old folder holds
the kit marker; a link, or a folder the kit did not install, is left untouched and reported.
The install line is unchanged. The plugin, marketplace and repo names are unchanged, so old
install lines keep working. `first-mvp` is now a dependency of `growtricity-basic`. Tests: the
routing table against what the installer lands, six classes, description length, the update
over an old `growtricity-start` (with marker, without, and as a link or junction). Evals for both
new skills.

## first-mvp v0.1.0, 23 December 2026

A new skill for someone with an idea and nothing built: six questions, the one big guess, one
small test (by hand before software), a pass mark set before the test, and an honest reading of
the result: continue, change one thing, stop, or not a fair test yet. One page, `MVP-v1.md`,
saved only after a yes. It is a separate install, not part of the Basic course one-line kit.

## business-blueprint, 21 December 2026

Six questions instead of ten, the same six a person answers in class 1 and on the plan sheet:
what you sell and who buys it most; how customers find you; what goes wrong most often; the
one task that takes the most time; what you have tried; the one thing to get better in 90 days.
Each carries a made-up jewellery showroom example. The four old questions (what it is worth,
the hours and money you can give, your proof, the one thing that if wrong makes the rest
pointless) are no longer asked up front: the attack asks them as follow-ups, only where v0 does
not answer them. A v0 written with the ten questions still counts. The ten-question sheet stays
at growtricity-plan.pages.dev/ten-questions.

## growtricity-basic v0.3.0, 18 December 2026

Day one in one install, mapped to the four classes. Two new skills in the kit:
`growtricity-start` (type `start`, or `class 1` to `class 4`: the goal, the skills, the steps in
order and the finished thing; every kit skill is mapped once, `connect-meta-whatsapp` under
"after the course") and `keep-improving` (a dated lesson in `LESSONS.md` and a deduplicated rule
under `## Lessons` in `AGENTS.md` or `CLAUDE.md`; the same lesson twice for one skill gives an
exact diff for the owner's local copy, applied only after a yes, with a backup, a CHANGELOG line
in `assistant-changes/` and undo; a weekly merge; a feedback note for Growtricity that is refused
while it holds numbers, money, emails, handles or links, and is never sent). Its
`scripts/keep-improving.mjs` writes only in the work folder, its instructions file and the local
skills folder, and refuses links. `install.sh` and `install.ps1` now stop before copying anything
when the downloaded video skill has no Raw to Reel reference and template (remotion-ffmpeg-video-skill
c4b68e7 or later). README and SETUP show the one-line install at the top. Tests: the start-here map
against what the installer lands, the Raw to Reel check, `install.ps1` and `install.sh` copying the
same kit skills, and 16 keep-improving tests in CI on Linux, macOS and Windows, Node 20 and 22.
`install.ps1` was read here, not run; CI runs it on Windows. Also `orca.yaml` with
`scripts/orca-setup.sh`, the setup for a new worktree of this repo.

## whatsapp-gateway v0.1.0, 17 December 2026

A new plugin: the owner's own WhatsApp as a linked device, built on Baileys 7.2.3. One local
Node service (one per computer, shared by Claude Code and Codex) and a zero-dependency MCP
server over stdio with eleven tools: status, link (QR in the terminal and as a PNG, or a pairing
code), list chats, list groups, group info, read, search, fetch older messages, send text (reply
and mentions), send file (PDF as a document with a first-page preview, PNG/JPG as a photo, MP4 as
an inline video with a thumbnail, audio as an Ogg Opus voice note) and download media. Full
history at link time into local SQLite, live messages after. Read-only by default: only the owner
switches sending on, at a terminal; sends are paced with a random pause and a typing indicator,
one at a time, under a daily cap and an optional allowlist. Session and data under
`~/.whatsapp-gateway`, files 600. Reconnects with backoff; stops on logout, takeover or an
unscanned QR. Install: the Claude Code plugin, or `install.sh` / `install.ps1` for Codex.
`growtricity-basic` v0.2.0 depends on it, and the kit's Codex installers copy its skill and register
its MCP server (packages download on first use). Review fixes: Codex's `config.toml` is edited in place (only
`[mcp_servers.whatsapp-gateway]`, a timestamped backup, refused when it cannot be read safely);
folders are deleted only when the gateway created them (marker inside, inside its own folder, never
a link or junction); every send is checked again right before the socket call, so a queued send
is dropped when sending is switched off or the cap fills; the lockfile is pinned and `npm ci` is
the install. 65 unit tests with a mocked socket; not yet linked to a real number (see the pull
request).

## growtricity-basic v0.1.0, 17 December 2026

One install for class 1 of the Growtricity Basic course. `growtricity-basic` depends on noguess,
business-blueprint, simple-english, build-first-crm-sheets, remotion-ffmpeg-video and
meta-growth-system (now in the marketplace, from its own repo), so Claude Code installs all six with
one command. It carries four new skills with invented examples: quote-from-note, daily-crm-report,
listing-and-whatsapp-link and one-page-website. Codex: `agents/openai.yaml` for noguess,
business-blueprint, simple-english and the four new skills, and `install.sh` / `install.ps1`, which
copy the kit into `~/.codex/skills`. They replace only folders they installed themselves (a `.growtricity-kit` marker
inside), and refuse links, junctions and anything else; `scripts/test_install.py` and
`scripts/test_install.ps1` test that in CI on Linux, macOS and Windows. Added the client text guard from remotion-ffmpeg-video-skill
(hooks, CI, tests); here it also checks merge commits and refuses a denylist with a broken
regular expression. Tried in a throwaway HOME on Linux for Claude Code 2.1.346 and Codex 0.172.0;
`install.ps1` was read, not run.

## simple-english 3.0.1-3, 17 December 2026

The examples in `rule-catalog.md` keep permission and add no actor, and `word-swaps.md` keeps an aim as an aim and
points back to the section that wins.

## simple-english 3.0.1-2, 17 December 2026

Added to the marketplace: short, plain replies. Adapted from AminBlg/SimpleEnglish 3.0.1 (MIT) with the lite level and
strict mode only; no hooks or scripts. Warnings, costs, approvals, waiting conditions, strength, certainty and the
owner's format requests win over the wording rules.

## build-first-crm-sheets v0.1.0, 16 December 2026

Who owes money honours Dues Next follow-up, and the new-sheet Balance formula reads amounts
typed with Rs or ₹.

New skill beside build-first-crm, which is unchanged. The database is a Google Sheet in the
owner's own Drive, read and written through the agent's Google connector. No server, no
keys, no public page. It drafts messages and never sends them.

Checked live on a throwaway sheet through Claude's Google Sheets connector: an append action
inserts a row without the formulas, so the skill writes exact ranges only; customer text
starting with = runs as a formula unless it has a leading apostrophe; skipping the balance
column keeps its formula. Not tried: ChatGPT or Codex, and a full run of the skill by a
fresh agent.

Also in 0.1.0, after review: no customer data until the owner confirms General access is Restricted and
the People with access list; before a payment, a retry or a success report the bill is checked by customer, bill
number, date, amount and Received, also when the owner types it by hand; amounts take Indian or international comma
grouping and refuse a space inside the number, tested on every sheet, new or in use; a bill is looked for on the whole
tab before a new row and after an unclear write; dues come only from bills the owner gives or confirms. Stage 2 also
tests a bad Received amount and date-like inputs such as `12/5`; the bill is checked again before the second range of a
Dues row; and a hand-typed new enquiry or bill goes only into a row that the owner has seen is empty. The test skips,
and says so, only when LibreOffice cannot start; a failed conversion prints its error and fails. A date serial typed into
a number cell is counted as an amount, which is why the amount cells are Plain text.

## business-blueprint v0.2.0, 8 October 2026

The ten questions, reworded for the two people who answer them. Students with a salary
stalled on "price", "capacity" and "who is it for"; the words assumed a shop.

- The ten questions carry an example line for both profiles, and "business or job?" is
  asked in the same message, never as a turn of its own. The lines are shapes, never
  answers; the agent fills none in.
- Question 6 is now "What is it worth, and to whom?": a price for an owner, hours saved or
  a raise or side income for an employee, and "not sure yet" stays [PENDING] by design.
- Question 7 is "How much can I take on?", with the job's own limits (company data, tools,
  clients) written down as facts. Question 10 keeps "biggest unknown or decision" and adds
  the test: the one that, if wrong, makes the rest pointless.
- Plan file headings are unchanged, so existing PLAN files still match.

## live-shopping v0.1.0, 25 September 2026

New skill, the kit's first selling skill. For a seller in India who wants to sell live on
Instagram or Facebook, learning from live selling in China and TV selling in the US.

- Can you go live today: Instagram needs a public account and 1,000 followers; Facebook, a
  Page or a profile with professional mode on, 100 followers and an account at least 60
  days old. The Live screen in the app is the final word, read without pressing Go Live.
  Not eligible yet: a runway of short videos, and no go-live date until the app says yes.
- Shopping inside a live has ended on both platforms, so the plan joins three things by
  hand: the show, the order on WhatsApp, payment by UPI. Paid means the money shows in the
  seller's own bank or UPI app; a screenshot is not payment.
- The running order from a Chinese operator guide: the opener and the bestseller first,
  profit items and an optional anchor for a bigger show, and a closer. A 90-second script
  per product in five beats.
- The order desk: a code in the comments, first comment first chance, the details with a
  pay-by time, one reminder and never a second, then the next in line.
- Honest urgency only, read from India's 2023 dark patterns guidelines as a law firm
  summarises them: the real count, and at most one show-only price with a real end time.
  Videos that stay up after the show carry no count and no show price.
- The trust kit, seven days to the first show, and a five-number scorecard after it.
- Five evals: a Surat saree seller, a Mohali bakery below both follower lines, a seller who
  wants a resetting timer and "sirf 2 piece bache hain" with 50 in stock, a one-line ask,
  and a seller who wants the agent to send payment reminders and chase every two hours.
- Blind run, one grader per answer, not told which answer had the skill: with the skill 44
  of 44 checks, without it 30 of 44. Without it: no eligibility check for the saree seller
  and an invented saree, fabric and price; a forecast of 5 to 15 viewers for the bakery; a
  resetting timer kept as "rounds"; four questions for the one-line ask; a screenshot taken
  as payment and a second reminder planned. One of the 14 misses is the [PENDING] label
  itself, which only the skill asks for. The answers came from the skill as it stood at
  its third review. Fixed after it: recorded videos and the replay carry no count and no
  show price, advice lines are labelled, the UPI PIN joins the trust kit, a two-hour
  pay-by window with the one reminder 30 minutes before it, and a tighter checklist in
  which no mistake counts twice.

## churn-autopsy v0.1.0, 15 September 2026

New skill, the fourth thinking piece of the kit. Built for an owner with 100% client churn
who was hoping the cause was quality, CX or UX and asking the machine to confirm it.

- One law: no cause before the ledger. One row per customer who left, from the owner's own
  data, every silent cell [PENDING].
- Five suspects tried in a fixed order so the unfamiliar ones cannot be skipped: selection,
  promise, delivery, experience, economics. Each scored per row, with the cell it rests on.
- The counting rule: a cause is ranked by how many rows it explains; one row is an anecdote;
  the owner's own theory is reported with its count, whether it came first or last.
- Five exit interview questions, drafted by the agent, sent by the owner, pasted back verbatim.
- The autopsy file in the NHA shape; no retention plan, offer, tool or hire inside it.
- Three evals: an Upwork agency at 100% churn with a 12 row sheet, an owner certain it is the
  report when 6 of 8 students left before ever seeing one, and a gym owner with no sheet who
  wants an offer.
- After the first cold run (with the skill 27 of 28 checks, without it 11 of 28): a norm
  claim with no number ("normal for an account this size") is a benchmark too and is cut
  unless sourced; every derived number is shown with its cells and arithmetic, and "X times"
  names both ends of the comparison.

## business-blueprint v0.1.1, 5 September 2026

After a cold review of v0.1.0 (30 findings). The worked example invented a business name, a
price, an offer and a customer quote in a skill whose one promise is that nothing is
invented; all three fixtures are rewritten so every line is a fact the person gave, an
Assumption, or [PENDING], and disproven assumptions stay visible with their counts.

- A lift is something to find out or decide, never the answer itself ("ask three owners
  what they pay today", never "charge Rs 500").
- A plan that arrives good enough is offered the attack, never ambushed with it.
- A survey that contradicts nothing is a warning and a result, not a dead end; a missing
  bar writes v1 instead of refusing.
- The pivot procedure also fires when the offer moves, and "keep" is argued as what would
  have to be true for the data to be wrong.
- `BUSINESS-TRUTH.md` is shown and gets the same yes `noguess` asks for before it is
  written, and uses the shared template's headings exactly, so `build-first-crm` never
  re-interviews.
- Triggers added for the later pivot ("a customer told me something", "should I pivot")
  and more Hinglish; a work-shaped ask is handed back to `noguess`.
- Plain words: "cost if it stays" instead of "size", "the survey" instead of "the
  instrument", long sentences split.
- Evals aligned with the skill's own rules.

## business-blueprint v0.1.0 and noguess v0.5.0, 5 September 2026

- New skill in the kit, `business-blueprint`: the plan in three kept versions. Ten plain
  questions answered in the person's own words become `PLAN-v0.md`; a gap attack that
  scores each area, names the gap under every score and never scores an assumption
  above 7 becomes `PLAN-v1.md`; seven survey questions and ten answers from strangers
  become `PLAN-v2-BLUEPRINT.md`. `BUSINESS-TRUTH.md` is written from v0 onward so a
  builder never interviews twice.
- A pivot is handled, not just named: the data that contradicts the plan, the three
  options with their cost, one recommendation with the reason, what survives of anything
  already built, and the person decides. A later pivot writes `PLAN-v3-BLUEPRINT.md`; the
  highest number is current.
- A plan that already exists under any name (a business-plan.md, notes, a pasted
  paragraph) is read and judged, not re-asked: at most three questions, none if it is
  good enough, then straight to the next real step.
- The folder decides, not the order: one shared contract, identical in every skill of the
  kit. Read the folder first, never re-ask what a file answers, never refuse because an
  earlier step is missing, one skill answers a message, facts live in one file.
- noguess: a business idea with no plan is handed to the plan skill, not straight to a
  builder.

## v0.4.0, 4 September 2026

The three-skill journey, after a cold review of the set.

- The truth file has one name everywhere: `BUSINESS-TRUTH.md`, with one template shared by
  noguess, build-first-crm and remotion-ffmpeg-video, including "What exists now" and
  "Prompting rules learned" so the file keeps getting smarter.
- Hand-over rules: noguess owns TCE #0, the truth file and the check; an installed build skill
  owns the build once the file is approved, and reads it instead of asking again.
- TCE #0 ends by naming the word that moves the student on: "Reply yes when this is right."
- The marketplace lists all three plugins, so Claude Code students run one marketplace add.
- SETUP.md: day one per machine (Claude Code, Codex, Mac, Windows, FFmpeg, Python, Supabase).
- The `tce` alias survives being copied alone.

## v0.3.0, 3 September 2026

- Renamed to `noguess`. The repo, plugin, skill and command are `noguess`; `/tce` stays as an alias.
- The method inside is unchanged: TCE + NHA, four moves, stage rules.
- Promise line and topics on the repo, so strangers can find it.

## v0.2.0, 3 September 2026

Rewritten after a cold review by a separate agent that had not seen the skill being built.

- Stand-down rules, in the description and the body: a repo that already has a truth file,
  an ask that names a file and a fix, one small reversible step, a gap analysis that already
  ran, or a question. Then the agent does the work.
- Settled prompt versus doing the work: the block is the deliverable only when a prompt was
  asked for; otherwise it is the agent's own brief.
- The truth file has a template inside SKILL.md, and a phone-only version.
- No secrets, keys, card numbers or customers' personal details in Context or the truth file.
- The check has a path when no spec is attached: an assumed spec, three lines, corrected by
  the person.
- Truth files win on facts about the business; the live person wins on the task.
- Assumptions are labelled "not verified" and are the only guesses allowed in Context.
- Language: Hindi and Hinglish asks get Hindi and Hinglish answers; the labels stay English;
  Hindi trigger phrases in the description.
- The long form is for developers; an owner's new build stays in the short form.
- Questions: one ask each. Contradicting input becomes [PENDING: which is right].
- Your own rules go into your project's truth file, not into this file, which updates.
- Credit trimmed to two lines inside the skill; the author's house rules removed from the
  examples. About a quarter of the body cut.
- Tests: a developer in a repo with AGENTS.md (the skill must stay out of the way) and a
  Hinglish first message.

## v0.1.0, 3 September 2026

First public version.

- The four moves: TCE #0 (the gap analysis at first contact, six fixed steps, invent
  nothing, wait), the truth file, one TCE per task, the check that closes the loop.
- The sorting rule: T and E are orders, C is facts only. An order never sits in Context.
- [PENDING] instead of guessing, do-not lines, tell-before-change, three questions at most,
  one ask per question.
- NHA as the output structure for messy input: notes, facts, files.
- Stage rules so the person never runs anything twice.
- Tested with and without the skill on fictional asks, graded by separate agents: 88% vs
  54%, then 95% vs 63%, then 91% vs 32% on first contact.
