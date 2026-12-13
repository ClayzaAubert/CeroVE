use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kvm::{
    ensure_dirs, get_vm_config, list_vms, qga_fsfreeze, vm_config_path, vm_disk_path_for, DATA_ROOT,
};
use crate::storage::sanitize_filename;

const SCHEDULES_FILE: &str = "/etc/cero-ve/backup-schedules.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupSchedule {
    pub id: u64,
    pub vmid: Option<u32>,
    pub interval_hours: u64,
    #[serde(default = "default_keep_last")]
    pub keep_last: usize,
    pub enabled: bool,
    pub last_run: u64,
}

fn default_keep_last() -> usize {
    5
}

#[derive(Debug, Deserialize)]
pub struct AddScheduleRequest {
    pub vmid: Option<u32>,
    pub interval_hours: u64,
    pub keep_last: Option<usize>,
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupEntry {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: u64,
}

pub fn backups_dir() -> PathBuf {
    Path::new(DATA_ROOT).join("backups")
}

pub fn backups_dir_for(storage: Option<&str>) -> PathBuf {
    crate::storage_pools::pool_root(storage).join("backups")
}

pub fn list_backups() -> Result<Vec<BackupEntry>, String> {
    list_backups_in(None)
}

pub fn list_backups_in(storage: Option<&str>) -> Result<Vec<BackupEntry>, String> {
    let dir = backups_dir_for(storage);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                let modified_at = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push(BackupEntry {
                    name,
                    size_bytes: meta.len(),
                    modified_at,
                });
            }
        }
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

pub async fn create_vm_backup(id: u32) -> Result<String, String> {
    ensure_dirs()?;
    fs::create_dir_all(backups_dir()).map_err(|e| e.to_string())?;
    let cfg_path = vm_config_path(id);
    let storage = get_vm_config(id).map(|c| c.storage).unwrap_or_else(|_| "local".into());
    let disk = vm_disk_path_for(id, &storage);
    if !cfg_path.exists() || !disk.exists() {
        return Err(format!("VM {id} config or disk not found"));
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let archive_name = format!("cero-backup-vm-{id}-{ts}.tar.zst");
    let archive_path = backups_dir().join(&archive_name);

    // Live-consistent snapshot backup: freeze guest filesystem via QGA if running
    let frozen = qga_fsfreeze(id, true).await;
    let stage = PathBuf::from(format!("/tmp/cero-bak-vm-{id}-{ts}"));
    let _ = fs::create_dir_all(stage.join("vms"));
    let _ = fs::create_dir_all(stage.join("images"));
    let _ = fs::copy(&cfg_path, stage.join(format!("vms/{id}.json")));
    let conv = tokio::process::Command::new("qemu-img")
        .args([
            "convert",
            "-O",
            "qcow2",
            &disk.to_string_lossy(),
            &stage.join(format!("images/vm-{id}.qcow2")).to_string_lossy(),
        ])
        .output()
        .await;
    if frozen {
        let _ = qga_fsfreeze(id, false).await;
    }
    if !conv.map(|o| o.status.success()).unwrap_or(false) {
        let _ = fs::copy(&disk, stage.join(format!("images/vm-{id}.qcow2")));
    }

    let out = tokio::process::Command::new("tar")
        .args([
            "--zstd",
            "-cf",
            &archive_path.to_string_lossy(),
            "-C",
            &stage.to_string_lossy(),
            &format!("vms/{id}.json"),
            &format!("images/vm-{id}.qcow2"),
        ])
        .output()
        .await
        .map_err(|e| format!("tar backup failed: {e}"))?;
    let _ = fs::remove_dir_all(&stage);

    if !out.status.success() {
        let _ = fs::remove_file(&archive_path);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(archive_name)
}

pub async fn create_ct_backup(name: &str) -> Result<String, String> {
    let clean = crate::kvm::sanitize_tag(name)?;
    ensure_dirs()?;
    fs::create_dir_all(backups_dir()).map_err(|e| e.to_string())?;
    let ct_dir = format!("/var/lib/lxc/{clean}");
    if !Path::new(&ct_dir).exists() {
        return Err(format!("Container {clean} not found"));
    }
    let ts = now_secs();
    let archive_name = format!("cero-backup-ct-{clean}-{ts}.tar.zst");
    let archive_path = backups_dir().join(&archive_name);

    let out = tokio::process::Command::new("tar")
        .args([
            "--zstd",
            "-cf",
            &archive_path.to_string_lossy(),
            "-C",
            "/var/lib/lxc",
            &clean,
        ])
        .output()
        .await
        .map_err(|e| format!("tar ct backup failed: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&archive_path);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(archive_name)
}

pub async fn restore_backup(name: &str) -> Result<String, String> {
    restore_backup_in(None, name).await
}

pub async fn restore_backup_in(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    let archive_path = backups_dir_for(storage).join(&clean);
    if !archive_path.exists() {
        return Err(format!("Backup {clean} not found"));
    }

    if clean.starts_with("cero-backup-vm-") {
        let out = tokio::process::Command::new("tar")
            .args(["--zstd", "-xf", &archive_path.to_string_lossy(), "-C", DATA_ROOT])
            .output()
            .await
            .map_err(|e| format!("tar restore failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(format!("Restored VM backup {clean}"));
    }

    if clean.starts_with("cero-backup-ct-") {
        let _ = fs::create_dir_all("/var/lib/lxc");
        let out = tokio::process::Command::new("tar")
            .args(["--numeric-owner", "--zstd", "-xf", &archive_path.to_string_lossy(), "-C", "/var/lib/lxc"])
            .output()
            .await
            .map_err(|e| format!("tar ct restore failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok(format!("Restored LXC backup {clean}"));
    }

    // Proxmox vzdump-lxc-*.tar.{zst,gz,xz} or generic LXC rootfs archive
    let ct_name = derive_vzdump_ct_name(&clean);
    let ct_dir = PathBuf::from("/var/lib/lxc").join(&ct_name);
    let rootfs_dir = ct_dir.join("rootfs");
    if ct_dir.exists() {
        return Err(format!("Container '{ct_name}' already exists; destroy it first to restore"));
    }
    fs::create_dir_all(&rootfs_dir).map_err(|e| format!("mkdir rootfs failed: {e}"))?;

    let out = tokio::process::Command::new("tar")
        .args([
            "--numeric-owner",
            "-xaf",
            &archive_path.to_string_lossy(),
            "-C",
            &rootfs_dir.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("tar vzdump restore failed: {e}"))?;

    if !out.status.success() {
        let _ = fs::remove_dir_all(&ct_dir);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let pct_conf_path = rootfs_dir.join("etc/vzdump/pct.conf");
    let pct_raw = fs::read_to_string(&pct_conf_path).unwrap_or_default();
    let cfg = build_lxc_config_from_pct(&ct_name, &pct_raw);
    fs::write(ct_dir.join("config"), cfg).map_err(|e| format!("write lxc config failed: {e}"))?;
    let _ = fs::remove_dir_all(rootfs_dir.join("etc/vzdump"));

    Ok(format!("Restored LXC container '{ct_name}' from {clean}"))
}

pub fn derive_vzdump_ct_name(filename: &str) -> String {
    let mut s = filename.trim();
    for ext in [".tar.zst", ".tar.gz", ".tar.xz", ".tar.lzo", ".tgz", ".tar"] {
        if let Some(stripped) = s.strip_suffix(ext) {
            s = stripped;
            break;
        }
    }
    if let Some(rest) = s.strip_prefix("vzdump-lxc-") {
        s = rest;
    }
    // Strip trailing -YYYY_MM_DD-HH_MM_SS timestamp if present
    let parts: Vec<&str> = s.rsplitn(3, '-').collect();
    if parts.len() == 3
        && parts[0].len() == 8
        && parts[1].len() == 10
        && parts[0].chars().all(|c| c.is_ascii_digit() || c == '_')
        && parts[1].chars().all(|c| c.is_ascii_digit() || c == '_')
    {
        s = parts[2];
    }
    crate::kvm::sanitize_tag(s).unwrap_or_else(|_| "ct-restored".into())
}

pub fn build_lxc_config_from_pct(ct_name: &str, pct_conf: &str) -> String {
    let mut hostname = ct_name.to_string();
    let mut arch = "amd64".to_string();
    let mut memory_mb: u64 = 512;
    let mut swap_mb: Option<u64> = None;
    let mut cores: u32 = 2;
    let mut bridge = "vmbr0".to_string();
    let mut onboot = false;

    for line in pct_conf.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            let k = k.trim();
            let v = v.trim();
            match k {
                "hostname" => {
                    if let Ok(clean) = crate::kvm::sanitize_tag(v) {
                        hostname = clean;
                    }
                }
                "arch" => {
                    if let Ok(clean) = crate::kvm::sanitize_tag(v) {
                        arch = clean;
                    }
                }
                "memory" => {
                    if let Ok(m) = v.parse::<u64>() {
                        memory_mb = m.max(128);
                    }
                }
                "swap" => {
                    if let Ok(s) = v.parse::<u64>() {
                        swap_mb = Some(s);
                    }
                }
                "cores" => {
                    if let Ok(c) = v.parse::<u32>() {
                        cores = c.clamp(1, 64);
                    }
                }
                "onboot" => onboot = v == "1",
                "net0" => {
                    for kv in v.split(',') {
                        if let Some(br) = kv.trim().strip_prefix("bridge=") {
                            if let Ok(clean) = crate::kvm::sanitize_tag(br) {
                                bridge = clean;
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }

    if !Path::new(&format!("/sys/class/net/{bridge}")).exists() {
        for cand in ["vmbr0", "lxcbr0"] {
            if Path::new(&format!("/sys/class/net/{cand}")).exists() {
                bridge = cand.to_string();
                break;
            }
        }
    }

    let mut cfg = format!(
        "lxc.include = /usr/share/lxc/config/common.conf\n\
         lxc.arch = {arch}\n\
         lxc.rootfs.path = dir:/var/lib/lxc/{ct_name}/rootfs\n\
         lxc.uts.name = {hostname}\n\
         lxc.net.0.type = veth\n\
         lxc.net.0.link = {bridge}\n\
         lxc.net.0.flags = up\n\
         lxc.cgroup2.memory.max = {memory_mb}M\n\
         lxc.cgroup2.cpu.max = {}00000 100000\n",
        cores
    );
    if let Some(sw) = swap_mb {
        cfg.push_str(&format!("lxc.cgroup2.memory.swap.max = {sw}M\n"));
    }
    if onboot {
        cfg.push_str("lxc.start.auto = 1\n");
    }
    if !crate::lxc::has_lxc_apparmor_profile() {
        cfg.push_str("lxc.apparmor.profile = unconfined\n");
    }
    cfg
}

pub fn delete_backup(name: &str) -> Result<(), String> {
    delete_backup_in(None, name)
}

pub fn delete_backup_in(storage: Option<&str>, name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    fs::remove_file(backups_dir_for(storage).join(clean)).map_err(|e| e.to_string())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn list_schedules() -> Vec<BackupSchedule> {
    fs::read_to_string(SCHEDULES_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_schedules(list: &[BackupSchedule]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(SCHEDULES_FILE, json).map_err(|e| e.to_string())
}

pub fn add_schedule(req: AddScheduleRequest) -> Result<BackupSchedule, String> {
    let mut list = list_schedules();
    let id = list.iter().map(|s| s.id).max().unwrap_or(0) + 1;
    let item = BackupSchedule {
        id,
        vmid: req.vmid,
        interval_hours: req.interval_hours.clamp(1, 720),
        keep_last: req.keep_last.unwrap_or(5).clamp(1, 100),
        enabled: req.enabled.unwrap_or(true),
        last_run: 0,
    };
    list.push(item.clone());
    save_schedules(&list)?;
    Ok(item)
}

pub fn delete_schedule(id: u64) -> Result<(), String> {
    let mut list = list_schedules();
    list.retain(|s| s.id != id);
    save_schedules(&list)
}

pub async fn run_due_schedules() {
    let mut list = list_schedules();
    let now = now_secs();
    let mut changed = false;
    for sched in &mut list {
        if !sched.enabled {
            continue;
        }
        let interval_secs = sched.interval_hours.saturating_mul(3600);
        if now.saturating_sub(sched.last_run) < interval_secs {
            continue;
        }
        let targets: Vec<u32> = match sched.vmid {
            Some(id) => vec![id],
            None => list_vms()
                .unwrap_or_default()
                .into_iter()
                .map(|v| v.config.id)
                .collect(),
        };
        for vmid in targets {
            let _ = create_vm_backup(vmid).await;
            if let Ok(all) = list_backups() {
                let prefix = format!("cero-backup-vm-{vmid}-");
                let matching: Vec<_> = all.into_iter().filter(|b| b.name.starts_with(&prefix)).collect();
                for old in matching.into_iter().skip(sched.keep_last.max(1)) {
                    let _ = delete_backup(&old.name);
                }
            }
        }
        sched.last_run = now;
        changed = true;
    }
    if changed {
        let _ = save_schedules(&list);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vzdump_lxc_name_and_pct_conf() {
        assert_eq!(
            derive_vzdump_ct_name("vzdump-lxc-Hermes-Agent-2026_12_13-20_25_03.tar.zst"),
            "Hermes-Agent"
        );
        assert_eq!(
            derive_vzdump_ct_name("vzdump-lxc-101-2026_01_02-03_04_05.tar.gz"),
            "101"
        );
        let cfg = build_lxc_config_from_pct(
            "Hermes-Agent",
            "arch: amd64\ncores: 4\nhostname: hermes\nmemory: 2048\nnet0: name=eth0,bridge=vmbr0,ip=dhcp\nonboot: 1\n",
        );
        assert!(cfg.contains("lxc.uts.name = hermes"));
        assert!(cfg.contains("lxc.cgroup2.memory.max = 2048M"));
        assert!(cfg.contains("lxc.cgroup2.cpu.max = 400000 100000"));
        assert!(cfg.contains("lxc.start.auto = 1"));
    }
}
