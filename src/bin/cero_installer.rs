use std::env;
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
use crossterm::event::{self, Event, KeyCode, KeyEventKind};
use crossterm::execute;
use crossterm::terminal::{
    disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen,
};
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Alignment, Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Gauge, List, ListItem, ListState, Paragraph, Wrap};
use ratatui::Terminal;
use serde::{Deserialize, Serialize};
use serde_json::json;

// CeroSphere Brand Guidelines v1.1 exact RGB palette
const DEEP_NAVY: Color = Color::Rgb(9, 13, 22);     // #090D16
const SURFACE: Color = Color::Rgb(16, 22, 36);      // #101624
const INDIGO: Color = Color::Rgb(91, 110, 245);     // #5B6EF5
const TEAL: Color = Color::Rgb(23, 232, 196);       // #17E8C4
const PAPER: Color = Color::Rgb(245, 247, 250);     // #F5F7FA
const SLATE: Color = Color::Rgb(139, 150, 175);     // #8B96AF
const DANGER: Color = Color::Rgb(248, 113, 113);    // #F87171

const FIXED_HOSTNAME: &str = "cerove";
const DEFAULT_FQDN: &str = "cerove.home.arpa";
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const SQUASHFS_PATH: &str = "/run/live/medium/live/cero-ve-base.squashfs";

const INSTALLER_HTML: &str = include_str!("../assets/installer.html");
const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");
const OPEN_SANS_WOFF2: &[u8] = include_bytes!("../assets/open-sans-latin.woff2");
const LICENSE_TXT: &str = include_str!("../../LICENSE");

const CERO_LOGO: &[&str] = &[
    "   ██████╗███████╗██████╗  ██████╗    ██╗   ██╗███████╗",
    "  ██╔════╝██╔════╝██╔══██╗██╔═══██╗   ██║   ██║██╔════╝",
    "  ██║     █████╗  ██████╔╝██║   ██║   ██║   ██║█████╗  ",
    "  ██║     ██╔══╝  ██╔══██╗██║   ██║   ╚██╗ ██╔╝██╔══╝  ",
    "  ╚██████╗███████╗██║  ██║╚██████╔╝    ╚████╔╝ ███████╗",
    "   ╚═════╝╚══════╝╚═╝  ╚═╝ ╚═════╝      ╚═══╝  ╚══════╝",
];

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
    xfs: bool,
    btrfs: bool,
    zfs: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ValidatedDiskOpts {
    fs: String,
    hdsize_gb: u64,
    swapsize_gb: u64,
    maxroot_gb: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum NetMode {
    Dhcp,
    Static,
}

#[derive(Debug, Clone)]
struct InstallParams {
    disk: String,
    fs_type: String,
    hdsize_gb: u64,
    swapsize_gb: u64,
    maxroot_gb: u64,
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
    disk: String,
    fs_type: Option<String>,
    hdsize_gb: Option<u64>,
    swapsize_gb: Option<u64>,
    maxroot_gb: Option<u64>,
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

#[derive(Debug, Clone, PartialEq, Eq)]
enum Step {
    Welcome,
    SelectDisk,
    ConfigureSystem,
    Confirm,
    Installing,
    Done,
    Failed(String),
}

struct InstallerApp {
    step: Step,
    disks: Vec<DiskInfo>,
    disk_state: ListState,
    nic_name: String,
    hostname: String,
    password: String,
    confirm_password: String,
    net_mode: NetMode,
    static_ip: String,
    gateway: String,
    dns: String,
    active_field: usize,
    validation_error: Option<String>,
    progress_pct: u16,
    progress_msg: String,
    logs: Vec<String>,
}

impl InstallerApp {
    fn new() -> Self {
        let disks = detect_disks();
        let mut disk_state = ListState::default();
        if !disks.is_empty() {
            disk_state.select(Some(0));
        }
        Self {
            step: Step::Welcome,
            disks,
            disk_state,
            nic_name: detect_primary_nic(),
            hostname: FIXED_HOSTNAME.to_string(),
            password: String::new(),
            confirm_password: String::new(),
            net_mode: NetMode::Dhcp,
            static_ip: "192.168.1.50/24".to_string(),
            gateway: "192.168.1.1".to_string(),
            dns: "1.1.1.1".to_string(),
            active_field: 0,
            validation_error: None,
            progress_pct: 0,
            progress_msg: String::new(),
            logs: Vec::new(),
        }
    }

    fn selected_disk(&self) -> Option<&DiskInfo> {
        self.disk_state.selected().and_then(|i| self.disks.get(i))
    }

    fn field_count(&self) -> usize {
        if self.net_mode == NetMode::Dhcp { 3 } else { 6 }
    }

    fn validate_config(&mut self) -> bool {
        if self.password.len() < 5 {
            self.validation_error = Some("Root password must be at least 5 characters.".into());
            return false;
        }
        if self.password != self.confirm_password {
            self.validation_error = Some("Password confirmation does not match.".into());
            return false;
        }
        if self.net_mode == NetMode::Static && !self.static_ip.contains('/') {
            self.validation_error = Some("Static IP must include CIDR prefix (e.g. 192.168.1.50/24).".into());
            return false;
        }
        self.validation_error = None;
        true
    }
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
        // lsblk -dbnpo NAME,SIZE,TRAN,TYPE,MODEL omits empty TRAN, so find "disk" token explicitly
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
    FsCapabilities {
        ext4: true,
        ext4_lvm: has_cmd("pvcreate") && has_cmd("vgcreate") && has_cmd("lvcreate"),
        xfs: has_cmd("mkfs.xfs"),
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
            candidates.push(NicCandidate {
                name,
                has_device,
                is_bridge,
                is_wireless,
                is_eth,
                is_up,
            });
        }
    }
    pick_primary_nic(&candidates)
}

fn detect_nic_ipv4(name: &str) -> String {
    Command::new("ip")
        .args(["-4", "-o", "addr", "show", "dev", name, "scope", "global"])
        .output()
        .ok()
        .and_then(|o| {
            let txt = String::from_utf8_lossy(&o.stdout);
            parse_ip_addr_cidr(&txt)
        })
        .unwrap_or_default()
}

fn parse_ip_addr_cidr(out: &str) -> Option<String> {
    out.lines()
        .find_map(|line| {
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
    let short = fqdn.split('.').next().unwrap_or(FIXED_HOSTNAME).to_string();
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
        "us" | "gb" | "de" | "fr" | "es" | "it" | "jp" | "pt" | "br" | "nl" => Ok(k),
        "id" => Ok("us".into()),
        _ => Err("Unsupported keyboard layout.".into()),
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

fn validate_disk_options(
    fs_type: &str,
    disk_gb: u64,
    hdsize_opt: Option<u64>,
    swapsize_opt: Option<u64>,
    maxroot_opt: Option<u64>,
) -> Result<ValidatedDiskOpts, String> {
    let fs = match fs_type.trim() {
        "" | "ext4" => "ext4",
        "ext4-lvm" => "ext4-lvm",
        "xfs" => "xfs",
        "btrfs" => "btrfs",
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
    let default_swap = (detect_ram_gb() / 2).clamp(2, 8).min(hdsize / 4);
    let swapsize = swapsize_opt.unwrap_or(default_swap);
    if swapsize > hdsize / 2 {
        return Err("Swap size cannot exceed half of hdsize.".into());
    }
    let default_root = ((hdsize as f64 * 0.35).round() as u64).clamp(8, 96).min(hdsize.saturating_sub(swapsize + 1));
    let maxroot = maxroot_opt.filter(|v| *v > 0).unwrap_or(default_root);
    if fs == "ext4-lvm" && (maxroot < 4 || maxroot + swapsize + 1 > hdsize) {
        return Err("maxroot + swapsize exceeds usable hdsize for LVM-Thin.".into());
    }
    Ok(ValidatedDiskOpts {
        fs: fs.to_string(),
        // Keep 0 for full-disk so parted uses "100%" instead of colliding with GPT backup header
        hdsize_gb: if hdsize < cap { hdsize } else { 0 },
        swapsize_gb: swapsize,
        maxroot_gb: maxroot,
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

fn partition_end_expr(hdsize_gb: u64) -> String {
    if hdsize_gb > 0 {
        format!("{}MiB", (hdsize_gb * 1024).max(8192))
    } else {
        "100%".to_string()
    }
}

fn execute_install<F: FnMut(u16, &str)>(p: &InstallParams, mut on_progress: F) -> Result<(), String> {
    if !Path::new(SQUASHFS_PATH).exists() {
        return Err(format!("Offline image not found at {SQUASHFS_PATH}"));
    }

    let efi_part = partition_suffix(&p.disk, 2);
    let end_expr = partition_end_expr(p.hdsize_gb);

    on_progress(10, &format!("Partitioning GPT disk {} ({})...", p.disk, p.fs_type));
    let _ = run_cmd("umount", &["-lf", "/target/boot/efi"]);
    let _ = run_cmd("umount", &["-lf", "/target"]);
    let _ = run_cmd("vgchange", &["-an", "cerove"]);
    run_cmd("wipefs", &["-af", &p.disk])?;
    run_cmd("parted", &["-s", &p.disk, "mklabel", "gpt"])?;
    run_cmd("parted", &["-s", &p.disk, "mkpart", "bios", "1MiB", "3MiB"])?;
    run_cmd("parted", &["-s", &p.disk, "set", "1", "bios_grub", "on"])?;
    run_cmd("parted", &["-s", &p.disk, "mkpart", "EFI", "fat32", "3MiB", "515MiB"])?;
    run_cmd("parted", &["-s", &p.disk, "set", "2", "esp", "on"])?;

    let root_dev;
    let mut swap_dev = String::new();
    let mut root_fs_fstab = "ext4";
    let mut created_lvm_thin = false;

    if p.fs_type == "ext4-lvm" {
        let pv_part = partition_suffix(&p.disk, 3);
        run_cmd("parted", &["-s", &p.disk, "mkpart", "LVM", "515MiB", &end_expr])?;
        run_cmd("parted", &["-s", &p.disk, "set", "3", "lvm", "on"])?;
        let _ = run_cmd("partprobe", &[&p.disk]);
        std::thread::sleep(Duration::from_secs(2));

        on_progress(22, "Creating LVM VG 'cerove' & thin pool 'data'...");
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
        run_cmd("mkfs.ext4", &["-F", "-L", "cerove-root", "/dev/cerove/root"])?;
        root_dev = "/dev/mapper/cerove-root".into();
        let free_gb = Command::new("vgs")
            .args(["--noheadings", "--units", "g", "--nosuffix", "-o", "vg_free", "cerove"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().trim_start_matches('<').parse::<f64>().ok())
            .unwrap_or(0.0);
        if free_gb >= 2.0 {
            run_cmd("lvcreate", &["-y", "-l", "95%FREE", "-T", "cerove/data"])?;
            created_lvm_thin = true;
        }
    } else {
        let root_part = if p.swapsize_gb > 0 {
            let swap_end = 515 + p.swapsize_gb * 1024;
            let swap_end_s = format!("{swap_end}MiB");
            run_cmd("parted", &["-s", &p.disk, "mkpart", "swap", "linux-swap", "515MiB", &swap_end_s])?;
            run_cmd("parted", &["-s", &p.disk, "mkpart", "root", &p.fs_type, &swap_end_s, &end_expr])?;
            swap_dev = partition_suffix(&p.disk, 3);
            partition_suffix(&p.disk, 4)
        } else {
            run_cmd("parted", &["-s", &p.disk, "mkpart", "root", &p.fs_type, "515MiB", &end_expr])?;
            partition_suffix(&p.disk, 3)
        };
        let _ = run_cmd("partprobe", &[&p.disk]);
        std::thread::sleep(Duration::from_secs(2));

        on_progress(25, &format!("Formatting EFI (FAT32) and Root ({})...", p.fs_type));
        run_cmd("mkfs.vfat", &["-F32", &efi_part])?;
        if !swap_dev.is_empty() {
            run_cmd("mkswap", &[&swap_dev])?;
        }
        match p.fs_type.as_str() {
            "xfs" => {
                run_cmd("mkfs.xfs", &["-f", "-L", "cerove-root", &root_part])?;
                root_fs_fstab = "xfs";
            }
            "btrfs" => {
                run_cmd("mkfs.btrfs", &["-f", "-L", "cerove-root", &root_part])?;
                root_fs_fstab = "btrfs";
            }
            _ => {
                run_cmd("mkfs.ext4", &["-F", "-L", "cerove-root", &root_part])?;
                root_fs_fstab = "ext4";
            }
        }
        root_dev = root_part;
    }

    on_progress(35, "Mounting target partitions...");
    fs::create_dir_all("/target").map_err(|e| e.to_string())?;
    run_cmd("mount", &[&root_dev, "/target"])?;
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

    // Timezone & Keyboard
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
    let root_mount_spec = if p.fs_type == "ext4-lvm" {
        root_dev.clone()
    } else {
        format!("UUID={}", get_uuid(&root_dev)?)
    };
    let root_opts = if root_fs_fstab == "ext4" { "errors=remount-ro" } else { "defaults" };
    let mut fstab = format!(
        "{root_mount_spec} / {root_fs_fstab} {root_opts} 0 1\nUUID={efi_uuid} /boot/efi vfat umask=0077 0 1\n"
    );
    if !swap_dev.is_empty() {
        let swap_spec = if p.fs_type == "ext4-lvm" {
            swap_dev.clone()
        } else {
            format!("UUID={}", get_uuid(&swap_dev)?)
        };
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
    let chpass_status = chpass.wait().map_err(|e| e.to_string())?;
    if !chpass_status.success() {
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
    let meta = json!({
        "country": p.country,
        "timezone": p.timezone,
        "keyboard": p.keyboard,
        "email": p.email,
        "fqdn": p.fqdn,
        "fs_type": p.fs_type
    });
    let _ = fs::write("/target/etc/cero-ve/installer-meta.json", serde_json::to_string_pretty(&meta).unwrap_or_default());

    let _ = fs::create_dir_all("/target/etc/sysctl.d");
    let _ = fs::write("/target/etc/sysctl.d/99-cero-console.conf", "kernel.printk = 3 4 1 3\n");
    if let Ok(grub) = fs::read_to_string("/target/etc/default/grub") {
        let mut updated = Vec::new();
        let mut touched = false;
        for line in grub.lines() {
            if line.trim_start().starts_with("GRUB_CMDLINE_LINUX_DEFAULT=") && !line.contains("loglevel=") {
                if let Some(last_q) = line.rfind('"') {
                    updated.push(format!("{} quiet loglevel=3\"", &line[..last_q]));
                    touched = true;
                    continue;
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
    if p.fs_type == "ext4-lvm" {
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
    } else {
        run_cmd(
            "chroot",
            &["/target", "/usr/sbin/grub-install", "--target=i386-pc", "--recheck", &p.disk],
        )?;
    }
    run_cmd("chroot", &["/target", "/usr/sbin/update-grub"])?;

    on_progress(98, "Unmounting target and syncing disk...");
    for bind in ["run", "sys", "proc", "dev"] {
        let _ = run_cmd("umount", &["-lf", &format!("/target/{bind}")]);
    }
    let _ = run_cmd("umount", &["-lf", "/target/boot/efi"]);
    let _ = run_cmd("umount", &["-lf", "/target"]);
    let _ = run_cmd("sync", &[]);

    on_progress(100, "Installation complete!");
    Ok(())
}

// --- Web GUI Mode (--web) ---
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
        .route(
            "/logo.png",
            get(|| async { ([(header::CONTENT_TYPE, "image/png")], LOGO_PNG) }),
        )
        .route(
            "/open-sans.woff2",
            get(|| async { ([(header::CONTENT_TYPE, "font/woff2")], OPEN_SANS_WOFF2) }),
        )
        .route(
            "/license.txt",
            get(|| async { ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], LICENSE_TXT) }),
        )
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
        "disks": detect_disks()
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
    let snap = state.progress.lock().unwrap().clone();
    Json(snap)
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
    let disks = detect_disks();
    let Some(disk_info) = disks.iter().find(|d| d.device == req.disk) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Selected target disk not found." })),
        );
    };
    let disk_opts = match validate_disk_options(
        req.fs_type.as_deref().unwrap_or("ext4"),
        disk_info.size_gb,
        req.hdsize_gb,
        req.swapsize_gb,
        req.maxroot_gb,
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
        disk: req.disk,
        fs_type: disk_opts.fs,
        hdsize_gb: disk_opts.hdsize_gb,
        swapsize_gb: disk_opts.swapsize_gb,
        maxroot_gb: disk_opts.maxroot_gb,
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

// --- Terminal TUI Mode (Default / Fallback) ---
fn draw_ui(terminal: &mut Terminal<CrosstermBackend<io::Stdout>>, app: &mut InstallerApp) {
    let _ = terminal.draw(|f| {
        let area = f.area();
        f.render_widget(Block::default().style(Style::default().bg(DEEP_NAVY)), area);

        let chunks = Layout::default()
            .direction(Direction::Vertical)
            .margin(1)
            .constraints([Constraint::Length(9), Constraint::Min(10), Constraint::Length(3)])
            .split(area);

        let mut header_lines: Vec<Line> = CERO_LOGO
            .iter()
            .map(|l| Line::from(Span::styled(*l, Style::default().fg(TEAL).add_modifier(Modifier::BOLD))))
            .collect();
        header_lines.push(Line::from(vec![
            Span::styled("  CEROSPHERE ", Style::default().fg(INDIGO).add_modifier(Modifier::BOLD)),
            Span::styled("• Cero VE Native Rust Installer (Debian 13 Trixie) • Hostname: ", Style::default().fg(SLATE)),
            Span::styled(&app.hostname, Style::default().fg(PAPER).add_modifier(Modifier::BOLD)),
        ]));
        let header = Paragraph::new(header_lines).alignment(Alignment::Center).block(
            Block::default()
                .borders(Borders::ALL)
                .border_style(Style::default().fg(INDIGO))
                .style(Style::default().bg(SURFACE)),
        );
        f.render_widget(header, chunks[0]);
        render_step_panel(f, chunks[1], app);

        let footer_text = match &app.step {
            Step::Welcome => " [Enter] Start Installation    [q] Drop to Shell ",
            Step::SelectDisk => " [Up/Down] Select Disk    [Enter] Next    [Esc] Back ",
            Step::ConfigureSystem => " [Tab/Up/Down] Switch Field    [Space] Toggle DHCP/Static    [Enter] Next    [Esc] Back ",
            Step::Confirm => " [Enter] INSTALL (Erase Target Disk)    [Esc] Back ",
            Step::Installing => " Installing Cero VE offline... Please wait. ",
            Step::Done => " [Enter] Reboot into Cero VE now ",
            Step::Failed(_) => " [Enter] Back to Start    [q] Drop to Shell ",
        };
        let footer = Paragraph::new(footer_text)
            .alignment(Alignment::Center)
            .style(Style::default().fg(PAPER).bg(SURFACE))
            .block(Block::default().borders(Borders::ALL).border_style(Style::default().fg(INDIGO)));
        f.render_widget(footer, chunks[2]);
    });
}

fn render_step_panel(f: &mut ratatui::Frame, area: Rect, app: &mut InstallerApp) {
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(Style::default().fg(INDIGO))
        .style(Style::default().bg(SURFACE).fg(PAPER));

    match &app.step {
        Step::Welcome => {
            let text = vec![
                Line::from(""),
                Line::from(Span::styled("Welcome to Cero VE Native Installer", Style::default().fg(TEAL).add_modifier(Modifier::BOLD))),
                Line::from(""),
                Line::from("• Engine     : Cero VE Native (100% Rust KVM/QEMU + LXC, ZERO Proxmox/Perl)"),
                Line::from("• Web UI     : Embedded Responsive CeroSphere UI on http://<IP>:8006"),
                Line::from(format!("• Hostname   : {} (fixed)", app.hostname)),
                Line::from(format!("• Network    : Automatic vmbr0 bridge via {}", app.nic_name)),
                Line::from("• Mode       : 100% Offline SquashFS (~2 minutes)"),
            ];
            f.render_widget(Paragraph::new(text).wrap(Wrap { trim: true }).block(block.title(" 1 / 4  Welcome ")), area);
        }
        Step::SelectDisk => {
            if app.disks.is_empty() {
                f.render_widget(Paragraph::new("No target harddisks detected.").style(Style::default().fg(DANGER)).block(block.title(" 2 / 4  Target Harddisk ")), area);
            } else {
                let items: Vec<ListItem> = app
                    .disks
                    .iter()
                    .map(|d| ListItem::new(format!("  {}   ({})   {}", d.device, d.size, d.model)))
                    .collect();
                let list = List::new(items)
                    .style(Style::default().fg(Color::White))
                    .block(block.title(" 2 / 4  Target Harddisk (All existing data will be erased) "))
                    .highlight_style(Style::default().bg(INDIGO).fg(Color::White).add_modifier(Modifier::BOLD))
                    .highlight_symbol(" > ");
                f.render_stateful_widget(list, area, &mut app.disk_state);
            }
        }
        Step::ConfigureSystem => {
            let mode_str = if app.net_mode == NetMode::Dhcp { "DHCP (Automatic)" } else { "Static IP" };
            let mut fields = vec![
                ("Root Password       ", "*".repeat(app.password.len())),
                ("Confirm Password    ", "*".repeat(app.confirm_password.len())),
                ("vmbr0 Network Mode  ", mode_str.to_string()),
            ];
            if app.net_mode == NetMode::Static {
                fields.push(("IP Address (CIDR)   ", app.static_ip.clone()));
                fields.push(("Gateway             ", app.gateway.clone()));
                fields.push(("DNS Server          ", app.dns.clone()));
            }
            let mut lines = vec![
                Line::from(vec![
                    Span::styled("  Fixed Hostname      : ", Style::default().fg(SLATE)),
                    Span::styled(&app.hostname, Style::default().fg(TEAL).add_modifier(Modifier::BOLD)),
                ]),
                Line::from(""),
            ];
            for (idx, (label, val)) in fields.iter().enumerate() {
                let active = idx == app.active_field;
                let style = if active { Style::default().bg(INDIGO).fg(Color::White).add_modifier(Modifier::BOLD) } else { Style::default().fg(PAPER) };
                lines.push(Line::from(Span::styled(format!("  {} {}: {}", if active { ">" } else { " " }, label, val), style)));
            }
            if let Some(err) = &app.validation_error {
                lines.push(Line::from(""));
                lines.push(Line::from(Span::styled(format!("  ! {err}"), Style::default().fg(DANGER).add_modifier(Modifier::BOLD))));
            }
            f.render_widget(Paragraph::new(lines).block(block.title(" 3 / 4  Administration & Network ")), area);
        }
        Step::Confirm => {
            let disk_label = app.selected_disk().map(|d| format!("{} ({})", d.device, d.size)).unwrap_or_else(|| "-".into());
            let net_label = if app.net_mode == NetMode::Dhcp {
                format!("DHCP via vmbr0 ({})", app.nic_name)
            } else {
                format!("Static {} GW {} via vmbr0", app.static_ip, app.gateway)
            };
            let lines = vec![
                Line::from(""),
                Line::from(format!("  • Hostname    : {}", app.hostname)),
                Line::from(format!("  • Target Disk : {disk_label}")),
                Line::from(format!("  • Network     : {net_label}")),
                Line::from(""),
                Line::from(Span::styled("WARNING: All data on the target disk will be erased!", Style::default().fg(DANGER).add_modifier(Modifier::BOLD))),
            ];
            f.render_widget(Paragraph::new(lines).block(block.title(" 4 / 4  Summary ")), area);
        }
        Step::Installing => {
            let inner = Layout::default().direction(Direction::Vertical).margin(1).constraints([Constraint::Length(3), Constraint::Min(5)]).split(area);
            f.render_widget(block.title(" Installing Cero VE "), area);
            let gauge = Gauge::default()
                .block(Block::default().borders(Borders::ALL).title(app.progress_msg.as_str()))
                .gauge_style(Style::default().fg(TEAL).bg(DEEP_NAVY))
                .percent(app.progress_pct);
            f.render_widget(gauge, inner[0]);
            let log_lines: Vec<Line> = app.logs.iter().rev().take(10).rev().map(|l| Line::from(Span::styled(format!("  {l}"), Style::default().fg(SLATE)))).collect();
            f.render_widget(Paragraph::new(log_lines), inner[1]);
        }
        Step::Done => {
            let lines = vec![
                Line::from(""),
                Line::from(Span::styled("Cero VE Installation Successful!", Style::default().fg(TEAL).add_modifier(Modifier::BOLD))),
                Line::from("• Open http://<SERVER-IP>:8006 after reboot."),
                Line::from("• Press [Enter] to reboot now."),
            ];
            f.render_widget(Paragraph::new(lines).block(block.title(" Complete ")), area);
        }
        Step::Failed(msg) => {
            let lines = vec![Line::from(""), Line::from(Span::styled(msg.as_str(), Style::default().fg(DANGER)))];
            f.render_widget(Paragraph::new(lines).wrap(Wrap { trim: true }).block(block.title(" Error ")), area);
        }
    }
}

fn run_tui_installer() -> io::Result<()> {
    enable_raw_mode()?;
    let mut stdout = io::stdout();
    execute!(stdout, EnterAlternateScreen)?;
    let backend = CrosstermBackend::new(stdout);
    let mut terminal = Terminal::new(backend)?;
    let mut app = InstallerApp::new();

    loop {
        draw_ui(&mut terminal, &mut app);
        if app.step == Step::Installing {
            let params = InstallParams {
                disk: app.selected_disk().map(|d| d.device.clone()).unwrap_or_default(),
                fs_type: "ext4".into(),
                hdsize_gb: 0,
                swapsize_gb: 0,
                maxroot_gb: 0,
                country: "UTC".into(),
                timezone: "UTC".into(),
                keyboard: "us".into(),
                email: String::new(),
                fqdn: format!("{}.local", app.hostname),
                hostname: app.hostname.clone(),
                nic: app.nic_name.clone(),
                password: app.password.clone(),
                static_mode: app.net_mode == NetMode::Static,
                static_ip: app.static_ip.clone(),
                gateway: app.gateway.clone(),
                dns: app.dns.clone(),
            };
            let res = execute_install(&params, |pct, msg| {
                app.progress_pct = pct;
                app.progress_msg = msg.to_string();
                app.logs.push(format!("[{pct}%] {msg}"));
                draw_ui(&mut terminal, &mut app);
            });
            app.step = match res {
                Ok(()) => Step::Done,
                Err(e) => Step::Failed(e),
            };
            continue;
        }

        if event::poll(Duration::from_millis(200))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press { continue; }
                match &app.step {
                    Step::Welcome => match key.code {
                        KeyCode::Enter => app.step = Step::SelectDisk,
                        KeyCode::Char('q') => break,
                        _ => {}
                    },
                    Step::SelectDisk => match key.code {
                        KeyCode::Esc => app.step = Step::Welcome,
                        KeyCode::Up => {
                            if let Some(i) = app.disk_state.selected() { if i > 0 { app.disk_state.select(Some(i - 1)); } }
                        }
                        KeyCode::Down => {
                            if let Some(i) = app.disk_state.selected() { if i + 1 < app.disks.len() { app.disk_state.select(Some(i + 1)); } }
                        }
                        KeyCode::Enter => { if app.selected_disk().is_some() { app.step = Step::ConfigureSystem; } }
                        _ => {}
                    },
                    Step::ConfigureSystem => match key.code {
                        KeyCode::Esc => app.step = Step::SelectDisk,
                        KeyCode::Tab | KeyCode::Down => { app.active_field = (app.active_field + 1) % app.field_count(); }
                        KeyCode::BackTab | KeyCode::Up => { let c = app.field_count(); app.active_field = (app.active_field + c - 1) % c; }
                        KeyCode::Char(' ') if app.active_field == 2 => {
                            app.net_mode = if app.net_mode == NetMode::Dhcp { NetMode::Static } else { NetMode::Dhcp };
                        }
                        KeyCode::Backspace => match app.active_field {
                            0 => { app.password.pop(); }
                            1 => { app.confirm_password.pop(); }
                            3 => { app.static_ip.pop(); }
                            4 => { app.gateway.pop(); }
                            5 => { app.dns.pop(); }
                            _ => {}
                        },
                        KeyCode::Char(c) => match app.active_field {
                            0 => app.password.push(c),
                            1 => app.confirm_password.push(c),
                            3 => app.static_ip.push(c),
                            4 => app.gateway.push(c),
                            5 => app.dns.push(c),
                            _ => {}
                        },
                        KeyCode::Enter => { if app.validate_config() { app.step = Step::Confirm; } }
                        _ => {}
                    },
                    Step::Confirm => match key.code {
                        KeyCode::Esc => app.step = Step::ConfigureSystem,
                        KeyCode::Enter => app.step = Step::Installing,
                        _ => {}
                    },
                    Step::Done => {
                        if key.code == KeyCode::Enter {
                            try_eject_media();
                            if is_iso_media_present() && app.validation_error.is_none() {
                                app.validation_error = Some(
                                    "ISO still attached (/dev/sr0)! Remove disk from VirtualBox Optical Drive, then press [Enter] again.".into(),
                                );
                            } else {
                                let _ = Command::new("systemctl").arg("reboot").status();
                                break;
                            }
                        }
                    }
                    Step::Failed(_) => match key.code {
                        KeyCode::Enter => app.step = Step::Welcome,
                        KeyCode::Char('q') => break,
                        _ => {}
                    },
                    Step::Installing => {}
                }
            }
        }
    }

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen)?;
    terminal.show_cursor()?;
    Ok(())
}

fn main() -> io::Result<()> {
    if env::args().any(|a| a == "--web") {
        let rt = tokio::runtime::Runtime::new()?;
        rt.block_on(run_web_installer());
        return Ok(());
    }
    run_tui_installer()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dhcp_bridge_config_uses_vmbr0() {
        let cfg = render_interfaces_config("enp0s3", false, "", "");
        assert!(cfg.contains("iface vmbr0 inet dhcp"));
    }

    #[test]
    fn static_bridge_config_includes_cidr_and_gateway() {
        let cfg = render_interfaces_config("ens18", true, "10.0.0.10/24", "10.0.0.1");
        assert!(cfg.contains("auto ens18\niface ens18 inet manual"));
        assert!(cfg.contains("address 10.0.0.10/24"));
        assert!(cfg.contains("gateway 10.0.0.1"));
    }

    #[test]
    fn primary_nic_skips_lxcbr0_and_virtual_bridges() {
        let candidates = vec![
            NicCandidate {
                name: "lxcbr0".into(),
                has_device: false,
                is_bridge: true,
                is_wireless: false,
                is_eth: true,
                is_up: true,
            },
            NicCandidate {
                name: "vmbr0".into(),
                has_device: false,
                is_bridge: true,
                is_wireless: false,
                is_eth: true,
                is_up: true,
            },
            NicCandidate {
                name: "docker0".into(),
                has_device: false,
                is_bridge: true,
                is_wireless: false,
                is_eth: true,
                is_up: true,
            },
            NicCandidate {
                name: "wlp2s0".into(),
                has_device: true,
                is_bridge: false,
                is_wireless: true,
                is_eth: true,
                is_up: true,
            },
            NicCandidate {
                name: "ens3".into(),
                has_device: true,
                is_bridge: false,
                is_wireless: false,
                is_eth: true,
                is_up: false,
            },
        ];
        assert_eq!(pick_primary_nic(&candidates), "ens3");
    }

    #[test]
    fn validates_fqdn_tz_kbd_email_and_net_defaults() {
        assert_eq!(parse_fqdn("PVE01.Home.Arpa.").unwrap(), ("pve01.home.arpa".into(), "pve01".into()));
        assert!(parse_fqdn("-bad.host").is_err());
        assert!(parse_fqdn("a/b.local").is_err());

        assert_eq!(sanitize_timezone("Asia/Jakarta").unwrap(), "Asia/Jakarta");
        assert!(sanitize_timezone("../../etc/passwd").is_err());

        assert_eq!(sanitize_keyboard("id").unwrap(), "us");
        assert_eq!(sanitize_keyboard("de").unwrap(), "de");
        assert!(sanitize_keyboard("us;id").is_err());

        assert!(validate_email("admin@home.arpa").is_ok());
        assert!(validate_email("not-an-email").is_err());

        assert_eq!(parse_ip_addr_cidr("2: ens3    inet 172.16.1.178/24 brd 172.16.1.255 scope global ens3").as_deref(), Some("172.16.1.178/24"));
        assert_eq!(parse_ip_route_gw("default via 172.16.1.1 dev ens3 proto dhcp").as_deref(), Some("172.16.1.1"));
        assert_eq!(parse_resolv_dns("# comment\nnameserver 1.1.1.1\n").as_deref(), Some("1.1.1.1"));

        let lvm = validate_disk_options("ext4-lvm", 64, None, Some(4), Some(20)).unwrap();
        assert_eq!(lvm.fs, "ext4-lvm");
        assert_eq!(lvm.hdsize_gb, 0);
        assert_eq!(partition_end_expr(lvm.hdsize_gb), "100%");
        assert_eq!(lvm.maxroot_gb, 20);
        let lvm_eq = validate_disk_options("ext4-lvm", 50, Some(50), Some(4), Some(20)).unwrap();
        assert_eq!(partition_end_expr(lvm_eq.hdsize_gb), "100%");
        let lvm_sub = validate_disk_options("ext4-lvm", 50, Some(40), Some(4), Some(16)).unwrap();
        assert_eq!(partition_end_expr(lvm_sub.hdsize_gb), "40960MiB");
        assert!(validate_disk_options("ext4-lvm", 16, None, Some(6), Some(12)).is_err());
        assert!(validate_ipv4_cidr("192.168.1.50/24").is_ok());
        assert!(validate_ipv4_cidr("192.168.1.50").is_err());
    }
}
