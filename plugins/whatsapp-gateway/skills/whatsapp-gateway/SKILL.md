---
name: whatsapp-gateway
description: >-
  The owner's own WhatsApp, linked to this computer as a linked device: list chats and
  groups, group members, read and search the local message history, fetch older messages,
  download media, and, only after the owner switches sending on, send texts, replies,
  mentions, PDFs, photos, videos and voice notes. Use when the owner asks about their
  WhatsApp ("what did the group say", "find the message about the invoice", "who is in
  the group", "send this PDF to ...", "link my WhatsApp"). Tools are named whatsapp_*.
  Never message anyone the owner did not name in this conversation.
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

1. Send only what the owner asked for in this conversation, to the chat they named. Read the
   exact text (or file) back to them and get a yes before the first send to any chat.
2. No bulk, no lists of numbers, no cold messages to people who have not written to the owner.
   The daily cap (`sending.dailyCap`) is a ceiling, not a target. `[daily_cap]` means stop
   for today; `[not_allowed]` means the chat is outside the owner's allowlist.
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

## When something is off

- `state: reconnecting`: the gateway retries by itself (1 s, 2 s, 4 s ... up to a minute).
- `state: logged_out`: the phone removed this device. Link again.
- `state: replaced`: another program opened the same session. Close it, then
  `wa-gateway restart`.
- Anything else: `wa-gateway doctor` checks Node, ffmpeg and the PDF preview tools; the log is
  `logs/service.log` in the gateway folder.
