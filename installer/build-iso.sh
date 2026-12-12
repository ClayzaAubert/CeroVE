#!/usr/bin/env bash
set -euo pipefail

# Builds a bootable hybrid BIOS+UEFI Cero VE Installer ISO based on Debian 13 (Trixie) netinst.
VERSION="${1:-0.1.0}"
DEB_PATH="${2:-build/cero-ve.deb}"
OUT_DIR="${3:-build}"

if [ ! -f "$DEB_PATH" ]; then
  echo "Error: Debian package not found at ${DEB_PATH}" >&2
  exit 1
fi

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT

BASE_URL="https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/"
echo "[1/5] Resolving latest Debian 13 (Trixie) netinst ISO..."
ISO_NAME=$(curl -fsSL "$BASE_URL" | grep -oE 'debian-13\.[0-9]+\.[0-9]+-amd64-netinst\.iso' | head -n1)
if [ -z "$ISO_NAME" ]; then
  echo "Error: could not find Debian 13 netinst ISO at ${BASE_URL}" >&2
  exit 1
fi

ORIG_ISO="${WORK_DIR}/${ISO_NAME}"
echo "[2/5] Downloading ${ISO_NAME}..."
curl -fsSL -o "$ORIG_ISO" "${BASE_URL}${ISO_NAME}"

ISO_ROOT="${WORK_DIR}/iso-root"
mkdir -p "$ISO_ROOT"
echo "[3/5] Extracting ISO..."
xorriso -osirrox on -indev "$ORIG_ISO" -extract / "$ISO_ROOT" >/dev/null 2>&1
chmod -R u+w "$ISO_ROOT"

# Extract MBR hybrid boot template from original ISO
MBR_BIN="${WORK_DIR}/isohdpfx.bin"
dd if="$ORIG_ISO" bs=1 count=432 of="$MBR_BIN" status=none

echo "[4/5] Injecting Cero VE preseed, bootstrap, and .deb..."
mkdir -p "${ISO_ROOT}/cero-ve"
cp "$DEB_PATH" "${ISO_ROOT}/cero-ve/cero-ve.deb"
cp installer/preseed.cfg "${ISO_ROOT}/cero-ve/preseed.cfg"
cp installer/post-install.sh "${ISO_ROOT}/cero-ve/post-install.sh"
chmod 0755 "${ISO_ROOT}/cero-ve/post-install.sh"

# Update UEFI GRUB menu to boot Cero VE installer by default
if [ -f "${ISO_ROOT}/boot/grub/grub.cfg" ]; then
  cat <<'EOF' > "${ISO_ROOT}/boot/grub/grub.cfg"
set default=0
set timeout=5

menuentry 'Install Cero VE (Debian 13 / PVE 9 - Automated)' {
    set background_color=black
    linux    /install.amd/vmlinuz vga=788 auto=true priority=high file=/cdrom/cero-ve/preseed.cfg --- quiet
    initrd   /install.amd/initrd.gz
}

menuentry 'Install Cero VE (Graphical Guided)' {
    set background_color=black
    linux    /install.amd/vmlinuz vga=788 file=/cdrom/cero-ve/preseed.cfg --- quiet
    initrd   /install.amd/gtk/initrd.gz
}
EOF
fi

# Update Legacy BIOS ISOLINUX menu
if [ -f "${ISO_ROOT}/isolinux/txt.cfg" ]; then
  cat <<'EOF' > "${ISO_ROOT}/isolinux/txt.cfg"
default cero
label cero
	menu label ^Install Cero VE (Debian 13 / PVE 9)
	menu default
	kernel /install.amd/vmlinuz
	append vga=788 initrd=/install.amd/initrd.gz auto=true priority=high file=/cdrom/cero-ve/preseed.cfg --- quiet
EOF
fi

# Refresh md5sum.txt
(
  cd "$ISO_ROOT"
  find . -type f ! -name md5sum.txt -print0 | xargs -0 md5sum > md5sum.txt
)

mkdir -p "$OUT_DIR"
OUT_ISO="${OUT_DIR}/cero-ve-${VERSION}-amd64.iso"
VOL_ID=$(echo "CERO_VE_${VERSION}" | tr '[:lower:]+.-' '[:upper:]___' | cut -c1-32)

echo "[5/5] Repacking hybrid BIOS+UEFI ISO -> ${OUT_ISO}..."
xorriso -as mkisofs \
  -r -V "$VOL_ID" \
  -o "$OUT_ISO" \
  -J -joliet-long -cache-inodes \
  -isohybrid-mbr "$MBR_BIN" \
  -b isolinux/isolinux.bin \
  -c isolinux/boot.cat \
  -boot-load-size 4 -boot-info-table -no-emul-boot \
  -eltorito-alt-boot \
  -e boot/grub/efi.img \
  -no-emul-boot -isohybrid-gpt-basdat \
  "$ISO_ROOT"

(
  cd "$OUT_DIR"
  sha256sum "$(basename "$OUT_ISO")" > SHA256SUMS
)

ls -lh "$OUT_ISO" "${OUT_DIR}/SHA256SUMS"
