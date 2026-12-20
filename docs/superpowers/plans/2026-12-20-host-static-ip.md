# Host static IP Implementation Plan


**Goal:** Broom sets a static IPv4 address on its own host (netplan / NetworkManager / systemd-networkd / ifupdown), from the web and the CLI, rolled back automatically unless confirmed from the new address.

**Architecture:** One module `mgmt/src/hostnet.rs`. All file and command access goes through a `Sys` trait (real impl + in-memory fake in tests), so detection, writing, confirm and rollback are unit-tested without root. Rollback is armed as a transient systemd timer (`systemd-run --on-active`) that runs `bootrom-mgmt set-ip --rollback-due`, so it fires even if Broom or the SSH session dies; a startup check is the backstop after a reboot.

**Tech Stack:** Rust (axum, tokio, serde_json, blake3 already in the crate), vanilla JS + Bootstrap web UI.

**Spec:** `docs/superpowers/specs/2026-12-20-host-static-ip-design.md`

## Global Constraints

- IPv4 only; refuse bond, bridge, VLAN and wireless interfaces.
- Confirm window default **60 s**; CLI `--timeout N`.
- Backups under `<home>/hostnet-backup/<unix-ts>/` with `manifest.json`; keep the newest **5**.
- Pending state: `<home>/hostnet-pending.json`; last outcome: `<home>/hostnet-last.json`.
- Files Broom writes: `/etc/netplan/90-broom.yaml` (mode 600), `/etc/systemd/network/00-broom-<iface>.network`, `/etc/cloud/cloud.cfg.d/99-broom-disable-network-config.cfg`.
- Transient rollback unit name: `broom-ip-rollback` (timer + service).
- Confirm token: 32 random bytes hex; only its blake3 hex hash is stored.
- Owner only for every change (`auth::needs` default for POST is already `Need::Owner`); `POST /api/hostnet/confirm` and `GET /net-confirm` are public.
- Tests run in WSL: `cd mgmt && cargo test --release hostnet`; before the last commit `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --release`.

**Deviations from the spec (builder calls, recorded in the spec in Task 6):**
- Rollback timer is a systemd transient timer, not an in-process timer (survives Broom/SSH dying).
- netplan: a file that configures the interface **and** other interfaces is not moved; the change is refused naming that file. networkd: Broom's file is named `00-broom-…` so it wins by sort order; no other file is moved.
- The outcome of a rollback goes to `hostnet-last.json`, shown on the card; the service turns an unseen one into a notice (`notices::add`) when it starts or when the card loads.

## Review Focus

1. **HTTPS on** — the new URL keeps the scheme; the self-signed cert warning on the new IP eats into 60 s. Expect: the card says so before Apply, and the default timeout is 120 s when HTTPS is on. Test in Task 4.
2. **IP unchanged** (only gateway/DNS) — confirm from the current page, no redirect. Test in Task 4.
3. **netplan file shared with another interface** — refuse, name the file, write nothing. Test in Task 2.
4. **Rollback after a reboot inside the window** (transient timer gone) — startup sees an expired pending file and rolls back. Test in Task 3.
5. **Second Apply while one is pending** — refused, nothing written. Test in Task 3.

---

### Task 1: Model, validation, renderers

**Files:**
- Create: `mgmt/src/hostnet.rs`
- Create: `mgmt/tests/unit/hostnet.rs`
- Modify: `mgmt/src/main.rs` (add `mod hostnet;`)

**Interfaces:**
- Produces:
  - `pub(crate) struct Want { pub iface: String, pub ip: Ipv4Addr, pub prefix: u8, pub gateway: Ipv4Addr, pub dns: Vec<Ipv4Addr> }` (Serialize, Deserialize, Clone, Debug, PartialEq)
  - `pub(crate) fn validate(w: &Want, dhcp_range: Option<(Ipv4Addr, Ipv4Addr)>) -> Result<(), String>`
  - `pub(crate) fn render_netplan(w: &Want) -> String`
  - `pub(crate) fn render_networkd(w: &Want) -> String`
  - `pub(crate) fn replace_ifupdown_stanza(text: &str, w: &Want) -> Option<String>` (None = no `iface <name> inet` stanza)
  - `pub(crate) fn nmcli_args(conn: &str, w: &Want) -> Vec<String>`
  - `pub(crate) fn netmask(prefix: u8) -> Ipv4Addr`

- [ ] **Step 1: Write the failing tests** in `tests/unit/hostnet.rs` (module wired with `#[cfg(test)] #[path = "../tests/unit/hostnet.rs"] mod tests;` as in setup.rs):
  - `validate_rejects_bad_input`: `prefix` 0 and 33 → Err; gateway 10.0.1.1 with 10.0.0.5/24 → Err containing "not in"; ip 10.0.0.0/24 and 10.0.0.255/24 → Err; ip 10.0.0.150 with range (10.0.0.100, 10.0.0.200) → Err containing "DHCP range"; 10.0.0.5/24 gw 10.0.0.1 dns [1.1.1.1] → Ok; more than 8 DNS → Err.
  - `netplan_text`: for `ens18 10.0.0.5/24 gw 10.0.0.1 dns [10.0.0.1, 8.8.8.8]` equals exactly
    ```yaml
    # Written by Broom (Network → Server address). Edit there, or remove this file.
    network:
      version: 2
      ethernets:
        ens18:
          dhcp4: false
          dhcp6: false
          addresses: [10.0.0.5/24]
          routes:
            - to: default
              via: 10.0.0.1
          nameservers:
            addresses: [10.0.0.1, 8.8.8.8]
    ```
  - `networkd_text`: contains `[Match]\nName=ens18\n`, `[Network]\nAddress=10.0.0.5/24\nGateway=10.0.0.1\nDNS=10.0.0.1\nDNS=8.8.8.8\nDHCP=no\nKeepConfiguration=yes\n`.
  - `ifupdown_replaces_only_its_stanza`: input
    `"source /etc/network/interfaces.d/*\nauto lo\niface lo inet loopback\n\nallow-hotplug ens18\niface ens18 inet dhcp\n  hostname x\n\niface eth1 inet manual\n"` → result keeps `source`, `lo`, `allow-hotplug ens18`, the `eth1` stanza, drops `hostname x`, and contains `iface ens18 inet static\n    address 10.0.0.5\n    netmask 255.255.255.0\n    gateway 10.0.0.1\n    dns-nameservers 10.0.0.1 8.8.8.8\n`; input with no ens18 stanza → None.
  - `nmcli_argument_list`: `nmcli_args("Wired connection 1", w)` == `["connection","modify","Wired connection 1","ipv4.method","manual","ipv4.addresses","10.0.0.5/24","ipv4.gateway","10.0.0.1","ipv4.dns","10.0.0.1,8.8.8.8","ipv4.ignore-auto-dns","yes"]`.

- [ ] **Step 2: Run** `cargo test --release hostnet` → FAIL (unresolved items).
- [ ] **Step 3: Implement** the items above in `hostnet.rs` with a header comment in the repo's style (what the module does, the four backends, the rollback). A stanza ends at the next line starting (no indent) with `iface`, `auto`, `allow-`, `source`, `mapping` or `rename`.
- [ ] **Step 4: Run** `cargo test --release hostnet` → PASS.
- [ ] **Step 5: Commit** `feat(hostnet): static IP model, validation and config renderers`.

### Task 2: Sys trait and backend detection

**Files:**
- Modify: `mgmt/src/hostnet.rs`, `mgmt/tests/unit/hostnet.rs`

**Interfaces:**
- Produces:
  - `pub(crate) trait Sys { fn has(&self, prog: &str) -> bool; fn run(&self, prog: &str, args: &[&str]) -> Result<String, String>; fn read(&self, p: &Path) -> Option<String>; fn list(&self, dir: &Path) -> Vec<PathBuf>; fn write(&self, p: &Path, text: &str, mode: u32) -> Result<(), String>; fn rename(&self, from: &Path, to: &Path) -> Result<(), String>; fn copy(&self, from: &Path, to: &Path) -> Result<(), String>; fn remove(&self, p: &Path); fn exists(&self, p: &Path) -> bool; }` — `run` returns stdout on exit 0, else Err(stderr).
  - `pub(crate) struct RealSys;` implementing it (std::fs, std::process::Command, `onboard::which`).
  - `#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)] pub(crate) enum Backend { Netplan, NetworkManager, Networkd, Ifupdown }` with `fn name(self) -> &'static str` ("netplan", "NetworkManager", "systemd-networkd", "ifupdown").
  - `pub(crate) fn iface_kind_ok(sys: &dyn Sys, iface: &str) -> Result<(), String>` — reads `/sys/class/net/<if>` existence, `…/bonding`, `…/bridge`, `…/wireless`, `DEVTYPE=vlan` in `…/uevent`.
  - `pub(crate) fn detect(sys: &dyn Sys, iface: &str) -> Result<Backend, String>`
  - `pub(crate) fn netplan_conflicts(sys: &dyn Sys, iface: &str) -> Result<Vec<PathBuf>, String>` — files in `/etc/netplan` (not `90-broom.yaml`) whose text names the interface under `ethernets:`; Err naming the file when it also names another interface (a second key under `ethernets:`/`bonds:`/`bridges:`/`vlans:`/`wifis:`).
- Test helper in the test file: `struct Fake { files: RefCell<BTreeMap<PathBuf,String>>, progs: Vec<&'static str>, out: BTreeMap<String, Result<String,String>> /* "prog arg arg" → result */, ran: RefCell<Vec<String>> }` implementing `Sys`.

- [ ] **Step 1: Failing tests:**
  - `detects_in_order`: netplan binary + `/etc/netplan/50-cloud-init.yaml` → Netplan (even if NM is running); no netplan, `nmcli -t -f RUNNING general` → "running\n" and `nmcli -t -f DEVICE,STATE device` → "ens18:connected\n" → NetworkManager; same but "ens18:unmanaged" with `systemctl is-active systemd-networkd` Ok and `/etc/systemd/network/20-wired.network` present → Networkd; only `ifup` + `/etc/network/interfaces` with `iface ens18 inet dhcp` → Ifupdown; nothing → Err containing "no supported network manager".
  - `refuses_odd_interfaces`: missing `/sys/class/net/ens9` → Err "does not exist"; `/sys/class/net/bond0/bonding` present → Err containing "bond".
  - `netplan_shared_file_refused` (Review Focus 3): `/etc/netplan/01.yaml` with `ens18` and `ens19` under `ethernets:` → Err containing "01.yaml"; a file with only ens18 → Ok(vec![that path]).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the trait, `RealSys`, `detect`, `iface_kind_ok`, `netplan_conflicts`. netplan's YAML is scanned line-wise by indentation (no YAML dependency).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(hostnet): detect the host's network stack`.

### Task 3: Apply, confirm, rollback

**Files:**
- Modify: `mgmt/src/hostnet.rs`, `mgmt/tests/unit/hostnet.rs`

**Interfaces:**
- Consumes: Task 1 renderers, Task 2 `Sys`, `Backend`, `detect`, `netplan_conflicts`.
- Produces:
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub(crate) struct Pending { pub backend: Backend, pub want: Want, pub backup: PathBuf, pub deadline: u64, pub token_hash: String, pub written: Vec<PathBuf>, pub moved: Vec<(PathBuf, PathBuf)>, pub restored: Vec<(PathBuf, PathBuf)>, pub nm_conn: Option<String> }` — `written`: files Broom created (deleted on rollback); `moved`: (original, backup copy) moved aside (moved back); `restored`: (original, backup copy) edited in place (copied back).
  - `#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub(crate) struct Last { pub at: u64, pub ok: bool, pub text: String, #[serde(default)] pub seen: bool }`
  - `pub(crate) fn apply(sys: &dyn Sys, home: &Path, exe: &str, w: &Want, timeout: u64, now: u64, token: &str) -> Result<Pending, String>`
  - `pub(crate) fn confirm(sys: &dyn Sys, home: &Path, token: &str, now: u64) -> Result<Want, String>`
  - `pub(crate) fn rollback(sys: &dyn Sys, home: &Path, now: u64, why: &str) -> Result<(), String>`
  - `pub(crate) fn pending(sys: &dyn Sys, home: &Path) -> Option<Pending>`
  - `pub(crate) fn last(sys: &dyn Sys, home: &Path) -> Option<Last>`

Behaviour `apply`: refuse if a pending file exists ("a change is already waiting for confirmation"); `iface_kind_ok`; `detect`; backup dir `<home>/hostnet-backup/<now>/`; per backend write (spec table; netplan also writes the cloud-init disable file when `/etc/cloud/cloud.cfg.d` exists, and moves `netplan_conflicts` files aside; NM: conn from `nmcli -g GENERAL.CONNECTION device show <if>`, file from `nmcli -g GENERAL.FILENAME connection show <conn>`, copy it to backup, run `nmcli_args`; ifupdown: find the stanza in `/etc/network/interfaces` or `interfaces.d/*`, copy to backup, write the replaced text); write `manifest.json` (the Pending minus token) and `hostnet-pending.json` **before** reloading; arm `systemd-run --unit broom-ip-rollback --on-active=<timeout>s <exe> set-ip --rollback-due --home <home>`; then reload (`netplan apply` | `nmcli connection up <conn>` | `networkctl reload` + `networkctl reconfigure <if>` | `systemd-run --unit broom-ifup -- sh -c 'ifdown <if>; ifup <if>'`). A reload error → `rollback` at once and return Err with its message. Prune backups to the newest 5.

Behaviour `confirm`: no pending → Err "nothing to confirm"; `blake3(token)` ≠ `token_hash` → Err "wrong token"; `now > deadline` → Err "too late — rolled back" (and rollback if still pending); else `systemctl stop broom-ip-rollback.timer`, delete pending, write `Last{ok:true}`, return the Want.

Behaviour `rollback`: no pending → Ok; delete `written`, move back `moved`, copy back `restored`; reload with the same backend (NM: `nmcli connection load <file>` then `up`); delete pending; write `Last{ok:false, text: why}`; `systemctl stop broom-ip-rollback.timer` (ignore errors).

- [ ] **Step 1: Failing tests** (Fake from Task 2, `home = /var/lib/broom`):
  - `netplan_apply_then_confirm`: files written, `ran` contains `systemd-run --unit broom-ip-rollback --on-active=60s /opt/broom/bootrom-mgmt set-ip --rollback-due --home /var/lib/broom` before `netplan apply`; conflicting `50-cloud-init.yaml` moved under the backup dir; `confirm(.., "tok", now+10)` → Ok(w), pending gone, `last().ok`.
  - `rollback_restores_everything`: after apply on each of the 4 backends, `rollback` leaves the Fake's files byte-identical to before apply (compare the whole map, minus `hostnet-backup/` and `hostnet-last.json`).
  - `confirm_checks_token_and_deadline`: wrong token → Err "wrong token", pending kept; `now = deadline + 1` → Err "too late", files restored.
  - `second_apply_refused` (Review Focus 5): second `apply` → Err "already waiting", map unchanged.
  - `reload_failure_rolls_back`: Fake `netplan apply` → Err("bad yaml") → apply Err containing "bad yaml", files restored.
  - `backups_pruned_to_five`: 7 confirmed applies → 5 dirs under `hostnet-backup`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Token generation is the caller's (web/CLI), so tests pass a fixed token.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(hostnet): apply with backup, confirm, and automatic rollback`.

### Task 4: Web API, public confirm page, startup backstop

**Files:**
- Modify: `mgmt/src/hostnet.rs` (routes), `mgmt/src/main.rs` (merge routes, startup call, `"/net-confirm"` route), `mgmt/src/auth.rs:477` (`OPEN` gets `"/api/hostnet/confirm"` and `"/net-confirm"`), `mgmt/tests/unit/auth.rs` (or wherever `is_public` is tested)
- Create: `mgmt/static/net-confirm.html`
- Test: `mgmt/tests/api.rs` pattern if routes are covered there; else unit tests on the pure helpers below.

**Interfaces:**
- Consumes: Task 3.
- Produces:
  - `pub fn routes() -> Router<SharedState>`: `GET /api/hostnet` → `{backend|null, error|null, iface, ip, prefix, gateway, dns, https: bool, pending: {deadline, want}|null, last}`; `POST /api/hostnet/apply` body `{iface, ip, prefix, gateway, dns: [..]}` → `{url, deadline, same_ip}`; `POST /api/hostnet/confirm {token}`; `POST /api/hostnet/rollback`.
  - `pub(crate) fn confirm_url(https: bool, ip: Ipv4Addr, port: u16, token: &str) -> String` → `"http://10.0.0.5:8080/net-confirm#<token>"` (port omitted when 80 / 443).
  - `pub(crate) fn default_timeout(https: bool) -> u64` → 60 / 120.
  - `pub fn on_start(st: &SharedState)` — expired pending → `rollback(.., "Broom started after the confirm window ended")`; an unseen `Last` → `notices::add(st, "hostnet", text)` and mark seen.

Apply handler: current values for the form come from `ip -o -4 addr show dev <if>` and `ip route get 1.1.1.1` (reuse `setup::detect_iface_ip`, make it `pub(crate)`); DHCP range from `dhcp_mode == "full"` + `dhcp_range_start/end`; token = 32 random bytes hex (reuse the RNG auth.rs uses); `apply` runs in `spawn_blocking`. Confirm handler: on Ok(w) set `dhcp_server_ip`, `dhcp_iface`, `dhcp_subnet` (network of ip/prefix), `dhcp_netmask`, then `dhcp::start(&st)` (as `settings::restart` does). `same_ip` = new IP equals current `dhcp_server_ip`.

- [ ] **Step 1: Failing tests:** `confirm_url_forms` (http/80 omits port, https/8443 keeps it, Review Focus 1); `timeout_longer_with_https`; `confirm_paths_are_public` (`is_public(POST, "/api/hostnet/confirm")`, `is_public(GET, "/net-confirm")`, and `needs(POST, "/api/hostnet/apply") == Need::Owner`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** routes, `on_start` (called in `main` right after the state is built, before the listeners), the public page. `net-confirm.html`: reads `location.hash`, POSTs `{token}`, shows "Address confirmed — sign in again" with a link to `/login`, or the error text. Same-IP case (Review Focus 2): the card POSTs confirm itself, no redirect — covered by `same_ip` in the apply response and a test that `confirm` works with an unchanged IP in Task 3's Fake (add `confirm_same_ip`).
- [ ] **Step 4: Run** `cargo test --release hostnet auth` → PASS.
- [ ] **Step 5: Commit** `feat(hostnet): web API, public confirm page, rollback check at start`.

### Task 5: CLI `set-ip` and the Network page card

**Files:**
- Modify: `mgmt/src/hostnet.rs` (`pub fn cli(args: &[String]) -> !`), `mgmt/src/main.rs:411` (dispatch `Some("set-ip") => hostnet::cli(&args)`), `mgmt/static/page-network.html`, `mgmt/static/app.js`
- Test: `mgmt/tests/unit/hostnet.rs`, `mgmt/tests/unit/webui.rs` (if it checks data-click names are registered)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: `pub(crate) fn parse_cli(args: &[String]) -> Result<CliCmd, String>` with `enum CliCmd { Apply { want: Want, yes: bool, timeout: u64 }, RollbackDue { home: PathBuf }, Rollback, Status }`.

CLI: `bootrom-mgmt set-ip --iface ens18 --ip 10.0.0.5/24 --gateway 10.0.0.1 --dns 10.0.0.1,8.8.8.8 [--yes] [--timeout 60]`, `set-ip --rollback`, `set-ip --status`, internal `set-ip --rollback-due --home <dir>`. Needs root. Apply prints the backend, the files, then `Reachable at 10.0.0.5? Type yes within 60 s to keep it:`; reads stdin with the deadline; `yes` → `confirm` and update the `dhcp_*` keys via `db::open(&db::url())` (the running service picks them up at its next DHCP restart; print `restart Broom or press Apply on the Network page to restart DHCP`). Anything else or timeout → `rollback`. `--yes` confirms right after the reload succeeds.

Web card **Server address** at the top of `page-network.html`, `data-owner`: interface, IP/prefix, gateway, DNS (comma list), detected backend read-only, a warning line when `https` ("the new address shows a certificate warning: accept it within 120 s"), **Apply** (`data-click="applyHostIp"`) with a `confirm()` naming the new address, a countdown while pending, **Roll back now** (`data-click="rollbackHostIp"`), the last outcome. After apply: `same_ip` → POST confirm from here; else `location.href = url`.

- [ ] **Step 1: Failing tests:** `cli_parses` (the full Apply line above → `Want{ip 10.0.0.5, prefix 24, ..}`, `yes:false`, `timeout:60`; `--ip 10.0.0.5` without prefix → Err containing "/prefix"; `--rollback-due --home /x` → RollbackDue); the webui test that every `data-click` is registered includes the two new names.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** CLI and card (register `applyHostIp`, `rollbackHostIp` in the app.js action map at line ~1992; load the card from `loadDhcp`).
- [ ] **Step 4: Run** `cargo test --release` → PASS.
- [ ] **Step 5: Commit** `feat(hostnet): set-ip command and Server address card`.

### Task 6: Docs and full check

**Files:**
- Modify: `docs/superpowers/specs/2026-12-20-host-static-ip-design.md` (the three deviations above, as builder calls), `docs/user-guide.md` (Network page section: Server address, the 60 s confirm), `README.md` (CLI list: `set-ip`), `ARCHITECTURE.md` (module map: `hostnet` under Web and startup; State table: hostnet-pending/backup files).

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2: Run** in WSL `cd mgmt && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --release` → all clean.
- [ ] **Step 3: Commit** `docs: host static IP (Network → Server address, set-ip)`.
- [ ] **Step 4: Manual matrix** (not automatable here; report as not done if no VMs): Ubuntu 24.04 Server, Ubuntu 24.04 Desktop, Debian 12, Rocky 9 — confirm path, timeout rollback, reboot after confirm keeps the address, `kill -9` Broom in the window still rolls back (transient timer), reboot in the window rolls back at start.
