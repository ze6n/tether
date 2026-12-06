#!/usr/bin/env python3
"""Generate concise release notes for Tether using OpenCode Zen with git-log fallback."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass

DEFAULT_API_URL = "https://opencode.ai/inference/openai/v1/chat/completions"
DEFAULT_MODEL = "deepseek-v4.1-flash-free"
MAX_HIGHLIGHTS = 7
FIX_PERF_RE = re.compile(r"^(fix|perf)(?:\([^)]*\))?!?:", re.IGNORECASE)
INTERNAL_COMMIT_RE = re.compile(
    r"^(chore|ci|build|docs|style|refactor|test)(?:\([^)]*\))?!?:",
    re.IGNORECASE,
)

SYSTEM_INSTRUCTIONS = """Write up to 7 bullet points for the Tether SSH desktop app update popover.

Give a feature a bullet only when it lets users do something they could not do before, removes a real limitation they hit in normal use, or cuts meaningful steps or wait time from a common task. Judge the outcome, regardless of the commit prefix.

Lead with new capabilities. Give a bug fix its own bullet only when it fixes lost work or a core workflow that users could not complete. Leave isolated failures, cosmetic polish, and routine fixes in the count. Skip internal work, docs, tests, and dependency bumps. Group commits only when they deliver the same user outcome. Seven is a ceiling. Stop when qualifying changes run out.

Each bullet has a short feature name ("label") and one sentence ("detail") of at most 20 words. Say what the user can do or what now works. Leave out implementation details, PR numbers, hype, and em dashes.

Return JSON with a "highlights" array. Each item must have:
- "label": plain text, no trailing period
- "detail": one sentence
- "commits": array of 1-based integer commit indices from the input list
"""


@dataclass
class Commit:
    subject: str
    author: str
    short_hash: str


def run_git(args: list[str]) -> str:
    res = subprocess.run(["git", *args], capture_output=True, text=True, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed: {res.stderr.strip()}")
    return res.stdout


def find_previous_tag(current_tag: str) -> str:
    parent_check = subprocess.run(
        ["git", "rev-parse", f"{current_tag}^"],
        capture_output=True,
        text=True,
        check=False,
    )
    if parent_check.returncode != 0:
        return ""
    res = subprocess.run(
        ["git", "describe", "--tags", "--abbrev=0", f"{current_tag}^"],
        capture_output=True,
        text=True,
        check=False,
    )
    return res.stdout.strip() if res.returncode == 0 else ""


def read_commits(prev_tag: str, current_ref: str) -> list[Commit]:
    rev_range = f"{prev_tag}..{current_ref}" if prev_tag else current_ref
    out = run_git(["log", rev_range, "--no-merges", "--reverse", "--format=%s%x1f%an%x1f%h"])
    commits: list[Commit] = []
    for line in out.splitlines():
        if not line.strip():
            continue
        parts = line.split("\x1f")
        subject = parts[0] if len(parts) > 0 else ""
        author = parts[1] if len(parts) > 1 else ""
        short_hash = parts[2] if len(parts) > 2 else ""
        if subject:
            commits.append(Commit(subject=subject, author=author, short_hash=short_hash))
    return commits


def build_raw_changelog(current_tag: str, prev_tag: str, commits: list[Commit]) -> str:
    lines = ["## What's Changed", ""]
    if prev_tag:
        lines.append(f"Changes since **{prev_tag}**:")
    else:
        lines.append(f"Initial release commits up to **{current_tag}**:")
    lines.append("")
    if not commits:
        if prev_tag:
            lines.append(f"* No code commits between {prev_tag} and {current_tag}.")
        else:
            lines.append("* Initial release.")
    else:
        for commit in reversed(commits):
            lines.append(f"* {commit.subject} ({commit.short_hash})")
    lines.append("")
    return "\n".join(lines)


def build_fallback_summary(current_tag: str, prev_tag: str, commits: list[Commit]) -> str:
    """Build a concise fallback summary when the LLM is unavailable."""
    visible = [c for c in commits if not INTERNAL_COMMIT_RE.match(c.subject)]
    if not visible:
        return f"**{current_tag}** · Maintenance and internal updates."

    lines = [f"**{current_tag}**", ""]
    for commit in reversed(visible[:MAX_HIGHLIGHTS]):
        subject = re.sub(r"^[a-z]+(?:\([^)]*\))?!?:\s*", "", commit.subject, flags=re.IGNORECASE).strip()
        if subject:
            lines.append(f"- {subject[0].upper()}{subject[1:]}")
    return "\n".join(lines)


def strip_json_fences(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped)
        stripped = re.sub(r"\s*```$", "", stripped)
    return stripped.strip()


def call_opencode_zen(commits: list[Commit], api_key: str, model: str, api_url: str) -> list[dict]:
    numbered = "\n".join(f"[{idx}] {c.subject}" for idx, c in enumerate(commits, start=1))
    payload = {
        "model": model,
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_INSTRUCTIONS},
            {
                "role": "user",
                "content": f"Choose highlights as JSON from these commits:\n{numbered}",
            },
        ],
    }
    req = urllib.request.Request(
        api_url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "Tether-Release-Notes/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = json.loads(resp.read().decode("utf-8"))

    choices = raw.get("choices") or []
    if not choices:
        raise ValueError("No choices in API response")
    content = choices[0].get("message", {}).get("content", "")
    parsed = json.loads(strip_json_fences(content))
    highlights = parsed.get("highlights")
    if not isinstance(highlights, list):
        raise ValueError("Missing highlights array in JSON")
    return highlights


def format_summary(version: str, commits: list[Commit], highlights: list[dict]) -> str:
    selected = highlights[:MAX_HIGHLIGHTS]
    covered: set[int] = set()
    bullets: list[str] = []

    for item in selected:
        if not isinstance(item, dict):
            continue
        label = str(item.get("label", "")).strip().rstrip(".")
        detail = str(item.get("detail", "")).strip()
        commit_ids = item.get("commits", [])
        if not label or not detail or not isinstance(commit_ids, list):
            continue
        valid_ids = [cid for cid in commit_ids if isinstance(cid, int) and 1 <= cid <= len(commits)]
        if not valid_ids:
            continue
        covered.update(valid_ids)
        bullets.append(f"- **{label}.** {detail}")

    if not bullets and not remaining_kinds and commits:
        raise ValueError("Model returned zero valid highlights")

    remaining_kinds: list[str] = []
    for idx, commit in enumerate(commits, start=1):
        if idx in covered:
            continue
        match = FIX_PERF_RE.match(commit.subject)
        if match:
            remaining_kinds.append(match.group(1).lower())

    contributors = {
        c.author.strip()
        for c in commits
        if c.author.strip() and not c.author.strip().endswith("[bot]")
    }
    clean_ver = version.lstrip("v")
    changes_word = "change" if len(commits) == 1 else "changes"
    contrib_word = "contributor" if len(contributors) == 1 else "contributors"
    header = (
        f"**v{clean_ver}** · {len(commits)} {changes_word} from "
        f"{max(1, len(contributors))} {contrib_word}"
    )

    parts = [header]
    if bullets:
        parts.append("\n".join(bullets))

    if remaining_kinds:
        count = len(remaining_kinds)
        has_fix = "fix" in remaining_kinds
        has_perf = "perf" in remaining_kinds
        if has_fix and has_perf:
            kind = "bug fixes and performance improvements"
        elif has_fix:
            kind = "bug fix" if count == 1 else "bug fixes"
        else:
            kind = "performance improvement" if count == 1 else "performance improvements"
        if bullets:
            parts.append(f"### Plus {count} more {kind}.")
        else:
            parts.append(f"**{count} {kind}.**")

    return "\n\n".join(parts)


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate release notes for Tether.")
    parser.add_argument("--tag", required=True, help="Current release tag or ref.")
    parser.add_argument("--previous-tag", default="", help="Previous tag (auto-detected if empty).")
    parser.add_argument("--summary-output", default="RELEASE_NOTES_SUMMARY.md")
    parser.add_argument("--full-output", default="RELEASE_NOTES.md")
    args = parser.parse_args()

    prev_tag = args.previous_tag or find_previous_tag(args.tag)
    commits = read_commits(prev_tag, args.tag)
    raw_changelog = build_raw_changelog(args.tag, prev_tag, commits)

    api_key = os.environ.get("OPENCODE_API_KEY", "").strip()
    model = os.environ.get("OPENCODE_MODEL", "").strip() or DEFAULT_MODEL
    api_url = os.environ.get("OPENCODE_API_URL", "").strip() or DEFAULT_API_URL

    summary_text = build_fallback_summary(args.tag, prev_tag, commits)
    full_text = raw_changelog

    if api_key and commits:
        try:
            highlights = call_opencode_zen(commits, api_key, model, api_url)
            summary_text = format_summary(args.tag, commits, highlights)
            full_text = (
                f"{summary_text}\n\n"
                f"<details>\n<summary>Full changelog</summary>\n\n"
                f"{raw_changelog.strip()}\n\n</details>\n"
            )
            print(f"Generated LLM release summary using {model} ({len(commits)} commits).")
        except (urllib.error.URLError, ValueError, KeyError, json.JSONDecodeError) as exc:
            print(f"OpenCode Zen summary failed ({exc}); falling back to git log.", file=sys.stderr)
    else:
        reason = "no OPENCODE_API_KEY" if not api_key else "no commits"
        print(f"Skipping LLM summary ({reason}); using git log.")

    with open(args.summary_output, "w", encoding="utf-8") as sf:
        sf.write(summary_text)
    with open(args.full_output, "w", encoding="utf-8") as ff:
        ff.write(full_text)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
