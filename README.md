<p align="center">
  <img src="assets/cero-ve-banner.jpg" alt="Cero VE Banner" width="100%">
</p>

<p align="center">
  <a href="https://github.com/cerosphere/Cero-VE/releases">
    <img src="https://img.shields.io/github/v/release/cerosphere/Cero-VE?style=flat-square&color=818CF8&label=Latest%20Release" alt="Latest Release">
  </a>
  <a href="https://github.com/cerosphere/Cero-VE/releases">
    <img src="https://img.shields.io/github/downloads/cerosphere/Cero-VE/total?style=flat-square&color=00E5A3&label=Downloads" alt="Downloads">
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square" alt="License">
  </a>
  <a href="https://paypal.me/wakdou">
    <img src="https://img.shields.io/badge/Donate-PayPal-00457C?style=flat-square&logo=paypal&logoColor=white" alt="Donate via PayPal">
  </a>
  <a href="https://sociabuzz.com/otatt">
    <img src="https://img.shields.io/badge/Donate-SociaBuzz-FF6B00?style=flat-square&logoColor=white" alt="Donate via SociaBuzz">
  </a>
</p>

# Cero VE

**An ultra-lightweight Virtual Environment & Built-in NAS rewritten 100% in Rust on Debian 13 (Trixie).**

Cero VE is a bare-metal Type-1 hypervisor and storage appliance engineered from scratch in Rust — delivering **Zero Proxmox**, **Zero Perl**, **Zero Subscription**, and **Zero Bloat**. Designed for homelabs, mini PCs, and production x86_64 servers, it runs KVM/QEMU virtual machines, LXC containers, Software RAID, and Samba NAS shares with a familiar 3-pane Web UI while idling at ~150–250 MB RAM.

---

## Key Features

- **100% Native Rust Multi-Daemon Architecture:**
  - `cero-proxy` — Unprivileged `:8006` web gateway with native HTTPS/TLS + HTTP auto-detect.
  - `cero-daemon` — Internal `127.0.0.1:85` control plane for KVM/QEMU, LXC, Storage, RAID, SMB, Firewall, and Cluster APIs.
  - `cero-statd` — Lightweight 2-second `/proc` telemetry collector and real-time history ring buffer.
  - `cero-ha` — High-Availability watchdog, scheduled `tar.zst` backups with retention pruning, and ZFS replication.
  - `cero-guests` — Automatic boot ordering and graceful ACPI/LXC host shutdown.
  - `cero-installer` — Offline SquashFS installer with Graphical Kiosk and Rust TUI modes.
- **Familiar 3-Pane Web Console:** Clean Light/Dark theme, drag-resizable splitters, 8-tab Create VM & Create CT wizards, inline noVNC console, and full-height real Linux PTY `xterm.js` web shell.
- **Full Virtualization & Containers:**
  - **KVM/QEMU:** SeaBIOS & OVMF UEFI, Cloud-Init ISO, Snapshots, Clone/Template, Live Disk Resize, PCIe/GPU VFIO Passthrough, and Virtual Disk Import (`.vmdk`, `.vdi`, `.vhdx`, `.raw`).
  - **LXC Containers:** 14-distro CT templates with one-click download, upload, URL pull, snapshots, and resource limits.
- **Built-in NAS & Multi-Format Disk Import:**
  - **Samba (SMB) NAS Server** + SMB/CIFS & NFS client mounts.
  - **`mdadm`, Btrfs, and ZFS RAID** management with **S.M.A.R.T health, temperature, power-on hours, and HDD spindown standby**.
  - **Plug & Import existing disks** (`btrfs`, `ext4`, `xfs`, `ntfs`, `zfs`) migrated from TrueNAS, ZimaOS, or FygoOS — usable simultaneously for NAS shares and VM/CT storage pools.
- **Enterprise Security & Networking:** Argon2id authentication, optional 2FA TOTP (RFC 6238), Multi-User RBAC & `CeroAPIToken`, live `nftables` firewall, SDN VXLAN, Cluster Mesh & VM Migration, ACME Let's Encrypt, Ceph Manager, and Prometheus `/metrics`.
- **Zero-Reinstall OTA Updates:** Official APT repository pre-configured on every node — update directly from `Node → Updates` in the Web UI.

---

## Screenshots

### Node Summary & Live Telemetry
<p align="center">
  <img src="assets/screenshots/dashboard.png" alt="Cero VE Dashboard" width="100%">
</p>

### Disks, S.M.A.R.T & RAID Storage
<p align="center">
  <img src="assets/screenshots/disks-raid.png" alt="Cero VE Disks and RAID" width="100%">
</p>

### Built-in NAS / SMB Shares (Samba)
<p align="center">
  <img src="assets/screenshots/nas-smb.png" alt="Cero VE NAS SMB Shares" width="100%">
</p>

### Real Linux PTY Web Shell (`xterm.js`)
<p align="center">
  <img src="assets/screenshots/shell.png" alt="Cero VE Web Shell" width="100%">
</p>

---

## Supported Hardware (BYOH — Bring Your Own Hardware)

Cero VE runs on almost any standard 64-bit x86_64 machine with hardware virtualization support:

| Form Factor | Examples |
| :--- | :--- |
| **Mini PCs** | Intel N100 / N95 / N305, Beelink, Minisforum, GMKtec, Intel NUC |
| **Old Laptops & Desktops** | ThinkPad, Dell OptiPlex, HP EliteDesk, Lenovo ThinkCentre, custom PCs |
| **NAS & Home Servers** | Terramaster, UGREEN, Aoostar, custom SATA/NVMe NAS builds |
| **Enterprise Servers & VMs** | Dell PowerEdge, HP ProLiant, Supermicro, VirtualBox / VMware / KVM nested |

### Recommended Hardware Specifications

- **CPU:** 64-bit x86_64 with Intel VT-x or AMD-V virtualization enabled
- **RAM:** 2 GB minimum (4 GB+ recommended for running multiple VMs & containers)
- **System Disk:** 16 GB+ SSD / NVMe / eMMC
- **Data Disks:** Optional additional HDDs / SSDs / NVMe drives for RAID, VM/CT pools, and NAS shares
- **Network:** 1 Gbps+ Ethernet (multi-NIC bridging supported)

---

## Getting Started & Installation

### 1. Preparation

- Back up all important data on the target installation drive (the installer will erase the selected OS disk).
- Enter your machine's BIOS/UEFI settings and:
  - Enable **Intel VT-x / AMD-V** (virtualization)
  - Disable **Secure Boot**
- Prepare a **4 GB+ USB flash drive**.

### 2. Download Cero VE ISO

Download the latest offline installer image (`cero-ve-native-*.iso`) from the **[GitHub Releases](https://github.com/cerosphere/Cero-VE/releases)** page.

*(Optional)* Verify file integrity against the published `SHA256SUMS` file.

### 3. Flash ISO to USB with Balena Etcher

1. Download and install **[Balena Etcher](https://etcher.balena.io/)** (Windows, macOS, or Linux).
2. Plug in your USB flash drive.
3. Open Balena Etcher and click **Flash from file**, then select the downloaded `cero-ve-native-*.iso`.
4. Click **Select target** and choose your USB flash drive.
5. Click **Flash!** and wait until flashing and validation complete.
6. Safely eject the USB drive and plug it into your target server or mini PC.

### 4. Install Cero VE

1. Boot your machine from the USB drive via the BIOS/UEFI Boot Menu (`F2`, `F11`, `F12`, or `Del` depending on motherboard).
2. Select **Install Cero VE (Graphical)** or **Install Cero VE (Console TUI)**.
3. Choose the **target OS disk**, set your **hostname** and **root password**, and configure **DHCP or Static IP**.
4. Confirm installation and wait for the offline SquashFS extraction and GRUB setup to finish.
5. **Remove the USB drive** when prompted and reboot.

### 5. First Boot & Web Console Access

After reboot, the console screen displays your node's IP address. Open a browser from any device on your network and visit:

```text
https://<YOUR_CERO_VE_IP>:8006
```

- **Username:** `root`
- **Password:** the root password set during installation

*(Accept the self-signed TLS certificate on first visit, or configure Let's Encrypt under `Node → Certificates`.)*

### Keeping Cero VE Updated (Official APT Repo)

Every Cero VE installation comes pre-configured with the official APT repository. Update anytime via **Web UI (`Node → Updates → Refresh → Upgrade All`)** or via CLI:

```bash
apt-get update && apt-get upgrade --with-new-pkgs -y
```

To add the repository manually on an existing Debian 13 (Trixie) host:

```bash
echo "deb [trusted=yes] https://cerosphere.github.io/Cero-VE/apt ./" | sudo tee /etc/apt/sources.list.d/cero-ve.list
sudo apt-get update && sudo apt-get install -y cero-ve-native
```

---

## Support & Donate for Coffee

Cero VE is completely free, open-source, and has **zero subscription paywalls**. If this project helps your homelab or server setup, consider supporting development:

- **PayPal:** [paypal.me/wakdou](https://paypal.me/wakdou)
- **SociaBuzz:** [sociabuzz.com/otatt](https://sociabuzz.com/otatt)

---

## Community & Feedback

- **Bug Reports & Feature Requests:** [GitHub Issues](https://github.com/cerosphere/Cero-VE/issues)
- **Telegram Community:** [t.me/cerooschat](https://t.me/cerooschat)

---

## License

Cero VE is licensed under the **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)**.
