#!/usr/bin/env bash
set -euo pipefail

# Cero VE Installer for Debian 13 (Trixie) amd64
REPO="cerosphere/Cero-VE"
KEYRING="/usr/share/keyrings/proxmox-archive-keyring.gpg"
KEY_URL="https://enterprise.proxmox.com/debian/proxmox-archive-keyring-trixie.gpg"

if [ "$(id -u)" -ne 0 ]; then
  echo "Error: run this installer as root (sudo)." >&2
  exit 1
fi

if [ "$(dpkg --print-architecture)" != "amd64" ]; then
  echo "Error: Cero VE requires amd64 architecture." >&2
  exit 1
fi

if ! grep -qi 'trixie' /etc/os-release; then
  echo "Error: Cero VE requires Debian 13 (Trixie)." >&2
  exit 1
fi

echo "[1/5] Installing prerequisites..."
apt-get update -y
apt-get install -y curl gnupg ca-certificates jq

echo "[2/5] Configuring Proxmox VE 9 (Trixie) open-source repository..."
curl -fsSL "$KEY_URL" -o "$KEYRING"
cat <<'EOF' > /etc/apt/sources.list.d/cero-ve-pve.sources
Types: deb
URIs: http://download.proxmox.com/debian/pve
Suites: trixie
Components: pve-no-subscription
Signed-By: /usr/share/keyrings/proxmox-archive-keyring.gpg
EOF

echo "[3/5] Installing PVE 9 kernel and virtualization stack..."
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get full-upgrade -y
DEBIAN_FRONTEND=noninteractive apt-get install -y proxmox-default-kernel proxmox-ve postfix open-iscsi chrony

echo "[4/5] Installing Cero VE Rust binary package from GitHub Releases..."
RELEASE_JSON=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest")
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

URL=$(echo "$RELEASE_JSON" | jq -r '.assets[] | select(.name | startswith("cero-ve_") and endswith(".deb")) | .browser_download_url' | sort -V | tail -n1)
if [ -n "$URL" ] && [ "$URL" != "null" ]; then
  curl -fsSL "$URL" -o "${TMP_DIR}/cero-ve.deb"
  apt-get install -y "${TMP_DIR}/cero-ve.deb"
else
  echo "Error: cero-ve_*_amd64.deb not found in latest GitHub Release." >&2
  exit 1
fi

echo "[5/5] Cleaning up..."
apt-get remove -y os-prober || true

echo ""
echo "Cero VE installation complete. Reboot into the Proxmox/Cero VE kernel:"
echo "  systemctl reboot"
echo "After reboot, open https://$(hostname -I | awk '{print $1}'):8006"
