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
    #[serde(default = "default_target_type")]
    pub target_type: String,
    #[serde(default)]
    pub node: Option<String>,
    #[serde(default = "default_sel_mode")]
    pub selection_mode: String,
    #[serde(default)]
    pub pool: Option<String>,
    pub vmid: Option<u32>,
    #[serde(default)]
    pub ct_name: Option<String>,
    #[serde(default = "default_local_storage")]
    pub target_storage: String,
    #[serde(default = "default_zstd")]
    pub compression: String,
    pub interval_hours: u64,
    #[serde(default = "default_keep_last")]
    pub keep_last: usize,
    #[serde(default)]
    pub keep_daily: usize,
    #[serde(default)]
    pub keep_weekly: usize,
    #[serde(default)]
    pub keep_monthly: usize,
    #[serde(default)]
    pub keep_yearly: usize,
    #[serde(default = "default_sched_mode")]
    pub mode: String,
    #[serde(default)]
    pub start_time: String,
    pub enabled: bool,
    pub last_run: u64,
}

fn default_sel_mode() -> String {
    "include".into()
}

fn default_sched_mode() -> String {
    "snapshot".into()
}

fn default_keep_last() -> usize {
    5
}
fn default_target_type() -> String {
    "vm".into()
}
fn default_local_storage() -> String {
    "local".into()
}
fn default_zstd() -> String {
    "zstd".into()
}

#[derive(Debug, Deserialize)]
pub struct AddScheduleRequest {
    pub target_type: Option<String>,
    #[serde(default)]
    pub node: Option<String>,
    #[serde(default)]
    pub selection_mode: Option<String>,
    #[serde(default)]
    pub pool: Option<String>,
    pub vmid: Option<u32>,
    pub ct_name: Option<String>,
    pub target_storage: Option<String>,
    pub compression: Option<String>,
    pub interval_hours: u64,
    pub keep_last: Option<usize>,
    pub keep_daily: Option<usize>,
    pub keep_weekly: Option<usize>,
    pub keep_monthly: Option<usize>,
    #[serde(default)]
    pub keep_yearly: Option<usize>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub start_time: Option<String>,
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupEntry {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: u64,
    pub protected: bool,
    pub notes: String,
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

pub fn list_backups_in_dir(dir: &Path) -> Result<Vec<BackupEntry>, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.ends_with(".protected") || name.ends_with(".notes") {
                    continue;
                }
                let modified_at = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let protected = dir.join(format!("{name}.protected")).exists();
                let notes = fs::read_to_string(dir.join(format!("{name}.notes")))
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                out.push(BackupEntry {
                    name,
                    size_bytes: meta.len(),
                    modified_at,
                    protected,
                    notes,
                });
            }
        }
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

pub fn list_backups_in(storage: Option<&str>) -> Result<Vec<BackupEntry>, String> {
    list_backups_in_dir(&backups_dir_for(storage))
}

pub fn set_backup_protection_in_dir(
    dir: &Path,
    name: &str,
    protected: Option<bool>,
    notes: Option<String>,
) -> Result<BackupEntry, String> {
    let clean = sanitize_filename(name)?;
    if !dir.join(&clean).is_file() {
        return Err(format!("Backup '{clean}' not found"));
    }
    if let Some(p) = protected {
        let ppath = dir.join(format!("{clean}.protected"));
        if p {
            let _ = fs::write(ppath, "1\n");
        } else {
            let _ = fs::remove_file(ppath);
        }
    }
    if let Some(n) = notes {
        let npath = dir.join(format!("{clean}.notes"));
        let trimmed = n.trim();
        if trimmed.is_empty() {
            let _ = fs::remove_file(npath);
        } else {
            let _ = fs::write(npath, format!("{trimmed}\n"));
        }
    }
    list_backups_in_dir(dir)?
        .into_iter()
        .find(|e| e.name == clean)
        .ok_or_else(|| format!("Backup '{clean}' not found"))
}

pub fn set_backup_protection_in(
    storage: Option<&str>,
    name: &str,
    protected: Option<bool>,
    notes: Option<String>,
) -> Result<BackupEntry, String> {
    set_backup_protection_in_dir(&backups_dir_for(storage), name, protected, notes)
}

pub async fn create_vm_backup(id: u32) -> Result<String, String> {
    create_vm_backup_in(id, None, "zstd").await
}

pub async fn create_vm_backup_in(
    id: u32,
    target_storage: Option<&str>,
    compression: &str,
) -> Result<String, String> {
    create_vm_backup_opts(id, target_storage, compression, "snapshot").await
}

async fn qmp_run_drive_backup(id: u32, dev_id: &str, dst_path: &Path) -> Result<(), String> {
    #[cfg(not(unix))]
    {
        let _ = (id, dev_id, dst_path);
        return Err("Live QMP backup requires Linux".into());
    }
    #[cfg(unix)]
    {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
    let mut reader = crate::kvm::qmp_connect_handshake(id).await?;
    let qmp_cmd = serde_json::json!({
        "execute": "drive-backup",
        "arguments": {
            "device": dev_id,
            "target": dst_path.to_string_lossy(),
            "sync": "full",
            "format": "qcow2"
        }
    });
    reader
        .get_mut()
        .write_all(format!("{qmp_cmd}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let _ = reader.get_mut().flush().await;

    // Wait for drive-backup command reply within 15s (fail fast on error; skip interim events)
    let mut completed = false;
    let ack_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(15);
    let mut line = String::new();
    let mut got_ack = false;
    while tokio::time::Instant::now() < ack_deadline {
        line.clear();
        let rem = ack_deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(rem, reader.read_line(&mut line)).await {
            Ok(Ok(0)) => return Err("QMP connection closed during drive-backup".into()),
            Ok(Ok(_)) => {
                if line.contains("BLOCK_JOB_COMPLETED") {
                    completed = true;
                } else if line.contains("BLOCK_JOB_ERROR") || line.contains("BLOCK_JOB_CANCELLED") {
                    return Err(format!("QMP drive-backup aborted for {dev_id}: {}", line.trim()));
                }
                if let Some(res) = crate::kvm::classify_qmp_reply_line(&line) {
                    res.map_err(|e| format!("QMP drive-backup error for {dev_id}: {e}"))?;
                    got_ack = true;
                    break;
                }
            }
            Ok(Err(e)) => return Err(format!("QMP read failed: {e}")),
            Err(_) => break,
        }
    }
    if !got_ack {
        return Err(format!("QMP drive-backup reply timed out for {dev_id}"));
    }
    if completed {
        return if dst_path.exists() {
            Ok(())
        } else {
            Err(format!("QMP drive-backup completed without output file for {dev_id}"))
        };
    }

    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(600);
    let mut idle_ticks = 0u32;
    while tokio::time::Instant::now() < deadline {
        line.clear();
        let rem = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(rem.min(std::time::Duration::from_millis(500)), reader.read_line(&mut line)).await {
            Ok(Ok(0)) => return Err("QMP connection closed while running drive-backup".into()),
            Ok(Ok(_)) => {
                idle_ticks = 0;
                if line.contains("BLOCK_JOB_COMPLETED") {
                    return if dst_path.exists() {
                        Ok(())
                    } else {
                        Err(format!("QMP drive-backup completed without output file for {dev_id}"))
                    };
                }
                if line.contains("BLOCK_JOB_ERROR") || line.contains("BLOCK_JOB_CANCELLED") {
                    return Err(format!("QMP drive-backup aborted for {dev_id}: {}", line.trim()));
                }
                continue;
            }
            Ok(Err(e)) => return Err(format!("QMP read failed: {e}")),
            Err(_) => {
                idle_ticks += 1;
            }
        }
        if idle_ticks < 4 {
            continue;
        }
        idle_ticks = 0;
        reader
            .get_mut()
            .write_all(b"{\"execute\":\"query-block-jobs\"}\n")
            .await
            .map_err(|e| format!("QMP query-block-jobs failed: {e}"))?;
        let _ = reader.get_mut().flush().await;
        let ret = crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await?;
        if let Some(arr) = ret.as_array() {
            let active = arr.iter().any(|j| j.get("device").and_then(|d| d.as_str()) == Some(dev_id));
            if !active {
                return if dst_path.exists() {
                    Ok(())
                } else {
                    Err(format!("QMP drive-backup ended without output file for {dev_id}"))
                };
            }
        }
    }
    let cancel = serde_json::json!({ "execute": "block-job-cancel", "arguments": { "device": dev_id } });
    let _ = reader.get_mut().write_all(format!("{cancel}\n").as_bytes()).await;
    let _ = reader.get_mut().flush().await;
    Err(format!("QMP drive-backup timed out on {dev_id}"))
    }
}

pub async fn create_vm_backup_opts(
    id: u32,
    target_storage: Option<&str>,
    compression: &str,
    mode: &str,
) -> Result<String, String> {
    ensure_dirs()?;
    let bdir = backups_dir_for(target_storage);
    fs::create_dir_all(&bdir).map_err(|e| e.to_string())?;
    let cfg_path = vm_config_path(id);
    let vm_cfg = get_vm_config(id)?;
    let disk = if !vm_cfg.volume_uri.is_empty() {
        PathBuf::from(&vm_cfg.volume_uri)
    } else {
        vm_disk_path_for(id, &vm_cfg.storage)
    };
    if !cfg_path.exists() {
        return Err(format!("VM {id} config not found"));
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (flag, ext) = if compression == "gzip" { ("-z", "tar.gz") } else { ("--zstd", "tar.zst") };
    let archive_name = format!("cero-backup-vm-{id}-{ts}.{ext}");
    let archive_path = bdir.join(&archive_name);

    let was_running = crate::kvm::list_vms()
        .ok()
        .and_then(|l| l.into_iter().find(|v| v.config.id == id))
        .map(|v| v.status == "running")
        .unwrap_or(false);

    if was_running && mode == "stop" {
        let _ = crate::kvm::qmp_shutdown(id).await;
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        let _ = crate::kvm::stop_vm(id, false);
    } else if was_running && mode == "suspend" {
        let _ = crate::kvm::qmp_simple_action(id, "pause").await;
    }

    let stage = PathBuf::from(format!("/var/tmp/cero-bak-vm-{id}-{ts}"));
    let _ = fs::create_dir_all(stage.join("vms"));
    let _ = fs::create_dir_all(stage.join("images"));
    let _ = fs::copy(&cfg_path, stage.join(format!("vms/{id}.json")));
    let staged_qcow2 = stage.join(format!("images/vm-{id}.qcow2"));

    let mut extra_targets: Vec<(usize, PathBuf, PathBuf)> = Vec::new();
    for (z_idx, _) in vm_cfg.extra_disks.iter().enumerate() {
        let d_idx = z_idx + 1;
        if vm_cfg.extra_disk_meta.get(z_idx).map(|m| !m.backup).unwrap_or(false) {
            continue;
        }
        let meta = vm_cfg.extra_disk_meta.get(z_idx);
        let src_extra = if let Some(uri) = meta.map(|m| m.volume_uri.trim()).filter(|s| !s.is_empty()) {
            PathBuf::from(uri)
        } else {
            let (st, _) = crate::kvm::extra_disk_storage_and_bus(&vm_cfg, z_idx);
            crate::kvm::vm_extra_disk_path_for(id, d_idx, &st)
        };
        if src_extra.exists() {
            extra_targets.push((d_idx, src_extra, stage.join(format!("images/vm-{id}-disk-{d_idx}.qcow2"))));
        }
    }

    // Live point-in-time QMP drive-backup when VM is running in snapshot mode (single quiesce across primary + extra disks)
    let mut used_qmp_backup = false;
    if was_running && mode == "snapshot" {
        let frozen = qga_fsfreeze(id, true).await;
        let dev_id = match vm_cfg.disk_bus.as_str() {
            "scsi" => "drive-scsi0",
            "sata" => "drive-sata0",
            _ => "drive-virtio0",
        };
        let qmp_res = qmp_run_drive_backup(id, dev_id, &staged_qcow2).await;
        let mut extra_res: Result<(), String> = Ok(());
        if qmp_res.is_ok() {
            for (d_idx, _, staged_extra) in &extra_targets {
                let extra_dev = format!("drive-extra{d_idx}");
                if let Err(e) = qmp_run_drive_backup(id, &extra_dev, staged_extra).await {
                    extra_res = Err(format!("Live QMP backup failed on extra disk {d_idx}: {e}"));
                    break;
                }
            }
        }
        if frozen {
            let _ = qga_fsfreeze(id, false).await;
        }
        qmp_res?;
        extra_res?;
        used_qmp_backup = true;
    }

    if !used_qmp_backup {
        if disk.exists() {
            let conv = tokio::process::Command::new("qemu-img")
                .args([
                    "convert",
                    "-O",
                    "qcow2",
                    &disk.to_string_lossy(),
                    &staged_qcow2.to_string_lossy(),
                ])
                .output()
                .await
                .map_err(|e| format!("qemu-img convert primary failed: {e}"))?;
            if !conv.status.success() {
                let _ = fs::remove_dir_all(&stage);
                return Err(String::from_utf8_lossy(&conv.stderr).trim().to_string());
            }
        }
        for (d_idx, src_extra, staged_extra) in &extra_targets {
            let conv = tokio::process::Command::new("qemu-img")
                .args([
                    "convert", "-O", "qcow2",
                    &src_extra.to_string_lossy(),
                    &staged_extra.to_string_lossy(),
                ])
                .output()
                .await
                .map_err(|e| format!("qemu-img convert extra disk {d_idx} failed: {e}"))?;
            if !conv.status.success() {
                let _ = fs::remove_dir_all(&stage);
                return Err(format!("Backup conversion failed on extra disk {d_idx}: {}", String::from_utf8_lossy(&conv.stderr).trim()));
            }
        }
    }

    let mut tar_members = vec![
        format!("vms/{id}.json"),
        format!("images/vm-{id}.qcow2"),
    ];
    let efivars_q = crate::kvm::vm_efivars_path(id);
    let efivars_raw = crate::kvm::vm_efivars_legacy_path(id);
    if efivars_q.is_file() {
        let member = format!("vms/vm-{id}-efivars.qcow2");
        if fs::copy(&efivars_q, stage.join(&member)).is_ok() {
            tar_members.push(member);
        }
    } else if efivars_raw.is_file() {
        let member = format!("vms/vm-{id}-efivars.fd");
        if fs::copy(&efivars_raw, stage.join(&member)).is_ok() {
            tar_members.push(member);
        }
    }
    for (d_idx, _, staged_extra) in &extra_targets {
        if staged_extra.exists() {
            tar_members.push(format!("images/vm-{id}-disk-{d_idx}.qcow2"));
        }
    }

    if was_running && mode == "suspend" {
        let _ = crate::kvm::qmp_simple_action(id, "resume").await;
    } else if was_running && mode == "stop" {
        let _ = crate::kvm::start_vm(id);
    }

    let archive_s = archive_path.to_string_lossy().to_string();
    let stage_s = stage.to_string_lossy().to_string();
    let mut tar_args: Vec<&str> = vec![flag, "-cf", archive_s.as_str(), "-C", stage_s.as_str()];
    for m in &tar_members {
        tar_args.push(m.as_str());
    }
    let out = tokio::process::Command::new("tar")
        .args(&tar_args)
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
    create_ct_backup_in(name, None, "zstd").await
}

pub async fn create_ct_backup_in(
    name: &str,
    target_storage: Option<&str>,
    compression: &str,
) -> Result<String, String> {
    create_ct_backup_opts(name, target_storage, compression, "snapshot").await
}

pub async fn create_ct_backup_opts(
    name: &str,
    target_storage: Option<&str>,
    compression: &str,
    mode: &str,
) -> Result<String, String> {
    let clean = crate::kvm::sanitize_tag(name)?;
    ensure_dirs()?;
    let bdir = backups_dir_for(target_storage);
    fs::create_dir_all(&bdir).map_err(|e| e.to_string())?;
    let ct_dir = format!("/var/lib/lxc/{clean}");
    let cfg_path = format!("{ct_dir}/config");
    if !Path::new(&cfg_path).exists() {
        return Err(format!("Container {clean} not found"));
    }
    let lxc_cfg = fs::read_to_string(&cfg_path).unwrap_or_default();
    let mut rootfs_path = format!("{ct_dir}/rootfs");
    let mut mem_mb = 512u64;
    let mut swap_mb = 0u64;
    let mut cores = 1u32;
    let mut bridge = "vmbr0".to_string();
    let mut ip4 = String::new();
    let mut gw4 = String::new();
    let mut ip6 = String::new();
    let mut gw6 = String::new();
    let mut hwaddr = String::new();
    let mut arch = "amd64".to_string();
    let mut onboot = false;
    let mut nesting = false;
    let mut unpriv = false;
    let mut protection = false;
    let mut ctid_opt: Option<u32> = None;
    let mut tags = String::new();
    let mut dns = String::new();
    let mut searchdomain = String::new();
    let mut startup_order = String::new();
    let mut vlan = String::new();
    let mut rate = String::new();
    let mut raw_mps: Vec<(String, String)> = Vec::new();
    for l in lxc_cfg.lines() {
        let t = l.trim();
        if t == "# cero-protection: 1" {
            protection = true;
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-ctid:") {
            ctid_opt = rest.trim().parse::<u32>().ok();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-tags:") {
            tags = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-dns:") {
            dns = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-searchdomain:") {
            searchdomain = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-order:") {
            startup_order = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-vlan:") {
            vlan = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-rate:") {
            rate = rest.trim().to_string();
            continue;
        }
        if let Some((k, v)) = t.split_once('=') {
            let k = k.trim();
            let v = v.trim();
            match k {
                "lxc.rootfs.path" => {
                    rootfs_path = v.strip_prefix("dir:").or_else(|| v.strip_prefix("loop:")).unwrap_or(v).to_string();
                }
                "lxc.cgroup2.memory.max" => mem_mb = v.trim_end_matches('M').parse().unwrap_or(512),
                "lxc.cgroup2.memory.swap.max" => swap_mb = v.trim_end_matches('M').parse().unwrap_or(0),
                "lxc.cgroup2.cpu.max" => {
                    if let Some(q) = v.split_whitespace().next().and_then(|s| s.parse::<u32>().ok()) {
                        cores = (q / 100_000).max(1);
                    }
                }
                "lxc.net.0.link" => bridge = v.to_string(),
                "lxc.net.0.ipv4.address" => ip4 = v.to_string(),
                "lxc.net.0.ipv4.gateway" => gw4 = v.to_string(),
                "lxc.net.0.ipv6.address" => ip6 = v.to_string(),
                "lxc.net.0.ipv6.gateway" => gw6 = v.to_string(),
                "lxc.net.0.hwaddr" => hwaddr = v.to_string(),
                "lxc.arch" => arch = v.to_string(),
                "lxc.start.auto" => onboot = v == "1",
                "lxc.apparmor.allow_nesting" => nesting = v == "1",
                "lxc.idmap" => unpriv = true,
                "lxc.mount.entry" => {
                    let cols: Vec<&str> = v.split_whitespace().collect();
                    if cols.len() >= 2 && cols[0].starts_with('/') && cols[0].ends_with(".raw") {
                        raw_mps.push((cols[0].to_string(), cols[1].trim_start_matches('/').to_string()));
                    }
                }
                _ => {}
            }
        }
    }

    let disk_gb = if rootfs_path.ends_with(".raw") {
        fs::metadata(&rootfs_path).map(|m| (m.len() / (1024 * 1024 * 1024)).max(1)).unwrap_or(8)
    } else {
        8
    };
    let mut net0 = format!("name=eth0,bridge={bridge}");
    if !ip4.is_empty() {
        net0.push_str(&format!(",ip={ip4}"));
        if !gw4.is_empty() {
            net0.push_str(&format!(",gw={gw4}"));
        }
    } else {
        net0.push_str(",ip=dhcp");
    }
    if !ip6.is_empty() {
        net0.push_str(&format!(",ip6={ip6}"));
        if !gw6.is_empty() {
            net0.push_str(&format!(",gw6={gw6}"));
        }
    }
    if !hwaddr.is_empty() {
        net0.push_str(&format!(",hwaddr={hwaddr}"));
    }
    if !vlan.is_empty() {
        net0.push_str(&format!(",tag={vlan}"));
    }
    if !rate.is_empty() {
        net0.push_str(&format!(",rate={rate}"));
    }
    let (_, f_keyctl, f_fuse, _, extra_nics) = crate::lxc::read_ct_extended_meta(&clean);
    let mut feats = Vec::new();
    if nesting { feats.push("nesting=1"); }
    if f_keyctl { feats.push("keyctl=1"); }
    if f_fuse { feats.push("fuse=1"); }
    let features_line = if feats.is_empty() {
        String::new()
    } else {
        format!("features: {}\n", feats.join(","))
    };
    let mut pct_conf = format!(
        "arch: {arch}\ncores: {cores}\nhostname: {clean}\nmemory: {mem_mb}\nswap: {swap_mb}\nonboot: {}\nrootfs: local:ct-{clean}.raw,size={disk_gb}G\nnet0: {net0}\n{}{}{}{}{}{}",
        if onboot { 1 } else { 0 },
        features_line,
        if unpriv { "unprivileged: 1\n" } else { "" },
        if protection { "protection: 1\n" } else { "" },
        if !tags.is_empty() { format!("tags: {tags}\n") } else { String::new() },
        if !dns.is_empty() { format!("nameserver: {dns}\n") } else { String::new() },
        if let Some(cid) = ctid_opt { format!("# cero-ctid: {cid}\n") } else { String::new() }
    );
    if !searchdomain.is_empty() {
        pct_conf.push_str(&format!("searchdomain: {searchdomain}\n"));
    }
    if !startup_order.is_empty() {
        pct_conf.push_str(&format!("startup: order={startup_order}\n"));
    }
    for nic in extra_nics {
        let cols: Vec<&str> = nic.split('|').collect();
        if cols.len() >= 7 {
            let mut s = format!("name={},bridge={}", cols[1], cols[2]);
            if !cols[3].is_empty() { s.push_str(&format!(",ip={}", cols[3])); }
            if !cols[4].is_empty() { s.push_str(&format!(",gw={}", cols[4])); }
            if !cols[5].is_empty() { s.push_str(&format!(",tag={}", cols[5])); }
            if !cols[6].is_empty() { s.push_str(&format!(",hwaddr={}", cols[6])); }
            pct_conf.push_str(&format!("{}: {s}\n", cols[0]));
        }
    }
    for (i, (mp_src, mp_rel)) in raw_mps.iter().enumerate() {
        let mgb = fs::metadata(mp_src).map(|m| (m.len() / (1024 * 1024 * 1024)).max(1)).unwrap_or(8);
        pct_conf.push_str(&format!("mp{i}: local:ct-{clean}-mp{i}.raw,mp=/{mp_rel},size={mgb}G\n"));
    }

    let ts = now_secs();
    let (flag, ext) = if compression == "gzip" { ("-z", "tar.gz") } else { ("--zstd", "tar.zst") };
    // Proxmox-compatible vzdump-lxc archive format (includes .raw disk contents + mpN + etc/vzdump/pct.conf)
    let archive_name = format!("vzdump-lxc-{clean}-{ts}.{ext}");
    let archive_path = bdir.join(&archive_name);

    let meta_stage = PathBuf::from(format!("/var/tmp/cero-ctbak-meta-{clean}-{ts}"));
    let _ = fs::create_dir_all(meta_stage.join("etc/vzdump"));
    let _ = fs::write(meta_stage.join("etc/vzdump/pct.conf"), pct_conf);

    let mut tmp_mnt: Option<PathBuf> = None;
    let pid_opt = tokio::process::Command::new("lxc-info")
        .args(["-n", &clean, "-pH"])
        .output()
        .await
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u32>().ok())
        .filter(|p| *p > 1 && Path::new(&format!("/proc/{p}/root")).exists());
    let running_ct = pid_opt.is_some();
    let mut mounted_mps: Vec<PathBuf> = Vec::new();
    let src_root = if let Some(pid) = pid_opt {
        PathBuf::from(format!("/proc/{pid}/root"))
    } else if rootfs_path.ends_with(".raw") {
        let mnt = PathBuf::from(format!("/var/tmp/cero-ctbak-mnt-{clean}-{ts}"));
        let _ = fs::create_dir_all(&mnt);
        let mnt_str = mnt.to_string_lossy().to_string();
        let st = tokio::process::Command::new("mount")
            .args(["-o", "loop,ro", rootfs_path.as_str(), mnt_str.as_str()])
            .status()
            .await
            .map_err(|e| format!("mount raw for backup failed: {e}"))?;
        if !st.success() {
            let _ = fs::remove_dir_all(&meta_stage);
            let _ = fs::remove_dir(&mnt);
            return Err(format!("Failed mounting {rootfs_path} read-only for CT backup"));
        }
        for (mp_src, mp_rel) in &raw_mps {
            let mp_mnt = mnt.join(mp_rel);
            if mp_mnt.is_dir() && Path::new(mp_src).is_file() {
                if tokio::process::Command::new("mount")
                    .args(["-o", "loop,ro", mp_src.as_str(), &mp_mnt.to_string_lossy()])
                    .status()
                    .await
                    .map(|s| s.success())
                    .unwrap_or(false)
                {
                    mounted_mps.push(mp_mnt);
                }
            }
        }
        tmp_mnt = Some(mnt.clone());
        mnt
    } else {
        PathBuf::from(&rootfs_path)
    };

    let archive_str = archive_path.to_string_lossy().to_string();
    let meta_str = meta_stage.to_string_lossy().to_string();
    let root_str = src_root.to_string_lossy().to_string();
    let mut t_args: Vec<&str> = vec!["--numeric-owner"];
    if mounted_mps.is_empty() {
        t_args.push("--one-file-system");
    }
    if running_ct {
        t_args.extend(["--exclude=./proc/*", "--exclude=./sys/*", "--exclude=./dev/*", "--exclude=./run/*"]);
    }
    t_args.extend([
        flag, "-cf", archive_str.as_str(),
        "-C", meta_str.as_str(), "./etc/vzdump/pct.conf",
        "-C", root_str.as_str(), ".",
    ]);
    let suspended = running_ct && mode == "suspend";
    if suspended {
        let _ = tokio::process::Command::new("lxc-freeze").args(["-n", &clean]).status().await;
    }
    let out = tokio::process::Command::new("tar")
        .args(&t_args)
        .output()
        .await;
    if suspended {
        let _ = tokio::process::Command::new("lxc-unfreeze").args(["-n", &clean]).status().await;
    }
    let out = out.map_err(|e| format!("tar ct backup failed: {e}"))?;

    for mp in mounted_mps.into_iter().rev() {
        let _ = tokio::process::Command::new("umount").arg(&mp).status().await;
    }
    if let Some(mnt) = tmp_mnt {
        let _ = tokio::process::Command::new("umount").arg(&mnt).status().await;
        let _ = fs::remove_dir(&mnt);
    }
    let _ = fs::remove_dir_all(&meta_stage);

    if !out.status.success() && out.status.code() != Some(1) {
        let _ = fs::remove_file(&archive_path);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    if out.status.code() == Some(1) {
        eprintln!("Warning: tar exited with code 1 (files changed during live CT backup '{}')", clean);
    }
    Ok(archive_name)
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct RestoreOptions {
    pub target_storage: Option<String>,
    pub target_id: Option<u32>,
    pub target_name: Option<String>,
    pub bridge: Option<String>,
    #[serde(default)]
    pub disk_gb: Option<u64>,
    #[serde(default)]
    pub force: Option<bool>,
}

pub async fn restore_backup(name: &str) -> Result<String, String> {
    restore_backup_in(None, name).await
}

pub async fn restore_backup_in(storage: Option<&str>, name: &str) -> Result<String, String> {
    restore_backup_opts(storage, name, RestoreOptions::default()).await
}

pub async fn restore_backup_opts(
    storage: Option<&str>,
    name: &str,
    opts: RestoreOptions,
) -> Result<String, String> {
    restore_backup_opts_ext(storage, name, opts).await.map(|(msg, _)| msg)
}

pub async fn restore_backup_opts_ext(
    storage: Option<&str>,
    name: &str,
    opts: RestoreOptions,
) -> Result<(String, Option<u32>), String> {
    let clean = sanitize_filename(name)?;
    let archive_path = backups_dir_for(storage).join(&clean);
    if !archive_path.exists() {
        return Err(format!("Backup {clean} not found"));
    }

    if clean.ends_with(".enc") {
        let cfg = get_remote_backup_config();
        let pass = cfg.encryption_key;
        if pass.trim().is_empty() {
            return Err("Encrypted backup requires Backup Encryption Key configured under Datacenter -> Backup".into());
        }
        let stem_base = clean.trim_end_matches(".enc");
        let tmp_dec = PathBuf::from(format!("/var/tmp/cero-dec-{}-{}.tmp", now_secs(), std::process::id()));
        let out = tokio::process::Command::new("openssl")
            .env("CERO_BAK_KEY", pass.trim())
            .args([
                "enc", "-d", "-aes-256-cbc", "-pbkdf2",
                "-in", &archive_path.to_string_lossy(),
                "-out", &tmp_dec.to_string_lossy(),
                "-pass", "env:CERO_BAK_KEY",
            ])
            .output()
            .await
            .map_err(|e| format!("openssl decrypt failed: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_file(&tmp_dec);
            return Err("Backup decryption failed (wrong encryption key?)".into());
        }
        let res = restore_backup_from_path(&tmp_dec, stem_base, opts).await;
        let _ = fs::remove_file(&tmp_dec);
        return res;
    }

    restore_backup_from_path(&archive_path, &clean, opts).await
}

async fn restore_backup_from_path(
    archive_path_ref: &Path,
    logical_name: &str,
    opts: RestoreOptions,
) -> Result<(String, Option<u32>), String> {
    let archive_path = archive_path_ref.to_path_buf();
    let clean = logical_name.to_string();

    if clean.ends_with(".vma") || clean.ends_with(".vma.zst") || clean.ends_with(".vma.gz") || clean.ends_with(".vma.lzo") {
        let msg = restore_proxmox_vma(&archive_path, &clean, opts.target_id).await?;
        let mut restored_id = opts.target_id;
        // Apply post-restore overrides if requested
        let target_vm = if let Some(tid) = opts.target_id {
            get_vm_config(tid).ok()
        } else {
            list_vms().ok().and_then(|mut l| l.pop()).map(|v| v.config)
        };
        if let Some(mut cfg) = target_vm {
            restored_id = Some(cfg.id);
            if let Some(n) = opts.target_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                cfg.name = n.to_string();
            }
            if let Some(br) = opts.bridge.as_deref().and_then(|b| crate::kvm::sanitize_tag(b).ok()) {
                cfg.bridge = br;
            }
            let _ = fs::write(vm_config_path(cfg.id), serde_json::to_string_pretty(&cfg).unwrap_or_default());
            if let Some(dst_st) = opts.target_storage.as_deref().filter(|s| !s.is_empty() && *s != "local") {
                let _ = crate::kvm::move_vm_disk(cfg.id, dst_st);
            }
        }
        return Ok((msg, restored_id));
    }

    let zflag = if clean.ends_with(".gz") { "-z" } else { "--zstd" };
    if clean.starts_with("cero-backup-vm-") {
        let ts = now_secs();
        let stage = PathBuf::from(format!("/var/tmp/cero-vmrest-{ts}"));
        fs::create_dir_all(&stage).map_err(|e| format!("mkdir stage failed: {e}"))?;
        let out = tokio::process::Command::new("tar")
            .args([zflag, "-xf", &archive_path.to_string_lossy(), "-C", &stage.to_string_lossy()])
            .output()
            .await
            .map_err(|e| format!("tar restore failed: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&stage);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let mut cfg_opt: Option<crate::kvm::VmConfig> = None;
        if let Ok(entries) = fs::read_dir(stage.join("vms")) {
            for e in entries.flatten() {
                let p = e.path();
                if p.extension().and_then(|s| s.to_str()) == Some("json") {
                    if let Ok(raw) = fs::read_to_string(&p) {
                        if let Ok(c) = serde_json::from_str::<crate::kvm::VmConfig>(&raw) {
                            cfg_opt = Some(c);
                            break;
                        }
                    }
                }
            }
        }
        let Some(mut cfg) = cfg_opt else {
            let _ = fs::remove_dir_all(&stage);
            return Err(format!("No VM config found in {clean}"));
        };
        let orig_id = cfg.id;
        let new_id = opts.target_id.unwrap_or(orig_id);
        if crate::kvm::read_running_pid(new_id).is_some() {
            let _ = fs::remove_dir_all(&stage);
            return Err(format!("Stop running VM {new_id} before restoring over it"));
        }
        if !opts.force.unwrap_or(false) {
            if let Some(owner) = crate::kvm::guest_id_in_use(new_id) {
                let _ = fs::remove_dir_all(&stage);
                return Err(format!("Target VM ID {new_id} is already used by {owner} (enable force overwrite or choose another ID)"));
            }
        }
        if let Some(n) = opts.target_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            cfg.name = n.to_string();
        }
        if let Some(br) = opts.bridge.as_deref().and_then(|b| crate::kvm::sanitize_tag(b).ok()) {
            cfg.bridge = br;
        }
        let dst_storage = opts
            .target_storage
            .as_deref()
            .and_then(|s| crate::kvm::sanitize_tag(s).ok())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| if cfg.storage.is_empty() { "local".into() } else { cfg.storage.clone() });
        cfg.id = new_id;
        cfg.storage = dst_storage.clone();
        cfg.vnc_port = 5900 + ((new_id % 900) as u16);

        let src_primary = stage.join(format!("images/vm-{orig_id}.qcow2"));
        let dst_primary = vm_disk_path_for(new_id, &dst_storage);
        if let Some(par) = dst_primary.parent() {
            let _ = fs::create_dir_all(par);
        }
        if src_primary.exists() {
            if let Some(blk_uri) = crate::storage_pools::provision_block_volume(&dst_storage, &format!("vm-{new_id}-disk-0"), cfg.disk_gb.max(1))? {
                let conv = tokio::process::Command::new("qemu-img")
                    .args(["convert", "-O", "raw", &src_primary.to_string_lossy(), &blk_uri])
                    .output()
                    .await
                    .map_err(|e| format!("restore primary block volume failed: {e}"))?;
                if !conv.status.success() {
                    crate::storage_pools::destroy_block_volume(&blk_uri);
                    let _ = fs::remove_dir_all(&stage);
                    return Err(String::from_utf8_lossy(&conv.stderr).trim().to_string());
                }
                cfg.volume_uri = blk_uri;
            } else {
                cfg.volume_uri.clear();
                if fs::rename(&src_primary, &dst_primary).is_err() {
                    fs::copy(&src_primary, &dst_primary).map_err(|e| format!("copy primary disk failed: {e}"))?;
                }
            }
        }
        for (z_idx, sz_gb) in cfg.extra_disks.clone().into_iter().enumerate() {
            let d_idx = z_idx + 1;
            let src_ext = stage.join(format!("images/vm-{orig_id}-disk-{d_idx}.qcow2"));
            if src_ext.exists() {
                if let Some(blk_uri) = crate::storage_pools::provision_block_volume(&dst_storage, &format!("vm-{new_id}-disk-{d_idx}"), sz_gb.max(1))? {
                    let conv = tokio::process::Command::new("qemu-img")
                        .args(["convert", "-O", "raw", &src_ext.to_string_lossy(), &blk_uri])
                        .output()
                        .await
                        .map_err(|e| format!("restore extra block volume failed: {e}"))?;
                    if conv.status.success() {
                        if let Some(m) = cfg.extra_disk_meta.get_mut(z_idx) {
                            m.volume_uri = blk_uri;
                        }
                    } else {
                        crate::storage_pools::destroy_block_volume(&blk_uri);
                    }
                } else {
                    let dst_ext = crate::kvm::vm_extra_disk_path_for(new_id, d_idx, &dst_storage);
                    if let Some(par) = dst_ext.parent() {
                        let _ = fs::create_dir_all(par);
                    }
                    if fs::rename(&src_ext, &dst_ext).is_err() {
                        let _ = fs::copy(&src_ext, &dst_ext);
                    }
                    if let Some(m) = cfg.extra_disk_meta.get_mut(z_idx) {
                        m.volume_uri.clear();
                    }
                }
            }
            if let Some(m) = cfg.extra_disk_meta.get_mut(z_idx) {
                m.storage = dst_storage.clone();
            }
        }
        let src_efi_q = stage.join(format!("vms/vm-{orig_id}-efivars.qcow2"));
        let src_efi_raw = stage.join(format!("vms/vm-{orig_id}-efivars.fd"));
        if src_efi_q.is_file() {
            let _ = fs::copy(&src_efi_q, crate::kvm::vm_efivars_path(new_id));
        } else if src_efi_raw.is_file() {
            let _ = fs::copy(&src_efi_raw, crate::kvm::vm_efivars_legacy_path(new_id));
        }
        let _ = fs::remove_dir_all(&stage);
        fs::write(vm_config_path(new_id), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        return Ok((format!("Restored VM {new_id} ('{}') from {clean}", cfg.name), Some(new_id)));
    }

    if clean.starts_with("cero-backup-ct-") {
        let _ = fs::create_dir_all("/var/lib/lxc");
        let out = tokio::process::Command::new("tar")
            .args(["--numeric-owner", zflag, "-xf", &archive_path.to_string_lossy(), "-C", "/var/lib/lxc"])
            .output()
            .await
            .map_err(|e| format!("tar ct restore failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        return Ok((format!("Restored LXC backup {clean}"), opts.target_id));
    }

    // Proxmox vzdump-lxc-*.tar.{zst,gz,xz} or generic LXC rootfs archive
    let ct_name = opts
        .target_name
        .as_deref()
        .and_then(|n| crate::kvm::sanitize_tag(n).ok())
        .unwrap_or_else(|| derive_vzdump_ct_name(&clean));
    let ct_dir = PathBuf::from("/var/lib/lxc").join(&ct_name);
    let rootfs_dir = ct_dir.join("rootfs");
    if ct_dir.exists() {
        return Err(format!("Container '{ct_name}' already exists; destroy it first or specify a new Target Name"));
    }
    fs::create_dir_all(&ct_dir).map_err(|e| format!("mkdir ct dir failed: {e}"))?;

    // Peek Proxmox pct.conf early (usually first tar member) so we can extract directly into a sized .raw disk
    let peek_pct = peek_vzdump_pct_conf(&archive_path).await;
    let pct_size_gb = peek_pct.as_deref().and_then(parse_pct_rootfs_gb);
    let target_gb = opts.disk_gb.filter(|g| *g >= 1).or(pct_size_gb);

    let images_dir = crate::storage_pools::pool_root(opts.target_storage.as_deref()).join("images");
    let _ = fs::create_dir_all(&images_dir);
    let raw_img = images_dir.join(format!("ct-{ct_name}.raw"));
    let raw_str = raw_img.to_string_lossy().to_string();
    let tmp_mnt = PathBuf::from(format!("/tmp/cero-restore-mnt-{ct_name}-{}", now_secs()));
    let tmp_mnt_str = tmp_mnt.to_string_lossy().to_string();

    // Try extracting directly into a sized sparse ext4 .raw loop image (falls back cleanly to dir rootfs)
    let mut used_raw = false;
    let mut final_disk_gb: Option<u64> = None;
    let target_extract_dir = if let Some(sz_gb) = target_gb {
        let alloc_gb = sz_gb.clamp(1, 4096);
        let _ = fs::create_dir_all(&tmp_mnt);
        let _ = tokio::process::Command::new("modprobe").arg("loop").status().await;
        let ok_img = tokio::process::Command::new("truncate")
            .args(["-s", &format!("{alloc_gb}G"), raw_str.as_str()])
            .status()
            .await
            .map(|s| s.success())
            .unwrap_or(false)
            && tokio::process::Command::new("mkfs.ext4")
                .args(["-q", "-F", "-m", "1", raw_str.as_str()])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false)
            && tokio::process::Command::new("mount")
                .args(["-o", "loop", raw_str.as_str(), tmp_mnt_str.as_str()])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
        if ok_img {
            used_raw = true;
            final_disk_gb = Some(alloc_gb);
            tmp_mnt.clone()
        } else {
            let _ = fs::remove_file(&raw_img);
            let _ = fs::remove_dir(&tmp_mnt);
            fs::create_dir_all(&rootfs_dir).map_err(|e| format!("mkdir rootfs failed: {e}"))?;
            rootfs_dir.clone()
        }
    } else {
        fs::create_dir_all(&rootfs_dir).map_err(|e| format!("mkdir rootfs failed: {e}"))?;
        rootfs_dir.clone()
    };

    let out = tokio::process::Command::new("tar")
        .args([
            "--numeric-owner",
            "-xaf",
            &archive_path.to_string_lossy(),
            "-C",
            &target_extract_dir.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("tar vzdump restore failed: {e}"))?;

    if !out.status.success() {
        if used_raw {
            let _ = tokio::process::Command::new("umount").arg(&tmp_mnt).status().await;
            let _ = fs::remove_dir(&tmp_mnt);
            let _ = fs::remove_file(&raw_img);
        }
        let _ = fs::remove_dir_all(&ct_dir);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let pct_conf_path = target_extract_dir.join("etc/vzdump/pct.conf");
    let pct_raw = fs::read_to_string(&pct_conf_path)
        .ok()
        .or(peek_pct)
        .unwrap_or_default();
    let _ = fs::remove_dir_all(target_extract_dir.join("etc/vzdump"));

    // Shift rootfs UIDs by +100000 only if not already unprivileged-shifted (< 100000)
    let is_unpriv_pct = pct_raw.lines().any(|l| {
        let t = l.trim();
        t == "unprivileged: 1" || t.starts_with("lxc.idmap")
    });
    if is_unpriv_pct {
        #[cfg(unix)]
        let needs_shift = {
            use std::os::unix::fs::MetadataExt;
            let probe = if target_extract_dir.join("etc").exists() {
                target_extract_dir.join("etc")
            } else {
                target_extract_dir.clone()
            };
            fs::metadata(&probe).map(|m| m.uid() < 100_000).unwrap_or(true)
        };
        #[cfg(not(unix))]
        let needs_shift = true;
        if needs_shift {
            crate::lxc::shift_dir_uids(&target_extract_dir, 100_000);
        }
    }

    // Extract pct.conf mp0..mp7 directories into separate allocated .raw loop volumes before packing rootfs
    let mut restored_mp_lines: Vec<String> = Vec::new();
    for line in pct_raw.lines() {
        let t = line.trim();
        for idx in 0..8usize {
            let key = format!("mp{idx}:");
            if let Some(rest) = t.strip_prefix(&key) {
                let mut mp_rel = String::new();
                let mut mp_gb = 8u64;
                for kv in rest.split(',') {
                    let kv = kv.trim();
                    if let Some(m) = kv.strip_prefix("mp=") {
                        mp_rel = m.trim().trim_start_matches('/').to_string();
                    } else if let Some(sz) = kv.strip_prefix("size=") {
                        if let Some(n) = sz.trim().strip_suffix('G').and_then(|s| s.parse::<u64>().ok()) {
                            mp_gb = n.clamp(1, 4096);
                        }
                    }
                }
                if !mp_rel.is_empty() && !mp_rel.contains("..") {
                    let mp_src_dir = target_extract_dir.join(&mp_rel);
                    let mp_raw = images_dir.join(format!("ct-{ct_name}-mp{idx}.raw"));
                    if mp_src_dir.is_dir() && matches!(pack_dir_into_raw(&mp_src_dir, &mp_raw, mp_gb), Ok(true)) {
                        let _ = fs::create_dir_all(&mp_src_dir);
                        restored_mp_lines.push(format!("lxc.mount.entry = {} {mp_rel} ext4 loop,create=dir 0 0", mp_raw.display()));
                    }
                }
            }
        }
    }

    // Always pack directory rootfs into an isolated .raw ext4 loop disk so df -h and quota match CT disk size
    if !used_raw {
        let requested_gb = opts
            .disk_gb
            .filter(|g| *g >= 1)
            .or_else(|| parse_pct_rootfs_gb(&pct_raw));
        let src_clone = rootfs_dir.clone();
        let raw_clone = raw_img.clone();
        let packed_gb = tokio::task::spawn_blocking(move || {
            let rootfs_str = src_clone.to_string_lossy().to_string();
            let used_kb = std::process::Command::new("du")
                .args(["-skx", rootfs_str.as_str()])
                .output()
                .ok()
                .and_then(|o| {
                    String::from_utf8_lossy(&o.stdout)
                        .split_whitespace()
                        .next()?
                        .parse::<u64>()
                        .ok()
                })
                .unwrap_or(1_048_576);
            let min_fit_gb = used_kb.div_ceil(1_048_576).saturating_add(1);
            let auto_gb = requested_gb
                .map(|g| g.max(min_fit_gb))
                .unwrap_or_else(|| used_kb.div_ceil(1_048_576).saturating_add(4).max(8))
                .clamp(1, 4096);
            if matches!(pack_dir_into_raw(&src_clone, &raw_clone, auto_gb), Ok(true)) {
                Some(auto_gb)
            } else {
                None
            }
        })
        .await
        .ok()
        .flatten();
        if let Some(gb) = packed_gb {
            used_raw = true;
            final_disk_gb = Some(gb);
        }
    } else {
        let _ = tokio::process::Command::new("umount").arg(&tmp_mnt).status().await;
        let _ = fs::remove_dir(&tmp_mnt);
    }

    let mut cfg = build_lxc_config_from_pct(&ct_name, &pct_raw);
    if used_raw {
        let lines: Vec<String> = cfg
            .lines()
            .map(|l| {
                if l.trim().starts_with("lxc.rootfs.path") {
                    format!("lxc.rootfs.path = loop:{raw_str}")
                } else {
                    l.to_string()
                }
            })
            .collect();
        cfg = format!("{}\n", lines.join("\n"));
    }
    if let Some(cid) = opts.target_id {
        let mut lines: Vec<String> = cfg
            .lines()
            .filter(|l| !l.trim().starts_with("# cero-ctid:") && !l.trim().starts_with("lxc.net.0.veth.pair"))
            .map(String::from)
            .collect();
        lines.push(format!("# cero-ctid: {cid}"));
        lines.push(format!("lxc.net.0.veth.pair = veth{cid}i0"));
        cfg = format!("{}\n", lines.join("\n"));
    }
    for ml in &restored_mp_lines {
        cfg.push_str(&format!("{ml}\n"));
    }
    if let Some(br) = opts.bridge.as_deref().and_then(|b| crate::kvm::sanitize_tag(b).ok()) {
        let mut lines: Vec<String> = cfg
            .lines()
            .filter(|l| !l.trim().starts_with("lxc.net.0.link"))
            .map(String::from)
            .collect();
        lines.push(format!("lxc.net.0.link = {br}"));
        cfg = format!("{}\n", lines.join("\n"));
    }
    let restored_ctid = cfg
        .lines()
        .find_map(|l| l.trim().strip_prefix("# cero-ctid:").and_then(|v| v.trim().parse::<u32>().ok()))
        .or(opts.target_id);
    fs::write(ct_dir.join("config"), cfg).map_err(|e| format!("write lxc config failed: {e}"))?;

    let disk_note = if used_raw {
        let gb = final_disk_gb
            .or_else(|| fs::metadata(&raw_img).ok().map(|m| (m.len() / (1024 * 1024 * 1024)).max(1)))
            .unwrap_or(8);
        format!(" (.raw {gb} GiB)")
    } else {
        String::new()
    };
    Ok((format!("Restored LXC container '{ct_name}'{disk_note} from {clean}"), restored_ctid))
}

async fn peek_vzdump_pct_conf(archive_path: &Path) -> Option<String> {
    for member in ["./etc/vzdump/pct.conf", "etc/vzdump/pct.conf"] {
        let out = tokio::process::Command::new("tar")
            .args([
                "-xaf",
                &archive_path.to_string_lossy(),
                "--occurrence=1",
                "-O",
                member,
            ])
            .output()
            .await
            .ok()?;
        if out.status.success() && !out.stdout.is_empty() {
            return Some(String::from_utf8_lossy(&out.stdout).to_string());
        }
    }
    None
}

fn pack_dir_into_raw(src_dir: &Path, raw_img: &Path, size_gb: u64) -> Result<bool, String> {
    let raw_str = raw_img.to_string_lossy().to_string();
    let src_str = src_dir.to_string_lossy().to_string();
    let tmp_mnt = format!("/tmp/cero-pack-mnt-{}", now_secs());
    let _ = fs::create_dir_all(&tmp_mnt);
    let _ = std::process::Command::new("modprobe").arg("loop").status();
    let alloc_gb = size_gb.clamp(1, 4096);
    let ok = std::process::Command::new("truncate")
        .args(["-s", &format!("{alloc_gb}G"), raw_str.as_str()])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
        && std::process::Command::new("mkfs.ext4")
            .args(["-q", "-F", "-m", "1", raw_str.as_str()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
        && std::process::Command::new("mount")
            .args(["-o", "loop", raw_str.as_str(), tmp_mnt.as_str()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
    if !ok {
        let _ = fs::remove_file(raw_img);
        let _ = fs::remove_dir(&tmp_mnt);
        return Ok(false);
    }
    let copied = crate::lxc::copy_rootfs_tree(&src_str, &tmp_mnt).is_ok();
    let _ = std::process::Command::new("umount").arg(&tmp_mnt).status();
    let _ = fs::remove_dir(&tmp_mnt);
    if copied {
        let _ = fs::remove_dir_all(src_dir);
        Ok(true)
    } else {
        let _ = fs::remove_file(raw_img);
        Ok(false)
    }
}

pub fn parse_pct_rootfs_gb(pct_conf: &str) -> Option<u64> {
    for line in pct_conf.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("rootfs:") {
            for kv in rest.split(',') {
                if let Some(sz) = kv.trim().strip_prefix("size=") {
                    let s = sz.trim();
                    if let Some(num) = s.strip_suffix('G').or_else(|| s.strip_suffix('g')) {
                        if let Ok(v) = num.parse::<f64>() {
                            if v.is_finite() && v > 0.0 {
                                return Some((v.ceil() as u64).max(1));
                            }
                        }
                    } else if let Some(num) = s.strip_suffix('T').or_else(|| s.strip_suffix('t')) {
                        if let Ok(v) = num.parse::<f64>() {
                            if v.is_finite() && v > 0.0 {
                                return Some(((v * 1024.0).ceil() as u64).max(1));
                            }
                        }
                    } else if let Some(num) = s.strip_suffix('M').or_else(|| s.strip_suffix('m')) {
                        if let Ok(v) = num.parse::<f64>() {
                            if v.is_finite() && v > 0.0 {
                                return Some(((v / 1024.0).ceil() as u64).max(1));
                            }
                        }
                    }
                }
            }
        }
    }
    None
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
    let mut net_name = "eth0".to_string();
    let mut ipv4_cidr: Option<String> = None;
    let mut ipv4_gw: Option<String> = None;
    let mut ipv6_cidr: Option<String> = None;
    let mut ipv6_gw: Option<String> = None;
    let mut hwaddr: Option<String> = None;
    let mut vlan_tag: Option<u16> = None;
    let mut rate_mbps: Option<u32> = None;
    let mut nesting = false;
    let mut keyctl = false;
    let mut fuse = false;
    let mut unprivileged = false;
    let mut protection = false;
    let mut onboot = false;
    let mut ctid_hint: Option<u32> = None;
    let mut tags_hint = String::new();
    let mut dns_hint = String::new();
    let mut searchdomain_hint = String::new();
    let mut startup_order: Option<u32> = None;
    let mut extra_nets: Vec<String> = Vec::new();

    for line in pct_conf.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("# cero-ctid:") {
            ctid_hint = rest.trim().parse::<u32>().ok();
            continue;
        }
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
                "unprivileged" => unprivileged = v == "1",
                "protection" => protection = v == "1",
                "tags" => tags_hint = v.replace(';', ","),
                "nameserver" => dns_hint = v.replace(',', " "),
                "searchdomain" => searchdomain_hint = v.to_string(),
                "startup" => {
                    if let Some(ord) = v.split(',').find_map(|p| p.trim().strip_prefix("order=")) {
                        startup_order = ord.parse::<u32>().ok();
                    }
                }
                "features" => {
                    if v.contains("nesting=1") {
                        nesting = true;
                    }
                    if v.contains("keyctl=1") {
                        keyctl = true;
                    }
                    if v.contains("fuse=1") {
                        fuse = true;
                    }
                }
                k_net if k_net.starts_with("net") && k_net.len() == 4 && k_net != "net0" => {
                    if let Ok(idx) = k_net[3..].parse::<usize>() {
                        if (1..=7).contains(&idx) {
                            let mut iface = format!("eth{idx}");
                            let mut br = "vmbr0".to_string();
                            let mut ip4 = None;
                            let mut gw4 = None;
                            let mut hw = None;
                            let mut tag_v = None;
                            for kv in v.split(',') {
                                let kv = kv.trim();
                                if let Some(b) = kv.strip_prefix("bridge=").and_then(|x| crate::kvm::sanitize_tag(x).ok()) {
                                    br = b;
                                } else if let Some(n) = kv.strip_prefix("name=").and_then(|x| crate::kvm::sanitize_tag(x).ok()) {
                                    iface = n;
                                } else if let Some(ip) = kv.strip_prefix("ip=").filter(|x| x.contains('/')) {
                                    ip4 = Some(ip.to_string());
                                } else if let Some(gw) = kv.strip_prefix("gw=").filter(|x| !x.is_empty()) {
                                    gw4 = Some(gw.to_string());
                                } else if let Some(mac) = kv.strip_prefix("hwaddr=").filter(|m| m.len() == 17) {
                                    hw = Some(mac.to_string());
                                } else if let Some(tg) = kv.strip_prefix("tag=").and_then(|x| x.parse::<u16>().ok()) {
                                    tag_v = Some(tg);
                                }
                            }
                            let veth_id = ctid_hint.unwrap_or(100);
                            extra_nets.push(format!("lxc.net.{idx}.type = veth\nlxc.net.{idx}.name = {iface}\nlxc.net.{idx}.link = {br}\nlxc.net.{idx}.flags = up\nlxc.net.{idx}.veth.pair = veth{veth_id}i{idx}"));
                            if let Some(ip) = ip4 { extra_nets.push(format!("lxc.net.{idx}.ipv4.address = {ip}")); }
                            if let Some(gw) = gw4 { extra_nets.push(format!("lxc.net.{idx}.ipv4.gateway = {gw}")); }
                            if let Some(mac) = hw { extra_nets.push(format!("lxc.net.{idx}.hwaddr = {mac}")); }
                            if let Some(tg) = tag_v { extra_nets.push(format!("# cero-net{idx}-vlan: {tg}")); }
                        }
                    }
                }
                "net0" => {
                    for kv in v.split(',') {
                        let kv = kv.trim();
                        if let Some(br) = kv.strip_prefix("bridge=") {
                            if let Ok(clean) = crate::kvm::sanitize_tag(br) {
                                bridge = clean;
                            }
                        } else if let Some(nm) = kv.strip_prefix("name=") {
                            if let Ok(clean) = crate::kvm::sanitize_tag(nm) {
                                net_name = clean;
                            }
                        } else if let Some(ip) = kv.strip_prefix("ip=") {
                            let ip = ip.trim();
                            if ip.contains('/') && ip.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '/')) {
                                ipv4_cidr = Some(ip.to_string());
                            }
                        } else if let Some(gw) = kv.strip_prefix("gw=") {
                            let gw = gw.trim();
                            if !gw.is_empty() && gw.chars().all(|c| c.is_ascii_digit() || c == '.') {
                                ipv4_gw = Some(gw.to_string());
                            }
                        } else if let Some(ip6) = kv.strip_prefix("ip6=") {
                            let ip6 = ip6.trim();
                            if ip6.contains('/') {
                                ipv6_cidr = Some(ip6.to_string());
                            }
                        } else if let Some(gw6) = kv.strip_prefix("gw6=") {
                            let gw6 = gw6.trim();
                            if !gw6.is_empty() && gw6 != "auto" {
                                ipv6_gw = Some(gw6.to_string());
                            }
                        } else if let Some(mac) = kv.strip_prefix("hwaddr=") {
                            let mac = mac.trim();
                            if mac.len() == 17 && mac.chars().all(|c| c.is_ascii_hexdigit() || c == ':') {
                                hwaddr = Some(mac.to_string());
                            }
                        } else if let Some(tg) = kv.strip_prefix("tag=") {
                            vlan_tag = tg.trim().parse::<u16>().ok().filter(|n| (1..=4094).contains(n));
                        } else if let Some(rt) = kv.strip_prefix("rate=") {
                            rate_mbps = rt.trim().parse::<u32>().ok().filter(|r| *r > 0);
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
         lxc.net.0.name = {net_name}\n\
         lxc.net.0.link = {bridge}\n\
         lxc.net.0.flags = up\n\
         lxc.cgroup2.memory.max = {memory_mb}M\n\
         lxc.cgroup2.cpu.max = {}00000 100000\n",
        cores
    );
    if let Some(ip) = ipv4_cidr {
        cfg.push_str(&format!("lxc.net.0.ipv4.address = {ip}\n"));
    }
    if let Some(gw) = ipv4_gw {
        cfg.push_str(&format!("lxc.net.0.ipv4.gateway = {gw}\n"));
    }
    if let Some(ip6) = ipv6_cidr {
        cfg.push_str(&format!("lxc.net.0.ipv6.address = {ip6}\n"));
    }
    if let Some(gw6) = ipv6_gw {
        cfg.push_str(&format!("lxc.net.0.ipv6.gateway = {gw6}\n"));
    }
    if let Some(mac) = hwaddr {
        cfg.push_str(&format!("lxc.net.0.hwaddr = {mac}\n"));
    }
    if let Some(v) = vlan_tag {
        cfg.push_str(&format!("# cero-vlan: {v}\n"));
    }
    if let Some(r) = rate_mbps {
        cfg.push_str(&format!("# cero-rate: {r}\n"));
    }
    if let Some(sw) = swap_mb {
        cfg.push_str(&format!("lxc.cgroup2.memory.swap.max = {sw}M\n"));
    }
    if onboot {
        cfg.push_str("lxc.start.auto = 1\n");
    }
    if unprivileged {
        cfg.push_str("lxc.idmap = u 0 100000 65536\nlxc.idmap = g 0 100000 65536\n");
    }
    if protection {
        cfg.push_str("# cero-protection: 1\n");
    }
    if !tags_hint.is_empty() {
        cfg.push_str(&format!("# cero-tags: {tags_hint}\n"));
    }
    if let Some(cid) = ctid_hint {
        cfg.push_str(&format!("# cero-ctid: {cid}\nlxc.net.0.veth.pair = veth{cid}i0\n"));
    }
    if !dns_hint.is_empty() {
        cfg.push_str(&format!("# cero-dns: {dns_hint}\n"));
    }
    if !searchdomain_hint.is_empty() {
        cfg.push_str(&format!("# cero-searchdomain: {searchdomain_hint}\n"));
    }
    if let Some(ord) = startup_order {
        cfg.push_str(&format!("# cero-order: {ord}\n"));
    }
    if nesting {
        cfg.push_str("lxc.apparmor.allow_nesting = 1\n");
    }
    if keyctl {
        cfg.push_str("# cero-features-keyctl: 1\n");
    }
    if fuse {
        cfg.push_str("lxc.cgroup2.devices.allow = c 10:229 rwm\nlxc.mount.entry = /dev/fuse dev/fuse none bind,optional,create=file\n");
    }
    for l in extra_nets {
        cfg.push_str(&l);
        cfg.push('\n');
    }
    if !crate::lxc::has_lxc_apparmor_profile() {
        cfg.push_str("lxc.apparmor.profile = unconfined\n");
    }
    cfg
}

pub fn delete_backup(name: &str) -> Result<(), String> {
    delete_backup_in(None, name)
}

pub fn delete_backup_in_dir(dir: &Path, name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    if dir.join(format!("{clean}.protected")).exists() {
        return Err(format!("Backup '{clean}' is protected: unlock it before deleting"));
    }
    let _ = fs::remove_file(dir.join(format!("{clean}.notes")));
    fs::remove_file(dir.join(clean)).map_err(|e| e.to_string())
}

pub fn delete_backup_in(storage: Option<&str>, name: &str) -> Result<(), String> {
    delete_backup_in_dir(&backups_dir_for(storage), name)
}

pub fn inspect_backup_config(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    let path = backups_dir_for(storage).join(&clean);
    if !path.exists() {
        return Err(format!("Backup '{clean}' not found"));
    }
    let path_str = path.to_string_lossy().to_string();
    if clean.ends_with(".tar.zst") || clean.ends_with(".tar.gz") || clean.ends_with(".tar.xz") {
        let targets: Vec<&str> = if clean.contains("vzdump-lxc") {
            vec!["./etc/vzdump/pct.conf", "etc/vzdump/pct.conf"]
        } else {
            vec!["./config.json", "config.json"]
        };
        for cand in targets {
            let out = std::process::Command::new("tar")
                .args(["-xOf", &path_str, cand])
                .output();
            if let Ok(o) = out {
                if o.status.success() && !o.stdout.is_empty() {
                    return Ok(String::from_utf8_lossy(&o.stdout).to_string());
                }
            }
        }
        if let Ok(list_out) = std::process::Command::new("tar").args(["-tf", &path_str]).output() {
            if let Some(member) = String::from_utf8_lossy(&list_out.stdout)
                .lines()
                .find(|l| {
                    let t = l.trim().trim_start_matches("./");
                    (t.starts_with("vms/") && t.ends_with(".json")) || t == "qemu-server.conf" || t.ends_with("/config")
                })
                .map(str::to_string)
            {
                if let Ok(o) = std::process::Command::new("tar").args(["-xOf", &path_str, &member]).output() {
                    if o.status.success() && !o.stdout.is_empty() {
                        return Ok(String::from_utf8_lossy(&o.stdout).to_string());
                    }
                }
            }
        }
        return Err(format!("No embedded configuration found inside {clean}"));
    }
    if clean.contains(".vma") {
        use std::io::Read;
        // Read only first 128 KiB (header) without buffering multi-GB VMA payload into RAM
        let mut slice = Vec::with_capacity(131072);
        if clean.ends_with(".vma.zst") || clean.ends_with(".vma.gz") {
            let bin = if clean.ends_with(".vma.zst") { "zstd" } else { "gzip" };
            if let Ok(mut child) = std::process::Command::new(bin)
                .args(["-dc", &path_str])
                .stdout(std::process::Stdio::piped())
                .spawn()
            {
                if let Some(mut stdout) = child.stdout.take() {
                    let mut handle = stdout.by_ref().take(131072);
                    let _ = handle.read_to_end(&mut slice);
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        } else if let Ok(f) = fs::File::open(&path) {
            let mut handle = f.take(131072);
            let _ = handle.read_to_end(&mut slice);
        }
        let lines: Vec<String> = String::from_utf8_lossy(&slice)
            .split('\0')
            .filter(|s| s.contains(": ") && (s.contains("cores:") || s.contains("memory:") || s.contains("name:")))
            .map(str::to_string)
            .collect();
        if !lines.is_empty() {
            return Ok(lines.join("\n"));
        }
        return Err("Unable to extract VMA qemu-server config".into());
    }
    Err(format!("Unsupported archive format for inspection: {clean}"))
}

fn unix_year_month(ts: u64) -> (i64, u32) {
    let days = (ts / 86400) as i64;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = y + if m <= 2 { 1 } else { 0 };
    (y, m)
}

pub fn select_gfs_to_delete(
    entries: &[BackupEntry],
    keep_last: usize,
    keep_daily: usize,
    keep_weekly: usize,
    keep_monthly: usize,
) -> Vec<String> {
    select_gfs_to_delete_ext(entries, keep_last, keep_daily, keep_weekly, keep_monthly, 0)
}

pub fn select_gfs_to_delete_ext(
    entries: &[BackupEntry],
    keep_last: usize,
    keep_daily: usize,
    keep_weekly: usize,
    keep_monthly: usize,
    keep_yearly: usize,
) -> Vec<String> {
    let mut sorted: Vec<&BackupEntry> = entries.iter().filter(|b| !b.protected).collect();
    sorted.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));

    let mut keep_names = std::collections::HashSet::new();
    for b in sorted.iter().take(keep_last) {
        keep_names.insert(b.name.clone());
    }
    if keep_daily > 0 {
        let mut days = std::collections::HashSet::new();
        for b in &sorted {
            let d = b.modified_at / 86400;
            if days.len() < keep_daily && days.insert(d) {
                keep_names.insert(b.name.clone());
            }
        }
    }
    if keep_weekly > 0 {
        let mut weeks = std::collections::HashSet::new();
        for b in &sorted {
            let w = (b.modified_at / 86400 + 3) / 7;
            if weeks.len() < keep_weekly && weeks.insert(w) {
                keep_names.insert(b.name.clone());
            }
        }
    }
    if keep_monthly > 0 {
        let mut months = std::collections::HashSet::new();
        for b in &sorted {
            let ym = unix_year_month(b.modified_at);
            if months.len() < keep_monthly && months.insert(ym) {
                keep_names.insert(b.name.clone());
            }
        }
    }
    if keep_yearly > 0 {
        let mut years = std::collections::HashSet::new();
        for b in &sorted {
            let (y, _) = unix_year_month(b.modified_at);
            if years.len() < keep_yearly && years.insert(y) {
                keep_names.insert(b.name.clone());
            }
        }
    }
    sorted
        .into_iter()
        .filter(|b| !keep_names.contains(&b.name))
        .map(|b| b.name.clone())
        .collect()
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
    let ttype = match req.target_type.as_deref().unwrap_or("vm") {
        "ct" => "ct".into(),
        "all" => "all".into(),
        _ => "vm".into(),
    };
    let sel_mode = match req.selection_mode.as_deref() {
        Some("all") => "all",
        Some("pool") => "pool",
        _ => "include",
    }
    .to_string();
    let item = BackupSchedule {
        id,
        target_type: ttype,
        node: req.node.and_then(|s| crate::kvm::sanitize_tag(&s).ok()),
        selection_mode: sel_mode,
        pool: req.pool.and_then(|s| crate::kvm::sanitize_tag(&s).ok()),
        vmid: req.vmid,
        ct_name: req.ct_name.and_then(|n| crate::kvm::sanitize_tag(&n).ok()),
        target_storage: req
            .target_storage
            .as_deref()
            .and_then(|s| crate::kvm::sanitize_tag(s).ok())
            .unwrap_or_else(|| "local".into()),
        compression: if req.compression.as_deref() == Some("gzip") { "gzip".into() } else { "zstd".into() },
        interval_hours: req.interval_hours.clamp(1, 720),
        keep_last: req.keep_last.unwrap_or(5).clamp(1, 100),
        keep_daily: req.keep_daily.unwrap_or(0).min(365),
        keep_weekly: req.keep_weekly.unwrap_or(0).min(52),
        keep_monthly: req.keep_monthly.unwrap_or(0).min(24),
        keep_yearly: req.keep_yearly.unwrap_or(0).min(20),
        mode: match req.mode.as_deref() {
            Some("stop") => "stop".into(),
            Some("suspend") => "suspend".into(),
            _ => "snapshot".into(),
        },
        start_time: req.start_time.unwrap_or_default().trim().chars().take(5).collect(),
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

pub fn schedule_is_due(now: u64, last_run: u64, interval_hours: u64, start_time: &str) -> bool {
    let interval_secs = interval_hours.max(1).saturating_mul(3600);
    let st = start_time.trim();
    if let Some((hh, mm)) = st.split_once(':') {
        if let (Ok(h), Ok(m)) = (hh.parse::<u64>(), mm.parse::<u64>()) {
            if h < 24 && m < 60 && interval_hours >= 24 {
                let day_start = (now / 86400) * 86400;
                let target_ts = day_start + h * 3600 + m * 60;
                return now >= target_ts
                    && last_run < target_ts
                    && now.saturating_sub(last_run) >= interval_secs.saturating_sub(300);
            }
        }
    }
    now.saturating_sub(last_run) >= interval_secs
}

async fn execute_schedule(sched: &BackupSchedule, rcfg: &RemoteBackupConfig) -> Result<String, String> {
    let st = Some(sched.target_storage.as_str());
    let mut errors: Vec<String> = Vec::new();
    let mut created_files: Vec<String> = Vec::new();
    let pool_members: Option<(Vec<u32>, Vec<String>)> = if sched.selection_mode == "pool" {
        sched.pool.as_deref().map(|pn| {
            crate::auth::list_resource_pools()
                .into_iter()
                .find(|p| p.id == pn)
                .map(|p| (p.vms, p.cts))
                .unwrap_or_default()
        })
    } else {
        None
    };
    if sched.target_type == "ct" || sched.target_type == "all" {
        let ct_targets: Vec<String> = match (&sched.ct_name, &pool_members) {
            (Some(n), _) if sched.selection_mode != "all" => vec![n.clone()],
            (_, Some((_, ct_names))) => ct_names.clone(),
            _ => crate::lxc::list_containers()
                .unwrap_or_default()
                .into_iter()
                .map(|c| c.name)
                .collect(),
        };
        for ct in ct_targets {
            let was_running = sched.mode == "stop"
                && crate::lxc::list_containers()
                    .unwrap_or_default()
                    .iter()
                    .any(|c| c.name == ct && c.state == "running");
            if was_running {
                let _ = crate::lxc::container_action(&ct, "stop");
            }
            match create_ct_backup_opts(&ct, st, &sched.compression, &sched.mode).await {
                Ok(fname) => created_files.push(fname),
                Err(e) => errors.push(format!("CT {ct}: {e}")),
            }
            if was_running {
                let _ = crate::lxc::container_action(&ct, "start");
            }
            if let Ok(all) = list_backups_in(st) {
                let p_vzdump = format!("vzdump-lxc-{ct}-");
                let p_cero = format!("cero-backup-ct-{ct}-");
                let matching: Vec<_> = all
                    .into_iter()
                    .filter(|b| b.name.starts_with(&p_vzdump) || b.name.starts_with(&p_cero))
                    .collect();
                let to_del = select_gfs_to_delete_ext(
                    &matching,
                    sched.keep_last,
                    sched.keep_daily,
                    sched.keep_weekly,
                    sched.keep_monthly,
                    sched.keep_yearly,
                );
                for old_name in to_del {
                    let _ = delete_backup_in(st, &old_name);
                }
            }
        }
    }
    if sched.target_type != "ct" {
        let targets: Vec<u32> = match (sched.vmid, &pool_members) {
            (Some(id), _) if sched.selection_mode != "all" => vec![id],
            (_, Some((vm_ids, _))) => list_vms()
                .unwrap_or_default()
                .into_iter()
                .filter(|v| vm_ids.contains(&v.config.id))
                .map(|v| v.config.id)
                .collect(),
            _ => list_vms()
                .unwrap_or_default()
                .into_iter()
                .map(|v| v.config.id)
                .collect(),
        };
        for vmid in targets {
            match create_vm_backup_opts(vmid, st, &sched.compression, &sched.mode).await {
                Ok(fname) => created_files.push(fname),
                Err(e) => errors.push(format!("VM {vmid}: {e}")),
            }
            if let Ok(all) = list_backups_in(st) {
                let prefix = format!("cero-backup-vm-{vmid}-");
                let matching: Vec<_> = all
                    .into_iter()
                    .filter(|b| b.name.starts_with(&prefix))
                    .collect();
                let to_del = select_gfs_to_delete_ext(
                    &matching,
                    sched.keep_last,
                    sched.keep_daily,
                    sched.keep_weekly,
                    sched.keep_monthly,
                    sched.keep_yearly,
                );
                for old_name in to_del {
                    let _ = delete_backup_in(st, &old_name);
                }
            }
        }
    }
    let count = created_files.len();
    for mut f in created_files {
        if rcfg.auto_encrypt && !rcfg.encryption_key.trim().is_empty() {
            if let Ok(enc) = encrypt_backup_in(st, &f).await {
                let _ = delete_backup_in(st, &f);
                f = enc;
            }
        }
        if rcfg.auto_sync {
            if let Err(e) = sync_backup_to_remote(st, &f).await {
                errors.push(format!("Remote sync {f}: {e}"));
            }
        }
    }
    if crate::system::get_notification_config().notify_on_backup {
        let (title, body) = if errors.is_empty() {
            (
                "Scheduled Backup Completed",
                format!("Backup job #{} ({}) finished on storage '{}'", sched.id, sched.mode, sched.target_storage),
            )
        } else {
            (
                "Scheduled Backup Failed",
                format!("Backup job #{} had {} error(s): {}", sched.id, errors.len(), errors.join("; ")),
            )
        };
        let _ = crate::system::dispatch_notification(title, &body).await;
    }
    if errors.is_empty() {
        Ok(format!("Backup job #{} completed ({count} archive(s))", sched.id))
    } else {
        Err(errors.join("; "))
    }
}

pub async fn run_schedule_now(id: u64) -> Result<String, String> {
    let mut list = list_schedules();
    let idx = list
        .iter()
        .position(|s| s.id == id)
        .ok_or_else(|| format!("Schedule #{id} not found"))?;
    let rcfg = get_remote_backup_config();
    let res = execute_schedule(&list[idx], &rcfg).await;
    list[idx].last_run = now_secs();
    let _ = save_schedules(&list);
    res
}

pub async fn run_due_schedules() {
    let mut list = list_schedules();
    let now = now_secs();
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let mut changed = false;
    let rcfg = get_remote_backup_config();
    for sched in &mut list {
        if !sched.enabled {
            continue;
        }
        if let Some(ref target_node) = sched.node {
            if !target_node.trim().is_empty() && target_node.trim() != local_host {
                continue;
            }
        }
        if !schedule_is_due(now, sched.last_run, sched.interval_hours, &sched.start_time) {
            continue;
        }
        let _ = execute_schedule(sched, &rcfg).await;
        sched.last_run = now;
        changed = true;
    }
    if changed {
        let _ = save_schedules(&list);
    }
}

/// Pure-Rust Proxmox VMA (.vma / .vma.zst / .vma.gz / .vma.lzo) multi-disk extractor & VM restorer.
pub async fn restore_proxmox_vma(
    archive_path: &Path,
    filename: &str,
    target_id: Option<u32>,
) -> Result<String, String> {
    ensure_dirs()?;
    let ts = now_secs();
    let work = PathBuf::from(format!("/tmp/cero-vma-{ts}"));
    fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let vma_file = if filename.ends_with(".zst") {
        let p = work.join("image.vma");
        let out = tokio::process::Command::new("zstd")
            .args(["-d", "-f", "-o", &p.to_string_lossy(), &archive_path.to_string_lossy()])
            .output()
            .await
            .map_err(|e| format!("zstd decompress failed: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&work);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        p
    } else if filename.ends_with(".gz") || filename.ends_with(".lzo") {
        let p = work.join("image.vma");
        let bin = if filename.ends_with(".gz") { "gzip" } else { "lzop" };
        let out_file = fs::File::create(&p).map_err(|e| e.to_string())?;
        let out = tokio::process::Command::new(bin)
            .arg("-dc")
            .arg(archive_path)
            .stdout(std::process::Stdio::from(out_file))
            .output()
            .await
            .map_err(|e| format!("{bin} decompress failed: {e}"))?;
        if !out.status.success() {
            let _ = fs::remove_dir_all(&work);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        p
    } else {
        archive_path.to_path_buf()
    };

    let (qemu_conf, disks) = extract_vma_disks(&vma_file, &work)?;
    let primary_bytes = disks.first().map(|(_, sz)| *sz).unwrap_or(1024 * 1024 * 1024);
    let vmid = target_id.filter(|id| *id >= 100 && get_vm_config(*id).is_err()).unwrap_or_else(next_available_vmid);
    let mut cfg = parse_vma_qemu_conf(vmid, filename, &qemu_conf, primary_bytes);

    for (idx, (raw_path, sz_bytes)) in disks.iter().enumerate() {
        let dst_qcow2 = if idx == 0 {
            vm_disk_path_for(vmid, &cfg.storage)
        } else {
            crate::kvm::vm_extra_disk_path_for(vmid, idx, &cfg.storage)
        };
        if let Some(parent) = dst_qcow2.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let conv = tokio::process::Command::new("qemu-img")
            .args(["convert", "-f", "raw", "-O", "qcow2", &raw_path.to_string_lossy(), &dst_qcow2.to_string_lossy()])
            .output()
            .await
            .map_err(|e| format!("qemu-img convert failed: {e}"))?;
        if !conv.status.success() {
            let _ = fs::remove_file(&dst_qcow2);
            let _ = fs::remove_dir_all(&work);
            return Err(String::from_utf8_lossy(&conv.stderr).trim().to_string());
        }
        if idx > 0 {
            cfg.extra_disks.push((*sz_bytes / (1024 * 1024 * 1024)).max(1));
        }
    }
    let _ = fs::remove_dir_all(&work);
    fs::write(vm_config_path(vmid), serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(format!("Restored Proxmox VMA VM {vmid} ('{}', {} disk(s)) from {filename}", cfg.name, disks.len()))
}

fn next_available_vmid() -> u32 {
    let existing = list_vms().unwrap_or_default();
    let max = existing.iter().map(|v| v.config.id).max().unwrap_or(99);
    max.saturating_add(1).max(100)
}

pub fn extract_vma_disks(vma_path: &Path, out_dir: &Path) -> Result<(String, Vec<(PathBuf, u64)>), String> {
    use std::collections::BTreeMap;
    use std::io::{Read, Seek, SeekFrom, Write};
    let mut f = fs::File::open(vma_path).map_err(|e| format!("open vma failed: {e}"))?;
    let mut head = [0u8; 64];
    f.read_exact(&mut head).map_err(|_| "VMA file truncated".to_string())?;
    if &head[0..4] != b"VMA\0" {
        return Err("Invalid VMA header magic (expected VMA\\0)".into());
    }
    let header_size = u32::from_be_bytes([head[56], head[57], head[58], head[59]]) as usize;
    let blob_off = u32::from_be_bytes([head[48], head[49], head[50], head[51]]) as usize;
    let blob_size = u32::from_be_bytes([head[52], head[53], head[54], head[55]]) as usize;
    if header_size < 12288 || header_size > 16 * 1024 * 1024 {
        return Err(format!("Unsupported VMA header size: {header_size}"));
    }
    let mut full_head = vec![0u8; header_size];
    f.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    f.read_exact(&mut full_head).map_err(|_| "VMA header truncated".to_string())?;

    let mut qemu_conf = String::new();
    let read_blob = |ptr: u32| -> Option<&[u8]> {
        let p = ptr as usize;
        if p == 0 || blob_off + p + 2 > full_head.len() || p >= blob_size {
            return None;
        }
        let blen = u16::from_le_bytes([full_head[blob_off + p], full_head[blob_off + p + 1]]) as usize;
        let start = blob_off + p + 2;
        if start + blen <= full_head.len() {
            Some(&full_head[start..start + blen])
        } else {
            None
        }
    };
    for i in 0..256 {
        let noff = 2044 + i * 4;
        let doff = 3068 + i * 4;
        let nptr = u32::from_be_bytes([full_head[noff], full_head[noff + 1], full_head[noff + 2], full_head[noff + 3]]);
        let dptr = u32::from_be_bytes([full_head[doff], full_head[doff + 1], full_head[doff + 2], full_head[doff + 3]]);
        if nptr == 0 || dptr == 0 {
            continue;
        }
        if let (Some(nb), Some(db)) = (read_blob(nptr), read_blob(dptr)) {
            let cname = String::from_utf8_lossy(nb).trim_end_matches('\0').to_string();
            if cname.contains("qemu-server.conf") {
                qemu_conf = String::from_utf8_lossy(db).to_string();
            }
        }
    }

    // Discover up to 8 disks (dev_id = 1..=8) from VMA dev_info table (vma_spec.txt: offset 4096 + dev_id * 32)
    let mut files: BTreeMap<u8, (PathBuf, fs::File, u64)> = BTreeMap::new();
    for dev_id in 1u8..=8 {
        let d = 4096 + (dev_id as usize) * 32;
        if d + 16 > full_head.len() {
            break;
        }
        let sz = u64::from_be_bytes([
            full_head[d + 8], full_head[d + 9], full_head[d + 10], full_head[d + 11],
            full_head[d + 12], full_head[d + 13], full_head[d + 14], full_head[d + 15],
        ]);
        if sz > 0 || dev_id == 1 {
            let p = out_dir.join(format!("disk-{dev_id}.raw"));
            let out = fs::File::create(&p).map_err(|e| e.to_string())?;
            if sz > 0 {
                let _ = out.set_len(sz);
            }
            files.insert(dev_id, (p, out, sz));
        }
    }

    let mut ext_hdr = [0u8; 512];
    let mut blk = [0u8; 4096];
    while f.read_exact(&mut ext_hdr).is_ok() {
        if &ext_hdr[0..4] != b"VMAE" {
            break;
        }
        let block_count = u16::from_be_bytes([ext_hdr[6], ext_hdr[7]]) as usize;
        let mut blocks_read = 0usize;
        for entry in 0..59 {
            let eoff = 40 + entry * 8;
            let mask = u16::from_be_bytes([ext_hdr[eoff], ext_hdr[eoff + 1]]);
            let dev_id = ext_hdr[eoff + 3];
            let cluster_num = u32::from_be_bytes([ext_hdr[eoff + 4], ext_hdr[eoff + 5], ext_hdr[eoff + 6], ext_hdr[eoff + 7]]) as u64;
            if dev_id == 0 {
                continue;
            }
            for bit in 0..16u64 {
                if (mask & (1 << bit)) != 0 {
                    if blocks_read >= block_count {
                        break;
                    }
                    f.read_exact(&mut blk).map_err(|_| "VMA extent truncated".to_string())?;
                    blocks_read += 1;
                    if let Some((_, out, sz)) = files.get_mut(&dev_id) {
                        let byte_off = cluster_num * 65536 + bit * 4096;
                        out.seek(SeekFrom::Start(byte_off)).map_err(|e| e.to_string())?;
                        out.write_all(&blk).map_err(|e| e.to_string())?;
                        *sz = (*sz).max(byte_off + 4096);
                    }
                }
            }
        }
        while blocks_read < block_count {
            f.read_exact(&mut blk).map_err(|_| "VMA skip truncated".to_string())?;
            blocks_read += 1;
        }
    }
    let result: Vec<(PathBuf, u64)> = files
        .into_values()
        .map(|(p, _, sz)| (p, sz.max(1024 * 1024 * 1024)))
        .collect();
    Ok((qemu_conf, result))
}

pub fn extract_vma_file(vma_path: &Path, raw_disk_out: &Path) -> Result<(String, u64), String> {
    let dir = raw_disk_out.parent().unwrap_or_else(|| Path::new("/tmp"));
    let (conf, disks) = extract_vma_disks(vma_path, dir)?;
    if let Some((first_path, sz)) = disks.first() {
        let _ = fs::rename(first_path, raw_disk_out);
        Ok((conf, *sz))
    } else {
        Err("No disks found in VMA archive".into())
    }
}

fn parse_vma_qemu_conf(vmid: u32, filename: &str, conf: &str, disk_bytes: u64) -> crate::kvm::VmConfig {
    let mut name = format!("vma-vm-{vmid}");
    let mut cores = 2u32;
    let mut sockets = 1u32;
    let mut memory_mb = 2048u64;
    let mut bios = "seabios".to_string();
    let mut machine = "q35".to_string();
    let mut disk_bus = "virtio".to_string();
    let mut bridge = "vmbr0".to_string();
    let mut vlan: Option<u16> = None;
    let mut net0_rate_mbps: u32 = 0;
    let mut onboot = false;
    let mut tpm2 = false;
    let mut secure_boot = false;
    let mut agent = true;
    let mut boot_order = "c".to_string();
    for line in conf.lines() {
        if let Some((k, v)) = line.trim().split_once(':') {
            let k = k.trim();
            let v = v.trim();
            match k {
                "name" if !v.is_empty() => name = v.to_string(),
                "cores" => if let Ok(n) = v.parse::<u32>() { cores = n.clamp(1, 128); },
                "sockets" => if let Ok(n) = v.parse::<u32>() { sockets = n.clamp(1, 4); },
                "memory" => if let Ok(n) = v.parse::<u64>() { memory_mb = n.max(256); },
                "bios" if v.eq_ignore_ascii_case("ovmf") => bios = "ovmf".into(),
                "machine" if v.starts_with("pc") && !v.contains("q35") => machine = "pc".into(),
                "scsihw" if v.contains("scsi") => disk_bus = "scsi".into(),
                "efidisk0" => {
                    bios = "ovmf".into();
                    if v.contains("pre-enrolled-keys=1") {
                        secure_boot = true;
                    }
                }
                "tpmstate0" => tpm2 = true,
                "agent" => agent = !v.starts_with('0'),
                "boot" => {
                    if let Some(order) = v.split(',').find_map(|p| p.trim().strip_prefix("order=")) {
                        if order.contains("ide") || order.contains("sata") || order.contains("cd") {
                            boot_order = "dc".into();
                        }
                    }
                }
                "onboot" => onboot = v == "1",
                "net0" => {
                    for kv in v.split(',') {
                        let kv = kv.trim();
                        if let Some(br) = kv.strip_prefix("bridge=") {
                            if Path::new(&format!("/sys/class/net/{br}")).exists() {
                                bridge = br.to_string();
                            }
                        } else if let Some(tg) = kv.strip_prefix("tag=") {
                            vlan = tg.trim().parse::<u16>().ok().filter(|n| (1..=4094).contains(n));
                        } else if let Some(rt) = kv.strip_prefix("rate=") {
                            net0_rate_mbps = rt.trim().parse::<u32>().unwrap_or(0);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let _ = filename;
    crate::kvm::VmConfig {
        id: vmid,
        name,
        sockets,
        cores,
        cpu_type: "host".into(),
        memory_mb,
        balloon_min_mb: 0,
        numa: false,
        cpu_limit: 0.0,
        cpu_units: 1024,
        disk_gb: (disk_bytes / (1024 * 1024 * 1024)).max(1),
        storage: "local".into(),
        disk_bus,
        iso: None,
        bridge,
        net_mode: "bridge".into(),
        vlan,
        net0_rate_mbps,
        bios,
        machine,
        onboot,
        vnc_port: 5900 + ((vmid % 900) as u16),
        cloudinit: None,
        is_template: false,
        hibernated: false,
        extra_disks: Vec::new(),
        extra_nics: Vec::new(),
        pci_devices: Vec::new(),
        tpm2,
        agent,
        boot_order,
        display: "std".into(),
        usb_devices: Vec::new(),
        virtiofs_shares: Vec::new(),
        discard: true,
        io_mbps: 0,
        io_iops: 0,
        volume_uri: String::new(),
        disk_cache: String::new(),
        iothread: true,
        nic_model: "virtio".into(),
        mac_addr: crate::kvm::default_mac_for_id(vmid, 0),
        startup_order: 0,
        startup_delay: 0,
        tags: Vec::new(),
        pending: std::collections::BTreeMap::new(),
        os_type: "linux".into(),
        secure_boot,
        protection: false,
        rng: true,
        tablet: true,
        localtime: false,
        extra_disk_meta: Vec::new(),
        hookscript: String::new(),
        pending_orig: None,
    }
}

const REMOTE_BACKUP_FILE: &str = "/etc/cero-ve/remote-backup.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RemoteBackupConfig {
    #[serde(default)]
    pub kind: String, // "none" | "s3" | "ssh" | "rclone" | "pbs"
    #[serde(default)]
    pub endpoint: String,
    #[serde(default)]
    pub bucket_or_path: String,
    #[serde(default)]
    pub access_key: String,
    #[serde(default)]
    pub secret_key: String,
    #[serde(default)]
    pub encryption_key: String,
    #[serde(default)]
    pub auto_encrypt: bool,
    #[serde(default)]
    pub auto_sync: bool,
    #[serde(default)]
    pub tls_verify: bool,
    #[serde(default)]
    pub ca_cert_path: String,
}

pub fn get_remote_backup_config() -> RemoteBackupConfig {
    fs::read_to_string(REMOTE_BACKUP_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_remote_backup_config(mut cfg: RemoteBackupConfig) -> Result<RemoteBackupConfig, String> {
    cfg.ca_cert_path = crate::auth::validate_ca_cert_path(&cfg.ca_cert_path)?;
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(Path::new(REMOTE_BACKUP_FILE), &json)?;
    Ok(cfg)
}

pub async fn encrypt_backup_in(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    let cfg = get_remote_backup_config();
    if cfg.encryption_key.trim().is_empty() {
        return Err("Set Backup Encryption Key first under Datacenter -> Backup".into());
    }
    let dir = backups_dir_for(storage);
    let src = dir.join(&clean);
    if !src.exists() {
        return Err(format!("Backup '{clean}' not found"));
    }
    let enc_name = format!("{clean}.enc");
    let dst = dir.join(&enc_name);
    let out = tokio::process::Command::new("openssl")
        .env("CERO_BAK_KEY", cfg.encryption_key.trim())
        .args([
            "enc", "-aes-256-cbc", "-pbkdf2", "-salt",
            "-in", &src.to_string_lossy(),
            "-out", &dst.to_string_lossy(),
            "-pass", "env:CERO_BAK_KEY",
        ])
        .output()
        .await
        .map_err(|e| format!("openssl encrypt failed: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&dst);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(enc_name)
}

pub async fn sync_backup_to_remote(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    let cfg = get_remote_backup_config();
    let src = backups_dir_for(storage).join(&clean);
    if !src.exists() {
        return Err(format!("Backup '{clean}' not found"));
    }
    if cfg.bucket_or_path.trim().starts_with('-') || cfg.endpoint.trim().starts_with('-') {
        return Err("Remote backup bucket/path/endpoint cannot start with '-'".into());
    }
    match cfg.kind.as_str() {
        "s3" => {
            let mut cmd = tokio::process::Command::new("aws");
            cmd.env("AWS_ACCESS_KEY_ID", &cfg.access_key)
                .env("AWS_SECRET_ACCESS_KEY", &cfg.secret_key);
            if !cfg.endpoint.trim().is_empty() {
                cmd.args(["--endpoint-url", cfg.endpoint.trim()]);
            }
            let dest = format!("s3://{}/{clean}", cfg.bucket_or_path.trim().trim_matches('/'));
            let out = cmd.args(["s3", "cp", &src.to_string_lossy(), &dest]).output().await.map_err(|e| format!("aws cli failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok(format!("Uploaded {clean} to {dest}"))
        }
        "rclone" => {
            let dest = cfg.bucket_or_path.trim();
            let out = tokio::process::Command::new("rclone")
                .args(["copy", &src.to_string_lossy(), dest])
                .output()
                .await
                .map_err(|e| format!("rclone failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok(format!("Synced {clean} via rclone to {dest}"))
        }
        "ssh" => {
            let dest = format!("{}/{clean}", cfg.bucket_or_path.trim().trim_end_matches('/'));
            let out = tokio::process::Command::new("scp")
                .args(["-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", &src.to_string_lossy(), &dest])
                .output()
                .await
                .map_err(|e| format!("scp failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok(format!("Synced {clean} via SSH to {dest}"))
        }
        "pbs" => {
            let repo = cfg.bucket_or_path.trim();
            if repo.is_empty() {
                return Err("Set PBS Repository (e.g. user@pbs@host:datastore) in Bucket / Remote Path".into());
            }
            let stem = clean.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') { c } else { '_' }).collect::<String>();
            let spec = format!("{stem}.blob:{}", src.to_string_lossy());
            let mut cmd = tokio::process::Command::new("proxmox-backup-client");
            cmd.env("PBS_REPOSITORY", repo);
            if !cfg.secret_key.trim().is_empty() {
                cmd.env("PBS_PASSWORD", cfg.secret_key.trim());
            }
            let out = cmd.args(["backup", &spec]).output().await.map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    "proxmox-backup-client not installed on host".to_string()
                } else {
                    format!("proxmox-backup-client failed: {e}")
                }
            })?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok(format!("Synced {clean} to PBS repository {repo}"))
        }
        _ => Err("Configure a remote backup target (S3, rclone, SSH, or PBS) first".into()),
    }
}

pub async fn verify_backup_in(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    let path = backups_dir_for(storage).join(&clean);
    let meta = fs::metadata(&path).map_err(|_| format!("Backup '{clean}' not found"))?;
    if meta.len() == 0 {
        return Err(format!("Backup '{clean}' is empty (0 bytes)"));
    }
    if clean.ends_with(".enc") {
        return Ok(format!("Encrypted archive '{clean}' readable ({} bytes); content check requires passphrase", meta.len()));
    }
    let path_s = path.to_string_lossy().to_string();
    let (bin, args): (&str, Vec<&str>) = if clean.ends_with(".zst") {
        ("zstd", vec!["-t", &path_s])
    } else if clean.ends_with(".gz") || clean.ends_with(".tgz") {
        ("gzip", vec!["-t", &path_s])
    } else if clean.ends_with(".xz") {
        ("xz", vec!["-t", &path_s])
    } else if clean.ends_with(".lzo") {
        ("lzop", vec!["-t", &path_s])
    } else if clean.ends_with(".tar") {
        ("tar", vec!["-tf", &path_s])
    } else {
        let mut buf = [0u8; 4];
        let mut f = fs::File::open(&path).map_err(|e| format!("Failed reading '{clean}': {e}"))?;
        use std::io::Read;
        let n = f.read(&mut buf).map_err(|e| format!("Failed reading '{clean}': {e}"))?;
        if n == 0 {
            return Err(format!("Backup '{clean}' is unreadable"));
        }
        return Ok(format!("Backup '{clean}' header readable ({} bytes)", meta.len()));
    };
    let out = tokio::process::Command::new(bin)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("{bin} verification failed: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { format!("Integrity check failed for '{clean}'") } else { err });
    }
    Ok(format!("Backup '{clean}' verified OK ({} bytes)", meta.len()))
}

pub fn prune_backups_in(
    storage: Option<&str>,
    dry_run: bool,
    keep_last: usize,
    keep_daily: usize,
    keep_weekly: usize,
    keep_monthly: usize,
    keep_yearly: usize,
) -> Result<(Vec<String>, Vec<String>), String> {
    let entries = list_backups_in(storage)?;
    let to_delete = select_gfs_to_delete_ext(
        &entries,
        keep_last,
        keep_daily,
        keep_weekly,
        keep_monthly,
        keep_yearly,
    );
    let del_set: std::collections::HashSet<&str> = to_delete.iter().map(String::as_str).collect();
    let kept: Vec<String> = entries
        .iter()
        .filter(|e| !del_set.contains(e.name.as_str()))
        .map(|e| e.name.clone())
        .collect();
    if !dry_run {
        for name in &to_delete {
            delete_backup_in(storage, name)?;
        }
    }
    Ok((to_delete, kept))
}

pub async fn list_pbs_snapshots() -> serde_json::Value {
    let cfg = get_remote_backup_config();
    if cfg.kind != "pbs" {
        return serde_json::json!({
            "installed": false,
            "configured": false,
            "snapshots": [],
            "message": "Set Remote Kind to 'PBS (Proxmox Backup Server)' and save first."
        });
    }
    let repo = cfg.bucket_or_path.trim();
    if repo.is_empty() || repo.starts_with('-') {
        return serde_json::json!({
            "installed": false,
            "configured": false,
            "snapshots": [],
            "message": "Set a valid PBS Repository (e.g. user@pbs@host:datastore) in Bucket / Remote Path."
        });
    }
    let mut cmd = tokio::process::Command::new("proxmox-backup-client");
    cmd.env("PBS_REPOSITORY", repo);
    if !cfg.secret_key.trim().is_empty() {
        cmd.env("PBS_PASSWORD", cfg.secret_key.trim());
    }
    match cmd.args(["snapshot", "list", "--output-format", "json"]).output().await {
        Ok(o) if o.status.success() => {
            let parsed: serde_json::Value = serde_json::from_slice(&o.stdout).unwrap_or_else(|_| serde_json::json!([]));
            serde_json::json!({
                "installed": true,
                "configured": true,
                "repository": repo,
                "snapshots": parsed,
                "message": "ok"
            })
        }
        Ok(o) => serde_json::json!({
            "installed": true,
            "configured": true,
            "repository": repo,
            "snapshots": [],
            "message": String::from_utf8_lossy(&o.stderr).trim().to_string()
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({
            "installed": false,
            "configured": true,
            "repository": repo,
            "snapshots": [],
            "message": "proxmox-backup-client not installed on host"
        }),
        Err(e) => serde_json::json!({
            "installed": false,
            "configured": true,
            "repository": repo,
            "snapshots": [],
            "message": format!("proxmox-backup-client failed: {e}")
        }),
    }
}

const PBS_JOBS_FILE: &str = "/etc/cero-ve/pbs-jobs.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PbsJob {
    pub id: u64,
    pub kind: String, // "verify" | "prune" | "gc" | "sync"
    #[serde(default)]
    pub repository: String,
    #[serde(default)]
    pub namespace: String,
    #[serde(default)]
    pub source_repo: String,
    #[serde(default)]
    pub keep_last: usize,
    #[serde(default)]
    pub keep_daily: usize,
    #[serde(default)]
    pub keep_weekly: usize,
    #[serde(default)]
    pub keep_monthly: usize,
    #[serde(default = "default_pbs_interval")]
    pub interval_hours: u64,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub last_run: u64,
    #[serde(default)]
    pub last_status: String,
    #[serde(default)]
    pub last_message: String,
}

fn default_pbs_interval() -> u64 { 24 }
fn default_true() -> bool { true }

#[derive(Debug, Deserialize)]
pub struct AddPbsJobRequest {
    pub kind: String,
    pub repository: Option<String>,
    pub namespace: Option<String>,
    pub source_repo: Option<String>,
    pub keep_last: Option<usize>,
    pub keep_daily: Option<usize>,
    pub keep_weekly: Option<usize>,
    pub keep_monthly: Option<usize>,
    pub interval_hours: Option<u64>,
    pub enabled: Option<bool>,
}

pub fn parse_pbs_repo(repo: &str) -> Option<(String, String, String)> {
    let r = repo.trim();
    if r.is_empty() || r.starts_with('-') || r.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    if let Some(rest) = r.strip_prefix("https://").or_else(|| r.strip_prefix("http://")) {
        let (host, store) = rest.split_once('/')?;
        let store = store.trim_matches('/');
        if host.is_empty() || store.is_empty() || store.contains("..") {
            return None;
        }
        return Some((String::new(), host.to_string(), store.to_string()));
    }
    let (left, store) = r.rsplit_once(':')?;
    let store = store.trim();
    if store.is_empty() || store.contains('/') || store.contains("..") {
        return None;
    }
    let (user, host) = match left.rsplit_once('@') {
        Some((u, h)) => (u.to_string(), h.to_string()),
        None => (String::new(), left.to_string()),
    };
    if host.is_empty() {
        return None;
    }
    Some((user, host, store.to_string()))
}

fn validate_pbs_job_req(req: &AddPbsJobRequest) -> Result<PbsJob, String> {
    let kind = req.kind.trim().to_ascii_lowercase();
    if !matches!(kind.as_str(), "verify" | "prune" | "gc" | "sync") {
        return Err("PBS job kind must be verify, prune, gc, or sync".into());
    }
    let cfg = get_remote_backup_config();
    let repo = req.repository.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(cfg.bucket_or_path.trim()).to_string();
    if repo.is_empty() {
        return Err("PBS repository is required (e.g. user@pbs@host:datastore)".into());
    }
    if parse_pbs_repo(&repo).is_none() {
        return Err("Invalid PBS repository format".into());
    }
    let ns = req.namespace.as_deref().unwrap_or("").trim().to_string();
    if ns.starts_with('-') || ns.contains("..") || ns.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid PBS namespace".into());
    }
    let src = req.source_repo.as_deref().unwrap_or("").trim().to_string();
    if src.starts_with('-') || src.contains("..") || src.chars().any(|c| c.is_control()) {
        return Err("Invalid PBS source_repo".into());
    }
    let interval_hours = req.interval_hours.unwrap_or(24).max(1);
    Ok(PbsJob {
        id: 0,
        kind,
        repository: repo,
        namespace: ns,
        source_repo: src,
        keep_last: req.keep_last.unwrap_or(5),
        keep_daily: req.keep_daily.unwrap_or(0),
        keep_weekly: req.keep_weekly.unwrap_or(0),
        keep_monthly: req.keep_monthly.unwrap_or(0),
        interval_hours,
        enabled: req.enabled.unwrap_or(true),
        last_run: 0,
        last_status: String::new(),
        last_message: String::new(),
    })
}

pub fn list_pbs_jobs() -> Vec<PbsJob> {
    fs::read_to_string(PBS_JOBS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_pbs_jobs(jobs: &[PbsJob]) -> Result<(), String> {
    let dir = Path::new(PBS_JOBS_FILE).parent().unwrap_or_else(|| Path::new("/etc/cero-ve"));
    let _ = fs::create_dir_all(dir);
    let data = serde_json::to_string_pretty(jobs).map_err(|e| e.to_string())?;
    fs::write(PBS_JOBS_FILE, data).map_err(|e| e.to_string())
}

pub fn add_pbs_job(req: AddPbsJobRequest) -> Result<PbsJob, String> {
    let mut job = validate_pbs_job_req(&req)?;
    let mut jobs = list_pbs_jobs();
    job.id = jobs.iter().map(|j| j.id).max().unwrap_or(0) + 1;
    jobs.push(job.clone());
    save_pbs_jobs(&jobs)?;
    Ok(job)
}

pub fn delete_pbs_job(id: u64) -> Result<(), String> {
    let mut jobs = list_pbs_jobs();
    let before = jobs.len();
    jobs.retain(|j| j.id != id);
    if jobs.len() == before {
        return Err(format!("PBS job {id} not found"));
    }
    save_pbs_jobs(&jobs)
}

async fn execute_pbs_job(job: &PbsJob) -> Result<String, String> {
    let cfg = get_remote_backup_config();
    let (user, host, store) = parse_pbs_repo(&job.repository).ok_or_else(|| "Invalid PBS repository format".to_string())?;
    match job.kind.as_str() {
        "prune" => {
            let mut cmd = tokio::process::Command::new("proxmox-backup-client");
            cmd.env("PBS_REPOSITORY", &job.repository);
            if !cfg.secret_key.trim().is_empty() {
                cmd.env("PBS_PASSWORD", cfg.secret_key.trim());
            }
            let mut args = vec!["prune".to_string()];
            if !job.namespace.is_empty() {
                args.push("--ns".into());
                args.push(job.namespace.clone());
            }
            if job.keep_last > 0 { args.extend(["--keep-last".into(), job.keep_last.to_string()]); }
            if job.keep_daily > 0 { args.extend(["--keep-daily".into(), job.keep_daily.to_string()]); }
            if job.keep_weekly > 0 { args.extend(["--keep-weekly".into(), job.keep_weekly.to_string()]); }
            if job.keep_monthly > 0 { args.extend(["--keep-monthly".into(), job.keep_monthly.to_string()]); }
            let out = cmd.args(&args).output().await.map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    "proxmox-backup-client not installed on host".to_string()
                } else {
                    format!("proxmox-backup-client prune failed: {e}")
                }
            })?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            Ok(format!("PBS prune completed on {}", job.repository))
        }
        "verify" | "gc" | "sync" => {
            let base = if host.contains(':') { format!("https://{host}") } else { format!("https://{host}:8007") };
            let ep = match job.kind.as_str() {
                "gc" => format!("{base}/api2/json/admin/datastore/{store}/gc"),
                "verify" => format!("{base}/api2/json/admin/datastore/{store}/verify"),
                _ => format!("{base}/api2/json/admin/datastore/{store}/sync"),
            };
            let token_id = if !cfg.access_key.trim().is_empty() { cfg.access_key.trim() } else { user.as_str() };
            let secret = cfg.secret_key.trim();
            if token_id.is_empty() || secret.is_empty() || !token_id.contains('!') {
                return Err("Set PBS API token ID (user@pbs!token) in Access Key and secret in Secret Key under Remote Backup Target".into());
            }
            let auth_hdr = format!("Authorization: PBSAPIToken={token_id}:{secret}");
            let mut body_json = serde_json::json!({});
            if job.kind == "verify" && !job.namespace.is_empty() {
                body_json["ns"] = serde_json::json!(job.namespace);
            }
            if job.kind == "sync" {
                if job.source_repo.is_empty() {
                    return Err("PBS sync job requires source_repo (remote id or local storage)".into());
                }
                body_json["remote"] = serde_json::json!(job.source_repo);
                body_json["remote-store"] = serde_json::json!(store);
                if !job.namespace.is_empty() {
                    body_json["ns"] = serde_json::json!(job.namespace);
                }
            }
            let payload = body_json.to_string();
            let mut ccmd = tokio::process::Command::new("curl");
            ccmd.args(["-fsS", "--max-time", "30", "-X", "POST", "-H", "Content-Type: application/json", "-H", "@-"]);
            let ca = cfg.ca_cert_path.trim();
            if !ca.is_empty() {
                if !Path::new(ca).is_file() {
                    return Err(format!("PBS CA certificate file not found: {ca}"));
                }
                ccmd.args(["--cacert", ca]);
            } else if !cfg.tls_verify {
                ccmd.arg("-k");
            }
            let out = ccmd
                .args(["-d", &payload, &ep])
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .spawn();
            let mut child = out.map_err(|e| format!("curl failed to spawn: {e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                use tokio::io::AsyncWriteExt;
                let _ = stdin.write_all(format!("{auth_hdr}\n").as_bytes()).await;
            }
            let res = child.wait_with_output().await.map_err(|e| format!("PBS API call failed: {e}"))?;
            if !res.status.success() {
                return Err(String::from_utf8_lossy(&res.stderr).trim().to_string());
            }
            Ok(format!("PBS {} triggered on {host}:{store}", job.kind))
        }
        _ => Err("Unsupported PBS job kind".into()),
    }
}

pub async fn run_pbs_job_now(id: u64) -> Result<String, String> {
    let job = list_pbs_jobs().into_iter().find(|j| j.id == id).ok_or_else(|| format!("PBS job {id} not found"))?;
    let res = execute_pbs_job(&job).await;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut jobs = list_pbs_jobs();
    if let Some(j) = jobs.iter_mut().find(|j| j.id == id) {
        j.last_run = now;
        match &res {
            Ok(msg) => { j.last_status = "ok".into(); j.last_message = msg.clone(); }
            Err(err) => { j.last_status = "error".into(); j.last_message = err.clone(); }
        }
        let _ = save_pbs_jobs(&jobs);
    }
    res
}

pub async fn run_due_pbs_jobs() {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    for job in list_pbs_jobs() {
        if !job.enabled { continue; }
        let due = job.last_run == 0 || now.saturating_sub(job.last_run) >= job.interval_hours.max(1) * 3600;
        if due {
            let _ = run_pbs_job_now(job.id).await;
        }
    }
}

/// File-Level Restore: list files inside a .tar.zst / .tar.gz backup archive (up to 500 entries).
pub async fn list_backup_files(storage: Option<&str>, name: &str) -> Result<Vec<String>, String> {
    let clean = sanitize_filename(name)?;
    let path = backups_dir_for(storage).join(&clean);
    if !path.exists() {
        return Err(format!("Backup '{clean}' not found"));
    }
    let zflag = if clean.ends_with(".gz") { "-z" } else { "--zstd" };
    let out = tokio::process::Command::new("tar")
        .args([zflag, "-tf", &path.to_string_lossy()])
        .output()
        .await
        .map_err(|e| format!("tar list failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| !l.ends_with('/'))
        .take(500)
        .map(String::from)
        .collect())
}

pub fn validate_archive_inner_path(inner_path: &str) -> Result<&str, String> {
    let inner = inner_path.trim();
    if inner.is_empty()
        || inner.contains("..")
        || inner.starts_with('/')
        || inner.starts_with('-')
        || inner.contains('\\')
        || inner.contains('\0')
    {
        return Err("Invalid file path inside backup archive".into());
    }
    Ok(inner)
}

/// File-Level Restore: extract a single file from a backup archive into memory for download.
pub async fn extract_backup_file(storage: Option<&str>, name: &str, inner_path: &str) -> Result<Vec<u8>, String> {
    let clean = sanitize_filename(name)?;
    let inner = validate_archive_inner_path(inner_path)?;
    let path = backups_dir_for(storage).join(&clean);
    if !path.exists() {
        return Err(format!("Backup '{clean}' not found"));
    }
    let zflag = if clean.ends_with(".gz") { "-z" } else { "--zstd" };
    let out = tokio::process::Command::new("tar")
        .args([zflag, "-xOf", &path.to_string_lossy(), "--", inner])
        .output()
        .await
        .map_err(|e| format!("tar extract failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(out.stdout)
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
            "arch: amd64\ncores: 4\nhostname: hermes\nmemory: 2048\nrootfs: local-lvm:vm-100-disk-0,size=20G\nfeatures: nesting=1\nnet0: name=eth0,bridge=vmbr0,ip=192.168.100.12/24,gw=192.168.100.1\nonboot: 1\n",
        );
        assert_eq!(parse_pct_rootfs_gb("rootfs: local-lvm:vm-100-disk-0,size=20G\n"), Some(20));
        assert_eq!(parse_pct_rootfs_gb("rootfs: local:101,size=20.5G\n"), Some(21));
        assert_eq!(parse_pct_rootfs_gb("rootfs: tank:subvol-101,size=4096M\n"), Some(4));
        assert_eq!(parse_pct_rootfs_gb("rootfs: tank:subvol-101,size=1T\n"), Some(1024));
        assert!(cfg.contains("lxc.uts.name = hermes"));
        assert!(cfg.contains("lxc.cgroup2.memory.max = 2048M"));
        assert!(cfg.contains("lxc.cgroup2.cpu.max = 400000 100000"));
        assert!(cfg.contains("lxc.net.0.name = eth0"));
        assert!(cfg.contains("lxc.net.0.ipv4.address = 192.168.100.12/24"));
        assert!(cfg.contains("lxc.net.0.ipv4.gateway = 192.168.100.1"));
        assert!(cfg.contains("lxc.apparmor.allow_nesting = 1"));
        assert!(cfg.contains("lxc.start.auto = 1"));
    }

    #[test]
    fn extracts_minimal_proxmox_vma_header_and_extent() {
        let dir = std::env::temp_dir().join("cero_vma_unit_test");
        let _ = fs::create_dir_all(&dir);
        let vma = dir.join("test.vma");
        let raw = dir.join("disk.raw");

        let mut hdr = vec![0u8; 16384];
        hdr[0..4].copy_from_slice(b"VMA\0");
        hdr[56..60].copy_from_slice(&(16384u32).to_be_bytes());
        let blob_off = 12288usize;
        hdr[48..52].copy_from_slice(&(blob_off as u32).to_be_bytes());
        hdr[52..56].copy_from_slice(&(2048u32).to_be_bytes());
        // Write blob 1 (config name) at ptr=1, blob 2 (config body) at ptr=32
        let cname = b"qemu-server.conf\0";
        hdr[blob_off + 1..blob_off + 3].copy_from_slice(&(cname.len() as u16).to_le_bytes());
        hdr[blob_off + 3..blob_off + 3 + cname.len()].copy_from_slice(cname);
        let cbody = b"name: migrated-win\ncores: 4\nmemory: 4096\nbios: ovmf\n";
        hdr[blob_off + 32..blob_off + 34].copy_from_slice(&(cbody.len() as u16).to_le_bytes());
        hdr[blob_off + 34..blob_off + 34 + cbody.len()].copy_from_slice(cbody);
        hdr[2044..2048].copy_from_slice(&1u32.to_be_bytes());
        hdr[3068..3072].copy_from_slice(&32u32.to_be_bytes());
        // dev_id = 1 size = 4096 at 4096 + dev_id * 32
        hdr[4096 + 32 + 8..4096 + 32 + 16].copy_from_slice(&4096u64.to_be_bytes());

        let mut ext = vec![0u8; 512 + 4096];
        ext[0..4].copy_from_slice(b"VMAE");
        ext[6..8].copy_from_slice(&1u16.to_be_bytes());
        ext[40..42].copy_from_slice(&1u16.to_be_bytes()); // mask bit 0 at blockinfo[0]
        ext[43] = 1; // dev_id = 1
        ext[512..516].copy_from_slice(b"CERO");

        let mut bytes = hdr;
        bytes.extend_from_slice(&ext);
        fs::write(&vma, bytes).unwrap();

        let (conf, sz) = extract_vma_file(&vma, &raw).unwrap();
        assert!(conf.contains("name: migrated-win"));
        assert!(sz >= 4096);
        let disk_head = fs::read(&raw).unwrap();
        assert_eq!(&disk_head[0..4], b"CERO");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn preserves_pct_protection_tags_and_enforces_backup_lock() {
        let cfg = build_lxc_config_from_pct(
            "app1",
            "arch: amd64\ncores: 2\nmemory: 1024\nunprivileged: 1\nprotection: 1\ntags: prod;web\n# cero-ctid: 105\nnet0: name=eth0,bridge=vmbr0,ip=10.0.0.5/24,ip6=fd00::5/64,tag=20,rate=50\n",
        );
        assert!(cfg.contains("lxc.idmap = u 0 100000 65536"));
        assert!(cfg.contains("# cero-protection: 1"));
        assert!(cfg.contains("# cero-tags: prod,web"));
        assert!(cfg.contains("# cero-ctid: 105"));
        assert!(cfg.contains("lxc.net.0.ipv6.address = fd00::5/64"));
        assert!(cfg.contains("# cero-vlan: 20"));
        assert!(cfg.contains("# cero-rate: 50"));

        let dir = std::env::temp_dir().join("cero_bak_protect_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("test-bak.tar.zst"), b"dummy").unwrap();
        let locked = set_backup_protection_in_dir(&dir, "test-bak.tar.zst", Some(true), Some("keep gold".into())).unwrap();
        assert!(locked.protected);
        assert_eq!(locked.notes, "keep gold");
        assert!(delete_backup_in_dir(&dir, "test-bak.tar.zst").is_err());
        let unlocked = set_backup_protection_in_dir(&dir, "test-bak.tar.zst", Some(false), None).unwrap();
        assert!(!unlocked.protected);
        assert!(delete_backup_in_dir(&dir, "test-bak.tar.zst").is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_gfs_calendar_retention() {
        let day = 86400u64;
        let base = 1_700_000_000u64;
        let items = vec![
            BackupEntry { name: "b0".into(), size_bytes: 1, modified_at: base, protected: false, notes: String::new() },
            BackupEntry { name: "b1".into(), size_bytes: 1, modified_at: base - 10, protected: false, notes: String::new() },
            BackupEntry { name: "b2".into(), size_bytes: 1, modified_at: base - day, protected: false, notes: String::new() },
            BackupEntry { name: "b3".into(), size_bytes: 1, modified_at: base - 10 * day, protected: false, notes: String::new() },
            BackupEntry { name: "b4".into(), size_bytes: 1, modified_at: base - 45 * day, protected: false, notes: String::new() },
        ];
        let del = select_gfs_to_delete(&items, 1, 2, 1, 1);
        assert!(del.contains(&"b1".to_string()));
        assert!(!del.contains(&"b0".to_string()));
        assert!(!del.contains(&"b2".to_string()));
    }

    #[test]
    fn evaluates_schedule_start_time_window() {
        let day0 = 1_700_000_000u64 / 86400 * 86400;
        assert!(!schedule_is_due(day0 + 3600, 0, 24, "02:00"));
        assert!(schedule_is_due(day0 + 7200, 0, 24, "02:00"));
        assert!(!schedule_is_due(day0 + 7300, day0 + 7205, 24, "02:00"));
        assert!(schedule_is_due(day0 + 86400 + 7200, day0 + 7205, 24, "02:00"));
        assert!(!schedule_is_due(day0 + 86400 + 7200, day0 + 7205, 168, "02:00"));
        assert!(schedule_is_due(day0 + 7 * 86400 + 7200, day0 + 7205, 168, "02:00"));
        assert!(schedule_is_due(day0 + 6 * 3600, day0, 6, "02:00"));
    }

    #[test]
    fn parses_pbs_repo_and_validates_jobs() {
        assert_eq!(
            parse_pbs_repo("backup@pbs!cero@10.0.0.5:datastore1"),
            Some(("backup@pbs!cero".into(), "10.0.0.5".into(), "datastore1".into()))
        );
        assert_eq!(
            parse_pbs_repo("https://pbs.lan:8007/main"),
            Some(("".into(), "pbs.lan:8007".into(), "main".into()))
        );
        assert!(parse_pbs_repo("--evil@host:ds").is_none());
        assert!(parse_pbs_repo("host:../escape").is_none());
        let bad_kind = AddPbsJobRequest {
            kind: "shell".into(), repository: Some("a@b:c".into()), namespace: None, source_repo: None,
            keep_last: None, keep_daily: None, keep_weekly: None, keep_monthly: None, interval_hours: None, enabled: None,
        };
        assert!(validate_pbs_job_req(&bad_kind).is_err());
        let bad_ns = AddPbsJobRequest {
            kind: "verify".into(), repository: Some("a@b:c".into()), namespace: Some("--flag".into()), source_repo: None,
            keep_last: None, keep_daily: None, keep_weekly: None, keep_monthly: None, interval_hours: Some(12), enabled: Some(true),
        };
        assert!(validate_pbs_job_req(&bad_ns).is_err());
        let ok = AddPbsJobRequest {
            kind: "gc".into(), repository: Some("user@pbs@10.0.0.2:ds".into()), namespace: Some("prod".into()), source_repo: None,
            keep_last: Some(5), keep_daily: Some(7), keep_weekly: None, keep_monthly: None, interval_hours: Some(0), enabled: Some(true),
        };
        let j = validate_pbs_job_req(&ok).unwrap();
        assert_eq!(j.interval_hours, 1);
    }

    #[test]
    fn rejects_tar_option_injection_and_traversal() {
        assert!(validate_archive_inner_path("--to-command=id").is_err());
        assert!(validate_archive_inner_path("-x").is_err());
        assert!(validate_archive_inner_path("../etc/passwd").is_err());
        assert!(validate_archive_inner_path("/etc/passwd").is_err());
        assert!(validate_archive_inner_path("etc\\passwd").is_err());
        assert_eq!(validate_archive_inner_path("./etc/hostname").unwrap(), "./etc/hostname");
    }
}
