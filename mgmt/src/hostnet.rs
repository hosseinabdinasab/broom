// hostnet.rs — this server's own static IPv4 address (Network → Server address, `bootrom-mgmt set-ip`).
// The host's network manager is detected (netplan, NetworkManager, systemd-networkd, ifupdown), its config file is
// overwritten (the old ones backed up first) and the network reloaded. A change that is not confirmed from the new
// address within the window is rolled back, by a transient systemd timer so it happens even if Broom dies.
use std::net::Ipv4Addr;

use serde::{Deserialize, Serialize};

/// The address asked for.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub(crate) struct Want {
    pub iface: String,
    pub ip: Ipv4Addr,
    pub prefix: u8,
    pub gateway: Ipv4Addr,
    pub dns: Vec<Ipv4Addr>,
}

/// Most DNS servers accepted.
const MAX_DNS: usize = 8;
const HEADER: &str =
    "# Written by Broom (Network → Server address). Edit there, or remove this file.\n";

pub(crate) fn netmask(prefix: u8) -> Ipv4Addr {
    Ipv4Addr::from(match prefix {
        0 => 0,
        p => u32::MAX << (32 - u32::from(p.min(32))),
    })
}

/// Everything that can be refused before the host is touched. `dhcp_range` = Broom's own pool when its DHCP is on.
pub(crate) fn validate(w: &Want, dhcp_range: Option<(Ipv4Addr, Ipv4Addr)>) -> Result<(), String> {
    // The name goes into file paths, command arguments and config text.
    if w.iface.is_empty()
        || w.iface.len() > 15
        || !w
            .iface
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        || w.iface.starts_with(['-', '.'])
    {
        return Err(format!("{:?} is not an interface name", w.iface));
    }
    if !(1..=30).contains(&w.prefix) {
        return Err(format!("/{} is not a usable prefix (1–30)", w.prefix));
    }
    let mask = u32::from(netmask(w.prefix));
    let (ip, gw) = (u32::from(w.ip), u32::from(w.gateway));
    if ip & !mask == 0 || ip & !mask == !mask {
        return Err(format!(
            "{} is the network or broadcast address of /{}",
            w.ip, w.prefix
        ));
    }
    if ip & mask != gw & mask {
        return Err(format!(
            "gateway {} is not in {}/{}",
            w.gateway, w.ip, w.prefix
        ));
    }
    if ip == gw {
        return Err("the address and the gateway are the same".into());
    }
    if w.dns.len() > MAX_DNS {
        return Err(format!("at most {MAX_DNS} DNS servers"));
    }
    if let Some((s, e)) = dhcp_range
        && (s..=e).contains(&w.ip)
    {
        return Err(format!(
            "{} is inside Broom's DHCP range {s}-{e}: a PC could get the same address",
            w.ip
        ));
    }
    Ok(())
}

fn dns_list(w: &Want, sep: &str) -> String {
    w.dns
        .iter()
        .map(Ipv4Addr::to_string)
        .collect::<Vec<_>>()
        .join(sep)
}

pub(crate) fn render_netplan(w: &Want) -> String {
    let mut t = format!(
        "{HEADER}network:\n  version: 2\n  ethernets:\n    {}:\n      dhcp4: false\n      dhcp6: false\n      \
         addresses: [{}/{}]\n      routes:\n        - to: default\n          via: {}\n",
        w.iface, w.ip, w.prefix, w.gateway
    );
    if !w.dns.is_empty() {
        t.push_str(&format!(
            "      nameservers:\n        addresses: [{}]\n",
            dns_list(w, ", ")
        ));
    }
    t
}

pub(crate) fn render_networkd(w: &Want) -> String {
    let dns: String = w.dns.iter().map(|d| format!("DNS={d}\n")).collect();
    format!(
        "{HEADER}[Match]\nName={}\n\n[Network]\nAddress={}/{}\nGateway={}\n{dns}DHCP=no\nKeepConfiguration=yes\n",
        w.iface, w.ip, w.prefix, w.gateway
    )
}

/// A line that ends the stanza above it (interfaces(5)): a new stanza or directive.
fn starts_stanza(line: &str) -> bool {
    let first = line.split_whitespace().next().unwrap_or("");
    matches!(first, "iface" | "auto" | "source" | "source-directory" | "mapping" | "rename")
        || first.starts_with("allow-")
        || first.starts_with("no-")
}

/// `/etc/network/interfaces` text with the `iface <name> inet` stanza replaced; None = it has none.
pub(crate) fn replace_ifupdown_stanza(text: &str, w: &Want) -> Option<String> {
    let mine = |l: &str| {
        let mut t = l.split_whitespace();
        t.next() == Some("iface") && t.next() == Some(w.iface.as_str()) && t.next() == Some("inet")
    };
    let lines: Vec<&str> = text.lines().collect();
    let at = lines.iter().position(|l| mine(l))?;
    let end = lines[at + 1..]
        .iter()
        .position(|l| starts_stanza(l))
        .map_or(lines.len(), |i| at + 1 + i);
    let mut stanza = format!(
        "iface {} inet static\n    address {}\n    netmask {}\n    gateway {}\n",
        w.iface,
        w.ip,
        netmask(w.prefix),
        w.gateway
    );
    if !w.dns.is_empty() {
        stanza.push_str(&format!("    dns-nameservers {}\n", dns_list(w, " ")));
    }
    if end < lines.len() {
        stanza.push('\n');
    }
    let join = |l: &[&str]| l.iter().map(|x| format!("{x}\n")).collect::<String>();
    Some(format!("{}{stanza}{}", join(&lines[..at]), join(&lines[end..])))
}

pub(crate) fn nmcli_args(conn: &str, w: &Want) -> Vec<String> {
    let addr = format!("{}/{}", w.ip, w.prefix);
    let gw = w.gateway.to_string();
    let dns = dns_list(w, ",");
    [
        "connection",
        "modify",
        conn,
        "ipv4.method",
        "manual",
        "ipv4.addresses",
        &addr,
        "ipv4.gateway",
        &gw,
        "ipv4.dns",
        &dns,
        "ipv4.ignore-auto-dns",
        "yes",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()
}

#[cfg(test)]
#[path = "../tests/unit/hostnet.rs"]
mod tests;
