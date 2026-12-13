use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tokio::io::AsyncWriteExt;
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
    pub disk_gb: u64,
    #[serde(default = "default_storage")]
    pub storage: String,
    #[serde(default = "default_disk_bus")]
    pub disk_bus: String,
    pub iso: Option<String>,
    pub bridge: String,
    #[serde(default)]
    pub vlan: Option<u16>,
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
    pub disk_gb: u64,
    pub storage: Option<String>,
    pub disk_bus: Option<String>,
    pub iso: Option<String>,
    pub bridge: Option<String>,
    pub vlan: Option<u16>,
    pub bios: Option<String>,
    pub machine: Option<String>,
    pub onboot: Option<bool>,
    pub tpm2: Option<bool>,
    pub agent: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateVmRequest {
    pub name: Option<String>,
    pub sockets: Option<u32>,
    pub cores: Option<u32>,
    pub cpu_type: Option<String>,
    pub memory_mb: Option<u64>,
    pub iso: Option<String>,
    pub bridge: Option<String>,
    pub bios: Option<String>,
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
}

#[derive(Debug, Clone, Serialize)]
pub struct SnapshotInfo {
    pub id: String,
    pub tag: String,
    pub size: String,
    pub date: String,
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

pub fn query_qga_ips(id: u32) -> Vec<String> {
    use std::io::{Read, Write};
    use std::os::unix::net::UnixStream as StdUnixStream;
    use std::time::Duration;

    let path = vm_qga_path(id);
    if !path.exists() {
        return Vec::new();
    }
    let Ok(mut stream) = StdUnixStream::connect(&path) else {
        return Vec::new();
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(120)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(120)));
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
                    if a.get("ip-address-type").and_then(|v| v.as_str()) == Some("ipv4") {
                        if let Some(ip) = a.get("ip-address").and_then(|v| v.as_str()) {
                            if !ip.starts_with("127.") {
                                ips.push(ip.to_string());
                            }
                        }
                    }
                }
            }
        }
    }
    ips
}

pub async fn qga_fsfreeze(id: u32, freeze: bool) -> bool {
    let path = vm_qga_path(id);
    if !path.exists() {
        return false;
    }
    let Ok(mut stream) = UnixStream::connect(&path).await else {
        return false;
    };
    let cmd = if freeze {
        b"{\"execute\":\"guest-fsfreeze-freeze\"}\n".as_slice()
    } else {
        b"{\"execute\":\"guest-fsfreeze-thaw\"}\n".as_slice()
    };
    stream.write_all(cmd).await.is_ok()
}

pub async fn qmp_live_migrate(id: u32, target_uri: &str) -> Result<(), String> {
    let mut stream = UnixStream::connect(vm_qmp_path(id))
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

pub async fn qmp_simple_action(id: u32, action: &str) -> Result<String, String> {
    let qmp_cmd = match action {
        "pause" => "{\"execute\":\"stop\"}\n",
        "resume" => "{\"execute\":\"cont\"}\n",
        "reset" => "{\"execute\":\"system_reset\"}\n",
        "hibernate" => "{\"execute\":\"human-monitor-command\",\"arguments\":{\"command-line\":\"savevm cero-hibernate\"}}\n{\"execute\":\"quit\"}\n",
        _ => return Err(format!("Unsupported QMP action: {action}")),
    };
    let mut stream = UnixStream::connect(vm_qmp_path(id))
        .await
        .map_err(|e| format!("VM {id} is not running / QMP unavailable: {e}"))?;
    stream
        .write_all(b"{\"execute\":\"qmp_capabilities\"}\n")
        .await
        .map_err(|e| e.to_string())?;
    stream
        .write_all(qmp_cmd.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    Ok(format!("VM {id} {action} executed"))
}

pub async fn qmp_monitor_command(id: u32, command_line: &str) -> Result<String, String> {
    use tokio::io::AsyncReadExt;
    let clean = command_line.trim();
    if clean.is_empty() || clean.len() > 240 || clean.contains('\n') {
        return Err("Invalid QEMU monitor command".into());
    }
    let mut stream = UnixStream::connect(vm_qmp_path(id))
        .await
        .map_err(|e| format!("VM {id} QMP unavailable: {e}"))?;
    let mut buf = [0u8; 8192];
    let _ = tokio::time::timeout(std::time::Duration::from_millis(250), stream.read(&mut buf)).await;
    stream
        .write_all(b"{\"execute\":\"qmp_capabilities\"}\n")
        .await
        .map_err(|e| e.to_string())?;
    let _ = tokio::time::timeout(std::time::Duration::from_millis(250), stream.read(&mut buf)).await;
    let payload = serde_json::json!({
        "execute": "human-monitor-command",
        "arguments": { "command-line": clean }
    });
    stream
        .write_all(format!("{payload}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let n = tokio::time::timeout(std::time::Duration::from_millis(800), stream.read(&mut buf))
        .await
        .ok()
        .and_then(|r| r.ok())
        .unwrap_or(0);
    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
    for line in raw.lines() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
            if let Some(ret) = v.get("return").and_then(|r| r.as_str()) {
                return Ok(ret.to_string());
            }
            if let Some(err) = v.get("error").and_then(|e| e.get("desc")).and_then(|d| d.as_str()) {
                return Err(err.to_string());
            }
        }
    }
    Ok(raw)
}

pub fn vm_serial_path(id: u32) -> PathBuf {
    Path::new(RUN_ROOT).join(format!("vm-{id}.serial"))
}

pub async fn qmp_hotplug_memory(id: u32, memory_mb: u64) -> Result<String, String> {
    let mb = memory_mb.clamp(256, 524_288);
    let bytes = mb * 1024 * 1024;
    let mut stream = UnixStream::connect(vm_qmp_path(id))
        .await
        .map_err(|e| format!("VM {id} is not running / QMP unavailable: {e}"))?;
    let cmd = format!(
        "{{\"execute\":\"qmp_capabilities\"}}\n{{\"execute\":\"balloon\",\"arguments\":{{\"value\":{bytes}}}}}\n"
    );
    stream.write_all(cmd.as_bytes()).await.map_err(|e| e.to_string())?;
    let mut cfg = get_vm_config(id)?;
    cfg.memory_mb = mb;
    let _ = fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
    Ok(format!("Hot-adjusted VM {id} RAM balloon to {mb} MiB"))
}

pub async fn qmp_hotplug_vcpu(id: u32, cores: u32) -> Result<String, String> {
    let mut cfg = get_vm_config(id)?;
    let target = cores.clamp(1, 128);
    if read_running_pid(id).is_some() && target > cfg.cores {
        for idx in cfg.cores..target {
            let _ = qmp_monitor_command(
                id,
                &format!("device_add host-x86_64-cpu,id=cpu{idx},socket-id=0,core-id={idx},thread-id=0"),
            )
            .await;
        }
    }
    cfg.cores = target;
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Updated VM {id} vCPUs to {target}"))
}

pub fn move_vm_disk(id: u32, target_storage: &str) -> Result<String, String> {
    if read_running_pid(id).is_some() {
        return Err("Stop VM before moving disk between storage pools".into());
    }
    let mut cfg = get_vm_config(id)?;
    let dst_pool = sanitize_tag(target_storage)?;
    if cfg.storage == dst_pool {
        return Err(format!("VM {id} disk is already on '{dst_pool}'"));
    }
    let src = vm_disk_path_for(id, &cfg.storage);
    let dst = vm_disk_path_for(id, &dst_pool);
    if !src.exists() {
        return Err(format!("Source disk {} not found", src.display()));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let out = Command::new("qemu-img")
        .args(["convert", "-O", "qcow2", &src.to_string_lossy(), &dst.to_string_lossy()])
        .output()
        .map_err(|e| format!("qemu-img convert failed: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&dst);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = fs::remove_file(&src);
    cfg.storage = dst_pool.clone();
    fs::write(vm_config_path(id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Moved VM {id} disk to '{dst_pool}'"))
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

fn read_running_pid(id: u32) -> Option<u32> {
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
                let status = if pid.is_some() { "running" } else { "stopped" }.to_string();
                let (mem_used_bytes, cpu_usage_usec, disk_io_bytes, uptime_secs) =
                    pid.map(read_proc_guest_stats).unwrap_or((0, 0, 0, 0));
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

pub fn next_vm_id(existing: &[VmView]) -> u32 {
    existing.iter().map(|v| v.config.id).max().unwrap_or(99) + 1
}

pub fn create_vm(req: CreateVmRequest) -> Result<VmView, String> {
    ensure_dirs()?;
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err("VM name is required".into());
    }
    let existing = list_vms()?;
    let id = req.id.unwrap_or_else(|| next_vm_id(&existing));
    if vm_config_path(id).exists() {
        return Err(format!("VM ID {id} already exists"));
    }

    let storage_id = req
        .storage
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local")
        .to_string();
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

    let vnc_port = 5900 + ((id % 900) as u16);
    let cfg = VmConfig {
        id,
        name,
        sockets: req.sockets.unwrap_or(1).clamp(1, 4),
        cores: req.cores.clamp(1, 128),
        cpu_type: req.cpu_type.unwrap_or_else(default_cpu_type),
        memory_mb: req.memory_mb.max(256),
        disk_gb: req.disk_gb.max(1),
        storage: storage_id,
        disk_bus: req.disk_bus.unwrap_or_else(default_disk_bus),
        iso: req.iso.filter(|s| !s.trim().is_empty()),
        bridge: req.bridge.unwrap_or_else(|| "vmbr0".into()),
        vlan: req.vlan,
        bios: req.bios.unwrap_or_else(|| "seabios".into()),
        machine: req.machine.unwrap_or_else(|| "q35".into()),
        onboot: req.onboot.unwrap_or(false),
        vnc_port,
        cloudinit: None,
        is_template: false,
        extra_disks: Vec::new(),
        extra_nics: Vec::new(),
        pci_devices: Vec::new(),
        tpm2: req.tpm2.unwrap_or(false),
        agent: req.agent.unwrap_or(true),
        boot_order: default_boot_order(),
        display: default_display(),
        usb_devices: Vec::new(),
        virtiofs_shares: Vec::new(),
        discard: true,
        io_mbps: 0,
        io_iops: 0,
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
        disk_used_bytes: 0,
        uptime_secs: 0,
        guest_ips: Vec::new(),
    })
}

pub fn update_vm(id: u32, req: UpdateVmRequest) -> Result<VmConfig, String> {
    let mut cfg = get_vm_config(id)?;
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
    if let Some(iso) = req.iso {
        cfg.iso = if iso.trim().is_empty() { None } else { Some(iso) };
    }
    if let Some(br) = req.bridge {
        cfg.bridge = br;
    }
    if let Some(bios) = req.bios {
        cfg.bios = bios;
    }
    if let Some(onboot) = req.onboot {
        cfg.onboot = onboot;
    }
    if let Some(nics) = req.extra_nics {
        cfg.extra_nics = nics
            .into_iter()
            .filter_map(|n| sanitize_tag(&n).ok())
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
        if matches!(disp.as_str(), "std" | "virtio" | "qxl" | "serial0") {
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
    let cfg = get_vm_config(id)?;
    if cfg.is_template {
        return Err(format!("VM {id} is a template; clone it before starting"));
    }
    let sockets = cfg.sockets.max(1);
    let total_vcpus = sockets.saturating_mul(cfg.cores).max(1);
    let max_cores = cfg.cores.max((16 / sockets).max(1)).min((128 / sockets).max(1));
    let max_vcpus = sockets.saturating_mul(max_cores).max(total_vcpus);
    let drive_if = match cfg.disk_bus.as_str() {
        "scsi" | "sata" => "ide",
        _ => "virtio",
    };
    let mut drive_arg = format!(
        "file={},format=qcow2,if={drive_if}",
        vm_disk_path_for(id, &cfg.storage).display()
    );
    if cfg.discard {
        drive_arg.push_str(",discard=unmap");
    }
    if cfg.io_mbps > 0 {
        drive_arg.push_str(&format!(",throttling.bps-total={}", cfg.io_mbps * 1_048_576));
    }
    if cfg.io_iops > 0 {
        drive_arg.push_str(&format!(",throttling.iops-total={}", cfg.io_iops));
    }

    let mut cmd = Command::new("qemu-system-x86_64");
    cmd.args([
        "-name", &cfg.name,
        "-machine", &cfg.machine,
        "-smp", &format!("{total_vcpus},maxcpus={max_vcpus},sockets={sockets},cores={max_cores}"),
        "-m", &cfg.memory_mb.to_string(),
        "-drive", &drive_arg,
        "-vnc", &format!("127.0.0.1:{}", cfg.vnc_port.saturating_sub(5900)),
        "-qmp", &format!("unix:{},server,nowait", vm_qmp_path(id).display()),
        "-serial", &format!("unix:{},server,nowait", vm_serial_path(id).display()),
        "-pidfile", &vm_pid_path(id).to_string_lossy(),
        "-daemonize",
    ]);
    if let Some(port) = incoming_port {
        cmd.args(["-incoming", &format!("tcp:0:{port}")]);
    }

    if Path::new("/dev/kvm").exists() {
        cmd.args(["-enable-kvm", "-cpu", &cfg.cpu_type]);
    }

    if cfg.bios == "ovmf" && Path::new("/usr/share/OVMF/OVMF_CODE_4M.fd").exists() {
        let vars_src = "/usr/share/OVMF/OVMF_VARS_4M.fd";
        let vars_dst = Path::new(DATA_ROOT).join("vms").join(format!("vm-{id}-efivars.fd"));
        if Path::new(vars_src).exists() {
            if !vars_dst.exists() {
                let _ = fs::copy(vars_src, &vars_dst);
            }
            cmd.args([
                "-drive", "if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd",
                "-drive", &format!("if=pflash,format=raw,file={}", vars_dst.display()),
            ]);
        } else {
            cmd.args(["-bios", "/usr/share/OVMF/OVMF_CODE_4M.fd"]);
        }
    }

    match cfg.display.as_str() {
        "virtio" => { cmd.args(["-vga", "virtio"]); }
        "qxl" => { cmd.args(["-vga", "qxl"]); }
        "serial0" => { cmd.args(["-vga", "none"]); }
        _ => { cmd.args(["-vga", "std"]); }
    }

    if let Some(iso_name) = &cfg.iso {
        let iso_path = isos_dir().join(iso_name);
        if iso_path.exists() {
            cmd.args(["-cdrom", &iso_path.to_string_lossy()]);
        }
    }
    cmd.args(["-boot", &format!("order={}", if cfg.boot_order.is_empty() { "dc" } else { &cfg.boot_order })]);

    let ci_iso = vm_cloudinit_path(id);
    if ci_iso.exists() {
        cmd.args([
            "-drive",
            &format!("file={},media=cdrom,readonly=on,if=ide", ci_iso.display()),
        ]);
    }

    if Path::new("/usr/lib/qemu/qemu-bridge-helper").exists()
        && Path::new(&format!("/sys/class/net/{}", cfg.bridge)).exists()
    {
        let _ = fs::create_dir_all("/etc/qemu");
        let acl = fs::read_to_string("/etc/qemu/bridge.conf").unwrap_or_default();
        if !acl.contains("allow all") && !acl.contains(&format!("allow {}", cfg.bridge)) {
            let _ = fs::write("/etc/qemu/bridge.conf", format!("{acl}\nallow all\n"));
        }
        cmd.args([
            "-netdev", &format!("bridge,id=net0,br={}", cfg.bridge),
            "-device", "virtio-net-pci,netdev=net0",
        ]);
    } else {
        cmd.args([
            "-netdev", "user,id=net0",
            "-device", "virtio-net-pci,netdev=net0",
        ]);
    }

    for (idx, _size) in cfg.extra_disks.iter().enumerate() {
        let extra = images_dir().join(format!("vm-{id}-disk-{}.qcow2", idx + 1));
        if extra.exists() {
            cmd.args([
                "-drive",
                &format!("file={},format=qcow2,if={drive_if}", extra.display()),
            ]);
        }
    }

    for (idx, br) in cfg.extra_nics.iter().enumerate() {
        let net_id = format!("net{}", idx + 1);
        if Path::new("/usr/lib/qemu/qemu-bridge-helper").exists()
            && Path::new(&format!("/sys/class/net/{br}")).exists()
        {
            cmd.args([
                "-netdev", &format!("bridge,id={net_id},br={br}"),
                "-device", &format!("virtio-net-pci,netdev={net_id}"),
            ]);
        }
    }

    cmd.args(["-device", "virtio-balloon-pci"]);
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
        let _ = fs::remove_file(&sock);
        let ok = Command::new("swtpm")
            .args([
                "socket",
                "--tpmstate", &format!("dir={}", tpm_dir.display()),
                "--ctrl", &format!("type=unixio,path={}", sock.display()),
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
    for bdf in &cfg.pci_devices {
        cmd.args(["-device", &format!("vfio-pci,host={bdf}")]);
    }
    if !cfg.usb_devices.is_empty() {
        cmd.args(["-device", "qemu-xhci"]);
        for usb in &cfg.usb_devices {
            if let Some((vid, pid)) = usb.split_once(':') {
                cmd.args(["-device", &format!("usb-host,vendorid=0x{vid},productid=0x{pid}")]);
            }
        }
    }
    for (idx, path) in cfg.virtiofs_shares.iter().enumerate() {
        if Path::new(path).exists() {
            cmd.args([
                "-virtfs",
                &format!("local,path={path},mount_tag=cero_share_{idx},security_model=mapped-xattr"),
            ]);
        }
    }

    let out = cmd
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to launch qemu-system-x86_64: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub async fn qmp_shutdown(id: u32) -> Result<(), String> {
    let qmp = vm_qmp_path(id);
    if qmp.exists() {
        if let Ok(mut stream) = UnixStream::connect(&qmp).await {
            let _ = stream
                .write_all(b"{\"execute\":\"qmp_capabilities\"}\n{\"execute\":\"system_powerdown\"}\n")
                .await;
            return Ok(());
        }
    }
    stop_vm(id, false)
}

pub fn stop_vm(id: u32, force: bool) -> Result<(), String> {
    let Some(pid) = read_running_pid(id) else {
        return Ok(());
    };
    let sig = if force { "-9" } else { "-15" };
    let _ = Command::new("kill").args([sig, &pid.to_string()]).status();
    if force {
        let _ = fs::remove_file(vm_pid_path(id));
    }
    Ok(())
}

pub fn delete_vm(id: u32) -> Result<(), String> {
    let _ = stop_vm(id, true);
    let _ = fs::remove_file(vm_config_path(id));
    let _ = fs::remove_file(vm_disk_path(id));
    let _ = fs::remove_file(vm_cloudinit_path(id));
    let _ = fs::remove_file(vm_qmp_path(id));
    let _ = fs::remove_file(vm_qga_path(id));
    let _ = fs::remove_file(vm_tpm_sock_path(id));
    let _ = fs::remove_file(vm_pid_path(id));
    Ok(())
}

pub fn list_snapshots(id: u32) -> Result<Vec<SnapshotInfo>, String> {
    let disk = get_vm_config(id)
        .map(|c| vm_disk_path_for(id, &c.storage))
        .unwrap_or_else(|_| vm_disk_path(id));
    if !disk.exists() {
        return Ok(Vec::new());
    }
    let out = Command::new("qemu-img")
        .args(["snapshot", "-l", &disk.to_string_lossy()])
        .output()
        .map_err(|e| format!("qemu-img snapshot -l failed: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(parse_qemu_snapshots(&text))
}

pub fn parse_qemu_snapshots(output: &str) -> Vec<SnapshotInfo> {
    let mut list = Vec::new();
    for line in output.lines().skip(2) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 5 {
            list.push(SnapshotInfo {
                id: cols[0].to_string(),
                tag: cols[1].to_string(),
                size: cols[2].to_string(),
                date: format!("{} {}", cols[3], cols[4]),
            });
        }
    }
    list
}

pub fn create_snapshot(id: u32, name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let disk = get_vm_config(id)
        .map(|c| vm_disk_path_for(id, &c.storage))
        .unwrap_or_else(|_| vm_disk_path(id));
    let out = Command::new("qemu-img")
        .args(["snapshot", "-c", &clean, &disk.to_string_lossy()])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn rollback_snapshot(id: u32, name: &str) -> Result<(), String> {
    if read_running_pid(id).is_some() {
        return Err("Stop the VM before rolling back a snapshot".into());
    }
    let clean = sanitize_tag(name)?;
    let disk = get_vm_config(id)
        .map(|c| vm_disk_path_for(id, &c.storage))
        .unwrap_or_else(|_| vm_disk_path(id));
    let out = Command::new("qemu-img")
        .args(["snapshot", "-a", &clean, &disk.to_string_lossy()])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn delete_snapshot(id: u32, name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let disk = get_vm_config(id)
        .map(|c| vm_disk_path_for(id, &c.storage))
        .unwrap_or_else(|_| vm_disk_path(id));
    let out = Command::new("qemu-img")
        .args(["snapshot", "-d", &clean, &disk.to_string_lossy()])
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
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

pub fn render_cloudinit_user_data(ci: &CloudInitConfig) -> String {
    let user = if ci.user.trim().is_empty() { "ubuntu" } else { ci.user.trim() };
    let mut out = String::from("#cloud-config\nmanage_etc_hosts: true\nssh_pwauth: true\n");
    out.push_str(&format!("users:\n  - name: {user}\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    shell: /bin/bash\n    lock_passwd: false\n"));
    if !ci.ssh_key.trim().is_empty() {
        out.push_str(&format!("    ssh_authorized_keys:\n      - {}\n", ci.ssh_key.trim()));
    }
    if !ci.password.is_empty() {
        let safe_pw = ci.password.replace('\n', "");
        out.push_str(&format!("chpasswd:\n  expire: false\n  list: |\n    {user}:{safe_pw}\n"));
    }
    out
}

pub fn generate_cloudinit_iso(id: u32, ci: CloudInitConfig) -> Result<String, String> {
    ensure_dirs()?;
    let mut cfg = get_vm_config(id)?;
    let work = Path::new(RUN_ROOT).join(format!("ci-{id}"));
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;

    let meta = format!("instance-id: cero-{id}\nlocal-hostname: {}\n", cfg.name);
    fs::write(work.join("meta-data"), meta).map_err(|e| e.to_string())?;
    fs::write(work.join("user-data"), render_cloudinit_user_data(&ci)).map_err(|e| e.to_string())?;

    let mut files = vec![
        work.join("user-data").to_string_lossy().to_string(),
        work.join("meta-data").to_string_lossy().to_string(),
    ];

    if !ci.ip_cidr.trim().is_empty() {
        let mut net = format!(
            "version: 2\nethernets:\n  eth0:\n    addresses:\n      - {}\n",
            ci.ip_cidr.trim()
        );
        if !ci.gateway.trim().is_empty() {
            net.push_str(&format!("    gateway4: {}\n", ci.gateway.trim()));
        }
        if !ci.dns.trim().is_empty() {
            net.push_str(&format!(
                "    nameservers:\n      addresses: [{}]\n",
                ci.dns.trim()
            ));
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
    let mut cfg = get_vm_config(id)?;
    cfg.is_template = true;
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn clone_vm(source_id: u32, new_name: &str, target_id: Option<u32>) -> Result<VmView, String> {
    ensure_dirs()?;
    let src = get_vm_config(source_id)?;
    let existing = list_vms()?;
    let new_id = target_id.unwrap_or_else(|| next_vm_id(&existing));
    if vm_config_path(new_id).exists() {
        return Err(format!("VM ID {new_id} already exists"));
    }
    let src_disk = vm_disk_path(source_id);
    let dst_disk = vm_disk_path(new_id);
    if !src_disk.exists() {
        return Err(format!("Source disk for VM {source_id} not found"));
    }
    let out = Command::new("qemu-img")
        .args([
            "convert",
            "-O",
            "qcow2",
            &src_disk.to_string_lossy(),
            &dst_disk.to_string_lossy(),
        ])
        .output()
        .map_err(|e| format!("qemu-img convert failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let mut cloned = src;
    cloned.id = new_id;
    cloned.name = if new_name.trim().is_empty() {
        format!("{}-clone", cloned.name)
    } else {
        new_name.trim().to_string()
    };
    cloned.is_template = false;
    cloned.vnc_port = 5900 + ((new_id % 900) as u16);
    cloned.extra_disks.clear();
    let json = serde_json::to_string_pretty(&cloned).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(new_id), json).map_err(|e| e.to_string())?;
    Ok(VmView {
        config: cloned,
        status: "stopped".into(),
        pid: None,
        mem_used_bytes: 0,
        cpu_usage_usec: 0,
        disk_io_bytes: 0,
        disk_used_bytes: 0,
        uptime_secs: 0,
        guest_ips: Vec::new(),
    })
}

pub fn add_vm_disk(id: u32, size_gb: u64) -> Result<VmConfig, String> {
    ensure_dirs()?;
    let mut cfg = get_vm_config(id)?;
    let idx = cfg.extra_disks.len() + 1;
    let disk = images_dir().join(format!("vm-{id}-disk-{idx}.qcow2"));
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
    cfg.extra_disks.push(size_gb.max(1));
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(vm_config_path(id), json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn resize_vm_disk(id: u32, add_gb: u64) -> Result<VmConfig, String> {
    let add = add_gb.clamp(1, 10240);
    let mut cfg = get_vm_config(id)?;
    let disk = vm_disk_path_for(id, &cfg.storage);
    if !disk.exists() {
        return Err(format!("Disk for VM {id} not found"));
    }
    let out = Command::new("qemu-img")
        .args(["resize", &disk.to_string_lossy(), &format!("+{add}G")])
        .output()
        .map_err(|e| format!("qemu-img resize failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    cfg.disk_gb = cfg.disk_gb.saturating_add(add);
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
    let mut cfg = get_vm_config(id)?;
    let idx = cfg.extra_disks.len() + 1;
    let dst = images_dir().join(format!("vm-{id}-disk-{idx}.qcow2"));
    let out = Command::new("qemu-img")
        .args(["convert", "-O", "qcow2", src, &dst.to_string_lossy()])
        .output()
        .map_err(|e| format!("qemu-img convert failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let size_gb = fs::metadata(&dst)
        .map(|m| (m.len() / (1024 * 1024 * 1024)).max(1))
        .unwrap_or(1);
    cfg.extra_disks.push(size_gb);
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
            ..Default::default()
        };
        let yaml = render_cloudinit_user_data(&ci);
        assert!(yaml.contains("name: admin"));
        assert!(yaml.contains("admin:secret"));
        assert!(yaml.contains("ssh-ed25519 AAAA"));
    }
}
