# Cero VE

Lightweight, subscription-free virtualization platform built on **Debian 13 (Trixie)** and the open-source **Proxmox VE 9** engine, powered by a **single-binary Rust server** (`axum`) with an embedded, simplified Web UI.

## Why 100% Rust?

- **Zero Nginx, Zero Node.js**: Web UI assets (`HTML/CSS/JS`) are embedded directly inside `/usr/bin/cero-ve`.
- **Ultra-lightweight**: Single stripped binary (~4-6 MB), minimal RAM footprint, systemd service.
- **No Subscription Nags**: Automatically disables Proxmox enterprise `.sources` and enables Debian 13 Trixie `pve-no-subscription`.
- **Beginner-Friendly UI**: Familiar Proxmox-like resource tree with **Simple vs Advanced** mode and a 3-step VM/Container creation wizard.

## Quick Install

### Option 1: Bootable ISO (Bare-Metal / VM)
Download `cero-ve-<version>-amd64.iso` from **GitHub Actions Artifacts** or **GitHub Releases**, flash to USB (Rufus / Ventoy / `dd`) or attach to a VM, and boot. On first boot after Debian 13 installs, Cero VE automatically installs the PVE 9 kernel, disables enterprise repos, and starts the Rust Web UI on port `8080`.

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
