"""Read a public GitHub repo so the assistant can plan from it.

Pulls the repo info, README, file tree and open issues through the GitHub REST API,
then squeezes them into a short text summary. Kept small on purpose: the free AI tier
has a low tokens-per-minute limit, so the summary has to fit next to the team context.

Without GITHUB_TOKEN, GitHub allows 60 requests an hour per server IP (4 per repo read).
"""

import re
import time

import httpx

from .config import get_settings

API = "https://api.github.com"
README_CHARS = 3500
TREE_LINES = 120
ISSUES = 15
CACHE_SECONDS = 600

SKIP_DIRS = {"node_modules", ".git", "dist", "build", "venv", ".venv", "__pycache__", ".next", "target",
             "bin", "obj", ".idea", ".vscode", "vendor", "coverage", ".gradle", "Pods"}

_REPO_URL = re.compile(r"github\.com[/:]([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\.git)?(?=[/?#\s]|$)", re.I)
_REPO_SHORT = re.compile(r"^([A-Za-z0-9-]+)/([A-Za-z0-9._-]+)$")

_cache: dict[str, tuple[float, str]] = {}


class GitHubError(Exception):
    pass


def find_repos(text: str) -> list[tuple[str, str]]:
    """All github.com/owner/repo links in a message, in order, without duplicates."""
    out: list[tuple[str, str]] = []
    for m in _REPO_URL.finditer(text or ""):
        ref = (m.group(1), m.group(2))
        if ref not in out:
            out.append(ref)
    return out


def parse_repo(value: str) -> tuple[str, str]:
    value = (value or "").strip()
    found = find_repos(value)
    if found:
        return found[0]
    m = _REPO_SHORT.match(value)
    if m:
        return m.group(1), m.group(2)
    raise GitHubError(f"“{value}” isn't a GitHub repo link")


def _client() -> httpx.Client:
    headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
               "User-Agent": "khotta-planner"}
    token = get_settings().github_token
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return httpx.Client(base_url=API, headers=headers, timeout=20, follow_redirects=True)


def _check(r: httpx.Response, what: str):
    if r.status_code == 404:
        raise GitHubError(f"{what} wasn't found. It may be private or the link may be wrong.")
    if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
        raise GitHubError("GitHub's hourly limit for reading repos is used up. Try again in a while.")
    if r.status_code >= 400:
        raise GitHubError(f"GitHub answered {r.status_code} for {what}.")


def _tree_lines(paths: list[str]) -> list[str]:
    """Folders first, then files, max 3 levels deep, junk folders skipped."""
    keep = []
    for p in paths:
        parts = p.split("/")
        if any(part in SKIP_DIRS for part in parts) or len(parts) > 3:
            continue
        keep.append(p)
    return sorted(keep, key=lambda p: (p.count("/"), p.lower()))[:TREE_LINES]


def read_repo(owner: str, repo: str) -> str:
    key = f"{owner}/{repo}".lower()
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    with _client() as c:
        r = c.get(f"/repos/{owner}/{repo}")
        _check(r, f"The repo {owner}/{repo}")
        info = r.json()
        full = info.get("full_name") or f"{owner}/{repo}"
        branch = info.get("default_branch") or "main"

        lines = [f"GitHub repo {full}"]
        if info.get("description"):
            lines.append(f"Description: {info['description']}")
        meta = []
        if info.get("language"):
            meta.append(f"main language {info['language']}")
        if info.get("topics"):
            meta.append("topics " + ", ".join(info["topics"][:8]))
        if info.get("pushed_at"):
            meta.append(f"last push {info['pushed_at'][:10]}")
        if meta:
            lines.append("; ".join(meta))

        langs = c.get(f"/repos/{owner}/{repo}/languages")
        if langs.status_code == 200 and langs.json():
            total = sum(langs.json().values()) or 1
            top = sorted(langs.json().items(), key=lambda kv: -kv[1])[:6]
            lines.append("Languages: " + ", ".join(f"{k} {round(v * 100 / total)}%" for k, v in top))

        tree = c.get(f"/repos/{owner}/{repo}/git/trees/{branch}", params={"recursive": "1"})
        if tree.status_code == 200:
            items = tree.json().get("tree") or []
            paths = [i["path"] + ("/" if i.get("type") == "tree" else "") for i in items]
            shown = _tree_lines(paths)
            lines.append("")
            lines.append(f"Files ({len(items)} in total, top levels shown):")
            lines.extend(f"  {p}" for p in shown)
        else:
            lines.append("")
            lines.append("Files: the repo looks empty.")

        readme = c.get(f"/repos/{owner}/{repo}/readme", headers={"Accept": "application/vnd.github.raw+json"})
        lines.append("")
        if readme.status_code == 200 and readme.text.strip():
            text = readme.text.strip()
            cut = text[:README_CHARS] + ("\n[README cut short]" if len(text) > README_CHARS else "")
            lines.append("README:")
            lines.append(cut)
        else:
            lines.append("README: none")

        if info.get("has_issues") and info.get("open_issues_count"):
            iss = c.get(f"/repos/{owner}/{repo}/issues", params={"state": "open", "per_page": ISSUES})
            if iss.status_code == 200:
                real = [i for i in iss.json() if "pull_request" not in i]
                if real:
                    lines.append("")
                    lines.append("Open issues:")
                    for i in real:
                        labels = ", ".join(lb["name"] for lb in i.get("labels") or [])
                        lines.append(f"  #{i['number']} {i['title']}" + (f" [{labels}]" if labels else ""))

    summary = "\n".join(lines)
    _cache[key] = (time.time(), summary)
    return summary
