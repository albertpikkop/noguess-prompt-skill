#!/usr/bin/env python3
"""Tests for install.sh: python3 scripts/test_install.py. No network: the two outside repos are
made-up local git repos (GT_KIT_GIT_BASE), and CODEX_HOME is a throwaway folder."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
failed = 0
ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"}


def fake_repo(base, name, skills):
    d = base / name
    for s in skills:
        (d / "skills" / s).mkdir(parents=True)
        (d / "skills" / s / "SKILL.md").write_text(f"---\nname: {s}\ndescription: test\n---\n")
    for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-q", "-m", "start"]):
        subprocess.run(["git", *args], cwd=d, env=ENV, check=True, capture_output=True)


def setup():
    t = Path(tempfile.mkdtemp(prefix="install-test-"))
    fake_repo(t / "git", "remotion-ffmpeg-video-skill", ["remotion-ffmpeg-video"])
    fake_repo(t / "git", "meta-growth-system-skill", ["meta-growth-system", "build-meta-ads"])
    env = {**ENV, "CODEX_HOME": str(t / "codex"), "GT_KIT_GIT_BASE": str(t / "git"), "WA_GATEWAY_HOME": str(t / "wa")}
    return t, env, t / "codex" / "skills"


def run(env):
    return subprocess.run(["sh", str(ROOT / "install.sh")], env=env, capture_output=True, text=True)


def check(name, ok, r=None):
    global failed
    failed += not ok
    print(f"{'ok  ' if ok else 'FAIL'} {name}" + ("" if ok or r is None else f"\n{r.stdout}{r.stderr}"))


# A fresh install, then a re-run that replaces the kit's own folders.
t, env, skills = setup()
r = run(env)
want = {"noguess", "business-blueprint", "simple-english", "build-first-crm-sheets", "quote-from-note",
        "daily-crm-report", "listing-and-whatsapp-link", "one-page-website", "remotion-ffmpeg-video",
        "meta-growth-system", "build-meta-ads", "whatsapp-gateway"}
got = {p.name for p in skills.iterdir()}
check("fresh install: exit 0 and every skill", r.returncode == 0 and got == want, r)
check("each installed folder holds the kit marker", all((skills / n / ".growtricity-kit").is_file() for n in want))
toml = t / "codex" / "config.toml"
check("WhatsApp gateway MCP server registered for Codex, launcher in place",
      toml.is_file() and "[mcp_servers.whatsapp-gateway]" in toml.read_text()
      and (t / "wa" / "launcher" / "bin" / "wa-gateway.js").is_file(), r)
check("WhatsApp gateway: nothing installed or started yet (lazy)", not (t / "wa" / "app").exists() and not (t / "wa" / "service.json").exists())
(skills / "noguess" / "stale.txt").write_text("old")
r = run(env)
check("re-run replaces a folder the kit installed", r.returncode == 0 and not (skills / "noguess" / "stale.txt").exists()
      and (skills / "noguess" / "SKILL.md").is_file(), r)

# A folder of the same name that the kit did not install is left untouched.
t, env, skills = setup()
(skills / "noguess").mkdir(parents=True)
(skills / "noguess" / "SKILL.md").write_text("my own skill\n")
r = run(env)
check("foreign folder: exit 1 and reported", r.returncode == 1 and "SKIPPED noguess" in r.stdout, r)
check("foreign folder: untouched", (skills / "noguess" / "SKILL.md").read_text() == "my own skill\n"
      and not (skills / "noguess" / ".growtricity-kit").exists())
check("foreign folder: the other skills still install", (skills / "simple-english" / ".growtricity-kit").is_file())

# A link named like a skill is refused, even when what it points to carries the marker.
t, env, skills = setup()
outside = t / "outside"
outside.mkdir()
(outside / ".growtricity-kit").write_text("planted\n")
(outside / "precious.txt").write_text("keep me\n")
skills.mkdir(parents=True)
(skills / "business-blueprint").symlink_to(outside, target_is_directory=True)
r = run(env)
check("symlinked target: exit 1 and reported", r.returncode == 1 and "SKIPPED business-blueprint" in r.stdout, r)
check("symlinked target: link and what it points to untouched",
      (skills / "business-blueprint").is_symlink() and (outside / "precious.txt").read_text() == "keep me\n"
      and sorted(p.name for p in outside.iterdir()) == [".growtricity-kit", "precious.txt"])

# Replacing a kit folder removes a link inside it, never what the link points to.
t, env, skills = setup()
run(env)
outside = t / "outside"
outside.mkdir()
(outside / "precious.txt").write_text("keep me\n")
(skills / "noguess" / "link").symlink_to(outside, target_is_directory=True)
r = run(env)
check("link inside a kit folder: replaced, its target untouched", r.returncode == 0
      and not (skills / "noguess" / "link").exists() and (outside / "precious.txt").read_text() == "keep me\n", r)

# A file named like a skill is refused too.
t, env, skills = setup()
skills.mkdir(parents=True)
(skills / "quote-from-note").write_text("a file\n")
r = run(env)
check("file in the way: exit 1, file untouched", r.returncode == 1 and (skills / "quote-from-note").read_text() == "a file\n", r)

sys.exit(1 if failed else 0)
