# Disk priority lists

Each kind of data has an ordered list of server disks. A new item is created on the first disk of its list that has
room; an existing item never moves by itself.

## Rules
- "Room": more than the drive's reserve (the Diskless "Drive keeps free, %" setting, 5 by default) and at least 1 GB.
- List empty: Broom's own folder, as today.
- List set and no disk has room (or none is mounted): the create is refused, naming the list. No silent fallback.
- An explicit disk chosen at creation, or "Broom's folder", wins over the list.
- One disk failing loses only what is on it.

## Approaches considered
LVM volume group (one namespace; a dead disk loses everything), btrfs multi-disk (slow random writes on large images),
mergerfs (no reflink, a file still cannot span disks), automatic choice by speed / free space (rejected by the
maintainer: the order is theirs). Chosen: priority lists over the existing volumes and symlinks.

## Phases
1. A **Disks** page: the server's disks and one card per list, for images, iSCSI games disks and diskless goldens.
2. **Done:** writeback (per machine) and the ISO library. Removal now follows the links (`iscsid/golden.rs` forget,
   golden delete) and ISO moves across filesystems.
