use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
#[cfg(unix)]
use tokio::io::AsyncWriteExt;
#[cfg(unix)]
use tokio::net::UnixStream;

pub const DATA_ROOT: &str = "/var/lib/cero-ve";
pub const RUN_ROOT: &str = "/run/cero-ve";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CloudInitConfig {
    #[serde(default)]
    pub user: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub ssh_key: String,
    #[serde(default)]
    pub ip_cidr: String,
    #[serde(default)]
    pub gateway: String,
    #[serde(default)]
    pub dns: String,
    #[serde(default)]
    pub ipv6_cidr: String,
    #[serde(default)]
    pub ipv6_gateway: String,
    #[serde(default)]
    pub searchdomain: String,
    #[serde(default)]
    pub custom_user_data: String,
    #[serde(default)]
    pub cicustom: String,
    #[serde(default)]
    pub ciupgrade: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExtraDiskMeta {
    #[serde(default)]
    pub storage: String,
    #[serde(default)]
    pub bus: String,
    #[serde(default)]
    pub volume_uri: String,
    #[serde(default)]
    pub cache: String,
    #[serde(default = "default_true")]
    pub discard: bool,
    #[serde(default)]
    pub iothread: bool,
    #[serde(default = "default_true")]
    pub backup: bool,
    #[serde(default)]
    pub ssd: bool,
    #[serde(default)]
    pub io_mbps: u64,
    #[serde(default)]
    pub io_iops: u64,
}

impl Default for ExtraDiskMeta {
    fn default() -> Self {
        Self {
            storage: String::new(),
            bus: String::new(),
            volume_uri: String::new(),
            cache: String::new(),
            discard: true,
            iothread: false,
            backup: true,
            ssd: false,
            io_mbps: 0,
            io_iops: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedNicSpec {
    pub bridge: String,
    pub model: String,
    pub vlan: Option<u16>,
    pub mac: Option<String>,
    pub rate_mbps: u32,
}

pub fn parse_nic_spec(raw: &str, default_model: &str) -> Option<ParsedNicSpec> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let def_model = if matches!(default_model, "virtio" | "e1000" | "vmxnet3" | "rtl8139") {
        default_model.to_string()
    } else {
        "virtio".to_string()
    };
    if !trimmed.contains('=') {
        let br = sanitize_tag(trimmed).ok()?;
        return Some(ParsedNicSpec {
            bridge: br,
            model: def_model,
            vlan: None,
            mac: None,
            rate_mbps: 0,
        });
    }
    let mut bridge = String::new();
    let mut model = def_model;
    let mut vlan = None;
    let mut mac = None;
    let mut rate_mbps = 0u32;
    for part in trimmed.split(';') {
        for kv in part.split('|') {
            let kv = kv.trim();
            if let Some((k, v)) = kv.split_once('=') {
                let k = k.trim();
                let v = v.trim();
                match k {
                    "bridge" => {
                        if let Ok(b) = sanitize_tag(v) {
                            bridge = b;
                        }
                    }
                    "model" => {
                        if matches!(v, "virtio" | "e1000" | "vmxnet3" | "rtl8139") {
                            model = v.to_string();
                        }
                    }
                    "tag" | "vlan" => {
                        if let Ok(vid) = v.parse::<u16>() {
                            if (1..=4094).contains(&vid) {
                                vlan = Some(vid);
                            }
                        }
                    }
                    "mac" | "hwaddr" => {
                        let m = v.to_uppercase();
                        if m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':') {
                            mac = Some(m);
                        }
                    }
                    "rate" => {
                        rate_mbps = v.parse::<u32>().unwrap_or(0).min(100_000);
                    }
                    _ => {}
                }
            }
        }
    }
    if bridge.is_empty() {
        return None;
    }
    Some(ParsedNicSpec { bridge, model, vlan, mac, rate_mbps })
}

pub fn sanitize_nic_spec_str(raw: &str, default_model: &str) -> Option<String> {
    let spec = parse_nic_spec(raw, default_model)?;
    if spec.vlan.is_none() && spec.mac.is_none() && spec.rate_mbps == 0 && spec.model == default_model && !raw.contains('=') {
        return Some(spec.bridge);
    }
    let mut parts = vec![format!("bridge={}", spec.bridge), format!("model={}", spec.model)];
    if let Some(v) = spec.vlan {
        parts.push(format!("tag={v}"));
    }
    if let Some(m) = spec.mac {
        parts.push(format!("mac={m}"));
    }
    if spec.rate_mbps > 0 {
        parts.push(format!("rate={}", spec.rate_mbps));
    }
    Some(parts.join(";"))
}

pub fn extra_disk_storage_and_bus(cfg: &VmConfig, zero_idx: usize) -> (String, String) {
    let meta = cfg.extra_disk_meta.get(zero_idx);
    let st = meta
        .map(|m| m.storage.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&cfg.storage)
        .to_string();
    let bus = meta
        .map(|m| m.bus.trim())
        .filter(|s| matches!(*s, "scsi" | "virtio" | "sata"))
        .unwrap_or("virtio")
        .to_string();
    (st, bus)
}

fn default_cpu_units() -> u32 {
    1024
}

pub fn resolve_qemu_cpu_model(raw: &str) -> String {
    let t = raw.trim();
    if let Some(m) = list_custom_cpu_models().into_iter().find(|c| c.id == t) {
        let base = if m.reported_model.trim().is_empty() { "host" } else { m.reported_model.trim() };
        let mut parts = vec![sanitize_cpu_token(base)];
        for fl in m.flags.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            let clean = sanitize_cpu_token(fl);
            if !clean.is_empty() {
                parts.push(clean);
            }
        }
        if !m.phys_bits.trim().is_empty() {
            let pb = sanitize_cpu_token(m.phys_bits.trim());
            if !pb.is_empty() {
                parts.push(format!("phys-bits={pb}"));
            }
        }
        return parts.join(",");
    }
    match t {
        "" | "host" => "host".into(),
        "kvm64" | "qemu64" | "max" | "x86-64-v2" | "x86-64-v2-AES" | "x86-64-v3"
        | "x86-64-v4" | "EPYC" | "EPYC-Rome" | "EPYC-Milan" | "Cascadelake-Server"
        | "SapphireRapids" => t.into(),
        "Skylake-Client" => "Skylake-Client-IBRS".into(),
        _ => {
            let clean = sanitize_cpu_token(t);
            if clean.is_empty() { "host".into() } else { clean }
        }
    }
}

fn sanitize_cpu_token(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ',' | '=' | '+'))
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VmConfig {
    pub id: u32,
    pub name: String,
    #[serde(default = "default_sockets")]
    pub sockets: u32,
    pub cores: u32,
    #[serde(default = "default_cpu_type")]
    pub cpu_type: String,
    pub memory_mb: u64,
    #[serde(default)]
    pub balloon_min_mb: u64,
    #[serde(default)]
    pub numa: bool,
    #[serde(default)]
    pub cpu_limit: f64,
    #[serde(default = "default_cpu_units")]
    pub cpu_units: u32,
    pub disk_gb: u64,
    #[serde(default = "default_storage")]
    pub storage: String,
    #[serde(default = "default_disk_bus")]
    pub disk_bus: String,
    pub iso: Option<String>,
    pub bridge: String,
    #[serde(default = "default_net_mode")]
    pub net_mode: String,
    #[serde(default)]
    pub vlan: Option<u16>,
    #[serde(default)]
    pub net0_rate_mbps: u32,
    pub bios: String,
    pub machine: String,
    #[serde(default)]
    pub onboot: bool,
    pub vnc_port: u16,
    #[serde(default)]
    pub cloudinit: Option<CloudInitConfig>,
    #[serde(default)]
    pub is_template: bool,
    #[serde(default)]
    pub hibernated: bool,
    #[serde(default)]
    pub extra_disks: Vec<u64>,
    #[serde(default)]
    pub extra_nics: Vec<String>,
    #[serde(default)]
    pub pci_devices: Vec<String>,
    #[serde(default)]
    pub tpm2: bool,
    #[serde(default = "default_true")]
    pub agent: bool,
    #[serde(default = "default_boot_order")]
    pub boot_order: String,
    #[serde(default = "default_display")]
    pub display: String,
    #[serde(default)]
    pub usb_devices: Vec<String>,
    #[serde(default)]
    pub virtiofs_shares: Vec<String>,
    #[serde(default = "default_true")]
    pub discard: bool,
    #[serde(default)]
    pub io_mbps: u64,
    #[serde(default)]
    pub io_iops: u64,
    #[serde(default)]
    pub volume_uri: String,
    #[serde(default)]
    pub disk_cache: String,
    #[serde(default)]
    pub iothread: bool,
    #[serde(default = "default_nic_model")]
    pub nic_model: String,
    #[serde(default)]
    pub mac_addr: String,
    #[serde(default)]
    pub startup_order: u32,
    #[serde(default)]
    pub startup_delay: u32,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub pending: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub pending_orig: Option<serde_json::Value>,
    #[serde(default)]
    pub os_type: String,
    #[serde(default)]
    pub secure_boot: bool,
    #[serde(default)]
    pub protection: bool,
    #[serde(default = "default_true")]
    pub rng: bool,
    #[serde(default = "default_true")]
    pub tablet: bool,
    #[serde(default)]
    pub localtime: bool,
    #[serde(default)]
    pub extra_disk_meta: Vec<ExtraDiskMeta>,
    #[serde(default)]
    pub hookscript: String,
}

fn default_net_mode() -> String {
    "bridge".into()
}

fn default_nic_model() -> String {
    "virtio".into()
}

pub fn default_mac_for_id(id: u32, idx: u8) -> String {
    let raw_prefix = crate::system::get_datacenter_options().mac_prefix;
    let pfx = crate::system::normalize_mac_prefix(&raw_prefix).unwrap_or_else(|_| "52:54:00".into());
    let b1 = ((id >> 16) & 0xff) as u8;
    let b2 = ((id >> 8) & 0xff) as u8;
    let b3 = (id & 0xff) as u8;
    format!("{pfx}:{b1:02X}:{b2:02X}:{:02X}", b3.wrapping_add(idx))
}

pub fn validate_hookscript(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok(String::new());
    }
    if let Some((st, fname)) = t.split_once(':') {
        let s = sanitize_tag(st)?;
        let f = crate::storage::sanitize_filename(fname)?;
        Ok(format!("{s}:{f}"))
    } else {
        let f = crate::storage::sanitize_filename(t)?;
        Ok(format!("local:{f}"))
    }
}

pub fn run_guest_hookscript(hookscript: &str, guest_id: &str, phase: &str) -> Result<(), String> {
    let clean = validate_hookscript(hookscript)?;
    if clean.is_empty() {
        return Ok(());
    }
    let (st, fname) = clean.split_once(':').unwrap_or(("local", clean.as_str()));
    let dir = crate::storage::snippets_dir_for(Some(st));
    let raw_path = dir.join(fname);
    let canon_dir = fs::canonicalize(&dir)
        .map_err(|_| format!("Hookscript snippets directory for '{st}' not found"))?;
    let canon_script = fs::canonicalize(&raw_path)
        .map_err(|_| format!("Hookscript '{clean}' not found in snippets"))?;
    if !canon_script.starts_with(&canon_dir) || !canon_script.is_file() {
        return Err("Hookscript path must stay inside snippets directory".into());
    }
    #[cfg(unix)]
    let is_exec = {
        use std::os::unix::fs::PermissionsExt;
        fs::metadata(&canon_script)
            .map(|m| (m.permissions().mode() & 0o111) != 0)
            .unwrap_or(false)
    };
    #[cfg(not(unix))]
    let is_exec = false;

    let mut cmd = if is_exec {
        Command::new(&canon_script)
    } else {
        let mut c = Command::new("/bin/sh");
        c.arg(&canon_script);
        c
    };
    let mut child = cmd
        .args([guest_id, phase])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start hookscript '{clean}': {e}"))?;

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    loop {
        if let Some(status) = child.try_wait().map_err(|e| format!("Hookscript wait failed: {e}"))? {
            if status.success() {
                return Ok(());
            }
            let mut err_txt = String::new();
            if let Some(mut se) = child.stderr.take() {
                use std::io::Read;
                let _ = se.read_to_string(&mut err_txt);
            }
            return Err(format!("Hookscript '{clean}' ({phase}) exited {status}: {}", err_txt.trim()));
        }
        if std::time::Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Hookscript '{clean}' ({phase}) timed out after 15s"));
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
}

fn default_true() -> bool {
    true
}
fn default_boot_order() -> String {
    "dc".into()
}
fn default_display() -> String {
    "std".into()
}

#[derive(Debug, Clone, Serialize)]
pub struct PciDeviceView {
    pub bdf: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UsbDeviceView {
    pub vid_pid: String,
    pub description: String,
}

fn default_sockets() -> u32 {
    1
}
fn default_cpu_type() -> String {
    "host".into()
}
fn default_disk_bus() -> String {
    "virtio".into()
}
fn default_storage() -> String {
    "local".into()
}

#[derive(Debug, Clone, Serialize)]
pub struct VmView {
    #[serde(flatten)]
    pub config: VmConfig,
    pub status: String,
    pub pid: Option<u32>,
    pub mem_used_bytes: u64,
    pub cpu_usage_usec: u64,
    pub disk_io_bytes: u64,
    pub net_bytes: u64,
    pub disk_used_bytes: u64,
    pub uptime_secs: u64,
    pub guest_ips: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateVmRequest {
    pub id: Option<u32>,
    pub name: String,
    pub sockets: Option<u32>,
    pub cores: u32,
    pub cpu_type: Option<String>,
    pub memory_mb: u64,
    pub balloon_min_mb: Option<u64>,
    pub numa: Option<bool>,
    pub cpu_limit: Option<f64>,
    pub cpu_units: Option<u32>,
    pub disk_gb: u64,
    pub storage: Option<String>,
    pub disk_bus: Option<String>,
    pub iso: Option<String>,
    pub bridge: Option<String>,
    #[serde(default)]
    pub net_mode: Option<String>,
    pub vlan: Option<u16>,
    pub net0_rate_mbps: Option<u32>,
    pub bios: Option<String>,
    #[serde(default)]
    pub display: Option<String>,
    pub machine: Option<String>,
    pub onboot: Option<bool>,
    pub tpm2: Option<bool>,
    pub agent: Option<bool>,
    pub disk_cache: Option<String>,
    pub iothread: Option<bool>,
    pub nic_model: Option<String>,
    pub mac_addr: Option<String>,
    pub startup_order: Option<u32>,
    pub startup_delay: Option<u32>,
    pub tags: Option<Vec<String>>,
    pub os_type: Option<String>,
    pub secure_boot: Option<bool>,
    pub protection: Option<bool>,
    #[serde(default)]
    pub rng: Option<bool>,
    pub tablet: Option<bool>,
    pub localtime: Option<bool>,
    #[serde(default)]
    pub hookscript: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateVmRequest {
    pub name: Option<String>,
    pub sockets: Option<u32>,
    pub cores: Option<u32>,
    pub cpu_type: Option<String>,
    pub memory_mb: Option<u64>,
    pub balloon_min_mb: Option<u64>,
    pub numa: Option<bool>,
    pub cpu_limit: Option<f64>,
    pub cpu_units: Option<u32>,
    pub iso: Option<String>,
    pub bridge: Option<String>,
    #[serde(default)]
    pub net_mode: Option<String>,
    pub vlan: Option<u16>,
    pub net0_rate_mbps: Option<u32>,
    pub bios: Option<String>,
    #[serde(default)]
    pub machine: Option<String>,
    pub onboot: Option<bool>,
    pub extra_nics: Option<Vec<String>>,
    pub pci_devices: Option<Vec<String>>,
    pub tpm2: Option<bool>,
    pub agent: Option<bool>,
    pub boot_order: Option<String>,
    pub display: Option<String>,
    pub usb_devices: Option<Vec<String>>,
    pub virtiofs_shares: Option<Vec<String>>,
    pub discard: Option<bool>,
    pub io_mbps: Option<u64>,
    pub io_iops: Option<u64>,
    pub disk_cache: Option<String>,
    pub iothread: Option<bool>,
    pub nic_model: Option<String>,
    pub mac_addr: Option<String>,
    pub startup_order: Option<u32>,
    pub startup_delay: Option<u32>,
    pub tags: Option<Vec<String>>,
    pub clear_pending: Option<bool>,
    pub remove_cloudinit: Option<bool>,
    pub remove_virtiofs_idx: Option<usize>,
    pub os_type: Option<String>,
    pub secure_boot: Option<bool>,
    pub protection: Option<bool>,
    #[serde(default)]
    pub rng: Option<bool>,
    pub tablet: Option<bool>,
    pub localtime: Option<bool>,
    #[serde(default)]
    pub hookscript: Option<String>,
}

impl UpdateVmRequest {
    /// Returns true only when `iso` is set and every other field is `None`.
    pub fn is_cdrom_only(&self) -> bool {
        let Self {
            name, sockets, cores, cpu_type, memory_mb, balloon_min_mb, numa,
            cpu_limit, cpu_units, iso, bridge, net_mode, vlan, net0_rate_mbps, bios, machine,
            onboot, extra_nics, pci_devices, tpm2, agent, boot_order, display,
            usb_devices, virtiofs_shares, discard, io_mbps, io_iops, disk_cache,
            iothread, nic_model, mac_addr, startup_order, startup_delay, tags,
            clear_pending, remove_cloudinit, remove_virtiofs_idx, os_type,
            secure_boot, protection, rng, tablet, localtime, hookscript,
        } = self;
        iso.is_some()
            && name.is_none() && sockets.is_none() && cores.is_none() && cpu_type.is_none()
            && memory_mb.is_none() && balloon_min_mb.is_none() && numa.is_none()
            && cpu_limit.is_none() && cpu_units.is_none() && bridge.is_none() && net_mode.is_none()
            && vlan.is_none() && net0_rate_mbps.is_none() && bios.is_none() && machine.is_none()
            && onboot.is_none() && extra_nics.is_none() && pci_devices.is_none()
            && tpm2.is_none() && agent.is_none() && boot_order.is_none() && display.is_none()
            && usb_devices.is_none() && virtiofs_shares.is_none() && discard.is_none()
            && io_mbps.is_none() && io_iops.is_none() && disk_cache.is_none()
            && iothread.is_none() && nic_model.is_none() && mac_addr.is_none()
            && startup_order.is_none() && startup_delay.is_none() && tags.is_none()
            && clear_pending.is_none() && remove_cloudinit.is_none()
            && remove_virtiofs_idx.is_none() && os_type.is_none() && secure_boot.is_none()
            && protection.is_none() && rng.is_none() && tablet.is_none()
            && localtime.is_none() && hookscript.is_none()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotInfo {
    pub id: String,
    pub tag: String,
    pub size: String,
    pub date: String,
    #[serde(default)]
    pub parent: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub include_ram: bool,
}

fn vms_dir() -> PathBuf {
    Path::new(DATA_ROOT).join("vms")
}

fn images_dir() -> PathBuf {
    Path::new(DATA_ROOT).join("images")
}

pub fn isos_dir() -> PathBuf {
    Path::new(DATA_ROOT).join("isos")
}

pub fn vm_config_path(id: u32) -> PathBuf {
    vms_dir().join(format!("{id}.json"))
}

pub fn vm_disk_path(id: u32) -> PathBuf {
    images_dir().join(format!("vm-{id}.qcow2"))
}

pub fn vm_disk_path_for(id: u32, storage_id: &str) -> PathBuf {
    if storage_id.is_empty() || storage_id == "local" {
        return vm_disk_path(id);
    }
    if let Some(pool) = crate::storage_pools::list_pools()
        .into_iter()
        .find(|p| p.id == storage_id)
    {
        let dir = Path::new(&pool.mountpoint).join("images");
        let _ = fs::create_dir_all(&dir);
        return dir.join(format!("vm-{id}.qcow2"));
    }
    vm_disk_path(id)
}

pub fn vm_cloudinit_path(id: u32) -> PathBuf {
    images_dir().join(format!("vm-{id}-cloudinit.iso"))
}

fn vm_pid_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.pid"))
}

pub fn vm_qmp_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.qmp"))
}

pub fn vm_qga_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.qga"))
}

pub fn vm_tpm_sock_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.tpm"))
}

pub fn vm_efivars_path(id: u32) -> PathBuf {
    Path::new(DATA_ROOT).join("vms").join(format!("vm-{id}-efivars.qcow2"))
}

pub fn vm_efivars_legacy_path(id: u32) -> PathBuf {
    Path::new(DATA_ROOT).join("vms").join(format!("vm-{id}-efivars.fd"))
}

fn efivars_drive_spec(path: &Path) -> String {
    let fmt = if path.extension().and_then(|e| e.to_str()) == Some("qcow2") {
        "qcow2"
    } else {
        "raw"
    };
    format!("if=pflash,format={fmt},file={}", path.display())
}

#[cfg_attr(not(any(unix, test)), allow(dead_code))]
fn qga_busy_set() -> &'static std::sync::Mutex<std::collections::HashSet<u32>> {
    static BUSY: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<u32>>> =
        std::sync::OnceLock::new();
    BUSY.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

#[cfg_attr(not(any(unix, test)), allow(dead_code))]
struct QgaBusyGuard(u32);

#[cfg_attr(not(any(unix, test)), allow(dead_code))]
impl QgaBusyGuard {
    fn try_acquire(id: u32) -> Option<Self> {
        let mut set = qga_busy_set().lock().ok()?;
        if set.insert(id) {
            Some(Self(id))
        } else {
            None
        }
    }

    #[cfg(unix)]
    async fn acquire_timeout(id: u32, wait: std::time::Duration) -> Option<Self> {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            if let Some(guard) = Self::try_acquire(id) {
                return Some(guard);
            }
            if tokio::time::Instant::now() >= deadline {
                return None;
            }
            tokio::time::sleep(std::time::Duration::from_millis(15)).await;
        }
    }
}

impl Drop for QgaBusyGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = qga_busy_set().lock() {
            set.remove(&self.0);
        }
    }
}

// Run blocking AF_UNIX connect(2) off Tokio core workers so QEMU single-client sockets never hit unix_wait_for_peer deadlock.
#[cfg(unix)]
pub fn connect_unix_sync_timeout(
    path: &Path,
    timeout: std::time::Duration,
) -> Result<std::os::unix::net::UnixStream, String> {
    let p = path.to_path_buf();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let res = std::os::unix::net::UnixStream::connect(&p);
        let _ = tx.send(res);
    });
    match rx.recv_timeout(timeout) {
        Ok(Ok(stream)) => Ok(stream),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err(format!("Unix socket connect timed out: {}", path.display())),
    }
}

#[cfg(unix)]
pub async fn connect_unix_async_timeout(
    path: &Path,
    timeout: std::time::Duration,
) -> Result<UnixStream, String> {
    let p = path.to_path_buf();
    let (tx, rx) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        let res = std::os::unix::net::UnixStream::connect(&p);
        let _ = tx.send(res);
    });
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(Ok(std_stream))) => {
            std_stream.set_nonblocking(true).map_err(|e| e.to_string())?;
            UnixStream::from_std(std_stream).map_err(|e| e.to_string())
        }
        Ok(Ok(Err(e))) => Err(e.to_string()),
        Ok(Err(_)) => Err(format!("Unix socket connect canceled: {}", path.display())),
        Err(_) => Err(format!("Unix socket connect timed out: {}", path.display())),
    }
}

pub fn query_qga_ips(id: u32) -> Vec<String> {
    #[cfg(not(unix))]
    {
        let _ = id;
        return Vec::new();
    }
    #[cfg(unix)]
    {
    use std::collections::HashMap;
    use std::io::{Read, Write};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    static QGA_IP_CACHE: OnceLock<Mutex<HashMap<u32, (Instant, Vec<String>)>>> = OnceLock::new();
    let cache = QGA_IP_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some((ts, ips)) = guard.get(&id) {
            if ts.elapsed() < Duration::from_secs(3) {
                return ips.clone();
            }
        }
    }

    let Some(_qga_guard) = QgaBusyGuard::try_acquire(id) else {
        return Vec::new();
    };
    let path = vm_qga_path(id);
    if !path.exists() {
        return Vec::new();
    }
    let Ok(mut stream) = connect_unix_sync_timeout(&path, Duration::from_millis(120)) else {
        if let Ok(mut guard) = cache.lock() {
            guard.insert(id, (Instant::now(), Vec::new()));
        }
        return Vec::new();
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(100)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(100)));
    if stream
        .write_all(b"{\"execute\":\"guest-network-get-interfaces\"}\n")
        .is_err()
    {
        return Vec::new();
    }
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).unwrap_or(0);
    if n == 0 {
        return Vec::new();
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&buf[..n]) else {
        return Vec::new();
    };
    let mut ips = Vec::new();
    if let Some(ifaces) = val.get("return").and_then(|r| r.as_array()) {
        for iface in ifaces {
            if iface.get("name").and_then(|v| v.as_str()) == Some("lo") {
                continue;
            }
            if let Some(addrs) = iface.get("ip-addresses").and_then(|v| v.as_array()) {
                for a in addrs {
                    let atype = a.get("ip-address-type").and_then(|v| v.as_str()).unwrap_or("");
                    if let Some(ip) = a.get("ip-address").and_then(|v| v.as_str()) {
                        if atype == "ipv4" && !ip.starts_with("127.") {
                            ips.push(ip.to_string());
                        } else if atype == "ipv6" && ip != "::1" && !ip.to_ascii_lowercase().starts_with("fe80:") {
                            ips.push(ip.to_string());
                        }
                    }
                }
            }
        }
    }
    if let Ok(mut guard) = cache.lock() {
        guard.insert(id, (Instant::now(), ips.clone()));
    }
    ips
    }
}

pub async fn qga_exec(id: u32, action: &str) -> Result<serde_json::Value, String> {
    #[cfg(not(unix))]
    {
        let _ = (id, action);
        return Err("QGA requires Linux".into());
    }
    #[cfg(unix)]
    {
        use tokio::io::AsyncReadExt;
        let path = vm_qga_path(id);
        if !path.exists() {
            return Err(format!("QEMU Guest Agent socket not found for VM {id}"));
        }
        let Some(_qga_guard) = QgaBusyGuard::acquire_timeout(id, std::time::Duration::from_secs(2)).await else {
            return Err("QEMU Guest Agent is busy".into());
        };
        let mut stream = connect_unix_async_timeout(&path, std::time::Duration::from_secs(2))
            .await
            .map_err(|e| format!("QGA connect failed: {e}"))?;
        let cmd = match action {
            "ping" => "{\"execute\":\"guest-ping\"}\n",
            "shutdown" => "{\"execute\":\"guest-shutdown\",\"arguments\":{\"mode\":\"powerdown\"}}\n",
            "reboot" => "{\"execute\":\"guest-shutdown\",\"arguments\":{\"mode\":\"reboot\"}}\n",
            "fsfreeze" => "{\"execute\":\"guest-fsfreeze-freeze\"}\n",
            "fsthaw" => "{\"execute\":\"guest-fsfreeze-thaw\"}\n",
            "fstrim" => "{\"execute\":\"guest-fstrim\"}\n",
            _ => return Err(format!("Unsupported QGA action '{action}'")),
        };
        stream.write_all(cmd.as_bytes()).await.map_err(|e| e.to_string())?;
        let mut buf = [0u8; 4096];
        match tokio::time::timeout(std::time::Duration::from_secs(3), stream.read(&mut buf)).await {
            Ok(Ok(n)) if n > 0 => {
                let raw = String::from_utf8_lossy(&buf[..n]);
                if let Some(res) = classify_qmp_reply_line(&raw) {
                    return res;
                }
                Ok(serde_json::json!({ "ok": true, "raw": raw.trim() }))
            }
            Ok(Ok(_)) if matches!(action, "shutdown" | "reboot") => Ok(serde_json::json!({ "ok": true })),
            Ok(Ok(_)) => Err("Empty QGA reply".into()),
            Ok(Err(e)) => Err(format!("QGA read error: {e}")),
            Err(_) if matches!(action, "shutdown" | "reboot") => Ok(serde_json::json!({ "ok": true })),
            Err(_) => Err("QGA command timed out".into()),
        }
    }
}

pub async fn qga_fsfreeze(id: u32, freeze: bool) -> bool {
    #[cfg(not(unix))]
    {
        let _ = (id, freeze);
        return false;
    }
    #[cfg(unix)]
    {
    use tokio::io::AsyncReadExt;
    let path = vm_qga_path(id);
    if !path.exists() {
        return false;
    }
    let Some(_qga_guard) = QgaBusyGuard::acquire_timeout(id, std::time::Duration::from_millis(300)).await else {
        return false;
    };
    let Ok(mut stream) = connect_unix_async_timeout(&path, std::time::Duration::from_secs(1)).await else {
        return false;
    };
    let cmd = if freeze {
        b"{\"execute\":\"guest-fsfreeze-freeze\"}\n".as_slice()
    } else {
        b"{\"execute\":\"guest-fsfreeze-thaw\"}\n".as_slice()
    };
    if stream.write_all(cmd).await.is_err() {
        return false;
    }
    let mut buf = [0u8; 2048];
    match tokio::time::timeout(std::time::Duration::from_millis(1500), stream.read(&mut buf)).await {
        Ok(Ok(n)) if n > 0 => String::from_utf8_lossy(&buf[..n]).contains("\"return\""),
        _ => false,
    }
    }
}

#[cfg(unix)]
pub async fn qmp_nbd_export(id: u32, port: u16, drive_ids: &[String]) -> Result<(), String> {
    if drive_ids.is_empty() {
        return Ok(());
    }
    let mut reader = qmp_connect_handshake(id).await?;
    reader.get_mut().write_all(b"{\"execute\":\"query-block\"}\n").await.map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let blk_reply = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await?;
    let mut node_map = std::collections::HashMap::<String, String>::new();
    if let Some(arr) = blk_reply.as_array() {
        for item in arr {
            let dev = item.get("device").and_then(|v| v.as_str()).unwrap_or("");
            let node = item.get("inserted").and_then(|i| i.get("node-name")).and_then(|v| v.as_str()).unwrap_or("");
            if !dev.is_empty() && !node.is_empty() {
                node_map.insert(dev.to_string(), node.to_string());
            }
        }
    }
    let start_cmd = format!(
        "{{\"execute\":\"nbd-server-start\",\"arguments\":{{\"addr\":{{\"type\":\"inet\",\"data\":{{\"host\":\"127.0.0.1\",\"port\":\"{port}\"}}}}}}}}\n"
    );
    reader.get_mut().write_all(start_cmd.as_bytes()).await.map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await?;

    for dev in drive_ids {
        let mut exported = false;
        if let Some(node) = node_map.get(dev) {
            let add_cmd = format!(
                "{{\"execute\":\"block-export-add\",\"arguments\":{{\"id\":\"exp-{dev}\",\"type\":\"nbd\",\"node-name\":\"{node}\",\"name\":\"{dev}\",\"writable\":true}}}}\n"
            );
            reader.get_mut().write_all(add_cmd.as_bytes()).await.map_err(|e| e.to_string())?;
            let _ = reader.get_mut().flush().await;
            if qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await.is_ok() {
                exported = true;
            }
        }
        if !exported {
            let leg_cmd = format!(
                "{{\"execute\":\"nbd-server-add\",\"arguments\":{{\"device\":\"{dev}\",\"name\":\"{dev}\",\"writable\":true}}}}\n"
            );
            reader.get_mut().write_all(leg_cmd.as_bytes()).await.map_err(|e| e.to_string())?;
            let _ = reader.get_mut().flush().await;
            let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await?;
        }
    }
    Ok(())
}

#[cfg(not(unix))]
pub async fn qmp_nbd_export(id: u32, port: u16, drive_ids: &[String]) -> Result<(), String> {
    let _ = (id, port, drive_ids);
    Err("QMP requires Linux".into())
}

#[cfg(unix)]
pub async fn qmp_nbd_stop(id: u32) -> Result<(), String> {
    let mut reader = qmp_connect_handshake(id).await?;
    reader.get_mut().write_all(b"{\"execute\":\"nbd-server-stop\"}\n").await.map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await;
    Ok(())
}

#[cfg(not(unix))]
pub async fn qmp_nbd_stop(id: u32) -> Result<(), String> {
    let _ = id;
    Err("QMP requires Linux".into())
}

pub async fn qmp_live_migrate(id: u32, target_uri: &str) -> Result<(), String> {
    #[cfg(not(unix))]
    {
        let _ = (id, target_uri);
        return Err("QMP requires Linux".into());
    }
    #[cfg(unix)]
    {
    let mut stream = connect_unix_async_timeout(&vm_qmp_path(id), std::time::Duration::from_secs(3))
        .await
        .map_err(|e| format!("QMP connect failed: {e}"))?;
    let cmd = format!(
        "{{\"execute\":\"qmp_capabilities\"}}\n{{\"execute\":\"migrate\",\"arguments\":{{\"uri\":\"{}\"}}}}\n",
        target_uri.replace('"', "")
    );
    stream
        .write_all(cmd.as_bytes())
        .await
        .map_err(|e| format!("QMP migrate send failed: {e}"))?;
    Ok(())
    }
}

pub fn vm_paused_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.paused"))
}

pub fn classify_qmp_reply_line(line: &str) -> Option<Result<serde_json::Value, String>> {
    let v = serde_json::from_str::<serde_json::Value>(line.trim()).ok()?;
    if let Some(err) = v.get("error") {
        let msg = err
            .get("desc")
            .and_then(|d| d.as_str())
            .unwrap_or_else(|| line.trim());
        return Some(Err(msg.to_string()));
    }
    v.get("return").cloned().map(Ok)
}

#[cfg(unix)]
pub async fn qmp_read_reply(
    reader: &mut tokio::io::BufReader<UnixStream>,
    timeout_dur: std::time::Duration,
) -> Result<serde_json::Value, String> {
    use tokio::io::AsyncBufReadExt;
    let deadline = tokio::time::Instant::now() + timeout_dur;
    let mut line = String::new();
    while tokio::time::Instant::now() < deadline {
        line.clear();
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(rem, reader.read_line(&mut line)).await {
            Ok(Ok(0)) => return Err("QMP connection closed unexpectedly".into()),
            Ok(Ok(_)) => {
                if let Some(res) = classify_qmp_reply_line(&line) {
                    return res;
                }
            }
            Ok(Err(e)) => return Err(format!("QMP read failed: {e}")),
            Err(_) => break,
        }
    }
    Err("QMP reply timed out".into())
}

#[cfg(unix)]
pub async fn qmp_connect_handshake(id: u32) -> Result<tokio::io::BufReader<UnixStream>, String> {
    use tokio::io::AsyncBufReadExt;
    let stream = connect_unix_async_timeout(&vm_qmp_path(id), std::time::Duration::from_secs(3))
        .await
        .map_err(|e| format!("VM {id} is not running / QMP unavailable: {e}"))?;
    let mut reader = tokio::io::BufReader::new(stream);
    let mut greet = String::new();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), reader.read_line(&mut greet)).await;
    reader
        .get_mut()
        .write_all(b"{\"execute\":\"qmp_capabilities\"}\n")
        .await
        .map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(2)).await?;
    Ok(reader)
}

pub async fn qmp_simple_action(id: u32, action: &str) -> Result<String, String> {
    #[cfg(not(unix))]
    {
        let _ = (id, action);
        return Err("QMP requires Linux".into());
    }
    #[cfg(unix)]
    {
    if action == "hibernate" {
        let out = qmp_monitor_command(id, "savevm cero-hibernate").await?;
        check_hmp_snap_output(&out).map_err(|e| format!("Hibernate savevm failed: {e}"))?;
        let mut reader = qmp_connect_handshake(id).await?;
        reader
            .get_mut()
            .write_all(b"{\"execute\":\"quit\"}\n")
            .await
            .map_err(|e| e.to_string())?;
        let _ = reader.get_mut().flush().await;
        let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await;
        drop(reader);
        for _ in 0..50 {
            if read_running_pid(id).is_none() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
        if read_running_pid(id).is_some() {
            let _ = stop_vm(id, true);
        }
        let _ = fs::remove_file(vm_pid_path(id));
        cleanup_vm_runtime(id);
        if let Ok(mut cfg) = get_vm_config(id) {
            cfg.hibernated = true;
            let _ = fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
        }
        return Ok(format!("VM {id} hibernate executed"));
    }
    let qmp_cmd = match action {
        "pause" => "{\"execute\":\"stop\"}\n",
        "resume" => "{\"execute\":\"cont\"}\n",
        "reset" => "{\"execute\":\"system_reset\"}\n",
        _ => return Err(format!("Unsupported QMP action: {action}")),
    };
    let mut reader = qmp_connect_handshake(id).await?;
    reader
        .get_mut()
        .write_all(qmp_cmd.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await?;
    if action == "pause" {
        let _ = fs::write(vm_paused_path(id), "1");
    } else {
        let _ = fs::remove_file(vm_paused_path(id));
    }
    Ok(format!("VM {id} {action} executed"))
    }
}

pub fn is_vm_paused(id: u32) -> bool {
    read_running_pid(id).is_some() && vm_paused_path(id).exists()
}

pub async fn qmp_monitor_command(id: u32, command_line: &str) -> Result<String, String> {
    #[cfg(not(unix))]
    {
        let _ = (id, command_line);
        return Err("QMP requires Linux".into());
    }
    #[cfg(unix)]
    {
    use tokio::io::AsyncReadExt;
    let clean = command_line.trim();
    if clean.is_empty() || clean.len() > 240 || clean.contains('\n') {
        return Err("Invalid QEMU monitor command".into());
    }
    let mut stream = connect_unix_async_timeout(&vm_qmp_path(id), std::time::Duration::from_secs(3))
        .await
        .map_err(|e| format!("VM {id} QMP unavailable: {e}"))?;
    let mut buf = [0u8; 8192];
    let _ = tokio::time::timeout(std::time::Duration::from_millis(300), stream.read(&mut buf)).await;
    stream
        .write_all(b"{\"execute\":\"qmp_capabilities\"}\n")
        .await
        .map_err(|e| e.to_string())?;
    let _ = tokio::time::timeout(std::time::Duration::from_millis(300), stream.read(&mut buf)).await;
    let payload = serde_json::json!({
        "execute": "human-monitor-command",
        "arguments": { "command-line": clean }
    });
    stream
        .write_all(format!("{payload}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let wait_ms = if clean.starts_with("savevm") || clean.starts_with("loadvm") {
        30_000
    } else if clean.starts_with("delvm") {
        15_000
    } else {
        3_000
    };
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(wait_ms);
    let mut collected = String::new();
    while tokio::time::Instant::now() < deadline {
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(rem.min(std::time::Duration::from_millis(1000)), stream.read(&mut buf)).await {
            Ok(Ok(n)) if n > 0 => {
                collected.push_str(&String::from_utf8_lossy(&buf[..n]));
                for line in collected.lines() {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                        if let Some(ret) = v.get("return").and_then(|r| r.as_str()) {
                            return Ok(ret.to_string());
                        }
                        if let Some(err) = v.get("error").and_then(|e| e.get("desc")).and_then(|d| d.as_str()) {
                            return Err(err.to_string());
                        }
                    }
                }
            }
            Ok(Ok(_)) => break,
            Ok(Err(e)) => return Err(e.to_string()),
            Err(_) => {}
        }
    }
    Ok(collected)
    }
}

pub fn vm_serial_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.serial"))
}

pub async fn qmp_hotplug_memory(id: u32, memory_mb: u64) -> Result<String, String> {
    #[cfg(not(unix))]
    {
        let _ = (id, memory_mb);
        return Err("QMP requires Linux".into());
    }
    #[cfg(unix)]
    {
    let cfg = get_vm_config(id)?;
    let mb = memory_mb.clamp(256, 524_288);
    if mb > cfg.memory_mb {
        return Err(format!("Balloon shrink/expand cannot exceed boot RAM ({} MiB); use Hardware Edit + reboot to increase max RAM", cfg.memory_mb));
    }
    let bytes = mb * 1024 * 1024;
    let mut reader = qmp_connect_handshake(id).await?;
    let cmd = format!("{{\"execute\":\"balloon\",\"arguments\":{{\"value\":{bytes}}}}}\n");
    reader.get_mut().write_all(cmd.as_bytes()).await.map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;
    let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(3)).await?;
    Ok(format!("Adjusted VM {id} active balloon target to {mb} MiB (boot max {} MiB)", cfg.memory_mb))
    }
}

pub async fn qmp_hotplug_vcpu(id: u32, cores: u32) -> Result<String, String> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let target = cores.clamp(1, 128);
    let sockets = cfg.sockets.max(1);
    let max_cores = cfg.cores.max((16 / sockets).max(1)).min((128 / sockets).max(1));
    let cur_total = sockets.saturating_mul(cfg.cores);
    let dst_total = sockets.saturating_mul(target).min(sockets.saturating_mul(max_cores));
    if read_running_pid(id).is_some() {
        let model = resolve_qemu_cpu_model(&cfg.cpu_type);
        let base = model.split(',').next().unwrap_or("host");
        let cpu_dev = if base == "host" && !Path::new("/dev/kvm").exists() {
            "qemu64-x86_64-cpu".to_string()
        } else {
            format!("{base}-x86_64-cpu")
        };
        if dst_total > cur_total {
            for idx in cur_total..dst_total {
                let s_id = idx / max_cores;
                let c_id = idx % max_cores;
                let out = qmp_monitor_command(
                    id,
                    &format!("device_add {cpu_dev},id=cpu{idx},socket-id={s_id},core-id={c_id},thread-id=0"),
                )
                .await?;
                check_hmp_snap_output(&out)?;
            }
        } else if dst_total < cur_total {
            for idx in (dst_total..cur_total).rev() {
                let out = qmp_monitor_command(id, &format!("device_del cpu{idx}")).await?;
                check_hmp_snap_output(&out)?;
            }
        }
    }
    cfg.cores = target;
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Updated VM {id} vCPUs to {target}"))
}

pub fn vm_extra_disk_path_for(id: u32, idx: usize, storage_id: &str) -> PathBuf {
    let fname = format!("vm-{id}-disk-{idx}.qcow2");
    if storage_id.is_empty() || storage_id == "local" {
        return images_dir().join(fname);
    }
    crate::storage_pools::pool_root(Some(storage_id)).join("images").join(fname)
}

pub fn resolve_iso_path(iso_name: &str) -> Option<PathBuf> {
    let clean = crate::storage::sanitize_filename(iso_name).ok()?;
    let local = isos_dir().join(&clean);
    if local.exists() {
        return Some(local);
    }
    for pool in crate::storage_pools::list_pools() {
        if pool.mountpoint.starts_with('/') && !pool.mountpoint.starts_with("/dev/") {
            let cand = PathBuf::from(&pool.mountpoint).join("isos").join(&clean);
            if cand.exists() {
                return Some(cand);
            }
        }
    }
    None
}

fn setup_vm_tap(tap: &str, bridge: &str, vlan: Option<u16>) -> bool {
    if !Path::new(&format!("/sys/class/net/{bridge}")).exists() {
        return false;
    }
    let _ = Command::new("ip").args(["link", "del", tap]).status();
    let created = Command::new("ip")
        .args(["tuntap", "add", "dev", tap, "mode", "tap"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !created {
        return false;
    }
    let attached = Command::new("ip")
        .args(["link", "set", tap, "master", bridge, "up"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !attached {
        let _ = Command::new("ip").args(["link", "del", tap]).status();
        return false;
    }
    if let Some(vid) = vlan.filter(|v| *v >= 1 && *v <= 4094) {
        let _ = Command::new("ip")
            .args(["link", "set", "dev", bridge, "type", "bridge", "vlan_filtering", "1"])
            .status();
        let _ = Command::new("bridge")
            .args(["vlan", "del", "dev", tap, "vid", "1"])
            .status();
        let _ = Command::new("bridge")
            .args(["vlan", "add", "dev", tap, "vid", &vid.to_string(), "pvid", "untagged"])
            .status();
    }
    true
}

fn cleanup_vm_taps(id: u32) {
    for idx in 0..8 {
        let tap = format!("tap{id}i{idx}");
        if Path::new(&format!("/sys/class/net/{tap}")).exists() {
            let _ = Command::new("ip").args(["link", "del", &tap]).status();
        }
    }
}

pub async fn qmp_hotplug_disk(id: u32, size_gb: u64) -> Result<String, String> {
    let cfg = add_vm_disk(id, size_gb)?;
    let idx = cfg.extra_disks.len();
    if read_running_pid(id).is_some() {
        let z = idx - 1;
        let meta = cfg.extra_disk_meta.get(z);
        let blk_uri = meta.map(|m| m.volume_uri.as_str()).filter(|s| !s.is_empty());
        let (file_s, fmt_s) = if let Some(uri) = blk_uri {
            (uri.to_string(), "raw")
        } else {
            (vm_extra_disk_path_for(id, idx, &cfg.storage).to_string_lossy().to_string(), "qcow2")
        };
        let drv = format!("drive-extra{idx}");
        let out1 = qmp_monitor_command(
            id,
            &format!("drive_add 0 id={drv},file={file_s},format={fmt_s},if=none"),
        )
        .await?;
        check_hmp_snap_output(&out1)?;
        let (dev_id, dev_cmd) = if cfg.disk_bus == "scsi" {
            let d = format!("extra-scsi{idx}");
            (d.clone(), format!("device_add scsi-hd,bus=scsihw0.0,drive={drv},id={d}"))
        } else {
            let d = format!("extra-virtio{idx}");
            (d.clone(), format!("device_add virtio-blk-pci,drive={drv},id={d}"))
        };
        let out2 = qmp_monitor_command(id, &dev_cmd).await?;
        check_hmp_snap_output(&out2)?;
        return Ok(format!("Hotplugged +{size_gb} GiB disk ({dev_id}) into running VM {id}"));
    }
    Ok(format!("Attached +{size_gb} GiB disk to VM {id}"))
}

pub async fn qmp_hotplug_nic(id: u32, bridge: &str, vlan: Option<u16>) -> Result<String, String> {
    let br = sanitize_tag(bridge)?;
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let idx = cfg.extra_nics.len() + 1;
    let spec = if let Some(v) = vlan.filter(|v| (1..=4094).contains(v)) {
        format!("bridge={br};tag={v}")
    } else {
        br.clone()
    };
    if read_running_pid(id).is_some() {
        let tap = format!("tap{id}i{idx}");
        let mac = default_mac_for_id(id, idx as u8);
        let nic_dev = match cfg.nic_model.as_str() {
            "e1000" => "e1000",
            "vmxnet3" => "vmxnet3",
            "rtl8139" => "rtl8139",
            _ => "virtio-net-pci",
        };
        if !setup_vm_tap(&tap, &br, vlan) {
            return Err(format!("Failed setting up TAP {tap} on {br}"));
        }
        let out1 = qmp_monitor_command(
            id,
            &format!("netdev_add tap,id=net{idx},ifname={tap},script=no,downscript=no"),
        )
        .await?;
        check_hmp_snap_output(&out1)?;
        let out2 = qmp_monitor_command(
            id,
            &format!("device_add {nic_dev},netdev=net{idx},id=nic{idx},mac={mac}"),
        )
        .await?;
        check_hmp_snap_output(&out2)?;
        cfg.extra_nics.push(spec);
        fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        return Ok(format!("Hotplugged NIC net{idx} ({tap} -> {br}) into running VM {id}"));
    }
    cfg.extra_nics.push(spec);
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Added NIC net{idx} ({br}) to VM {id}"))
}

fn check_hmp_snap_output(out: &str) -> Result<String, String> {
    let low = out.to_ascii_lowercase();
    if low.contains("error") || low.contains("failed") || low.contains("could not") {
        return Err(out.trim().to_string());
    }
    Ok(out.to_string())
}

pub async fn qmp_live_snapshot(id: u32, tag: &str) -> Result<String, String> {
    qmp_live_snapshot_opts(id, tag, true).await
}

pub async fn qmp_live_snapshot_opts(id: u32, tag: &str, include_ram: bool) -> Result<String, String> {
    let clean = sanitize_tag(tag)?;
    if include_ram {
        let out = qmp_monitor_command(id, &format!("savevm {clean}")).await?;
        return check_hmp_snap_output(&out);
    }
    #[cfg(not(unix))]
    {
        return Err("QMP requires Linux".into());
    }
    #[cfg(unix)]
    {
        let cfg = get_vm_config(id)?;
        let primary_drv = match cfg.disk_bus.as_str() {
            "scsi" => "drive-scsi0",
            "sata" => "drive-sata0",
            _ => "drive-virtio0",
        };
        let mut drives = vec![primary_drv.to_string()];
        for idx in 1..=cfg.extra_disks.len() {
            drives.push(format!("drive-extra{idx}"));
        }
        let mut reader = qmp_connect_handshake(id).await?;
        for drv in drives {
            let cmd = format!(
                "{{\"execute\":\"blockdev-snapshot-internal-sync\",\"arguments\":{{\"device\":\"{drv}\",\"name\":\"{clean}\"}}}}\n"
            );
            reader.get_mut().write_all(cmd.as_bytes()).await.map_err(|e| e.to_string())?;
            let _ = reader.get_mut().flush().await;
            let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(10)).await?;
        }
        Ok(format!("Created disk-only live snapshot '{clean}' on VM {id}"))
    }
}

pub async fn qmp_live_rollback(id: u32, tag: &str) -> Result<String, String> {
    let clean = sanitize_tag(tag)?;
    let out = qmp_monitor_command(id, &format!("loadvm {clean}")).await?;
    check_hmp_snap_output(&out)
}

pub async fn qmp_live_delete_snapshot(id: u32, tag: &str) -> Result<(), String> {
    let clean = sanitize_tag(tag)?;
    let out = qmp_monitor_command(id, &format!("delvm {clean}")).await?;
    check_hmp_snap_output(&out)?;
    let mut meta = load_snaps_meta(id);
    meta.retain(|s| s.tag != clean);
    let _ = fs::write(snaps_meta_path(id), serde_json::to_string_pretty(&meta).unwrap_or_default());
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceMapping {
    pub id: String,
    pub kind: String,      // "pci" | "usb" | "dir"
    pub device_id: String, // BDF "0000:01:00.0", USB "046d:c52b", or host path "/mnt/..."
    #[serde(default)]
    pub node: String,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomCpuModel {
    pub id: String,
    #[serde(default)]
    pub reported_model: String,
    #[serde(default)]
    pub flags: String,
    #[serde(default)]
    pub phys_bits: String,
    #[serde(default)]
    pub comment: String,
}

const MAPPINGS_FILE: &str = "/etc/cero-ve/mappings.json";
const CPU_MODELS_FILE: &str = "/etc/cero-ve/cpu-models.json";

pub fn list_custom_cpu_models() -> Vec<CustomCpuModel> {
    fs::read_to_string(CPU_MODELS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_custom_cpu_model(mut m: CustomCpuModel) -> Result<Vec<CustomCpuModel>, String> {
    m.id = sanitize_tag(&m.id)?;
    m.reported_model = sanitize_cpu_token(&m.reported_model);
    if m.reported_model.is_empty() {
        m.reported_model = "host".into();
    }
    m.flags = m.flags
        .split(',')
        .map(|s| sanitize_cpu_token(s.trim()))
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(",");
    m.phys_bits = m.phys_bits.trim().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let _ = fs::create_dir_all("/etc/cero-ve");
    let mut list = list_custom_cpu_models();
    list.retain(|x| x.id != m.id);
    list.push(m);
    fs::write(CPU_MODELS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_custom_cpu_model(id: &str) -> Result<Vec<CustomCpuModel>, String> {
    let clean = sanitize_tag(id)?;
    let mut list = list_custom_cpu_models();
    list.retain(|x| x.id != clean);
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(CPU_MODELS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn list_mappings() -> Vec<ResourceMapping> {
    fs::read_to_string(MAPPINGS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_mapping(mut m: ResourceMapping) -> Result<Vec<ResourceMapping>, String> {
    m.id = sanitize_tag(&m.id)?;
    if !matches!(m.kind.as_str(), "pci" | "usb" | "dir") {
        return Err("Mapping kind must be 'pci', 'usb', or 'dir'".into());
    }
    if m.device_id.trim().is_empty() {
        return Err("Device ID (BDF, vid:pid, or directory path) is required".into());
    }
    if m.kind == "dir" && !m.device_id.trim().starts_with('/') {
        return Err("Directory mapping path must start with '/'".into());
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    let mut list = list_mappings();
    list.retain(|x| x.id != m.id);
    list.push(m);
    fs::write(MAPPINGS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_mapping(id: &str) -> Result<Vec<ResourceMapping>, String> {
    let clean = sanitize_tag(id)?;
    let mut list = list_mappings();
    list.retain(|x| x.id != clean);
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(MAPPINGS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn move_vm_disk(id: u32, target_storage: &str) -> Result<String, String> {
    move_vm_disk_idx_offline(id, 0, target_storage, true)
}

pub fn move_vm_disk_idx_offline(
    id: u32,
    disk_idx: usize,
    target_storage: &str,
    delete_source: bool,
) -> Result<String, String> {
    if read_running_pid(id).is_some() {
        return Err("Stop VM before offline disk move".into());
    }
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let dst_pool = sanitize_tag(target_storage)?;
    let (src_str, src_blk, disk_gb, dst_file) = if disk_idx == 0 {
        if cfg.storage == dst_pool {
            return Err(format!("VM {id} disk 0 is already on '{dst_pool}'"));
        }
        let s_blk = cfg.volume_uri.trim().to_string();
        let src_s = if !s_blk.is_empty() { s_blk.clone() } else { vm_disk_path_for(id, &cfg.storage).to_string_lossy().to_string() };
        (src_s, s_blk, cfg.disk_gb, vm_disk_path_for(id, &dst_pool))
    } else {
        let z = disk_idx - 1;
        if z >= cfg.extra_disks.len() {
            return Err(format!("Extra disk index {disk_idx} not found on VM {id}"));
        }
        let (st, _) = extra_disk_storage_and_bus(&cfg, z);
        if st == dst_pool {
            return Err(format!("VM {id} disk {disk_idx} is already on '{dst_pool}'"));
        }
        let s_blk = cfg.extra_disk_meta.get(z).map(|m| m.volume_uri.trim().to_string()).unwrap_or_default();
        let src_s = if !s_blk.is_empty() { s_blk.clone() } else { vm_extra_disk_path_for(id, disk_idx, &st).to_string_lossy().to_string() };
        (src_s, s_blk, cfg.extra_disks[z], vm_extra_disk_path_for(id, disk_idx, &dst_pool))
    };
    if src_blk.is_empty() && !Path::new(&src_str).exists() {
        return Err(format!("Source disk {src_str} not found"));
    }
    let src_fmt = if src_blk.is_empty() { "qcow2" } else { "raw" };
    let vol_name = format!("vm-{id}-disk-{disk_idx}");
    let new_vol_uri = if let Some(uri) = crate::storage_pools::provision_block_volume(&dst_pool, &vol_name, disk_gb.max(1))? {
        let out = Command::new("qemu-img")
            .args(["convert", "-f", src_fmt, "-O", "raw", &src_str, &uri])
            .output()
            .map_err(|e| format!("qemu-img convert failed: {e}"))?;
        if !out.status.success() {
            crate::storage_pools::destroy_block_volume(&uri);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        uri
    } else {
        if let Some(parent) = dst_file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let out = Command::new("qemu-img")
            .args(["convert", "-f", src_fmt, "-O", "qcow2", &src_str, &dst_file.to_string_lossy()])
            .output()
            .map_err(|e| format!("qemu-img convert failed: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_file(&dst_file);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        String::new()
    };
    if delete_source {
        if !src_blk.is_empty() {
            crate::storage_pools::destroy_block_volume(&src_blk);
        } else {
            let _ = fs::remove_file(&src_str);
        }
    }
    if disk_idx == 0 {
        cfg.storage = dst_pool.clone();
        cfg.volume_uri = new_vol_uri;
    } else {
        while cfg.extra_disk_meta.len() < cfg.extra_disks.len() {
            cfg.extra_disk_meta.push(ExtraDiskMeta {
                storage: cfg.storage.clone(),
                bus: "virtio".into(),
                ..Default::default()
            });
        }
        cfg.extra_disk_meta[disk_idx - 1].storage = dst_pool.clone();
        cfg.extra_disk_meta[disk_idx - 1].volume_uri = new_vol_uri;
    }
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Moved VM {id} disk {disk_idx} to '{dst_pool}'"))
}

pub async fn move_vm_disk_live_opts(
    id: u32,
    disk_idx: usize,
    target_storage: &str,
    delete_source: bool,
) -> Result<String, String> {
    if read_running_pid(id).is_none() {
        return move_vm_disk_idx_offline(id, disk_idx, target_storage, delete_source);
    }
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let dst_pool = sanitize_tag(target_storage)?;
    let (src, dst, drive_id) = if disk_idx == 0 {
        if cfg.storage == dst_pool {
            return Err(format!("VM {id} disk 0 is already on '{dst_pool}'"));
        }
        let drv = match cfg.disk_bus.as_str() {
            "scsi" => "drive-scsi0",
            "sata" => "drive-sata0",
            _ => "drive-virtio0",
        };
        (vm_disk_path_for(id, &cfg.storage), vm_disk_path_for(id, &dst_pool), drv.to_string())
    } else {
        let z = disk_idx - 1;
        if z >= cfg.extra_disks.len() {
            return Err(format!("Extra disk index {disk_idx} not found on VM {id}"));
        }
        let (st, bus) = extra_disk_storage_and_bus(&cfg, z);
        if st == dst_pool {
            return Err(format!("VM {id} disk {disk_idx} is already on '{dst_pool}'"));
        }
        let drv = if bus == "scsi" {
            format!("drive-extra{disk_idx}")
        } else {
            return Err("Live move of non-SCSI extra disk requires stopping VM".into());
        };
        (vm_extra_disk_path_for(id, disk_idx, &st), vm_extra_disk_path_for(id, disk_idx, &dst_pool), drv)
    };
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    #[cfg(not(unix))]
    {
        let _ = (cfg, dst_pool, src, dst, drive_id, disk_idx, delete_source);
        return Err("Live disk mirror requires Linux".into());
    }
    #[cfg(unix)]
    {
    use tokio::io::AsyncReadExt;
    let mut stream = connect_unix_async_timeout(&vm_qmp_path(id), std::time::Duration::from_secs(3))
        .await
        .map_err(|e| format!("VM {id} QMP unavailable: {e}"))?;
    let mut buf = [0u8; 8192];
    let _ = tokio::time::timeout(std::time::Duration::from_millis(300), stream.read(&mut buf)).await;
    stream
        .write_all(b"{\"execute\":\"qmp_capabilities\"}\n")
        .await
        .map_err(|e| e.to_string())?;
    let _ = tokio::time::timeout(std::time::Duration::from_millis(300), stream.read(&mut buf)).await;
    let mirror = serde_json::json!({
        "execute": "drive-mirror",
        "arguments": {
            "device": drive_id,
            "target": dst.to_string_lossy(),
            "sync": "full",
            "format": "qcow2",
            "mode": "absolute-paths"
        }
    });
    stream
        .write_all(format!("{mirror}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let ack_n = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read(&mut buf))
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or(0);
    let ack = String::from_utf8_lossy(&buf[..ack_n]);
    if ack.contains("\"error\"") {
        return Err(format!("QMP drive-mirror rejected: {}", ack.trim()));
    }
    let mut ready = false;
    for _ in 0..3600 {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if stream.write_all(b"{\"execute\":\"query-block-jobs\"}\n").await.is_err() {
            break;
        }
        if let Ok(Ok(n)) = tokio::time::timeout(std::time::Duration::from_secs(2), stream.read(&mut buf)).await {
            let txt = String::from_utf8_lossy(&buf[..n]);
            for line in txt.lines() {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                    if let Some(arr) = v.get("return").and_then(|r| r.as_array()) {
                        if let Some(job) = arr.iter().find(|j| j.get("device").and_then(|d| d.as_str()) == Some(drive_id.as_str())) {
                            if job.get("ready").and_then(|r| r.as_bool()) == Some(true) {
                                ready = true;
                            }
                        } else if arr.is_empty() && ready {
                            break;
                        }
                    }
                }
            }
            if ready {
                break;
            }
        }
    }
    if !ready {
        let cancel = serde_json::json!({ "execute": "block-job-cancel", "arguments": { "device": drive_id } });
        let _ = stream.write_all(format!("{cancel}\n").as_bytes()).await;
        return Err("Live drive-mirror timed out or failed before reaching ready state (source disk preserved)".into());
    }
    let complete = serde_json::json!({
        "execute": "block-job-complete",
        "arguments": { "device": drive_id }
    });
    stream
        .write_all(format!("{complete}\n").as_bytes())
        .await
        .map_err(|e| format!("QMP block-job-complete failed: {e}"))?;
    let mut completed = false;
    for _ in 0..60 {
        if let Ok(Ok(n)) = tokio::time::timeout(std::time::Duration::from_millis(500), stream.read(&mut buf)).await {
            if n > 0 && String::from_utf8_lossy(&buf[..n]).contains("BLOCK_JOB_COMPLETED") {
                completed = true;
                break;
            }
        }
    }
    if !completed || !dst.exists() {
        return Err("block-job-complete did not confirm completion (source disk preserved)".into());
    }
    if delete_source && src.exists() {
        let _ = fs::remove_file(&src);
    }
    if disk_idx == 0 {
        cfg.storage = dst_pool.clone();
    } else {
        while cfg.extra_disk_meta.len() < cfg.extra_disks.len() {
            cfg.extra_disk_meta.push(ExtraDiskMeta {
                storage: cfg.storage.clone(),
                bus: "scsi".into(),
                ..Default::default()
            });
        }
        cfg.extra_disk_meta[disk_idx - 1].storage = dst_pool.clone();
    }
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Live-moved VM {id} disk {disk_idx} to '{dst_pool}'"))
    }
}

pub fn ensure_dirs() -> Result<(), String> {
    for dir in [
        vms_dir(),
        images_dir(),
        isos_dir(),
        Path::new(DATA_ROOT).join("backups"),
        PathBuf::from(RUN_ROOT),
    ] {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create {}: {e}", dir.display()))?;
    }
    Ok(())
}

pub fn read_running_pid(id: u32) -> Option<u32> {
    let pid_str = fs::read_to_string(vm_pid_path(id)).ok()?;
    let pid: u32 = pid_str.trim().parse().ok()?;
    if Path::new(&format!("/proc/{pid}")).exists() {
        Some(pid)
    } else {
        None
    }
}

pub fn get_vm_config(id: u32) -> Result<VmConfig, String> {
    let raw = fs::read_to_string(vm_config_path(id)).map_err(|_| format!("VM {id} not found"))?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn read_proc_guest_stats(pid: u32) -> (u64, u64, u64, u64) {
    let mem_bytes = fs::read_to_string(format!("/proc/{pid}/status"))
        .ok()
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("VmRSS:"))
                .and_then(|v| v.split_whitespace().next())
                .and_then(|n| n.parse::<u64>().ok())
        })
        .unwrap_or(0)
        .saturating_mul(1024);

    // /proc/<pid>/stat: fields after ')' have utime at index 11 and stime at index 12 (100Hz ticks -> 10_000 usec)
    let cpu_usec = fs::read_to_string(format!("/proc/{pid}/stat"))
        .ok()
        .and_then(|s| s.rsplit_once(')').map(|(_, rest)| rest.to_string()))
        .map(|rest| {
            let f: Vec<&str> = rest.split_whitespace().collect();
            let utime = f.get(11).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            let stime = f.get(12).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
            utime.saturating_add(stime).saturating_mul(10_000)
        })
        .unwrap_or(0);

    let io_bytes = fs::read_to_string(format!("/proc/{pid}/io"))
        .ok()
        .map(|s| {
            let mut total = 0u64;
            for l in s.lines() {
                if let Some(v) = l.strip_prefix("read_bytes:").or_else(|| l.strip_prefix("write_bytes:")) {
                    total = total.saturating_add(v.trim().parse::<u64>().unwrap_or(0));
                }
            }
            total
        })
        .unwrap_or(0);

    let uptime = crate::lxc::proc_uptime_secs(pid);

    (mem_bytes, cpu_usec, io_bytes, uptime)
}

pub fn read_vm_tap_net_bytes(id: u32) -> u64 {
    let mut total = 0u64;
    for idx in 0..8 {
        let base = format!("/sys/class/net/tap{id}i{idx}/statistics");
        let rx = fs::read_to_string(format!("{base}/rx_bytes"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);
        let tx = fs::read_to_string(format!("{base}/tx_bytes"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .unwrap_or(0);
        total = total.saturating_add(rx).saturating_add(tx);
    }
    total
}

pub fn list_vms() -> Result<Vec<VmView>, String> {
    let _ = ensure_dirs();
    let mut out = Vec::new();
    let entries = fs::read_dir(vms_dir()).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if entry.path().extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(entry.path()) {
            if let Ok(cfg) = serde_json::from_str::<VmConfig>(&raw) {
                let pid = read_running_pid(cfg.id);
                let status = if pid.is_some() {
                    if is_vm_paused(cfg.id) { "paused" } else { "running" }
                } else if cfg.hibernated {
                    "hibernated"
                } else {
                    "stopped"
                }
                .to_string();
                let (mem_used_bytes, cpu_usage_usec, disk_io_bytes, uptime_secs) =
                    pid.map(read_proc_guest_stats).unwrap_or((0, 0, 0, 0));
                let net_bytes = if pid.is_some() { read_vm_tap_net_bytes(cfg.id) } else { 0 };
                let disk_used_bytes = fs::metadata(vm_disk_path_for(cfg.id, &cfg.storage))
                    .map(|m| m.len())
                    .unwrap_or(0);
                let guest_ips = if pid.is_some() && cfg.agent {
                    query_qga_ips(cfg.id)
                } else {
                    Vec::new()
                };
                out.push(VmView {
                    config: cfg,
                    status,
                    pid,
                    mem_used_bytes,
                    cpu_usage_usec,
                    disk_io_bytes,
                    net_bytes,
                    disk_used_bytes,
                    uptime_secs,
                    guest_ips,
                });
            }
        }
    }
    out.sort_by_key(|v| v.config.id);
    Ok(out)
}

pub fn parse_vm_id_filename(name: &str) -> Option<u32> {
    if name.ends_with(".snaps.json") {
        return None;
    }
    let stem = name.strip_suffix(".json")?;
    let id_str = stem.strip_prefix("vm-").unwrap_or(stem);
    id_str.parse::<u32>().ok()
}

pub fn local_vm_ids() -> std::collections::HashSet<u32> {
    let mut ids = std::collections::HashSet::new();
    if let Ok(entries) = fs::read_dir(vms_dir()) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if let Some(id) = parse_vm_id_filename(&name) {
                ids.insert(id);
            }
        }
    }
    ids
}

pub fn guest_id_in_use(id: u32) -> Option<String> {
    if vm_config_path(id).exists() {
        return Some(format!("VM {id}"));
    }
    if let Ok(cts) = crate::lxc::list_containers() {
        if let Some(ct) = cts.into_iter().find(|c| c.ctid == id) {
            return Some(format!("CT '{}' ({id})", ct.name));
        }
    }
    if let Ok(raw) = fs::read_to_string(Path::new(DATA_ROOT).join("cluster-guests.json")) {
        if let Ok(ids) = serde_json::from_str::<Vec<u32>>(&raw) {
            if ids.contains(&id) {
                return Some(format!("cluster guest {id}"));
            }
        }
    }
    None
}

pub fn next_vm_id(existing: &[VmView]) -> u32 {
    let opts = crate::system::get_datacenter_options();
    let mut used = std::collections::HashSet::new();
    let mut max_id = 99u32;
    for v in existing {
        used.insert(v.config.id);
        max_id = max_id.max(v.config.id);
    }
    if let Ok(cts) = crate::lxc::list_containers() {
        for c in cts {
            used.insert(c.ctid);
            max_id = max_id.max(c.ctid);
        }
    }
    if let Ok(raw) = fs::read_to_string(Path::new(DATA_ROOT).join("cluster-guests.json")) {
        if let Ok(ids) = serde_json::from_str::<Vec<u32>>(&raw) {
            for cid in ids {
                used.insert(cid);
                max_id = max_id.max(cid);
            }
        }
    }
    (opts.next_id_min.max(100)..=opts.next_id_max.max(100))
        .find(|cand| !used.contains(cand))
        .unwrap_or_else(|| max_id.max(99) + 1)
}

fn allocate_vnc_port(id: u32) -> u16 {
    let used: std::collections::HashSet<u16> = list_vms()
        .unwrap_or_default()
        .into_iter()
        .map(|v| v.config.vnc_port)
        .collect();
    let start = 5900 + ((id % 900) as u16);
    for off in 0..900u16 {
        let cand = 5900 + ((start - 5900 + off) % 900);
        if !used.contains(&cand) {
            return cand;
        }
    }
    start
}

pub fn create_vm(req: CreateVmRequest) -> Result<VmView, String> {
    ensure_dirs()?;
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err("VM name is required".into());
    }
    let existing = list_vms()?;
    let id = req.id.unwrap_or_else(|| next_vm_id(&existing));
    if let Some(owner) = guest_id_in_use(id) {
        return Err(format!("Guest ID {id} is already used by {owner}"));
    }

    let storage_id = req
        .storage
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local")
        .to_string();
    let volume_uri = match crate::storage_pools::provision_block_volume(&storage_id, &format!("vm-{id}-disk-0"), req.disk_gb.max(1))? {
        Some(uri) => uri,
        None => {
            let disk = vm_disk_path_for(id, &storage_id);
            let status = Command::new("qemu-img")
                .args([
                    "create",
                    "-f",
                    "qcow2",
                    &disk.to_string_lossy(),
                    &format!("{}G", req.disk_gb.max(1)),
                ])
                .output()
                .map_err(|e| format!("qemu-img failed: {e}"))?;
            if !status.status.success() {
                return Err(String::from_utf8_lossy(&status.stderr).trim().to_string());
            }
            String::new()
        }
    };

    let clean_iso = req
        .iso
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(crate::storage::sanitize_filename)
        .transpose()?;
    let vnc_port = allocate_vnc_port(id);
    let mac = req
        .mac_addr
        .as_deref()
        .map(str::trim)
        .filter(|m| m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':'))
        .map(|m| m.to_uppercase())
        .unwrap_or_else(|| default_mac_for_id(id, 0));
    let cfg = VmConfig {
        id,
        name,
        sockets: req.sockets.unwrap_or(1).clamp(1, 4),
        cores: req.cores.clamp(1, 128),
        cpu_type: req.cpu_type.unwrap_or_else(default_cpu_type),
        memory_mb: req.memory_mb.max(256),
        balloon_min_mb: req.balloon_min_mb.unwrap_or(0),
        numa: req.numa.unwrap_or(false),
        cpu_limit: req.cpu_limit.unwrap_or(0.0).clamp(0.0, 128.0),
        cpu_units: req.cpu_units.unwrap_or(1024).clamp(1, 10000),
        disk_gb: req.disk_gb.max(1),
        storage: storage_id,
        disk_bus: req.disk_bus.unwrap_or_else(default_disk_bus),
        iso: clean_iso,
        bridge: sanitize_tag(req.bridge.as_deref().unwrap_or("vmbr0"))?,
        net_mode: crate::network::normalize_net_mode(req.net_mode.as_deref())?,
        vlan: req.vlan,
        net0_rate_mbps: req.net0_rate_mbps.unwrap_or(0).min(100_000),
        bios: req.bios.unwrap_or_else(|| "seabios".into()),
        machine: req.machine.unwrap_or_else(|| "q35".into()),
        onboot: req.onboot.unwrap_or(false),
        vnc_port,
        cloudinit: None,
        is_template: false,
        hibernated: false,
        extra_disks: Vec::new(),
        extra_nics: Vec::new(),
        pci_devices: Vec::new(),
        tpm2: req.tpm2.unwrap_or(false),
        agent: req.agent.unwrap_or(true),
        boot_order: default_boot_order(),
        display: req
            .display
            .as_deref()
            .filter(|d| matches!(*d, "std" | "virtio" | "virtio-gl" | "qxl" | "spice" | "serial0"))
            .map(String::from)
            .unwrap_or_else(default_display),
        usb_devices: Vec::new(),
        virtiofs_shares: Vec::new(),
        discard: true,
        io_mbps: 0,
        io_iops: 0,
        volume_uri,
        disk_cache: req.disk_cache.unwrap_or_default(),
        iothread: req.iothread.unwrap_or(true),
        nic_model: req.nic_model.unwrap_or_else(default_nic_model),
        mac_addr: mac,
        startup_order: req.startup_order.unwrap_or(0),
        startup_delay: req.startup_delay.unwrap_or(0),
        tags: req.tags.unwrap_or_default(),
        pending: std::collections::BTreeMap::new(),
        pending_orig: None,
        os_type: req.os_type.unwrap_or_else(|| "linux".into()),
        secure_boot: req.secure_boot.unwrap_or(false),
        protection: req.protection.unwrap_or(false),
        rng: req.rng.unwrap_or(true),
        tablet: req.tablet.unwrap_or(true),
        localtime: req.localtime.unwrap_or(false),
        extra_disk_meta: Vec::new(),
        hookscript: validate_hookscript(req.hookscript.as_deref().unwrap_or(""))?,
    };

    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;

    Ok(VmView {
        config: cfg,
        status: "stopped".into(),
        pid: None,
        mem_used_bytes: 0,
        cpu_usage_usec: 0,
        disk_io_bytes: 0,
        net_bytes: 0,
        disk_used_bytes: 0,
        uptime_secs: 0,
        guest_ips: Vec::new(),
    })
}

pub fn update_vm(id: u32, req: UpdateVmRequest) -> Result<VmConfig, String> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let orig_snapshot = if read_running_pid(id).is_some() && cfg.pending_orig.is_none() && !req.clear_pending.unwrap_or(false) {
        serde_json::to_value(&cfg).ok()
    } else {
        None
    };
    if let Some(name) = req.name {
        let trimmed = name.trim().to_string();
        if !trimmed.is_empty() {
            cfg.name = trimmed;
        }
    }
    if let Some(s) = req.sockets {
        cfg.sockets = s.clamp(1, 4);
    }
    if let Some(c) = req.cores {
        cfg.cores = c.clamp(1, 128);
    }
    if let Some(cpu) = req.cpu_type {
        cfg.cpu_type = cpu;
    }
    if let Some(m) = req.memory_mb {
        cfg.memory_mb = m.max(256);
    }
    if let Some(bmin) = req.balloon_min_mb {
        cfg.balloon_min_mb = bmin;
    }
    if let Some(n) = req.numa {
        cfg.numa = n;
    }
    if let Some(lim) = req.cpu_limit {
        cfg.cpu_limit = lim.clamp(0.0, 128.0);
    }
    if let Some(u) = req.cpu_units {
        cfg.cpu_units = u.clamp(1, 10000);
    }
    if let Some(iso) = req.iso {
        let t = iso.trim();
        cfg.iso = if t.is_empty() { None } else { Some(crate::storage::sanitize_filename(t)?) };
    }
    if let Some(br) = req.bridge {
        cfg.bridge = sanitize_tag(&br)?;
    }
    if let Some(mode) = req.net_mode {
        cfg.net_mode = crate::network::normalize_net_mode(Some(&mode))?;
    }
    if let Some(v) = req.vlan {
        cfg.vlan = if (1..=4094).contains(&v) { Some(v) } else { None };
    }
    if let Some(r) = req.net0_rate_mbps {
        cfg.net0_rate_mbps = r.min(100_000);
    }
    if let Some(bios) = req.bios {
        cfg.bios = bios;
    }
    if let Some(machine) = req.machine {
        let clean = sanitize_machine_type(&machine);
        if !clean.is_empty() {
            cfg.machine = clean;
        }
    }
    if let Some(onboot) = req.onboot {
        cfg.onboot = onboot;
    }
    if let Some(nics) = req.extra_nics {
        let def_m = cfg.nic_model.clone();
        cfg.extra_nics = nics
            .into_iter()
            .filter_map(|n| sanitize_nic_spec_str(&n, &def_m))
            .collect();
    }
    if let Some(pcis) = req.pci_devices {
        cfg.pci_devices = pcis
            .into_iter()
            .map(|p| p.trim().to_string())
            .filter(|p| {
                !p.is_empty()
                    && p.chars()
                        .all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')
            })
            .collect();
    }
    if let Some(tpm2) = req.tpm2 {
        cfg.tpm2 = tpm2;
    }
    if let Some(agent) = req.agent {
        cfg.agent = agent;
    }
    if let Some(bo) = req.boot_order {
        let clean: String = bo.chars().filter(|c| matches!(c, 'c' | 'd' | 'n')).collect();
        if !clean.is_empty() {
            cfg.boot_order = clean;
        }
    }
    if let Some(disp) = req.display {
        if matches!(disp.as_str(), "std" | "virtio" | "virtio-gl" | "qxl" | "spice" | "serial0") {
            cfg.display = disp;
        }
    }
    if let Some(usbs) = req.usb_devices {
        cfg.usb_devices = usbs
            .into_iter()
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty() && u.chars().all(|c| c.is_ascii_hexdigit() || c == ':'))
            .collect();
    }
    if let Some(shares) = req.virtiofs_shares {
        cfg.virtiofs_shares = shares
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with('/') && !s.contains("..") && !s.contains('\n'))
            .collect();
    }
    if let Some(d) = req.discard {
        cfg.discard = d;
    }
    if let Some(mbps) = req.io_mbps {
        cfg.io_mbps = mbps.min(100_000);
    }
    if let Some(iops) = req.io_iops {
        cfg.io_iops = iops.min(1_000_000);
    }
    if let Some(cache) = req.disk_cache {
        if matches!(cache.as_str(), "" | "none" | "writeback" | "writethrough" | "directsync") {
            cfg.disk_cache = cache;
        }
    }
    if let Some(iot) = req.iothread {
        cfg.iothread = iot;
    }
    if let Some(nm) = req.nic_model {
        if matches!(nm.as_str(), "virtio" | "e1000" | "vmxnet3" | "rtl8139") {
            cfg.nic_model = nm;
        }
    }
    if let Some(mac) = req.mac_addr {
        let m = mac.trim().to_uppercase();
        if m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':') {
            cfg.mac_addr = m;
        }
    }
    if let Some(ord) = req.startup_order {
        cfg.startup_order = ord;
    }
    if let Some(dly) = req.startup_delay {
        cfg.startup_delay = dly.min(3600);
    }
    if let Some(tags) = req.tags {
        cfg.tags = tags
            .into_iter()
            .filter_map(|t| sanitize_tag(&t).ok())
            .take(12)
            .collect();
    }
    if let Some(os) = req.os_type {
        if matches!(os.as_str(), "linux" | "windows" | "other") {
            cfg.os_type = os;
        }
    }
    if let Some(sb) = req.secure_boot {
        if sb && !cfg.secure_boot && read_running_pid(id).is_none() {
            let _ = fs::remove_file(vm_efivars_path(id));
            let _ = fs::remove_file(vm_efivars_legacy_path(id));
        }
        cfg.secure_boot = sb;
    }
    if let Some(pr) = req.protection {
        cfg.protection = pr;
    }
    if let Some(r) = req.rng {
        cfg.rng = r;
    }
    if let Some(tb) = req.tablet {
        cfg.tablet = tb;
    }
    if let Some(lt) = req.localtime {
        cfg.localtime = lt;
    }
    if let Some(ref hs) = req.hookscript {
        cfg.hookscript = validate_hookscript(hs)?;
    }
    if let Some(rm_fs) = req.remove_virtiofs_idx {
        if rm_fs < cfg.virtiofs_shares.len() {
            cfg.virtiofs_shares.remove(rm_fs);
        }
    }
    if req.remove_cloudinit.unwrap_or(false) {
        cfg.cloudinit = None;
        let _ = fs::remove_file(vm_cloudinit_path(id));
    }
    if req.clear_pending.unwrap_or(false) {
        cfg.pending.clear();
        cfg.pending_orig = None;
    } else if read_running_pid(id).is_some() {
        // Record original pre-edit snapshot (on first pending change) so Revert actually restores values
        if cfg.pending_orig.is_none() {
            cfg.pending_orig = orig_snapshot;
        }
        cfg.pending.insert("hardware".into(), format!("{}C / {} MiB / {} / {}", cfg.cores, cfg.memory_mb, cfg.bios, cfg.nic_model));
    }

    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn revert_vm_pending(id: u32) -> Result<VmConfig, String> {
    let mut cfg = get_vm_config(id)?;
    if let Some(orig_val) = cfg.pending_orig.take() {
        if let Ok(mut restored) = serde_json::from_value::<VmConfig>(orig_val) {
            restored.pending.clear();
            restored.pending_orig = None;
            cfg = restored;
        }
    }
    cfg.pending.clear();
    cfg.pending_orig = None;
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn start_vm(id: u32) -> Result<(), String> {
    start_vm_with_incoming(id, None)
}

pub fn start_vm_with_incoming(id: u32, incoming_port: Option<u16>) -> Result<(), String> {
    ensure_dirs()?;
    if read_running_pid(id).is_some() {
        return Ok(());
    }
    let _ = fs::remove_file(vm_paused_path(id));
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    if cfg.is_template {
        return Err(format!("VM {id} is a template; clone it before starting"));
    }
    run_guest_hookscript(&cfg.hookscript, &id.to_string(), "pre-start")?;
    if !cfg.pending.is_empty() {
        cfg.pending.clear();
        let _ = fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
    }
    let sockets = cfg.sockets.max(1);
    let total_vcpus = sockets.saturating_mul(cfg.cores).max(1);
    let max_cores = cfg.cores.max((16 / sockets).max(1)).min((128 / sockets).max(1));
    let max_vcpus = sockets.saturating_mul(max_cores).max(total_vcpus);

    let (disk_file, disk_fmt) = if !cfg.volume_uri.is_empty() {
        (cfg.volume_uri.clone(), "raw")
    } else {
        (vm_disk_path_for(id, &cfg.storage).to_string_lossy().to_string(), "qcow2")
    };
    let mut drive_opts = format!("file={disk_file},format={disk_fmt}");
    if cfg.discard {
        drive_opts.push_str(",discard=unmap");
    }
    if matches!(cfg.disk_cache.as_str(), "none" | "writeback" | "writethrough" | "directsync") {
        drive_opts.push_str(&format!(",cache={}", cfg.disk_cache));
        if cfg.disk_cache == "none" {
            drive_opts.push_str(",aio=threads");
        }
    }
    if cfg.io_mbps > 0 {
        drive_opts.push_str(&format!(",throttling.bps-total={}", cfg.io_mbps * 1_048_576));
    }
    if cfg.io_iops > 0 {
        drive_opts.push_str(&format!(",throttling.iops-total={}", cfg.io_iops));
    }

    let machine_arg = if cfg.bios == "ovmf" && cfg.secure_boot && !cfg.machine.contains("smm=") {
        format!("{},smm=on", cfg.machine)
    } else {
        cfg.machine.clone()
    };
    let safe_vm_name = cfg.name.replace([',', '\n', '\r'], "_");
    let mut cmd = Command::new("qemu-system-x86_64");
    cmd.args([
        "-name", &safe_vm_name,
        "-machine", &machine_arg,
        "-smp", &format!("{total_vcpus},maxcpus={max_vcpus},sockets={sockets},cores={max_cores}"),
        "-m", &cfg.memory_mb.to_string(),
        "-vnc", &format!("127.0.0.1:{}", cfg.vnc_port.saturating_sub(5900)),
        "-qmp", &format!("unix:{},server,nowait", vm_qmp_path(id).display()),
        "-serial", &format!("unix:{},server,nowait", vm_serial_path(id).display()),
        "-pidfile", &vm_pid_path(id).to_string_lossy(),
        "-daemonize",
    ]);
    if machine_arg.starts_with("q35") {
        for slot in 1..=4 {
            cmd.args(["-device", &format!("pcie-root-port,id=rp{slot},chassis={slot}")]);
        }
    }
    if cfg.iothread {
        cmd.args(["-object", "iothread,id=iothread0"]);
    }
    match cfg.disk_bus.as_str() {
        "scsi" => {
            let scsi_ctrl = if cfg.iothread {
                "virtio-scsi-pci,id=scsihw0,iothread=iothread0"
            } else {
                "virtio-scsi-pci,id=scsihw0"
            };
            cmd.args([
                "-device", scsi_ctrl,
                "-drive", &format!("{drive_opts},if=none,id=drive-scsi0"),
                "-device", "scsi-hd,bus=scsihw0.0,drive=drive-scsi0,id=scsi0",
            ]);
        }
        "sata" => {
            cmd.args([
                "-device", "ahci,id=ahci0",
                "-drive", &format!("{drive_opts},if=none,id=drive-sata0"),
                "-device", "ide-hd,bus=ahci0.0,drive=drive-sata0,id=sata0",
            ]);
        }
        _ => {
            let blk_dev = if cfg.iothread {
                "virtio-blk-pci,drive=drive-virtio0,id=virtio0,iothread=iothread0"
            } else {
                "virtio-blk-pci,drive=drive-virtio0,id=virtio0"
            };
            cmd.args([
                "-drive", &format!("{drive_opts},if=none,id=drive-virtio0"),
                "-device", blk_dev,
            ]);
        }
    }
    if let Some(port) = incoming_port {
        let bind_host = if crate::system::get_datacenter_options().migration_type == "insecure" {
            "0"
        } else {
            "127.0.0.1"
        };
        cmd.args(["-incoming", &format!("tcp:{bind_host}:{port}")]);
    }

    if Path::new("/dev/kvm").exists() {
        let model = resolve_qemu_cpu_model(&cfg.cpu_type);
        let cpu_flag = if cfg.os_type == "windows" {
            format!("{model},hv_relaxed,hv_spinlocks=0x1fff,hv_vapic,hv_time")
        } else {
            model
        };
        cmd.args(["-enable-kvm", "-cpu", &cpu_flag]);
    }
    let virtiofsd_bin = if cfg.virtiofs_shares.is_empty() {
        None
    } else {
        ["/usr/libexec/virtiofsd", "/usr/lib/qemu/virtiofsd", "/usr/bin/virtiofsd"]
            .into_iter()
            .find(|p| Path::new(p).exists())
    };
    if virtiofsd_bin.is_some() {
        cmd.args([
            "-object",
            &format!("memory-backend-memfd,id=mem0,size={}M,share=on", cfg.memory_mb),
            "-numa",
            "node,nodeid=0,memdev=mem0",
        ]);
    } else if cfg.numa {
        cmd.args(["-numa", "node,nodeid=0"]);
    }
    if cfg.hibernated {
        cmd.args(["-loadvm", "cero-hibernate"]);
    }

    if cfg.os_type == "windows" || cfg.localtime {
        cmd.args(["-rtc", "base=localtime,driftfix=slew"]);
    }

    if cfg.bios == "ovmf" && Path::new("/usr/share/OVMF/OVMF_CODE_4M.fd").exists() {
        let (code_path, vars_src) = if cfg.secure_boot
            && Path::new("/usr/share/OVMF/OVMF_VARS_4M.ms.fd").exists()
        {
            let ms_code = if Path::new("/usr/share/OVMF/OVMF_CODE_4M.ms.fd").exists() {
                "/usr/share/OVMF/OVMF_CODE_4M.ms.fd"
            } else if Path::new("/usr/share/OVMF/OVMF_CODE_4M.secboot.fd").exists() {
                "/usr/share/OVMF/OVMF_CODE_4M.secboot.fd"
            } else {
                "/usr/share/OVMF/OVMF_CODE_4M.fd"
            };
            (ms_code, "/usr/share/OVMF/OVMF_VARS_4M.ms.fd")
        } else {
            ("/usr/share/OVMF/OVMF_CODE_4M.fd", "/usr/share/OVMF/OVMF_VARS_4M.fd")
        };
        let vars_qcow2 = vm_efivars_path(id);
        let vars_legacy = vm_efivars_legacy_path(id);
        if !vars_qcow2.exists() {
            let raw_src = if vars_legacy.exists() {
                Some(vars_legacy.clone())
            } else if Path::new(vars_src).exists() {
                Some(PathBuf::from(vars_src))
            } else {
                None
            };
            if let Some(src) = raw_src {
                let ok = Command::new("qemu-img")
                    .args(["convert", "-f", "raw", "-O", "qcow2", &src.to_string_lossy(), &vars_qcow2.to_string_lossy()])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if ok && vars_qcow2.exists() {
                    if vars_legacy.exists() {
                        let _ = fs::remove_file(&vars_legacy);
                    }
                } else {
                    let _ = fs::remove_file(&vars_qcow2);
                    if !vars_legacy.exists() && Path::new(vars_src).exists() {
                        let _ = fs::copy(vars_src, &vars_legacy);
                    }
                }
            }
        }
        let vars_active = if vars_qcow2.exists() {
            Some(vars_qcow2)
        } else if vars_legacy.exists() {
            Some(vars_legacy)
        } else {
            None
        };
        if let Some(vars_p) = vars_active {
            cmd.args([
                "-drive", &format!("if=pflash,format=raw,readonly=on,file={code_path}"),
                "-drive", &efivars_drive_spec(&vars_p),
            ]);
            if cfg.secure_boot {
                cmd.args([
                    "-global", "driver=cfi.pflash01,property=secure,value=on",
                    "-global", "ICH9-LPC.disable_s3=1",
                ]);
            }
        } else {
            cmd.args(["-bios", code_path]);
        }
    }

    let dc_kbd = crate::system::get_datacenter_options().keyboard;
    if !dc_kbd.is_empty() && dc_kbd != "en-us" {
        cmd.args(["-k", &dc_kbd]);
    }
    match cfg.display.as_str() {
        "virtio" => { cmd.args(["-vga", "virtio"]); }
        "virtio-gl" => {
            if Path::new("/dev/dri/renderD128").exists() {
                cmd.args(["-device", "virtio-gpu-gl-pci", "-display", "egl-headless"]);
            } else {
                cmd.args(["-device", "virtio-gpu-pci"]);
            }
        }
        "qxl" => { cmd.args(["-vga", "qxl"]); }
        "spice" => {
            let spice_port = 6100u16 + ((id % 500) as u16);
            cmd.args([
                "-vga",
                "qxl",
                "-spice",
                &format!("port={spice_port},addr=127.0.0.1,disable-ticketing=on"),
            ]);
        }
        "serial0" => { cmd.args(["-vga", "none"]); }
        _ => { cmd.args(["-vga", "std"]); }
    }
    if cfg.display != "serial0" && cfg.tablet {
        cmd.args(["-usb", "-device", "usb-tablet"]);
    }

    if let Some(iso_path) = cfg.iso.as_deref().and_then(resolve_iso_path) {
        cmd.args([
            "-drive",
            &format!("file={},media=cdrom,id=cdrom0,readonly=on", iso_path.display()),
        ]);
    } else {
        cmd.args(["-drive", "media=cdrom,id=cdrom0,readonly=on"]);
    }
    cmd.args(["-boot", &format!("order={}", if cfg.boot_order.is_empty() { "dc" } else { &cfg.boot_order })]);

    let ci_iso = vm_cloudinit_path(id);
    if !ci_iso.exists() {
        if let Some(ref ci) = cfg.cloudinit {
            let _ = generate_cloudinit_iso(id, ci.clone());
        }
    }
    if ci_iso.exists() {
        cmd.args([
            "-drive",
            &format!("file={},media=cdrom,readonly=on,id=cloudinit0,if=ide", ci_iso.display()),
        ]);
    } else if cfg.cloudinit.is_some() {
        cmd.args(["-drive", "media=cdrom,readonly=on,id=cloudinit0,if=ide"]);
    }

    let nic_dev = match cfg.nic_model.as_str() {
        "e1000" => "e1000",
        "vmxnet3" => "vmxnet3",
        "rtl8139" => "rtl8139",
        _ => "virtio-net-pci",
    };
    let mac0 = if cfg.mac_addr.is_empty() { default_mac_for_id(id, 0) } else { cfg.mac_addr.clone() };
    let net_mode = crate::network::normalize_net_mode(Some(&cfg.net_mode)).unwrap_or_else(|_| "bridge".into());
    if net_mode == "nat" {
        cmd.args([
            "-netdev", "user,id=net0",
            "-device", &format!("{nic_dev},netdev=net0,mac={mac0}"),
        ]);
    } else if net_mode != "none" {
        let tap0 = format!("tap{id}i0");
        if setup_vm_tap(&tap0, &cfg.bridge, cfg.vlan) {
            if cfg.net0_rate_mbps > 0 {
                let _ = Command::new("tc")
                    .args([
                        "qdisc", "replace", "dev", &tap0, "root", "tbf",
                        "rate", &format!("{}mbit", cfg.net0_rate_mbps.saturating_mul(8)),
                        "burst", "64kbit", "latency", "50ms",
                    ])
                    .status();
            }
            cmd.args([
                "-netdev", &format!("tap,id=net0,ifname={tap0},script=no,downscript=no"),
                "-device", &format!("{nic_dev},netdev=net0,mac={mac0}"),
            ]);
        } else if Path::new("/usr/lib/qemu/qemu-bridge-helper").exists()
            && Path::new(&format!("/sys/class/net/{}", cfg.bridge)).exists()
        {
            let _ = fs::create_dir_all("/etc/qemu");
            let acl = fs::read_to_string("/etc/qemu/bridge.conf").unwrap_or_default();
            if !acl.contains("allow all") && !acl.contains(&format!("allow {}", cfg.bridge)) {
                let _ = fs::write("/etc/qemu/bridge.conf", format!("{acl}\nallow all\n"));
            }
            cmd.args([
                "-netdev", &format!("bridge,id=net0,br={}", cfg.bridge),
                "-device", &format!("{nic_dev},netdev=net0,mac={mac0}"),
            ]);
        } else {
            cmd.args([
                "-netdev", "user,id=net0",
                "-device", &format!("{nic_dev},netdev=net0,mac={mac0}"),
            ]);
        }
    }

    let mut ext_scsi_added = cfg.disk_bus == "scsi";
    let mut ext_ahci_added = cfg.disk_bus == "sata";
    for (idx, _size) in cfg.extra_disks.iter().enumerate() {
        let (st, bus) = extra_disk_storage_and_bus(&cfg, idx);
        let d_idx = idx + 1;
        let meta = cfg.extra_disk_meta.get(idx);
        let blk_uri = meta.map(|m| m.volume_uri.as_str()).filter(|s| !s.is_empty());
        let (file_str, fmt_str) = if let Some(uri) = blk_uri {
            (uri.to_string(), "raw")
        } else {
            let extra = vm_extra_disk_path_for(id, d_idx, &st);
            let fallback_primary = vm_extra_disk_path_for(id, d_idx, &cfg.storage);
            let fallback_local = images_dir().join(format!("vm-{id}-disk-{d_idx}.qcow2"));
            let target_extra = if extra.exists() {
                extra
            } else if fallback_primary.exists() {
                fallback_primary
            } else {
                fallback_local
            };
            if !target_extra.exists() {
                continue;
            }
            (target_extra.to_string_lossy().to_string(), "qcow2")
        };
        let mut ext_opts = format!("file={file_str},format={fmt_str},if=none,id=drive-extra{d_idx}");
        if meta.map(|m| m.discard).unwrap_or(true) {
            ext_opts.push_str(",discard=unmap");
        }
        if let Some(cache) = meta.map(|m| m.cache.as_str()).filter(|c| matches!(*c, "none" | "writeback" | "writethrough" | "directsync")) {
            ext_opts.push_str(&format!(",cache={cache}"));
            if cache == "none" {
                ext_opts.push_str(",aio=threads");
            }
        }
        if let Some(mbps) = meta.map(|m| m.io_mbps).filter(|&v| v > 0) {
            ext_opts.push_str(&format!(",throttling.bps-total={}", mbps * 1_048_576));
        }
        if let Some(iops) = meta.map(|m| m.io_iops).filter(|&v| v > 0) {
            ext_opts.push_str(&format!(",throttling.iops-total={iops}"));
        }
        let is_ssd = meta.map(|m| m.ssd).unwrap_or(false);
        let use_iot = meta.map(|m| m.iothread).unwrap_or(false) && cfg.iothread;
        if bus == "scsi" {
            let scsi_bus = if cfg.disk_bus == "scsi" { "scsihw0.0" } else {
                if !ext_scsi_added {
                    cmd.args(["-device", "virtio-scsi-pci,id=scsihw_ext"]);
                    ext_scsi_added = true;
                }
                "scsihw_ext.0"
            };
            let mut dev_arg = format!("scsi-hd,bus={scsi_bus},drive=drive-extra{d_idx},id=extra-scsi{d_idx}");
            if is_ssd {
                dev_arg.push_str(",rotation_rate=1");
            }
            cmd.args(["-drive", &ext_opts, "-device", &dev_arg]);
        } else if bus == "sata" {
            let sata_bus = if cfg.disk_bus == "sata" { "ahci0" } else {
                if !ext_ahci_added {
                    cmd.args(["-device", "ahci,id=ahci_ext"]);
                    ext_ahci_added = true;
                }
                "ahci_ext"
            };
            let mut dev_arg = format!("ide-hd,bus={sata_bus}.{},drive=drive-extra{d_idx},id=extra-sata{d_idx}", idx.min(5));
            if is_ssd {
                dev_arg.push_str(",rotation_rate=1");
            }
            cmd.args(["-drive", &ext_opts, "-device", &dev_arg]);
        } else {
            let mut dev_arg = format!("virtio-blk-pci,drive=drive-extra{d_idx},id=extra-virtio{d_idx}");
            if use_iot {
                dev_arg.push_str(",iothread=iothread0");
            }
            cmd.args(["-drive", &ext_opts, "-device", &dev_arg]);
        }
    }

    for (idx, raw_nic) in cfg.extra_nics.iter().enumerate() {
        let Some(spec) = parse_nic_spec(raw_nic, &cfg.nic_model) else { continue };
        let net_id = format!("net{}", idx + 1);
        let tap_n = format!("tap{id}i{}", idx + 1);
        let mac_n = spec.mac.unwrap_or_else(|| default_mac_for_id(id, (idx + 1) as u8));
        let dev_n = match spec.model.as_str() {
            "e1000" => "e1000",
            "vmxnet3" => "vmxnet3",
            "rtl8139" => "rtl8139",
            _ => "virtio-net-pci",
        };
        if setup_vm_tap(&tap_n, &spec.bridge, spec.vlan) {
            if spec.rate_mbps > 0 {
                let _ = Command::new("tc")
                    .args([
                        "qdisc", "replace", "dev", &tap_n, "root", "tbf",
                        "rate", &format!("{}mbit", spec.rate_mbps.saturating_mul(8)),
                        "burst", "64kbit", "latency", "50ms",
                    ])
                    .status();
            }
            cmd.args([
                "-netdev", &format!("tap,id={net_id},ifname={tap_n},script=no,downscript=no"),
                "-device", &format!("{dev_n},netdev={net_id},mac={mac_n}"),
            ]);
        } else if Path::new("/usr/lib/qemu/qemu-bridge-helper").exists()
            && Path::new(&format!("/sys/class/net/{}", spec.bridge)).exists()
        {
            cmd.args([
                "-netdev", &format!("bridge,id={net_id},br={}", spec.bridge),
                "-device", &format!("{dev_n},netdev={net_id},mac={mac_n}"),
            ]);
        }
    }

    cmd.args(["-device", "virtio-balloon-pci"]);
    if cfg.rng && Path::new("/dev/urandom").exists() {
        cmd.args([
            "-object", "rng-random,filename=/dev/urandom,id=rng0",
            "-device", "virtio-rng-pci,rng=rng0,max-bytes=1024,period=1000",
        ]);
    }
    if cfg.agent {
        cmd.args([
            "-chardev", &format!("socket,path={},server=on,wait=off,id=qga0", vm_qga_path(id).display()),
            "-device", "virtio-serial",
            "-device", "virtserialport,chardev=qga0,name=org.qemu.guest_agent.0",
        ]);
    }
    if cfg.tpm2 && Command::new("which").arg("swtpm").output().map(|o| o.status.success()).unwrap_or(false) {
        let tpm_dir = Path::new(DATA_ROOT).join("tpm").join(format!("vm-{id}"));
        let _ = fs::create_dir_all(&tpm_dir);
        let sock = vm_tpm_sock_path(id);
        let tpm_pid = Path::new(RUN_ROOT).join(format!("vm-{id}.swtpm.pid"));
        let _ = fs::remove_file(&sock);
        let _ = fs::remove_file(&tpm_pid);
        let ok = Command::new("swtpm")
            .args([
                "socket",
                "--tpmstate", &format!("dir={}", tpm_dir.display()),
                "--ctrl", &format!("type=unixio,path={}", sock.display()),
                "--pid", &format!("file={}", tpm_pid.display()),
                "--tpm2",
                "--daemon",
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            cmd.args([
                "-chardev", &format!("socket,id=chrtpm,path={}", sock.display()),
                "-tpmdev", "emulator,id=tpm0,chardev=chrtpm",
                "-device", "tpm-tis,tpmdev=tpm0",
            ]);
        }
    }
    let mappings = list_mappings();
    let local_host = fs::read_to_string("/etc/hostname").map(|s| s.trim().to_string()).unwrap_or_default();
    let resolve_mapping = |raw: &str, expected_kind: &str| -> String {
        if let Some(m) = mappings.iter().find(|m| m.kind == expected_kind && m.id == raw && (m.node.is_empty() || m.node == local_host)) {
            m.device_id.clone()
        } else {
            raw.to_string()
        }
    };
    for raw_pci in &cfg.pci_devices {
        let bdf = resolve_mapping(raw_pci, "pci");
        cmd.args(["-device", &format!("vfio-pci,host={bdf}")]);
    }
    if !cfg.usb_devices.is_empty() {
        cmd.args(["-device", "qemu-xhci"]);
        for raw_usb in &cfg.usb_devices {
            let usb = resolve_mapping(raw_usb, "usb");
            if let Some((vid, pid)) = usb.split_once(':') {
                cmd.args(["-device", &format!("usb-host,vendorid=0x{vid},productid=0x{pid}")]);
            }
        }
    }
    for (idx, path) in cfg.virtiofs_shares.iter().enumerate() {
        if Path::new(path).exists() {
            if let Some(vfs_bin) = virtiofsd_bin {
                let sock = Path::new(RUN_ROOT).join(format!("vm-{id}-fs{idx}.sock"));
                let pid_file = Path::new(RUN_ROOT).join(format!("vm-{id}-fs{idx}.pid"));
                let _ = fs::remove_file(&sock);
                let mut child = Command::new(vfs_bin)
                    .args([
                        &format!("--socket-path={}", sock.display()),
                        &format!("--shared-dir={path}"),
                        "--cache=auto",
                    ])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .map_err(|e| format!("Failed to spawn virtiofsd for {path}: {e}"))?;
                let _ = fs::write(&pid_file, child.id().to_string());
                for _ in 0..20 {
                    if sock.exists() {
                        break;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                if !sock.exists() {
                    let _ = child.kill();
                    let _ = child.wait();
                    cleanup_vm_runtime(id);
                    return Err(format!("virtiofsd socket {} did not appear", sock.display()));
                }
                cmd.args([
                    "-chardev",
                    &format!("socket,id=vfs{idx},path={}", sock.display()),
                    "-device",
                    &format!("vhost-user-fs-pci,chardev=vfs{idx},tag=cero_share_{idx}"),
                ]);
            } else {
                let clean_9p = path.replace([',', '\n', '\r'], "");
                cmd.args([
                    "-virtfs",
                    &format!("local,path={clean_9p},mount_tag=cero_share_{idx},security_model=mapped-xattr"),
                ]);
            }
        }
    }

    let out = cmd
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to launch qemu-system-x86_64: {e}"))?;
    if !out.status.success() {
        cleanup_vm_runtime(id);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    apply_vm_cgroup_and_balloon(id, &cfg);
    let _ = run_guest_hookscript(&cfg.hookscript, &id.to_string(), "post-start");
    if cfg.hibernated {
        cfg.hibernated = false;
        let _ = fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
    }
    Ok(())
}

fn apply_vm_cgroup_and_balloon(id: u32, cfg: &VmConfig) {
    if let Some(pid) = read_running_pid(id) {
        if Path::new("/sys/fs/cgroup/cgroup.controllers").exists() {
            let _ = fs::write("/sys/fs/cgroup/cgroup.subtree_control", "+cpu");
            let cg_dir = format!("/sys/fs/cgroup/cero-vm-{id}");
            if fs::create_dir_all(&cg_dir).is_ok() {
                if cfg.cpu_limit > 0.0 {
                    let quota = ((cfg.cpu_limit.clamp(0.05, 128.0) * 100_000.0).round() as u64).max(5_000);
                    let _ = fs::write(format!("{cg_dir}/cpu.max"), format!("{quota} 100000"));
                } else {
                    let _ = fs::write(format!("{cg_dir}/cpu.max"), "max 100000");
                }
                let weight = (cfg.cpu_units.clamp(8, 10000) / 10).clamp(1, 10000);
                let _ = fs::write(format!("{cg_dir}/cpu.weight"), weight.to_string());
                let _ = fs::write(format!("{cg_dir}/cgroup.procs"), pid.to_string());
            }
        }
    }
    #[cfg(unix)]
    if cfg.balloon_min_mb > 0 && cfg.balloon_min_mb < cfg.memory_mb {
        use std::io::Write;
        use std::time::Duration;
        if let Ok(mut s) = connect_unix_sync_timeout(&vm_qmp_path(id), Duration::from_millis(250)) {
            let _ = s.set_write_timeout(Some(Duration::from_millis(80)));
            let bytes = cfg.memory_mb.saturating_mul(1024 * 1024);
            let cmd = format!("{{\"execute\":\"qmp_capabilities\"}}\n{{\"execute\":\"balloon\",\"arguments\":{{\"value\":{bytes}}}}}\n");
            let _ = s.write_all(cmd.as_bytes());
        }
    }
}

pub async fn qmp_shutdown(id: u32) -> Result<(), String> {
    if get_vm_config(id).map(|c| c.agent).unwrap_or(false) && qga_exec(id, "shutdown").await.is_ok() {
        let _ = fs::remove_file(vm_paused_path(id));
        return Ok(());
    }
    #[cfg(unix)]
    {
    if vm_qmp_path(id).exists() {
        if let Ok(mut reader) = qmp_connect_handshake(id).await {
            if reader.get_mut().write_all(b"{\"execute\":\"system_powerdown\"}\n").await.is_ok() {
                let _ = reader.get_mut().flush().await;
                let _ = qmp_read_reply(&mut reader, std::time::Duration::from_secs(3)).await;
                let _ = fs::remove_file(vm_paused_path(id));
                return Ok(());
            }
        }
    }
    }
    stop_vm(id, false)
}

fn cleanup_vm_runtime(id: u32) {
    let _ = fs::remove_file(vm_paused_path(id));
    let tpm_pid = Path::new(RUN_ROOT).join(format!("vm-{id}.swtpm.pid"));
    if let Ok(raw) = fs::read_to_string(&tpm_pid) {
        if let Ok(pid) = raw.trim().parse::<u32>() {
            let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
        }
    }
    let _ = fs::remove_file(&tpm_pid);
    let _ = fs::remove_file(vm_tpm_sock_path(id));
    let vfs_prefix = format!("vm-{id}-fs");
    if let Ok(entries) = fs::read_dir(RUN_ROOT) {
        for e in entries.flatten() {
            let fname = e.file_name().to_string_lossy().to_string();
            if fname.starts_with(&vfs_prefix) && fname.ends_with(".pid") {
                if let Ok(raw) = fs::read_to_string(e.path()) {
                    if let Ok(pid) = raw.trim().parse::<u32>() {
                        let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
                    }
                }
                let _ = fs::remove_file(e.path());
            } else if fname.starts_with(&vfs_prefix) && fname.ends_with(".sock") {
                let _ = fs::remove_file(e.path());
            }
        }
    }
    let _ = fs::remove_dir(format!("/sys/fs/cgroup/cero-vm-{id}"));
    cleanup_vm_taps(id);
}

pub fn stop_vm(id: u32, force: bool) -> Result<(), String> {
    let hook = get_vm_config(id).map(|c| c.hookscript).unwrap_or_default();
    let Some(pid) = read_running_pid(id) else {
        cleanup_vm_runtime(id);
        return Ok(());
    };
    let _ = run_guest_hookscript(&hook, &id.to_string(), "pre-stop");
    let sig = if force { "-9" } else { "-15" };
    let _ = Command::new("kill").args([sig, &pid.to_string()]).status();
    if force {
        let _ = fs::remove_file(vm_pid_path(id));
        cleanup_vm_runtime(id);
        let _ = run_guest_hookscript(&hook, &id.to_string(), "post-stop");
    } else {
        std::thread::spawn(move || {
            for _ in 0..60 {
                if !Path::new(&format!("/proc/{pid}")).exists() {
                    let _ = fs::remove_file(vm_pid_path(id));
                    cleanup_vm_runtime(id);
                    let _ = run_guest_hookscript(&hook, &id.to_string(), "post-stop");
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
        });
    }
    Ok(())
}

pub fn delete_vm(id: u32) -> Result<(), String> {
    if let Ok(cfg) = get_vm_config(id) {
        if cfg.protection {
            return Err(format!("VM {id} is protected: disable Protection in Options before removing"));
        }
        if cfg.is_template {
            let tpl_disk = vm_disk_path_for(id, &cfg.storage).to_string_lossy().to_string();
            if let Ok(all) = list_vms() {
                for other in all.into_iter().filter(|v| v.config.id != id) {
                    let od = vm_disk_path_for(other.config.id, &other.config.storage);
                    if od.exists() {
                        if let Ok(info) = Command::new("qemu-img").args(["info", "--output=json", &od.to_string_lossy()]).output() {
                            if String::from_utf8_lossy(&info.stdout).contains(&tpl_disk) {
                                return Err(format!("Cannot delete template VM {id}: active linked clone VM {} still depends on its backing disk", other.config.id));
                            }
                        }
                    }
                }
            }
        }
    }
    let _ = stop_vm(id, true);
    cleanup_vm_runtime(id);
    if let Ok(cfg) = get_vm_config(id) {
        if !cfg.volume_uri.is_empty() {
            crate::storage_pools::destroy_block_volume(&cfg.volume_uri);
        }
        let _ = fs::remove_file(vm_disk_path_for(id, &cfg.storage));
        for idx in 1..=cfg.extra_disks.len() {
            if let Some(m) = cfg.extra_disk_meta.get(idx - 1) {
                if !m.volume_uri.is_empty() {
                    crate::storage_pools::destroy_block_volume(&m.volume_uri);
                }
            }
            let (st, _) = extra_disk_storage_and_bus(&cfg, idx - 1);
            let _ = fs::remove_file(vm_extra_disk_path_for(id, idx, &st));
            let _ = fs::remove_file(vm_extra_disk_path_for(id, idx, &cfg.storage));
        }
    }
    let _ = fs::remove_dir_all(Path::new(DATA_ROOT).join("tpm").join(format!("vm-{id}")));
    let _ = fs::remove_file(vm_config_path(id));
    let _ = fs::remove_file(vm_disk_path(id));
    let _ = fs::remove_file(Path::new(DATA_ROOT).join("vms").join(format!("{id}.snaps.json")));
    let _ = fs::remove_file(vm_efivars_path(id));
    let _ = fs::remove_file(vm_efivars_legacy_path(id));
    let _ = fs::remove_file(vm_cloudinit_path(id));
    let _ = fs::remove_file(vm_qmp_path(id));
    let _ = fs::remove_file(vm_qga_path(id));
    let _ = fs::remove_file(vm_serial_path(id));
    let _ = fs::remove_file(vm_tpm_sock_path(id));
    let _ = fs::remove_file(vm_pid_path(id));
    crate::cluster::unregister_cluster_guest_id(id);
    Ok(())
}

fn snaps_meta_path(id: u32) -> PathBuf {
    Path::new(DATA_ROOT).join("vms").join(format!("{id}.snaps.json"))
}

fn load_snaps_meta(id: u32) -> Vec<SnapshotInfo> {
    fs::read_to_string(snaps_meta_path(id))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn record_snapshot_meta(id: u32, tag: &str, description: &str, include_ram: bool) {
    let mut meta = load_snaps_meta(id);
    let parent = meta.last().map(|s| s.tag.clone()).unwrap_or_default();
    meta.retain(|s| s.tag != tag);
    meta.push(SnapshotInfo {
        id: (meta.len() + 1).to_string(),
        tag: tag.to_string(),
        size: if include_ram { "RAM+Disk".into() } else { "0 B".into() },
        date: "recorded".into(),
        parent,
        description: description.trim().to_string(),
        include_ram,
    });
    let _ = fs::write(snaps_meta_path(id), serde_json::to_string_pretty(&meta).unwrap_or_default());
}

pub fn list_snapshots(id: u32) -> Result<Vec<SnapshotInfo>, String> {
    let meta = load_snaps_meta(id);
    if let Ok(cfg) = get_vm_config(id) {
        if !cfg.volume_uri.is_empty() {
            return Ok(meta);
        }
    }
    let disk = get_vm_config(id)
        .map(|c| vm_disk_path_for(id, &c.storage))
        .unwrap_or_else(|_| vm_disk_path(id));
    if !disk.exists() {
        return Ok(meta);
    }
    let out = Command::new("qemu-img")
        .args(["snapshot", "-l", "-U", &disk.to_string_lossy()])
        .output()
        .map_err(|e| format!("qemu-img snapshot -l failed: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let mut snaps = parse_qemu_snapshots(&text);
    let mut prev_tag = String::new();
    for s in &mut snaps {
        if let Some(m) = meta.iter().find(|x| x.tag == s.tag) {
            s.parent = if m.parent.is_empty() { prev_tag.clone() } else { m.parent.clone() };
            s.description = m.description.clone();
            s.include_ram = m.include_ram;
        } else if s.parent.is_empty() {
            s.parent = prev_tag.clone();
        }
        prev_tag = s.tag.clone();
    }
    Ok(snaps)
}

pub fn parse_qemu_snapshots(output: &str) -> Vec<SnapshotInfo> {
    let mut list: Vec<SnapshotInfo> = Vec::new();
    for line in output.lines().skip(2) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        let parent = list.last().map(|s| s.tag.clone()).unwrap_or_default();
        if cols.len() >= 6 && matches!(cols[3], "B" | "KiB" | "MiB" | "GiB" | "TiB" | "KB" | "MB" | "GB" | "TB") {
            list.push(SnapshotInfo {
                id: cols[0].to_string(),
                tag: cols[1].to_string(),
                size: format!("{} {}", cols[2], cols[3]),
                date: format!("{} {}", cols[4], cols[5]),
                parent,
                description: String::new(),
                include_ram: cols[2] != "0",
            });
        } else if cols.len() >= 5 {
            list.push(SnapshotInfo {
                id: cols[0].to_string(),
                tag: cols[1].to_string(),
                size: cols[2].to_string(),
                date: format!("{} {}", cols[3], cols[4]),
                parent,
                description: String::new(),
                include_ram: cols[2] != "0",
            });
        }
    }
    list
}

pub fn create_snapshot(id: u32, name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let cfg_opt = get_vm_config(id).ok();
    let handled_primary_blk = cfg_opt.as_ref().is_some_and(|c| !c.volume_uri.is_empty());
    if handled_primary_blk {
        if let Some(ref cfg) = cfg_opt {
            crate::storage_pools::block_volume_snapshot(&cfg.volume_uri, &clean, "create")?;
        }
    } else {
        let disk = cfg_opt
            .as_ref()
            .map(|c| vm_disk_path_for(id, &c.storage))
            .unwrap_or_else(|| vm_disk_path(id));
        let out = Command::new("qemu-img")
            .args(["snapshot", "-c", &clean, &disk.to_string_lossy()])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    }
    if let Some(ref cfg) = cfg_opt {
        for idx in 1..=cfg.extra_disks.len() {
            if let Some(m) = cfg.extra_disk_meta.get(idx - 1) {
                if !m.volume_uri.is_empty() {
                    let _ = crate::storage_pools::block_volume_snapshot(&m.volume_uri, &clean, "create");
                    continue;
                }
            }
            let (st, _) = extra_disk_storage_and_bus(cfg, idx - 1);
            let ed = vm_extra_disk_path_for(id, idx, &st);
            if ed.exists() {
                let _ = Command::new("qemu-img").args(["snapshot", "-c", &clean, &ed.to_string_lossy()]).output();
            }
        }
    }
    let efi = vm_efivars_path(id);
    if efi.exists() {
        let _ = Command::new("qemu-img").args(["snapshot", "-c", &clean, &efi.to_string_lossy()]).output();
    }
    Ok(())
}

pub fn rollback_snapshot(id: u32, name: &str) -> Result<(), String> {
    if read_running_pid(id).is_some() {
        return Err("Stop the VM before rolling back a snapshot".into());
    }
    let clean = sanitize_tag(name)?;
    let cfg_opt = get_vm_config(id).ok();
    let handled_primary_blk = cfg_opt.as_ref().is_some_and(|c| !c.volume_uri.is_empty());
    if handled_primary_blk {
        if let Some(ref cfg) = cfg_opt {
            crate::storage_pools::block_volume_snapshot(&cfg.volume_uri, &clean, "rollback")?;
        }
    } else {
        let disk = cfg_opt
            .as_ref()
            .map(|c| vm_disk_path_for(id, &c.storage))
            .unwrap_or_else(|| vm_disk_path(id));
        let out = Command::new("qemu-img")
            .args(["snapshot", "-a", &clean, &disk.to_string_lossy()])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    }
    if let Some(ref cfg) = cfg_opt {
        for idx in 1..=cfg.extra_disks.len() {
            if let Some(m) = cfg.extra_disk_meta.get(idx - 1) {
                if !m.volume_uri.is_empty() {
                    let _ = crate::storage_pools::block_volume_snapshot(&m.volume_uri, &clean, "rollback");
                    continue;
                }
            }
            let (st, _) = extra_disk_storage_and_bus(cfg, idx - 1);
            let ed = vm_extra_disk_path_for(id, idx, &st);
            if ed.exists() {
                let _ = Command::new("qemu-img").args(["snapshot", "-a", &clean, &ed.to_string_lossy()]).output();
            }
        }
    }
    let efi = vm_efivars_path(id);
    if efi.exists() {
        let _ = Command::new("qemu-img").args(["snapshot", "-a", &clean, &efi.to_string_lossy()]).output();
    }
    if let Ok(mut cfg) = get_vm_config(id) {
        if cfg.hibernated {
            cfg.hibernated = false;
            let _ = fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
        }
    }
    Ok(())
}

pub fn delete_snapshot(id: u32, name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let mut meta = load_snaps_meta(id);
    meta.retain(|s| s.tag != clean);
    let _ = fs::write(snaps_meta_path(id), serde_json::to_string_pretty(&meta).unwrap_or_default());
    let cfg_opt = get_vm_config(id).ok();
    let handled_primary_blk = cfg_opt.as_ref().is_some_and(|c| !c.volume_uri.is_empty());
    if handled_primary_blk {
        if let Some(ref cfg) = cfg_opt {
            crate::storage_pools::block_volume_snapshot(&cfg.volume_uri, &clean, "delete")?;
        }
    } else {
        let disk = cfg_opt
            .as_ref()
            .map(|c| vm_disk_path_for(id, &c.storage))
            .unwrap_or_else(|| vm_disk_path(id));
        let out = Command::new("qemu-img")
            .args(["snapshot", "-d", &clean, &disk.to_string_lossy()])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    }
    if let Some(ref cfg) = cfg_opt {
        for idx in 1..=cfg.extra_disks.len() {
            if let Some(m) = cfg.extra_disk_meta.get(idx - 1) {
                if !m.volume_uri.is_empty() {
                    let _ = crate::storage_pools::block_volume_snapshot(&m.volume_uri, &clean, "delete");
                    continue;
                }
            }
            let (st, _) = extra_disk_storage_and_bus(cfg, idx - 1);
            let ed = vm_extra_disk_path_for(id, idx, &st);
            if ed.exists() {
                let _ = Command::new("qemu-img").args(["snapshot", "-d", &clean, &ed.to_string_lossy()]).output();
            }
        }
    }
    let efi = vm_efivars_path(id);
    if efi.exists() {
        let _ = Command::new("qemu-img").args(["snapshot", "-d", &clean, &efi.to_string_lossy()]).output();
    }
    Ok(())
}

pub fn sanitize_tag(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Name must only contain letters, digits, '-' or '_'".into());
    }
    Ok(s.to_string())
}

/// Validates a Cloud-Init `cicustom` snippet filename so only single-component filenames under `snippets_dir` are permitted.
pub fn resolve_cicustom_snippet_path(snippets_dir: &Path, raw: &str) -> Result<std::path::PathBuf, String> {
    let trimmed = raw.trim().strip_prefix("local:snippets/").unwrap_or(raw.trim());
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.starts_with('\\')
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err("Invalid cicustom snippet path".into());
    }
    Ok(snippets_dir.join(trimmed))
}

pub fn render_cloudinit_user_data(ci: &CloudInitConfig) -> String {
    let clean_user: String = ci
        .user
        .trim()
        .chars()
        .filter(|&c| c != '\n' && c != '\r' && c != ':')
        .collect();
    let user = if clean_user.is_empty() { "ubuntu" } else { clean_user.as_str() };
    let mut out = String::from("#cloud-config\nmanage_etc_hosts: true\nssh_pwauth: true\n");
    out.push_str(&format!("users:\n  - name: {user}\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    shell: /bin/bash\n    lock_passwd: false\n"));
    if !ci.ssh_key.trim().is_empty() {
        let key_json = serde_json::to_string(ci.ssh_key.trim()).unwrap_or_else(|_| "\"\"".into());
        out.push_str(&format!("    ssh_authorized_keys:\n      - {key_json}\n"));
    }
    if !ci.password.is_empty() {
        let safe_pw = ci.password.replace(['\n', '\r'], "");
        out.push_str(&format!("chpasswd:\n  expire: false\n  list: |\n    {user}:{safe_pw}\n"));
    }
    if ci.ciupgrade {
        out.push_str("package_upgrade: true\n");
    }
    if !ci.cicustom.trim().is_empty() {
        if let Ok(snip) = resolve_cicustom_snippet_path(Path::new("/var/lib/cero-ve/snippets"), &ci.cicustom) {
            if let Ok(canon_base) = fs::canonicalize("/var/lib/cero-ve/snippets") {
                if let Ok(canon_snip) = fs::canonicalize(&snip) {
                    if canon_snip.starts_with(&canon_base) && canon_snip.is_file() {
                        if let Ok(snippet_txt) = fs::read_to_string(&canon_snip) {
                            out.push('\n');
                            out.push_str(snippet_txt.trim());
                            out.push('\n');
                        }
                    }
                }
            }
        }
    }
    if !ci.custom_user_data.trim().is_empty() {
        out.push('\n');
        out.push_str(ci.custom_user_data.trim());
        out.push('\n');
    }
    out
}

pub fn dump_cloudinit_config(id: u32) -> Result<serde_json::Value, String> {
    let cfg = get_vm_config(id)?;
    let ci = cfg.cloudinit.ok_or_else(|| format!("VM {id} has no Cloud-Init config yet"))?;
    let user_data = render_cloudinit_user_data(&ci);
    let safe_host = cfg.name.replace(['\n', '\r'], "");
    let meta_data = format!("instance-id: cero-{id}\nlocal-hostname: {safe_host}\n");
    let mac0 = if cfg.mac_addr.is_empty() { default_mac_for_id(id, 0) } else { cfg.mac_addr.clone() };
    let has_v4 = !ci.ip_cidr.trim().is_empty();
    let has_v6 = !ci.ipv6_cidr.trim().is_empty();
    let mut network_config = format!(
        "version: 2\nethernets:\n  net0:\n    match:\n      macaddress: \"{}\"\n    dhcp4: {}\n",
        mac0.to_lowercase(),
        if has_v4 { "false" } else { "true" }
    );
    if has_v6 {
        network_config.push_str("    dhcp6: false\n");
    }
    if has_v4 || has_v6 {
        network_config.push_str("    addresses:\n");
        if has_v4 {
            network_config.push_str(&format!("      - {}\n", ci.ip_cidr.trim()));
        }
        if has_v6 {
            network_config.push_str(&format!("      - {}\n", ci.ipv6_cidr.trim()));
        }
    }
    Ok(serde_json::json!({
        "user_data": user_data,
        "meta_data": meta_data,
        "network_config": network_config,
    }))
}

pub fn generate_cloudinit_iso(id: u32, ci: CloudInitConfig) -> Result<String, String> {
    ensure_dirs()?;
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let work = Path::new(RUN_ROOT).join(format!("ci-{id}"));
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;

    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let safe_host = cfg.name.replace(['\n', '\r'], "");
    let meta = format!("instance-id: cero-{id}-{ts}\nlocal-hostname: {safe_host}\n");
    fs::write(work.join("meta-data"), meta).map_err(|e| e.to_string())?;
    fs::write(work.join("user-data"), render_cloudinit_user_data(&ci)).map_err(|e| e.to_string())?;

    let mut files = vec![
        work.join("user-data").to_string_lossy().to_string(),
        work.join("meta-data").to_string_lossy().to_string(),
    ];

    let has_v4 = !ci.ip_cidr.trim().is_empty();
    let has_v6 = !ci.ipv6_cidr.trim().is_empty();
    let has_search = !ci.searchdomain.trim().is_empty();
    if has_v4 || has_v6 || has_search || !ci.dns.trim().is_empty() {
        let mac0 = if cfg.mac_addr.is_empty() {
            default_mac_for_id(id, 0)
        } else {
            cfg.mac_addr.clone()
        };
        let mut net = format!(
            "version: 2\nethernets:\n  net0:\n    match:\n      macaddress: \"{}\"\n    dhcp4: {}\n",
            mac0.to_lowercase(),
            if has_v4 { "false" } else { "true" }
        );
        if has_v6 {
            net.push_str("    dhcp6: false\n");
        }
        if has_v4 || has_v6 {
            net.push_str("    addresses:\n");
            if has_v4 {
                net.push_str(&format!("      - {}\n", ci.ip_cidr.trim()));
            }
            if has_v6 {
                net.push_str(&format!("      - {}\n", ci.ipv6_cidr.trim()));
            }
        }
        let has_gw4 = !ci.gateway.trim().is_empty();
        let has_gw6 = !ci.ipv6_gateway.trim().is_empty();
        if has_gw4 || has_gw6 {
            net.push_str("    routes:\n");
            if has_gw4 {
                net.push_str(&format!("      - to: default\n        via: {}\n", ci.gateway.trim()));
            }
            if has_gw6 {
                net.push_str(&format!("      - to: \"::/0\"\n        via: {}\n", ci.ipv6_gateway.trim()));
            }
        }
        let dns_list: Vec<String> = ci
            .dns
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        let search_list: Vec<String> = ci
            .searchdomain
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect();
        if !dns_list.is_empty() || !search_list.is_empty() {
            net.push_str("    nameservers:\n");
            if !search_list.is_empty() {
                net.push_str(&format!("      search: [{}]\n", search_list.join(", ")));
            }
            if !dns_list.is_empty() {
                net.push_str(&format!("      addresses: [{}]\n", dns_list.join(", ")));
            }
        }
        let net_path = work.join("network-config");
        fs::write(&net_path, net).map_err(|e| e.to_string())?;
        files.push(net_path.to_string_lossy().to_string());
    }

    let iso_path = vm_cloudinit_path(id);
    let mut args = vec![
        "-output".to_string(),
        iso_path.to_string_lossy().to_string(),
        "-volid".to_string(),
        "cidata".to_string(),
        "-joliet".to_string(),
        "-rock".to_string(),
    ];
    args.extend(files);

    let out = Command::new("genisoimage")
        .args(&args)
        .output()
        .or_else(|_| Command::new("mkisofs").args(&args).output())
        .map_err(|e| format!("genisoimage/mkisofs failed: {e}"))?;
    let _ = fs::remove_dir_all(&work);

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    cfg.cloudinit = Some(ci);
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(iso_path.to_string_lossy().to_string())
}

pub fn convert_to_template(id: u32) -> Result<VmConfig, String> {
    if read_running_pid(id).is_some() {
        return Err("Stop the VM before converting to template".into());
    }
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    cfg.is_template = true;
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn clone_vm(source_id: u32, new_name: &str, target_id: Option<u32>) -> Result<VmView, String> {
    clone_vm_opts(source_id, new_name, target_id, false)
}

pub fn clone_vm_opts(
    source_id: u32,
    new_name: &str,
    target_id: Option<u32>,
    linked: bool,
) -> Result<VmView, String> {
    clone_vm_full_opts(source_id, new_name, target_id, linked, None)
}

pub fn clone_vm_full_opts(
    source_id: u32,
    new_name: &str,
    target_id: Option<u32>,
    linked: bool,
    target_storage: Option<&str>,
) -> Result<VmView, String> {
    ensure_dirs()?;
    let src = get_vm_config(source_id)?;
    if linked && !src.is_template {
        return Err("Linked clones require a template VM".into());
    }
    if !linked && read_running_pid(source_id).is_some() {
        return Err(format!("Stop running VM {source_id} before full offline clone"));
    }
    let existing = list_vms()?;
    let new_id = target_id.unwrap_or_else(|| next_vm_id(&existing));
    if let Some(owner) = guest_id_in_use(new_id) {
        return Err(format!("Guest ID {new_id} is already used by {owner}"));
    }
    let norm_target_storage = target_storage
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(sanitize_tag)
        .transpose()?;
    let dst_storage = norm_target_storage
        .clone()
        .unwrap_or_else(|| src.storage.clone());
    let src_disk = vm_disk_path_for(source_id, &src.storage);
    let dst_disk = vm_disk_path_for(new_id, &dst_storage);
    let src_input = if !src.volume_uri.is_empty() {
        src.volume_uri.clone()
    } else if src_disk.exists() {
        src_disk.to_string_lossy().to_string()
    } else {
        return Err(format!("Source disk for VM {source_id} not found"));
    };
    let mut cloned = src.clone();
    cloned.storage = dst_storage.clone();
    if let Some(vol_uri) = crate::storage_pools::provision_block_volume(&dst_storage, &format!("vm-{new_id}-disk-0"), src.disk_gb)? {
        if linked {
            crate::storage_pools::destroy_block_volume(&vol_uri);
            return Err("Linked clones are not supported on block storage pools".into());
        }
        let out = Command::new("qemu-img")
            .args(["convert", "-O", "raw", &src_input, &vol_uri])
            .output()
            .map_err(|e| format!("qemu-img convert to block volume failed: {e}"))?;
        if !out.status.success() {
            crate::storage_pools::destroy_block_volume(&vol_uri);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        cloned.volume_uri = vol_uri;
    } else {
        if let Some(parent) = dst_disk.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let dst_s = dst_disk.to_string_lossy().to_string();
        let src_fmt = if !src.volume_uri.is_empty() { "raw" } else { "qcow2" };
        let out = if linked && src.storage == dst_storage && src.volume_uri.is_empty() {
            Command::new("qemu-img")
                .args(["create", "-f", "qcow2", "-F", "qcow2", "-b", &src_input, &dst_s])
                .output()
                .map_err(|e| format!("qemu-img linked clone failed: {e}"))?
        } else {
            Command::new("qemu-img")
                .args(["convert", "-f", src_fmt, "-O", "qcow2", &src_input, &dst_s])
                .output()
                .map_err(|e| format!("qemu-img convert failed: {e}"))?
        };
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        cloned.volume_uri = String::new();
    }
    // Clone extra disks too (1:1 Proxmox clone)
    let mut new_meta = Vec::new();
    for (idx, sz_gb) in src.extra_disks.iter().enumerate() {
        let (st_i, bus_i) = extra_disk_storage_and_bus(&src, idx);
        let ed_dst_st = norm_target_storage.clone().unwrap_or(st_i.clone());
        let src_blk = src.extra_disk_meta.get(idx).map(|m| m.volume_uri.as_str()).filter(|s| !s.is_empty());
        let src_e = vm_extra_disk_path_for(source_id, idx + 1, &st_i);
        let src_ext_in = src_blk.map(String::from).unwrap_or_else(|| src_e.to_string_lossy().to_string());
        let mut new_vol_uri = String::new();
        if Path::new(&src_ext_in).exists() || src_blk.is_some() {
            let src_ext_fmt = if src_blk.is_some() { "raw" } else { "qcow2" };
            if let Ok(Some(vol_uri)) = crate::storage_pools::provision_block_volume(&ed_dst_st, &format!("vm-{new_id}-disk-{}", idx + 1), *sz_gb) {
                let c_out = Command::new("qemu-img")
                    .args(["convert", "-f", src_ext_fmt, "-O", "raw", &src_ext_in, &vol_uri])
                    .output()
                    .map_err(|e| format!("clone extra disk {} failed: {e}", idx + 1))?;
                if !c_out.status.success() {
                    crate::storage_pools::destroy_block_volume(&vol_uri);
                    return Err(String::from_utf8_lossy(&c_out.stderr).trim().to_string());
                }
                new_vol_uri = vol_uri;
            } else {
                let dst_e = vm_extra_disk_path_for(new_id, idx + 1, &ed_dst_st);
                if let Some(p) = dst_e.parent() {
                    let _ = fs::create_dir_all(p);
                }
                let c_out = Command::new("qemu-img")
                    .args(["convert", "-f", src_ext_fmt, "-O", "qcow2", &src_ext_in, &dst_e.to_string_lossy()])
                    .output()
                    .map_err(|e| format!("clone extra disk {} failed: {e}", idx + 1))?;
                if !c_out.status.success() {
                    return Err(String::from_utf8_lossy(&c_out.stderr).trim().to_string());
                }
            }
        }
        let base_meta = src.extra_disk_meta.get(idx).cloned().unwrap_or_default();
        new_meta.push(ExtraDiskMeta {
            storage: ed_dst_st,
            bus: bus_i,
            volume_uri: new_vol_uri,
            ..base_meta
        });
    }
    cloned.extra_disk_meta = new_meta;
    let src_efi_q = vm_efivars_path(source_id);
    let src_efi_raw = vm_efivars_legacy_path(source_id);
    if src_efi_q.exists() {
        let _ = fs::copy(src_efi_q, vm_efivars_path(new_id));
    } else if src_efi_raw.exists() {
        let _ = fs::copy(src_efi_raw, vm_efivars_legacy_path(new_id));
    }
    cloned.id = new_id;
    cloned.name = if new_name.trim().is_empty() {
        format!("{}-clone", cloned.name)
    } else {
        new_name.trim().to_string()
    };
    cloned.is_template = false;
    cloned.hibernated = false;
    cloned.vnc_port = allocate_vnc_port(new_id);
    cloned.mac_addr = default_mac_for_id(new_id, 0);
    cloned.extra_nics = cloned
        .extra_nics
        .iter()
        .enumerate()
        .map(|(i, raw)| {
            let new_mac = default_mac_for_id(new_id, (i + 1) as u8);
            let parts: Vec<&str> = raw
                .split(';')
                .filter(|kv| {
                    let t = kv.trim();
                    !t.starts_with("mac=") && !t.starts_with("hwaddr=")
                })
                .collect();
            if parts.len() == 1 && !parts[0].contains('=') {
                format!("bridge={};mac={new_mac}", parts[0].trim())
            } else if parts.is_empty() {
                format!("bridge={};mac={new_mac}", cloned.bridge)
            } else {
                format!("{};mac={new_mac}", parts.join(";"))
            }
        })
        .collect();
    cloned.protection = false;
    let json = serde_json::to_string_pretty(&cloned).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(new_id), json).map_err(|e| e.to_string())?;
    if let Some(ref ci) = cloned.cloudinit {
        let _ = generate_cloudinit_iso(new_id, ci.clone());
    }
    Ok(VmView {
        config: cloned,
        status: "stopped".into(),
        pid: None,
        mem_used_bytes: 0,
        cpu_usage_usec: 0,
        disk_io_bytes: 0,
        net_bytes: 0,
        disk_used_bytes: 0,
        uptime_secs: 0,
        guest_ips: Vec::new(),
    })
}

pub fn add_vm_disk(id: u32, size_gb: u64) -> Result<VmConfig, String> {
    add_vm_disk_opts(id, size_gb, None, None)
}

pub fn add_vm_disk_opts(
    id: u32,
    size_gb: u64,
    storage: Option<&str>,
    bus: Option<&str>,
) -> Result<VmConfig, String> {
    ensure_dirs()?;
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let idx = cfg.extra_disks.len() + 1;
    let chosen_st = storage
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| sanitize_tag(s).ok())
        .unwrap_or_else(|| cfg.storage.clone());
    let chosen_bus = bus
        .map(str::trim)
        .filter(|b| matches!(*b, "scsi" | "virtio" | "sata"))
        .unwrap_or(&cfg.disk_bus)
        .to_string();
    let volume_uri = if let Some(uri) = crate::storage_pools::provision_block_volume(&chosen_st, &format!("vm-{id}-disk-{idx}"), size_gb.max(1))? {
        uri
    } else {
        let disk = vm_extra_disk_path_for(id, idx, &chosen_st);
        if let Some(parent) = disk.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let out = Command::new("qemu-img")
            .args([
                "create",
                "-f",
                "qcow2",
                &disk.to_string_lossy(),
                &format!("{}G", size_gb.max(1)),
            ])
            .output()
            .map_err(|e| format!("qemu-img create failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        String::new()
    };
    while cfg.extra_disk_meta.len() < cfg.extra_disks.len() {
        cfg.extra_disk_meta.push(ExtraDiskMeta {
            storage: cfg.storage.clone(),
            bus: "virtio".into(),
            ..Default::default()
        });
    }
    cfg.extra_disks.push(size_gb.max(1));
    cfg.extra_disk_meta.push(ExtraDiskMeta {
        storage: chosen_st,
        bus: chosen_bus,
        volume_uri,
        ..Default::default()
    });
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn remove_vm_extra_disk(id: u32, idx: usize) -> Result<VmConfig, String> {
    if read_running_pid(id).is_some() {
        return Err(format!("Stop VM {id} before removing an extra disk"));
    }
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    if idx >= cfg.extra_disks.len() {
        return Err(format!("Extra disk index {idx} not found on VM {id}"));
    }
    if let Some(m) = cfg.extra_disk_meta.get(idx) {
        if !m.volume_uri.is_empty() {
            crate::storage_pools::destroy_block_volume(&m.volume_uri);
        }
    }
    let total = cfg.extra_disks.len();
    let (rm_st, _) = extra_disk_storage_and_bus(&cfg, idx);
    let _ = fs::remove_file(vm_extra_disk_path_for(id, idx + 1, &rm_st));
    for k in (idx + 1)..total {
        let (st_k, _) = extra_disk_storage_and_bus(&cfg, k);
        let from = vm_extra_disk_path_for(id, k + 1, &st_k);
        let to = vm_extra_disk_path_for(id, k, &st_k);
        if from.exists() {
            let _ = fs::rename(from, to);
        }
    }
    cfg.extra_disks.remove(idx);
    if idx < cfg.extra_disk_meta.len() {
        cfg.extra_disk_meta.remove(idx);
    }
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub async fn change_vm_cdrom(id: u32, iso: Option<String>) -> Result<String, String> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let clean_iso = iso
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(crate::storage::sanitize_filename)
        .transpose()?;
    let resolved_path = if let Some(ref name) = clean_iso {
        Some(
            resolve_iso_path(name)
                .ok_or_else(|| format!("ISO image '{name}' not found"))?,
        )
    } else {
        None
    };
    cfg.iso = clean_iso.clone();
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;

    if read_running_pid(id).is_some() && vm_qmp_path(id).exists() {
        if let Some(path) = resolved_path {
            let cmd = format!("change cdrom0 \"{}\"", path.display());
            if qmp_monitor_command(id, &cmd).await.is_err() {
                let _ = qmp_monitor_command(id, &format!("change ide0-cd0 \"{}\"", path.display())).await;
            }
            return Ok(format!("Inserted ISO '{}' into live VM {id} CD/DVD drive", clean_iso.unwrap_or_default()));
        } else {
            if qmp_monitor_command(id, "eject -f cdrom0").await.is_err() {
                let _ = qmp_monitor_command(id, "eject -f ide0-cd0").await;
            }
            return Ok(format!("Ejected CD/DVD from live VM {id}"));
        }
    }
    Ok(match clean_iso {
        Some(name) => format!("Attached ISO '{name}' to VM {id}"),
        None => format!("Ejected CD/DVD on VM {id}"),
    })
}

pub fn resize_vm_disk(id: u32, add_gb: u64) -> Result<VmConfig, String> {
    resize_vm_disk_idx(id, add_gb, 0)
}

pub fn resize_vm_disk_idx(id: u32, add_gb: u64, disk_idx: usize) -> Result<VmConfig, String> {
    let add = add_gb.clamp(1, 10240);
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let blk_uri_opt = if disk_idx == 0 {
        (!cfg.volume_uri.is_empty()).then(|| cfg.volume_uri.clone())
    } else {
        cfg.extra_disk_meta
            .get(disk_idx - 1)
            .map(|m| m.volume_uri.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    if let Some(blk_uri) = blk_uri_opt {
        let new_total_gb = if disk_idx == 0 {
            cfg.disk_gb.saturating_add(add)
        } else {
            let z = disk_idx - 1;
            if z >= cfg.extra_disks.len() {
                return Err(format!("Extra disk index {disk_idx} not found on VM {id}"));
            }
            cfg.extra_disks[z].saturating_add(add)
        };
        crate::storage_pools::resize_block_volume(&blk_uri, new_total_gb)?;
        if read_running_pid(id).is_some() {
            let dev = if disk_idx == 0 {
                match cfg.disk_bus.as_str() {
                    "scsi" => "drive-scsi0".to_string(),
                    "sata" => "drive-sata0".to_string(),
                    _ => "drive-virtio0".to_string(),
                }
            } else {
                format!("drive-extra{disk_idx}")
            };
            let new_bytes = new_total_gb.saturating_mul(1024 * 1024 * 1024);
            #[cfg(unix)]
            {
                use std::io::{BufRead, BufReader, Write};
                use std::time::Duration;
                let mut s = connect_unix_sync_timeout(&vm_qmp_path(id), Duration::from_secs(2))
                    .map_err(|e| format!("QMP connect failed for live resize: {e}"))?;
                let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
                let _ = s.set_write_timeout(Some(Duration::from_secs(3)));
                let cmd = format!(
                    "{{\"execute\":\"qmp_capabilities\"}}\n{{\"execute\":\"block_resize\",\"arguments\":{{\"device\":\"{dev}\",\"size\":{new_bytes}}}}}\n"
                );
                s.write_all(cmd.as_bytes()).map_err(|e| format!("QMP write failed: {e}"))?;
                let mut reader = BufReader::new(s);
                let mut line = String::new();
                for _ in 0..8 {
                    line.clear();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 { break; }
                    if line.contains("\"error\"") {
                        return Err(format!("QMP block_resize failed: {}", line.trim()));
                    }
                    if line.contains("\"return\"") && !line.contains("QMP") { break; }
                }
            }
            #[cfg(not(unix))]
            let _ = (dev, new_bytes);
        }
        if disk_idx == 0 {
            cfg.disk_gb = new_total_gb;
        } else {
            cfg.extra_disks[disk_idx - 1] = new_total_gb;
        }
        let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
        fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
        return Ok(cfg);
    }
    let (disk, drive_id, new_total_gb) = if disk_idx == 0 {
        let node = match cfg.disk_bus.as_str() {
            "scsi" => "drive-scsi0".to_string(),
            "sata" => "drive-sata0".to_string(),
            _ => "drive-virtio0".to_string(),
        };
        (vm_disk_path_for(id, &cfg.storage), Some(node), cfg.disk_gb.saturating_add(add))
    } else {
        let z = disk_idx - 1;
        if z >= cfg.extra_disks.len() {
            return Err(format!("Extra disk index {disk_idx} not found on VM {id}"));
        }
        let (st, bus) = extra_disk_storage_and_bus(&cfg, z);
        let node = if bus == "scsi" { Some(format!("drive-extra{disk_idx}")) } else { None };
        (vm_extra_disk_path_for(id, disk_idx, &st), node, cfg.extra_disks[z].saturating_add(add))
    };
    if !disk.exists() {
        return Err(format!("Disk for VM {id} not found"));
    }
    if read_running_pid(id).is_some() {
        let dev = drive_id.ok_or_else(|| format!("Stop VM {id} before resizing non-SCSI extra disk"))?;
        let new_bytes = new_total_gb.saturating_mul(1024 * 1024 * 1024);
        #[cfg(unix)]
        {
            use std::io::{BufRead, BufReader, Write};
            use std::time::Duration;
            let mut s = connect_unix_sync_timeout(&vm_qmp_path(id), Duration::from_secs(2))
                .map_err(|e| format!("QMP connect failed for live resize: {e}"))?;
            let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
            let _ = s.set_write_timeout(Some(Duration::from_secs(3)));
            let cmd = format!(
                "{{\"execute\":\"qmp_capabilities\"}}\n{{\"execute\":\"block_resize\",\"arguments\":{{\"device\":\"{dev}\",\"size\":{new_bytes}}}}}\n"
            );
            s.write_all(cmd.as_bytes()).map_err(|e| format!("QMP write failed: {e}"))?;
            let mut reader = BufReader::new(s);
            let mut line = String::new();
            for _ in 0..8 {
                line.clear();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if line.contains("\"error\"") {
                    return Err(format!("QMP block_resize failed: {}", line.trim()));
                }
                if line.contains("\"return\"") && !line.contains("QMP") {
                    break;
                }
            }
        }
        #[cfg(not(unix))]
        let _ = (dev, new_bytes);
    } else {
        let out = Command::new("qemu-img")
            .args(["resize", &disk.to_string_lossy(), &format!("+{add}G")])
            .output()
            .map_err(|e| format!("qemu-img resize failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    }
    if disk_idx == 0 {
        cfg.disk_gb = new_total_gb;
    } else {
        cfg.extra_disks[disk_idx - 1] = new_total_gb;
    }
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn import_vm_disk(id: u32, source_path: &str) -> Result<VmConfig, String> {
    ensure_dirs()?;
    let src = source_path.trim();
    if !src.starts_with('/') || src.contains("..") || !Path::new(src).exists() {
        return Err(format!("Source disk file not found: {src}"));
    }
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut cfg = get_vm_config(id)?;
    let virtual_bytes = Command::new("qemu-img")
        .args(["info", "--output=json", src])
        .output()
        .ok()
        .and_then(|o| serde_json::from_slice::<serde_json::Value>(&o.stdout).ok())
        .and_then(|v| v.get("virtual-size").and_then(|x| x.as_u64()))
        .unwrap_or_else(|| fs::metadata(src).map(|m| m.len()).unwrap_or(0));
    let size_gb = (virtual_bytes.div_ceil(1024 * 1024 * 1024)).max(1);
    let idx = cfg.extra_disks.len() + 1;
    let vol_uri = if let Some(uri) = crate::storage_pools::provision_block_volume(&cfg.storage, &format!("vm-{id}-disk-{idx}"), size_gb)? {
        let out = Command::new("qemu-img")
            .args(["convert", "-O", "raw", src, &uri])
            .output()
            .map_err(|e| format!("qemu-img convert failed: {e}"))?;
        if !out.status.success() {
            crate::storage_pools::destroy_block_volume(&uri);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        uri
    } else {
        let dst = vm_extra_disk_path_for(id, idx, &cfg.storage);
        if let Some(parent) = dst.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let out = Command::new("qemu-img")
            .args(["convert", "-O", "qcow2", src, &dst.to_string_lossy()])
            .output()
            .map_err(|e| format!("qemu-img convert failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        String::new()
    };
    while cfg.extra_disk_meta.len() < cfg.extra_disks.len() {
        cfg.extra_disk_meta.push(ExtraDiskMeta {
            storage: cfg.storage.clone(),
            bus: cfg.disk_bus.clone(),
            ..Default::default()
        });
    }
    cfg.extra_disks.push(size_gb);
    cfg.extra_disk_meta.push(ExtraDiskMeta {
        storage: cfg.storage.clone(),
        bus: cfg.disk_bus.clone(),
        volume_uri: vol_uri,
        ..Default::default()
    });
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn list_pci_devices() -> Vec<PciDeviceView> {
    let Ok(out) = Command::new("lspci").args(["-D", "-nn"]).output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let (bdf, desc) = line.split_once(' ')?;
            Some(PciDeviceView {
                bdf: bdf.trim().to_string(),
                description: desc.trim().to_string(),
            })
        })
        .collect()
}

pub fn list_usb_devices() -> Vec<UsbDeviceView> {
    let Ok(out) = Command::new("lsusb").output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let (_, after_id) = line.split_once(" ID ")?;
            let mut parts = after_id.splitn(2, ' ');
            let vid_pid = parts.next()?.trim().to_string();
            let description = parts.next().unwrap_or("").trim().to_string();
            if vid_pid.contains(':') {
                Some(UsbDeviceView { vid_pid, description })
            } else {
                None
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_qemu_img_snapshot_table() {
        let sample = "Snapshot list:\nID        TAG               VM SIZE                DATE       VM CLOCK\n1         before-upgrade         0 B 2026-12-12 10:00:00   00:00:00.000\n";
        let snaps = parse_qemu_snapshots(sample);
        assert_eq!(snaps.len(), 1);
        assert_eq!(snaps[0].tag, "before-upgrade");
    }

    #[test]
    fn rejects_shell_chars_in_snapshot_tag() {
        assert!(sanitize_tag("snap-1_ok").is_ok());
        assert!(sanitize_tag("../bad;rm").is_err());
    }

    #[test]
    fn renders_cloudinit_user_data() {
        let ci = CloudInitConfig {
            user: "admin".into(),
            password: "secret".into(),
            ssh_key: "ssh-ed25519 AAAA test@host".into(),
            custom_user_data: "packages:\n  - curl".into(),
            ..Default::default()
        };
        let yaml = render_cloudinit_user_data(&ci);
        assert!(yaml.contains("name: admin"));
        assert!(yaml.contains("admin:secret"));
        assert!(yaml.contains("ssh-ed25519 AAAA"));
        assert!(yaml.contains("packages:\n  - curl"));
    }

    #[test]
    fn parses_vm_id_filenames_and_nic_specs() {
        assert_eq!(parse_vm_id_filename("100.json"), Some(100));
        assert_eq!(parse_vm_id_filename("vm-101.json"), Some(101));
        assert_eq!(parse_vm_id_filename("100.snaps.json"), None);

        let plain = parse_nic_spec("vmbr1", "virtio").unwrap();
        assert_eq!(plain.bridge, "vmbr1");
        assert_eq!(plain.model, "virtio");
        assert_eq!(plain.vlan, None);

        let full = parse_nic_spec("bridge=vmbr1;model=e1000;tag=20;rate=50", "virtio").unwrap();
        assert_eq!(full.bridge, "vmbr1");
        assert_eq!(full.model, "e1000");
        assert_eq!(full.vlan, Some(20));
        assert_eq!(full.rate_mbps, 50);
        assert_eq!(resolve_qemu_cpu_model("Skylake-Client"), "Skylake-Client-IBRS");
        assert_eq!(resolve_qemu_cpu_model("x86-64-v2-AES"), "x86-64-v2-AES");
    }

    #[test]
    fn classifies_qmp_reply_lines() {
        assert!(classify_qmp_reply_line("{\"QMP\":{\"version\":{}}}").is_none());
        assert!(classify_qmp_reply_line("{\"event\":\"STOP\"}").is_none());
        assert!(classify_qmp_reply_line("{\"return\":{}}").unwrap().is_ok());
        assert_eq!(
            classify_qmp_reply_line("{\"error\":{\"class\":\"GenericError\",\"desc\":\"Device not found\"}}")
                .unwrap()
                .unwrap_err(),
            "Device not found"
        );
    }

    #[test]
    fn qga_busy_guard_prevents_concurrent_qga_connections() {
        let g1 = QgaBusyGuard::try_acquire(999_001);
        assert!(g1.is_some());
        assert!(QgaBusyGuard::try_acquire(999_001).is_none());
        assert!(QgaBusyGuard::try_acquire(999_002).is_some());
        drop(g1);
        assert!(QgaBusyGuard::try_acquire(999_001).is_some());
    }

    #[test]
    fn efivars_uses_qcow2_pflash_for_snapshots() {
        let q = vm_efivars_path(102);
        let raw = vm_efivars_legacy_path(102);
        assert!(q.to_string_lossy().ends_with("vm-102-efivars.qcow2"));
        assert!(raw.to_string_lossy().ends_with("vm-102-efivars.fd"));
        assert!(efivars_drive_spec(&q).starts_with("if=pflash,format=qcow2,file="));
        assert!(efivars_drive_spec(&raw).starts_with("if=pflash,format=raw,file="));
    }

    #[test]
    fn rejects_cicustom_traversal_and_enforces_is_cdrom_only() {
        let dir = Path::new("/var/lib/cero-ve/snippets");
        assert!(resolve_cicustom_snippet_path(dir, "/etc/shadow").is_err());
        assert!(resolve_cicustom_snippet_path(dir, "local:snippets//etc/shadow").is_err());
        assert!(resolve_cicustom_snippet_path(dir, "../secret.yaml").is_err());
        assert!(resolve_cicustom_snippet_path(dir, "sub/user.yaml").is_err());
        assert_eq!(
            resolve_cicustom_snippet_path(dir, "local:snippets/user.yaml").unwrap(),
            dir.join("user.yaml")
        );

        let mut req: UpdateVmRequest = serde_json::from_str(r#"{"iso":"ubuntu.iso"}"#).unwrap();
        assert!(req.is_cdrom_only());
        req.onboot = Some(true);
        assert!(!req.is_cdrom_only());

        let req2: UpdateVmRequest = serde_json::from_str(r#"{"iso":"ubuntu.iso","hookscript":"/tmp/pwn"}"#).unwrap();
        assert!(!req2.is_cdrom_only());
    }

    #[test]
    fn rolls_back_pending_orig_cleanly() {
        let mut orig: VmConfig = serde_json::from_str(
            r#"{"id":998,"name":"test-vm","cores":2,"memory_mb":2048,"disk_gb":20,"bridge":"vmbr0","bios":"ovmf","machine":"q35","vnc_port":5998}"#,
        )
        .unwrap();
        let snap = serde_json::to_value(&orig).unwrap();
        orig.cores = 8;
        orig.pending.insert("cores".into(), "8 (was 2)".into());
        orig.pending_orig = Some(snap);
        let mut restored: VmConfig = serde_json::from_value(orig.pending_orig.take().unwrap()).unwrap();
        restored.pending.clear();
        assert_eq!(restored.cores, 2);
        assert!(restored.pending.is_empty());
    }

    #[test]
    fn vm_config_net_mode_defaults_to_bridge_and_cdrom_guard_checks_net_mode() {
        let legacy: VmConfig = serde_json::from_str(
            r#"{"id":997,"name":"legacy","cores":2,"memory_mb":2048,"disk_gb":20,"bridge":"vmbr0","bios":"ovmf","machine":"q35","vnc_port":5997}"#,
        )
        .unwrap();
        assert_eq!(legacy.net_mode, "bridge");
        let req: UpdateVmRequest = serde_json::from_str(r#"{"iso":"ubuntu.iso","net_mode":"nat"}"#).unwrap();
        assert!(!req.is_cdrom_only());
    }

    #[test]
    fn sanitizes_custom_cpu_tokens_and_rejects_relative_dir_mapping() {
        assert_eq!(sanitize_cpu_token("host,+aes,-svm; rm -rf /"), "host,+aes,-svmrm-rf");
        let err = upsert_mapping(ResourceMapping {
            id: "bad-dir".into(),
            kind: "dir".into(),
            device_id: "relative/path".into(),
            node: "cerove".into(),
            comment: "".into(),
        });
        assert!(err.is_err());
    }

    #[test]
    fn parses_machine_types_and_validates_bdf() {
        let sample = "Supported machines are:\nnone empty\npc Standard PC (alias of pc-i440fx-9.2)\npc-i440fx-9.2 Standard PC\nq35 Standard PC (Q35)\npc-q35-9.2 Standard PC (Q35)\npc-q35-8.2 Older Q35\n";
        let list = parse_qemu_machine_help(sample);
        assert!(list.contains(&"q35".to_string()));
        assert!(list.contains(&"pc-q35-9.2".to_string()));
        assert!(list.contains(&"pc-i440fx-9.2".to_string()));
        assert_eq!(sanitize_machine_type("pc-q35-9.2;id"), "pc-q35-9.2id");
        assert!(validate_pci_bdf("0000:01:00.0").is_ok());
        assert!(validate_pci_bdf("../etc").is_err());
    }
}

pub fn sanitize_machine_type(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_'))
        .take(48)
        .collect()
}

pub fn parse_qemu_machine_help(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let Some(tok) = line.split_whitespace().next() else { continue };
        let keep = tok == "q35"
            || tok == "pc"
            || tok.starts_with("pc-q35-")
            || tok.starts_with("pc-i440fx-");
        if keep && !out.iter().any(|x: &String| x == tok) {
            out.push(tok.to_string());
        }
    }
    if out.is_empty() {
        return vec!["q35".into(), "pc".into(), "pc-q35-9.2".into(), "pc-i440fx-9.2".into()];
    }
    out
}

pub fn list_qemu_machine_types() -> Vec<String> {
    let out = Command::new("qemu-system-x86_64").args(["-machine", "help"]).output();
    match out {
        Ok(o) if o.status.success() => parse_qemu_machine_help(&String::from_utf8_lossy(&o.stdout)),
        _ => vec!["q35".into(), "pc".into(), "pc-q35-9.2".into(), "pc-i440fx-9.2".into()],
    }
}

pub fn validate_pci_bdf(bdf: &str) -> Result<String, String> {
    let t = bdf.trim();
    let ok = (10..=12).contains(&t.len())
        && t.contains(':')
        && t.contains('.')
        && t.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.');
    if !ok {
        return Err(format!("Invalid PCI BDF '{t}'"));
    }
    Ok(t.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct SriovDevice {
    pub bdf: String,
    pub total_vfs: u32,
    pub num_vfs: u32,
    pub driver: String,
    pub mdev_types: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MdevDevice {
    pub uuid: String,
    pub parent: String,
    pub mdev_type: String,
}

pub fn list_sriov_devices() -> Vec<SriovDevice> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir("/sys/bus/pci/devices") else {
        return out;
    };
    for ent in entries.flatten() {
        let p = ent.path();
        let bdf = ent.file_name().to_string_lossy().to_string();
        let total = fs::read_to_string(p.join("sriov_totalvfs"))
            .ok()
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0);
        let mdev_dir = p.join("mdev_supported_types");
        let mdev_types: Vec<String> = fs::read_dir(&mdev_dir)
            .ok()
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();
        if total == 0 && mdev_types.is_empty() {
            continue;
        }
        let num = fs::read_to_string(p.join("sriov_numvfs"))
            .ok()
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0);
        let driver = fs::read_link(p.join("driver"))
            .ok()
            .and_then(|d| d.file_name().map(|n| n.to_string_lossy().to_string()))
            .unwrap_or_default();
        out.push(SriovDevice {
            bdf,
            total_vfs: total,
            num_vfs: num,
            driver,
            mdev_types,
        });
    }
    out.sort_by(|a, b| a.bdf.cmp(&b.bdf));
    out
}

pub fn list_mdev_devices() -> Vec<MdevDevice> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir("/sys/bus/mdev/devices") else {
        return out;
    };
    for ent in entries.flatten() {
        let uuid = ent.file_name().to_string_lossy().to_string();
        let target = fs::read_link(ent.path()).ok();
        let parent = target
            .as_ref()
            .and_then(|t| t.parent())
            .and_then(|p| p.file_name())
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        let mdev_type = fs::read_link(ent.path().join("mdev_type"))
            .ok()
            .and_then(|t| t.file_name().map(|n| n.to_string_lossy().to_string()))
            .unwrap_or_default();
        out.push(MdevDevice { uuid, parent, mdev_type });
    }
    out.sort_by(|a, b| a.uuid.cmp(&b.uuid));
    out
}

pub fn set_sriov_numvfs(bdf: &str, numvfs: u32) -> Result<String, String> {
    let clean = validate_pci_bdf(bdf)?;
    let dev_dir = Path::new("/sys/bus/pci/devices").join(&clean);
    let total = fs::read_to_string(dev_dir.join("sriov_totalvfs"))
        .map_err(|_| format!("SR-IOV not supported on {clean}"))?
        .trim()
        .parse::<u32>()
        .map_err(|_| format!("Invalid sriov_totalvfs on {clean}"))?;
    if numvfs > total {
        return Err(format!("Requested {numvfs} VFs exceeds sriov_totalvfs ({total}) on {clean}"));
    }
    fs::write(dev_dir.join("sriov_numvfs"), format!("{numvfs}\n"))
        .map_err(|e| format!("Failed setting sriov_numvfs on {clean}: {e}"))?;
    Ok(format!("Set SR-IOV VFs on {clean} to {numvfs}/{total}"))
}
