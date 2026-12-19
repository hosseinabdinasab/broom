# Self-update (manual, automatic, scheduled) — design

Status: draft, waiting for approval. Nothing is built.

## Intent

An admin should upgrade Broom from its web page instead of SSH + the README's "stop, replace, start" steps. Three ways to
trigger it — a button, an automatic mode, a scheduled time — all through ONE code path that finds, verifies and installs
a release.

## Goals

- Settings → **Update** panel: running version, latest release on GitHub, *Check now*, *Update now*, *Auto update* on/off,
  *Schedule* (one date/time), and the last result.
- Version comparison by release tag (timestamp, `2026-12-13T00-51-49Z`): a string compare is enough.
- **Everything running on the server counts, not only iSCSI** — see "Activity" below: iSCSI sessions, capture, deploy,
  image jobs, Add hardware, the maintenance VM, diagnostics, package jobs, benchmark. The panel lists them live
  ("12 iSCSI sessions · 1 capture from 10.0.0.15 · publish of win11"), with client IPs.
  - *Update now* with anything running → confirmation dialog listing exactly those activities ("updating restarts the
    server and cuts them off"); the sysadmin decides.
  - *Auto update* acts only when nothing at all is running.
  - *Schedule* acts at its time under the same rule as auto (see "My calls").
- **Detect how the server runs** and update that, wherever it is:
  - under systemd: find the unit name, replace the binary the unit starts, `systemctl restart <unit>`;
  - run by hand: replace the binary at its own path (`/proc/self/exe`), then restart by re-executing the same path and
    arguments.
- **Update to a tag**: the admin types a release tag (e.g. `2026-12-13T00-40-17Z`) and the server installs exactly that
  release, newer or older. It is manual only, goes through the same busy dialog, and also works as the way back to a
  previous release.
- One shared core: check → download → verify → install → restart. The three triggers only decide *when* to call it.

## Non-goals / anti-goals

- No rollback automation; the previous binary is kept as `bootrom-mgmt.prev` for a manual rollback.
- Never restart silently while PCs are connected in auto/scheduled mode — a restart drops the diskless PCs' disks.
- Auto and schedule never downgrade and never take anything but the latest release; no pre-releases, no channels.
  (Going to an older or specific tag is only the explicit *Update to tag* action below.)
- Not a substitute for `gh attestation verify` (see Constraints).

## Constraints

- The service is `Restart=on-failure` ([setup.rs:48](../src/setup.rs#L48)): a clean exit 0 would not bring it back, so
  the restart must be explicit (systemctl / re-exec), never "just exit".
- Trust: `SHA256SUMS` comes from the same release as the binary, so it proves the download is whole, not who built it.
  Real trust = TLS to GitHub + control of the repository. Attestation is not verified in process (documented, not hidden).
- The binary pins its bundles (`broom-assets.zip`, `broom-stage.tar.gz`) by sha256: replacing the binary alone is
  enough; the new one fetches its own bundles on its first start.
- The repository moved (`morningstar-sudo/broom` in the docs, `semi-system/broom` as the git remote): the API URL is a
  constant (one place to change); GitHub redirects renamed repositories.
- The release binary is static musl; the update is only fetched for it.

## Approaches considered

| | Restart | Verdict |
|---|---|---|
| A. exit non-zero, let systemd restart | no extra privilege; but logs say "failed", and needs the unit | rejected |
| B. `systemctl restart <unit>` | explicit and clean; needs the unit name; no systemd → cannot | **chosen**, plus re-exec when there is no unit |
| C. external updater script | survives anything, a second moving part | rejected: overkill |

## Design

New module `update.rs`; routes under `/api/update/*` (status, check, apply, settings, schedule); panel in the system
settings page; state in `get_config`/`set_config` (`update_auto`, `update_at`, `update_last`).

**Core (`update::run(target)`, target = `Latest` | `Tag(t)`):**
1. `GET https://api.github.com/repos/<owner>/broom/releases/latest` — or `.../releases/tags/<t>` for a tag
   (`ureq`, 15 s timeout) → `tag_name` + asset URLs. A typed tag is checked against
   `^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ$` BEFORE it goes into any URL (no path or query injection); a tag with no release
   or without `bootrom-mgmt` among its assets → a clear error, nothing touched.
2. `Latest`: newer than `VERSION` (string compare of the tags)? If not: stop, nothing is touched. `Tag(t)`: the same tag
   as now → "already running it"; older than now → a **downgrade**: the dialog says so and asks to confirm.
3. Download `bootrom-mgmt` and `SHA256SUMS` next to the binary (`bootrom-mgmt.new`, reusing `winstage::download`); the
   sha256 of the file must equal its line in `SHA256SUMS`; the file must be an ELF executable; `chmod` like the current
   one.
4. Rename current → `bootrom-mgmt.prev`, `.new` → current (same directory, atomic rename).
5. Restart: unit found → `systemctl restart <unit>`; none → `exec()` of the new binary with the same arguments.
   On failure to restart, say so on the panel (the binary is already replaced: the next start runs it).

**Where it runs (`update::install()`):**
- Binary path = `readlink /proc/self/exe` with a trailing ` (deleted)` removed.
- Unit = the `*.service` in `/proc/self/cgroup` (e.g. `bootrom-mgmt.service`); verified with
  `systemctl show -p ExecStart <unit>` that it starts this same path. `$INVOCATION_ID` unset → manual run.
- The panel shows both: "running as service `bootrom-mgmt.service`" or "running by hand from `/opt/bootrom/bootrom-mgmt`".

**Activity (`update::activity()` → list of `{kind, detail, count}`; empty = idle).** One function gathers every source,
so the panel, the dialog, auto and schedule all agree:

| Source | Where it is read from |
|---|---|
| iSCSI sessions (count + client IPs) | `iscsid::conn::ACTIVE` (new read-only accessor) |
| Image jobs: publish, snapshot, export, rollback | `st.jobs` entries starting with `⏳` ([main.rs:390](../src/main.rs#L390)) |
| Add hardware job | `onboard::running` |
| Maintenance VM | `vmmaint::running` |
| Diagnostics runs | `diag` runs with state waiting/running |
| Package-manager job | `pkgmgr::JOB` with state `running` |
| Benchmark | `bench` job entry |
| **Capture / deploy (client → server)** | **new, see below** |
| Clients downloading a golden / the stage | in-flight connections (`conncap` held slots), builder to confirm it exposes a count |

**Capture and deploy have no server-side record today.** They run on the client and reach the server only as HTTPS
requests (`/api/images/upload-start|upload-chunk|upload-done`, `deploy-map|deploy-chunk`, see `capture.rs`). A small
`activity` tracker (new) is touched by those handlers: an entry (kind, client IP, image) is refreshed on each request and
expires after 120 s without one, and a request still streaming holds an in-flight guard (a long `deploy-chunk` must not
look idle). `upload-done` removes the entry at once. This makes a PC mid-capture/deploy visible, also between two chunks.

A restart in the middle of any of these corrupts or loses work, which is why they all count.

**Triggers:** *Update now* (owner; dialog when busy; the dialog repeats the count at confirm time, server re-checks).
*Auto*: a background task polls GitHub hourly, applies a newer release only when `activity()` is empty. *Schedule*: one
`update_at`; when it is due it applies under the same rule, retrying every minute for up to 1 h, then drops the schedule
and records "skipped: the server was still busy" (with the list).

## Open risk: downgrade and the database

An older binary may not understand a database a newer one already migrated (the project drops old upgrade paths, so
schemas do move forward). Before replacing the binary with an OLDER release, the core copies the database next to it
(`<db>.before-<tag>`), so a failed downgrade can be undone by hand. Whether the older binary opens the newer schema is
not something this feature can guarantee; the confirm dialog for a downgrade says so. (Builder: check how `db/` handles
a schema newer than the binary.)

## My calls (not discussed — correct me)

- *Update to tag* accepts only this repository's releases and the timestamp tag format; no free-form refs.

- Restart by `systemctl` (B) with re-exec for manual runs.
- Schedule is **one-shot**, and at its time it does NOT override connected PCs (same rule as auto, 1 h of retries).
- "Busy" is the whole Activity list above (decided with you: every background process, not only iSCSI). The 120 s
  expiry of a capture/deploy entry is my number.
- Only the owner role may update; no new permission.
- A server started by hand (outside systemd) is a first-class case: manual, auto and schedule all work on it, the same
  as under a service. The only difference is the restart step (re-exec instead of `systemctl`).
- Poll hourly (GitHub's unauthenticated limit is 60/h per IP).
- The spec lives in `mgmt/specs/`, not `docs/` (that folder is the published website).

## Left to the builder

Exact wording of the panel and dialog; test seams (fake release server for `update::run`, injectable busy check);
integration into `tests/api.rs`; README "To upgrade" section.

## Start-up guard: a broken update heals itself (added at the sysadmin's request)

Before the restart, the updater writes a marker `<exe>.pending` (`{from, to, starts: 0}`). The very first thing `main` does
is `update::guard_on_start()`:

- no marker → nothing; marker with `starts == 0` → set `starts = 1`, go on, and after **60 s** of uptime delete the marker
  and record success (the new binary has proved itself);
- marker with `starts >= 1` (the previous start never got to delete it: it crashed, panicked or was killed inside the
  60 s) → **roll back**: keep the failed binary as `<exe>.failed`, move `<exe>.prev` back to `<exe>`, write
  `<exe>.update-result.json` (`{ok: false, tag, when, reason, log}` with the journal tail for a service, or what the guard
  saw for a manual run), delete the marker and restart into the old binary.
- The panel reads `update-result.json`: "update to <tag> failed and was rolled back" with the log; the sysadmin dismisses it.

Why in the binary and not a systemd wrapper / `ExecStartPre`: it also covers servers started by hand, and it does not
need the unit file of an existing install rewritten. What it does NOT cover: a binary that cannot even exec (the ELF check
and sha256 make that unlikely) and a downgrade to a release that has no guard. If `exec()` itself fails in a manual run the
updater rolls back at once, in the old process.
