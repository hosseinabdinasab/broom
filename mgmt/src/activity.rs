// activity.rs — work a client drives from outside that the server holds no record of: an image upload (a Capture from
// boot menu [C], or the web page's own upload) and a Deploy. They reach the server only as HTTPS requests, so the
// handlers touch an entry here; it expires TTL after the last request, or at once when the upload is done. The
// self-update (update.rs) lists these with everything else that a restart would cut off.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::{Duration, Instant};

/// An entry lives this long after its last request: a client is quiet between two chunks, never for minutes.
pub(crate) const TTL: Duration = Duration::from_secs(120);

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Entry {
    /// "upload" (capture or web upload) or "deploy".
    pub kind: &'static str,
    pub ip: String,
    /// The image it works on.
    pub detail: String,
}

struct State {
    detail: String,
    last: Instant,
    /// Requests of this entry still in flight: it never expires while any is.
    held: usize,
}

static TABLE: LazyLock<Mutex<HashMap<(&'static str, String), State>>> =
    LazyLock::new(Default::default);

/// Create or refresh the entry of `kind` for client `ip`.
pub(crate) fn touch(kind: &'static str, ip: &str, detail: &str) {
    let mut t = TABLE.lock();
    let s = t.entry((kind, ip.to_string())).or_insert(State {
        detail: String::new(),
        last: Instant::now(),
        held: 0,
    });
    s.detail = detail.to_string();
    s.last = Instant::now();
}

/// Remove the entry now (the upload is done).
pub(crate) fn finish(kind: &'static str, ip: &str) {
    TABLE.lock().remove(&(kind, ip.to_string()));
}

/// A request in flight: its entry counts as active until this is dropped, then expires TTL later.
pub(crate) struct Guard(&'static str, String);

pub(crate) fn hold(kind: &'static str, ip: &str, detail: &str) -> Guard {
    touch(kind, ip, detail);
    if let Some(s) = TABLE.lock().get_mut(&(kind, ip.to_string())) {
        s.held += 1;
    }
    Guard(kind, ip.to_string())
}

impl Drop for Guard {
    fn drop(&mut self) {
        if let Some(s) = TABLE.lock().get_mut(&(self.0, self.1.clone())) {
            s.held = s.held.saturating_sub(1);
            s.last = Instant::now();
        }
    }
}

/// Everything active now, oldest client first (stable for the page).
pub(crate) fn list() -> Vec<Entry> {
    let now = Instant::now();
    TABLE
        .lock()
        .retain(|_, s| s.held > 0 || now.saturating_duration_since(s.last) <= TTL);
    list_at(now)
}

/// The entries alive at `now` (read-only: tests ask about a future moment).
fn list_at(now: Instant) -> Vec<Entry> {
    let t = TABLE.lock();
    let mut v: Vec<Entry> = t
        .iter()
        .filter(|(_, s)| s.held > 0 || now.saturating_duration_since(s.last) <= TTL)
        .map(|((kind, ip), s)| Entry {
            kind,
            ip: ip.clone(),
            detail: s.detail.clone(),
        })
        .collect();
    v.sort_by(|a, b| (a.kind, &a.ip).cmp(&(b.kind, &b.ip)));
    v
}

#[cfg(test)]
#[path = "../tests/unit/activity.rs"]
mod tests;
