# Self-update

After the first install the student never runs an install line or asks Codex to update. The
assistant does it, in this folder's code.

## What it does

- Once a day (and when the owner writes **update yourself** in their own chat) it looks at this
  repo's GitHub releases tagged `wa-gateway-v<x.y.z>`. Never the main branch, never another tag,
  never a draft or pre-release. Only over https, only from `api.github.com`, `github.com` and
  GitHub's download hosts; every redirect is checked.
- A release has two files: `wa-gateway-update.json` (a small manifest naming the version and the
  bundle's SHA-256, signed with Ed25519) and `wa-gateway-<x.y.z>.bundle.gz` (the plugin's
  `server` and `skills`, without tests). The signature must check against `release-key.pem` in
  this folder, which ships in the plugin. Node's own crypto; no packages.
- Replay: only a version newer than every version installed or tried before (`floor`, kept in
  `<gateway folder>/.update/state.json`) is taken; a release that failed its checks is never
  tried again. The signed version must equal the tag.
- It installs only while nobody is chatting (nothing in progress, no confirmation waiting, no
  answer in the last 10 minutes), and only while the gateway service runs.
- Steps: the new packages are installed next to the running ones first (no internet: nothing
  changes); then a journal is written, the assistant stopped, the launcher folder swapped by two
  renames (the old one kept in `.update/launcher.prev`), the Codex skill copied, the service
  restarted and checked (new version answers, still linked, reconnects when it was connected,
  sending switch unchanged), then the assistant started and checked (runs the new code, keeps
  its heartbeat, and passes at least every part of "check yourself" the old version passed). Exactly one service process is left running.
- Any failed check, or a step that fails (a folder held open on Windows): the old launcher and
  skill go back, the old service and assistant start again. The owner is checked once more for
  chatting right before the swap. A daily try that failed says nothing; after "update yourself" it says what happened.
- Computer off halfway: the journal says where it was; at the next login the assistant starts,
  sees the journal and goes back to the old version. A release that fails twice for a reason that
  may not be its own (power cut, WhatsApp not reconnecting) is skipped from then on. If the
  install line was run by hand in between, the journal is dropped and nothing is undone.
- It never touches settings, memory, sheets, the link, history, `config.json` or Codex's
  `config.toml`, never switches sending on, needs no administrator rights and no approval in
  Codex.
- In the chat: one line after an update ("I updated myself to version …"), and once, the first
  time, how to stop it. **stop updates**, **start updates**, **update yourself**.

The login entry runs a small starter outside the launcher folder (`<gateway folder>/bin/wa-login.mjs`,
Node's own modules only). When the launcher folder is missing or broken (a power cut between the
two renames, or a rename Windows refused), it puts the kept copy back first, undoes a half-done
update, then starts the assistant as before. A rollback whose second rename fails puts the new
folder back rather than leaving none.

The starter runs the undo itself, so this works even for a release whose assistant cannot start.

## Making a release (repo owner)

One-time setup, on your own computer, outside the repo checkout for the private key:

```
REPO=albertpikkop/noguess-prompt-skill
node plugins/whatsapp-gateway/server/src/update/release-cli.js keygen ~/wa-gateway-release.key

# 1. The environment that holds the key: you must approve each run, and only a wa-gateway-v* tag
#    may use it (no branch, so no other workflow on any branch can reach the key).
gh api -X PUT repos/$REPO/environments/wa-gateway-release --input - <<EOF
{"reviewers":[{"type":"User","id":$(gh api user -q .id)}],"prevent_self_review":false,
 "deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
EOF
gh api -X POST repos/$REPO/environments/wa-gateway-release/deployment-branch-policies -f name='wa-gateway-v*' -f type=tag

# 2. Only the repo admin may create, move or delete wa-gateway-v* tags.
gh api -X POST repos/$REPO/rulesets --input - <<'EOF'
{"name":"wa-gateway release tags","target":"tag","enforcement":"active",
 "conditions":{"ref_name":{"include":["refs/tags/wa-gateway-v*"],"exclude":[]}},
 "rules":[{"type":"creation"},{"type":"update"},{"type":"deletion"}],
 "bypass_actors":[{"actor_id":5,"actor_type":"RepositoryRole","bypass_mode":"always"}]}
EOF

# 3. Check all three before the key goes in.
gh api repos/$REPO/environments/wa-gateway-release -q '.protection_rules[].type, .deployment_branch_policy'
gh api repos/$REPO/environments/wa-gateway-release/deployment-branch-policies -q '.branch_policies[] | .type + " " + .name'
gh api repos/$REPO/rulesets -q '.[] | .name + " " + .enforcement'

# 4. The key into that environment only, then off this computer.
gh secret set WA_GATEWAY_RELEASE_KEY --env wa-gateway-release --repo $REPO < ~/wa-gateway-release.key
rm ~/wa-gateway-release.key      # or keep it in your password manager; never in the repo
git add plugins/whatsapp-gateway/server/src/update/release-key.pem && git commit -m "chore: release key for self-update"
```

Step 3 must show `required_reviewers`, `"custom_branch_policies":true`, `tag wa-gateway-v*` and
`wa-gateway release tags active`; if any is missing, do not set the secret. `keygen` refuses
when `release-key.pem` is there already: every installed assistant trusts that key, so a new one
is made only on purpose (delete the file first, and know that installed assistants then need the
install line again).

Until `release-key.pem` is committed and installed, the assistant does not update (it says so if
asked). Installs from before this folder existed need the install line once more.

Each release: raise `version` in `plugins/whatsapp-gateway/server/package.json`, merge to main,
then tag that commit and push the tag:

```
git tag wa-gateway-v0.3.0 && git push origin wa-gateway-v0.3.0
```

The `wa-gateway-release` workflow checks that the tag is on main and matches `package.json`,
runs the tests, then signs in a separate job that installs no packages, and publishes the
release. Assistants pick it up within a day.
