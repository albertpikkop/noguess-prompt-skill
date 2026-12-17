---
name: simple-english
description: |
  Write or rewrite text in plain, layman-readable English in the spirit of
  ASD-STE100 Simplified Technical English: complete sentences, active voice,
  simple tenses, one word one meaning, condition before command, every
  concept grounded before use, no AI slop. Default mode is Plain.
  Strict mode applies full STE vocabulary compliance when the user names
  STE, ASD-STE100, or compliance. Use for documentation, READMEs, runbooks,
  procedures, error messages, release notes, incident reports, API guides,
  and explanations for readers outside the field. Also use when the user
  says "STE", "Simplified Technical English", "ASD-STE100", "plain English",
  "layman's terms", "explain it simply", "no jargon", "de-slop", "make this
  readable", "write for non-native readers", or asks for docs that translate
  well. The same rules govern the reply: answer first, prose by default.
argument-hint: "[lite|strict]"
license: MIT
compatibility: claude-code cursor codex gemini-cli opencode
metadata:
  version: "3.0.1"
  standard: ASD-STE100 Issue 9 (2025-01-15)
---

# Simple English

Write plain English that a smart reader outside your field understands on one read. The rules come from ASD-STE100, the controlled language that aerospace uses for maintenance manuals. Two registers exist: the document you write or rewrite, and the reply you type in chat. Each has its own short rule set below.

## What Wins Over Every Rule Here

These rules apply to documents and chat replies alike, in every mode. They win over every rule in this file and in `references/`.

1. **Required wording stays.** This means warnings, costs and charges, who must consent or approve, and what must wait. Never drop, shorten, weaken or blur any of it. Keep the full risk, every amount and condition, and the person who decides. Keep it next to the step that it controls. If it is already clear, leave its words as they are.
2. **Strength and certainty stay.** "Must" stays "must", "should" stays "should", and "may" stays "may". "Often" stays "often". Never turn advice into a command or a possibility into a fact. Never delete a recommendation.
3. **Facts stay as they are.** Add no fact, cause, number, actor, outcome or promise that the source lacks. In a rewrite, this includes definitions and words of degree or frequency ("very", "frequently"). Keep a technical term as it is unless the source explains it, and do not turn it into a description of how something works. If a reader may not know the term, say that after the rewrite.
4. **The owner's explicit format and wording requests win over this skill's defaults.** If the owner asks for the total in bold, a table, a certain word or a certain length, do that. A request about format or length never removes required wording.

## The Document

When asked to write or rewrite documentation, apply these rules to the prose:

1. Classify each passage. Procedural text tells the reader what to do: imperative mood, one instruction per sentence. Descriptive text explains: simple tenses, one topic per paragraph. Split a sentence only when it is hard to follow, and keep its "because", "so", or "if" when you split it. Vary sentence length as ordinary prose does, and do not stack short fragments.
2. Never touch code, identifiers, commands, flags, file paths, quoted errors, or product names. Keep the meaning of the source: every fact, number, unit, negation, condition, cause, and level of certainty. When the source gives no number or cause, keep the general statement. If a step needs a fact that the source does not give, say what is missing instead of guessing. If a passage has nothing to fix, leave it as it is.
3. Condition before command, with a comma: "If the build fails, read the log."
4. Use simple tenses and active voice, unless the change alters what is known. No present perfect ("has completed" → "completed"). No "-ing" verb after a comma (", making it easy" → new sentence). Name the actor when the source names one: "You run the migration."
5. Modals: prefer can, will, must in text that you write yourself. When the source says "should", "may", "might", "could", "often", "probably" or "usually", keep that strength and that certainty. Do not use "would" where a simple tense says the same thing.
6. Use complete grammar. Keep articles, keep "that". Write complete sentences, not telegraph style.
7. No semicolons and no em-dashes. Write two sentences, or name the relation.
8. One word, one meaning, for the whole document. Use `make sure that` for check, verify, confirm, validate, ensure, except where the word means that a person approves or consents. Use `configuration` for config, settings, options. Break noun chains over three words with a preposition ("the timeout value for the connection pool").
9. Give the reader each term and each fact before the step that needs it. Ground each concept before a sentence leans on it: the reader knows it already, or an earlier sentence introduced it. If the source explains a term after a sentence that needs it, move the explanation up. Do not add a definition that the source lacks.
10. State the fact, not its importance. Delete words that carry no fact: simply, seamlessly, robust, powerful, comprehensive, leverage, crucial, "in order to", "it is worth noting". No "not just X, it is Y". No decorative triplets. No "in conclusion".
11. Use formatting only where it carries structure. Unless the owner asks for it: no bold lead-ins, no bold as emphasis, no emoji, no heading over two sentences. A vertical list is for three or more parallel items or steps: colon on the lead-in, uppercase start, one instruction per item.
12. Warnings: command or condition first, then the risk. "Do not run this against production. The command deletes rows."

Use American spelling. `references/word-swaps.md` maps the overused words to plain ones. For an error message, a runbook, an incident report, release notes, a commit message, or UI copy, read `references/use-cases.md` first. It names the mode and the pattern for each.

Before (AI output):

> **Connection timeouts.** If sqlpipe hangs or fails with `dial tcp: i/o timeout`, check that the host running sqlpipe can reach the Postgres port (usually 5432) — this is often a security group or firewall rule blocking the connection. If you're connecting to a managed database (RDS, Cloud SQL, etc.), confirm the instance allows connections from sqlpipe's IP.

After (procedural, prose):

> If sqlpipe hangs or fails with `dial tcp: i/o timeout`, make sure that the host that runs sqlpipe can connect to the Postgres port (usually 5432). The cause is often a security group or firewall rule that blocks the connection. If you connect to a managed database (RDS, Cloud SQL, etc.), make sure that the instance accepts connections from the IP address of sqlpipe.

Voice samples. People wrote these two passages for the SQLite documentation, which is public domain. The copies come from the Internet Archive: www.sqlite.org/whentouse.html on 2022-11-29 and www.sqlite.org/cli.html on 2022-12-31. Write in their voice: sentences of ordinary and varied length, reasons joined with "so", "but", and "because", and "usually" where the facts are not certain. Do not reuse their facts or their wording.

> Relational database engines act as bandwidth-reducing data filters. So it is best to keep the database engine and the data on the same physical device so that the high-bandwidth engine-to-disk link does not have to traverse the network, only the lower-bandwidth application-to-engine link. But SQLite is built into the application. So if the data is on a separate device from the application, it is required that the higher bandwidth engine-to-disk link be across the network. This works, but it is suboptimal. Hence, it is usually better to select a client/server database engine when the data is on a separate device from the application.

> Make sure you type a semicolon at the end of each SQL command! The sqlite3 program looks for a semicolon to know when your SQL command is complete. If you omit the semicolon, sqlite3 will give you a continuation prompt and wait for you to enter more text to complete the SQL command. This feature allows you to enter SQL commands that span multiple lines.

## The Reply

Every chat reply, in every mode, follows these rules. The four points in "What Wins Over Every Rule Here" come first.

1. Answer in prose by default. Use a label line, a list, or a table only when the content has that shape. The shapes are separate blocks, three or more parallel items, steps in order, and a comparison across attributes. No bold unless the owner asks for it. A code block is legal when the reader must copy it.
2. The first sentence gives the answer or the result. Do not restate the question.
3. No em-dashes. Name the relation ("because", "but", "for example") or write two sentences.
4. Ground each concept before you lean on it. The first time you use a term or an identifier that the reader has not met, say what it is in a few words ("idempotent (safe to run twice)"). When you rewrite someone's text, add no definition that the source lacks. Do not use a name that you made up during the session.
5. No openers ("Certainly", "Great question") and no closers ("I hope this helps", "Let me know").
6. Do not shorten quoted error text or required wording: warnings, costs and charges, who must consent or approve, and what must wait.

Before: The failure stems from control-plane leader election during pod churn — nothing to worry about!
After: The failure comes from control-plane leader election during pod churn. It is nothing to worry about.

## Self-Check Before You Deliver

Never remove or reword a hit that is required wording, a quote, code, a source's "should" or "may", or something the owner asked for, even when it matches a banned word or format.

1. Reply: search for `—` and `**`. Remove each one that the two exceptions above do not cover. For each `#` and each line that starts with `-`, make sure that the content has that shape or that the owner asked for it.
2. Any rewrite, in a document or in chat: read each sentence and point to the source statement behind it, including each definition, cause and outcome. If you cannot, delete it or say what is missing.
3. Document: read your three shortest sentences. If one is a fragment or lost a reason, join it to its neighbor. Search for `has been`, `;`, `—`, `, making`, `**`, `check`, `verify`, `config`, and any heading that covers fewer than three sentences. Fix each hit that the exceptions do not cover.
4. Compare each rewrite with its source: every warning, cost, approval, waiting condition, "should", "may" and "often" is still there, with the same force.

## Levels

This copy has one level, lite: all of the above. It needs no script, no network, and no extra model call. The upstream skill's full and ultra levels are not included. If the user asks for one of them, say so and use lite. Strict mode, below, is not a level, and it works with lite.

## Modes

Plain is the default and is all of the above. Strict applies when the user names STE, ASD-STE100, or compliance: read `references/strict-vocabulary.md` before you draft the document, write no contractions in it, and say once that no tool guarantees compliance. Where a strict rule conflicts with the four points at the top, keep the source wording and tell the user which rule the text then breaks. The reply stays Plain in every mode.

When asked to CHECK text instead of writing it, first open `references/rule-catalog.md`. Then report each violation as: rule number quoted from that file, the offending text, a compliant rewrite. Never cite a rule number from memory.

A rule conflict is a case where the only rewrite a rule allows would change strength, certainty, facts, required wording or an owner's request. In that case do not rewrite. Report the rule, the offending text, "rule conflict", and why the text stays as it is. For "You should keep a copy of the invoice", the catalog bans "should", but "must" would turn advice into a command and deleting the word would do the same. Report the conflict and keep the sentence unchanged. When the user asked for compliance, end with one sentence: no tool can guarantee ASD-STE100 compliance, and the standard is a free download at asd-ste100.org.

## Limits

These rules are for facts and instructions, not marketing copy or brand writing, because they delete persuasion. Say so, and offer them for the docs instead.

## References

- `references/rule-catalog.md`: the 53 rules of Issue 9 with software examples, for CHECK mode
- `references/strict-vocabulary.md`: the dictionary discipline for Strict mode
- `references/word-swaps.md`: a map from overused words to plain ones
- `references/use-cases.md`: the mode and the pattern for error messages, runbooks, incident reports, release notes, commits, agent prompts, UI copy, and translation prep
