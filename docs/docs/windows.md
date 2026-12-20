---
title: Windows
description: Settings of the Windows machines.
---

[← Documentation](index.md)

![Windows page](../images/ui/windows.webp)

## Guest user {#guest}

The account and password customers use. Set it before preparing a Windows golden: it is baked in by the prep.

## SSD room {#ssd}

**Keep free** GB are freed at each boot; the guest is warned below **Warn**, and the PC restarts below **Restart** (a
full SSD would blue-screen Windows). **Pagefile:** that many GB on the SSD, new every boot, encrypted.

## Golden downloads at once {#downloads}

After a publish, PCs download the new golden in turns, this many at full speed. **Auto** = the server's link speed
divided by 1 Gbit/s.

## Base mode {#base}

On the Machines page, per PC and image: the PC keeps everything over as many restarts as it needs (Windows Update, an
anti-cheat's first run). Turned off, the next boot saves that as its base. Do not leave it on for customers.
