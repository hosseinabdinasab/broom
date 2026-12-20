---
title: Network
description: DHCP, PXE, Secure Boot and DNS.
---

[← Documentation](index.md)

## DHCP and PXE {#dhcp}

![Network page: DHCP, boot and DNS cards](../images/ui/network.webp)

Pick one:

- **Broom's DHCP server:** switch the router's DHCP off first, then turn Broom's on (interface, range, gateway,
  DNS). Two DHCP servers on one LAN break it, so Broom's is off until you turn it on.
- **Keep the router's DHCP:** next-server / option 66 = the Broom server's IP; boot file / option 67 = `snponly.efi`
  (Secure Boot: `sb/snponly-shim.efi`; legacy BIOS: `undionly.kpxe`).

| Field | Meaning |
|---|---|
| Interface | the NIC that serves the room |
| Server IP, Subnet, Netmask | the server's address as the PCs see it |
| Range start / end | the pool; the page warns when it is too small for your machines |
| Secure Boot clients | the official signed iPXE; enable "Microsoft 3rd-party UEFI CA" in the firmware |
| iPXE: don't wait for ProxyDHCP | iPXE takes this server's answer at once (option 175) |
| Authoritative | a PC asking for the wrong IP gets a NAK and takes a new one at once |
| Send hostname | the Machines table's name (option 12) |
| Rapid Commit | one round trip (RFC 4039); only with Broom as the only DHCP server |

## Strict reset {#strict-reset}

Windows starts only through PXE, so a PC whose network boot fails cannot run without the reset.

## DNS for healthy machines {#dns}

Optional. The server is the room's DNS and answers only PCs whose Remote agent runs, PCs that just booted (the
minutes set in **After a PXE boot**) and the exempt groups and addresses (cashier, staff). Block outside DNS
(ports 53 and 853) on the router.

- **Passthrough:** every query goes to the DNS servers listed; nothing is kept.
- **Recursive:** answered from the server's cache, else asked of those servers; with none listed, resolved from the
  root servers.
- With Broom's DHCP off, set the router's DHCP DNS to the server.
