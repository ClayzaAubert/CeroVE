use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kvm::{ensure_dirs, list_vms, vm_config_path, vm_disk_path, DATA_ROOT};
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

pub fn list_backups() -> Result<Vec<BackupEntry>, String> {
    ensure_dirs()?;
    fs::create_dir_all(backups_dir()).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let entries = fs::read_dir(backups_dir()).map_err(|e| e.to_string())?;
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
    let cfg = vm_config_path(id);
    let disk = vm_disk_path(id);
    if !cfg.exists() || !disk.exists() {
        return Err(format!("VM {id} config or disk not found"));
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let archive_name = format!("cero-backup-vm-{id}-{ts}.tar.zst");
    let archive_path = backups_dir().join(&archive_name);

    let out = tokio::process::Command::new("tar")
        .args([
            "--zstd",
            "-cf",
            &archive_path.to_string_lossy(),
            "-C",
            DATA_ROOT,
            &format!("vms/{id}.json"),
            &format!("images/vm-{id}.qcow2"),
        ])
        .output()
        .await
        .map_err(|e| format!("tar backup failed: {e}"))?;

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

pub async fn restore_backup(name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    let archive_path = backups_dir().join(&clean);
    if !archive_path.exists() {
        return Err(format!("Backup {clean} not found"));
    }

    let out = tokio::process::Command::new("tar")
        .args([
            "--zstd",
            "-xf",
            &archive_path.to_string_lossy(),
            "-C",
            DATA_ROOT,
        ])
        .output()
        .await
        .map_err(|e| format!("tar restore failed: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn delete_backup(name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    fs::remove_file(backups_dir().join(clean)).map_err(|e| e.to_string())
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
