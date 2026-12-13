use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

use crate::kvm::{sanitize_tag, DATA_ROOT};

const POOLS_FILE: &str = "/etc/cero-ve/storage.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoragePool {
    pub id: String,
    pub kind: String,
    pub target: String,
    pub mountpoint: String,
    pub content: String,
    #[serde(default)]
    pub used_bytes: u64,
    #[serde(default)]
    pub total_bytes: u64,
}

#[derive(Debug, Deserialize)]
pub struct AddPoolRequest {
    pub id: String,
    pub kind: String,
    pub target: String,
    pub content: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ZfsPoolInfo {
    pub name: String,
    pub size: String,
    pub alloc: String,
    pub free: String,
    pub health: String,
}

fn load_custom_pools() -> Vec<StoragePool> {
    fs::read_to_string(POOLS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_custom_pools(list: &[StoragePool]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(POOLS_FILE, json).map_err(|e| e.to_string())
}

pub fn pool_root(storage_id: Option<&str>) -> std::path::PathBuf {
    let id = storage_id.map(str::trim).unwrap_or("local");
    if id.is_empty() || id == "local" {
        return std::path::PathBuf::from(DATA_ROOT);
    }
    if let Some(p) = load_custom_pools().into_iter().find(|p| p.id == id) {
        if !p.mountpoint.is_empty() && !p.mountpoint.starts_with("/dev/") {
            return std::path::PathBuf::from(p.mountpoint);
        }
    }
    std::path::PathBuf::from(DATA_ROOT)
}

fn mount_usage(path: &str) -> (u64, u64) {
    let Ok(out) = Command::new("df").args(["-B1", "--output=used,size", path]).output() else {
        return (0, 0);
    };
    if !out.status.success() {
        return (0, 0);
    }
    if let Some(line) = String::from_utf8_lossy(&out.stdout).lines().nth(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 2 {
            let u = cols[0].parse::<u64>().unwrap_or(0);
            let t = cols[1].parse::<u64>().unwrap_or(0);
            return (u, t);
        }
    }
    (0, 0)
}

pub fn list_pools() -> Vec<StoragePool> {
    let mut out = vec![StoragePool {
        id: "local".into(),
        kind: "dir".into(),
        target: DATA_ROOT.into(),
        mountpoint: DATA_ROOT.into(),
        content: "images, isos, backups, templates".into(),
        used_bytes: 0,
        total_bytes: 0,
    }];
    out.extend(load_custom_pools());
    for p in &mut out {
        let (u, t) = mount_usage(&p.mountpoint);
        p.used_bytes = u;
        p.total_bytes = t;
    }
    out
}

pub fn add_pool(req: AddPoolRequest) -> Result<StoragePool, String> {
    let id = sanitize_tag(&req.id)?;
    if id == "local" {
        return Err("Cannot overwrite built-in 'local' pool".into());
    }
    let kind = match req.kind.trim() {
        "dir" | "nfs" | "cifs" | "zfs" | "lvmthin" => req.kind.trim().to_string(),
        _ => return Err("Storage type must be dir, nfs, cifs, zfs, or lvmthin".into()),
    };
    let target = req.target.trim().to_string();
    if target.is_empty() || target.contains('\n') || target.contains('\r') {
        return Err("Invalid storage target".into());
    }
    let mut list = load_custom_pools();
    if list.iter().any(|p| p.id == id) {
        return Err(format!("Storage pool '{id}' already exists"));
    }

    let mountpoint = match kind.as_str() {
        "dir" => {
            fs::create_dir_all(&target).map_err(|e| format!("Failed creating {target}: {e}"))?;
            target.clone()
        }
        "nfs" => {
            let mp = format!("/mnt/cero-storage/{id}");
            fs::create_dir_all(&mp).map_err(|e| e.to_string())?;
            let out = Command::new("mount")
                .args(["-t", "nfs", &target, &mp])
                .output()
                .map_err(|e| format!("mount nfs failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            mp
        }
        "cifs" => {
            let mp = format!("/mnt/cero-storage/{id}");
            fs::create_dir_all(&mp).map_err(|e| e.to_string())?;
            let opts = match (
                req.username.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                req.password.as_deref(),
            ) {
                (Some(u), Some(p)) => format!("username={u},password={p}"),
                _ => "guest".into(),
            };
            let out = Command::new("mount")
                .args(["-t", "cifs", &target, &mp, "-o", &opts])
                .output()
                .map_err(|e| format!("mount cifs failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            mp
        }
        "zfs" => format!("/{target}"),
        _ => format!("/dev/{target}"),
    };

    let pool = StoragePool {
        id,
        kind,
        target,
        mountpoint,
        content: req
            .content
            .filter(|c| !c.trim().is_empty())
            .unwrap_or_else(|| "images, backups".into()),
        used_bytes: 0,
        total_bytes: 0,
    };
    list.push(pool.clone());
    save_custom_pools(&list)?;
    Ok(pool)
}

pub fn delete_pool(id: &str) -> Result<(), String> {
    if id == "local" {
        return Err("Cannot delete built-in 'local' pool".into());
    }
    let mut list = load_custom_pools();
    if let Some(pool) = list.iter().find(|p| p.id == id) {
        if (pool.kind == "nfs" || pool.kind == "cifs") && Path::new(&pool.mountpoint).exists() {
            let _ = Command::new("umount").arg(&pool.mountpoint).status();
        }
    }
    list.retain(|p| p.id != id);
    save_custom_pools(&list)
}

pub fn list_zfs_pools() -> Vec<ZfsPoolInfo> {
    let Ok(out) = Command::new("zpool")
        .args(["list", "-H", "-o", "name,size,alloc,free,health"])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() >= 5 {
                Some(ZfsPoolInfo {
                    name: cols[0].into(),
                    size: cols[1].into(),
                    alloc: cols[2].into(),
                    free: cols[3].into(),
                    health: cols[4].into(),
                })
            } else {
                None
            }
        })
        .collect()
}

pub fn zfs_scrub(pool: &str) -> Result<String, String> {
    let clean = sanitize_tag(pool)?;
    let out = Command::new("zpool")
        .args(["scrub", &clean])
        .output()
        .map_err(|e| format!("zpool scrub failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(format!("ZFS scrub started on '{clean}'"))
}

pub fn list_zfs_snapshots() -> Vec<String> {
    let Ok(out) = Command::new("zfs")
        .args(["list", "-H", "-t", "snapshot", "-o", "name,used,creation"])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

pub fn create_zfs_snapshot(dataset: &str, snap: &str) -> Result<String, String> {
    let ds = dataset.trim();
    if ds.is_empty() || !ds.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.')) {
        return Err("Invalid ZFS dataset".into());
    }
    let clean_snap = sanitize_tag(snap)?;
    let target = format!("{ds}@{clean_snap}");
    let out = Command::new("zfs")
        .args(["snapshot", &target])
        .output()
        .map_err(|e| format!("zfs snapshot failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(format!("Created ZFS snapshot '{target}'"))
}
