use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;

use crate::kvm::{ensure_dirs, isos_dir};

#[derive(Debug, Clone, Serialize)]
pub struct IsoEntry {
    pub name: String,
    pub size_bytes: u64,
}

#[derive(Debug, Deserialize)]
pub struct DownloadIsoRequest {
    pub url: String,
    pub filename: String,
}

pub fn sanitize_filename(raw: &str) -> Result<String, String> {
    let base = raw.trim();
    if base.is_empty()
        || base.contains('/')
        || base.contains('\\')
        || base.contains("..")
        || !base
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    {
        return Err("Invalid filename".into());
    }
    Ok(base.to_string())
}

pub fn isos_dir_for(storage: Option<&str>) -> std::path::PathBuf {
    crate::storage_pools::pool_root(storage).join("isos")
}

pub fn list_isos() -> Result<Vec<IsoEntry>, String> {
    list_isos_in(None)
}

pub fn list_isos_in(storage: Option<&str>) -> Result<Vec<IsoEntry>, String> {
    let dir = isos_dir_for(storage);
    let _ = fs::create_dir_all(&dir);
    let mut out = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                if let Some(name) = entry.file_name().to_str() {
                    out.push(IsoEntry {
                        name: name.to_string(),
                        size_bytes: meta.len(),
                    });
                }
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

pub fn delete_iso(name: &str) -> Result<(), String> {
    delete_iso_in(None, name)
}

pub fn delete_iso_in(storage: Option<&str>, name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    fs::remove_file(isos_dir_for(storage).join(clean)).map_err(|e| e.to_string())
}

pub async fn download_iso(req: DownloadIsoRequest) -> Result<String, String> {
    download_iso_in(None, req).await
}

pub async fn download_iso_in(storage: Option<&str>, req: DownloadIsoRequest) -> Result<String, String> {
    let dir = isos_dir_for(storage);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if !req.url.starts_with("http://") && !req.url.starts_with("https://") {
        return Err("URL must start with http:// or https://".into());
    }
    let filename = sanitize_filename(&req.filename)?;
    let target = dir.join(&filename);

    let out = tokio::process::Command::new("curl")
        .args(["-fsSL", "-o", &target.to_string_lossy(), &req.url])
        .output()
        .await
        .map_err(|e| format!("curl failed: {e}"))?;

    if !out.status.success() {
        let _ = fs::remove_file(&target);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(filename)
}

pub fn list_block_disks() -> Vec<String> {
    let Ok(out) = Command::new("lsblk").args(["-dnpo", "NAME,SIZE,MODEL"]).output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_iso_filenames() {
        assert_eq!(sanitize_filename("ubuntu-24.04.iso").unwrap(), "ubuntu-24.04.iso");
        assert!(sanitize_filename("../etc/passwd").is_err());
        assert!(sanitize_filename("bad name.iso").is_err());
    }
}
