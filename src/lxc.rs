use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

use crate::kvm::{sanitize_tag, DATA_ROOT};

#[derive(Debug, Clone, Serialize)]
pub struct LxcTemplateView {
    pub id: String,
    pub dist: String,
    pub release: String,
    pub arch: String,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContainerView {
    pub name: String,
    pub state: String,
    pub ipv4: String,
    pub autostart: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateContainerRequest {
    pub name: String,
    pub dist: String,
    pub release: String,
    pub arch: Option<String>,
}

pub fn list_containers() -> Result<Vec<ContainerView>, String> {
    let Ok(out) = Command::new("lxc-ls")
        .args(["-f", "-F", "NAME,STATE,IPV4,AUTOSTART"])
        .output()
    else {
        return Ok(Vec::new());
    };
    if !out.status.success() {
        return Ok(Vec::new());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(parse_lxc_ls(&text))
}

pub fn parse_lxc_ls(output: &str) -> Vec<ContainerView> {
    let mut list = Vec::new();
    for line in output.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            list.push(ContainerView {
                name: cols[0].to_string(),
                state: cols[1].to_lowercase(),
                ipv4: cols[2].to_string(),
                autostart: cols[3] == "1" || cols[3].eq_ignore_ascii_case("yes"),
            });
        }
    }
    list
}

pub fn create_container(req: CreateContainerRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    let dist = sanitize_tag(&req.dist)?;
    let release = sanitize_tag(&req.release)?;
    let arch = sanitize_tag(req.arch.as_deref().unwrap_or("amd64"))?;

    let out = Command::new("lxc-create")
        .args([
            "-n", &name,
            "-t", "download",
            "--",
            "-d", &dist,
            "-r", &release,
            "-a", &arch,
        ])
        .output()
        .map_err(|e| format!("lxc-create failed: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn list_lxc_templates() -> Vec<LxcTemplateView> {
    let cache_dir = Path::new(DATA_ROOT).join("template/cache");
    let catalog = [
        ("debian", "trixie"),
        ("debian", "bookworm"),
        ("ubuntu", "noble"),
        ("ubuntu", "jammy"),
        ("alpine", "3.21"),
        ("rockylinux", "9"),
    ];
    catalog
        .iter()
        .map(|(dist, rel)| {
            let id = format!("{dist}-{rel}-amd64");
            let cached = cache_dir.join(format!("{id}.tar.xz")).exists();
            LxcTemplateView {
                id,
                dist: (*dist).into(),
                release: (*rel).into(),
                arch: "amd64".into(),
                cached,
            }
        })
        .collect()
}

pub async fn download_lxc_template(dist: &str, release: &str) -> Result<String, String> {
    let d = sanitize_tag(dist)?;
    let r = release.trim();
    if r.is_empty() || !r.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_') {
        return Err("Invalid release name".into());
    }
    let cache_dir = Path::new(DATA_ROOT).join("template/cache");
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let dest = cache_dir.join(format!("{d}-{r}-amd64.tar.xz"));
    // Fetch latest build path from images.linuxcontainers.org meta index
    let meta_url = format!("https://images.linuxcontainers.org/images/{d}/{r}/amd64/default/");
    let index_out = tokio::process::Command::new("curl")
        .args(["-fsSL", &meta_url])
        .output()
        .await
        .map_err(|e| format!("curl index failed: {e}"))?;
    if !index_out.status.success() {
        return Err(format!("Template {d}/{r} not found on images.linuxcontainers.org"));
    }
    let html = String::from_utf8_lossy(&index_out.stdout);
    let latest = html
        .split("href=\"")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .filter(|s| s.ends_with('/') && s.starts_with("20"))
        .last()
        .ok_or_else(|| "Could not resolve latest template build directory".to_string())?;
    let tar_url = format!("{meta_url}{latest}rootfs.tar.xz");
    let dl = tokio::process::Command::new("curl")
        .args(["-fsSL", "-o", &dest.to_string_lossy(), &tar_url])
        .output()
        .await
        .map_err(|e| format!("curl download failed: {e}"))?;
    if !dl.status.success() {
        let _ = fs::remove_file(&dest);
        return Err(String::from_utf8_lossy(&dl.stderr).trim().to_string());
    }
    Ok(dest.to_string_lossy().to_string())
}

pub fn container_action(name: &str, action: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let (bin, args): (&str, Vec<&str>) = match action {
        "start" => ("lxc-start", vec!["-n", &clean, "-d"]),
        "stop" => ("lxc-stop", vec!["-n", &clean]),
        "kill" => ("lxc-stop", vec!["-n", &clean, "-k"]),
        "destroy" => ("lxc-destroy", vec!["-n", &clean, "-f"]),
        _ => return Err("Unsupported container action".into()),
    };

    let out = Command::new(bin)
        .args(&args)
        .output()
        .map_err(|e| format!("{bin} failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn list_lxc_templates() -> Vec<LxcTemplateView> {
    let cache_dir = Path::new(DATA_ROOT).join("template/cache");
    let catalog = [
        ("debian", "trixie"),
        ("debian", "bookworm"),
        ("ubuntu", "noble"),
        ("ubuntu", "jammy"),
        ("alpine", "3.21"),
        ("rockylinux", "9"),
    ];
    catalog
        .iter()
        .map(|(dist, rel)| {
            let id = format!("{dist}-{rel}-amd64");
            let cached = cache_dir.join(format!("{id}.tar.xz")).exists();
            LxcTemplateView {
                id,
                dist: (*dist).into(),
                release: (*rel).into(),
                arch: "amd64".into(),
                cached,
            }
        })
        .collect()
}

pub async fn download_lxc_template(dist: &str, release: &str) -> Result<String, String> {
    let d = sanitize_tag(dist)?;
    let r = release.trim();
    if r.is_empty() || !r.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_') {
        return Err("Invalid release name".into());
    }
    let cache_dir = Path::new(DATA_ROOT).join("template/cache");
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let dest = cache_dir.join(format!("{d}-{r}-amd64.tar.xz"));
    // Fetch latest build path from images.linuxcontainers.org meta index
    let meta_url = format!("https://images.linuxcontainers.org/images/{d}/{r}/amd64/default/");
    let index_out = tokio::process::Command::new("curl")
        .args(["-fsSL", &meta_url])
        .output()
        .await
        .map_err(|e| format!("curl index failed: {e}"))?;
    if !index_out.status.success() {
        return Err(format!("Template {d}/{r} not found on images.linuxcontainers.org"));
    }
    let html = String::from_utf8_lossy(&index_out.stdout);
    let latest = html
        .split("href=\"")
        .skip(1)
        .filter_map(|s| s.split('"').next())
        .filter(|s| s.ends_with('/') && s.starts_with("20"))
        .last()
        .ok_or_else(|| "Could not resolve latest template build directory".to_string())?;
    let tar_url = format!("{meta_url}{latest}rootfs.tar.xz");
    let dl = tokio::process::Command::new("curl")
        .args(["-fsSL", "-o", &dest.to_string_lossy(), &tar_url])
        .output()
        .await
        .map_err(|e| format!("curl download failed: {e}"))?;
    if !dl.status.success() {
        let _ = fs::remove_file(&dest);
        return Err(String::from_utf8_lossy(&dl.stderr).trim().to_string());
    }
    Ok(dest.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lxc_ls_output() {
        let sample = "NAME      STATE   IPV4          AUTOSTART\nweb-01    RUNNING 192.168.1.55  1\nredis-01  STOPPED -             0\n";
        let cts = parse_lxc_ls(sample);
        assert_eq!(cts.len(), 2);
        assert_eq!(cts[0].name, "web-01");
        assert_eq!(cts[0].state, "running");
        assert!(cts[0].autostart);
        assert_eq!(cts[1].state, "stopped");
    }
}
