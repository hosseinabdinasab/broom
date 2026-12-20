use super::*;
use std::net::Ipv4Addr;

fn ip(s: &str) -> Ipv4Addr {
    s.parse().unwrap()
}

fn want() -> Want {
    Want {
        iface: "ens18".into(),
        ip: ip("10.0.0.5"),
        prefix: 24,
        gateway: ip("10.0.0.1"),
        dns: vec![ip("10.0.0.1"), ip("8.8.8.8")],
    }
}

// ---------- Task 1: validation + renderers ----------

#[test]
fn validate_rejects_bad_input() {
    let ok = want();
    assert_eq!(validate(&ok, None), Ok(()));
    for p in [0u8, 33] {
        assert!(validate(&Want { prefix: p, ..want() }, None).is_err(), "prefix {p}");
    }
    let e = validate(&Want { gateway: ip("10.0.1.1"), ..want() }, None).unwrap_err();
    assert!(e.contains("not in"), "{e}");
    assert!(validate(&Want { ip: ip("10.0.0.0"), ..want() }, None).is_err());
    assert!(validate(&Want { ip: ip("10.0.0.255"), ..want() }, None).is_err());
    let e = validate(
        &Want { ip: ip("10.0.0.150"), ..want() },
        Some((ip("10.0.0.100"), ip("10.0.0.200"))),
    )
    .unwrap_err();
    assert!(e.contains("DHCP range"), "{e}");
    assert_eq!(
        validate(&want(), Some((ip("10.0.0.100"), ip("10.0.0.200")))),
        Ok(())
    );
    let many = Want { dns: vec![ip("1.1.1.1"); 9], ..want() };
    assert!(validate(&many, None).is_err());
    assert!(validate(&Want { iface: String::new(), ..want() }, None).is_err());
    assert!(validate(&Want { iface: "a b".into(), ..want() }, None).is_err());
}

#[test]
fn netplan_text() {
    assert_eq!(
        render_netplan(&want()),
        "# Written by Broom (Network → Server address). Edit there, or remove this file.\n\
         network:\n  version: 2\n  ethernets:\n    ens18:\n      dhcp4: false\n      dhcp6: false\n      \
         addresses: [10.0.0.5/24]\n      routes:\n        - to: default\n          via: 10.0.0.1\n      \
         nameservers:\n        addresses: [10.0.0.1, 8.8.8.8]\n"
    );
}

#[test]
fn networkd_text() {
    let t = render_networkd(&want());
    assert!(t.contains("[Match]\nName=ens18\n"), "{t}");
    assert!(
        t.contains(
            "[Network]\nAddress=10.0.0.5/24\nGateway=10.0.0.1\nDNS=10.0.0.1\nDNS=8.8.8.8\nDHCP=no\nKeepConfiguration=yes\n"
        ),
        "{t}"
    );
}

#[test]
fn ifupdown_replaces_only_its_stanza() {
    let input = "source /etc/network/interfaces.d/*\nauto lo\niface lo inet loopback\n\nallow-hotplug ens18\niface ens18 inet dhcp\n  hostname x\n\niface eth1 inet manual\n";
    let out = replace_ifupdown_stanza(input, &want()).unwrap();
    assert!(out.starts_with("source /etc/network/interfaces.d/*\nauto lo\niface lo inet loopback\n\nallow-hotplug ens18\n"), "{out}");
    assert!(out.contains("iface ens18 inet static\n    address 10.0.0.5\n    netmask 255.255.255.0\n    gateway 10.0.0.1\n    dns-nameservers 10.0.0.1 8.8.8.8\n"), "{out}");
    assert!(!out.contains("hostname x"), "{out}");
    assert!(!out.contains("inet dhcp"), "{out}");
    assert!(out.contains("iface eth1 inet manual\n"), "{out}");
    assert_eq!(replace_ifupdown_stanza("auto lo\niface lo inet loopback\n", &want()), None);
    // ens1 is not ens18
    assert_eq!(replace_ifupdown_stanza("iface ens1 inet dhcp\n", &want()), None);
}

#[test]
fn nmcli_argument_list() {
    assert_eq!(
        nmcli_args("Wired connection 1", &want()),
        [
            "connection", "modify", "Wired connection 1", "ipv4.method", "manual", "ipv4.addresses",
            "10.0.0.5/24", "ipv4.gateway", "10.0.0.1", "ipv4.dns", "10.0.0.1,8.8.8.8",
            "ipv4.ignore-auto-dns", "yes"
        ]
    );
}

#[test]
fn netmask_of_prefix() {
    assert_eq!(netmask(24), ip("255.255.255.0"));
    assert_eq!(netmask(23), ip("255.255.254.0"));
    assert_eq!(netmask(32), ip("255.255.255.255"));
}
