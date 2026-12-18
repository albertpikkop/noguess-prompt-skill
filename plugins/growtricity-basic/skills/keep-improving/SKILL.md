---
name: keep-improving
description: >-
  Makes the owner's assistant better over time. Writes one short dated lesson after a task
  or a correction, adds the rule to the assistant's instructions file (AGENTS.md for Codex,
  CLAUDE.md for Claude) under "Lessons", proposes an exact edit to a local skill when the
  same lesson comes back twice (applied only after a yes, with a backup and undo), merges
  the rules each week, and drafts feedback for Growtricity with no private data. Use when
  the owner says "that was wrong", "galat hai", "remember this", "yaad rakhna", "don't do
  that again", "improve my assistant", "what have you learned", "undo that change", or
  "send feedback to Growtricity". Never sends or uploads anything.
---

# Keep improving

## Outcome

Each correction becomes one short rule the assistant follows next time. A mistake that
comes back twice in one skill becomes a small, checked edit to the owner's own copy of that
skill. The owner can see every change and undo it.

Speak in plain short words. Answer in the language the owner wrote in. No em-dashes.

## Rules that never bend

1. **Only three places.** Write only in the owner's work folder (the folder the assistant is
   open in), the instructions file in that folder (`AGENTS.md` for Codex, `CLAUDE.md` for
   Claude), and the local skills folder (`~/.codex/skills`, or `~/.claude/skills`). Nothing
   else, ever. The script below refuses anything else, refuses links, and refuses a work
   folder that is the home folder, the disk root or the assistant's own config folder.
2. **One lesson, short.** One line for what happened, one rule for next time. The shortest
   wording that still makes sense. No duplicates.
3. **No private data in a rule.** No customer names, phone numbers, message text or money
   figures. Write the pattern ("ask for the delivery date"), not the case.
4. **A skill edit waits for a yes.** Show the exact diff. Change nothing until the owner says
   yes. Keep a backup, write a CHANGELOG line, and say how to undo it.
5. **Never send, never upload.** Feedback for Growtricity is a draft the owner may send
   themselves.

## The script

`scripts/keep-improving.mjs` beside this file does the writing, so the rules above hold.
It needs Node.js 20 or newer (set up in class 1). Run it with the work folder and the agent:

```text
node <this skill folder>/scripts/keep-improving.mjs <command> --work "<work folder>" --agent codex
```

Use `--agent claude` in Claude. Each command prints what it did. If it refuses, tell the
owner the reason in one line; do not work around it.

If Node.js is missing, do the same steps by hand with the same rules, and copy a file to
`assistant-changes/backups/` before you change it.

## 1. After a task, or "that was wrong" or "remember this"

1. Say back in one line what went wrong (or what to remember). Ask only if it is unclear.
2. Write the rule: an order, under 20 words. Example: "Ask for the delivery date before a
   quote."
3. Pick the skill it is about, if any, and a short kind slug that names the mistake, for
   example `missing-delivery-date`. Use the same slug when the same mistake comes back.
4. Run:
   `add --what "<what happened>" --rule "<the rule>" --skill <skill> --kind <slug>`
5. Tell the owner: "Lesson saved. Rule added to AGENTS.md." (or "That rule was already
   there.")
6. If the output says `proposeSkillEdit: true`, go to step 2.

## 2. The same lesson twice: propose a skill edit

1. Open the owner's local copy of that skill (`<skills folder>/<skill>/SKILL.md`). Find the
   smallest change that would have stopped the mistake: often one line in its rules or steps.
2. Run:
   `propose --skill <skill> --old "<exact text now>" --new "<new text>" --why "<the lesson>"`
   Nothing changes yet.
3. Show the owner the diff from the output and ask: "Shall I make this change to your copy
   of <skill>? Yes or no."
4. Only after a clear yes: `apply --id <id>`. Tell them the backup path and: "Say undo
   <id> to put it back."
5. No, or no answer: leave it. The rule in the instructions file still works.
6. "undo <id>" or "undo that change": `undo --id <id>`.

If the skill is not in the local skills folder (for example it came from a Claude plugin),
do not edit it. Say: "This skill lives inside a plugin, and updates replace it. Your rule in
CLAUDE.md does the job."

Re-running the kit installer replaces kit skill folders. Your lessons, rules, backups and
the change log stay in your work folder. After an update, offer to propose the same edits
again from `assistant-changes/CHANGELOG.md`.

## 3. "improve my assistant" (once a week)

1. Read `LESSONS.md` and the current rules (`rules`).
2. Merge rules that say the same thing. Drop rules that a newer rule replaces. Keep the
   owner's own words where you can.
3. Show the new list next to the old one, and ask for a yes.
4. After the yes: `set-rules --rule "<rule 1>" --rule "<rule 2>" ...` (it backs up the file
   first).
5. Report in three lines: how many rules before and after, what changed, and any skill edit
   that is worth proposing (lessons with the same skill and kind, two or more times).

## 4. "send feedback to Growtricity"

1. Draft a short note: which skill, what went wrong, the rule that fixed it. Patterns only.
2. Remove customer names, phone numbers, message text, money figures and links.
3. Run `feedback --text "<note>"`. If it lists hits, fix them and run it again.
   The script catches numbers, money words, emails, handles and links. It cannot catch a
   name or a quoted message: check for those yourself before you run it.
4. Tell the owner: "Saved in assistant-changes/feedback-for-growtricity.md. Nothing was sent.
   Send it yourself if you want to." Never send, post or upload it.

## Files it keeps in the work folder

- `LESSONS.md`: every lesson, dated, newest last.
- `AGENTS.md` or `CLAUDE.md`: the rules, under `## Lessons`.
- `assistant-changes/CHANGELOG.md`: every skill edit, merge and undo.
- `assistant-changes/backups/`: the file as it was before each change.
- `assistant-changes/pending/` and `applied/`: proposed and applied edits.
