# Host static IP — design

Status: draft, awaiting approval · 2026-12-20

## Intent

Broom sets a static IPv4 address on the server it runs on, on the common Linux distributions,
by overwriting the network configuration file and reloading the network. This is the first step
towards multi-node HA (issue #19): every node needs a fixed address that does not depend on the
DHCP server of the cluster leader, and an admin building a cluster sets each node from the web.

## Goals

- One operation, from the web **and** from the CLI: interface, IP/prefix, gateway, DNS servers.
- Works on whatever network stack the host actually runs: netplan, NetworkManager,
  systemd-networkd, ifupdown.
- **Never locks the admin out:** a change that is not confirmed from the new address within the
  timeout (default 60 s) is rolled back automatically, also if Broom crashes or restarts meanwhile.
- After a confirmed change, Broom's own config follows (`dhcp_server_ip`, `dhcp_subnet`,
  `dhcp_netmask`, `dhcp_iface`) and DHCP/TFTP are restarted, so boot scripts point at the new IP.

## Non-goals

IPv6; VLAN, bond, bridge or Wi-Fi interfaces (refused with a clear message); several addresses on
one interface; switching a host back to DHCP (the rollback restores the previous file, which
covers the "undo" case); the HA election itself.

## Anti-goals

- A change that leaves the host unreachable with no automatic way back.
- Editing files the detected stack does not read (a config that "applies" but is lost at reboot,
  e.g. cloud-init regenerating netplan).

## Approaches (decided)

| | Trigger | Trade-off |
| --- | --- | --- |
| A | CLI only | simplest; no web change; admin needs a console/SSH on each node |
| **B (chosen)** | CLI + web Network page, with auto-rollback like `netplan try` | rollback and redirect to the new IP to build; needed to set up cluster nodes from the web |

Within B, the backend is chosen by **detecting the active network stack**, not the distro name:
Ubuntu Server uses netplan, Ubuntu Desktop NetworkManager, Debian ifupdown or NM, RHEL family NM.

## Design

New module `mgmt/src/hostnet.rs` (+ `tests/unit/hostnet.rs`), routes in it, CLI subcommand
`bootrom-mgmt set-ip` dispatched from `main.rs` like `install-service`.

### Detection (in this order, first match wins)

1. **netplan** — `netplan` binary and `/etc/netplan/*.yaml` present.
2. **NetworkManager** — `nmcli -t -f RUNNING general` = `running` and the interface is not
   `unmanaged` in `nmcli -t -f DEVICE,STATE device`.
3. **systemd-networkd** — `systemctl is-active systemd-networkd` and a `.network` file in
   `/etc/systemd/network` or `/run/systemd/network` matches the interface.
4. **ifupdown** — `ifup` binary and an `iface <name>` stanza in `/etc/network/interfaces`
   or `interfaces.d/*`.
5. Otherwise: refuse, naming what was found, with the manual commands to run.

Probes are injected (a closure, as `pkgmgr::detect` does) so detection is unit-tested.

### Writing ("overwrite")

Before writing, every file the backend will replace or disable is copied to
`<home>/hostnet-backup/<timestamp>/` with its original path recorded in `manifest.json`.

| Backend | Write | Reload |
| --- | --- | --- |
| netplan | `/etc/netplan/90-broom.yaml` (mode 600) for the interface: `dhcp4: false`, address, default route, nameservers; other netplan files that configure the same interface are moved to the backup; if cloud-init manages the network, write `/etc/cloud/cloud.cfg.d/99-broom-disable-network-config.cfg` | `netplan apply` |
| NetworkManager | `nmcli con mod <the interface's active connection> ipv4.method manual ipv4.addresses … ipv4.gateway … ipv4.dns … ipv4.ignore-auto-dns yes` (its keyfile/ifcfg path, from `nmcli -g FILENAME`, is backed up first) | `nmcli con up <conn>` |
| systemd-networkd | `/etc/systemd/network/10-broom-<iface>.network`; other `.network` files matching the interface moved to the backup | `networkctl reload && networkctl reconfigure <iface>` |
| ifupdown | the interface's stanza is replaced in the file that holds it (`inet static`, `address`, `netmask`, `gateway`, `dns-nameservers`) | `ifdown <iface>; ifup <iface>` (run detached: `systemd-run --unit broom-netapply`, so it survives a dropped session) |

File text is produced by pure functions (`render_netplan`, `render_networkd`,
`replace_ifupdown_stanza`, `nmcli_args`) — the unit-tested core.

### Validation before anything is written

IP/gateway parse as IPv4; gateway inside the new subnet; IP not the network or broadcast address;
IP not inside Broom's own DHCP range when the DHCP server is on; an ARP duplicate-address probe of
the new IP (`arping -D` if present, else skipped with a note); the interface exists and is not a
bond/bridge/VLAN/wireless (`/sys/class/net/<if>/{bonding,bridge,wireless}`, `…/uevent` DEVTYPE).

### Apply, confirm, roll back

1. Write `<home>/hostnet-pending.json`: backup dir, backend, old and new values, deadline,
   blake3 hash of a random one-time confirm token.
2. Back up, write, reload.
3. **Web:** the API answers `{token, url: "http(s)://<new ip>:<port>/net-confirm#<token>", deadline}`;
   the page sends the browser there. `/net-confirm` is a small public page that POSTs the token to
   `/api/hostnet/confirm` (public endpoint; the token is the credential; same-origin cookie is not
   available on the new address). On success it shows "confirmed — log in again" with a link.
   When only the gateway/DNS change (same IP), the page confirms from the current origin.
   **CLI:** prints the new address and waits for `yes` on the terminal; `--yes` confirms at once
   (scripts, `install.sh`), `--timeout N` changes the window.
4. **Confirmed:** delete the pending file, update `dhcp_*` keys, restart DHCP/TFTP (the existing
   `dhcp` restart), keep the backup dir (the last 5 are kept).
5. **Not confirmed by the deadline** (a timer in the process; plus a check at startup if the
   pending file is found and its deadline has passed): restore the backed-up files, remove
   Broom's files, reload with the same backend, delete the pending file, record a notice
   (`notices.rs`) "static IP change rolled back: not confirmed from <ip> within 60 s".
6. One change at a time: a second apply while one is pending is refused.

### Web

Network page: a new card **Server address** (owner only) — interface (prefilled from
`dhcp_iface`), IP/prefix, gateway, DNS list, the detected backend shown read-only, **Apply**,
and the countdown while pending. Endpoints: `GET /api/hostnet` (detected backend, current
values, pending state), `POST /api/hostnet/apply` (owner), `POST /api/hostnet/confirm` (public,
token), `POST /api/hostnet/rollback` (owner: roll back now).

### Testing

- Unit: detection with fake probes; each renderer against expected text; ifupdown stanza
  replacement with neighbouring stanzas and `source` lines intact; validation; pending-state
  rollback decision (deadline passed / not / missing files).
- Manual matrix on VMs: Ubuntu 24.04 Server (netplan + networkd), Ubuntu 24.04 Desktop
  (netplan + NM), Debian 12 (ifupdown), Rocky 9 (NM). For each: confirm path, timeout rollback,
  reboot after confirm keeps the address, `kill -9` of Broom during the window rolls back on
  the next start.

## Left to the builder

Exact UI wording and layout of the card; the backup retention count; log lines.

## Calls made while building

- Rollback timer: a transient systemd timer (`systemd-run`, accuracy 1 s), plus a check when Broom starts.
- netplan: a file that configures the interface **and** others is not moved; the change is refused. systemd-networkd:
  Broom's file is `00-broom-<iface>.network` (wins by name); no other file is moved. No `KeepConfiguration`.
- NetworkManager rollback restores the previous `ipv4.*` values with `nmcli`.
- ifupdown: `ifdown` with the old configuration, write, `ifup`.
- The web API checks everything, answers, and applies one second later.
- `dhcp_*` settings follow a confirmed change only when they are on the changed interface.
- A damaged `hostnet-pending.json` is read from the newest backup's `manifest.json`; with neither readable it is
  removed and reported (nothing had changed yet). Files are written through a temporary file and a rename.

## Verified (2026-12-20)

Unit tests, and the CLI in disposable systemd containers: Ubuntu 24.04 (netplan; systemd-networkd), Debian 12
(ifupdown), Rocky 9 (NetworkManager): apply, rollback when not confirmed, rollback by the timer after `kill -9`,
keep with `--yes`. netplan's container had no udev (`udevadm` replaced by `true`). Not covered: real hardware, a real
reboot, Ubuntu Desktop.
