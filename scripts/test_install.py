#!/usr/bin/env python3
"""Tests for install.sh: python3 scripts/test_install.py. No network: the two outside repos are
made-up local git repos (GT_KIT_GIT_BASE), and CODEX_HOME is a throwaway folder."""
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
failed = 0
ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"}


RAW_TO_REEL = ["references/raw-to-reel.md", "template/raw-to-reel/README.md"]
META = ["meta-growth-system", "build-meta-ads", "connect-meta-whatsapp", "create-meta-content"]


def fake_repo(base, name, skills, extra=()):
    d = base / name
    for s in skills:
        (d / "skills" / s).mkdir(parents=True)
        (d / "skills" / s / "SKILL.md").write_text(f"---\nname: {s}\ndescription: test\n---\n")
        for f in extra:
            (d / "skills" / s / f).parent.mkdir(parents=True, exist_ok=True)
            (d / "skills" / s / f).write_text("test\n")
    for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-q", "-m", "start"]):
        subprocess.run(["git", *args], cwd=d, env=ENV, check=True, capture_output=True)


def setup(raw_to_reel=True):
    t = Path(tempfile.mkdtemp(prefix="install-test-"))
    fake_repo(t / "git", "remotion-ffmpeg-video-skill", ["remotion-ffmpeg-video"], RAW_TO_REEL if raw_to_reel else ())
    fake_repo(t / "git", "meta-growth-system-skill", META)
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
        "whatsapp-gateway", "growtricity-start", "keep-improving", *META}
got = {p.name for p in skills.iterdir()}
check("fresh install: exit 0 and every skill", r.returncode == 0 and got == want, r)
check("the video skill keeps its Raw to Reel reference and template",
      all((skills / "remotion-ffmpeg-video" / f).is_file() for f in RAW_TO_REEL))
check("keep-improving keeps its script", (skills / "keep-improving" / "scripts" / "keep-improving.mjs").is_file())

# The start-here map: every installed skill is in the skill map exactly once, with a class.
start = (ROOT / "plugins/growtricity-basic/skills/growtricity-start/SKILL.md").read_text()
rows = re.findall(r"^\| ([a-z0-9-]+) \| (1|2|3|4|after) \|", start, re.M)
mapped = [n for n, _ in rows]
check("start-here map: every kit skill mapped exactly once",
      sorted(mapped) == sorted(want) and len(mapped) == len(set(mapped)), None)
if sorted(mapped) != sorted(want):
    print("  missing:", sorted(want - set(mapped)), "extra:", sorted(set(mapped) - want))
classes = dict(rows)
named = set()
for n, body in re.findall(r"^## Class (\d): .*?\n(.*?)(?=^## )", start, re.M | re.S):
    line = re.search(r"^Skills: (.*)\.$", body, re.M)
    listed = [x.strip() for x in line.group(1).split(",")] if line else []
    named |= set(listed)
    check(f"class {n}: lists its skills, each one in the map", bool(listed) and all(x in classes for x in listed)
          and all(classes[x] == n for x in listed))
check("every class-mapped skill appears in its class", named == {k for k, v in classes.items() if v != "after"})
check("class 2 points to Raw to Reel", re.search(r"^## Class 2:.*?Raw to Reel.*?^## Class 3", start, re.M | re.S) is not None)

# install.ps1 copies the same kit-local skills as install.sh (static: no Windows here).
local = lambda f: sorted(set(re.findall(r"plugins/[a-z0-9-]+/skills(?:/[a-z0-9-]+)?", (ROOT / f).read_text())))
check("install.ps1 and install.sh copy the same kit skills", local("install.sh") == local("install.ps1"),
      None)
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

# A video skill download without Raw to Reel stops the install before anything is copied.
t, env, skills = setup(raw_to_reel=False)
r = run(env)
check("video skill without Raw to Reel: exit 1, nothing installed",
      r.returncode == 1 and "Raw to Reel" in r.stdout and not (skills.exists() and any(skills.iterdir())), r)

sys.exit(1 if failed else 0)
