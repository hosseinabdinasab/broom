use super::*;
use std::time::{Duration, Instant};

/// These tests share the process-wide table, so each uses its own client IP.
fn kinds(ip: &str, at: Instant) -> Vec<(&'static str, String)> {
    list_at(at)
        .into_iter()
        .filter(|e| e.ip == ip)
        .map(|e| (e.kind, e.detail))
        .collect()
}

#[test]
fn touch_then_list_shows_entry() {
    touch("upload", "10.9.0.1", "win11");
    assert_eq!(
        kinds("10.9.0.1", Instant::now()),
        vec![("upload", "win11".to_string())]
    );
}

#[test]
fn entry_expires_after_ttl() {
    touch("deploy", "10.9.0.2", "win11");
    let now = Instant::now();
    assert_eq!(
        kinds("10.9.0.2", now + TTL - Duration::from_secs(1)).len(),
        1
    );
    assert!(kinds("10.9.0.2", now + TTL + Duration::from_secs(1)).is_empty());
}

#[test]
fn finish_removes_at_once() {
    touch("upload", "10.9.0.3", "win11");
    finish("upload", "10.9.0.3");
    assert!(kinds("10.9.0.3", Instant::now()).is_empty());
}

#[test]
fn held_entry_never_expires_while_guard_lives() {
    let g = hold("deploy", "10.9.0.4", "win11");
    let now = Instant::now();
    assert_eq!(kinds("10.9.0.4", now + TTL * 10).len(), 1);
    drop(g);
    assert_eq!(
        kinds("10.9.0.4", now + TTL - Duration::from_secs(1)).len(),
        1
    );
    assert!(kinds("10.9.0.4", now + TTL * 10).is_empty());
}

#[test]
fn same_kind_and_ip_is_one_entry() {
    touch("upload", "10.9.0.5", "a");
    touch("upload", "10.9.0.5", "b");
    assert_eq!(
        kinds("10.9.0.5", Instant::now()),
        vec![("upload", "b".to_string())]
    );
    touch("deploy", "10.9.0.5", "b");
    assert_eq!(kinds("10.9.0.5", Instant::now()).len(), 2);
}
