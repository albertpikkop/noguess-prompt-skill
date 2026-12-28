# noguess

> **Growtricity AI Lab (the Growtricity Basic course kit), day one: one line installs the whole kit into Codex.**
>
> Mac (Terminal):
>
> ```bash
> d=$(mktemp -d) && { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d/kit" && sh "$d/kit/install.sh"; rm -rf "$d"; }
> ```
>
> Windows (PowerShell; Git for Windows first):
>
> ```powershell
> $d = Join-Path $env:TEMP ("gt-kit-" + [guid]::NewGuid()); if (New-Item -ItemType Directory -Path $d -ErrorAction SilentlyContinue) { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d\kit"; if ($LASTEXITCODE -eq 0) { powershell -NoProfile -ExecutionPolicy Bypass -File "$d\kit\install.ps1" }; Remove-Item -Recurse -Force $d }
> ```
>
> Claude Code (Mac or Windows): `claude plugin install growtricity-basic --marketplace albertpikkop/noguess-prompt-skill`
>
> Then close Codex, open it again, and type `start`. Details:
> [Growtricity Basic course: one install](#growtricity-basic-course-one-install).

> **Update the WhatsApp gateway (Codex does it for you).** Tell Codex:
> `Update my WhatsApp skill from https://github.com/albertpikkop/noguess-prompt-skill`
> Codex, follow [the update steps](#update-the-whatsapp-gateway-steps-for-codex) below; the owner
> pastes nothing.

**Make your AI stop guessing.** 95% vs 63% in blind tests. A skill for Claude Code, Codex, Cursor and
any agent that reads `SKILL.md`. The method inside is TCE + NHA; students say "TCE this", the command is `noguess`, and `/tce` still works as an alias. It turns a raw ask or a brain dump into a copy-ready
prompt with three parts, Task, Context, Expectations, and marks every gap `[PENDING]`
instead of letting the AI guess. Then it checks the answer against the prompt that
produced it.

TCE opens the loop with structured input. NHA (notes, facts, files) closes it with verified output.

Free tool version, no login: [Prompt Claro](https://www.ashishpunj.com/nha-tce/en/en.html).

## Before and after

You type:

> the submit button on my booking page should be green not blue, and please do not wreck the layout again

You get:

```text
TASK
Change only the colour of the submit button on my booking page from blue to green.

CONTEXT
- The page is live at [PENDING: URL] and customers are using it today.
- The brand colours are already approved. The layout took three weeks and is final.
- The button is blue today. Everything else on the page is correct as it is.

EXPECTATIONS
1. Change only the button colour, nothing else.
2. Do not change the logo colours.
3. Keep the layout and the spacing exactly as they are.
4. Do not add anything new that I did not ask for.
5. Before you change anything, tell me which file and which line will change, then wait for my yes.
6. Check I will run: the button is green, and a screenshot before and after shows no other difference.
```

Point 5 is the line that saves you. First it tells, then you say yes, then it changes.

## First contact

Install it in a beginner's agent and the first thing the agent does with a new project is
build its own context, before it builds anything: restate what it understood, separate
facts from assumptions, say what is missing, name the biggest unknown, ask the three
easiest questions, recommend one small move, and wait. Without this step an agent
sounds intelligent and assumes half the project.

## Update the WhatsApp gateway: steps for Codex

For Codex, when the owner asks to update their WhatsApp skill or gateway. Run every step
yourself; never hand the owner a command to paste. Commands need the internet and the home
folder, so Codex asks the owner once to run them outside its sandbox: they choose Yes (in the
Codex CLI: "Yes, proceed").

1. **Install the current version with the line that installed it.**
   If `~/.codex/skills/whatsapp-gateway/.growtricity-kit` exists (Windows:
   `$HOME\.codex\skills\whatsapp-gateway\.growtricity-kit`), run the Growtricity kit line from the
   top of this page for that computer. Otherwise run the gateway's own line:
   - Mac: `curl -fsSL https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.sh | sh`
   - Windows (PowerShell): `irm https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.ps1 | iex`

   It moves an old `"dailyCap": 40` in `~/.whatsapp-gateway/config.json` to `0` (no limit) once.
   Any other number the owner chose stays, and so does every other setting. It never switches
   sending on or off: that stays the owner's own switch. It deletes, moves or overwrites nothing
   it did not install: the owner's own folders in `~/.whatsapp-gateway` (for example their own
   agent), `auth/` (the WhatsApp link, so no new QR), `store.db`, `media/` stay as they are.
2. **Restart the service on the new code and check it.**
   Mac: `~/.whatsapp-gateway/bin/wa-gateway restart`, then `~/.whatsapp-gateway/bin/wa-gateway status`.
   Windows: `& "$HOME\.whatsapp-gateway\bin\wa-gateway.cmd" restart`, then the same with `status`.
   Check: `version` is `0.2.0` or later; `sending.dailyLimit` is `"none"` (or a number the owner
   set themselves); `sending.enabled` is what it was before; `linked` is still `true`. If the
   service stopped when the command ended, call the `whatsapp_status` tool: it starts the service.
3. **The owner's own agent, in this order.** It lives in a folder in `~/.whatsapp-gateway` that
   the gateway did not install (anything except `app`, `auth`, `bin`, `launcher`, `logs`,
   `media`, `src`, `tmp`). Never edit `auth/`, `store.db` or `config.json`.
   1. **Copy it first.** Copy that whole folder to `~/.whatsapp-gateway-backups/<folder>-<date and
      time>` (Windows: `$HOME\.whatsapp-gateway-backups\...`) and tell the owner where the copy is.
      Edit nothing before the copy exists.
   2. **Make it skip its own messages.** Find where it picks the messages to answer. It must skip
      every message with `sentByAgent: true`. If it picks the owner's messages by `from == "me"`
      alone, add that skip. Keep every check it already has against answering itself (for
      example, remembered ids of what it sent). Test it without sending anything: run that part
      on a sample self-chat whose last message is its own answer marked `sentByAgent: true`; it
      must pick nothing. Then add an owner message after it; it must pick only that one.
   3. **Only when that test passes, remove the copied daily limit:** a `40` next to cap, limit,
      `dailyCap` or `sentToday`, or a check that stops answering after a number of sends a day.
      Never remove a check that stops it answering itself or replying in a loop. Not sure which
      kind a check is? Leave it and tell the owner. If step 2 could not be done or its test
      failed, leave the limit in place too and tell the owner why.
   4. Show the owner each change (file, before, after) and where the copy is.
4. **Tell the owner in two plain lines** what changed (no daily limit; in their own chat the
   agent answers at once) and that sending and the link are as they left them.

## Growtricity Basic course: one install

Growtricity AI Lab: one front door to every engine. For day one of the Growtricity Basic
course. One line installs the whole kit: `noguess`, `business-blueprint`, `first-mvp`,
`simple-english`, `build-first-crm-sheets`, `remotion-ffmpeg-video` (with the Raw to Reel
recipe and template for class 2), the four `meta-growth-system` skills, `whatsapp-gateway`
(your own WhatsApp for the agent; read-only until you switch sending on, see
[its README](plugins/whatsapp-gateway/README.md)), and seven small skills:

- `growtricity-ai-lab`: the front door. Type `start`, `class 1` to `class 6`, or just say
  what you want ("connect my WhatsApp", "test my idea", "make a reel", "set up my ads").
  It names the engine, the first line to type and what you get. On first use it checks which
  engines work on your laptop and gives one next step for each that does not. It replaced
  `growtricity-start`; the install line removes the old folder when the kit put it there.
- `run-meta-ads`: Meta ads from zero in your own Ads Manager, no developer app: Page,
  Instagram, business portfolio, ad account (INR, India time), payment (you type it),
  two-factor, agency access, Pixel, WhatsApp, lead form. Then week by week: 30 and 90 days
  read first, cost per qualified lead from your CRM sheet, rules written before launch, a
  daily look, a weekly review, `ADS-LOG.md`. It reaches Ads Manager through computer use or
  the Chrome plugin; you log in and you press Publish. It asks before any spend, budget
  change, pause or edit to a live ad, and never promises leads or sales.
- `keep-improving`: say `that was wrong` or `remember this`. It writes a dated lesson to
  `LESSONS.md` in your work folder and the rule to `AGENTS.md` (Codex) or `CLAUDE.md` (Claude).
  When the same lesson comes back twice for one skill, it shows the exact edit to your copy of
  that skill and makes it only after your yes, with a backup and undo. `improve my assistant`
  merges the rules once a week. It never sends or uploads anything.
- `quote-from-note`: a quote or a bill from a one-line note (class 4).
- `daily-crm-report`: today's report from your Google Sheet CRM (class 4).
- `listing-and-whatsapp-link`: check your Google listing, make a WhatsApp chat link and its QR (class 5).
- `one-page-website`: a simple one-page website with a WhatsApp button (class 5).

The six classes (growtricity.com/syllabus), as the owner sees them after typing `start`:

| Class | Title | Skills |
|---|---|---|
| 1 | An AI that knows your business | growtricity-ai-lab, business-blueprint, first-mvp, noguess, simple-english, keep-improving |
| 2 | Your reel, posted | remotion-ffmpeg-video (Raw to Reel), create-meta-content |
| 3 | Every WhatsApp enquiry in one sheet | build-first-crm-sheets, whatsapp-gateway |
| 4 | Unpaid bills and today's follow-ups, ready | quote-from-note, daily-crm-report |
| 5 | Your website, live | one-page-website, listing-and-whatsapp-link |
| 6 | Your first ad, sent for review | run-meta-ads |
| After | Meta by API, with your own developer app | meta-growth-system, build-meta-ads, connect-meta-whatsapp |

You need the agent installed and signed in first. Copy the line for your agent, paste it,
press Enter. Nothing else to type.

**Claude Code, on a Mac** (open the Terminal app):

```bash
claude plugin install growtricity-basic --marketplace albertpikkop/noguess-prompt-skill
```

**Claude Code, on Windows** (open PowerShell from the Start menu): the same line.

```powershell
claude plugin install growtricity-basic --marketplace albertpikkop/noguess-prompt-skill
```

It adds the marketplace and installs the bundle with its seven parts (the kit's own six skills come with it). If it says the option
`--marketplace` is unknown, run `claude update` first (it needs Claude Code 2.1.292 or newer).
If you added this marketplace before and it says the plugin is not found, run
`claude plugin marketplace update ashishpunj` and then `claude plugin install growtricity-basic@ashishpunj`.

**Codex (the Codex app or the Codex CLI, with ChatGPT Plus), on a Mac** (Terminal):

```bash
d=$(mktemp -d) && { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d/kit" && sh "$d/kit/install.sh"; rm -rf "$d"; }
```

If the Mac asks to install "command line developer tools", say Install, wait, and paste the line again.

**Codex, on Windows** (PowerShell). Install Git for Windows from git-scm.com first, if you do not have it.

```powershell
$d = Join-Path $env:TEMP ("gt-kit-" + [guid]::NewGuid()); if (New-Item -ItemType Directory -Path $d -ErrorAction SilentlyContinue) { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d\kit"; if ($LASTEXITCODE -eq 0) { powershell -NoProfile -ExecutionPolicy Bypass -File "$d\kit\install.ps1" }; Remove-Item -Recurse -Force $d }
```

The Codex installer copies the skills into your `.codex/skills` folder (`~/.codex/skills` on a
Mac, `%USERPROFILE%\.codex\skills` on Windows). It needs no admin rights and downloads nothing
except these public GitHub repos. It downloads into a new temporary folder and deletes only
that folder afterwards. If the video skill it downloads has no Raw to Reel recipe, it stops before
copying anything. It replaces only skill folders it installed itself: if you already have
a folder with the same name, it leaves it alone, says SKIPPED, and asks you to move it. If Node.js 20 or newer is installed, it also registers the WhatsApp gateway's tools with Codex
(their packages download the first time you use them). Close Codex, open it again, and type `start`.
Run the same line again later to update.

**Check it worked**: in a new chat, type `start`: the reply is the readiness check and the six classes. Then type `quote banao: 2 kg cake 650 per kg, 100 delivery`. The
reply must show the sums (2 x 650 = 1,300, total 1,400) and invent no GST and no bill number.

## The student kit: nine skills, one marketplace

`noguess` is the method. Three thinking skills sit on it: `business-blueprint` (the plan, in
three kept versions, in `plugins/business-blueprint`), [first-mvp](plugins/first-mvp/README.md) (one small
test of your idea with real people, before you build it big) and `churn-autopsy` (why customers
leave: a ledger of every customer who left, five suspects scored against it, causes ranked by
how many customers each one explains, in `plugins/churn-autopsy`). Two build skills use it:
[build-first-crm](https://github.com/albertpikkop/first-crm-skill) (a first CRM from your
business truth) and [remotion-ffmpeg-video](https://github.com/albertpikkop/remotion-ffmpeg-video-skill)
(a first video). `build-first-crm-sheets`, in `plugins/build-first-crm-sheets`, is the CRM for someone who
wants no server: a Google Sheet in their own Drive is the database, read and written through
the agent's Google connector. One selling skill, `live-shopping`, plans a live selling show on Instagram
or Facebook for a seller in India: can you go live today, the running order, a script per
product, the order desk from comment to WhatsApp to UPI, and the scorecard, built from live
selling in China and TV selling in the US, in `plugins/live-shopping`. All of them share one
file, `BUSINESS-TRUTH.md`, so the student explains their business once. Day-one setup, per
machine, is in [SETUP.md](SETUP.md).

## WhatsApp gateway

`whatsapp-gateway` links your own WhatsApp to your Mac or Windows laptop as a linked device and
gives Claude Code and Codex tools to read, search and (once you allow it) send. Unofficial, built
on Baileys; read-only by default. Install lines, what history WhatsApp gives, and the safety
rules: [plugins/whatsapp-gateway/README.md](plugins/whatsapp-gateway/README.md).

## Install

**Claude Code** (two commands, then say "noguess this" or "TCE this" in any project):

```bash
claude plugin marketplace add albertpikkop/noguess-prompt-skill
```

```bash
claude plugin install noguess@ashishpunj
```

**Any agent, from GitHub** (Claude Code, Codex, Cursor and others, using the open
`skills` tool):

```bash
npx skills add albertpikkop/noguess-prompt-skill
```

**Codex, by hand:** copy `plugins/noguess/skills/noguess` into `~/.codex/skills/noguess`
(and `plugins/noguess/skills/tce` next to it if you want `/tce` as the command). Codex lists the
skill on the next start.

**Windows:** the Claude Code commands above are the same in PowerShell. For Codex, the folder is
`%USERPROFILE%\.codex\skills\noguess`. For `npx skills add`, install Node.js first.

**Claude app and claude.ai:** download `dist/noguess.skill` from the latest release and add
it in the Skills panel.

## What is in the skill

- `SKILL.md`: the method (the `tce/` folder beside it is only the alias). The three parts, the sorting rule (T and E are orders, C is
  facts only), the procedure, the output shape, the check that closes the loop, the NHA
  structure (notes, facts, files) for messy input, the five context problems, and a
  Make it yours section for your own rules.
- `references/examples.md`: six worked examples, from a first conversation to a button
  colour to a login bug to a reply to a customer, plus the check applied.
- `references/build-prompt.md`: the long form for a new build or a client site, with
  the pre-flight and the second prompt that checks the build.
- `references/the-loop-once.md`: one case through all four moves, TCE #0 to the check,
  so the sequence is visible.
- `evals/`: the test asks and the checks used to grade it.

## The method in one screen

- **Task**: the one job. One sentence, one verb.
- **Context**: what is already true. Facts, files, links. No orders.
- **Expectations**: what the answer must obey. Output shape, checks a human can run,
  what not to touch, what to do when something is missing.
- The test for Context: if a line tells the machine to do something, it is not Context.
- Every gap is `[PENDING: what is needed]`. Never guessed, never blank.
- Three questions at most, and only ones that change the result.
- When the answer comes back, check it: invented, met or not met per rule, assumed
  without being told. Report first, fix after.

## Tested, not vibes

Every version is run on fictional asks twice, once with the skill and once without, and
graded by separate agents that did not see it being built. v0.2.0: prompt writing 95% vs
63%, first contact 91% vs 32%, a Hinglish first message 100% vs 30%, and a developer in a
repo with AGENTS.md 86% vs 100% (the skill's job there is to stay out of the way; the one
miss is fixed). The test asks and checks are in `plugins/noguess/skills/noguess/evals/`.

## Send your catches back

The skill ends with a catch ledger: every time you correct a prompt it produced, write the
rule there. If a rule made your agent better, send it back as an issue or a pull request on
this repo. The good ones go into the next version with your name on it. Versions are
tagged; `claude plugin marketplace update ashishpunj` pulls the latest.

## Upgrading (for the maintainer)

Edit the files under `plugins/noguess/skills/noguess/`, add a section to `CHANGELOG.md`, then:

```bash
scripts/release.sh 0.2.0 "one line on what changed"
```

That bumps the version, packages `dist/noguess.skill`, commits, tags and publishes the release.

## The numbers

Three rounds of fictional asks, each run with the skill and without, graded by separate agents
that never saw the skill: 88% vs 54%, then 95% vs 63% on the public version, then 91% vs 32%
on a person's first message about a project. The test asks and checks are in `evals/`.

## Renamed

First published as `tce-skill`. That name redirects here; old install lines keep working.

## Credit

The three-part shape, Task + Context + Expectation, is from OpenAI's ChatGPT Foundations
for Teachers course. The sorting rule, the do-not lines, the tell-before-change line,
`[PENDING]` instead of guessing, the check prompt, and NHA (Notas, Hechos, Archivos, the
anti-hallucination method) are by [Ashish Punj](https://ashishpunj.com), who taught the
method to lawyers in Mexico and teaches it in Chandigarh.

The ninth, `simple-english`, gives short, plain replies. It is by AminBlg, MIT; see `plugins/simple-english/SOURCE.md`.

## Client text guard (contributors)

This repo is public. Client names, words from a client's messages or clips, and transcripts
must never go in it, in a file or in a commit message. A guard refuses them. The words it looks
for are kept in a private denylist **outside** the repo; the repo holds only the checker.

1. Get the denylist file from Ashish and keep it outside any repo, for example
   `~/.config/growtricity/client-denylist.txt`. One marker per line, matched without regard to
   case or spacing; a line starting with `re:` is a regular expression; `#` starts a comment.
2. Point the guard at it in your shell profile:
   `export CLIENT_DENYLIST=~/.config/growtricity/client-denylist.txt`
3. Turn on the hooks once per clone: `git config core.hooksPath .githooks`.
   `pre-commit` checks the lines you add; `commit-msg` checks the message.

Without `CLIENT_DENYLIST` it refuses every commit, so it never passes silently. A match names
the file, line and denylist entry number, never the words. CI runs the same guard on every pull
request and push to main, reading the denylist from the `CLIENT_DENYLIST_TEXT` repository
secret (forks get only the transcript rule). Examples in skills are invented. Tests:
`python3 scripts/test_client_guard.py`.

## License

MIT. Use it, fork it, teach it. Keep the credit line.
