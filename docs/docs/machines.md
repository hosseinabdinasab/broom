---
title: Machines, groups and remote
description: The machine list, power, display, groups, remote screens and diagnostics.
---

[← Documentation](index.md)

## Machines {#machines}

![Machines page: power, display and the list](../images/ui/machines.webp)

State, image, health (CPU, RAM, temperatures, SMART, uptime, traffic) and license of each PC, with one filter per
column.

- **Power:** **Turn on** is Wake-on-LAN (enable it in the firmware). **Restart / Shut down / Cancel** go to the PC's
  Broom agent, with a countdown and your message on its screen.
- **Display:** resolution and refresh rate, per selected machine or per group (new machines too).
- **Hardware CSV:** every machine's hardware list.
- A PC that booted Windows without the reset is flagged "not reset".

## Devices {#devices}

![Devices page](../images/ui/devices.webp)

Add, import or export machines (CSV), set group and image in bulk, register new PCs with numbered names and their
current IP, choose **Boots** and the Broom disk. Register a PC before its first Windows boot.

## Groups {#groups}

A group decides its boot menu, the images on its PCs' SSDs, its iSCSI disks, diskless goldens, drivers and hidden
local disks. Things set for no group go to everyone. Groups organize; they are not access control.

**Session writes (diskless):** a group's own limit, in GB, on what one of its machines may write in one session (per
disk, like Diskless → *Session limits*, which is the general limit). Empty = the general limit; `0` = no limit for
this group. It follows the group when it is renamed and goes when it is deleted. A change applies from each
machine's next boot. It is the limit of diskless machines; a Windows PC running from its SSD has *Windows → SSD room*.

**New machines:** unknown PCs that network-boot can join a group by themselves, named `NEW-<end of MAC>` with their
current IP (only on the server's own LAN, at most 250 waiting). With the DHCP server off, give them a static lease on
the router too. Their disks are never partitioned without asking.

## Remote {#remote}

A wall of every Windows PC's screen (only the shown page streams). Click one to control it: mouse and keyboard;
**Ctrl+Alt+Del**, **Win**, **Alt+Tab** and **Paste** buttons; full screen passes your own keys (Chrome, Edge); lower
the quality on a busy network. The PC shows no notice while watched: tell customers if your rules require it.

## Diagnostics {#diagnostics}

![Diagnostics page](../images/ui/diagnostics.webp)

The PC's next start runs hardware tests instead of its normal boot; results are kept as they arrive. Inventory, the
power-on memory test and start-up messages are always included. Test one PC, or tick PCs and groups: PCs that are off
are woken and tested, PCs that are on are skipped.

Once: pick a Linux golden as the **diagnostics golden**, and in a maintenance session of it run the command the page
shows, shut down and **Save**.
