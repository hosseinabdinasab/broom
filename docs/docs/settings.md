---
title: Settings
description: Accounts, roles, HTTPS, boot menu, updates and backup.
---

[← Documentation](index.md)

![Settings page: accounts, roles, HTTPS, boot menu, updates](../images/ui/system.webp)

## Accounts and roles {#accounts}

- **Owner:** everything. **Staff:** sees every page, uses Remote, wakes machines, saves or discards a games-disk
  update; no deleting, no settings, no license keys.
- **Roles:** what an account may do beyond looking (restart machines, maintain goldens…). The server checks every
  request. Every change is logged with who made it.

## HTTPS {#https}

The web admin is on `https://`; `http://` sends the browser there; machines keep HTTP. With the self-signed
certificate, check the fingerprint the browser shows against the page, or install the certificate on staff PCs.
Or upload your own certificate and key.

## Boot menu {#boot-menu}

Countdown before the PC's image boots. With the menu off, a PC shows no menu and no command line and boots what the
server holds for it (Devices → **Boots**, else its group's automatic choice); Capture / deploy and the iPXE shell are
then set there for the next start only.

## Update {#update}

Broom updates from its GitHub releases, checked against `SHA256SUMS` (integrity only; `gh attestation verify` proves
who built it). The old binary is kept as `bootrom-mgmt.prev`. The server restarts, which cuts off PCs booted from it
and running jobs. Update now, to a given tag, automatically while idle, or once at a set time (it waits while busy and
gives up after an hour).

## Backup and restore {#backup}

While no job runs: `sqlite3 bootrom.db ".backup /backup/bootrom.db"` (keep it private), plus `images/`, `storage/`,
`games/` and `disks/<id>/` (`rsync -aSH`). Restore: stop, put the files back, start, then **Dedup**.

Forgot the owner password: stop the service, `sqlite3 bootrom.db "DELETE FROM config WHERE key='users'"`, start and
use the new setup token.
