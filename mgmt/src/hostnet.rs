// hostnet.rs — this server's own static IPv4 address (Network → Server address, `bootrom-mgmt set-ip`).
// The host's network manager is detected (netplan, NetworkManager, systemd-networkd, ifupdown), its config file is
// overwritten (the old ones backed up first) and the network reloaded. A change that is not confirmed from the new
// address within the window is rolled back, by a transient systemd timer so it happens even if Broom dies.
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};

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

// ---------- the host ----------

/// Every look at, and change to, the host — so detection, apply and rollback are tested without root.
pub(crate) trait Sys {
    fn has(&self, prog: &str) -> bool;
    /// stdout on exit 0, else what went wrong.
    fn run(&self, prog: &str, args: &[&str]) -> Result<String, String>;
    fn read(&self, p: &Path) -> Option<String>;
    /// The files directly in `dir`.
    fn list(&self, dir: &Path) -> Vec<PathBuf>;
    fn write(&self, p: &Path, text: &str, mode: u32) -> Result<(), String>;
    fn rename(&self, from: &Path, to: &Path) -> Result<(), String>;
    fn copy(&self, from: &Path, to: &Path) -> Result<(), String>;
    /// A file, or a folder with what is in it.
    fn remove(&self, p: &Path);
    fn exists(&self, p: &Path) -> bool;
}

pub(crate) struct RealSys;

fn parent_of(p: &Path) -> Result<(), String> {
    match p.parent() {
        Some(d) => std::fs::create_dir_all(d).map_err(|e| format!("mkdir {}: {e}", d.display())),
        None => Ok(()),
    }
}

impl Sys for RealSys {
    fn has(&self, prog: &str) -> bool {
        crate::onboard::which(prog).is_some()
    }
    fn run(&self, prog: &str, args: &[&str]) -> Result<String, String> {
        let bin = crate::onboard::which(prog).unwrap_or_else(|| prog.into());
        let out = std::process::Command::new(bin)
            .args(args)
            .output()
            .map_err(|e| format!("{prog}: {e}"))?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
        }
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!("{prog} {}: {} {}", args.join(" "), out.status, err.trim()))
    }
    fn read(&self, p: &Path) -> Option<String> {
        std::fs::read_to_string(p).ok()
    }
    fn list(&self, dir: &Path) -> Vec<PathBuf> {
        let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .collect();
        v.sort();
        v
    }
    fn write(&self, p: &Path, text: &str, mode: u32) -> Result<(), String> {
        use std::os::unix::fs::PermissionsExt;
        parent_of(p)?;
        std::fs::write(p, text).map_err(|e| format!("write {}: {e}", p.display()))?;
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode))
            .map_err(|e| format!("chmod {}: {e}", p.display()))
    }
    fn rename(&self, from: &Path, to: &Path) -> Result<(), String> {
        parent_of(to)?;
        // The backup folder may be on another filesystem than /etc.
        std::fs::rename(from, to)
            .or_else(|_| std::fs::copy(from, to).and_then(|_| std::fs::remove_file(from)))
            .map_err(|e| format!("move {} → {}: {e}", from.display(), to.display()))
    }
    fn copy(&self, from: &Path, to: &Path) -> Result<(), String> {
        parent_of(to)?;
        // Keeps the permissions: a netplan or keyfile with a password stays private.
        std::fs::copy(from, to)
            .map(|_| ())
            .map_err(|e| format!("copy {} → {}: {e}", from.display(), to.display()))
    }
    fn remove(&self, p: &Path) {
        if std::fs::remove_file(p).is_err() {
            let _ = std::fs::remove_dir_all(p);
        }
    }
    fn exists(&self, p: &Path) -> bool {
        p.exists()
    }
}

/// Which distribution this is (/etc/os-release); fields it does not say are empty.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub(crate) struct Distro {
    pub name: String,
    pub id: String,
    pub version: String,
    pub like: String,
}

pub(crate) fn distro(sys: &dyn Sys) -> Distro {
    let text = sys.read(Path::new("/etc/os-release")).unwrap_or_default();
    let get = |key: &str| {
        text.lines()
            .filter_map(|l| l.split_once('='))
            .find(|(k, _)| k.trim() == key)
            .map(|(_, v)| v.trim().trim_matches(['"', '\'']).to_string())
            .unwrap_or_default()
    };
    Distro {
        name: get("PRETTY_NAME"),
        id: get("ID"),
        version: get("VERSION_ID"),
        like: get("ID_LIKE"),
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub(crate) enum Backend {
    Netplan,
    NetworkManager,
    Networkd,
    Ifupdown,
}

impl Backend {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Netplan => "netplan",
            Self::NetworkManager => "NetworkManager",
            Self::Networkd => "systemd-networkd",
            Self::Ifupdown => "ifupdown",
        }
    }
}

/// Only a plain wired NIC: the others need more than an address written for them.
pub(crate) fn iface_kind_ok(sys: &dyn Sys, iface: &str) -> Result<(), String> {
    let dir = Path::new("/sys/class/net").join(iface);
    if !sys.exists(&dir) {
        return Err(format!("interface {iface} does not exist on this server"));
    }
    let devtype = sys.read(&dir.join("uevent")).unwrap_or_default();
    let kind = [("bonding", "bond"), ("bridge", "bridge"), ("wireless", "Wi-Fi")]
        .into_iter()
        .find(|(f, _)| sys.exists(&dir.join(f)))
        .map(|(_, k)| k)
        .or_else(|| devtype.lines().any(|l| l == "DEVTYPE=vlan").then_some("VLAN"));
    match kind {
        Some(k) => Err(format!(
            "{iface} is a {k} interface: Broom only sets the address of a plain wired one"
        )),
        None => Ok(()),
    }
}

fn with_ext(sys: &dyn Sys, dir: &str, ext: &str) -> Vec<PathBuf> {
    sys.list(Path::new(dir))
        .into_iter()
        .filter(|p| p.extension().is_some_and(|e| e == ext))
        .collect()
}

/// `Name=` of a .network file's [Match] takes space-separated names; a trailing * matches any rest.
fn networkd_matches(text: &str, iface: &str) -> bool {
    let mut in_match = false;
    for l in text.lines().map(str::trim) {
        if l.starts_with('[') {
            in_match = l == "[Match]";
        } else if in_match && let Some(v) = l.strip_prefix("Name=") {
            return v.split_whitespace().any(|n| match n.strip_suffix('*') {
                Some(start) => iface.starts_with(start),
                None => n == iface,
            });
        }
    }
    false
}

/// `/etc/network/interfaces` and interfaces.d.
fn ifupdown_files(sys: &dyn Sys) -> Vec<PathBuf> {
    let main = PathBuf::from("/etc/network/interfaces");
    std::iter::once(main)
        .chain(sys.list(Path::new("/etc/network/interfaces.d")))
        .collect()
}

fn ifupdown_file(sys: &dyn Sys, iface: &str) -> Option<PathBuf> {
    let probe = Want {
        iface: iface.into(),
        ip: Ipv4Addr::UNSPECIFIED,
        prefix: 24,
        gateway: Ipv4Addr::UNSPECIFIED,
        dns: Vec::new(),
    };
    ifupdown_files(sys).into_iter().find(|f| {
        sys.read(f)
            .is_some_and(|t| replace_ifupdown_stanza(&t, &probe).is_some())
    })
}

/// The network manager that owns `iface`: what it reads is what gets overwritten.
pub(crate) fn detect(sys: &dyn Sys, iface: &str) -> Result<Backend, String> {
    if sys.has("netplan") && !with_ext(sys, "/etc/netplan", "yaml").is_empty() {
        return Ok(Backend::Netplan);
    }
    let nm_running = sys.has("nmcli")
        && sys
            .run("nmcli", &["-t", "-f", "RUNNING", "general"])
            .is_ok_and(|o| o.trim() == "running");
    if nm_running
        && sys
            .run("nmcli", &["-t", "-f", "DEVICE,STATE", "device"])
            .is_ok_and(|o| {
                o.lines()
                    .filter_map(|l| l.split_once(':'))
                    .any(|(d, s)| d == iface && s != "unmanaged")
            })
    {
        return Ok(Backend::NetworkManager);
    }
    let networkd = sys
        .run("systemctl", &["is-active", "systemd-networkd"])
        .is_ok();
    if networkd
        && ["/etc/systemd/network", "/run/systemd/network"]
            .iter()
            .flat_map(|d| with_ext(sys, d, "network"))
            .any(|f| sys.read(&f).is_some_and(|t| networkd_matches(&t, iface)))
    {
        return Ok(Backend::Networkd);
    }
    if sys.has("ifup") && ifupdown_file(sys, iface).is_some() {
        return Ok(Backend::Ifupdown);
    }
    Err(format!(
        "no supported network manager handles {iface} (netplan, NetworkManager, systemd-networkd, ifupdown): \
         set the address with the distribution's own tools"
    ))
}

/// The interface names a netplan file configures (the keys under ethernets:, bonds:, …).
fn netplan_names(text: &str) -> Vec<String> {
    let indent = |l: &str| l.len() - l.trim_start().len();
    let mut names = Vec::new();
    // (indent of the section key, indent of its children once seen)
    let mut section: Option<(usize, Option<usize>)> = None;
    for l in text.lines() {
        let t = l.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let n = indent(l);
        if let Some((at, child)) = section {
            if n > at {
                let c = child.unwrap_or(n);
                section = Some((at, Some(c)));
                if n == c && let Some((key, _)) = t.split_once(':') {
                    names.push(key.trim_matches(['"', '\'']).to_string());
                }
                continue;
            }
            section = None;
        }
        if matches!(t, "ethernets:" | "bonds:" | "bridges:" | "vlans:" | "wifis:") {
            section = Some((n, None));
        }
    }
    names
}

/// The other netplan files that configure `iface` (netplan would merge them with Broom's): they are moved aside —
/// never one that also configures something else.
pub(crate) fn netplan_conflicts(sys: &dyn Sys, iface: &str) -> Result<Vec<PathBuf>, String> {
    let mut out = Vec::new();
    for f in with_ext(sys, "/etc/netplan", "yaml") {
        if f.file_name().is_some_and(|n| n == "90-broom.yaml") {
            continue;
        }
        let names = netplan_names(&sys.read(&f).unwrap_or_default());
        if !names.iter().any(|n| n == iface) {
            continue;
        }
        if names.iter().any(|n| n != iface) {
            return Err(format!(
                "{} configures {iface} and other interfaces: move {iface} out of it first",
                f.display()
            ));
        }
        out.push(f);
    }
    Ok(out)
}

#[cfg(test)]
#[path = "../tests/unit/hostnet.rs"]
mod tests;
