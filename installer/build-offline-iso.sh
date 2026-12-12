#!/usr/bin/env bash
set -euo pipefail

# Cero VE Pro Offline SquashFS ISO Builder (Debian 13 Trixie + PVE 9 + Rust TUI Installer)
VERSION="${1:-0.1.0}"
DEB_PATH="${2:-build/cero-ve.deb}"
INSTALLER_BIN="${3:-build/cero-installer}"
OUT_DIR="${4:-build}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Error: build-offline-iso.sh must run as root." >&2
  exit 1
fi

for f in "$DEB_PATH" "$INSTALLER_BIN"; do
  if [ ! -f "$f" ]; then
    echo "Error: required artifact not found: $f" >&2
    exit 1
  fi
done

WORK_DIR=$(mktemp -d /tmp/cero-iso-XXXXXX)
ISO_ROOT="${WORK_DIR}/iso"
BASE_ROOT="${WORK_DIR}/base-rootfs"
LIVE_ROOT="${WORK_DIR}/live-rootfs"

cleanup() {
  for root in "$BASE_ROOT" "$LIVE_ROOT"; do
    for m in dev/shm dev/pts dev proc sys run; do
      umount -lf "${root}/${m}" 2>/dev/null || true
    done
    umount -lf "$root" 2>/dev/null || true
  done
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

mkdir -p "${ISO_ROOT}/live" "${ISO_ROOT}/boot/grub" "$OUT_DIR"

mount_chroot() {
  local root="$1"
  # Bind-mount root onto itself so unshare --propagation private (zz-proxmox-boot) works in chroot
  mount --bind "$root" "$root"
  mount --make-rprivate "$root"
  chmod 1777 "${root}/tmp"
  mkdir -p "${root}/run" "${root}/dev/shm" "${root}/etc/initramfs-tools/conf.d"
  touch "${root}/etc/fstab"
  ln -sf /proc/self/mounts "${root}/etc/mtab"
  echo "RESUME=none" > "${root}/etc/initramfs-tools/conf.d/resume"
  mount --bind /dev "${root}/dev"
  mount --bind /dev/pts "${root}/dev/pts"
  mount -t tmpfs tmpfs "${root}/dev/shm"
  mount -t proc proc "${root}/proc"
  mount -t sysfs sysfs "${root}/sys"
  mount -t tmpfs tmpfs "${root}/run"
  cat <<'EOF' > "${root}/usr/sbin/policy-rc.d"
#!/bin/sh
exit 101
EOF
  chmod 0755 "${root}/usr/sbin/policy-rc.d"
}

umount_chroot() {
  local root="$1"
  rm -f "${root}/usr/sbin/policy-rc.d"
  for m in dev/shm dev/pts dev proc sys run; do
    umount -lf "${root}/${m}" 2>/dev/null || true
  done
  umount -lf "$root" 2>/dev/null || true
}

echo "=== [1/4] Bootstrapping Cero VE Base OS (Debian 13 Trixie + PVE 9) ==="
if [ ! -f /usr/share/debootstrap/scripts/trixie ]; then
  ln -sf /usr/share/debootstrap/scripts/sid /usr/share/debootstrap/scripts/trixie
fi
debootstrap --arch=amd64 trixie "$BASE_ROOT" http://deb.debian.org/debian

echo 'Acquire::ForceIPv4 "true";' > "${BASE_ROOT}/etc/apt/apt.conf.d/99force-ipv4"
echo "cerove" > "${BASE_ROOT}/etc/hostname"
cat <<'EOF' > "${BASE_ROOT}/etc/hosts"
127.0.0.1 localhost
127.0.1.1 cerove.local cerove
EOF

mount_chroot "$BASE_ROOT"

chroot "$BASE_ROOT" /bin/bash -e <<'CHROOT_BASE'
export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C.UTF-8
export LANG=C.UTF-8
apt-get update
apt-get install -y \
  ca-certificates curl gnupg openssh-server sudo jq \
  ifupdown2 chrony locales grub-common grub-pc-bin grub-efi-amd64-bin \
  debconf-utils zstd busybox e2fsprogs initramfs-tools

echo "postfix postfix/main_mailer_type select No configuration" | debconf-set-selections

curl -fsSL https://enterprise.proxmox.com/debian/proxmox-archive-keyring-trixie.gpg \
  -o /usr/share/keyrings/proxmox-archive-keyring.gpg

cat <<'SRC' > /etc/apt/sources.list.d/cero-ve-pve.sources
Types: deb
URIs: http://download.proxmox.com/debian/pve
Suites: trixie
Components: pve-no-subscription
Signed-By: /usr/share/keyrings/proxmox-archive-keyring.gpg
SRC

apt-get update
apt-get install -y proxmox-default-kernel
apt-get install -y proxmox-ve postfix open-iscsi

apt-get remove -y os-prober || true
mkdir -p /etc/ssh/sshd_config.d
echo "PermitRootLogin yes" > /etc/ssh/sshd_config.d/99-cero-root.conf
CHROOT_BASE

cp "$DEB_PATH" "${BASE_ROOT}/tmp/cero-ve.deb"
chroot "$BASE_ROOT" /bin/bash -e <<'CHROOT_CERO'
export DEBIAN_FRONTEND=noninteractive
apt-get install -y /tmp/cero-ve.deb
rm -f /tmp/cero-ve.deb
apt-get clean
rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*
CHROOT_CERO

umount_chroot "$BASE_ROOT"

echo "=== [2/4] Compressing Offline Base Image (cero-ve-base.squashfs) ==="
mksquashfs "$BASE_ROOT" "${ISO_ROOT}/live/cero-ve-base.squashfs" -comp zstd -b 1M -noappend
rm -rf "$BASE_ROOT"

echo "=== [3/4] Bootstrapping Live Installer Environment (Rust TUI) ==="
debootstrap --arch=amd64 trixie "$LIVE_ROOT" http://deb.debian.org/debian
echo 'Acquire::ForceIPv4 "true";' > "${LIVE_ROOT}/etc/apt/apt.conf.d/99force-ipv4"
echo "cero-installer" > "${LIVE_ROOT}/etc/hostname"

mount_chroot "$LIVE_ROOT"

chroot "$LIVE_ROOT" /bin/bash -e <<'CHROOT_LIVE'
export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C.UTF-8
export LANG=C.UTF-8
apt-get update
apt-get install -y \
  zstd busybox e2fsprogs initramfs-tools parted dosfstools \
  squashfs-tools util-linux iproute2 kbd ncurses-term \
  linux-image-amd64 live-boot
apt-get clean
rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*
CHROOT_LIVE

umount_chroot "$LIVE_ROOT"

install -m 0755 "$INSTALLER_BIN" "${LIVE_ROOT}/usr/bin/cero-installer"
mkdir -p "${LIVE_ROOT}/etc/systemd/system/getty@tty1.service.d"
cat <<'EOF' > "${LIVE_ROOT}/etc/systemd/system/getty@tty1.service.d/override.conf"
[Service]
ExecStart=
ExecStart=-/usr/bin/cero-installer
Environment=TERM=xterm-256color
StandardInput=tty
StandardOutput=tty
StandardError=tty
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
Restart=always
EOF

# Extract live kernel & initrd
cp "${LIVE_ROOT}"/boot/vmlinuz-* "${ISO_ROOT}/live/vmlinuz"
cp "${LIVE_ROOT}"/boot/initrd.img-* "${ISO_ROOT}/live/initrd.img"

mksquashfs "$LIVE_ROOT" "${ISO_ROOT}/live/filesystem.squashfs" -comp zstd -b 1M -noappend
rm -rf "$LIVE_ROOT"

echo "=== [4/4] Building Hybrid BIOS+UEFI Bootable ISO ==="
cat <<'EOF' > "${ISO_ROOT}/boot/grub/grub.cfg"
set default=0
set timeout=5
set color_normal=light-gray/black
set color_highlight=black/light-cyan

menuentry "Install Cero VE (Offline Rust Installer - Hostname: cerove)" {
    linux /live/vmlinuz boot=live quiet splash
    initrd /live/initrd.img
}

menuentry "Install Cero VE (Verbose Debug Mode)" {
    linux /live/vmlinuz boot=live
    initrd /live/initrd.img
}
EOF

OUT_ISO="${OUT_DIR}/cero-ve-${VERSION}-amd64.iso"
VOL_ID=$(echo "CERO_VE_${VERSION}" | tr '[:lower:]+.-' '[:upper:]___' | cut -c1-32)

grub-mkrescue -o "$OUT_ISO" "$ISO_ROOT" -- -volid "$VOL_ID"

(
  cd "$OUT_DIR"
  sha256sum "$(basename "$OUT_ISO")" > SHA256SUMS
)

ls -lh "$OUT_ISO" "${OUT_DIR}/SHA256SUMS"
