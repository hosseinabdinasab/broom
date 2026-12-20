#!/usr/bin/env bash
# Broom installer / updater.
#
#   curl -fsSL https://broom.hainth.edu.vn/install.sh | sudo bash
#   curl -fsSL https://broom.hainth.edu.vn/install.sh | sudo bash -s -- --version 2026-12-13T00-51-49Z
#   curl -fsSL https://broom.hainth.edu.vn/install.sh | sudo bash -s -- --dir /srv/broom -- --port 8080
#
# New server: downloads the latest release, checks it against the release's SHA256SUMS, puts it in /opt/bootrom and
# installs + starts the systemd service. Existing server: replaces the binary (the old one is kept as bootrom-mgmt.prev)
# and restarts the service — it refuses while PCs are connected over iSCSI unless you pass --force.
# (Settings → Update in the web admin does the same from the browser, once Broom runs.)
#
# Options:  --dir DIR       where it lives (default /opt/bootrom; the images and the database live there too)
#           --version TAG   a release tag instead of the latest (e.g. 2026-12-13T00-51-49Z; older ones too)
#           --force         update even if PCs are connected
#           --no-service    only download, check and place the binary: no systemd unit, no restart
#           --verify        also run `gh attestation verify` (needs the GitHub CLI): who built the file
#           --              everything after goes to `bootrom-mgmt install-service` (e.g. --port 8080)
# Environment: BROOM_REPO (default semi-system/broom).
#
# Everything is inside main(), called on the last line: a download cut short never runs half a script.

main() {
  set -euo pipefail

  local repo="${BROOM_REPO:-semi-system/broom}"
  local dir=/opt/bootrom tag="" force=0 service=1 verify=0
  local -a svc_args=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --dir) dir="${2:?--dir needs a directory}"; shift 2 ;;
      --version) tag="${2:?--version needs a release tag}"; shift 2 ;;
      --force) force=1; shift ;;
      --no-service) service=0; shift ;;
      --verify) verify=1; shift ;;
      --) shift; svc_args=("$@"); break ;;
      -h | --help) sed -n '2,23p' "${BASH_SOURCE[0]:-/dev/null}" 2>/dev/null | sed 's/^# \{0,1\}//' || true; return 0 ;;
      *) die "unknown option: $1 (try --help)" ;;
    esac
  done

  # ---- what this machine is ----
  [ "$(uname -s)" = Linux ] || die "Broom's server runs on Linux only"
  case "$(uname -m)" in x86_64 | amd64) ;; *) die "the release binary is x86_64 only (this is $(uname -m))" ;; esac
  [ "$(id -u)" = 0 ] || die "run it as root:  curl -fsSL https://broom.hainth.edu.vn/install.sh | sudo bash"
  for c in curl sha256sum install; do command -v "$c" >/dev/null || die "$c is needed"; done
  if [ "$service" = 1 ]; then
    command -v systemctl >/dev/null && [ -d /run/systemd/system ] ||
      die "no systemd here: use --no-service, then start the binary yourself (sudo $dir/bootrom-mgmt)"
  fi
  case "$tag" in
    "" | [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]-[0-9][0-9]-[0-9][0-9]Z) ;;
    *) die "$tag is not a release tag (it looks like 2026-12-13T00-51-49Z)" ;;
  esac

  # ---- which release ----
  if [ -z "$tag" ]; then
    # The redirect of /releases/latest names the tag: no API call, no rate limit.
    tag="$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest")" ||
      die "cannot reach GitHub"
    tag="${tag##*/}"
  fi
  say "release $tag of $repo"
  local base="https://github.com/$repo/releases/download/$tag"

  # ---- download and check, in a private directory ----
  tmp=""  # global: the EXIT trap runs after main() has returned
  tmp="$(mktemp -d)"
  trap 'rm -rf "${tmp:-}"' EXIT
  say "downloading bootrom-mgmt"
  local PROG=-sS; [ -t 2 ] && PROG=--progress-bar
  curl -fL ${PROG:+"$PROG"} -o "$tmp/bootrom-mgmt" "$base/bootrom-mgmt" || die "no bootrom-mgmt in release $tag"
  curl -fsSL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" || die "no SHA256SUMS in release $tag"
  local want got
  want="$(awk '{ n = $2; sub(/^\*/, "", n) } n == "bootrom-mgmt" { print tolower($1); exit }' "$tmp/SHA256SUMS")"
  [ -n "$want" ] || die "SHA256SUMS has no line for bootrom-mgmt"
  got="$(sha256sum "$tmp/bootrom-mgmt" | cut -d' ' -f1)"
  [ "$got" = "$want" ] || die "sha256 of the download is $got, the release lists $want — not installing"
  # shellcheck disable=SC2337  # 4 bytes are written before grep can close the pipe; a miss only refuses the install
  head -c 4 "$tmp/bootrom-mgmt" | grep -q 'ELF' || die "the download is not an executable"
  say "sha256 ok ($got)"
  say "(the checksum proves the file is whole, not who built it — see --verify)"
  if [ "$verify" = 1 ]; then
    command -v gh >/dev/null || die "--verify needs the GitHub CLI (gh)"
    gh attestation verify "$tmp/bootrom-mgmt" --repo "$repo" || die "attestation check failed — not installing"
  fi
  chmod 0755 "$tmp/bootrom-mgmt"

  # ---- place it ----
  mkdir -p "$dir"
  local exe="$dir/bootrom-mgmt" unit=bootrom-mgmt.service existing=0
  [ -e "$exe" ] && existing=1

  if [ "$existing" = 1 ] && [ "$service" = 1 ] && systemctl is-active --quiet "$unit" 2>/dev/null; then
    local n
    n="$(ss -Htn state established '( sport = :3260 )' 2>/dev/null | wc -l || true)"
    if [ "${n:-0}" -gt 0 ] && [ "$force" != 1 ]; then
      die "$n iSCSI connection(s) are open: restarting cuts those PCs off. Run it again when they are off, or add --force"
    fi
    say "stopping $unit"
    systemctl stop "$unit"
  fi

  if [ "$existing" = 1 ]; then
    cp -p "$exe" "$exe.prev"
    say "the old binary is kept as $exe.prev"
  fi
  install -m 0755 "$tmp/bootrom-mgmt" "$exe.new"
  mv -f "$exe.new" "$exe" # a rename: never half a binary at the final path
  [ "$service" = 1 ] || { say "binary placed: $exe"; return 0; }

  # ---- service ----
  if [ -e "/etc/systemd/system/$unit" ]; then
    say "starting $unit"
    systemctl daemon-reload
    systemctl start "$unit"
  else
    say "installing the service"
    (cd "$dir" && "$exe" install-service "${svc_args[@]}")
  fi

  say "waiting for the server"
  for _ in $(seq 1 30); do
    systemctl is-active --quiet "$unit" && curl -fs -o /dev/null "http://127.0.0.1:${BROOM_PORT:-80}/api/tls/port" && break
    sleep 1
  done
  systemctl is-active --quiet "$unit" || die "$unit did not start: journalctl -u $unit -n 50"

  if [ "$existing" = 1 ]; then
    say "updated to $tag"
  else
    local token
    token="$(journalctl -u "$unit" --no-pager 2>/dev/null | grep -o 'setup token: .*' | tail -n 1 || true)"
    say "installed $tag in $dir"
    say "open http://<this server's address>/ and set the owner password"
    [ -z "$token" ] || say "$token"
    [ -n "$token" ] || say "the setup token: journalctl -u $unit | grep 'setup token'"
  fi
}

say() { printf 'broom: %s\n' "$*"; }
die() { printf 'broom: %s\n' "$*" >&2; exit 1; }

main "$@"
