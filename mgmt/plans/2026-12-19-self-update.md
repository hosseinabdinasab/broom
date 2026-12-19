# Self-update Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Settings panel that updates the server from GitHub releases: *Update now*, *Update to tag*, *Auto update* and a one-shot *Schedule*, all through one check → download → verify → install → restart core, and all aware of everything running on the server.

**Architecture:** `activity.rs` (new) tracks client-driven work the server cannot see today (capture / deploy). `update.rs` (new) holds pure helpers (tag, release JSON, SHA256SUMS, runtime detection), the install pipeline, `activity()` (gathers every source) and the background task (auto + schedule). Routes under `/api/update/*`; a panel in `page-system.html`.

**Tech Stack:** Rust (axum, `ureq` already a dependency, `sha2` via `hash::`), vanilla JS + Bootstrap in `static/`.

**Spec:** [mgmt/specs/2026-12-19-self-update-design.md](../specs/2026-12-19-self-update-design.md)

## Global Constraints

- Release tag format `^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ$`; versions compare as plain strings.
- GitHub API root is ONE constant in `update.rs` (`API_ROOT = "https://api.github.com/repos/semi-system/broom"`; the repo moved, so keep it in one place). `ureq`, 15 s timeout.
- Capture/deploy tracker entry expires after **120 s** without a request; `upload-done` removes it at once.
- Schedule: one-shot; when due and busy, retry every **60 s** for up to **1 h**, then drop the schedule and record why. Auto polls GitHub every **1 h**.
- Auto and schedule only ever install `Latest` and never downgrade; only the explicit *Update to tag* may go older.
- Before installing an OLDER release, copy the database to `<db>.before-<tag>`.
- Previous binary is kept as `bootrom-mgmt.prev` (same directory); the swap is an atomic rename inside one directory.
- New routes are owner-only by default (`auth::needs`: any new POST is owner-only; do not add them to a permission list). `GET /api/update/status` stays readable by every signed-in account.
- Never restart by "exiting 0": the unit is `Restart=on-failure`. Restart = `systemctl restart <unit>` or `exec()` of the same path and arguments.
- Tests: `#[cfg(test)] #[path = "../tests/unit/<name>.rs"] mod tests;` at the end of the module, like `pkgmgr.rs`; end-to-end in `tests/api.rs`. Run where the project's tests run (CI `test` job / Linux), command `cargo test <filter>` in `mgmt/`.

## Review Focus

- A typed tag containing `/`, `..`, `?`, whitespace or a newline never reaches a URL (rejected before any request).
- GitHub unreachable / rate-limited (403) / malformed JSON / a release with no `bootrom-mgmt` asset: a readable error on the panel, nothing on disk touched, the server keeps running.
- `SHA256SUMS` without a line for `bootrom-mgmt`, or a truncated / wrong-hash download: refused, `.new` removed, the running binary untouched.
- Activity changes between the dialog and the click: the server re-checks and refuses without `confirm: true`; two `apply` calls at once: the second is refused (one lock).
- The binary's directory is read-only, or the restart fails after the swap: the error says which step failed and that the new binary is already in place.
- `/proc/self/exe` ends in ` (deleted)` after a swap; a schedule in the past; a schedule set while the panel's clock is wrong.

---

### Task 1: Activity tracker for capture and deploy

**Files:**
- Create: `src/activity.rs`, `tests/unit/activity.rs`
- Modify: `src/main.rs` (add `mod activity;`), `src/images.rs` (`upload_start` ~525, `upload_chunk` ~547, `upload_done` ~629), `src/export.rs` (`deploy_map` 192, `deploy_chunk` 213)

**Interfaces:**
- Produces:
  - `pub(crate) struct Entry { pub kind: &'static str, pub ip: String, pub detail: String }`
  - `pub(crate) fn touch(kind: &'static str, ip: &str, detail: &str)` — create/refresh; `kind` is `"capture"` or `"deploy"`.
  - `pub(crate) fn finish(kind: &'static str, ip: &str)` — remove now.
  - `pub(crate) struct Guard` + `pub(crate) fn hold(kind: &'static str, ip: &str, detail: &str) -> Guard` — in-flight request: counts as active until dropped, and refreshes the entry on drop.
  - `pub(crate) fn list() -> Vec<Entry>` — live entries (not expired, or held).
  - `fn list_at(now: Instant) -> Vec<Entry>` (private, the clock injectable for tests) and `const TTL: Duration = Duration::from_secs(120)`.

- [ ] **Step 1: Write failing tests** in `tests/unit/activity.rs`: `touch_then_list_shows_entry`; `entry_expires_after_ttl` (`list_at(now + TTL + 1s)` is empty); `finish_removes_at_once`; `held_entry_never_expires_while_guard_lives` (`list_at(now + 10*TTL)` still lists it; after `drop(guard)` it expires TTL later); `same_kind_and_ip_is_one_entry`.
- [ ] **Step 2:** Run `cargo test activity` → FAIL (module missing).
- [ ] **Step 3:** Implement `activity.rs` as a `static Mutex<HashMap<(kind, ip), State{detail, last: Instant, held: usize}>>` (parking_lot, as elsewhere).
- [ ] **Step 4:** Run `cargo test activity` → PASS.
- [ ] **Step 5:** Wire the handlers (client IP from the request's `ConnectInfo`, as the neighbouring handlers get it): `upload_start`/`upload_chunk` → `touch("capture", ip, image)`; `upload_done` → `finish("capture", ip)`; `deploy_map` → `touch("deploy", ...)`; `deploy_chunk` → `let _g = hold("deploy", ...)` for the whole body stream. Extend `tests/unit/images.rs` or `tests/capture.rs` with one assertion that a chunk request makes `activity::list()` non-empty.
- [ ] **Step 6:** Run `cargo test capture activity images` → PASS. Commit: `git add src/activity.rs src/main.rs src/images.rs src/export.rs tests/unit && git commit -m "feat(activity): the server sees a PC mid-capture or deploy"`.

### Task 2: Pure update helpers

**Files:**
- Create: `src/update.rs`, `tests/unit/update.rs`
- Modify: `src/main.rs` (add `mod update;`)

**Interfaces:**
- Produces (all in `update.rs`):
  - `pub(crate) fn valid_tag(s: &str) -> bool`
  - `pub(crate) struct Release { pub tag: String, pub bin_url: String, pub sums_url: String }`
  - `pub(crate) fn parse_release(json: &str) -> Result<Release, String>` — reads `tag_name` and the assets named `bootrom-mgmt` and `SHA256SUMS` (`browser_download_url`); a missing one → `Err` naming it.
  - `pub(crate) fn sum_for(sums: &str, file: &str) -> Option<String>` — the lowercase hex of `file`'s line (`<hex>  <name>` or `<hex> *<name>`).
  - `pub(crate) fn is_elf(head: &[u8]) -> bool`
  - `pub(crate) enum Target { Latest, Tag(String) }`
  - `pub(crate) enum Step { UpToDate, Install, Downgrade }` and `pub(crate) fn decide(current: &str, target: &Target, found: &str) -> Step` — `Latest`: found > current → `Install`, else `UpToDate`; `Tag`: equal → `UpToDate`, greater → `Install`, smaller → `Downgrade`.
  - `pub(crate) enum Runtime { Service(String), Manual }` and `pub(crate) fn detect_runtime(cgroup: &str, invocation_id: bool, exec_start: Option<&str>, exe: &str) -> Runtime` — `Service(unit)` only when the cgroup names a `*.service`, `invocation_id` is true and `exec_start` (the unit's `ExecStart` text) contains `exe`; otherwise `Manual`.
  - `pub(crate) fn clean_exe(path: &str) -> String` — strips a trailing ` (deleted)`.
  - `pub(crate) fn api_url(t: &Target) -> String` — `API_ROOT` + `/releases/latest` or `/releases/tags/<tag>` (panics on an invalid tag: callers validate first).

- [ ] **Step 1: Write failing tests** (names → key assertions):
  - `tag_validation`: accepts `2026-12-13T00-51-49Z`; rejects `""`, `../x`, `2026-12-13T00-51-49Z/..`, `2026-12-13T00:51:49Z`, `2026-12-13T00-51-49Z\n`, `2026-12-13T00-51-49Z?x=1`, `latest`.
  - `release_json_is_read`: a trimmed GitHub payload with the two assets → tag + both URLs; payload without `SHA256SUMS` → `Err` containing `SHA256SUMS`; invalid JSON → `Err`.
  - `sums_line`: both separators, uppercase hex lowered, other file names ignored, absent → `None`.
  - `elf_magic`: `\x7fELF..` true; `MZ..`, `<html>`, empty false.
  - `decide_table`: the 6 cases above plus `Latest` with an older found tag → `UpToDate`.
  - `runtime_detection`: cgroup `0::/system.slice/bootrom-mgmt.service` + invocation + matching ExecStart → `Service("bootrom-mgmt.service")`; same cgroup but ExecStart of another path → `Manual`; no invocation id → `Manual`; a `user.slice` session cgroup → `Manual`.
  - `exe_deleted_suffix`: `clean_exe("/opt/b/bootrom-mgmt (deleted)") == "/opt/b/bootrom-mgmt"`.
- [ ] **Step 2:** Run `cargo test update` → FAIL.
- [ ] **Step 3:** Implement the signatures above (`serde_json::Value` for the release JSON; no regex crate: check the tag by character positions).
- [ ] **Step 4:** Run `cargo test update` → PASS.
- [ ] **Step 5:** Commit: `git add src/update.rs src/main.rs tests/unit/update.rs && git commit -m "feat(update): tag, release, checksum and runtime helpers"`.

### Task 3: Everything-running list

**Files:**
- Modify: `src/update.rs`, `src/iscsid/conn.rs` (next to `ACTIVE`, line ~180), `src/diag.rs`, `src/pkgmgr.rs`, `src/bench.rs`, `src/conncap.rs`, `tests/unit/update.rs`

**Interfaces:**
- Consumes: `activity::list()` (Task 1); `onboard::running(&SharedState) -> Option<String>`; `vmmaint::running(&SharedState) -> Option<String>`; `SharedState::jobs` entries starting with `⏳`.
- Produces:
  - `iscsid::conn::session_ips() -> Vec<String>` (one per logged-in session, from `ACTIVE`).
  - `diag::active_count() -> usize`, `pkgmgr::running() -> bool`, `bench::running(&SharedState) -> bool` (small read-only accessors; reuse existing state, add no new state).
  - `pub(crate) struct Busy { pub kind: String, pub detail: String, pub count: usize }` (`serde::Serialize`) and `pub(crate) fn activity(st: &SharedState) -> Vec<Busy>` — empty = idle. Kinds: `iscsi`, `capture`, `deploy`, `image-job`, `add-hardware`, `maintenance-vm`, `diagnostics`, `packages`, `benchmark`, `downloads`.
  - `pub(crate) fn collect(src: Sources) -> Vec<Busy>` where `Sources` is a plain struct of the raw values (iSCSI IPs, activity entries, job statuses, options, counts, open web connections): `activity` fills it from the real modules, tests fill it by hand.
  - `downloads` = open web connections beyond the admin's own: builder checks `conncap::Caps::open()` (it is behind `#[cfg(test)]` at conncap.rs:95: make a non-test accessor) and subtracts nothing but reports the raw count only when > 0 and clients (not the admin's session) hold them; if that cannot be told apart reliably, drop `downloads` and say so in the commit message.

- [ ] **Step 1: Write failing tests** for `collect`: `idle_is_empty`; `iscsi_groups_ips` (3 sessions from 2 IPs → one `Busy{kind:"iscsi", count:3}` whose detail lists both IPs once); `each_source_has_its_kind` (one fixture with every source set → the 9 kinds in a stable order); `finished_image_jobs_do_not_count` (`"✅ done"`, `"❌ failed"` ignored, `"⏳ publishing"` counts with the image name in the detail).
- [ ] **Step 2:** `cargo test update` → FAIL.
- [ ] **Step 3:** Add the accessors and `collect`/`activity`.
- [ ] **Step 4:** `cargo test update` → PASS.
- [ ] **Step 5:** Commit: `git commit -am "feat(update): one list of everything running on the server"`.

### Task 4: Install pipeline (download, verify, swap, restart)

**Files:**
- Modify: `src/update.rs`, `tests/unit/update.rs`

**Interfaces:**
- Consumes: `winstage::download(url: &str, dest: &Path, max: u64) -> Result<(), String>` (stage.rs:349), `hash::file_hash(&str) -> Option<String>`, Task 2 helpers.
- Produces:
  - `pub(crate) struct Env { pub exe: PathBuf, pub db: PathBuf, pub runtime: Runtime }` and `pub(crate) fn current_env() -> Result<Env, String>` (reads `/proc/self/exe` → `clean_exe`, `crate::home()` for the database, `/proc/self/cgroup`, `INVOCATION_ID`, `systemctl show -p ExecStart <unit>`).
  - `pub(crate) trait Restarter { fn restart(&self, env: &Env) -> Result<(), String>; }` with `RealRestarter` (`Service(u)` → `systemctl restart u`; `Manual` → `std::os::unix::process::CommandExt::exec` of `env.exe` with `std::env::args().skip(1)`, same working directory) — the trait exists only so tests can fake the restart.
  - `pub(crate) fn fetch_release(t: &Target) -> Result<Release, String>` (validates a `Tag` first, then `ureq` GET `api_url`, `User-Agent: broom-update`).
  - `pub(crate) fn install(env: &Env, rel: &Release, step: &Step, r: &dyn Restarter) -> Result<(), String>` — in order: dir writable (create `bootrom-mgmt.new` probe → clear error before downloading anything); download bin to `<exe>.new` (max 256 MiB) and `SHA256SUMS`; sha256 equals `sum_for`; first bytes `is_elf`; copy mode bits of the current exe; `Downgrade` → copy the database to `<db>.before-<tag>`; rename exe → `<exe>.prev`, `.new` → exe; then `r.restart`. Any failure before the rename removes `.new` and leaves the exe untouched; a failure in `restart` returns `Err("installed <tag>, but the restart failed: …")`.

- [ ] **Step 1: Write failing tests** with a throwaway directory and a tiny in-test HTTP server (std `TcpListener` thread serving fixed bytes) and a recording fake `Restarter`:
  - `good_release_is_installed`: new bytes (ELF magic + payload) at the exe path, old bytes at `.prev`, no `.new`, restarter called once.
  - `wrong_hash_is_refused`: exe unchanged, no `.new`, restarter not called.
  - `missing_sums_line_is_refused`; `not_elf_is_refused`; `read_only_dir_fails_before_download` (assert the server received zero requests).
  - `downgrade_backs_up_db`: `<db>.before-<tag>` exists with the old content; an `Install` step makes no backup.
  - `restart_failure_keeps_new_binary_and_says_so`: exe is the new bytes, `Err` text contains `restart failed`.
- [ ] **Step 2:** `cargo test update::` → FAIL.
- [ ] **Step 3:** Implement. Atomic swap = `std::fs::rename` twice inside one directory; restore `.prev` → exe if the second rename fails.
- [ ] **Step 4:** `cargo test update` → PASS.
- [ ] **Step 5:** Commit: `git commit -am "feat(update): download, verify, swap and restart"`.

### Task 4b: Start-up guard (self-healing rollback)

**Files:**
- Modify: `src/update.rs`, `src/main.rs` (first statement of `main`: `update::guard_on_start()`), `tests/unit/update.rs`

**Interfaces:**
- Consumes: `Env`, `Restarter` (Task 4).
- Produces:
  - `pub(crate) struct Pending { pub from: String, pub to: String, pub starts: u32 }` (serde) and `pub(crate) fn pending_path(exe: &Path) -> PathBuf` (`<exe>.pending`), `result_path(exe)` (`<exe>.update-result.json`).
  - `pub(crate) enum Boot { Clean, Proving, RolledBack }` and `pub(crate) fn on_start(env: &Env, r: &dyn Restarter, log_tail: &dyn Fn() -> String) -> Boot` — the logic above, testable; `guard_on_start()` calls it with the real env/restarter and a `journalctl -u <unit> -n 80 --no-pager` tail (Manual: a fixed text saying there is no journal).
  - `pub(crate) const PROVE_AFTER: Duration = Duration::from_secs(60)` and `pub(crate) fn prove(env: &Env)` (deletes the marker, writes `{ok:true,...}`), spawned by `main` when `on_start` returned `Proving`.
  - `install` (Task 4) writes the marker `{from: VERSION, to: tag, starts: 0}` right before `r.restart`, and removes it if `restart` returns an error in a Manual run (the old process is still alive: roll back at once via the same swap).

- [ ] **Step 1: Write failing tests** (tempdir, fake `Restarter`, fake log tail): `no_marker_is_clean`; `first_start_marks_proving` (marker `starts == 1` afterwards, exe untouched); `second_start_rolls_back` (exe is the old bytes, `.failed` holds the new, marker gone, restarter called once, result JSON has `ok:false`, the tag and the log tail); `prove_clears_marker_and_records_success`; `rollback_without_prev_reports_instead_of_panicking` (marker present, no `.prev` → result says so, exe untouched, no restart).
- [ ] **Step 2:** `cargo test update::` → FAIL.
- [ ] **Step 3:** Implement. Rollback = the same two renames as the swap, reversed.
- [ ] **Step 4:** `cargo test update` → PASS. **Step 5:** commit `feat(update): a start-up guard rolls a broken update back`.

### Task 5: State, API routes, auto and schedule

**Files:**
- Modify: `src/update.rs`, `src/main.rs` (`.merge(update::routes())`, spawn `update::background(st.clone())` next to the other background tasks), `tests/api.rs`, `tests/unit/update.rs`

**Interfaces:**
- Consumes: everything above; `st.db.get_config/set_config(key, default)`.
- Produces:
  - Config keys `update_auto` (`"1"`/`"0"`, default `"0"`), `update_at` (unix seconds or `""`), `update_last` (JSON `{when, tag, ok, msg}`).
  - `pub fn routes() -> Router<SharedState>`:
    - `GET /api/update/status` → `{version, result (the contents of `<exe>.update-result.json` or null), runtime: {kind:"service"|"manual", unit?, exe}, latest: {tag, newer}|null, auto, at, last, activity: Busy[]}`.
    - `POST /api/update/check` → fetches Latest now, same shape's `latest`.
    - `POST /api/update/apply` `{tag?: string, confirm?: bool}` → `409 {activity}` when `activity()` is non-empty (or the step is a Downgrade) and `confirm` is not true; otherwise runs `install` under a global lock (`423` if one is running) and answers `{ok, msg}` before the restart takes effect (the restart runs after the response is flushed: spawn it ~500 ms later).
    - `POST /api/update/settings` `{auto?: bool, at?: number|null}` → rejects `at` in the past.
  - `pub(crate) async fn background(st: SharedState)` — a loop: every 60 s, `tick(&st, now, &mut state)`; GitHub is asked at most once per hour; `tick` is a plain function so tests call it with fake `now`, fake release and fake restarter.
  - `pub(crate) fn schedule_outcome(at: u64, now: u64, busy: bool) -> Sched` with `Sched::{NotYet, Run, Wait, GiveUp}` (`Wait` while busy within 1 h after `at`, `GiveUp` after).
- [ ] **Step 1: Write failing tests**: `schedule_outcome_table` (before `at` → `NotYet`; at/after and idle → `Run`; busy within 3600 s → `Wait`; busy at `at+3600` → `GiveUp`); `auto_runs_only_when_idle_and_newer` (idle+newer → install called once; busy → not called; same tag → not called; auto off → not called); `auto_never_downgrades`; in `tests/api.rs`: `update_api_contract` — status works for a staff account, `apply`/`settings`/`check` are 403 for staff, `apply` with `{"tag":"../x"}` is 400, `settings` with `at` in the past is 400, `apply` with a fake busy state is 409 without `confirm` (use the test server's capture activity: `activity::touch` through a chunk request).
- [ ] **Step 2:** `cargo test update` → FAIL.
- [ ] **Step 3:** Implement. The API root and the restarter are injectable (`API_ROOT` overridable by env `BROOM_UPDATE_API` only in `cfg(test)` / the test server) so `tests/api.rs` never reaches the internet.
- [ ] **Step 4:** `cargo test update` and `cargo test --test api update` → PASS.
- [ ] **Step 5:** Commit: `git commit -am "feat(update): status, apply, auto update and schedule"`.

### Task 6: Settings panel

**Files:**
- Modify: `static/page-system.html` (new `<section>` block before `</section>` at the end), `static/app.js` (handlers named like the existing `data-click`/`data-change` ones: `updCheck`, `updApply`, `updApplyTag`, `updAuto`, `updSchedule`, `updClear`), `static/index.html` only if a new asset list needs it (check `assets.rs` NAMES: no new file is added)

**Interfaces:**
- Consumes: the Task 5 routes.
- Produces: panel "Update" with — running version; "running as service `<unit>`" or "running by hand from `<exe>`"; latest tag + *Check now*; live activity list (re-polled every 5 s while the system page is open); *Update now*; a tag field + *Update to tag*; *Auto update* switch; a `datetime-local` + *Schedule* / *Cancel*; last result line.
- [ ] **Step 1:** Add markup in the page's existing style (Bootstrap classes as in the TLS block, `msg` spans for results).
- [ ] **Step 2:** `apply` flow in `app.js`: POST without `confirm`; on `409` show the existing confirm dialog helper (grep `confirm(`/the modal helper used by other pages) with the activity list (and the downgrade warning including the database caveat); on OK POST again with `confirm: true`; after success show "restarting…" and poll `/api/auth/status` until the server is back, then reload.
- [ ] **Step 3:** Manual check against a running dev server (`build.sh --dev`/the project's run recipe): idle → update runs; with a fake capture entry → dialog lists it; invalid tag shows the 400 text; schedule in the past is refused.
- [ ] **Step 4:** Commit: `git commit -am "feat(update): Update panel on the System page"`.

### Task 7: Docs and whole-feature check

**Files:**
- Modify: `README.md` (the Quick start "To upgrade" sentence and a short *Updating* section: panel, the three modes, what counts as busy, downgrade caveat, the trust note about `SHA256SUMS` vs `gh attestation verify`)

- [ ] **Step 1:** Write the README section (English, like the rest) and remove the manual-only wording.
- [ ] **Step 2:** Run `cargo test` for the whole crate and `cargo clippy --all-targets` (project CI settings) → no new failures or warnings.
- [ ] **Step 3:** Commit: `git commit -am "docs: updating from the web page"`; push the branch and open a PR without any assistant attribution lines.

---

## Self-review

- **Spec coverage:** manual / auto / schedule / tag → Tasks 4–6; activity incl. capture & deploy → Tasks 1, 3; service vs manual runtime → Tasks 2, 4; downgrade db backup → Task 4; owner-only + re-check → Task 5; panel and dialog → Task 6; README → Task 7. The spec's "downloads via conncap" is conditional in Task 3 by design.
- **Types:** `Target`, `Step`, `Release`, `Runtime`, `Env`, `Restarter`, `Busy` are defined once (Tasks 2–4) and used by name later.
- **Proportion:** signatures and test names only; bodies are left to the implementer.
