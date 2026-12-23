use super::*;

#[test]
fn mountinfo_by_device() {
    let m = parse_mountinfo(
        "22 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw\n\
         30 22 8:17 / /opt/bootrom/disks/1a2b3c4d rw,noatime shared:5 - xfs /dev/sdb1 rw\n\
         31 22 259:3 / /mnt/my\\040data rw - ext4 /dev/nvme0n1p3 rw\n\
         32 22 8:2 /x /bind rw - ext4 /dev/sda2 rw\n\
         bad line\n",
    );
    assert_eq!(
        m["8:2"],
        ("/".to_string(), "ext4".to_string()),
        "first mount kept"
    );
    assert_eq!(m["8:17"].1, "xfs");
    assert_eq!(m["259:3"].0, "/mnt/my data", "octal escapes");
    assert_eq!(m.len(), 3);
}

#[test]
fn uuid_from_superblock() {
    let mut b = vec![0u8; 4096];
    assert_eq!(fs_uuid(&b, "ext4"), None, "no filesystem");
    let u: Vec<u8> = (1..=16).collect();
    b[1024 + 0x68..1024 + 0x68 + 16].copy_from_slice(&u);
    assert_eq!(
        fs_uuid(&b, "ext4").as_deref(),
        Some("01020304-0506-0708-090a-0b0c0d0e0f10")
    );
    b[32..48].copy_from_slice(&u);
    assert_eq!(fs_uuid(&b, "xfs"), fs_uuid(&b, "ext4"));
}

#[test]
fn signatures() {
    let mut b = vec![0u8; 4096];
    assert!(!has_signature(&b));
    b[510] = 0x55;
    b[511] = 0xAA;
    assert!(has_signature(&b), "MBR / protective MBR");
    let mut b = vec![0u8; 4096];
    b[1080] = 0x53;
    b[1081] = 0xEF;
    assert!(has_signature(&b), "ext");
    let mut b = vec![0u8; 4096];
    b[..4].copy_from_slice(b"XFSB");
    assert!(has_signature(&b), "xfs");
}

/// A golden + a version hard-linked to it (two trees), and a sparse file: copied once, linked again, holes kept.
#[test]
fn copy_keeps_hard_links_and_holes() {
    use std::os::unix::fs::MetadataExt;
    let d = std::env::temp_dir().join(format!("broom_t_vol_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let (img, ver) = (d.join("src/images/w"), d.join("src/storage/files/w"));
    std::fs::create_dir_all(&img).unwrap();
    std::fs::create_dir_all(&ver).unwrap();
    let f = std::fs::File::create(img.join("image.img")).unwrap();
    f.set_len(64 << 20).unwrap(); // sparse
    f.write_all_at(b"golden", 32 << 20).unwrap();
    drop(f);
    std::fs::hard_link(img.join("image.img"), ver.join("v1.img")).unwrap();
    std::fs::write(img.join("note.txt"), "x").unwrap();

    let mut links = HashMap::new();
    let (di, dv) = (d.join("dst/images/w"), d.join("dst/storage/files/w"));
    copy_tree(&img, &di, &mut links).unwrap();
    copy_tree(&ver, &dv, &mut links).unwrap();
    let (a, b) = (
        std::fs::metadata(di.join("image.img")).unwrap(),
        std::fs::metadata(dv.join("v1.img")).unwrap(),
    );
    assert_eq!(a.ino(), b.ino(), "still one file");
    assert_eq!(a.len(), 64 << 20);
    assert!(a.blocks() * 512 < 8 << 20, "holes kept");
    let mut got = [0u8; 6];
    std::fs::File::open(dv.join("v1.img"))
        .unwrap()
        .read_exact_at(&mut got, 32 << 20)
        .unwrap();
    assert_eq!(&got, b"golden");
    assert_eq!(std::fs::read_to_string(di.join("note.txt")).unwrap(), "x");

    // A folder that is a link to another disk goes with its files.
    std::os::unix::fs::symlink(&di, d.join("link")).unwrap();
    remove_tree(&d.join("link")).unwrap();
    assert!(!di.exists() && std::fs::symlink_metadata(d.join("link")).is_err());
    let _ = std::fs::remove_dir_all(&d);
}

// ---------- priority lists ----------

#[test]
fn first_disk_of_the_list_with_room_is_picked() {
    let ids = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    // (free, total) in bytes, per disk; "off" is not mounted
    let space = |id: &str| match id {
        "full" => Some((4 << 30, 100 << 30)),
        "tiny" => Some((900 << 20, 2 << 30)),
        "a" => Some((50 << 30, 100 << 30)),
        "b" => Some((90 << 30, 100 << 30)),
        _ => None,
    };
    assert_eq!(super::pick(&[], 5, space), Ok(None));
    assert_eq!(
        super::pick(&ids(&["a", "b"]), 5, space),
        Ok(Some("a".into()))
    );
    // over the reserve / under 1 GB / not mounted are passed over, in order
    assert_eq!(
        super::pick(&ids(&["off", "full", "tiny", "b", "a"]), 5, space),
        Ok(Some("b".into()))
    );
    let e = super::pick(&ids(&["full", "off"]), 5, space).unwrap_err();
    assert!(e.contains("full") && e.contains("off"), "{e}");
}

// ---------- a server upgraded from before the lists ----------

fn state() -> crate::SharedState {
    std::sync::Arc::new(crate::AppState {
        db: crate::db::open(":memory:").unwrap(),
        jobs: Default::default(),
        job_tx: tokio::sync::broadcast::channel(8).0,
        versions_lock: Default::default(),
        net: Default::default(),
        pxe_seen: Default::default(),
        pxe_ip: Default::default(),
        not_reset: Default::default(),
        ssd_low: Default::default(),
    })
}

/// Without "disk_priority" (every server before the lists), or with it empty or damaged, nothing changes: new items go
/// to broom's own folder, and a disk named at creation is still the one used.
#[test]
fn a_server_without_lists_behaves_as_before() {
    let st = state();
    for kind in ["image", "games", "golden"] {
        assert_eq!(
            super::choose(&st, kind, None),
            Ok(None),
            "{kind}: no setting"
        );
        assert_eq!(
            super::choose(&st, kind, Some("")),
            Ok(None),
            "{kind}: empty choice"
        );
        assert_eq!(
            super::choose(&st, kind, Some("home")),
            Ok(None),
            "{kind}: home"
        );
        assert_eq!(
            super::choose(&st, kind, Some("d1")),
            Ok(Some("d1".into())),
            "{kind}: named"
        );
    }
    st.db.set_config("disk_priority", "{}").unwrap();
    assert_eq!(super::choose(&st, "image", None), Ok(None));
    st.db
        .set_config("disk_priority", "{\"image\": []}")
        .unwrap();
    assert_eq!(super::choose(&st, "image", None), Ok(None));
    st.db.set_config("disk_priority", "not json").unwrap();
    assert_eq!(super::choose(&st, "image", None), Ok(None));
}

/// A list names a disk that is gone: refused, with the list in the message — never a silent fallback to home.
#[test]
fn a_list_with_no_usable_disk_is_refused() {
    let st = state();
    st.db
        .set_config("disk_priority", "{\"games\": [\"gone\"]}")
        .unwrap();
    let e = super::choose(&st, "games", None).unwrap_err();
    assert!(e.contains("gone"), "{e}");
    // the other kinds are not affected, and a disk named at creation wins over the list
    assert_eq!(super::choose(&st, "image", None), Ok(None));
    assert_eq!(super::choose(&st, "games", Some("home")), Ok(None));
}
