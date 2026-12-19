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

#[cfg(test)]
#[path = "../tests/unit/update.rs"]
mod tests;
