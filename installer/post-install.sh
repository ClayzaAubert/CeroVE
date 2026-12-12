#!/usr/bin/env bash
set -euo pipefail

# Executed inside /target during Debian installer late_command.
# Registers a one-shot systemd unit to install PVE 9 + cero-ve on first boot.

cat <<'EOF' > /usr/local/sbin/cero-ve-bootstrap.sh
#!/usr/bin/env bash
set -euo pipefail

LOG="/var/log/cero-ve-bootstrap.log"
exec > >(tee -a "$LOG") 2>&1

echo "=== Cero VE First-Boot Bootstrap Starting ==="
KEYRING="/usr/share/keyrings/proxmox-archive-keyring.gpg"
KEY_URL="https://enterprise.proxmox.com/debian/proxmox-archive-keyring-trixie.gpg"

# Ensure /etc/hosts resolves hostname to a non-loopback IP if available
HOST_SHORT=$(hostname -s)
HOST_IP=$(hostname -I | awk '{print $1}')
if [ -n "${HOST_IP:-}" ] && ! grep -q "$HOST_IP" /etc/hosts; then
  sed -i '/127\.0\.1\.1/d' /etc/hosts
  echo "${HOST_IP} ${HOST_SHORT}.local ${HOST_SHORT}" >> /etc/hosts
fi

curl -fsSL "$KEY_URL" -o "$KEYRING"
cat <<'SRC' > /etc/apt/sources.list.d/cero-ve-pve.sources
Types: deb
URIs: http://download.proxmox.com/debian/pve
Suites: trixie
Components: pve-no-subscription
Signed-By: /usr/share/keyrings/proxmox-archive-keyring.gpg
SRC

apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get full-upgrade -y
DEBIAN_FRONTEND=noninteractive apt-get install -y proxmox-default-kernel proxmox-ve postfix open-iscsi chrony

if [ -f /opt/cero-ve-setup/cero-ve.deb ]; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y /opt/cero-ve-setup/cero-ve.deb
fi

apt-get remove -y os-prober || true
systemctl disable cero-ve-bootstrap.service || true
rm -f /etc/systemd/system/cero-ve-bootstrap.service

echo "=== Cero VE Bootstrap Complete. Rebooting into PVE 9 Kernel ==="
systemctl reboot
EOF

chmod 0755 /usr/local/sbin/cero-ve-bootstrap.sh

cat <<'EOF' > /etc/systemd/system/cero-ve-bootstrap.service
[Unit]
Description=Cero VE First-Boot Hypervisor Bootstrap
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/cero-ve-bootstrap.sh
StandardOutput=journal+console
StandardError=journal+console

[Install]
WantedBy=multi-user.target
EOF

systemctl enable cero-ve-bootstrap.service
