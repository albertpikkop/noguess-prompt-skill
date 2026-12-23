# First MVP

Test your idea small, before you build it big. A free skill for Claude Code, Codex and other AI
agents that read `SKILL.md`. Made for beginners.

It asks six simple questions, finds the one guess your idea depends on, and gives you one small
test with a pass mark and a date. After the test, it helps you decide: continue, change one
thing, or stop. It does not invent customers or numbers, and it does not promise results.

## Install

**Claude Code** (Mac or Windows). Run these two lines in your terminal, one at a time:

```bash
claude plugin marketplace add albertpikkop/noguess-prompt-skill
```

```bash
claude plugin install first-mvp@ashishpunj
```

Already added the marketplace before? Run `claude plugin marketplace update ashishpunj`, then the
second line. Then close Claude Code and open it again.

**Codex** (needs Node.js from nodejs.org; on Windows, also Git for Windows):

```bash
npx skills add albertpikkop/noguess-prompt-skill --skill first-mvp
```

Choose Codex when it asks. Then close your app and open it again.

## Use it

Make a folder for your idea, open your AI agent in that folder, and type:

```text
Help me build my first MVP. My idea is: ...
```

When your test is over, come back to the same folder and type:

```text
My MVP test is over. Here is what happened: ...
```

No business plan yet? `business-blueprint`, in the same marketplace, helps you write one first.

Free to use and share under the [MIT licence](../../LICENSE). By [Ashish Punj](https://ashishpunj.com), Growtricity.
