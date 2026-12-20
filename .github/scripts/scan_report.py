"""ShellCheck (-f json1) and Semgrep (--json) results as one Markdown report: scan_report.py SHELLCHECK SEMGREP."""
import json
import sys
from collections import Counter

# The Summary page takes 1 MB per step; the raw JSON in the artifact has everything.
ROWS = 300
RANK = {"error": 0, "warning": 1, "info": 2, "style": 3}


def cell(text):
    """One Markdown table cell: one line, no column break, no HTML."""
    text = " ".join(str(text).split())
    if len(text) > 200:
        text = text[:197] + "..."
    return text.replace("&", "&amp;").replace("<", "&lt;").replace("|", "\\|")


def shellcheck(data):
    return [
        (c["level"], c["file"], c["line"], f"SC{c['code']}", c["message"])
        for c in data.get("comments", [])
    ]


def semgrep(data):
    level = {"ERROR": "error", "WARNING": "warning", "INFO": "info"}
    return [
        (
            level.get(r["extra"]["severity"], "warning"),
            r["path"],
            r["start"]["line"],
            r["check_id"].rsplit(".", 1)[-1],
            r["extra"]["message"],
        )
        for r in data.get("results", [])
    ]


def section(name, findings):
    out = [f"## {name}", ""]
    if not findings:
        return out + ["No findings.", ""]
    findings = sorted(findings, key=lambda f: (RANK.get(f[0], 9), f[1], f[2]))
    out += ["| Level | File | Line | Rule | Message |", "|---|---|---|---|---|"]
    out += [f"| {a} | {cell(b)} | {c} | {cell(d)} | {cell(e)} |" for a, b, c, d, e in findings[:ROWS]]
    if len(findings) > ROWS:
        out += ["", f"{len(findings) - ROWS} more in the JSON file of the artifact."]
    return out + [""]


def report(sc, sg):
    tools = {"ShellCheck": shellcheck(sc), "Semgrep": semgrep(sg)}
    out = ["# Code scan report", "", "| Tool | Errors | Warnings | Info / style | Total |", "|---|---|---|---|---|"]
    for name, found in tools.items():
        n = Counter(f[0] for f in found)
        out.append(f"| {name} | {n['error']} | {n['warning']} | {n['info'] + n['style']} | {len(found)} |")
    out.append("")
    for name, found in tools.items():
        out += section(name, found)
    scanned = len(sg.get("paths", {}).get("scanned", []))
    out += [f"Semgrep read {scanned} files." if scanned else "**Semgrep did not scan any file: the run is not valid.**", ""]
    skipped = sg.get("errors", [])
    if skipped:
        out += [f"Semgrep could not fully read {len(skipped)} place(s): see `errors` in semgrep.json.", ""]
    return "\n".join(out)


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    print(report(load(sys.argv[1]), load(sys.argv[2])))
