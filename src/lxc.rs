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
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalTemplateView {
    pub name: String,
    pub format: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContainerView {
    pub name: String,
    pub state: String,
    pub ipv4: String,
    pub autostart: bool,
    pub cores: u32,
    pub memory_max_mb: u64,
    pub swap_max_mb: u64,
    pub memory_used_bytes: u64,
    pub bridge: String,
    pub arch: String,
    pub unprivileged: bool,
    pub dns: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateContainerRequest {
    pub name: String,
    pub dist: String,
    pub release: String,
    pub arch: Option<String>,
    pub cores: Option<u32>,
    pub memory_mb: Option<u64>,
    pub swap_mb: Option<u64>,
    pub bridge: Option<String>,
    pub ip_cidr: Option<String>,
    pub gateway: Option<String>,
    pub dns: Option<String>,
    pub password: Option<String>,
    pub onboot: Option<bool>,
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
            let name = cols[0].to_string();
            let (cores, memory_max_mb, swap_max_mb, bridge, arch, unprivileged) =
                read_ct_config_meta(&name);
            let memory_used_bytes = read_ct_memory_used(&name);
            let dns = read_ct_dns(&name);
            list.push(ContainerView {
                name,
                state: cols[1].to_lowercase(),
                ipv4: cols[2].to_string(),
                autostart: cols[3] == "1" || cols[3].eq_ignore_ascii_case("yes"),
                cores,
                memory_max_mb,
                swap_max_mb,
                memory_used_bytes,
                bridge,
                arch,
                unprivileged,
                dns,
            });
        }
    }
    list
}

fn read_ct_config_meta(name: &str) -> (u32, u64, u64, String, String, bool) {
    let mut cores = 1u32;
    let mut mem = 512u64;
    let mut swap = 0u64;
    let mut bridge = "vmbr0".to_string();
    let mut arch = "amd64".to_string();
    let mut unpriv = false;
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let line = line.trim();
            if let Some((k, v)) = line.split_once('=') {
                let k = k.trim();
                let v = v.trim();
                match k {
                    "lxc.cgroup2.memory.max" => {
                        if let Ok(n) = v.trim_end_matches('M').parse::<u64>() {
                            mem = n;
                        }
                    }
                    "lxc.cgroup2.memory.swap.max" => {
                        if let Ok(n) = v.trim_end_matches('M').parse::<u64>() {
                            swap = n;
                        }
                    }
                    "lxc.cgroup2.cpu.max" => {
                        if let Some(first) = v.split_whitespace().next() {
                            if let Ok(quota) = first.parse::<u32>() {
                                cores = (quota / 100_000).max(1);
                            }
                        }
                    }
                    "lxc.net.0.link" if !v.is_empty() => bridge = v.to_string(),
                    "lxc.arch" if !v.is_empty() => arch = v.to_string(),
                    "lxc.idmap" => unpriv = true,
                    _ => {}
                }
            }
        }
    }
    (cores, mem, swap, bridge, arch, unpriv)
}

fn read_ct_memory_used(name: &str) -> u64 {
    for p in [
        format!("/sys/fs/cgroup/lxc.payload.{name}/memory.current"),
        format!("/sys/fs/cgroup/lxc/{name}/memory.current"),
    ] {
        if let Ok(raw) = fs::read_to_string(p) {
            if let Ok(b) = raw.trim().parse::<u64>() {
                return b;
            }
        }
    }
    0
}

fn read_ct_dns(name: &str) -> String {
    fs::read_to_string(format!("/var/lib/lxc/{name}/rootfs/etc/resolv.conf"))
        .ok()
        .map(|s| {
            s.lines()
                .filter_map(|l| l.trim().strip_prefix("nameserver "))
                .map(str::trim)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "use host settings".into())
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

    // Apply Proxmox-style CT resource, network, autostart, and DNS settings to LXC config
    let cfg_path = format!("/var/lib/lxc/{name}/config");
    if let Ok(mut cfg) = fs::read_to_string(&cfg_path) {
        if let Some(mem) = req.memory_mb {
            cfg.push_str(&format!("\nlxc.cgroup2.memory.max = {}M\n", mem.max(128)));
        }
        if let Some(swap) = req.swap_mb {
            cfg.push_str(&format!("lxc.cgroup2.memory.swap.max = {}M\n", swap));
        }
        if let Some(cores) = req.cores {
            cfg.push_str(&format!("lxc.cgroup2.cpu.max = {}00000 100000\n", cores.clamp(1, 64)));
        }
        if let Some(br) = req.bridge.as_deref().and_then(|b| sanitize_tag(b).ok()) {
            cfg.push_str(&format!("lxc.net.0.link = {br}\n"));
        }
        if let Some(ip) = req.ip_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            cfg.push_str(&format!("lxc.net.0.ipv4.address = {ip}\n"));
        }
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            cfg.push_str(&format!("lxc.net.0.ipv4.gateway = {gw}\n"));
        }
        if req.onboot.unwrap_or(false) {
            cfg.push_str("lxc.start.auto = 1\n");
        }
        if !has_lxc_apparmor_profile() && !cfg.contains("lxc.apparmor.profile") {
            cfg.push_str("lxc.apparmor.profile = unconfined\n");
        }
        let _ = fs::write(&cfg_path, cfg);
    }
    if let Some(dns) = req.dns.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
        let _ = fs::write(format!("/var/lib/lxc/{name}/rootfs/etc/resolv.conf"), format!("nameserver {dns}\n"));
    }
    if let Some(pw) = req.password.as_deref().filter(|p| !p.is_empty() && !p.contains('\n')) {
        let _ = Command::new("chroot")
            .args([&format!("/var/lib/lxc/{name}/rootfs"), "/bin/sh", "-c", &format!("echo 'root:{pw}' | chpasswd")])
            .status();
    }
    Ok(())
}

pub fn has_lxc_apparmor_profile() -> bool {
    fs::read_to_string("/sys/kernel/security/apparmor/profiles")
        .map(|s| s.contains("lxc-container-default"))
        .unwrap_or(false)
}

pub fn container_action(name: &str, action: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    if action == "start" {
        // Auto-remap missing bridge (e.g. br0 from migrated vzdump) to host vmbr0/lxcbr0
        let cfg_path = format!("/var/lib/lxc/{clean}/config");
        if let Ok(cfg) = fs::read_to_string(&cfg_path) {
            let mut changed = false;
            let mut out_lines = Vec::new();
            for line in cfg.lines() {
                if let Some(rest) = line.trim().strip_prefix("lxc.net.0.link") {
                    if let Some((_, br)) = rest.split_once('=') {
                        let br = br.trim();
                        if !br.is_empty() && !Path::new(&format!("/sys/class/net/{br}")).exists() {
                            if let Some(fallback) = ["vmbr0", "lxcbr0"]
                                .into_iter()
                                .find(|c| Path::new(&format!("/sys/class/net/{c}")).exists())
                            {
                                out_lines.push(format!("lxc.net.0.link = {fallback}"));
                                changed = true;
                                continue;
                            }
                        }
                    }
                }
                out_lines.push(line.to_string());
            }
            if !has_lxc_apparmor_profile() && !cfg.contains("lxc.apparmor.profile") {
                out_lines.push("lxc.apparmor.profile = unconfined".to_string());
                changed = true;
            }
            if changed {
                let _ = fs::write(&cfg_path, format!("{}\n", out_lines.join("\n")));
            }
        }
    }
    let (bin, args): (&str, Vec<&str>) = match action {
        "start" => ("lxc-start", vec!["-n", &clean, "-d"]),
        "stop" => ("lxc-stop", vec!["-n", &clean]),
        "reboot" => ("lxc-stop", vec!["-n", &clean, "-r"]),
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

pub fn templates_cache_dir() -> std::path::PathBuf {
    Path::new(DATA_ROOT).join("template/cache")
}

pub fn list_lxc_templates() -> Vec<LxcTemplateView> {
    let cache_dir = templates_cache_dir();
    let catalog = [
        ("debian", "trixie"),
        ("debian", "bookworm"),
        ("debian", "bullseye"),
        ("ubuntu", "noble"),
        ("ubuntu", "jammy"),
        ("alpine", "3.21"),
        ("alpine", "3.20"),
        ("rockylinux", "9"),
        ("almalinux", "9"),
        ("fedora", "41"),
        ("archlinux", "current"),
        ("opensuse", "15.6"),
        ("devuan", "daedalus"),
        ("kali", "current"),
    ];
    catalog
        .iter()
        .map(|(dist, rel)| {
            let id = format!("{dist}-{rel}-amd64");
            let path = cache_dir.join(format!("{id}.tar.xz"));
            let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            LxcTemplateView {
                id,
                dist: (*dist).into(),
                release: (*rel).into(),
                arch: "amd64".into(),
                cached: path.exists(),
                size_bytes,
            }
        })
        .collect()
}

pub fn list_local_lxc_templates() -> Vec<LocalTemplateView> {
    let dir = templates_cache_dir();
    let _ = fs::create_dir_all(&dir);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                let format = if name.ends_with(".tar.zst") {
                    "tzst"
                } else if name.ends_with(".tar.xz") {
                    "txz"
                } else if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
                    "tgz"
                } else {
                    "tar"
                };
                out.push(LocalTemplateView {
                    name,
                    format: format.into(),
                    size_bytes: meta.len(),
                });
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn delete_lxc_template(name: &str) -> Result<(), String> {
    let clean = crate::storage::sanitize_filename(name)?;
    fs::remove_file(templates_cache_dir().join(clean)).map_err(|e| e.to_string())
}

pub async fn download_lxc_template_url(url: &str, filename: &str) -> Result<String, String> {
    let clean = crate::storage::sanitize_filename(filename)?;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("URL must start with http:// or https://".into());
    }
    let dir = templates_cache_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(&clean);
    let out = tokio::process::Command::new("curl")
        .args(["-fsSL", "-o", &dest.to_string_lossy(), url])
        .output()
        .await
        .map_err(|e| format!("curl failed: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&dest);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(clean)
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

pub fn list_ct_snapshots(name: &str) -> Vec<String> {
    let Ok(clean) = sanitize_tag(name) else {
        return Vec::new();
    };
    let Ok(out) = Command::new("lxc-snapshot")
        .args(["-n", &clean, "-L"])
        .output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.starts_with("No snapshots"))
        .map(String::from)
        .collect()
}

pub fn create_ct_snapshot(name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let out = Command::new("lxc-snapshot")
        .args(["-n", &clean])
        .output()
        .map_err(|e| format!("lxc-snapshot failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn delete_ct_snapshot(name: &str, snap_id: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let sid = sanitize_tag(snap_id)?;
    let out = Command::new("lxc-snapshot")
        .args(["-n", &clean, "-d", &sid])
        .output()
        .map_err(|e| format!("lxc-snapshot -d failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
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
