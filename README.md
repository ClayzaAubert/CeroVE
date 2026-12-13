# Cero VE v1.0

**100% Rust Hypervisor & Built-in NAS on Debian 13 (Trixie)** — Zero Proxmox, Zero Perl, Zero Subscription, GNU AGPL-3.0.

## Highlights
- **Ultra-Lightweight Multi-Daemon Rust Architecture**:
  - `cero-proxy` (unprivileged `cero`, `:8006` native HTTPS/TLS + HTTP auto-detect)
  - `cero-daemon` (`127.0.0.1:85` KVM/QEMU, LXC, Storage, RAID, SMB, Firewall, Cluster API)
  - `cero-statd` (2s `/proc` telemetry & real-time history ring buffer)
  - `cero-ha` (HA VM watchdog + Backup & ZFS Replication scheduler)
  - `cero-guests` (onboot start & graceful ACPI/LXC shutdown)
  - `cero-installer` (Graphical Kiosk + Rust TUI offline SquashFS ISO installer)
- **1:1 Proxmox-Style 3-Pane Web UI** (CeroSphere v1.1 Light/Dark theme, drag-resizable splitters, 8-tab Create VM & Create CT Wizards, inline noVNC console, real Linux PTY `xterm.js` shell).
- **Compute**: KVM/QEMU (SeaBIOS & OVMF UEFI, Cloud-Init ISO, Snapshots, Clone/Template, Live Disk Resize, Virtual Disk Import `.vmdk/.vdi/.vhdx/.raw`, PCIe/GPU VFIO Passthrough) & LXC Containers (14-distro CT Templates).
- **Built-in NAS & Storage**: Directory, NFS, SMB/CIFS Client & **Samba NAS Server**, **`mdadm` / `Btrfs` / `ZFS` RAID**, Multi-Format Disk Import (`btrfs`, `ext4`, `xfs`, `ntfs`, `zfs`), **S.M.A.R.T Health/Temperature & HDD Spindown**, and Ceph Manager.
- **Security & Enterprise**: Native HTTPS/TLS + ACME Let's Encrypt, Argon2id password hashing, 2FA TOTP (RFC 6238), Multi-User RBAC + `CeroAPIToken`, Live `nftables` Firewall, SDN VXLAN, Cluster Sync & VM Migration, Prometheus `/metrics`.

## Install & Updates
- **Offline ISO**: Download the latest `cero-ve-native-*.iso` from [GitHub Releases (`v1.0`)](https://github.com/cerosphere/Cero-VE/releases).
- **Official APT Repository** (pre-configured on every node):
  ```bash
  echo "deb [trusted=yes] https://cerosphere.github.io/Cero-VE/apt ./" | sudo tee /etc/apt/sources.list.d/cero-ve.list
  sudo apt-get update && sudo apt-get upgrade --with-new-pkgs -y
  ```

## License
Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE).
