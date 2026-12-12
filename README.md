# Cero VE

Full-featured, subscription-free virtualization platform built on **Debian 13 (Trixie)** and **Proxmox VE 9** open-source, featuring a **CeroSphere Brand Guidelines v1.1** dark theme & rebranded Web UI on port `8006`, plus a **100% offline Rust TUI ISO installer**.

## Key Features

- **100% Full Proxmox VE 9 Feature Parity (`https://<IP>:8006`)**: KVM/QEMU, LXC, Cluster & Live Migration, HA, Ceph, ZFS, SDN, Cloud-Init, Firewall, Backup/Restore, inline noVNC/xterm.js, and real-time RRD charts.
- **Zero Subscription Nags**: Automatically removes the *"No valid subscription"* popup, hides the Subscription tab, and disables enterprise repositories.
- **Upgrade-Proof Branding**: `DPkg::Post-Invoke` hook (`/etc/apt/apt.conf.d/99cero-ve-rebrand`) automatically reapplies the Cero VE theme, logo, and de-nag after every `apt upgrade`.
- **Pro Offline Rust TUI Installer**: Hybrid BIOS+UEFI SquashFS ISO (`cero-installer` in Rust) with fixed hostname `cerove` and automatic `vmbr0` bridge (~2-3 minute offline install).

## Quick Install

### Option 1: Bootable Pro Offline ISO (Bare-Metal / VM)
Download `cero-ve-<version>-amd64.iso` from **GitHub Releases**, flash to USB (Rufus / Ventoy / `dd`) or attach to a VM, and boot into the **Cero VE Rust TUI Installer**. After reboot, open `https://<server-ip>:8006`.

### Option 2: Existing Debian 13 (Trixie) Server

```bash
curl -fsSL https://raw.githubusercontent.com/cerosphere/Cero-VE/main/installer/install-cero-ve.sh | sudo bash
```

## Local Preview (with Rust installed)

```bash
CERO_DEMO=1 cargo run
# Open http://127.0.0.1:8080
```

## Repository Layout

```text
cero-ve/
├── Cargo.toml               # Rust crate & release size optimization
├── src/
│   ├── main.rs              # Axum server, PVE 9 /api2/json proxy, demo endpoints
│   ├── pve.rs               # Data models, demo state, unit tests
│   └── assets/              # Embedded HTML, CSS, JS Web UI
├── packaging/cero-ve/       # Single Debian .deb package (binary, systemd, Trixie repo)
├── installer/               # Fresh Debian 13 -> Cero VE installer script
└── .github/workflows/       # Automated Rust test, release build & .deb CI/CD
```

## License

Licensed under **GNU AGPLv3** in compliance with upstream Proxmox VE open-source components.
