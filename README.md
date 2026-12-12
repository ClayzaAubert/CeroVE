# Cero VE

Virtualization platform built on **Debian 13 (Trixie)** and the open-source **Proxmox VE 9** hypervisor engine, without subscription nags or enterprise repository lock-in, paired with a simplified Web UI.

## Architecture

- **Hypervisor Core**: Open-source Proxmox VE 9 (`pve-no-subscription` on Debian 13 Trixie) for KVM/QEMU, LXC, ZFS, Clustering, HA, and `/api2/json` REST API.
- **`cero-ve-core` (`.deb`)**: Disables enterprise APT sources, enables Trixie open-source repos, applies Cero VE branding, and configures Nginx HTTPS reverse proxy on port `443` with WebSocket support for VM/CT consoles.
- **`cero-ve-ui` (`.deb`)**: Custom, beginner-friendly Web UI talking directly to `/api2/json`.
- **CI/CD**: GitHub Actions builds `.deb` packages inside a `debian:trixie` container and publishes releases automatically.

## Quick Install (Debian 13 Trixie)

```bash
curl -fsSL https://raw.githubusercontent.com/cerosphere/Cero-VE/main/installer/install-cero-ve.sh | sudo bash
```

## Repository Layout

```text
cero-ve/
├── installer/               # Fresh Debian 13 -> Cero VE installer
├── packaging/
│   ├── cero-ve-core/        # Core config, Trixie deb822 sources, Nginx proxy, branding
│   └── cero-ve-ui/          # Web UI Debian package layout
├── web/                     # Custom Cero VE Web UI (coming next)
└── .github/workflows/       # Automated Debian 13 .deb build & Release CI
```

## License

Licensed under **GNU AGPLv3** in compliance with upstream Proxmox VE open-source components.
