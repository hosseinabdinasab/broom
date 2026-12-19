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

/// `cgroup` = /proc/self/cgroup, `invocation_id` = systemd set INVOCATION_ID, `exec_start` = what
/// `systemctl show -p ExecStart <unit>` says, `exe` = the running binary. A service only when all of it agrees: the
/// unit really starts this very file.
pub(crate) fn detect_runtime(
    cgroup: &str,
    invocation_id: bool,
    exec_start: Option<&str>,
    exe: &str,
) -> Runtime {
    let unit = cgroup.lines().find_map(|l| {
        let path = l.rsplit(':').next()?;
        let last = path.rsplit('/').next()?;
        last.ends_with(".service").then(|| last.to_string())
    });
    match (unit, invocation_id, exec_start) {
        (Some(u), true, Some(es)) if es.contains(exe) => Runtime::Service(u),
        _ => Runtime::Manual,
    }
}

/// /proc/self/exe reads "<path> (deleted)" once the file was replaced under the running process.
pub(crate) fn clean_exe(path: &str) -> String {
    path.strip_suffix(" (deleted)").unwrap_or(path).to_string()
}

/// GitHub's address for the latest release, or for one tag (a `Tag` is validated by the caller first).
pub(crate) fn api_url(t: &Target) -> String {
    match t {
        Target::Latest => format!("{API_ROOT}/releases/latest"),
        Target::Tag(tag) => {
            assert!(valid_tag(tag), "tag validated before it reaches a URL");
            format!("{API_ROOT}/releases/tags/{tag}")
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

#[cfg(test)]
#[path = "../tests/unit/update.rs"]
mod tests;
