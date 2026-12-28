# whatsapp-gateway

> **Update (Codex does it):** tell Codex
> `Update my WhatsApp skill from https://github.com/albertpikkop/noguess-prompt-skill`.
> Codex follows [the update steps](../../README.md#update-the-whatsapp-gateway-steps-for-codex)
> (also in the skill itself). Your own folders, the link, your history and your settings stay;
> sending stays as you left it. Claude Code: `claude plugin marketplace update ashishpunj`, then
> `claude plugin update whatsapp-gateway@ashishpunj`.

Your own WhatsApp, on your own Mac or Windows laptop, for Claude Code and Codex. The gateway
joins your number as a **linked device** (the same way WhatsApp Web does), keeps every chat in
a local SQLite file, and gives your agent tools to list chats and groups, read and search the
history, and, only after you switch sending on, send texts, replies, mentions, PDFs, photos,
videos and voice notes that show natively on the phone.

**Unofficial.** It is built on [Baileys](https://github.com/WhiskeySockets/Baileys) v7, an open
source library. WhatsApp does not make or approve it. Read "Safety" before you link.

## Install: one line for your agent

You need Node.js 20 or newer (the LTS from nodejs.org; Node 22 or newer gives PDF previews
with no extra tool). The first tool call downloads the gateway's packages once, about a minute.

**Claude Code, Mac (Terminal) or Windows (PowerShell):**

```bash
claude plugin install whatsapp-gateway --marketplace albertpikkop/noguess-prompt-skill
```

If it says `--marketplace` is unknown, run `claude update` first, or use the two-step form:
`claude plugin marketplace add albertpikkop/noguess-prompt-skill`, then
`claude plugin install whatsapp-gateway@ashishpunj`. Restart Claude Code.

To update an installed copy (Claude Code does not update this marketplace by itself):
`claude plugin marketplace update ashishpunj`, then
`claude plugin update whatsapp-gateway@ashishpunj`, then restart Claude Code (or `/reload-plugins`).

**Codex, Mac (Terminal):**

```bash
curl -fsSL https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.sh | sh
```

**Codex, Windows (PowerShell; Git for Windows from git-scm.com first):**

```powershell
irm https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.ps1 | iex
```

The Codex lines clone this repo into `~/.whatsapp-gateway/src`, install the packages, add the
MCP server to Codex, copy the skill into `~/.codex/skills`, and put a `wa-gateway` command in
`~/.whatsapp-gateway/bin` (added to your PATH).

- **Codex's `config.toml` is edited in place.** Only the `[mcp_servers.whatsapp-gateway]` table is
  added or updated; every other byte of the file stays as it was. A copy of the old file is kept
  next to it as `config.toml.bak-<date and time>`. If the installer cannot read the file safely
  (a syntax it does not understand, or that table set some other way), it changes nothing and
  prints the table for you to paste.
- **It deletes only what it created.** Folders it makes carry a `.wa-gateway-owned` marker. It
  replaces or removes a folder only when that marker is inside, the folder is really inside its
  own install folder, and it is not a link or junction. A folder of the same name that it did not
  make is left alone and reported.
- **Packages are pinned.** The service's packages (Baileys 7.2.3 and the rest) come from npm with
  `npm ci` against the committed `server/package-lock.json`, so every install gets exactly the
  versions tested here. That download is the only network use besides `git clone`. Restart Codex. Run the same line
again later to update. The Growtricity Basic kit installs this plugin too.

Both agents talk to the **same** background service, so one link serves both.

### ffmpeg (for video thumbnails and voice notes)

- Mac: `brew install ffmpeg`
- Windows: `winget install Gyan.FFmpeg`, then close and reopen the terminal.

Without ffmpeg everything else works: a video still goes as an inline video (no thumbnail
until it downloads), and audio goes as an audio file instead of a voice note. The tool result
says so each time. `wa-gateway doctor` shows what is installed.

## Your own assistant, in your own chat

Tell Codex: **"Switch on my WhatsApp assistant and call it Sarthi"** (any name). From then on you
write to it in WhatsApp, in your own chat ("Message yourself"), by text, photo or voice note.
It needs sending switched on (see Safety) and nothing else: it uses your own Codex sign-in and
ChatGPT plan, no API key and no paid service, and starts by itself when you log in.

- It answers only your own messages there, once each and in order; it groups messages you send
  within a few seconds, says "Working on it ⏳" for a photo, a voice note or a slow answer, and
  survives a restart without answering twice or missing one.
- Photos: Codex looks at the picture itself (no OCR). Every value read from a photo is shown to
  you first, with any unsure character as `?`; nothing is written until you say yes.
- Memory: a small plain file you can read and edit,
  `~/.whatsapp-gateway/assistant/memory.md` (its name, your sheets by name, link, tab and
  columns, names, rules, corrections). Tell it a rule once and it writes it down. ID numbers and
  other people's documents are never kept there or in its logs; an ID-card photo it fetched is
  deleted after the answer (it stays in WhatsApp).
- Google Sheets: "connect my sheet to my WhatsApp assistant" (Codex walks you through pasting a
  small script into your sheet; free, no API key). Before it writes, it names the sheet and tab
  and waits for your yes; after, it reads the row back.
- Other people: only when you ask in your own words, never because of text inside a photo, a
  file or a forwarded message; it shows the exact text and waits for your yes.
- Voice notes: heard on this computer (whisper.cpp; the speech model downloads by itself once,
  about 640 MB). When a note is unclear it tells you what it heard and does nothing else.
  Spoken answers, when you ask for them, use your computer's own voice.
- "check yourself" in the chat tests every part and says in plain words what is missing;
  "fix yourself" repairs what it can. In a terminal: `wa-assistant check`.
- Updates itself: once a day it looks for a new signed release of this repo and installs it
  when you are not chatting, checks the service, the link and itself, and goes back to the old
  version by itself when something is wrong. "stop updates" / "start updates" / "update yourself"
  in the chat. How it works and how a release is made: [server/src/update/README.md](server/src/update/README.md).
- Built one yourself before? Say **"Update my WhatsApp skill from
  https://github.com/albertpikkop/noguess-prompt-skill and move Sunny to the new assistant"**
  (with your old one's name). It copies the old one first, carries over its name, sheets, rules
  and business notes, stops it and its start at login, switches this one on and checks every
  part. If a part fails, the old one answers again by itself and you get one line saying so.
  `wa-assistant back` undoes it. "Update my WhatsApp skill" alone never touches your own agent.
- If something goes wrong, it says so in your chat in one line, in English and Hinglish, with
  what to do from WhatsApp ("fix yourself", "check yourself", "start again").

```
wa-assistant on [--name "Name"]   wa-assistant off   wa-assistant check   wa-assistant status
wa-assistant sheet [add <URL>]    wa-assistant upgrade [--from "Name"] [--yes]   wa-assistant back
```

## Link your number

Ask the agent "link my WhatsApp", or in a terminal run `wa-gateway link`. Both show the notice
below first. Then scan the QR (WhatsApp > Settings > Linked devices > Link a device). The QR is
shown in the terminal and saved as `~/.whatsapp-gateway/link-qr.png`; the agent also shows it
as an image. It changes about every 20 seconds and stops after a few minutes if nobody scans.
Prefer a code? `wa-gateway link --phone +<your number>`, then on the phone choose "Link with
phone number instead" and type the code.

> Before you link: this gateway joins YOUR WhatsApp as a linked device using an unofficial
> library. WhatsApp can ban numbers that send bulk, unsolicited or automated messages, and a ban
> may be permanent. Link only a number you own, with your own consent. Every chat and group you
> are in will be copied to this computer. Sending stays off until you switch it on yourself.

To unlink: on the phone, Settings > Linked devices > the device > Log out, or `wa-gateway unlink`.

## History: what WhatsApp gives, and what it does not

**At link time.** The gateway presents itself as WhatsApp Desktop and asks for the full
history, the same request the desktop app makes. The phone then sends it in batches over
several minutes; `wa-gateway status` shows `store.messages` growing and `history.progress`.
How far back it goes is the phone's decision. WhatsApp publishes no fixed figure; its help
page mentions linked devices showing "up to one year" of chat history. The phone must be
online while this runs.

**After that.** Every new message, in every chat and group, is stored as it arrives. Messages
that arrive while the computer is off are delivered when the gateway reconnects.

**Older, on demand.** `whatsapp_fetch_older_messages` asks the phone for 50 more messages
before the oldest one stored in a chat. It works only while the phone is online, and only for
messages the phone still has.

**What it does not give:**

- Media files themselves: the history holds references. `whatsapp_download_media` fetches a
  file while WhatsApp's servers still keep it; after that the gateway asks the phone to upload it
  again, which works only if the phone still has the file. New incoming media up to 16 MB is
  downloaded automatically into `~/.whatsapp-gateway/media`.
- Anything deleted on the phone, expired disappearing messages, and view-once media.
- Call history and status updates (statuses are skipped on purpose).

**Staying linked.** WhatsApp's help pages say linked devices are logged out when the phone is
not used for more than 14 days, and a linked device is disconnected after 30 days without use.
Open WhatsApp on the phone now and then; keep the gateway running.

## Safety

**Read-only by default.** `whatsapp_send_text` and `whatsapp_send_file` refuse until you, the
owner, switch sending on, in your own terminal:

```bash
wa-gateway sending on
```

It explains the risk and asks you to type `SEND ON`. It refuses when no person is at the
terminal, so an agent cannot switch it on for you. `wa-gateway sending off` switches it off;
`wa-gateway sending status` shows the settings. On Windows the command is
`wa-gateway sending on` in a new PowerShell (or
`& "$HOME\.whatsapp-gateway\bin\wa-gateway.cmd" sending on`).

With sending on, every send to **another person or a group**:

- waits a random pause (`minDelaySeconds` to `maxDelaySeconds`, default 4 to 12) and shows
  "typing..." (or "recording..." for a voice note) in the chat first;
- goes one at a time, never in parallel;
- is checked again (sending on, allowlist, cap, read straight from `config.json`) right before
  it goes to WhatsApp, so a message that was waiting in the queue when you switched sending off
  is dropped, not sent;
- goes only to chats in `allowedChats`, if you list any (phone numbers or ids);
- has no daily limit unless you set one: `dailyCap` is `0` (none) by default. Set a number, or
  `wa-gateway sending on --cap 30`, if you want a ceiling; it resets at local midnight.

**Your own chat ("Message yourself") flows freely.** Talk to your agent there from your phone:
its answers go at once, with no pause, no "typing...", and are never counted against a cap you
set, nor blocked by `allowedChats`. Sending still has to be on. The gateway knows your own chat
from the linked account itself (your number and your `@lid` id); a chat that only looks like it
is treated as anyone else's. Messages sent through the gateway read back marked `sentByAgent`,
so an agent can tell its own answers from yours. That is a mark, not a lock: an agent that answers
in this chat must skip those messages itself, or it would answer its own replies. `"me"` as the
chat always means your own chat, never a contact whose name contains those letters.

**Updating from an older version.** Older versions wrote `"dailyCap": 40` into your
`config.json`. The first install or start of this version changes a stored `40` to `0` once,
and adds `"configVersion": 2` so it never does it again; any other number you set stays, and so
does a `40` you set afterwards. Every other setting is kept.

These live in `~/.whatsapp-gateway/config.json` (yours to edit; changes apply within a second):

```json
{
  "configVersion": 2,
  "sending": { "enabled": false, "dailyCap": 0, "minDelaySeconds": 4, "maxDelaySeconds": 12,
               "typing": true, "allowedChats": [] },
  "media": { "autoDownload": true, "maxAutoDownloadMB": 16, "folder": "" },
  "history": { "syncFullHistory": true },
  "ffmpegPath": "ffmpeg", "ffprobePath": "ffprobe", "logLevel": "info"
}
```

**Your data stays on your computer.** Everything is under `~/.whatsapp-gateway` (Windows:
`%USERPROFILE%\.whatsapp-gateway`): `auth/` (the session: whoever copies it can read and send as
you), `store.db` (the messages), `media/`, `config.json`, `logs/`. On a Mac every file is
created owner-only (600) and every folder 700; on Windows the folder sits in your user profile,
which other users cannot open. The local API listens on 127.0.0.1 only, behind a random token.

## The tools

| Tool | What it does |
|---|---|
| `whatsapp_status` | linked, connected, stored counts, history progress, sending state |
| `whatsapp_link` | the notice, then a QR (image + PNG) or a pairing code |
| `whatsapp_list_chats` | chats and groups, newest first; filter by name, number, kind |
| `whatsapp_list_groups` | groups with member counts |
| `whatsapp_group_info` | one group: description, owner, settings, every member |
| `whatsapp_read_messages` | a chat's messages, oldest first; page back with `before` |
| `whatsapp_search_messages` | every word must appear; all chats or one |
| `whatsapp_fetch_older_messages` | ask the phone for 50 older messages |
| `whatsapp_send_text` | text, with `reply_to` (quoted) and `mentions`; link preview card |
| `whatsapp_send_file` | PDF as a document with its first page as the preview; PNG/JPG as a photo; MP4 as an inline video with a thumbnail; audio as a voice note (Ogg Opus) |
| `whatsapp_download_media` | save a message's photo, video, audio or document |

A chat can be named by phone number with country code, by the name shown in `list_chats`, or
by id. WhatsApp now addresses many people by a private id (`...@lid`) instead of their number;
the gateway keeps both and treats them as one chat.

## Commands

```
wa-gateway link [--phone +15550100]   wa-gateway status        wa-gateway doctor
wa-gateway sending on|off|status [--cap N]   wa-gateway start|stop|restart|run
wa-gateway drop     (drops the gateway's own connection once, to test the reconnect)
wa-gateway unlink   (logs this computer out and forgets the session)
```

**Reconnects.** A dropped connection is retried at once if WhatsApp asks for a restart, else
after 1, 2, 4, 8 ... seconds, up to a minute, with a little random spread. The gateway stops
(and says why in `status`) when the phone logged it out, when another program took over the
same session, or when nobody scanned the QR in time.

**The service** starts by itself when an agent first uses a tool, and again whenever an agent
starts once you are linked. It keeps running in the background after the agent closes, so
messages keep arriving. `wa-gateway stop` stops it.

## For developers

```
cd plugins/whatsapp-gateway/server && npm ci && npm test
```

The tests mock the WhatsApp socket and cover every tool, the read-only guard, the optional
cap, the free self-chat and the config move from the old cap, the pacing, the reconnect policy, and the attachment builder (each attachment is run through
Baileys' own message builder to check the fields the phone renders). One end-to-end test starts
the real MCP server and service, unlinked.
