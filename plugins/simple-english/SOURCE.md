# Source of the simple-english skill

- From: https://github.com/AminBlg/SimpleEnglish, MIT licence (kept in `skills/simple-english/LICENSE`), by AminBlg.
- Commit: `734fff77690391ec107790eb8faebf2af599d28d` (version 3.0.1).
- Copied unchanged: `references/strict-vocabulary.md` and `LICENSE`.
- Changed: `references/use-cases.md`, `references/rule-catalog.md` and `references/word-swaps.md`, where examples or swaps added facts, an actor or a number, or changed permission, an aim or certainty, and where a replacement must not change the strength of a source.
- Changed: `skills/simple-english/SKILL.md` offers only the lite level and strict mode, says that required wording, strength, certainty, facts and the owner's own format requests win over its wording rules, and has new rewrite examples. The upstream full and ultra levels
  and their two reference files are removed, because they run scripts and start extra model calls.
- Left out: the plugin hooks and the `scripts/` folder.
- Unofficial: not an ASD product and not a claim of ASD-STE100 compliance.
- To update: read the new files first, then change the commit above.
