use super::*;

#[test]
fn tag_validation() {
    assert!(valid_tag("2026-12-13T00-51-49Z"));
    for bad in [
        "",
        "../x",
        "2026-12-13T00-51-49Z/..",
        "2026-12-13T00:51:49Z",
        "2026-12-13T00-51-49Z\n",
        "2026-12-13T00-51-49Z?x=1",
        "2026-12-13T00-51-49Zx",
        "latest",
        "v0.5.5-deb9fbe",
        "２０２６-12-13T00-51-49Z",
    ] {
        assert!(!valid_tag(bad), "{bad:?} must be refused");
    }
}

#[test]
fn release_json_is_read() {
    let ok = r#"{"tag_name":"2026-12-13T00-51-49Z","assets":[
        {"name":"broom-assets.zip","browser_download_url":"https://x/a.zip"},
        {"name":"bootrom-mgmt","browser_download_url":"https://x/bootrom-mgmt"},
        {"name":"SHA256SUMS","browser_download_url":"https://x/SHA256SUMS"}]}"#;
    let r = parse_release(ok).unwrap();
    assert_eq!(r.tag, "2026-12-13T00-51-49Z");
    assert_eq!(r.bin_url, "https://x/bootrom-mgmt");
    assert_eq!(r.sums_url, "https://x/SHA256SUMS");
    let no_sums = r#"{"tag_name":"2026-12-13T00-51-49Z","assets":[
        {"name":"bootrom-mgmt","browser_download_url":"https://x/bootrom-mgmt"}]}"#;
    assert!(parse_release(no_sums).unwrap_err().contains("SHA256SUMS"));
    let no_bin = r#"{"tag_name":"2026-12-13T00-51-49Z","assets":[]}"#;
    assert!(parse_release(no_bin).unwrap_err().contains("bootrom-mgmt"));
    let bad_tag = r#"{"tag_name":"../x","assets":[]}"#;
    assert!(parse_release(bad_tag).is_err());
    assert!(parse_release("not json").is_err());
}

#[test]
fn sums_line() {
    let h = "ab".repeat(32);
    let t = format!(
        "{} *other\n{}  bootrom-mgmt\n",
        "cd".repeat(32),
        h.to_uppercase()
    );
    assert_eq!(sum_for(&t, "bootrom-mgmt"), Some(h.clone()));
    assert_eq!(
        sum_for(&format!("{h} *bootrom-mgmt"), "bootrom-mgmt"),
        Some(h)
    );
    assert_eq!(sum_for("cd  other\n", "bootrom-mgmt"), None);
    assert_eq!(sum_for("zz  bootrom-mgmt\n", "bootrom-mgmt"), None);
    assert_eq!(sum_for("", "bootrom-mgmt"), None);
}

#[test]
fn elf_magic() {
    assert!(is_elf(b"\x7fELF\x02\x01"));
    assert!(!is_elf(b"MZ\x90\x00"));
    assert!(!is_elf(b"<html>"));
    assert!(!is_elf(b""));
}

#[test]
fn decide_table() {
    let cur = "2026-12-13T00-40-17Z";
    let newer = "2026-12-13T00-51-49Z";
    let older = "2026-12-09T04-03-23Z";
    assert_eq!(decide(cur, &Target::Latest, newer), Step::Install);
    assert_eq!(decide(cur, &Target::Latest, cur), Step::UpToDate);
    assert_eq!(decide(cur, &Target::Latest, older), Step::UpToDate);
    let tag = |t: &str| Target::Tag(t.to_string());
    assert_eq!(decide(cur, &tag(newer), newer), Step::Install);
    assert_eq!(decide(cur, &tag(cur), cur), Step::UpToDate);
    assert_eq!(decide(cur, &tag(older), older), Step::Downgrade);
}

#[test]
fn runtime_detection() {
    let cg = "0::/system.slice/bootrom-mgmt.service\n";
    let exe = "/opt/bootrom/bootrom-mgmt";
    let es = "{ path=/opt/bootrom/bootrom-mgmt ; argv[]=/opt/bootrom/bootrom-mgmt ; }";
    assert_eq!(
        detect_runtime(cg, true, Some(es), exe),
        Runtime::Service("bootrom-mgmt.service".into())
    );
    assert_eq!(
        detect_runtime(cg, true, Some("{ path=/usr/bin/other }"), exe),
        Runtime::Manual
    );
    assert_eq!(detect_runtime(cg, false, Some(es), exe), Runtime::Manual);
    assert_eq!(detect_runtime(cg, true, None, exe), Runtime::Manual);
    let session = "0::/user.slice/user-1000.slice/session-3.scope\n";
    assert_eq!(
        detect_runtime(session, true, Some(es), exe),
        Runtime::Manual
    );
    // a cgroup of the older hierarchy format
    let v1 = "1:name=systemd:/system.slice/broom.service\n";
    assert_eq!(
        detect_runtime(v1, true, Some(es), exe),
        Runtime::Service("broom.service".into())
    );
}

#[test]
fn exe_deleted_suffix() {
    assert_eq!(
        clean_exe("/opt/b/bootrom-mgmt (deleted)"),
        "/opt/b/bootrom-mgmt"
    );
    assert_eq!(clean_exe("/opt/b/bootrom-mgmt"), "/opt/b/bootrom-mgmt");
}

#[test]
fn api_urls() {
    assert!(api_url(&Target::Latest).ends_with("/releases/latest"));
    assert!(
        api_url(&Target::Tag("2026-12-13T00-51-49Z".into()))
            .ends_with("/releases/tags/2026-12-13T00-51-49Z")
    );
}

fn idle() -> Sources {
    Sources {
        iscsi: vec![],
        transfers: vec![],
        jobs: vec![],
        add_hardware: None,
        maintenance_vm: None,
        diagnostics: 0,
        packages: false,
    }
}

#[test]
fn idle_is_empty() {
    assert!(collect(idle()).is_empty());
}

#[test]
fn iscsi_groups_ips() {
    let s = Sources {
        iscsi: vec!["10.0.0.5".into(), "10.0.0.6".into(), "10.0.0.5".into()],
        ..idle()
    };
    let b = collect(s);
    assert_eq!(b.len(), 1);
    assert_eq!(b[0].kind, "iscsi");
    assert_eq!(b[0].count, 3);
    assert_eq!(b[0].detail, "10.0.0.5, 10.0.0.6");
}

#[test]
fn each_source_has_its_kind() {
    let e = |kind, ip: &str| crate::activity::Entry {
        kind,
        ip: ip.into(),
        detail: "win11".into(),
    };
    let s = Sources {
        iscsi: vec!["10.0.0.5".into()],
        transfers: vec![e("deploy", "10.0.0.8"), e("upload", "10.0.0.7")],
        jobs: vec![
            ("win11".into(), "⏳ publishing".into()),
            ("bench:server".into(), "⏳ measuring".into()),
        ],
        add_hardware: Some("win11".into()),
        maintenance_vm: Some("win11".into()),
        diagnostics: 2,
        packages: true,
    };
    let kinds: Vec<_> = collect(s).into_iter().map(|b| b.kind).collect();
    assert_eq!(
        kinds,
        [
            "iscsi",
            "upload",
            "deploy",
            "image-job",
            "benchmark",
            "add-hardware",
            "maintenance-vm",
            "diagnostics",
            "packages"
        ]
    );
}

#[test]
fn finished_image_jobs_do_not_count() {
    let s = Sources {
        jobs: vec![
            ("a".into(), "✅ done".into()),
            ("b".into(), "❌ failed: x".into()),
            ("c".into(), String::new()),
            ("d".into(), "⏳ publishing".into()),
        ],
        ..idle()
    };
    let b = collect(s);
    assert_eq!(b.len(), 1);
    assert_eq!(
        (b[0].kind.as_str(), b[0].detail.as_str()),
        ("image-job", "d")
    );
}
