"""Stream small JSON arrays from trusted main-branch artifacts without extracting paths."""
import io
import json
import os
import re
import subprocess
import sys
import zipfile

LIMIT = 256_000
NAME = re.compile(r"evolution-signal-[A-Za-z0-9_.-]+\.json")


def api(path, limit=4_000_000):
    with subprocess.Popen(
        ["gh", "api", "--hostname", "github.com", path],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
    ) as proc:
        data = proc.stdout.read(limit + 1)
        if len(data) > limit:
            proc.kill()
            raise ValueError("oversized response")
        if proc.wait():
            raise RuntimeError("signal API unavailable")
        return data


def decode(raw, repo):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        if len(entries) != 1 or not NAME.fullmatch(entries[0].filename):
            raise ValueError("expected a single signal file")
        with archive.open(entries[0]) as stream:
            data = stream.read(LIMIT + 1)
        if len(data) > LIMIT:
            raise ValueError("oversized file")
        rows = json.loads(data)
        if not isinstance(rows, list):
            raise ValueError("expected array")
        return [dict(row, repo=repo) for row in rows if isinstance(row, dict)]


def collect():
    if not os.getenv("GH_TOKEN"):
        return []
    rows = []
    for name in sorted(set(os.getenv("SIGNAL_REPOS", "").split(","))):
        if not name:
            continue
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", name):
            raise ValueError("invalid repository")
        repo = "buildproveship/" + name
        base = "repos/" + repo + "/actions/artifacts"
        for item in json.loads(api(base + "?per_page=100"))["artifacts"]:
            run = item.get("workflow_run") or {}
            if (item["expired"] or not NAME.fullmatch(item["name"])
                    or run.get("head_branch") != "main"
                    or not run.get("repository_id")
                    or run["repository_id"] != run.get("head_repository_id")):
                continue
            path = base + "/" + str(int(item["id"])) + "/zip"
            rows.extend(decode(api(path, LIMIT), repo))
            if len(rows) > 2000 or len(json.dumps(rows)) > 2_000_000:
                raise ValueError("signal budget exceeded")
    return rows


if __name__ == "__main__":
    try:
        json.dump(collect(), sys.stdout)
    except Exception:
        sys.exit("Unable to read bounded evolution artifacts")
