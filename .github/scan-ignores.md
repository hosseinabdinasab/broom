# What the code scan ignores, and why

The `scan` workflow reports only. These findings were looked at (first scan, 2026-12-21) and silenced, so that the
report shows what is new.

## Silenced at the line (the reason is written there too)

| Finding | Where | Why it is safe |
|---|---|---|
| SC2046, unquoted `$(part …)` | `mgmt/scripts/stage.sh` (disk layout check) | `part` prints one device name: no spaces, no globs |
| SC2046, `set -- $(od …)` (twice) | `mgmt/scripts/stage.sh` (VHDX header) | splitting the bytes into positional parameters is the intent |
| SC3043, `local` in `sh` | `stage.sh`, `linux-cache.sh` | the shells that run them (busybox ash, dash) support it |
| SC2043, loop runs once | `mgmt/scripts/stage-hook.sh` | `__TOOLS__` is a placeholder filled when the stage is built |
| SC2154, `version` not assigned | `mgmt/scripts/stage-hook.sh` | set by initramfs-tools for its hooks |
| SC2337, `grep -q` under pipefail | `docs/install.sh` | `head -c 4` has written everything before grep can close the pipe; the worst case refuses the install |
| missing-integrity | `index.html`, `login.html` | the icon is a `data:` URI inside the page |
| detect-insecure-websocket | `broom-vnc.cs` | **accepted risk**, see below |
| python37 compatibility (`preadv`, `pwritev`) | `broom-diag.py` | runs on the Python 3 of the Debian / Ubuntu diagnostics golden |
| dynamic urllib use (twice) | `broom-diag.py` | the URL always starts with `http://` and the server's address, so `file://` cannot be reached |

### Accepted risk: the Remote agent's WebSocket is not encrypted

Agent and server authenticate each other and every command is signed (`mgmt/src/agentauth.rs`), so no other host on the
LAN can drive a machine or pose as one. The traffic is **not encrypted**: someone able to capture the LAN can see the
screen and what the admin types into it, passwords included. Fixing it means moving the agent to `wss://`.

## ShellCheck notes turned off for all files (`.shellcheckrc`)

| Code | Count at first scan | What it says | Why it is off |
|---|---|---|---|
| SC2086 | 195 | unquoted variable | style in these scripts, which handle device names and paths they build themselves. **Not reviewed one by one.** |
| SC2231 | 15 | unquoted expansion in a `for` glob | same, **not reviewed one by one** |
| SC1091 | 4 | sourced file not followed | the files exist only on the machine that runs the script |
| SC2012 | 4 | `ls` output is parsed | sizes, counts and `.sha256` names Broom writes itself: no odd characters |
| SC2013 | 2 | `for` over `cat` output | `/proc/cmdline` is meant to be split into words |
| SC1003 | 2 | looks like a botched quote | a literal backslash in a `case` pattern, on purpose |
| SC2015 | 1 | `A && B \|\| C` is not if-else | `die` on any failure is what is wanted |
| SC2016 | 1 | `$` in single quotes | the text is written to the GRUB config as is |
| SC2059 | 1 | variable as `printf` format | the format is built just above with `\` and `%` escaped |
| SC2295 | 1 | pattern not quoted inside `${…}` | a folder Broom names itself |

Turning a code off also hides new cases of it. Remove it from `.shellcheckrc` to review them.

## Semgrep rules excluded in `scan.yml`

| Rule | Count at first scan | Why |
|---|---|---|
| `unsafe-usage` | 44 | asks to audit every `unsafe` block; Broom needs them for system calls. A new one is reviewed in its pull request. |
| `current-exe` | 4 | Broom starts its own binary (service install, daemons, rollback timer); whoever can replace that file is already root |
| `args`, `args-os` | 2 | reading its own command line, no security decision rests on the program path |
| `temp-dir` | 1 | **not reviewed** beyond the rule's general warning (`archive.rs`) |

Vendored code is not scanned: `novnc/`, `*.min.js`, `mgmt/ipxe/`.

## Not scanned: what Semgrep cannot parse

Semgrep skips parts of these files, so **they are not covered by it**: the Bash inside `build.yml`,
`docs/_layouts/default.html` (Liquid tags), `docs/install.sh`, `linux-iscsi-hook.sh`, `stage-hook.sh`, `stage.sh`
(one-line `case` arms), `goldenram.rs` and `winstage/mod.rs` (`&raw`). The shell files are still covered by
ShellCheck, the Rust files by clippy.
