use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;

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

pub fn validate_external_http_url(url: &str) -> Result<(), String> {
    let u = url.trim();
    let rest = u
        .strip_prefix("https://")
        .or_else(|| u.strip_prefix("http://"))
        .ok_or_else(|| "URL must start with http:// or https://".to_string())?;
    if u.chars().any(|c| c.is_ascii_control() || c.is_whitespace()) {
        return Err("URL must not contain whitespace or control characters".into());
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err("Invalid URL authority".into());
    }
    let host_raw = if let Some(inner) = authority.strip_prefix('[') {
        inner.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    let host = host_raw.to_ascii_lowercase();
    let blocked = host.is_empty()
        || host == "localhost"
        || host.ends_with(".localhost")
        || host.starts_with("127.")
        || host == "0.0.0.0"
        || host.starts_with("0.")
        || host.starts_with("169.254.")
        || host == "::1"
        || host == "::"
        || host.starts_with("fe80:")
        || host.starts_with("::ffff:127.")
        || host.starts_with("::ffff:169.254.")
        || host.starts_with("::ffff:0.");
    if blocked {
        return Err(format!("Refusing download from loopback or link-local host '{host_raw}'"));
    }
    Ok(())
}

pub async fn download_iso_in(storage: Option<&str>, req: DownloadIsoRequest) -> Result<String, String> {
    let dir = isos_dir_for(storage);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    validate_external_http_url(&req.url)?;
    let filename = sanitize_filename(&req.filename)?;
    let target = dir.join(&filename);

    let out = tokio::process::Command::new("curl")
        .args([
            "-fsSL",
            "--proto", "=http,https",
            "--proto-redir", "=http,https",
            "--max-redirs", "5",
            "-o", &target.to_string_lossy(),
            "--",
            &req.url,
        ])
        .output()
        .await
        .map_err(|e| format!("curl failed: {e}"))?;

    if !out.status.success() {
        let _ = fs::remove_file(&target);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(filename)
}

#[derive(Debug, Clone, Serialize)]
pub struct PoolVolumeEntry {
    pub filename: String,
    pub size_bytes: u64,
    pub format: String,
    pub owner: Option<String>,
}

pub fn images_dir_for(storage: Option<&str>) -> std::path::PathBuf {
    crate::storage_pools::pool_root_checked(storage).unwrap_or_else(|_| crate::storage_pools::pool_root(None)).join("images")
}

pub fn list_pool_volumes_in(storage: Option<&str>) -> Vec<PoolVolumeEntry> {
    let mut owners: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let pool_id = storage.unwrap_or("local");
    let images_dir = crate::storage_pools::pool_root(storage).join("images");
    for v in crate::kvm::list_vms().unwrap_or_default() {
        let vm_lbl = format!("VM {} ({})", v.config.id, v.config.name);
        if v.config.storage == pool_id {
            owners.insert(format!("vm-{}.qcow2", v.config.id), vm_lbl.clone());
            owners.insert(format!("vm-{}-disk-0", v.config.id), vm_lbl.clone());
        }
        if pool_id == "local" {
            owners.insert(format!("vm-{}-cloudinit.iso", v.config.id), vm_lbl.clone());
            owners.insert(format!("vm-{}-efivars.qcow2", v.config.id), vm_lbl.clone());
            owners.insert(format!("vm-{}-efivars.fd", v.config.id), vm_lbl.clone());
        }
        for (idx, _) in v.config.extra_disks.iter().enumerate() {
            let (st, _) = crate::kvm::extra_disk_storage_and_bus(&v.config, idx);
            if st == pool_id {
                owners.insert(format!("vm-{}-disk-{}.qcow2", v.config.id, idx + 1), vm_lbl.clone());
                owners.insert(format!("vm-{}-disk-{}", v.config.id, idx + 1), vm_lbl.clone());
            }
        }
    }
    for c in crate::lxc::list_containers().unwrap_or_default() {
        let ct_lbl = format!("CT {} ({})", c.ctid, c.name);
        let rp = std::path::Path::new(&c.rootfs_path);
        if rp.parent() == Some(images_dir.as_path()) {
            if let Some(fnm) = rp.file_name().and_then(|s| s.to_str()) {
                owners.insert(fnm.to_string(), ct_lbl.clone());
            }
        }
        for row in c.mp_volumes {
            if let Some(p) = row.split('|').nth(1) {
                let mp_p = std::path::Path::new(p);
                if mp_p.parent() == Some(images_dir.as_path()) {
                    if let Some(fnm) = mp_p.file_name().and_then(|s| s.to_str()) {
                        owners.insert(fnm.to_string(), ct_lbl.clone());
                    }
                }
            }
        }
    }
    let Some(pool) = crate::storage_pools::get_pool(pool_id) else {
        let Ok(root) = crate::storage_pools::pool_root_checked(storage) else {
            return Vec::new();
        };
        return list_dir_pool_volumes(&root, &owners);
    };
    if pool.kind == "zfs" && !pool.target.trim_matches('/').is_empty() {
        let mut zout = Vec::new();
        if let Ok(o) = Command::new("zfs")
            .args(["list", "-H", "-p", "-t", "volume", "-o", "name,volsize", "-r", pool.target.trim_matches('/')])
            .output()
        {
            if o.status.success() {
                for line in String::from_utf8_lossy(&o.stdout).lines() {
                    let mut cols = line.split('\t');
                    if let (Some(ds), Some(sz)) = (cols.next(), cols.next()) {
                        let name = ds.trim().rsplit('/').next().unwrap_or(ds.trim()).to_string();
                        zout.push(PoolVolumeEntry {
                            filename: name.clone(),
                            size_bytes: sz.trim().parse::<u64>().unwrap_or(0),
                            format: "zvol".into(),
                            owner: owners.get(&format!("{name}.qcow2")).cloned().or_else(|| owners.get(&name).cloned()),
                        });
                    }
                }
            }
        }
        let dir_vols = list_dir_pool_volumes(std::path::Path::new(&pool.mountpoint), &owners);
        zout.extend(dir_vols);
        zout.sort_by(|a, b| a.filename.cmp(&b.filename));
        return zout;
    }
    if pool.kind == "lvmthin" && !pool.target.trim_matches('/').is_empty() {
        let mut lout = Vec::new();
        let vg = pool.target.trim_matches('/');
        if let Ok(o) = Command::new("lvs")
            .args(["--noheadings", "--units", "b", "--nosuffix", "-o", "lv_name,lv_size", vg])
            .output()
        {
            if o.status.success() {
                for line in String::from_utf8_lossy(&o.stdout).lines() {
                    let cols: Vec<&str> = line.split_whitespace().collect();
                    if cols.len() >= 2 && cols[0] != "data" && cols[0] != "thinpool" {
                        let name = cols[0].to_string();
                        let sz = cols[1].trim_end_matches('.').parse::<u64>().unwrap_or(0);
                        lout.push(PoolVolumeEntry {
                            filename: name.clone(),
                            size_bytes: sz,
                            format: "lvmthin".into(),
                            owner: owners.get(&format!("{name}.qcow2")).cloned().or_else(|| owners.get(&name).cloned()),
                        });
                    }
                }
            }
        }
        lout.sort_by(|a, b| a.filename.cmp(&b.filename));
        return lout;
    }
    let Ok(root) = crate::storage_pools::pool_root_checked(storage) else {
        return Vec::new();
    };
    list_dir_pool_volumes(&root, &owners)
}

fn list_dir_pool_volumes(
    root: &std::path::Path,
    owners: &std::collections::HashMap<String, String>,
) -> Vec<PoolVolumeEntry> {
    let dir = root.join("images");
    let _ = fs::create_dir_all(&dir);
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    if let Some(name) = e.file_name().to_str() {
                        let fmt = if name.ends_with(".qcow2") { "qcow2" } else if name.ends_with(".raw") { "raw" } else { "file" };
                        out.push(PoolVolumeEntry {
                            filename: name.to_string(),
                            size_bytes: m.len(),
                            format: fmt.into(),
                            owner: owners.get(name).cloned(),
                        });
                    }
                }
            }
        }
    }
    out.sort_by(|a, b| a.filename.cmp(&b.filename));
    out
}

pub fn delete_orphan_volume_in(storage: Option<&str>, filename: &str) -> Result<(), String> {
    let root = crate::storage_pools::pool_root_checked(storage)?;
    let clean = sanitize_filename(filename)?;
    let vols = list_pool_volumes_in(storage);
    if let Some(v) = vols.iter().find(|v| v.filename == clean) {
        if let Some(ref own) = v.owner {
            return Err(format!("Volume '{clean}' is still attached to {own}"));
        }
    }
    fs::remove_file(root.join("images").join(&clean)).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct SnippetEntry {
    pub name: String,
    pub size_bytes: u64,
}

pub fn snippets_dir_for(storage: Option<&str>) -> std::path::PathBuf {
    crate::storage_pools::pool_root(storage).join("snippets")
}

pub fn list_snippets_in(storage: Option<&str>) -> Vec<SnippetEntry> {
    let dir = snippets_dir_for(storage);
    let _ = fs::create_dir_all(&dir);
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for e in entries.flatten() {
            if let Ok(m) = e.metadata() {
                if m.is_file() {
                    if let Some(name) = e.file_name().to_str() {
                        out.push(SnippetEntry { name: name.to_string(), size_bytes: m.len() });
                    }
                }
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn read_snippet_in(storage: Option<&str>, name: &str) -> Result<String, String> {
    let clean = sanitize_filename(name)?;
    fs::read_to_string(snippets_dir_for(storage).join(clean)).map_err(|e| e.to_string())
}

pub fn save_snippet_in(storage: Option<&str>, name: &str, content: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    let dir = snippets_dir_for(storage);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(clean), content).map_err(|e| e.to_string())
}

pub fn delete_snippet_in(storage: Option<&str>, name: &str) -> Result<(), String> {
    let clean = sanitize_filename(name)?;
    fs::remove_file(snippets_dir_for(storage).join(clean)).map_err(|e| e.to_string())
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

    #[test]
    fn validates_external_download_urls() {
        assert!(validate_external_http_url("https://releases.ubuntu.com/ubuntu-24.04.iso").is_ok());
        assert!(validate_external_http_url("http://192.168.100.5/debian.iso").is_ok());
        assert!(validate_external_http_url("http://127.0.0.1:85/api/v1/users").is_err());
        assert!(validate_external_http_url("http://169.254.169.254/latest/meta-data/").is_err());
        assert!(validate_external_http_url("http://[::1]:8006/").is_err());
        assert!(validate_external_http_url("http://localhost/").is_err());
        assert!(validate_external_http_url("file:///etc/passwd").is_err());
    }
}
