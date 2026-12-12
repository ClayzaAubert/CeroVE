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

pub fn list_pools() -> Vec<StoragePool> {
    let mut out = vec![StoragePool {
        id: "local".into(),
        kind: "dir".into(),
        target: DATA_ROOT.into(),
        mountpoint: DATA_ROOT.into(),
        content: "images, isos, backups, templates".into(),
    }];
    out.extend(load_custom_pools());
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
