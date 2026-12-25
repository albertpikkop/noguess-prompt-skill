# Day one: setting up a student's machine

**Growtricity AI Lab (the Growtricity Basic course kit): one line installs the whole kit into
Codex**, including the front door `growtricity-ai-lab` (type `start`), `run-meta-ads`,
`first-mvp` and `keep-improving`.

Mac (Terminal):

```bash
d=$(mktemp -d) && { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d/kit" && sh "$d/kit/install.sh"; rm -rf "$d"; }
```

Windows (PowerShell; install Git for Windows from git-scm.com first):

```powershell
$d = Join-Path $env:TEMP ("gt-kit-" + [guid]::NewGuid()); if (New-Item -ItemType Directory -Path $d -ErrorAction SilentlyContinue) { git clone -q --depth 1 https://github.com/albertpikkop/noguess-prompt-skill "$d\kit"; if ($LASTEXITCODE -eq 0) { powershell -NoProfile -ExecutionPolicy Bypass -File "$d\kit\install.ps1" }; Remove-Item -Recurse -Force $d }
```

Claude Code, Mac or Windows: `claude plugin install growtricity-basic --marketplace albertpikkop/noguess-prompt-skill`.
Then restart the agent and type `start`. More in [README.md](README.md), "Growtricity Basic
course: one install". Node.js 20 or newer (step 1 below) is needed for the WhatsApp gateway
and for `keep-improving`; FFmpeg and Python (below) for the video skill.

Nine skills, one method. `noguess` (the TCE + NHA method), `business-blueprint` (the plan in
three versions), `first-mvp` (one small test of the idea, before building), `churn-autopsy` (why customers leave, counted before it is fixed),
`live-shopping` (a live selling show on Instagram or Facebook, from comment to UPI),
`build-first-crm` (a first CRM from the business truth), `build-first-crm-sheets` (a first CRM
in your own Google Sheet; needs only the Google Drive and Sheets connector, signed in), `remotion-ffmpeg-video` (a first
video), `simple-english` (short, plain replies). Do these steps once, in order.

Only want the Google Sheets CRM (`build-first-crm-sheets`)? It needs no Node.js, no Supabase and
no host: connect Google Drive and Google Sheets in your app (both), then install the skill. In ChatGPT, if your plan
offers Skills, upload the skill folder, reference file included (not tried).

Growtricity Basic course students: the one-line install for Claude Code and Codex, Mac and
Windows, is in [README.md](README.md), "Growtricity Basic course: one install". Do the steps
below only for the skills that need them (Supabase for `build-first-crm`, FFmpeg for the video).

## Everyone

1. **Node.js**, the LTS version from nodejs.org (the Windows installer or the Mac package).
   Check in a terminal: `node -v`.
2. **A Supabase account** at supabase.com, free plan. One project per student. Never put two
   students' customers in one project.
3. **An email you control** (it becomes the operator login) and a **password manager**. The
   CRM skill gives you a temporary password in the chat; change it after your first login.
4. **A free static host account**, Cloudflare Pages is fine (pages.cloudflare.com), for the
   page the CRM skill builds. Codex students who enable Sites can skip this.
5. **One folder for the business.** Make it, open the agent inside it, and keep using it.
   `BUSINESS-TRUTH.md`, the one file the skills share, lives there.
6. **Optional, for the two emails on each enquiry**: a free Resend account (resend.com). To
   email your customers rather than only yourself, you also need a domain you own and verify
   in Resend; until then the skill sends only the operator email and says so.

On a fresh Mac, `brew` (brew.sh) comes first; the FFmpeg step needs it, and the first
`python3` command may ask to install Apple's command line tools: say yes.

## Claude Code, on Mac or on Windows PowerShell

```bash
claude plugin marketplace add albertpikkop/noguess-prompt-skill
```

```bash
claude plugin install noguess@ashishpunj
```

```bash
claude plugin install business-blueprint@ashishpunj
```

```bash
claude plugin install first-mvp@ashishpunj
```

```bash
claude plugin install churn-autopsy@ashishpunj
```

```bash
claude plugin install live-shopping@ashishpunj
```

```bash
claude plugin install build-first-crm@ashishpunj
```

```bash
claude plugin install build-first-crm-sheets@ashishpunj
```

```bash
claude plugin install remotion-ffmpeg-video@ashishpunj
```

```bash
claude plugin install simple-english@ashishpunj
```

Then connect Supabase to Claude Code. The current command is on
supabase.com/docs/guides/getting-started/mcp; as of September 2026 it is
`claude mcp add --transport http supabase https://mcp.supabase.com/mcp`, and the first use
opens a browser to sign in. The CRM skill checks for this and stops with a plain next step if
it is missing.

## Codex, on Mac or on Windows

1. Sites is optional. The CRM skill's static path works in Codex on a free static host, so
   a student can skip Sites entirely. If you want Sites, enable it in Codex's plugin settings
   (the menu differs by version). Either way, install the Supabase plugin in Codex and sign
   in to your Supabase account when it asks.
2. Install the skills. Either one command per repository (the first one brings the whole kit):

```bash
npx skills add albertpikkop/noguess-prompt-skill
```

```bash
npx skills add albertpikkop/first-crm-skill
```

```bash
npx skills add albertpikkop/remotion-ffmpeg-video-skill
```

   or by hand: download each repo and copy each skill folder into `~/.codex/skills/` on Mac,
   or `%USERPROFILE%\.codex\skills\` on Windows. In this kit's repo a skill folder is
   `plugins/<name>/skills/<name>`, for example `plugins/live-shopping/skills/live-shopping`;
   in the other two it is `skills/<name>`. For `noguess` copy both `noguess` and `tce` (the
   `/tce` command, in `plugins/noguess/skills/tce`). On a machine that has both Claude Code and Codex, use the
   by-hand copy for Codex, so the skills cannot land in the wrong agent. Restart Codex; it
   lists the skills on its next start.

## For the video skill only

- **FFmpeg.** Mac: `brew install ffmpeg`. Windows: `winget install Gyan.FFmpeg`, then close
  and reopen the terminal. Check: `ffmpeg -version`.
- **Python 3.** Mac already has it (`python3 --version`). Windows:
  `winget install Python.Python.3.12`, then check `py -3 --version`.
- The skill scaffolds the Remotion project itself and asks before installing anything.

## Updating later

The marketplace command refreshes the list, but a plugin that lives in its own repo is only
replaced by a clean reinstall. To move all three to the newest version:

```bash
claude plugin marketplace update ashishpunj
```

```bash
claude plugin uninstall build-first-crm && claude plugin install build-first-crm@ashishpunj
```

The same two words, uninstall then install, for `remotion-ffmpeg-video`. Check which version is
live with `claude plugin details build-first-crm@ashishpunj`.

## The check that it worked

In the agent, inside the business folder, type: `help me plan my business`. The reply must be
the six questions and nothing written yet. Then type: `TCE this: I want an enquiry page for my
salon`. The reply must be the six steps (what it understood, facts vs assumptions, missing,
biggest unknown, three questions, one small move) and nothing built. Answer the three
questions, or say `skip`. It shows you `BUSINESS-TRUTH.md`; say `yes` to that. Then type
`build my first CRM`: the CRM skill must take over from the file without asking the same
questions again. For the video skill: `make a 6 second test video` must start with the
machine check, not a render.
