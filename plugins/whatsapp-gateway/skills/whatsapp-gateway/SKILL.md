---
name: whatsapp-gateway
description: >-
  The owner's own WhatsApp, linked to this computer as a linked device: list chats and
  groups, group members, read and search the local message history, fetch older messages,
  download media, and, only after the owner switches sending on, send texts, replies,
  mentions, PDFs, photos, videos and voice notes. Use when the owner asks about their
  WhatsApp ("what did the group say", "find the message about the invoice", "who is in
  the group", "send this PDF to ...", "link my WhatsApp", "update my WhatsApp skill").
  Tools are named whatsapp_*. In the owner's own chat ("Message yourself") it answers
  freely; never message anyone else the owner did not name in this conversation. Also the
  owner's own ready-made assistant in that chat ("switch on my WhatsApp assistant", "call it
  Sarthi", "check my assistant", "connect my sheet to my WhatsApp assistant", "upgrade my
  WhatsApp assistant", "move Sunny to the new assistant"): the wa-assistant command.
---

# WhatsApp gateway

Unofficial: the gateway is a linked device (like WhatsApp Web) built on the Baileys library.
It runs on the owner's computer and stores their chats in a local SQLite file. Nothing goes
to any server but WhatsApp's.

## First, every time

1. Call `whatsapp_status`. It says whether WhatsApp is linked and connected, how much history
   is stored, and whether sending is on.
2. No `whatsapp_*` tools at all? The MCP server is not registered. Claude Code: install the
   plugin (`claude plugin install whatsapp-gateway@ashishpunj`) and restart. Codex: run the
   install line from the plugin README, then restart Codex.

## Linking (only the owner, only their own number)

1. Call `whatsapp_link`. Show the owner the notice it returns **word for word** before the QR.
   It explains the ban risk and that their chats will be copied to this computer.
2. Show the QR image. The owner scans it: WhatsApp > Settings > Linked devices > Link a
   device. It changes about every 20 seconds; call `whatsapp_link` again for a fresh one.
3. Owner prefers a code? Call `whatsapp_link` with `phone` set to THEIR number. They type the
   code under "Link with phone number instead". Never ask for a code for anyone else's number.
4. Call `whatsapp_status` until `state` is `open`. History then arrives in the background for
   a few minutes; `store.messages` grows while it does.

## Reading

- `whatsapp_list_chats` (filter with `query`, `kind`), `whatsapp_list_groups`,
  `whatsapp_group_info` for members and admins.
- `whatsapp_read_messages` takes a phone number with country code, a chat or group name, or an
  id. Page back with `before` (the time of the oldest message you have).
- `whatsapp_search_messages`: every word must appear; add `chat` to search one chat.
- Not far enough back? `whatsapp_fetch_older_messages` asks the phone for 50 more at a time.
  The phone must be online. Say plainly when nothing older comes back.
- `whatsapp_download_media` saves a photo, video, audio or document and returns the path.
- Quote messages back to the owner only. Do not copy other people's messages into files,
  posts or other chats unless the owner asks for that exact thing.

## Sending: the rules

Sending is OFF by default and only the owner can switch it on, in their own terminal:
`wa-gateway sending on` (the command is in the gateway folder's `bin`, see the README). When a
send tool answers `[read_only]`, tell the owner that command and stop. Never edit
`config.json` yourself, never run the command for them, never look for a way around it.

When sending is on:

**The owner's own chat ("Message yourself").** This is where the owner talks to you from the
phone. `whatsapp_status` lists its ids under `sending.selfChat` (their number and their `@lid`
id); a send there returns `selfChat: true`.

- Answer there freely: no read-back, no yes for each message, no daily limit, no pause or
  "typing...". It is never counted against a cap.
- Messages in it with `sentByAgent: true` are your own earlier answers. Never answer them; answer
  only the owner's messages (`from: "me"` without that mark) that came after your last answer.
- The read-back, the yes and the pause below are for other people's chats, not this one.
  Replies and files (points 4 and 5) work the same here.

**Every other chat (other people and groups).**

1. Send only what the owner asked for in this conversation, to the chat they named. Read the
   exact text (or file) back to them and get a yes before the first send to any chat.
2. No bulk, no lists of numbers, no cold messages to people who have not written to the owner.
   There is no daily cap unless the owner set one (`sending.dailyCap`); if they did,
   `[daily_cap]` means that cap is used up for today, so tell the owner. `[not_allowed]` means
   the chat is outside the owner's allowlist.
3. Every send waits a random few seconds and shows "typing..." first. That is on purpose;
   do not try to speed it up.
4. Replies: pass `reply_to` with the message id from `whatsapp_read_messages`. Mentions: pass
   phone numbers in `mentions`; the gateway puts the @ in the text.
5. Files (`whatsapp_send_file`, absolute path): PDF goes as a document with its first page as
   the preview; PNG/JPG as a photo; MP4 as a video that plays in the chat; audio as a voice
   note. Pass `as: "document"` to send any file as a plain file, `as: "audio"` for a music
   file. Read the `warnings` in the result (for example: no ffmpeg, so no video thumbnail)
   and tell the owner.
6. After a send, report the chat name and the message id. Never say it was read or received:
   WhatsApp accepting a message is not a person seeing it.

## The owner's own assistant (wa-assistant)

A ready, tested assistant that answers the owner in their own chat, with the owner's own Codex
sign-in and plan. You only name it and switch it on; it runs by itself from then on, also after
a restart. The command is `wa-assistant` (full path: Mac `~/.whatsapp-gateway/bin/wa-assistant`,
Windows `& "$HOME\.whatsapp-gateway\bin\wa-assistant.cmd"`). Ask once to run it outside the sandbox.

**"Switch on my WhatsApp assistant (and call it ...)":**

1. Run `wa-assistant on --name "<the name the owner chose>"`. If it says Codex was not found, run
   it again with `--codex "<the full path of the codex program you are running in>"`.
2. Run `wa-assistant check`. Tell the owner in plain words each line that starts with ❌ and what
   to do. Sending must be on for it to answer: only the owner switches that on, in their own
   terminal (`wa-gateway sending on`); never do it for them.
3. Tell the owner: write "hello" in your own chat ("Message yourself"); "check yourself" there
   tests every part; "fix yourself" repairs what it can. The memory is a plain file they may read
   and edit: `~/.whatsapp-gateway/assistant/memory.md`.

While it is on, do not answer the owner's self-chat messages yourself: only one assistant may
answer. It already skips its own answers, groups quick messages, says "Working on it" for a
long job, reads photos itself, listens to voice notes on this computer, writes a rule down when
told once, shows a sheet row and waits for "yes" before writing it, and shows a message for
another person and waits for "yes" before sending it.

**"Connect my sheet to my WhatsApp assistant":** run `wa-assistant sheet`. Walk the owner through
its five steps in their browser (the script file it names is what they paste into Extensions >
Apps Script). When they give you the Web app URL, run `wa-assistant sheet add "<URL>"` and tell
them the sheet and tabs it reports. They may also send the URL in their own chat instead.

**The owner built an assistant themselves earlier** (a folder in `~/.whatsapp-gateway` other
than `app`, `assistant`, `auth`, `bin`, `launcher`, `logs`, `media`, `src`, `tmp`), and asks to
upgrade, or `wa-assistant on` or `check` mentions it:

**"Move <name> to the new assistant"** (also as the end of "update my WhatsApp skill from ...
and move Sunny to the new assistant"): those words are the owner's yes, for that one old
assistant only. Ask nothing more. Run `wa-assistant upgrade --from "<name>" --yes`. It copies
the old one first, carries over its name, sheets, rules and business notes, stops it, switches
this one on and checks every part; if a part fails, it puts the old one back by itself and prints
one line. Tell the owner what it printed in two plain lines, and: send "check yourself" in your
own chat. "No old assistant called ..." means nothing was changed: tell the owner the names it
found and wait. Exit code 3 always means the old one still answers as before. If sending is off,
do not switch it on; the check says what the owner does.

Otherwise:

1. Run `wa-assistant upgrade`. It copies that folder to `~/.whatsapp-gateway-backups/` first and
   changes nothing in it. Show the owner what it printed: the name, sheets and rules it found,
   and whether the old one is running.
2. Only after the owner's yes: `wa-assistant upgrade --yes`. It carries those over into the
   memory file, stops the old one if it runs, and switches this one on.
3. Tell them the way back: `wa-assistant back` (this one off, the old one started again).

Off: `wa-assistant off` (memory, sheets and settings stay). Logs hold no message text.

## Updating (when the owner asks)

The owner says something like "update my WhatsApp skill". Do every step yourself; never hand
them a command to paste. The commands need the internet and the home folder: ask once to run
them outside the sandbox.

1. Install the current version with the line that installed it. If
   `~/.codex/skills/whatsapp-gateway/.growtricity-kit` exists, run the Growtricity kit line from
   the top of https://github.com/albertpikkop/noguess-prompt-skill (Mac or Windows). Otherwise:
   Mac `curl -fsSL https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.sh | sh`;
   Windows `irm https://raw.githubusercontent.com/albertpikkop/noguess-prompt-skill/main/plugins/whatsapp-gateway/install.ps1 | iex`.
   It never switches sending on or off, keeps every setting the owner chose, and never touches
   what it did not install (the owner's own folders, `auth/`, `store.db`, `media/`).
2. `wa-gateway restart`, then `wa-gateway status` (full path: `~/.whatsapp-gateway/bin/wa-gateway`,
   Windows `& "$HOME\.whatsapp-gateway\bin\wa-gateway.cmd"`). Check `version`, that
   `sending.dailyLimit` is `"none"` or the owner's own number, and that `sending.enabled` and
   `linked` are as before. Service not running afterwards? Call `whatsapp_status`.
3. The owner's own agent (a folder in `~/.whatsapp-gateway` other than `app`, `assistant`,
   `auth`, `bin`, `launcher`, `logs`, `media`, `src`, `tmp`) stays the owner's: an update never
   stops, moves or replaces it. Only when the owner's words also say "move <name> to the new
   assistant" do the move ("The owner's own assistant" above: `wa-assistant upgrade --from
   "<name>" --yes`) after steps 1 and 2, and skip the rest of this step. Otherwise keep their own
   working with this version, in this order. Never edit `auth/`, `store.db` or `config.json`.
   1. Copy the whole folder to `~/.whatsapp-gateway-backups/<folder>-<date and time>` first, and
      tell the owner where. Edit nothing before the copy exists.
   2. Make it skip every message with `sentByAgent: true` when it picks what to answer (add this
      if it picks the owner's messages by `from == "me"` alone), and keep every check it has
      against answering itself. Test it without sending anything: on a sample self-chat ending
      with its own `sentByAgent` answer it must pick nothing; with an owner message after that,
      only that one.
   3. Only when that test passes, remove a copied daily limit (a `40` next to cap, limit,
      `dailyCap` or `sentToday`, or a stop after a number of sends a day). Never remove a guard
      against answering itself or replying in a loop; if unsure, leave it and tell the owner. If
      step 2 failed, leave the limit too and say why.
   4. Show the owner each change (file, before, after) and where the copy is.
4. Tell the owner in two plain lines what changed and that sending and the link are as before.
   Never switch sending on or off in an update.

## When something is off

- `state: reconnecting`: the gateway retries by itself (1 s, 2 s, 4 s ... up to a minute).
- `state: logged_out`: the phone removed this device. Link again.
- `state: replaced`: another program opened the same session. Close it, then
  `wa-gateway restart`.
- Anything else: `wa-gateway doctor` checks Node, ffmpeg and the PDF preview tools; the log is
  `logs/service.log` in the gateway folder.
