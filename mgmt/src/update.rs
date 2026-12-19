// update.rs — the server updates itself from GitHub releases (Settings → Update): the manual button, an update to a
// typed tag, the automatic mode and a one-shot schedule, all through one pipeline: find the release, download the
// binary, check it against the release's SHA256SUMS, swap it in, restart. Design: mgmt/specs/2026-12-19-self-update-design.md.
// Trust: SHA256SUMS comes from the same release as the binary, so it proves the download is whole, not who built it
// (`gh attestation verify` does that; see README).

use serde::{Deserialize, Serialize};

/// The releases of this repository (the repository moved once: the one place to change).
pub(crate) const API_ROOT: &str = "https://api.github.com/repos/semi-system/broom";

/// A release tag is the push time in UTC: 2026-12-13T00-51-49Z (":" is not allowed in a git tag). Checked before a typed
/// tag goes anywhere near a URL.
pub(crate) fn valid_tag(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 | 13 | 16 => *c == b'-',
            10 => *c == b'T',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        })
        && b[4] == b'-'
}

/// What a release gives the updater.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Release {
    pub tag: String,
    pub bin_url: String,
    pub sums_url: String,
}

/// The GitHub API's answer for a release → its tag and the URLs of `bootrom-mgmt` and `SHA256SUMS`.
pub(crate) fn parse_release(json: &str) -> Result<Release, String> {
    let v: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("GitHub's answer is not JSON: {e}"))?;
    let tag = v["tag_name"].as_str().unwrap_or_default();
    if !valid_tag(tag) {
        return Err(format!("the release has an unexpected tag {tag:?}"));
    }
    let asset = |name: &str| {
        v["assets"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|a| a["name"].as_str() == Some(name))
            .and_then(|a| a["browser_download_url"].as_str())
            .map(str::to_string)
            .ok_or_else(|| format!("release {tag} has no {name} file"))
    };
    Ok(Release {
        tag: tag.to_string(),
        bin_url: asset("bootrom-mgmt")?,
        sums_url: asset("SHA256SUMS")?,
    })
}

/// The sha256 (lowercase hex) that `sums` (a SHA256SUMS file) lists for `file`.
pub(crate) fn sum_for(sums: &str, file: &str) -> Option<String> {
    sums.lines().find_map(|l| {
        let (hex, name) = l.split_once(char::is_whitespace)?;
        let name = name.trim_start().trim_start_matches('*');
        (name == file && hex.len() == 64 && hex.bytes().all(|c| c.is_ascii_hexdigit()))
            .then(|| hex.to_ascii_lowercase())
    })
}

pub(crate) fn is_elf(head: &[u8]) -> bool {
    head.starts_with(b"\x7fELF")
}

/// What to install.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Target {
    Latest,
    Tag(String),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Step {
    UpToDate,
    Install,
    /// An older release than the running one (only by a typed tag).
    Downgrade,
}

/// `current` = the running version, `found` = the tag of the release the target resolved to. Tags are timestamps, so
/// a string compare orders them.
pub(crate) fn decide(current: &str, target: &Target, found: &str) -> Step {
    match target {
        Target::Latest if found > current => Step::Install,
        Target::Latest => Step::UpToDate,
        Target::Tag(_) if found == current => Step::UpToDate,
        Target::Tag(_) if found > current => Step::Install,
        Target::Tag(_) => Step::Downgrade,
    }
}

/// How this server was started.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", content = "unit", rename_all = "lowercase")]
pub(crate) enum Runtime {
    /// A systemd service (its unit name): restarted with `systemctl restart`.
    Service(String),
    /// Started by hand: restarted by running the same binary again with the same arguments.
    Manual,
}

/// The `*.service` a /proc/self/cgroup names (cgroup v2 `0::/system.slice/x.service`, v1 `1:name=systemd:/…`).
pub(crate) fn unit_in(cgroup: &str) -> Option<String> {
    cgroup.lines().find_map(|l| {
        let path = l.rsplit(':').next()?;
        let last = path.rsplit('/').next()?;
        last.ends_with(".service").then(|| last.to_string())
    })
}

/// `cgroup` = /proc/self/cgroup, `invocation_id` = systemd set INVOCATION_ID, `exec_start` = what
/// `systemctl show -p ExecStart <unit>` says, `exe` = the running binary. A service only when all of it agrees: the
/// unit really starts this very file.
pub(crate) fn detect_runtime(
    cgroup: &str,
    invocation_id: bool,
    exec_start: Option<&str>,
    exe: &str,
) -> Runtime {
    match (unit_in(cgroup), invocation_id, exec_start) {
        (Some(u), true, Some(es)) if es.contains(exe) => Runtime::Service(u),
        _ => Runtime::Manual,
    }
}

/// /proc/self/exe reads "<path> (deleted)" once the file was replaced under the running process.
pub(crate) fn clean_exe(path: &str) -> String {
    path.strip_suffix(" (deleted)").unwrap_or(path).to_string()
}

/// The API root: BROOM_UPDATE_API (set by whoever starts the server: the tests, a mirror) or GitHub.
fn api_root() -> String {
    std::env::var("BROOM_UPDATE_API").unwrap_or_else(|_| API_ROOT.to_string())
}

/// GitHub's address for the latest release, or for one tag (a `Tag` is validated by the caller first).
pub(crate) fn api_url(t: &Target) -> String {
    match t {
        Target::Latest => format!("{}/releases/latest", api_root()),
        Target::Tag(tag) => {
            assert!(valid_tag(tag), "tag validated before it reaches a URL");
            format!("{}/releases/tags/{tag}", api_root())
        }
    }
}

// ---------- what is running on the server ----------

/// One kind of thing a restart would cut off.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct Busy {
    pub kind: String,
    /// Who / what, for the page ("10.0.0.5, 10.0.0.6" · "win11").
    pub detail: String,
    pub count: usize,
}

/// The raw values `activity` reads from the modules; the tests fill it by hand.
pub(crate) struct Sources {
    /// The client IP of each logged-in iSCSI session.
    pub iscsi: Vec<String>,
    /// Uploads (Capture, web upload) and Deploys a client is in the middle of (activity.rs).
    pub transfers: Vec<crate::activity::Entry>,
    /// (name, status) of the image jobs; a running one starts with "⏳".
    pub jobs: Vec<(String, String)>,
    pub add_hardware: Option<String>,
    pub maintenance_vm: Option<String>,
    pub diagnostics: usize,
    pub packages: bool,
}

fn join_unique(items: impl IntoIterator<Item = String>) -> String {
    let mut seen = std::collections::BTreeSet::new();
    items
        .into_iter()
        .filter(|s| seen.insert(s.clone()))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Everything in `s` that is going on, in a fixed order; empty = the server is idle.
pub(crate) fn collect(s: Sources) -> Vec<Busy> {
    let mut v = Vec::new();
    let mut add = |kind: &str, detail: String, count: usize| {
        if count > 0 {
            v.push(Busy {
                kind: kind.into(),
                detail,
                count,
            });
        }
    };
    add(
        "iscsi",
        join_unique(
            s.iscsi
                .iter()
                .cloned()
                .collect::<std::collections::BTreeSet<_>>(),
        ),
        s.iscsi.len(),
    );
    for kind in ["upload", "deploy"] {
        let of: Vec<_> = s.transfers.iter().filter(|e| e.kind == kind).collect();
        add(
            kind,
            join_unique(of.iter().map(|e| format!("{} ({})", e.ip, e.detail))),
            of.len(),
        );
    }
    let running = |name: &str, st: &str| st.starts_with('⏳') && !name.is_empty();
    let bench: Vec<_> = s
        .jobs
        .iter()
        .filter(|(n, st)| n == crate::bench::JOB && running(n, st))
        .collect();
    let jobs: Vec<_> = s
        .jobs
        .iter()
        .filter(|(n, st)| n != crate::bench::JOB && running(n, st))
        .collect();
    add(
        "image-job",
        join_unique(jobs.iter().map(|(n, _)| n.clone())),
        jobs.len(),
    );
    add("benchmark", String::new(), bench.len());
    add(
        "add-hardware",
        s.add_hardware.clone().unwrap_or_default(),
        s.add_hardware.is_some() as usize,
    );
    add(
        "maintenance-vm",
        s.maintenance_vm.clone().unwrap_or_default(),
        s.maintenance_vm.is_some() as usize,
    );
    add("diagnostics", String::new(), s.diagnostics);
    add("packages", String::new(), s.packages as usize);
    v
}

/// What is running on this server right now.
pub(crate) fn activity(st: &crate::SharedState) -> Vec<Busy> {
    collect(Sources {
        // The daemon is its own process: its answer lists the client IPs holding a logged-in session (None = no daemon).
        iscsi: crate::iscsi::stats()
            .map(|r| {
                r.peers
                    .into_iter()
                    .filter(|p| p.connected)
                    .map(|p| p.ip)
                    .collect()
            })
            .unwrap_or_default(),
        transfers: crate::activity::list(),
        jobs: st
            .jobs
            .lock()
            .iter()
            .map(|(n, s)| (n.clone(), s.clone()))
            .collect(),
        add_hardware: crate::onboard::running(st),
        maintenance_vm: crate::vmmaint::running(st),
        diagnostics: crate::diag::active_count(),
        packages: crate::pkgmgr::running(),
    })
}

// ---------- install ----------

use std::path::{Path, PathBuf};

/// The release binary is a few tens of MB; this only stops a runaway download.
const BIN_MAX: u64 = 256 << 20;

/// Where the running server lives and how it was started.
#[derive(Debug, Clone)]
pub(crate) struct Env {
    pub exe: PathBuf,
    /// The SQLite database (copied before a downgrade).
    pub db: PathBuf,
    pub runtime: Runtime,
}

/// How the server restarts itself; a trait so the tests do not restart the test process.
pub(crate) trait Restarter {
    fn restart(&self, env: &Env) -> Result<(), String>;
}

pub(crate) struct RealRestarter;

impl Restarter for RealRestarter {
    fn restart(&self, env: &Env) -> Result<(), String> {
        use std::os::unix::process::CommandExt;
        match &env.runtime {
            Runtime::Service(unit) => {
                let out = std::process::Command::new("systemctl")
                    .args(["restart", unit])
                    .output()
                    .map_err(|e| format!("systemctl: {e}"))?;
                if out.status.success() {
                    Ok(())
                } else {
                    Err(format!(
                        "systemctl restart {unit}: {}",
                        String::from_utf8_lossy(&out.stderr).trim()
                    ))
                }
            }
            // The same binary again, in this process's place, with the arguments it was started with. exec only
            // returns when it failed.
            Runtime::Manual => Err(std::process::Command::new(&env.exe)
                .args(std::env::args_os().skip(1))
                .exec()
                .to_string()),
        }
    }
}

/// The running server's place and kind, read from /proc and (for a service) systemd.
pub(crate) fn current_env() -> Result<Env, String> {
    let exe = std::fs::read_link("/proc/self/exe").map_err(|e| format!("/proc/self/exe: {e}"))?;
    let exe = PathBuf::from(clean_exe(&exe.to_string_lossy()));
    let cgroup = std::fs::read_to_string("/proc/self/cgroup").unwrap_or_default();
    let exec_start = unit_in(&cgroup).and_then(|u| {
        let o = std::process::Command::new("systemctl")
            .args(["show", "-p", "ExecStart", &u])
            .output()
            .ok()?;
        o.status
            .success()
            .then(|| String::from_utf8_lossy(&o.stdout).to_string())
    });
    let runtime = detect_runtime(
        &cgroup,
        std::env::var_os("INVOCATION_ID").is_some(),
        exec_start.as_deref(),
        &exe.to_string_lossy(),
    );
    Ok(Env {
        exe,
        db: crate::home().join("bootrom.db"),
        runtime,
    })
}

/// A release from GitHub: the latest, or the one of a tag (validated first: it goes into a URL).
pub(crate) fn fetch_release(t: &Target) -> Result<Release, String> {
    if let Target::Tag(tag) = t
        && !valid_tag(tag)
    {
        return Err(format!(
            "{tag:?} is not a release tag (like 2026-12-13T00-51-49Z)"
        ));
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(std::time::Duration::from_secs(15)))
        .build()
        .into();
    let url = api_url(t);
    let mut resp = agent
        .get(&url)
        .header("User-Agent", "broom-update")
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| match e {
            ureq::Error::StatusCode(404) => match t {
                Target::Tag(tag) => format!("there is no release {tag}"),
                Target::Latest => "GitHub has no release".to_string(),
            },
            ureq::Error::StatusCode(403 | 429) => {
                "GitHub refused the request (rate limit): try again later".to_string()
            }
            e => format!("GitHub: {e}"),
        })?;
    let body = resp
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("GitHub: {e}"))?;
    let rel = parse_release(&body)?;
    if let Target::Tag(tag) = t
        && &rel.tag != tag
    {
        return Err(format!("asked for {tag}, GitHub answered {}", rel.tag));
    }
    Ok(rel)
}

fn beside(exe: &Path, suffix: &str) -> PathBuf {
    let mut s = exe.as_os_str().to_os_string();
    s.push(suffix);
    PathBuf::from(s)
}

/// Download, verify, swap in. On any failure before the swap the running binary is untouched and nothing is left
/// behind. Then restart (a failure there leaves the new binary in place: the next start runs it).
pub(crate) fn install(
    env: &Env,
    rel: &Release,
    step: &Step,
    r: &dyn Restarter,
) -> Result<(), String> {
    let (new, prev, sums) = (
        beside(&env.exe, ".new"),
        beside(&env.exe, ".prev"),
        beside(&env.exe, ".sums"),
    );
    let clean = || {
        let _ = std::fs::remove_file(&new);
        let _ = std::fs::remove_file(&sums);
    };
    // Can this process write beside its binary at all? Before anything is downloaded.
    std::fs::File::create(&new).map_err(|e| {
        format!(
            "{}: {e} — the server cannot write next to its own binary",
            new.display()
        )
    })?;
    let verified = (|| {
        crate::winstage::download(&rel.bin_url, &new, BIN_MAX)?;
        crate::winstage::download(&rel.sums_url, &sums, 1 << 20)?;
        let want = sum_for(
            &std::fs::read_to_string(&sums).map_err(|e| e.to_string())?,
            "bootrom-mgmt",
        )
        .ok_or("SHA256SUMS has no line for bootrom-mgmt")?;
        let got = crate::hash::file_hash(&new.to_string_lossy())
            .ok_or("sha256 of the download failed")?;
        if got != want {
            return Err(format!(
                "sha256 of the download is {got}, the release lists {want}"
            ));
        }
        let mut head = [0u8; 4];
        std::io::Read::read_exact(
            &mut std::fs::File::open(&new).map_err(|e| e.to_string())?,
            &mut head,
        )
        .map_err(|e| format!("the download is too short: {e}"))?;
        if !is_elf(&head) {
            return Err("the download is not an ELF executable".into());
        }
        let perm = std::fs::metadata(&env.exe)
            .map_err(|e| e.to_string())?
            .permissions();
        std::fs::set_permissions(&new, perm).map_err(|e| e.to_string())?;
        if *step == Step::Downgrade {
            backup_db(&env.db, &rel.tag)?;
        }
        Ok::<(), String>(())
    })();
    let _ = std::fs::remove_file(&sums);
    if let Err(e) = verified {
        clean();
        return Err(e);
    }
    std::fs::rename(&env.exe, &prev).map_err(|e| {
        clean();
        format!("{}: {e}", prev.display())
    })?;
    if let Err(e) = std::fs::rename(&new, &env.exe) {
        let _ = std::fs::rename(&prev, &env.exe);
        clean();
        return Err(format!("{}: {e}", env.exe.display()));
    }
    // From here the new binary has to prove itself (on_start / prove): a start that never gets that far is rolled back.
    write_pending(
        &env.exe,
        &Pending {
            from: crate::VERSION.to_string(),
            to: rel.tag.clone(),
            starts: 0,
        },
    )?;
    match r.restart(env) {
        Ok(()) => Ok(()),
        // A manual run whose exec failed is still the OLD process: put the old binary back at once. (A service whose
        // `systemctl` failed keeps the new binary: the next start runs it, under the guard.)
        Err(e) if env.runtime == Runtime::Manual => {
            swap_back(&env.exe);
            let _ = std::fs::remove_file(pending_path(&env.exe));
            Err(format!(
                "installed {}, but the restart failed: {e} — rolled back to the previous version",
                rel.tag
            ))
        }
        Err(e) => Err(format!(
            "installed {}, but the restart failed: {e}",
            rel.tag
        )),
    }
}

// ---------- a broken update heals itself ----------

/// The new binary has this long to prove itself after its start; a start that dies earlier is rolled back.
pub(crate) const PROVE_AFTER: std::time::Duration = std::time::Duration::from_secs(60);

/// Written by `install` beside the binary before the restart; deleted by the new binary once it has run PROVE_AFTER.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Pending {
    pub from: String,
    pub to: String,
    /// How many times a binary has started under this marker.
    pub starts: u32,
}

/// What the page shows of the last update: it worked, or it was rolled back and why.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct UpdateResult {
    pub ok: bool,
    pub tag: String,
    pub when: u64,
    pub msg: String,
    /// The journal tail (or what there is) of the failed start.
    #[serde(default)]
    pub log: String,
}

pub(crate) fn pending_path(exe: &Path) -> PathBuf {
    beside(exe, ".pending")
}

pub(crate) fn result_path(exe: &Path) -> PathBuf {
    beside(exe, ".update-result.json")
}

pub(crate) fn write_pending(exe: &Path, p: &Pending) -> Result<(), String> {
    let s = serde_json::to_string(p).map_err(|e| e.to_string())?;
    std::fs::write(pending_path(exe), s)
        .map_err(|e| format!("{}: {e}", pending_path(exe).display()))
}

pub(crate) fn read_pending(exe: &Path) -> Option<Pending> {
    serde_json::from_slice(&std::fs::read(pending_path(exe)).ok()?).ok()
}

pub(crate) fn read_result(exe: &Path) -> Option<UpdateResult> {
    serde_json::from_slice(&std::fs::read(result_path(exe)).ok()?).ok()
}

fn write_result(exe: &Path, ok: bool, tag: &str, msg: String, log: String) {
    let r = UpdateResult {
        ok,
        tag: tag.to_string(),
        when: crate::now_secs(),
        msg,
        log,
    };
    if let Ok(s) = serde_json::to_string(&r) {
        let _ = std::fs::write(result_path(exe), s);
    }
}

/// `.prev` back in place; the binary it replaces is kept as `.failed`. False when there is no `.prev`.
fn swap_back(exe: &Path) -> bool {
    let prev = beside(exe, ".prev");
    if !prev.exists() {
        return false;
    }
    let _ = std::fs::rename(exe, beside(exe, ".failed"));
    std::fs::rename(&prev, exe).is_ok()
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Boot {
    /// No update in flight.
    Clean,
    /// Just updated: carry on, and call `prove` after PROVE_AFTER.
    Proving,
    /// The previous start never proved itself: the old binary is back and a restart into it was asked for.
    RolledBack,
}

/// The first thing a start does. `log_tail` reads the log of the failed start (only called for a rollback).
pub(crate) fn on_start(env: &Env, r: &dyn Restarter, log_tail: &dyn Fn() -> String) -> Boot {
    let Some(mut p) = read_pending(&env.exe) else {
        return Boot::Clean;
    };
    if p.starts == 0 {
        p.starts = 1;
        let _ = write_pending(&env.exe, &p);
        return Boot::Proving;
    }
    // A binary started under this marker and never deleted it: it crashed, panicked or was killed inside PROVE_AFTER.
    let _ = std::fs::remove_file(pending_path(&env.exe));
    if !swap_back(&env.exe) {
        write_result(
            &env.exe,
            false,
            &p.to,
            format!(
                "the update to {} did not start, and there is no previous binary to go back to",
                p.to
            ),
            log_tail(),
        );
        return Boot::Clean;
    }
    write_result(
        &env.exe,
        false,
        &p.to,
        format!(
            "the update to {} stopped before it was up for {} s and was rolled back to {}",
            p.to,
            PROVE_AFTER.as_secs(),
            p.from
        ),
        log_tail(),
    );
    if let Err(e) = r.restart(env) {
        tracing::error!("update rolled back, but the restart into the old binary failed: {e}");
    }
    Boot::RolledBack
}

/// The new binary ran PROVE_AFTER: the update is final.
pub(crate) fn prove(env: &Env) {
    if let Some(p) = read_pending(&env.exe) {
        let _ = std::fs::remove_file(pending_path(&env.exe));
        write_result(
            &env.exe,
            true,
            &p.to,
            format!("updated to {}", p.to),
            String::new(),
        );
    }
}

/// Called first thing by `main`. Cheap when no update is in flight (one `stat`).
pub(crate) fn guard_on_start() -> Boot {
    let Ok(exe) = std::fs::read_link("/proc/self/exe") else {
        return Boot::Clean;
    };
    let exe = PathBuf::from(clean_exe(&exe.to_string_lossy()));
    if !pending_path(&exe).exists() {
        return Boot::Clean;
    }
    let Ok(env) = current_env() else {
        return Boot::Clean;
    };
    let unit = match &env.runtime {
        Runtime::Service(u) => Some(u.clone()),
        Runtime::Manual => None,
    };
    let tail = move || match &unit {
        Some(u) => std::process::Command::new("journalctl")
            .args(["-u", u, "-n", "80", "--no-pager"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_else(|e| format!("journalctl: {e}")),
        None => "started by hand: there is no journal; the failed start printed to its terminal"
            .to_string(),
    };
    on_start(&env, &RealRestarter, &tail)
}

/// `<db>` (and its WAL files, if any) → `<db>.before-<tag>`: what a downgrade can be undone from by hand.
fn backup_db(db: &Path, tag: &str) -> Result<(), String> {
    for ext in ["", "-wal", "-shm"] {
        let from = beside(db, ext);
        if from.exists() {
            let to = beside(db, &format!(".before-{tag}{ext}"));
            std::fs::copy(&from, &to).map_err(|e| format!("backup of {}: {e}", from.display()))?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "../tests/unit/update.rs"]
mod tests;
