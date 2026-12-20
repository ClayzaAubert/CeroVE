use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::{Html, IntoResponse};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::json;

const DEFAULT_FQDN: &str = "cerove.home.arpa";
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const SQUASHFS_PATH: &str = "/run/live/medium/live/cero-ve-base.squashfs";

const INSTALLER_HTML: &str = include_str!("../assets/installer.html");
const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");
const OPEN_SANS_WOFF2: &[u8] = include_bytes!("../assets/open-sans-latin.woff2");
const LICENSE_TXT: &str = include_str!("../../LICENSE");

#[derive(Debug, Clone, Serialize)]
struct DiskInfo {
    device: String,
    size: String,
    size_gb: u64,
    model: String,
    tran: String,
}

#[derive(Debug, Clone, Serialize)]
struct NicInfo {
    name: String,
    mac: String,
    is_up: bool,
    is_wireless: bool,
    ipv4_cidr: String,
}

#[derive(Debug, Clone, Serialize)]
struct LiveNetDefaults {
    ip_cidr: String,
    gateway: String,
    dns: String,
}

#[derive(Debug, Clone, Serialize)]
struct FsCapabilities {
    ext4: bool,
    ext4_lvm: bool,
    xfs_lvm: bool,
    btrfs: bool,
    zfs: bool,
}

#[derive(Debug, Clone, Serialize)]
struct TimezoneEntry {
    cc: String,
    tz: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LvmSizes {
    swap_gb: u64,
    root_gb: u64,
    minfree_gb: u64,
    data_gb: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ValidatedDiskOpts {
    fs: String,
    hdsize_gb: u64, // 0 means full disk ("100%")
    swapsize_gb: u64,
    maxroot_gb: u64,
    minfree_gb: u64,
    maxvz_gb: u64,
    compress: String,
    ashift: u8,
    arc_max_mb: u64,
}

#[derive(Debug, Clone)]
struct InstallParams {
    disks: Vec<String>,
    fs_type: String,
    hdsize_gb: u64,
    swapsize_gb: u64,
    maxroot_gb: u64,
    minfree_gb: u64,
    maxvz_gb: u64,
    compress: String,
    ashift: u8,
    arc_max_mb: u64,
    country: String,
    timezone: String,
    keyboard: String,
    email: String,
    fqdn: String,
    hostname: String,
    nic: String,
    password: String,
    static_mode: bool,
    static_ip: String,
    gateway: String,
    dns: String,
}

#[derive(Debug, Clone, Serialize)]
struct ProgressState {
    status: String,
    pct: u16,
    msg: String,
    logs: Vec<String>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WebInstallRequest {
    disk: Option<String>,
    disks: Option<Vec<String>>,
    fs_type: Option<String>,
    hdsize_gb: Option<u64>,
    swapsize_gb: Option<u64>,
    maxroot_gb: Option<u64>,
    minfree_gb: Option<u64>,
    maxvz_gb: Option<u64>,
    compress: Option<String>,
    ashift: Option<u8>,
    arc_max_mb: Option<u64>,
    country: Option<String>,
    timezone: Option<String>,
    keyboard: Option<String>,
    email: Option<String>,
    hostname: Option<String>,
    nic: Option<String>,
    password: String,
    net_mode: String,
    static_ip: Option<String>,
    gateway: Option<String>,
    dns: Option<String>,
}

fn format_bytes_human(bytes: u64) -> String {
    let gib = bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    if gib >= 1024.0 {
        format!("{:.2} TiB", gib / 1024.0)
    } else if gib >= 1.0 {
        format!("{:.1} GiB", gib)
    } else {
        format!("{:.0} MiB", bytes as f64 / (1024.0 * 1024.0))
    }
}

fn detect_disks() -> Vec<DiskInfo> {
    let Ok(output) = Command::new("lsblk")
        .args(["-dbnpo", "NAME,SIZE,TRAN,TYPE,MODEL"])
        .output()
    else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut disks = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 3 {
            continue;
        }
        // lsblk omits empty TRAN column, so locate the "disk" token explicitly
        let Some(type_idx) = parts.iter().position(|p| *p == "disk") else {
            continue;
        };
        if type_idx < 2 {
            continue;
        }
        let dev = parts[0].to_string();
        let bytes = parts[1].parse::<u64>().unwrap_or(0);
        let tran = if type_idx >= 3 { parts[2].to_string() } else { String::new() };
        let model = if type_idx + 1 < parts.len() {
            parts[type_idx + 1..].join(" ")
        } else {
            "Local Disk".to_string()
        };
        disks.push(DiskInfo {
            device: dev,
            size: format_bytes_human(bytes),
            size_gb: bytes / (1024 * 1024 * 1024),
            model,
            tran,
        });
    }
    disks
}

fn has_cmd(name: &str) -> bool {
    Command::new("sh")
        .args(["-c", &format!("command -v {name} >/dev/null 2>&1")])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn detect_fs_caps() -> FsCapabilities {
    let has_lvm = has_cmd("pvcreate") && has_cmd("vgcreate") && has_cmd("lvcreate");
    FsCapabilities {
        ext4: true,
        ext4_lvm: has_lvm,
        xfs_lvm: has_lvm && has_cmd("mkfs.xfs"),
        btrfs: has_cmd("mkfs.btrfs"),
        zfs: has_cmd("zpool"),
    }
}

fn detect_ram_gb() -> u64 {
    fs::read_to_string("/proc/meminfo")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("MemTotal:"))
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|kb| kb.parse::<u64>().ok())
        })
        .map(|kb| (kb / (1024 * 1024)).max(1))
        .unwrap_or(4)
}

fn parse_zone1970_tab(raw: &str) -> Vec<TimezoneEntry> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = t.split('\t').collect();
        if cols.len() >= 3 {
            let cc = cols[0].split(',').next().unwrap_or("").trim().to_string();
            let tz = cols[2].trim().to_string();
            if !tz.is_empty() {
                out.push(TimezoneEntry { cc, tz });
            }
        }
    }
    out.sort_by(|a, b| a.tz.cmp(&b.tz));
    out.dedup_by(|a, b| a.tz == b.tz);
    out
}

fn load_timezones() -> Vec<TimezoneEntry> {
    if let Ok(raw) = fs::read_to_string("/usr/share/zoneinfo/zone1970.tab") {
        let parsed = parse_zone1970_tab(&raw);
        if !parsed.is_empty() {
            return parsed;
        }
    }
    vec![
        ("ID", "Asia/Jakarta"), ("ID", "Asia/Makassar"), ("ID", "Asia/Jayapura"),
        ("SG", "Asia/Singapore"), ("MY", "Asia/Kuala_Lumpur"), ("TH", "Asia/Bangkok"),
        ("VN", "Asia/Ho_Chi_Minh"), ("PH", "Asia/Manila"), ("JP", "Asia/Tokyo"),
        ("KR", "Asia/Seoul"), ("HK", "Asia/Hong_Kong"), ("IN", "Asia/Kolkata"),
        ("AU", "Australia/Sydney"), ("NZ", "Pacific/Auckland"),
        ("US", "America/New_York"), ("US", "America/Chicago"), ("US", "America/Los_Angeles"),
        ("CA", "America/Toronto"), ("BR", "America/Sao_Paulo"),
        ("GB", "Europe/London"), ("DE", "Europe/Berlin"), ("NL", "Europe/Amsterdam"),
        ("FR", "Europe/Paris"), ("ES", "Europe/Madrid"), ("IT", "Europe/Rome"),
        ("CH", "Europe/Zurich"), ("SE", "Europe/Stockholm"), ("UTC", "UTC"),
    ]
    .into_iter()
    .map(|(cc, tz)| TimezoneEntry { cc: cc.into(), tz: tz.into() })
    .collect()
}

#[derive(Clone, Debug)]
struct NicCandidate {
    name: String,
    has_device: bool,
    is_bridge: bool,
    is_wireless: bool,
    is_eth: bool,
    is_up: bool,
}

fn is_virtual_nic_name(name: &str) -> bool {
    name == "lo"
        || [
            "vmbr", "lxcbr", "virbr", "docker", "br-", "veth", "tap", "tun", "wg", "sit", "gre",
            "dummy", "bond",
        ]
        .iter()
        .any(|p| name.starts_with(p))
}

fn pick_primary_nic(candidates: &[NicCandidate]) -> String {
    let mut phys: Vec<&NicCandidate> = candidates
        .iter()
        .filter(|c| c.has_device && !c.is_bridge && c.is_eth && !is_virtual_nic_name(&c.name))
        .collect();
    phys.sort_by(|a, b| a.name.cmp(&b.name));
    phys.iter()
        .find(|c| !c.is_wireless && c.is_up)
        .or_else(|| phys.iter().find(|c| !c.is_wireless))
        .or_else(|| phys.iter().find(|c| c.is_up))
        .or_else(|| phys.first())
        .map(|c| c.name.clone())
        .unwrap_or_else(|| "enp0s3".to_string())
}

fn detect_primary_nic() -> String {
    let mut candidates = Vec::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let base = format!("/sys/class/net/{name}");
            let has_device = Path::new(&format!("{base}/device")).exists();
            let is_bridge = Path::new(&format!("{base}/bridge")).is_dir();
            let is_wireless =
                Path::new(&format!("{base}/wireless")).exists() || name.starts_with("wl");
            let is_eth = fs::read_to_string(format!("{base}/type"))
                .map(|s| s.trim() == "1")
                .unwrap_or(true);
            let is_up = fs::read_to_string(format!("{base}/operstate"))
                .map(|s| s.trim() == "up")
                .unwrap_or(false)
                || fs::read_to_string(format!("{base}/carrier"))
                    .map(|s| s.trim() == "1")
                    .unwrap_or(false);
            candidates.push(NicCandidate { name, has_device, is_bridge, is_wireless, is_eth, is_up });
        }
    }
    pick_primary_nic(&candidates)
}

fn parse_ip_addr_cidr(out: &str) -> Option<String> {
    out.lines().find_map(|line| {
        let toks: Vec<&str> = line.split_whitespace().collect();
        toks.iter()
            .position(|t| *t == "inet")
            .and_then(|i| toks.get(i + 1))
            .map(|s| s.to_string())
    })
}

fn parse_ip_route_gw(out: &str) -> Option<String> {
    out.lines()
        .find(|l| l.starts_with("default "))
        .and_then(|l| {
            let toks: Vec<&str> = l.split_whitespace().collect();
            toks.iter()
                .position(|t| *t == "via")
                .and_then(|i| toks.get(i + 1))
                .map(|s| s.to_string())
        })
}

fn parse_resolv_dns(raw: &str) -> Option<String> {
    raw.lines()
        .map(str::trim)
        .find(|l| l.starts_with("nameserver "))
        .and_then(|l| l.split_whitespace().nth(1))
        .filter(|ip| ip.contains('.') || ip.contains(':'))
        .map(|s| s.to_string())
}

fn detect_nic_ipv4(name: &str) -> String {
    Command::new("ip")
        .args(["-4", "-o", "addr", "show", "dev", name, "scope", "global"])
        .output()
        .ok()
        .and_then(|o| parse_ip_addr_cidr(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

fn detect_all_nics() -> Vec<NicInfo> {
    let mut nics = Vec::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let base = format!("/sys/class/net/{name}");
            let has_device = Path::new(&format!("{base}/device")).exists();
            let is_bridge = Path::new(&format!("{base}/bridge")).is_dir();
            let is_eth = fs::read_to_string(format!("{base}/type"))
                .map(|s| s.trim() == "1")
                .unwrap_or(true);
            if !has_device || is_bridge || !is_eth || is_virtual_nic_name(&name) {
                continue;
            }
            let is_wireless =
                Path::new(&format!("{base}/wireless")).exists() || name.starts_with("wl");
            let is_up = fs::read_to_string(format!("{base}/operstate"))
                .map(|s| s.trim() == "up")
                .unwrap_or(false)
                || fs::read_to_string(format!("{base}/carrier"))
                    .map(|s| s.trim() == "1")
                    .unwrap_or(false);
            let mac = fs::read_to_string(format!("{base}/address"))
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            let ipv4_cidr = detect_nic_ipv4(&name);
            nics.push(NicInfo { name, mac, is_up, is_wireless, ipv4_cidr });
        }
    }
    nics.sort_by(|a, b| {
        a.is_wireless
            .cmp(&b.is_wireless)
            .then_with(|| b.is_up.cmp(&a.is_up))
            .then_with(|| a.name.cmp(&b.name))
    });
    nics
}

fn detect_live_net_defaults(nics: &[NicInfo], preferred_nic: &str) -> LiveNetDefaults {
    let ip_cidr = nics
        .iter()
        .find(|n| n.name == preferred_nic && !n.ipv4_cidr.is_empty())
        .or_else(|| nics.iter().find(|n| !n.ipv4_cidr.is_empty()))
        .map(|n| n.ipv4_cidr.clone())
        .unwrap_or_default();
    let gateway = Command::new("ip")
        .args(["-4", "route", "show", "default"])
        .output()
        .ok()
        .and_then(|o| parse_ip_route_gw(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default();
    let dns = fs::read_to_string("/etc/resolv.conf")
        .ok()
        .and_then(|s| parse_resolv_dns(&s))
        .unwrap_or_else(|| "1.1.1.1".to_string());
    LiveNetDefaults { ip_cidr, gateway, dns }
}

pub fn parse_fqdn(raw: &str) -> Result<(String, String), String> {
    let fqdn = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if fqdn.is_empty() || fqdn.len() > 253 {
        return Err("Hostname (FQDN) is required (max 253 chars).".into());
    }
    for label in fqdn.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            return Err("Invalid hostname (use letters, digits, hyphens, and dots only).".into());
        }
    }
    let short = fqdn.split('.').next().unwrap_or("cerove").to_string();
    Ok((fqdn, short))
}

pub fn sanitize_timezone(tz: &str) -> Result<String, String> {
    let t = tz.trim();
    if t.is_empty() || t.len() > 64 || t.contains("..") || t.starts_with('/') || t.ends_with('/') {
        return Err("Invalid timezone.".into());
    }
    if !t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '+')) {
        return Err("Invalid characters in timezone.".into());
    }
    Ok(t.to_string())
}

pub fn sanitize_keyboard(kbd: &str) -> Result<String, String> {
    let k = kbd.trim().to_ascii_lowercase();
    match k.as_str() {
        "us" | "gb" | "de" | "fr" | "es" | "it" | "jp" | "pt" | "br" | "nl" | "ch" | "se"
        | "no" | "dk" | "fi" | "pl" | "ru" => Ok(k),
        "id" | "au" => Ok("us".into()),
        _ => Err("Unsupported keyboard layout.".into()),
    }
}

pub fn sanitize_compress(raw: &str) -> Result<String, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "" | "off" => Ok("off".into()),
        "on" => Ok("on".into()),
        "lz4" => Ok("lz4".into()),
        "gzip" => Ok("gzip".into()),
        "zstd" => Ok("zstd".into()),
        "lzo" => Ok("lzo".into()),
        "zlib" => Ok("zlib".into()),
        _ => Err("Unsupported compression algorithm.".into()),
    }
}

pub fn validate_email(email: &str) -> Result<String, String> {
    let e = email.trim();
    if e.is_empty() || e.len() > 160 || e.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Valid administrator E-Mail address is required.".into());
    }
    let Some((local, domain)) = e.split_once('@') else {
        return Err("E-Mail address must include '@'.".into());
    };
    if local.is_empty() || !domain.contains('.') || domain.starts_with('.') || domain.ends_with('.') {
        return Err("Invalid E-Mail domain.".into());
    }
    Ok(e.to_string())
}

fn validate_ipv4_addr(ip: &str) -> bool {
    let parts: Vec<&str> = ip.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.parse::<u8>().is_ok())
}

pub fn validate_ipv4_cidr(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    let Some((ip, pfx)) = t.split_once('/') else {
        return Err("Static IP must include CIDR prefix (e.g. 192.168.1.50/24).".into());
    };
    let Ok(bits) = pfx.parse::<u8>() else {
        return Err("Invalid CIDR prefix.".into());
    };
    if !validate_ipv4_addr(ip) || bits == 0 || bits > 32 {
        return Err("Invalid IPv4/CIDR address.".into());
    }
    Ok(t.to_string())
}

pub fn validate_optional_ipv4(raw: &str, label: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok(String::new());
    }
    if !validate_ipv4_addr(t) {
        return Err(format!("Invalid {label} IPv4 address."));
    }
    Ok(t.to_string())
}

fn is_lvm_fs(fs: &str) -> bool {
    matches!(fs, "ext4-lvm" | "xfs-lvm")
}

fn is_zfs_fs(fs: &str) -> bool {
    matches!(fs, "zfs" | "zfs-raid0" | "zfs-raid1" | "zfs-raid10" | "zfs-raidz1" | "zfs-raidz2" | "zfs-raidz3")
}

fn min_disks_for_fs(fs: &str) -> usize {
    match fs {
        "btrfs-raid0" | "btrfs-raid1" | "zfs-raid0" | "zfs-raid1" => 2,
        "zfs-raidz1" => 3,
        "btrfs-raid10" | "zfs-raid10" | "zfs-raidz2" => 4,
        "zfs-raidz3" => 5,
        _ => 1,
    }
}

fn build_zfs_pool_create_args(
    ashift: u8,
    compress: &str,
    use_grub2_compat: bool,
    vdevs: &[String],
) -> Vec<String> {
    let ashift_s = format!("ashift={}", ashift.clamp(9, 16));
    let zfs_comp = match compress {
        "lz4" | "gzip" | "on" | "off" => compress,
        "zstd" if !use_grub2_compat => "zstd",
        _ => "lz4",
    };
    let mut args: Vec<String> = vec![
        "create".into(), "-f".into(),
        "-o".into(), ashift_s,
        "-o".into(), "autotrim=on".into(),
    ];
    if use_grub2_compat {
        // GRUB2 rejects large_dnode, so never pass dnodesize=auto with compatibility=grub2
        args.push("-o".into());
        args.push("compatibility=grub2".into());
    }
    args.extend([
        "-O".into(), "acltype=posixacl".into(),
        "-O".into(), "xattr=sa".into(),
        "-O".into(), format!("compression={zfs_comp}"),
        "-O".into(), "relatime=on".into(),
        "-O".into(), "atime=off".into(),
        "-O".into(), "mountpoint=none".into(),
        "-R".into(), "/target".into(),
        "rpool".into(),
    ]);
    args.extend(vdevs.iter().cloned());
    args
}

fn build_zfs_vdev_args(fs: &str, parts: &[String]) -> Result<Vec<String>, String> {
    let min = min_disks_for_fs(fs);
    if parts.len() < min {
        return Err(format!("{fs} requires at least {min} disk(s)."));
    }
    let mut out = Vec::new();
    match fs {
        "zfs" | "zfs-raid0" => out.extend(parts.iter().cloned()),
        "zfs-raid1" => {
            out.push("mirror".into());
            out.extend(parts.iter().cloned());
        }
        "zfs-raid10" => {
            if parts.len() % 2 != 0 {
                return Err("zfs-raid10 requires an even number of disks (4, 6, 8...).".into());
            }
            for pair in parts.chunks(2) {
                out.push("mirror".into());
                out.push(pair[0].clone());
                out.push(pair[1].clone());
            }
        }
        "zfs-raidz1" => {
            out.push("raidz1".into());
            out.extend(parts.iter().cloned());
        }
        "zfs-raidz2" => {
            out.push("raidz2".into());
            out.extend(parts.iter().cloned());
        }
        "zfs-raidz3" => {
            out.push("raidz3".into());
            out.extend(parts.iter().cloned());
        }
        other => return Err(format!("Unsupported ZFS layout '{other}'")),
    }
    Ok(out)
}

fn compute_lvm_sizes(
    total_gb: u64,
    ram_gb: u64,
    swap_opt: Option<u64>,
    maxroot_opt: Option<u64>,
    minfree_opt: Option<u64>,
    maxvz_opt: Option<u64>,
) -> Result<LvmSizes, String> {
    let usable_gb = total_gb.saturating_sub(1); // BIOS + EFI + metadata margin
    let default_swap = (ram_gb / 2).clamp(2, 8).min(total_gb / 4);
    let swap_gb = swap_opt.unwrap_or(default_swap);
    if swap_gb > total_gb / 2 {
        return Err("Swap size cannot exceed half of hdsize.".into());
    }
    let default_root = (total_gb / 4)
        .clamp(8, 96)
        .min(usable_gb.saturating_sub(swap_gb));
    let root_gb = maxroot_opt.filter(|v| *v > 0).unwrap_or(default_root);
    if root_gb < 4 || root_gb + swap_gb > usable_gb {
        return Err("maxroot + swapsize exceeds usable hdsize for LVM-Thin.".into());
    }
    let default_minfree = (total_gb / 8).min(16);
    let minfree_gb = minfree_opt.unwrap_or(default_minfree);
    let avail = usable_gb.saturating_sub(root_gb + swap_gb + minfree_gb);
    let data_gb = match maxvz_opt {
        Some(m) if m > 0 => avail.min(m),
        _ => avail,
    };
    Ok(LvmSizes { swap_gb, root_gb, minfree_gb, data_gb })
}

fn validate_disk_options(
    fs_type: &str,
    disk_gb: u64,
    ram_gb: u64,
    hdsize_opt: Option<u64>,
    swapsize_opt: Option<u64>,
    maxroot_opt: Option<u64>,
    minfree_opt: Option<u64>,
    maxvz_opt: Option<u64>,
    compress_opt: &str,
    ashift_opt: Option<u8>,
    arc_max_opt: Option<u64>,
) -> Result<ValidatedDiskOpts, String> {
    let fs = match fs_type.trim() {
        "" | "ext4-lvm" => "ext4-lvm",
        "xfs-lvm" => "xfs-lvm",
        "ext4" => "ext4",
        "btrfs" => "btrfs",
        "btrfs-raid0" => "btrfs-raid0",
        "btrfs-raid1" => "btrfs-raid1",
        "btrfs-raid10" => "btrfs-raid10",
        "zfs" => "zfs",
        "zfs-raid0" => "zfs-raid0",
        "zfs-raid1" => "zfs-raid1",
        "zfs-raid10" => "zfs-raid10",
        "zfs-raidz1" => "zfs-raidz1",
        "zfs-raidz2" => "zfs-raidz2",
        "zfs-raidz3" => "zfs-raidz3",
        other => return Err(format!("Unsupported filesystem '{other}'.")),
    };
    let cap = if disk_gb > 0 { disk_gb } else { 100 };
    let hdsize = hdsize_opt.filter(|v| *v > 0).unwrap_or(cap);
    if hdsize < 8 {
        return Err("Target size (hdsize) must be at least 8 GiB.".into());
    }
    if disk_gb > 0 && hdsize > disk_gb {
        return Err(format!("hdsize ({hdsize} GiB) exceeds disk capacity ({disk_gb} GiB)."));
    }
    let compress = sanitize_compress(compress_opt)?;
    let ashift = ashift_opt.unwrap_or(12).clamp(9, 16);
    let arc_max_mb = arc_max_opt.unwrap_or(0);
    if arc_max_mb > 0 && arc_max_mb < 64 {
        return Err("arc_max must be 0 (auto) or at least 64 MiB.".into());
    }
    let (swapsize_gb, maxroot_gb, minfree_gb, maxvz_gb) = if is_lvm_fs(fs) {
        let l = compute_lvm_sizes(hdsize, ram_gb, swapsize_opt, maxroot_opt, minfree_opt, maxvz_opt)?;
        (l.swap_gb, l.root_gb, l.minfree_gb, maxvz_opt.unwrap_or(0))
    } else if fs == "ext4" {
        let default_swap = (ram_gb / 2).clamp(2, 8).min(hdsize / 4);
        let sw = swapsize_opt.unwrap_or(default_swap);
        if sw > hdsize / 2 {
            return Err("Swap size cannot exceed half of hdsize.".into());
        }
        (sw, 0, 0, 0)
    } else {
        (0, 0, 0, 0)
    };
    Ok(ValidatedDiskOpts {
        fs: fs.to_string(),
        // Keep 0 for full-disk so parted uses "100%" instead of hitting GPT backup header
        hdsize_gb: if hdsize < cap { hdsize } else { 0 },
        swapsize_gb,
        maxroot_gb,
        minfree_gb,
        maxvz_gb,
        compress,
        ashift,
        arc_max_mb,
    })
}

pub fn render_interfaces_config(
    nic: &str,
    mode_static: bool,
    ip_cidr: &str,
    gateway: &str,
) -> String {
    let mut out = format!(
        "auto lo\niface lo inet loopback\n\nauto {nic}\niface {nic} inet manual\n\nauto vmbr0\n"
    );
    if mode_static {
        out.push_str(&format!(
            "iface vmbr0 inet static\n    address {ip_cidr}\n    gateway {gateway}\n    bridge-ports {nic}\n    bridge-stp off\n    bridge-fd 0\n"
        ));
    } else {
        out.push_str(&format!(
            "iface vmbr0 inet dhcp\n    bridge-ports {nic}\n    bridge-stp off\n    bridge-fd 0\n"
        ));
    }
    out
}

fn partition_suffix(dev: &str, num: u8) -> String {
    if dev.chars().last().is_some_and(|c| c.is_ascii_digit()) {
        format!("{dev}p{num}")
    } else {
        format!("{dev}{num}")
    }
}

fn partition_end_expr(hdsize_gb: u64) -> String {
    if hdsize_gb > 0 {
        format!("{}MiB", (hdsize_gb * 1024).max(8192))
    } else {
        "100%".to_string()
    }
}

fn run_cmd(program: &str, args: &[&str]) -> Result<(), String> {
    let status = Command::new(program)
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to run {program}: {e}"))?;
    if !status.status.success() {
        let err = String::from_utf8_lossy(&status.stderr);
        return Err(format!("{program} failed: {}", err.trim()));
    }
    Ok(())
}

fn get_uuid(part: &str) -> Result<String, String> {
    let out = Command::new("blkid")
        .args(["-s", "UUID", "-o", "value", part])
        .output()
        .map_err(|e| format!("blkid failed: {e}"))?;
    let uuid = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if uuid.is_empty() {
        return Err(format!("UUID not found for {part}"));
    }
    Ok(uuid)
}

fn execute_install<F: FnMut(u16, &str)>(p: &InstallParams, mut on_progress: F) -> Result<(), String> {
    if !Path::new(SQUASHFS_PATH).exists() {
        return Err(format!("Offline image not found at {SQUASHFS_PATH}"));
    }
    let primary_disk = p.disks.first().ok_or("No target disk selected.")?.clone();
    let efi_part = partition_suffix(&primary_disk, 2);
    let end_expr = partition_end_expr(p.hdsize_gb);

    on_progress(10, &format!("Partitioning GPT disk(s) {} ({})...", p.disks.join(", "), p.fs_type));
    let _ = run_cmd("umount", &["-lf", "/target/boot/efi"]);
    let _ = run_cmd("umount", &["-lf", "/target"]);
    let _ = run_cmd("zfs", &["umount", "-a"]);
    let _ = run_cmd("zpool", &["export", "-f", "rpool"]);
    let _ = run_cmd("vgchange", &["-an", "cerove"]);

    for disk in &p.disks {
        run_cmd("wipefs", &["-af", disk])?;
        run_cmd("parted", &["-s", disk, "mklabel", "gpt"])?;
        run_cmd("parted", &["-s", disk, "mkpart", "bios", "1MiB", "3MiB"])?;
        run_cmd("parted", &["-s", disk, "set", "1", "bios_grub", "on"])?;
        run_cmd("parted", &["-s", disk, "mkpart", "EFI", "fat32", "3MiB", "515MiB"])?;
        run_cmd("parted", &["-s", disk, "set", "2", "esp", "on"])?;
    }

    let root_dev;
    let mut swap_dev = String::new();
    let mut root_fs_fstab = "ext4";
    let mut root_opts = "errors=remount-ro".to_string();
    let mut created_lvm_thin = false;
    let mut created_zfs_root = false;
    let lvm_mode = is_lvm_fs(&p.fs_type);
    let zfs_mode = is_zfs_fs(&p.fs_type);

    if lvm_mode {
        let pv_part = partition_suffix(&primary_disk, 3);
        run_cmd("parted", &["-s", &primary_disk, "mkpart", "LVM", "515MiB", &end_expr])?;
        run_cmd("parted", &["-s", &primary_disk, "set", "3", "lvm", "on"])?;
        let _ = run_cmd("partprobe", &[&primary_disk]);
        std::thread::sleep(Duration::from_secs(2));

        on_progress(22, "Creating LVM VG 'cerove', swap, root & thin pool 'data'...");
        run_cmd("mkfs.vfat", &["-F32", &efi_part])?;
        run_cmd("pvcreate", &["-ff", "-y", &pv_part])?;
        run_cmd("vgcreate", &["-f", "cerove", &pv_part])?;
        if p.swapsize_gb > 0 {
            let sw = format!("{}G", p.swapsize_gb);
            run_cmd("lvcreate", &["-y", "-L", &sw, "-n", "swap", "cerove"])?;
            run_cmd("mkswap", &["/dev/cerove/swap"])?;
            swap_dev = "/dev/mapper/cerove-swap".into();
        }
        let rt = format!("{}G", p.maxroot_gb.max(4));
        run_cmd("lvcreate", &["-y", "-L", &rt, "-n", "root", "cerove"])?;
        if p.fs_type == "xfs-lvm" {
            run_cmd("mkfs.xfs", &["-f", "-L", "cerove-root", "/dev/cerove/root"])?;
            root_fs_fstab = "xfs";
            root_opts = "defaults".into();
        } else {
            run_cmd("mkfs.ext4", &["-F", "-L", "cerove-root", "/dev/cerove/root"])?;
            root_fs_fstab = "ext4";
            root_opts = "errors=remount-ro".into();
        }
        root_dev = "/dev/mapper/cerove-root".into();

        let vg_free_gb = Command::new("vgs")
            .args(["--noheadings", "--units", "g", "--nosuffix", "-o", "vg_free", "cerove"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().trim_start_matches('<').parse::<f64>().ok())
            .unwrap_or(0.0);
        let avail_after_minfree = (vg_free_gb - p.minfree_gb as f64).floor() as i64;
        let want_data = if p.maxvz_gb > 0 {
            avail_after_minfree.min(p.maxvz_gb as i64)
        } else {
            avail_after_minfree
        };
        if want_data >= 2 {
            // Reserve ~1 GiB headroom for thin-pool metadata LV rounding
            let safe_data = (want_data - 1).max(1);
            let ds = format!("{safe_data}G");
            run_cmd("lvcreate", &["-y", "-L", &ds, "-T", "cerove/data"])?;
            created_lvm_thin = true;
        }
    } else if zfs_mode {
        let mut data_parts = Vec::new();
        for disk in &p.disks {
            run_cmd("parted", &["-s", disk, "mkpart", "zfs", "515MiB", &end_expr])?;
            let _ = run_cmd("partprobe", &[disk]);
            data_parts.push(partition_suffix(disk, 3));
        }
        std::thread::sleep(Duration::from_secs(2));
        on_progress(25, &format!("Formatting EFI(s) and ZFS pool 'rpool' ({}) across {} disk(s)...", p.fs_type, p.disks.len()));
        for disk in &p.disks {
            let ep = partition_suffix(disk, 2);
            run_cmd("mkfs.vfat", &["-F32", &ep])?;
        }
        let _ = run_cmd("modprobe", &["zfs"]);
        let vdevs = build_zfs_vdev_args(&p.fs_type, &data_parts)?;
        let use_grub2_compat = Path::new("/usr/share/zfs/compatibility.d/grub2").exists();
        let args = build_zfs_pool_create_args(p.ashift, &p.compress, use_grub2_compat, &vdevs);
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        run_cmd("zpool", &refs)?;
        run_cmd("zfs", &["create", "-o", "mountpoint=none", "rpool/ROOT"])?;
        run_cmd("zfs", &["create", "-o", "mountpoint=/", "-o", "canmount=noauto", "rpool/ROOT/cerove"])?;
        run_cmd("zfs", &["mount", "rpool/ROOT/cerove"])?;
        run_cmd("zfs", &["create", "-o", "mountpoint=/var/lib/cero-ve", "rpool/data"])?;
        run_cmd("zpool", &["set", "bootfs=rpool/ROOT/cerove", "rpool"])?;
        let _ = fs::create_dir_all("/etc/zfs");
        let _ = run_cmd("zpool", &["set", "cachefile=/etc/zfs/zpool.cache", "rpool"]);
        root_dev = "rpool/ROOT/cerove".into();
        root_fs_fstab = "zfs";
        root_opts = "defaults".into();
        created_zfs_root = true;
    } else if p.fs_type.starts_with("btrfs") {
        let mut data_parts = Vec::new();
        for disk in &p.disks {
            run_cmd("parted", &["-s", disk, "mkpart", "root", "btrfs", "515MiB", &end_expr])?;
            let _ = run_cmd("partprobe", &[disk]);
            data_parts.push(partition_suffix(disk, 3));
        }
        std::thread::sleep(Duration::from_secs(2));
        on_progress(25, &format!("Formatting EFI(s) and {} across {} disk(s)...", p.fs_type, p.disks.len()));
        for disk in &p.disks {
            let ep = partition_suffix(disk, 2);
            run_cmd("mkfs.vfat", &["-F32", &ep])?;
        }
        let mut args = vec!["-f", "-L", "cerove-root"];
        let profile = match p.fs_type.as_str() {
            "btrfs-raid0" => Some("raid0"),
            "btrfs-raid1" => Some("raid1"),
            "btrfs-raid10" => Some("raid10"),
            _ => None,
        };
        if let Some(prof) = profile {
            args.extend(["-d", prof, "-m", prof]);
        }
        for dp in &data_parts {
            args.push(dp.as_str());
        }
        run_cmd("mkfs.btrfs", &args)?;
        root_dev = data_parts[0].clone();
        root_fs_fstab = "btrfs";
        root_opts = if p.compress != "off" {
            format!("defaults,compress={}", p.compress)
        } else {
            "defaults".into()
        };
    } else {
        // Simple ext4 single root (+ optional swap)
        let root_part = if p.swapsize_gb > 0 {
            let swap_end = 515 + p.swapsize_gb * 1024;
            let swap_end_s = format!("{swap_end}MiB");
            run_cmd("parted", &["-s", &primary_disk, "mkpart", "swap", "linux-swap", "515MiB", &swap_end_s])?;
            run_cmd("parted", &["-s", &primary_disk, "mkpart", "root", "ext4", &swap_end_s, &end_expr])?;
            swap_dev = partition_suffix(&primary_disk, 3);
            partition_suffix(&primary_disk, 4)
        } else {
            run_cmd("parted", &["-s", &primary_disk, "mkpart", "root", "ext4", "515MiB", &end_expr])?;
            partition_suffix(&primary_disk, 3)
        };
        let _ = run_cmd("partprobe", &[&primary_disk]);
        std::thread::sleep(Duration::from_secs(2));
        on_progress(25, "Formatting EFI (FAT32) and Root (ext4)...");
        run_cmd("mkfs.vfat", &["-F32", &efi_part])?;
        if !swap_dev.is_empty() {
            run_cmd("mkswap", &[&swap_dev])?;
        }
        run_cmd("mkfs.ext4", &["-F", "-L", "cerove-root", &root_part])?;
        root_dev = root_part;
    }

    on_progress(35, "Mounting target partitions...");
    fs::create_dir_all("/target").map_err(|e| e.to_string())?;
    if !created_zfs_root {
        run_cmd("mount", &[&root_dev, "/target"])?;
    }
    fs::create_dir_all("/target/boot/efi").map_err(|e| e.to_string())?;
    run_cmd("mount", &[&efi_part, "/target/boot/efi"])?;

    on_progress(45, "Extracting Cero VE Native offline SquashFS image...");
    run_cmd("unsquashfs", &["-f", "-d", "/target", SQUASHFS_PATH])?;

    on_progress(75, &format!("Configuring {}, vmbr0 ({}), timezone & root...", p.fqdn, p.nic));
    fs::write("/target/etc/hostname", format!("{}\n", p.hostname)).map_err(|e| e.to_string())?;

    let ip_for_hosts = if p.static_mode {
        p.static_ip.split('/').next().unwrap_or("127.0.1.1")
    } else {
        "127.0.1.1"
    };
    let host_line = if p.fqdn != p.hostname {
        format!("{ip_for_hosts} {} {}", p.fqdn, p.hostname)
    } else {
        format!("{ip_for_hosts} {}", p.hostname)
    };
    let hosts = format!("127.0.0.1 localhost\n{host_line}\n\n::1 localhost ip6-localhost ip6-loopback\n");
    fs::write("/target/etc/hosts", hosts).map_err(|e| e.to_string())?;

    let iface_cfg = render_interfaces_config(&p.nic, p.static_mode, &p.static_ip, &p.gateway);
    fs::write("/target/etc/network/interfaces", iface_cfg).map_err(|e| e.to_string())?;
    let _ = fs::create_dir_all("/target/etc/default");
    let _ = fs::write("/target/etc/default/lxc-net", "USE_LXC_BRIDGE=\"false\"\n");
    let _ = fs::remove_file("/target/etc/systemd/system/multi-user.target.wants/lxc-net.service");

    if p.static_mode && !p.dns.is_empty() {
        let _ = fs::write("/target/etc/resolv.conf", format!("nameserver {}\n", p.dns));
    }

    let tz_target = format!("/usr/share/zoneinfo/{}", p.timezone);
    #[cfg(unix)]
    if Path::new(&format!("/target{tz_target}")).exists() {
        let _ = fs::remove_file("/target/etc/localtime");
        let _ = std::os::unix::fs::symlink(&tz_target, "/target/etc/localtime");
    }
    #[cfg(not(unix))]
    let _ = tz_target;
    let _ = fs::write("/target/etc/timezone", format!("{}\n", p.timezone));
    let _ = fs::write(
        "/target/etc/default/keyboard",
        format!(
            "XKBMODEL=\"pc105\"\nXKBLAYOUT=\"{}\"\nXKBVARIANT=\"\"\nXKBOPTIONS=\"\"\nBACKSPACE=\"guess\"\n",
            p.keyboard
        ),
    );

    let efi_uuid = get_uuid(&efi_part)?;
    let mut fstab = if created_zfs_root {
        format!("UUID={efi_uuid} /boot/efi vfat umask=0077 0 1\n")
    } else {
        let root_mount_spec = if lvm_mode {
            root_dev.clone()
        } else {
            format!("UUID={}", get_uuid(&root_dev)?)
        };
        format!(
            "{root_mount_spec} / {root_fs_fstab} {root_opts} 0 1\nUUID={efi_uuid} /boot/efi vfat umask=0077 0 1\n"
        )
    };
    if !swap_dev.is_empty() {
        let swap_spec = if lvm_mode { swap_dev.clone() } else { format!("UUID={}", get_uuid(&swap_dev)?) };
        fstab.push_str(&format!("{swap_spec} none swap sw 0 0\n"));
    }
    fs::write("/target/etc/fstab", fstab).map_err(|e| e.to_string())?;

    let mut chpass = Command::new("chroot")
        .args(["/target", "chpasswd"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("chpasswd failed: {e}"))?;
    if let Some(mut stdin) = chpass.stdin.take() {
        writeln!(stdin, "root:{}", p.password).map_err(|e| e.to_string())?;
    }
    if !chpass.wait().map_err(|e| e.to_string())?.success() {
        return Err("Failed to set root password".into());
    }

    fs::create_dir_all("/target/etc/cero-ve").map_err(|e| e.to_string())?;
    let admin_hash = cero_core::auth::hash_password(&p.password)?;
    cero_core::auth::write_secret_file(
        Path::new("/target/etc/cero-ve/admin.conf"),
        &format!("user=root\npass={admin_hash}\n"),
    )?;
    if !p.email.is_empty() {
        let notif = json!({
            "webhook_url": "",
            "gotify_url": "",
            "gotify_token": "",
            "smtp_host": "",
            "smtp_port": 587,
            "smtp_user": "",
            "smtp_pass": "",
            "smtp_from": "",
            "smtp_to": p.email,
            "notify_on_backup": true,
            "notify_on_ha": true,
            "matchers": []
        });
        let _ = cero_core::auth::write_secret_file(
            Path::new("/target/etc/cero-ve/notifications.json"),
            &serde_json::to_string_pretty(&notif).unwrap_or_default(),
        );
    }
    if created_lvm_thin {
        let pools = json!([
            {
                "id": "local-lvm",
                "kind": "lvmthin",
                "target": "cerove/data",
                "mountpoint": "/dev/cerove/data",
                "content": "images, rootdir",
                "enabled": true,
                "used_bytes": 0,
                "total_bytes": 0
            }
        ]);
        let _ = cero_core::auth::write_secret_file(
            Path::new("/target/etc/cero-ve/storage.json"),
            &serde_json::to_string_pretty(&pools).unwrap_or_default(),
        );
    }
    if created_zfs_root {
        let _ = fs::create_dir_all("/target/etc/zfs");
        let _ = fs::copy("/etc/zfs/zpool.cache", "/target/etc/zfs/zpool.cache");
        if p.arc_max_mb > 0 {
            let bytes = p.arc_max_mb * 1024 * 1024;
            let _ = fs::create_dir_all("/target/etc/modprobe.d");
            let _ = fs::write("/target/etc/modprobe.d/zfs.conf", format!("options zfs zfs_arc_max={bytes}\n"));
        }
        let pools = json!([
            {
                "id": "local-zfs",
                "kind": "zfs",
                "target": "rpool/data",
                "mountpoint": "/var/lib/cero-ve",
                "content": "images, rootdir",
                "enabled": true,
                "used_bytes": 0,
                "total_bytes": 0
            }
        ]);
        let _ = cero_core::auth::write_secret_file(
            Path::new("/target/etc/cero-ve/storage.json"),
            &serde_json::to_string_pretty(&pools).unwrap_or_default(),
        );
    }
    let meta = json!({
        "country": p.country,
        "timezone": p.timezone,
        "keyboard": p.keyboard,
        "email": p.email,
        "fqdn": p.fqdn,
        "fs_type": p.fs_type,
        "disks": p.disks,
        "compress": p.compress,
        "ashift": p.ashift,
        "arc_max_mb": p.arc_max_mb
    });
    let _ = fs::write("/target/etc/cero-ve/installer-meta.json", serde_json::to_string_pretty(&meta).unwrap_or_default());

    let _ = fs::create_dir_all("/target/etc/sysctl.d");
    let _ = fs::write("/target/etc/sysctl.d/99-cero-console.conf", "kernel.printk = 3 4 1 3\n");
    if let Ok(grub) = fs::read_to_string("/target/etc/default/grub") {
        let mut updated = Vec::new();
        let mut touched = false;
        for line in grub.lines() {
            if line.trim_start().starts_with("GRUB_CMDLINE_LINUX_DEFAULT=") {
                if let Some(last_q) = line.rfind('"') {
                    let mut extra = String::new();
                    if !line.contains("loglevel=") {
                        extra.push_str(" quiet loglevel=3");
                    }
                    if created_zfs_root && !line.contains("root=ZFS=") {
                        extra.push_str(" root=ZFS=rpool/ROOT/cerove");
                    }
                    if !extra.is_empty() {
                        updated.push(format!("{}{}\"", &line[..last_q], extra));
                        touched = true;
                        continue;
                    }
                }
            }
            updated.push(line.to_string());
        }
        if touched {
            let _ = fs::write("/target/etc/default/grub", format!("{}\n", updated.join("\n")));
        }
    }

    on_progress(88, "Installing GRUB bootloader (BIOS + UEFI)...");
    for bind in ["dev", "proc", "sys", "run"] {
        let _ = run_cmd("mount", &["--bind", &format!("/{bind}"), &format!("/target/{bind}")]);
    }
    if lvm_mode || created_zfs_root {
        run_cmd("chroot", &["/target", "/usr/sbin/update-initramfs", "-u", "-k", "all"])?;
    }
    if Path::new("/sys/firmware/efi").exists() {
        run_cmd(
            "chroot",
            &[
                "/target",
                "/usr/sbin/grub-install",
                "--target=x86_64-efi",
                "--efi-directory=/boot/efi",
                "--bootloader-id=cerove",
                "--recheck",
                "--removable",
            ],
        )?;
        run_cmd("chroot", &["/target", "/usr/sbin/update-grub"])?;
        if p.disks.len() > 1 {
            on_progress(94, &format!("Synchronizing UEFI ESP across {} disks...", p.disks.len()));
            let sync_mnt = "/run/cero-esp-sync";
            let _ = fs::create_dir_all(sync_mnt);
            for (idx, sec_disk) in p.disks.iter().enumerate().skip(1).rev() {
                let sec_efi = partition_suffix(sec_disk, 2);
                let _ = run_cmd("umount", &["-lf", sync_mnt]);
                if run_cmd("mount", &[&sec_efi, sync_mnt]).is_ok() {
                    let _ = run_cmd("cp", &["-a", "/target/boot/efi/.", sync_mnt]);
                    let _ = run_cmd("umount", &[sync_mnt]);
                    let label = format!("Cero VE ({})", idx + 1);
                    let _ = run_cmd(
                        "efibootmgr",
                        &["--create", "--disk", sec_disk, "--part", "2", "--label", &label, "--loader", r"\EFI\BOOT\BOOTX64.EFI"],
                    );
                }
            }
            let _ = run_cmd(
                "efibootmgr",
                &["--create", "--disk", &p.disks[0], "--part", "2", "--label", "Cero VE (1)", "--loader", r"\EFI\BOOT\BOOTX64.EFI"],
            );
        }
    } else {
        for disk in &p.disks {
            run_cmd(
                "chroot",
                &["/target", "/usr/sbin/grub-install", "--target=i386-pc", "--recheck", disk],
            )?;
        }
        run_cmd("chroot", &["/target", "/usr/sbin/update-grub"])?;
    }

    on_progress(98, "Unmounting target and syncing disk...");
    for bind in ["run", "sys", "proc", "dev"] {
        let _ = run_cmd("umount", &["-lf", &format!("/target/{bind}")]);
    }
    let _ = run_cmd("umount", &["-lf", "/target/boot/efi"]);
    if created_zfs_root {
        let _ = run_cmd("zfs", &["umount", "-a"]);
        if run_cmd("zpool", &["export", "rpool"]).is_err() {
            let _ = run_cmd("zpool", &["export", "-f", "rpool"]);
        }
    } else {
        let _ = run_cmd("umount", &["-lf", "/target"]);
    }
    let _ = run_cmd("sync", &[]);

    on_progress(100, "Installation complete!");
    Ok(())
}

#[derive(Clone)]
struct WebInstallerState {
    progress: Arc<Mutex<ProgressState>>,
}

async fn run_web_installer() {
    let state = WebInstallerState {
        progress: Arc::new(Mutex::new(ProgressState {
            status: "idle".into(),
            pct: 0,
            msg: "Ready".into(),
            logs: Vec::new(),
            error: None,
        })),
    };

    let app = Router::new()
        .route("/", get(|| async { Html(INSTALLER_HTML) }))
        .route("/logo.png", get(|| async { ([(header::CONTENT_TYPE, "image/png")], LOGO_PNG) }))
        .route("/open-sans.woff2", get(|| async { ([(header::CONTENT_TYPE, "font/woff2")], OPEN_SANS_WOFF2) }))
        .route("/license.txt", get(|| async { ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], LICENSE_TXT) }))
        .route("/api/info", get(web_api_info))
        .route("/api/install", post(web_api_install))
        .route("/api/progress", get(web_api_progress))
        .route("/api/reboot", post(web_api_reboot))
        .route("/api/abort", post(web_api_abort))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:8090")
        .await
        .expect("failed to bind installer web GUI on 127.0.0.1:8090");
    println!("Cero VE GUI Installer backend ready on http://127.0.0.1:8090");
    axum::serve(listener, app).await.expect("installer server error");
}

async fn web_api_info() -> impl IntoResponse {
    let nics = detect_all_nics();
    let default_nic = detect_primary_nic();
    let live_net = detect_live_net_defaults(&nics, &default_nic);
    Json(json!({
        "version": APP_VERSION,
        "hostname": DEFAULT_FQDN,
        "nic": default_nic,
        "nics": nics,
        "live_net": live_net,
        "ram_gb": detect_ram_gb(),
        "fs_caps": detect_fs_caps(),
        "uefi": Path::new("/sys/firmware/efi").exists(),
        "disks": detect_disks(),
        "timezones": load_timezones()
    }))
}

async fn web_api_abort() -> impl IntoResponse {
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_millis(200)).await;
        std::process::exit(1);
    });
    Json(json!({ "ok": true }))
}

async fn web_api_progress(State(state): State<WebInstallerState>) -> impl IntoResponse {
    Json(state.progress.lock().unwrap().clone())
}

async fn web_api_install(
    State(state): State<WebInstallerState>,
    Json(req): Json<WebInstallRequest>,
) -> impl IntoResponse {
    if req.password.len() < 5 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Root password must be at least 5 characters." })),
        );
    }
    let (fqdn, hostname) = match parse_fqdn(req.hostname.as_deref().unwrap_or(DEFAULT_FQDN)) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
    };
    let timezone = match sanitize_timezone(req.timezone.as_deref().unwrap_or("UTC")) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
    };
    let keyboard = match sanitize_keyboard(req.keyboard.as_deref().unwrap_or("us")) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
    };
    let email = match validate_email(req.email.as_deref().unwrap_or("")) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
    };

    let fs_raw = req.fs_type.as_deref().unwrap_or("ext4-lvm");
    let min_disks = min_disks_for_fs(fs_raw);
    let all_disks = detect_disks();
    let mut chosen_disks: Vec<String> = req
        .disks
        .unwrap_or_else(|| req.disk.into_iter().collect())
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    chosen_disks.dedup();
    if chosen_disks.len() < min_disks {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("{fs_raw} requires at least {min_disks} disk(s).") })),
        );
    }
    if fs_raw == "zfs-raid10" && chosen_disks.len() % 2 != 0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "zfs-raid10 requires an even number of disks (4, 6, 8...)." })),
        );
    }
    let mut min_size_gb = u64::MAX;
    for d in &chosen_disks {
        let Some(info) = all_disks.iter().find(|x| &x.device == d) else {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": format!("Target disk not found: {d}") })));
        };
        min_size_gb = min_size_gb.min(info.size_gb);
    }
    let disk_gb = if min_size_gb == u64::MAX { 0 } else { min_size_gb };

    let disk_opts = match validate_disk_options(
        fs_raw,
        disk_gb,
        detect_ram_gb(),
        req.hdsize_gb,
        req.swapsize_gb,
        req.maxroot_gb,
        req.minfree_gb,
        req.maxvz_gb,
        req.compress.as_deref().unwrap_or("off"),
        req.ashift,
        req.arc_max_mb,
    ) {
        Ok(v) => v,
        Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
    };

    let nics = detect_all_nics();
    let chosen_nic = req
        .nic
        .as_deref()
        .filter(|n| nics.iter().any(|x| x.name == *n))
        .map(|s| s.to_string())
        .unwrap_or_else(detect_primary_nic);

    let static_mode = req.net_mode == "static";
    let static_ip = if static_mode {
        match validate_ipv4_cidr(req.static_ip.as_deref().unwrap_or("")) {
            Ok(v) => v,
            Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
        }
    } else {
        String::new()
    };
    let gateway = if static_mode {
        match validate_optional_ipv4(req.gateway.as_deref().unwrap_or(""), "gateway") {
            Ok(v) => v,
            Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
        }
    } else {
        String::new()
    };
    let dns = if static_mode {
        match validate_optional_ipv4(req.dns.as_deref().unwrap_or("1.1.1.1"), "DNS") {
            Ok(v) => v,
            Err(e) => return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))),
        }
    } else {
        String::new()
    };

    let params = InstallParams {
        disks: chosen_disks,
        fs_type: disk_opts.fs,
        hdsize_gb: disk_opts.hdsize_gb,
        swapsize_gb: disk_opts.swapsize_gb,
        maxroot_gb: disk_opts.maxroot_gb,
        minfree_gb: disk_opts.minfree_gb,
        maxvz_gb: disk_opts.maxvz_gb,
        compress: disk_opts.compress,
        ashift: disk_opts.ashift,
        arc_max_mb: disk_opts.arc_max_mb,
        country: req.country.unwrap_or_else(|| "Indonesia".into()),
        timezone,
        keyboard,
        email,
        fqdn,
        hostname,
        nic: chosen_nic,
        password: req.password,
        static_mode,
        static_ip,
        gateway,
        dns,
    };

    {
        let mut p = state.progress.lock().unwrap();
        p.status = "running".into();
        p.pct = 2;
        p.msg = "Initializing installer...".into();
        p.logs.clear();
        p.error = None;
    }

    let prog_arc = state.progress.clone();
    std::thread::spawn(move || {
        let res = execute_install(&params, |pct, msg| {
            let mut p = prog_arc.lock().unwrap();
            p.pct = pct;
            p.msg = msg.to_string();
            p.logs.push(format!("[{pct}%] {msg}"));
        });
        let mut p = prog_arc.lock().unwrap();
        match res {
            Ok(()) => {
                p.status = "done".into();
                p.pct = 100;
            }
            Err(e) => {
                p.status = "error".into();
                p.error = Some(e.clone());
                p.logs.push(format!("ERROR: {e}"));
            }
        }
    });

    (StatusCode::ACCEPTED, Json(json!({ "ok": true })))
}

fn is_iso_media_present() -> bool {
    fs::read_to_string("/sys/block/sr0/size")
        .ok()
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|sz| sz > 0)
        .unwrap_or(false)
}

fn try_eject_media() {
    let _ = Command::new("umount").args(["-lf", "/run/live/medium"]).status();
    let _ = Command::new("umount").args(["-lf", "/lib/live/mount/medium"]).status();
    let _ = Command::new("eject").args(["-f", "/dev/sr0"]).status();
}

async fn web_api_reboot(
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    try_eject_media();
    let force = q.get("force").map(|v| v == "1").unwrap_or(false);
    if !force && is_iso_media_present() {
        return Json(json!({
            "ok": false,
            "media_present": true,
            "message": "Installation ISO is still attached (/dev/sr0). Remove it first (VirtualBox: Devices -> Optical Drives -> Remove disk from virtual drive), then click Reboot again."
        }));
    }
    let _ = Command::new("systemctl").arg("reboot").spawn();
    Json(json!({ "ok": true, "media_present": false }))
}

fn main() -> io::Result<()> {
    let rt = tokio::runtime::Runtime::new()?;
    rt.block_on(run_web_installer());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dhcp_and_static_bridge_config() {
        let dhcp = render_interfaces_config("enp0s3", false, "", "");
        assert!(dhcp.contains("iface vmbr0 inet dhcp"));
        let st = render_interfaces_config("ens18", true, "10.0.0.10/24", "10.0.0.1");
        assert!(st.contains("auto ens18\niface ens18 inet manual"));
        assert!(st.contains("address 10.0.0.10/24"));
        assert!(st.contains("gateway 10.0.0.1"));
    }

    #[test]
    fn primary_nic_skips_virtual_bridges() {
        let candidates = vec![
            NicCandidate { name: "lxcbr0".into(), has_device: false, is_bridge: true, is_wireless: false, is_eth: true, is_up: true },
            NicCandidate { name: "vmbr0".into(), has_device: false, is_bridge: true, is_wireless: false, is_eth: true, is_up: true },
            NicCandidate { name: "wlp2s0".into(), has_device: true, is_bridge: false, is_wireless: true, is_eth: true, is_up: true },
            NicCandidate { name: "ens3".into(), has_device: true, is_bridge: false, is_wireless: false, is_eth: true, is_up: false },
        ];
        assert_eq!(pick_primary_nic(&candidates), "ens3");
    }

    #[test]
    fn validates_lvm_thin_btrfs_tz_and_net() {
        assert_eq!(parse_fqdn("PVE01.Home.Arpa.").unwrap(), ("pve01.home.arpa".into(), "pve01".into()));
        assert!(parse_fqdn("-bad.host").is_err());
        assert_eq!(sanitize_timezone("Asia/Jakarta").unwrap(), "Asia/Jakarta");
        assert!(sanitize_timezone("../../etc/passwd").is_err());
        assert_eq!(sanitize_keyboard("id").unwrap(), "us");
        assert_eq!(sanitize_keyboard("ch").unwrap(), "ch");
        assert!(sanitize_keyboard("us;id").is_err());
        assert!(validate_email("admin@home.arpa").is_ok());
        assert!(validate_email("bad").is_err());
        assert_eq!(sanitize_compress("zstd").unwrap(), "zstd");
        assert!(sanitize_compress("lz4;id").is_err());

        let lvm = validate_disk_options("ext4-lvm", 50, 8, None, None, None, None, None, "off", None, None).unwrap();
        assert_eq!(lvm.hdsize_gb, 0);
        assert_eq!(partition_end_expr(lvm.hdsize_gb), "100%");
        assert_eq!(lvm.swapsize_gb, 4);
        assert_eq!(lvm.maxroot_gb, 12);
        assert_eq!(lvm.minfree_gb, 6);

        let xfs = validate_disk_options("xfs-lvm", 50, 8, Some(50), Some(4), Some(16), Some(4), Some(10), "off", None, None).unwrap();
        assert_eq!(xfs.fs, "xfs-lvm");
        assert_eq!(partition_end_expr(xfs.hdsize_gb), "100%");
        assert_eq!(xfs.maxvz_gb, 10);

        let br = validate_disk_options("btrfs-raid1", 100, 8, Some(80), None, None, None, None, "zstd", None, None).unwrap();
        assert_eq!(br.compress, "zstd");
        assert_eq!(partition_end_expr(br.hdsize_gb), "81920MiB");
        assert_eq!(min_disks_for_fs("btrfs-raid0"), 2);
        assert_eq!(min_disks_for_fs("btrfs-raid10"), 4);

        let zf = validate_disk_options("zfs-raid10", 100, 16, None, None, None, None, None, "lz4", Some(12), Some(2048)).unwrap();
        assert_eq!(zf.ashift, 12);
        assert_eq!(zf.arc_max_mb, 2048);
        assert!(validate_disk_options("zfs", 50, 8, None, None, None, None, None, "lz4", None, Some(16)).is_err());
        assert_eq!(build_zfs_vdev_args("zfs-raid1", &["/dev/sda3".into(), "/dev/sdb3".into()]).unwrap(), vec!["mirror", "/dev/sda3", "/dev/sdb3"]);
        assert_eq!(build_zfs_vdev_args("zfs-raid10", &["/dev/sda3".into(), "/dev/sdb3".into(), "/dev/sdc3".into(), "/dev/sdd3".into()]).unwrap(), vec!["mirror", "/dev/sda3", "/dev/sdb3", "mirror", "/dev/sdc3", "/dev/sdd3"]);
        assert!(build_zfs_vdev_args("zfs-raid10", &["/dev/sda3".into(), "/dev/sdb3".into(), "/dev/sdc3".into()]).is_err());
        assert_eq!(build_zfs_vdev_args("zfs-raidz1", &["/dev/a".into(), "/dev/b".into(), "/dev/c".into()]).unwrap()[0], "raidz1");
        assert_eq!(min_disks_for_fs("zfs-raidz2"), 4);
        assert_eq!(min_disks_for_fs("zfs-raidz3"), 5);
        let pool_args = build_zfs_pool_create_args(12, "zstd", true, &["mirror".into(), "/dev/sda3".into(), "/dev/sdb3".into()]);
        assert!(pool_args.contains(&"compatibility=grub2".to_string()));
        assert!(pool_args.contains(&"compression=lz4".to_string()));
        assert!(!pool_args.iter().any(|a| a.contains("dnodesize=")));

        let sizes = compute_lvm_sizes(50, 8, Some(4), Some(16), Some(4), Some(10)).unwrap();
        assert_eq!(sizes, LvmSizes { swap_gb: 4, root_gb: 16, minfree_gb: 4, data_gb: 10 });
        assert!(compute_lvm_sizes(16, 8, Some(6), Some(12), None, None).is_err());

        let tzs = parse_zone1970_tab("# comment\nID\t-0610+10648\tAsia/Jakarta\tJava\nUS\t+404251-0740023\tAmerica/New_York\tEastern\n");
        assert_eq!(tzs.len(), 2);
        assert_eq!(tzs[0].tz, "America/New_York");
    }
}
