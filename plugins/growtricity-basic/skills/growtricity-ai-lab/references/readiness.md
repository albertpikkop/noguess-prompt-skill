# Readiness check

Look only. Install nothing, sign in to nothing, change no setting. Show one table:

| Engine | Status | Next step |
|---|---|---|

Status is READY or NOT YET. Give exactly one next step for each NOT YET line. Ask before you
write `LAB-READY.md`.

## Checks

1. **Engines installed.** Codex: is `SKILL.md` in each folder of the routing table under
   `$CODEX_HOME/skills` (default `~/.codex/skills`)? Claude Code: are the skills listed by
   the growtricity-basic plugin? A missing engine: "Run the install line again, then close
   and open Codex." (The lines are in README.md of the kit.)
2. **Two front doors.** If both `growtricity-start` and `growtricity-ai-lab` are in the
   skills folder: "growtricity-start is old. The install line removes it when the kit put it
   there. If it stays, move it out of the skills folder yourself."
3. **Node.js 20 or newer.** `node --version`. NOT YET: "Install Node.js LTS from nodejs.org,
   then run the install line again." Needed by whatsapp-gateway and remotion-ffmpeg-video.
4. **FFmpeg.** `ffmpeg -version`. NOT YET: "Type `Raw to Reel: edit my recording like an
   ad`. The video skill checks the machine first and says what to install."
5. **Google Sheets connector.** Is a Google Drive or Sheets tool available and signed in?
   NOT YET: "Open the app's settings, Connectors or Plugins, add Google Drive, sign in."
6. **WhatsApp gateway.** Call `whatsapp_status`. No `whatsapp_*` tools: "Run the install
   line again with Node.js 20 or newer, then restart Codex." Not linked: "Type `link my
   WhatsApp` in class 3." Report whether sending is on or off; never switch it.
7. **Ads Manager access.** Is a computer use or Chrome browser tool available in this app?
   NOT YET: run-meta-ads, [references/access.md](../../run-meta-ads/references/access.md).
8. **Work folder.** Which of these exist: `PLAN-v1.md`, `MVP-v1.md`, the CRM sheet link,
   `ADS-LOG.md`. Use them to suggest the class to continue.

End with one line: the one next step that unlocks the most.
