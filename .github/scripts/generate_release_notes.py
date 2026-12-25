#!/usr/bin/env python3
"""Generate concise release notes for Tether using OpenAI with git-log fallback."""

from __future__ import annotations

import argparse
import http.client
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass

DEFAULT_API_URL = "https://api.openai.com/v1/responses"
DEFAULT_MODEL = "gpt-5.6-luna"
DEFAULT_REASONING_EFFORT = "low"
MAX_HIGHLIGHTS = 7
PR_BODY_LIMIT = 300
PR_NUMBER_RE = re.compile(r"\(#(\d+)\)$")
FIX_PERF_RE = re.compile(r"^(fix|perf)(?:\([^)]*\))?!?:", re.IGNORECASE)
INTERNAL_COMMIT_RE = re.compile(
    r"^(chore|ci|build|docs|style|refactor|test)(?:\([^)]*\))?!?:\s*",
    re.IGNORECASE,
)

SYSTEM_INSTRUCTIONS = """Write up to 7 bullet points for the Tether SSH desktop app update popover.

Give a feature a bullet only when it lets users do something they could not do before, removes a real limitation they hit in normal use, or cuts meaningful steps or wait time from a common task. Judge the outcome, regardless of the commit prefix.

Lead with new capabilities. Give a bug fix its own bullet only when the source shows lost work or a core workflow that users could not complete in normal use. Leave isolated failures, cosmetic polish, and routine fixes in the count. Skip internal work, docs, tests, and dependency bumps. Group commits only when they deliver the same user outcome. Seven is a ceiling. Stop when qualifying changes run out, even if that leaves zero bullets.

Each bullet has a short hook ("label") and one sentence ("detail") of at most 20 words. Say what the user can do or what now works. Leave out implementation details, PR numbers, hype, markdown, and em dashes.

Return JSON with a "highlights" array. Each item must have:
- "label": short plain-text hook, no trailing colon or period, no asterisks
- "detail": one sentence
- "commits": array of 1-based integer commit indices from the input list

The release script formats each highlight as `- **label**: detail` and adds the remaining fix and performance counts plus contributor credit."""


@dataclass
class Commit:
    subject: str
    author: str
    short_hash: str


@dataclass
class PullRequest:
    body: str
    additions: int
    deletions: int
    changed_files: int
    author_typename: str
    author_login: str
    author_name: str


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
        ["git", "describe", "--tags", "--match", "v*", "--abbrev=0", f"{current_tag}^"],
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


def extract_pr_number(subject: str) -> int | None:
    match = PR_NUMBER_RE.search(subject)
    return int(match.group(1)) if match else None


def read_pull_requests(repository: str, numbers: list[int]) -> dict[int, PullRequest]:
    if not numbers or "/" not in repository or not os.environ.get("GH_TOKEN", "").strip():
        return {}
    owner, name = repository.split("/", 1)
    result: dict[int, PullRequest] = {}
    for start in range(0, len(numbers), 100):
        chunk = numbers[start : start + 100]
        fields = "\n".join(
            f"pr{num}: pullRequest(number: {num}) {{ body additions deletions changedFiles "
            f"author {{ __typename login ... on User {{ name }} }} }}"
            for num in chunk
        )
        query = (
            "query($owner: String!, $name: String!) { "
            f"repository(owner: $owner, name: $name) {{ {fields} }} }}"
        )
        try:
            res = subprocess.run(
                ["gh", "api", "graphql", "-f", f"query={query}", "-f", f"owner={owner}", "-f", f"name={name}"],
                capture_output=True,
                text=True,
                check=False,
                timeout=30,
            )
            if res.returncode != 0:
                print(
                    f"Skipping PR metadata batch (gh exit {res.returncode}): {res.stderr.strip()[:200]}",
                    file=sys.stderr,
                )
                continue
            data = json.loads(res.stdout)
            repo_data = data.get("data", {}).get("repository", {})
            if not isinstance(repo_data, dict):
                continue
            for alias, pr in repo_data.items():
                if not isinstance(pr, dict) or not alias.startswith("pr"):
                    continue
                author = pr.get("author") if isinstance(pr.get("author"), dict) else {}
                result[int(alias[2:])] = PullRequest(
                    body=pr.get("body") if isinstance(pr.get("body"), str) else "",
                    additions=pr.get("additions") if isinstance(pr.get("additions"), int) else 0,
                    deletions=pr.get("deletions") if isinstance(pr.get("deletions"), int) else 0,
                    changed_files=pr.get("changedFiles") if isinstance(pr.get("changedFiles"), int) else 0,
                    author_typename=str(author.get("__typename") or ""),
                    author_login=str(author.get("login") or ""),
                    author_name=str(author.get("name") or ""),
                )
        except (OSError, subprocess.SubprocessError, ValueError, json.JSONDecodeError) as exc:
            print(f"Skipping PR metadata batch ({exc}).", file=sys.stderr)
    return result


def trim_pr_body(body: str, limit: int = PR_BODY_LIMIT) -> str:
    prose = re.split(r"\n#+\s*(?:Verification|Council|Test|Testing|Screenshots)\b", body, maxsplit=1, flags=re.IGNORECASE)[0]
    lines = [
        line.strip()
        for line in prose.splitlines()
        if line.strip() and not re.match(r"^\s*[!|#<]", line)
    ]
    text = re.sub(r"\s+", " ", " ".join(lines)).strip()
    if len(text) <= limit:
        return text
    return f"{text[:limit].rstrip()}..."


def build_summary_input(commits: list[Commit], pull_requests: dict[int, PullRequest]) -> str:
    lines: list[str] = []
    for idx, commit in enumerate(commits, start=1):
        source = f"[{idx}] {commit.subject}"
        pr_num = extract_pr_number(commit.subject)
        pr = pull_requests.get(pr_num) if pr_num is not None else None
        if not pr:
            lines.append(source)
            continue
        lines.append(f"{source} [+{pr.additions} -{pr.deletions}, {pr.changed_files} files]")
        trimmed = trim_pr_body(pr.body)
        if trimmed:
            lines.append(f"  > {trimmed}")
    return "\n".join(lines)


def count_contributors(commits: list[Commit], pull_requests: dict[int, PullRequest]) -> int:
    people: set[str] = set()
    pr_author_names: set[str] = set()
    direct_authors: list[str] = []

    for commit in commits:
        pr_num = extract_pr_number(commit.subject)
        pr = pull_requests.get(pr_num) if pr_num is not None else None
        if pr and pr.author_login:
            if pr.author_typename == "Bot" or pr.author_login.endswith("[bot]"):
                continue
            people.add(pr.author_login)
            if commit.author.strip():
                pr_author_names.add(commit.author.strip())
            if pr.author_name:
                pr_author_names.add(pr.author_name)
        elif commit.author.strip():
            direct_authors.append(commit.author.strip())

    for name in direct_authors:
        if not name.endswith("[bot]") and name not in pr_author_names:
            people.add(name)

    return max(1, len(people))


def clean_version(version: str) -> str:
    return re.sub(r"^v+", "", version.strip(), flags=re.IGNORECASE)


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


def build_fallback_summary(current_tag: str, commits: list[Commit]) -> str:
    """Build a concise fallback summary when the LLM is unavailable."""
    header = f"**v{clean_version(current_tag)}**"
    visible = [c for c in commits if not INTERNAL_COMMIT_RE.match(c.subject)]
    bullets: list[str] = []
    for commit in reversed(visible[-MAX_HIGHLIGHTS:]):
        subject = re.sub(r"^[a-z]+(?:\([^)]*\))?!?:\s*", "", commit.subject, flags=re.IGNORECASE).strip()
        if subject:
            bullets.append(f"- {subject[0].upper()}{subject[1:]}")
    if not bullets:
        return f"{header}\n\n- Maintenance and internal updates."
    return "\n".join([header, "", *bullets])


def strip_json_fences(text: str) -> str:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped)
        stripped = re.sub(r"\s*```$", "", stripped)
    return stripped.strip()


def extract_responses_text(raw: dict) -> str:
    status = raw.get("status")
    if status != "completed":
        raise ValueError(f"OpenAI response incomplete (status={status!r})")
    output = raw.get("output")
    if not isinstance(output, list):
        raise ValueError("Missing output array in OpenAI response")
    parts: list[str] = []
    for item in output:
        if not isinstance(item, dict):
            continue
        content = item.get("content")
        if not isinstance(content, list):
            continue
        for part in content:
            if isinstance(part, dict) and part.get("type") == "output_text" and isinstance(part.get("text"), str):
                parts.append(part["text"])
    text = "".join(parts).strip()
    if not text:
        raise ValueError("Empty output_text in OpenAI response")
    return text


def call_openai(
    commits: list[Commit],
    pull_requests: dict[int, PullRequest],
    api_key: str,
    model: str,
    api_url: str,
    reasoning_effort: str,
) -> list[dict]:
    summary_input = build_summary_input(commits, pull_requests)
    payload: dict = {
        "model": model,
        "instructions": SYSTEM_INSTRUCTIONS,
        "text": {"format": {"type": "json_object"}},
        "input": f"Choose highlights as JSON from these commits:\n{summary_input}",
    }
    if reasoning_effort:
        payload["reasoning"] = {"effort": reasoning_effort}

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
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace").strip()[:500]
        except OSError:
            pass
        detail = f"HTTP {exc.code} {exc.reason}"
        if body:
            detail = f"{detail}: {body}"
        raise RuntimeError(detail) from exc

    if not isinstance(raw, dict):
        raise ValueError("OpenAI response root is not a JSON object")

    usage = raw.get("usage")
    if isinstance(usage, dict):
        print(
            f"OpenAI usage (model={model}): "
            f"input_tokens={usage.get('input_tokens')}, output_tokens={usage.get('output_tokens')}"
        )

    text = extract_responses_text(raw)
    parsed = json.loads(strip_json_fences(text))
    if not isinstance(parsed, dict):
        raise ValueError("Parsed highlights JSON is not an object")
    highlights = parsed.get("highlights")
    if not isinstance(highlights, list):
        raise ValueError("Missing highlights array in JSON")
    return highlights


def format_summary(
    version: str,
    commits: list[Commit],
    highlights: list[dict],
    pull_requests: dict[int, PullRequest],
) -> str:
    selected = highlights[:MAX_HIGHLIGHTS]
    covered: set[int] = set()
    bullets: list[str] = []

    for item in selected:
        if not isinstance(item, dict):
            continue
        raw_label = item.get("label")
        raw_detail = item.get("detail")
        commit_ids = item.get("commits")
        if not isinstance(raw_label, str) or not isinstance(raw_detail, str) or not isinstance(commit_ids, list):
            continue
        label = re.sub(r"\s+", " ", raw_label.replace("*", "")).strip().rstrip(":.")
        detail = re.sub(r"\s+", " ", raw_detail).strip()
        if not label or not detail:
            continue
        valid_ids = [
            cid
            for cid in commit_ids
            if isinstance(cid, int) and not isinstance(cid, bool) and 1 <= cid <= len(commits)
        ]
        if not valid_ids:
            continue
        covered.update(valid_ids)
        bullets.append(f"- **{label}**: {detail}")

    remaining_kinds: list[str] = []
    for idx, commit in enumerate(commits, start=1):
        if idx in covered:
            continue
        match = FIX_PERF_RE.match(commit.subject)
        if match:
            remaining_kinds.append(match.group(1).lower())

    if not bullets and not remaining_kinds and commits:
        raise ValueError("Model returned zero valid highlights")

    contrib_count = count_contributors(commits, pull_requests)
    changes_word = "change" if len(commits) == 1 else "changes"
    contrib_word = "contributor" if contrib_count == 1 else "contributors"
    header = (
        f"**v{clean_version(version)}** · {len(commits)} {changes_word} from "
        f"{contrib_count} {contrib_word}"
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


def write_atomic(path: str, content: str) -> None:
    tmp_path = f"{path}.tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        f.write(content)
    os.replace(tmp_path, path)


def wrap_full_changelog(summary_text: str, raw_changelog: str) -> str:
    return (
        f"{summary_text}\n\n"
        f"<details>\n<summary>Full changelog</summary>\n\n"
        f"{raw_changelog.strip()}\n\n</details>\n"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate release notes for Tether.")
    parser.add_argument("--tag", required=True, help="Current release tag or ref.")
    parser.add_argument("--previous-tag", default="", help="Previous tag (auto-detected if empty).")
    parser.add_argument("--repository", default="", help="GitHub owner/name for optional PR metadata.")
    parser.add_argument("--summary-output", default="RELEASE_NOTES_SUMMARY.md")
    parser.add_argument("--full-output", default="RELEASE_NOTES.md")
    args = parser.parse_args()

    prev_tag = args.previous_tag or find_previous_tag(args.tag)
    commits = read_commits(prev_tag, args.tag)
    raw_changelog = build_raw_changelog(args.tag, prev_tag, commits)

    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    model = os.environ.get("OPENAI_MODEL", "").strip() or DEFAULT_MODEL
    api_url = os.environ.get("OPENAI_API_URL", "").strip() or DEFAULT_API_URL
    reasoning_effort = os.environ.get("OPENAI_REASONING_EFFORT", "").strip() or DEFAULT_REASONING_EFFORT

    summary_text = build_fallback_summary(args.tag, commits)

    if api_key and commits:
        try:
            repository = args.repository or os.environ.get("GITHUB_REPOSITORY", "")
            pr_numbers = sorted(
                {num for c in commits if (num := extract_pr_number(c.subject)) is not None}
            )
            pull_requests = read_pull_requests(repository, pr_numbers)
            highlights = call_openai(commits, pull_requests, api_key, model, api_url, reasoning_effort)
            summary_text = format_summary(args.tag, commits, highlights, pull_requests)
            print(f"Generated LLM release summary using {model} ({len(commits)} commits).")
        except (
            urllib.error.URLError,
            http.client.HTTPException,
            TimeoutError,
            OSError,
            RuntimeError,
            ValueError,
            KeyError,
            TypeError,
            AttributeError,
            json.JSONDecodeError,
        ) as exc:
            print(f"OpenAI release summary failed ({exc}); falling back to git log.", file=sys.stderr)
    else:
        reason = "no OPENAI_API_KEY" if not api_key else "no commits"
        print(f"Skipping LLM summary ({reason}); using git log.")

    full_text = wrap_full_changelog(summary_text, raw_changelog)
    write_atomic(args.summary_output, summary_text)
    write_atomic(args.full_output, full_text)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
