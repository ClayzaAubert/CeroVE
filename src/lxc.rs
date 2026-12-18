use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::kvm::{sanitize_tag, DATA_ROOT};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LxcTemplateView {
    pub id: String,
    #[serde(default)]
    pub package: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub section: String,
    pub dist: String,
    pub release: String,
    pub arch: String,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub download_url: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub cached: bool,
    #[serde(default)]
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalTemplateView {
    pub name: String,
    pub volid: String,
    pub format: String,
    pub size_bytes: u64,
    pub modified: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ContainerView {
    pub ctid: u32,
    pub name: String,
    pub state: String,
    pub ipv4: String,
    pub ipv6: String,
    pub autostart: bool,
    pub cores: u32,
    pub memory_max_mb: u64,
    pub swap_max_mb: u64,
    pub memory_used_bytes: u64,
    pub swap_used_bytes: u64,
    pub cpu_usage_usec: u64,
    pub disk_io_bytes: u64,
    pub net_bytes: u64,
    pub uptime_secs: u64,
    pub bridge: String,
    pub net_mode: String,
    pub arch: String,
    pub unprivileged: bool,
    pub nesting: bool,
    pub is_template: bool,
    pub mounts: Vec<String>,
    pub devices: Vec<String>,
    pub tags: Vec<String>,
    pub startup_order: u32,
    pub dns: String,
    pub rootfs_path: String,
    pub disk_gb: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub vlan: Option<u16>,
    pub rate_mbps: u32,
    pub mac_addr: String,
    pub protection: bool,
    pub features_keyctl: bool,
    pub features_fuse: bool,
    pub features_mknod: bool,
    pub features_mount: String,
    pub console_mode: String,
    pub extra_nics: Vec<String>,
    pub gw4: String,
    pub gw6: String,
    pub searchdomain: String,
    pub cpu_limit: f64,
    pub cpu_units: u32,
    pub mp_volumes: Vec<String>,
    pub tty: u32,
    pub entrypoint: String,
    pub env_vars: Vec<String>,
    pub hostname: String,
    pub io_mbps: u64,
    pub config_ipv4: String,
    pub config_ipv6: String,
    pub hookscript: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateContainerRequest {
    pub ctid: Option<u32>,
    pub name: String,
    pub dist: String,
    pub release: String,
    pub arch: Option<String>,
    pub storage: Option<String>,
    #[serde(default)]
    pub local_template: Option<String>,
    #[serde(default)]
    pub tpl_storage: Option<String>,
    pub disk_gb: Option<u64>,
    pub cores: Option<u32>,
    pub memory_mb: Option<u64>,
    pub swap_mb: Option<u64>,
    pub bridge: Option<String>,
    #[serde(default)]
    pub net_mode: Option<String>,
    pub ip_cidr: Option<String>,
    pub gateway: Option<String>,
    pub ipv6_cidr: Option<String>,
    pub ipv6_gateway: Option<String>,
    pub vlan: Option<u16>,
    pub mac_addr: Option<String>,
    pub rate_mbps: Option<u32>,
    pub dns: Option<String>,
    pub password: Option<String>,
    pub onboot: Option<bool>,
    pub unprivileged: Option<bool>,
    pub nesting: Option<bool>,
    pub tags: Option<Vec<String>>,
    pub startup_order: Option<u32>,
    #[serde(default)]
    pub ssh_key: Option<String>,
    #[serde(default)]
    pub searchdomain: Option<String>,
    #[serde(default)]
    pub cpu_limit: Option<f64>,
    #[serde(default)]
    pub cpu_units: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub struct AddCtVolumeMp {
    pub storage: String,
    pub size_gb: u64,
    pub mp_path: String,
}

#[derive(Debug, Deserialize)]
pub struct AddCtNicReq {
    pub bridge: String,
    pub ip_cidr: Option<String>,
    pub gateway: Option<String>,
    #[serde(default)]
    pub ipv6_cidr: Option<String>,
    #[serde(default)]
    pub ipv6_gateway: Option<String>,
    #[serde(default)]
    pub rate_mbps: Option<u32>,
    pub vlan: Option<u16>,
    pub mac_addr: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateContainerRequest {
    pub ctid: Option<u32>,
    #[serde(default)]
    pub hostname: Option<String>,
    pub cores: Option<u32>,
    #[serde(default)]
    pub cpu_limit: Option<f64>,
    #[serde(default)]
    pub cpu_units: Option<u32>,
    pub memory_mb: Option<u64>,
    pub swap_mb: Option<u64>,
    pub bridge: Option<String>,
    #[serde(default)]
    pub net_mode: Option<String>,
    pub ip_cidr: Option<String>,
    pub gateway: Option<String>,
    pub ipv6_cidr: Option<String>,
    pub ipv6_gateway: Option<String>,
    pub vlan: Option<u16>,
    pub mac_addr: Option<String>,
    pub rate_mbps: Option<u32>,
    pub dns: Option<String>,
    #[serde(default)]
    pub searchdomain: Option<String>,
    pub onboot: Option<bool>,
    pub nesting: Option<bool>,
    pub add_mount: Option<String>,
    #[serde(default)]
    pub add_volume_mp: Option<AddCtVolumeMp>,
    pub add_device: Option<String>,
    pub extra_nic: Option<String>,
    #[serde(default)]
    pub add_nic: Option<AddCtNicReq>,
    pub remove_nic_idx: Option<usize>,
    pub features_keyctl: Option<bool>,
    pub features_fuse: Option<bool>,
    #[serde(default)]
    pub features_mknod: Option<bool>,
    #[serde(default)]
    pub features_mount: Option<String>,
    pub console_mode: Option<String>,
    pub protection: Option<bool>,
    pub io_mbps: Option<u64>,
    pub tags: Option<Vec<String>>,
    pub startup_order: Option<u32>,
    pub remove_mount_idx: Option<usize>,
    #[serde(default)]
    pub remove_device_idx: Option<usize>,
    #[serde(default)]
    pub tty: Option<u32>,
    #[serde(default)]
    pub entrypoint: Option<String>,
    #[serde(default)]
    pub env_vars: Option<Vec<String>>,
    #[serde(default)]
    pub hookscript: Option<String>,
}

pub fn validate_ip_cidr(raw: &str, v6: bool) -> Result<String, String> {
    let s = raw.trim();
    let Some((ip_part, mask_part)) = s.split_once('/') else {
        return Err(if v6 {
            format!("Invalid IPv6 CIDR '{s}' (expected e.g. fd00::100/64)")
        } else {
            format!("Invalid IPv4 CIDR '{s}' (expected e.g. 192.168.100.100/24)")
        });
    };
    let mask = mask_part.parse::<u8>().map_err(|_| {
        format!(
            "Invalid {} prefix mask in '{s}'",
            if v6 { "IPv6" } else { "IPv4" }
        )
    })?;
    if v6 {
        ip_part
            .parse::<Ipv6Addr>()
            .map_err(|_| format!("Invalid IPv6 CIDR '{s}' (expected e.g. fd00::100/64)"))?;
        if mask > 128 {
            return Err(format!("Invalid IPv6 prefix /{mask} (must be 0-128)"));
        }
    } else {
        ip_part
            .parse::<Ipv4Addr>()
            .map_err(|_| format!("Invalid IPv4 CIDR '{s}' (expected e.g. 192.168.100.100/24)"))?;
        if mask > 32 {
            return Err(format!("Invalid IPv4 prefix /{mask} (must be 0-32)"));
        }
    }
    Ok(s.to_string())
}

pub fn validate_ip_addr(raw: &str, v6: bool) -> Result<String, String> {
    let s = raw.trim();
    if v6 {
        s.parse::<Ipv6Addr>()
            .map_err(|_| format!("Invalid IPv6 gateway '{s}'"))?;
    } else {
        s.parse::<Ipv4Addr>()
            .map_err(|_| format!("Invalid IPv4 gateway '{s}' (expected e.g. 192.168.100.1)"))?;
    }
    Ok(s.to_string())
}

fn read_ct_view_extras(name: &str) -> (String, u64, String, String, String) {
    let mut hostname = name.to_string();
    let mut io_mbps = 0u64;
    let mut config_ipv4 = String::new();
    let mut config_ipv6 = String::new();
    let mut hookscript = String::new();
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let trimmed = line.trim();
            if let Some(hs) = trimmed.strip_prefix("# cero-hookscript:") {
                hookscript = hs.trim().to_string();
                continue;
            }
            let Some((k, v)) = trimmed.split_once('=') else { continue };
            let k = k.trim();
            let v = v.trim();
            match k {
                "lxc.uts.name" if !v.is_empty() => hostname = v.to_string(),
                "lxc.cgroup2.io.max" => {
                    if let Some(bps) = v
                        .split_whitespace()
                        .find_map(|tok| tok.strip_prefix("rbps="))
                        .and_then(|n| n.parse::<u64>().ok())
                    {
                        io_mbps = bps / 1_048_576;
                    }
                }
                "lxc.net.0.ipv4.address" => config_ipv4 = v.to_string(),
                "lxc.net.0.ipv6.address" => config_ipv6 = v.to_string(),
                _ => {}
            }
        }
    }
    (hostname, io_mbps, config_ipv4, config_ipv6, hookscript)
}

fn build_container_view(
    name: String,
    state: String,
    ipv4: String,
    ipv6: String,
    autostart: bool,
    pid_opt: Option<u32>,
    fallback_idx: u32,
    used_ids: &mut HashSet<u32>,
) -> ContainerView {
    let (
        ctid_opt,
        cores,
        memory_max_mb,
        swap_max_mb,
        bridge,
        arch,
        unprivileged,
        nesting,
        is_template,
        mounts,
        devices,
        tags,
        startup_order,
        rootfs_path,
    ) = read_ct_config_meta(&name);
    let ctid = match ctid_opt {
        Some(id) => {
            used_ids.insert(id);
            id
        }
        None => {
            let mut cand = 100u32.max(100 + fallback_idx);
            while used_ids.contains(&cand) {
                cand = cand.saturating_add(1);
            }
            used_ids.insert(cand);
            cand
        }
    };
    let pid = pid_opt.or_else(|| find_ct_pid(&name));
    let (disk_gb, disk_used_bytes, disk_total_bytes) = read_ct_disk_usage_for(&rootfs_path, pid);
    let memory_used_bytes = read_ct_cgroup_u64(&name, "memory.current");
    let swap_used_bytes = read_ct_cgroup_u64(&name, "memory.swap.current");
    let cpu_usage_usec = read_ct_cpu_usec(&name);
    let disk_io_bytes = read_ct_io_bytes(&name);
    let uptime_secs = pid.map(proc_uptime_secs).unwrap_or(0);
    let net_bytes = pid.map(read_proc_net_bytes).unwrap_or(0);
    let dns = read_ct_dns(&name, &rootfs_path);
    let (vlan, rate_mbps, mac_addr) = read_ct_net_extras(&name);
    let (protection, features_keyctl, features_fuse, console_mode, extra_nics) =
        read_ct_extended_meta(&name);
    let (features_mknod, features_mount) = read_ct_features_ext(&name);
    let (gw4, gw6, searchdomain, cpu_limit, cpu_units, mp_volumes) =
        read_ct_pve_meta(&name, &mounts);
    let (tty, entrypoint, env_vars) = read_ct_pve9_opts(&name);
    let (hostname, io_mbps, config_ipv4, config_ipv6, hookscript) = read_ct_view_extras(&name);
    let net_mode = read_ct_net_mode(&name);
    ContainerView {
        ctid,
        name,
        state,
        ipv4,
        ipv6,
        autostart,
        cores,
        memory_max_mb,
        swap_max_mb,
        memory_used_bytes,
        swap_used_bytes,
        cpu_usage_usec,
        disk_io_bytes,
        net_bytes,
        uptime_secs,
        bridge,
        net_mode,
        arch,
        unprivileged,
        nesting,
        is_template,
        mounts,
        devices,
        tags,
        startup_order,
        dns,
        rootfs_path,
        disk_gb,
        disk_used_bytes,
        disk_total_bytes,
        vlan,
        rate_mbps,
        mac_addr,
        protection,
        features_keyctl,
        features_fuse,
        features_mknod,
        features_mount,
        console_mode,
        extra_nics,
        gw4,
        gw6,
        searchdomain,
        cpu_limit,
        cpu_units,
        mp_volumes,
        tty,
        entrypoint,
        env_vars,
        hostname,
        io_mbps,
        config_ipv4,
        config_ipv6,
        hookscript,
    }
}

pub fn parse_ct_net_mode_from_str(cfg: &str) -> String {
    let mut explicit_comment: Option<String> = None;
    let mut link_val = String::new();
    for line in cfg.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# cero-net-mode:") {
            if let Ok(m) = crate::network::normalize_net_mode(Some(rest)) {
                explicit_comment = Some(m);
            }
            continue;
        }
        if let Some((k, v)) = t.split_once('=') {
            let k = k.trim();
            let v = v.trim();
            if k == "lxc.net.0.type" && (v.eq_ignore_ascii_case("empty") || v.eq_ignore_ascii_case("none")) {
                return "none".into();
            }
            if k == "lxc.net.0.link" && !v.is_empty() {
                link_val = v.to_string();
            }
        }
    }
    if link_val == crate::network::NAT_BRIDGE {
        return "nat".into();
    }
    explicit_comment.unwrap_or_else(|| "bridge".into())
}

pub fn read_ct_net_mode(name: &str) -> String {
    let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) else {
        return "bridge".into();
    };
    parse_ct_net_mode_from_str(&cfg)
}

pub fn list_containers() -> Result<Vec<ContainerView>, String> {
    let mut used_ids = crate::kvm::local_vm_ids();
    let mut list = match Command::new("lxc-ls")
        .args(["-f", "-F", "NAME,STATE,IPV4,IPV6,AUTOSTART,PID"])
        .output()
    {
        Ok(out) if out.status.success() => {
            parse_lxc_ls_with_used(&String::from_utf8_lossy(&out.stdout), &mut used_ids)
        }
        _ => Vec::new(),
    };
    // Scan /var/lib/lxc/*/config so a single malformed config never hides a CT from the sidebar
    if let Ok(entries) = fs::read_dir("/var/lib/lxc") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let cfg_path = entry.path().join("config");
            if !cfg_path.is_file() || list.iter().any(|c| c.name == name) {
                continue;
            }
            let autostart = fs::read_to_string(&cfg_path)
                .map(|raw| {
                    raw.lines().any(|l| {
                        l.split_once('=')
                            .map(|(k, v)| k.trim() == "lxc.start.auto" && v.trim() == "1")
                            .unwrap_or(false)
                    })
                })
                .unwrap_or(false);
            let idx = list.len() as u32;
            list.push(build_container_view(
                name,
                "stopped".into(),
                "-".into(),
                "-".into(),
                autostart,
                None,
                idx,
                &mut used_ids,
            ));
        }
    }
    list.sort_by_key(|c| c.ctid);
    Ok(list)
}

pub fn parse_lxc_ls(output: &str) -> Vec<ContainerView> {
    let mut used_ids = HashSet::new();
    parse_lxc_ls_with_used(output, &mut used_ids)
}

fn parse_lxc_ls_with_used(output: &str, used_ids: &mut HashSet<u32>) -> Vec<ContainerView> {
    let is_autostart = |s: &str| {
        s == "0" || s == "1" || s.eq_ignore_ascii_case("yes") || s.eq_ignore_ascii_case("no")
    };
    let mut list = Vec::new();
    for line in output.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            let name = cols[0].to_string();
            let state = cols[1].to_lowercase();
            let last = cols[cols.len() - 1];
            let (mid_end, autostart_col, pid_opt) = if cols.len() >= 5
                && (last == "-" || last.parse::<u32>().is_ok())
                && is_autostart(cols[cols.len() - 2])
            {
                (cols.len() - 2, cols[cols.len() - 2], last.parse::<u32>().ok())
            } else if is_autostart(last) {
                (cols.len() - 1, last, None)
            } else if cols.len() >= 6 {
                (4, cols[4], cols[5].parse::<u32>().ok())
            } else {
                (3, cols[3], None)
            };
            let mut v4 = Vec::new();
            let mut v6 = Vec::new();
            for &raw_tok in &cols[2..mid_end] {
                let tok = raw_tok.trim_end_matches(',');
                if tok.is_empty() || tok == "-" {
                    continue;
                }
                if tok.contains(':') {
                    v6.push(tok.to_string());
                } else {
                    v4.push(tok.to_string());
                }
            }
            let ipv4 = if v4.is_empty() { "-".into() } else { v4.join(", ") };
            let ipv6 = if v6.is_empty() { "-".into() } else { v6.join(", ") };
            let autostart = autostart_col == "1" || autostart_col.eq_ignore_ascii_case("yes");
            let idx = list.len() as u32;
            list.push(build_container_view(name, state, ipv4, ipv6, autostart, pid_opt, idx, used_ids));
        }
    }
    list.sort_by_key(|c| c.ctid);
    list
}

fn read_ct_net_extras(name: &str) -> (Option<u16>, u32, String) {
    let mut vlan = None;
    let mut rate = 0u32;
    let mut mac = String::new();
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let t = line.trim();
            if let Some(rest) = t.strip_prefix("# cero-vlan:") {
                if let Ok(v) = rest.trim().parse::<u16>() {
                    if (1..=4094).contains(&v) {
                        vlan = Some(v);
                    }
                }
            } else if let Some(rest) = t.strip_prefix("# cero-rate:") {
                rate = rest.trim().parse::<u32>().unwrap_or(0);
            } else if let Some((k, v)) = t.split_once('=') {
                if k.trim() == "lxc.net.0.hwaddr" {
                    mac = v.trim().to_string();
                }
            }
        }
    }
    (vlan, rate, mac)
}

pub fn parse_ct_extended_meta_from_str(cfg: &str) -> (bool, bool, bool, String, Vec<String>) {
    let mut protection = false;
    let mut keyctl = false;
    let mut fuse = false;
    let mut console_mode = "tty".to_string();
    let mut net_map: std::collections::BTreeMap<usize, (String, String, String, String, String, String, String, String, String)> =
        std::collections::BTreeMap::new();
    for line in cfg.lines() {
        let t = line.trim();
        if t == "# cero-protection: 1" {
            protection = true;
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-console:") {
            let m = rest.trim();
            if matches!(m, "tty" | "shell") {
                console_mode = m.to_string();
            }
            continue;
        }
        for idx in 1..=7usize {
            let vpfx = format!("# cero-net{idx}-vlan:");
            let rpfx = format!("# cero-net{idx}-rate:");
            if let Some(rest) = t.strip_prefix(&vpfx) {
                let ent = net_map.entry(idx).or_insert_with(|| {
                    (format!("eth{idx}"), "vmbr0".into(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new())
                });
                ent.4 = rest.trim().to_string();
            } else if let Some(rest) = t.strip_prefix(&rpfx) {
                let ent = net_map.entry(idx).or_insert_with(|| {
                    (format!("eth{idx}"), "vmbr0".into(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new())
                });
                ent.8 = rest.trim().to_string();
            }
        }
        if let Some((k, v)) = t.split_once('=') {
            let k = k.trim();
            let v = v.trim();
            if k == "lxc.seccomp.profile" && (v.is_empty() || v == "/etc/cero-ve/seccomp-keyctl.conf") {
                keyctl = true;
            } else if k == "lxc.mount.entry" && v.starts_with("/dev/fuse") {
                fuse = true;
            } else if let Some(rest) = k.strip_prefix("lxc.net.") {
                if let Some((idx_s, field)) = rest.split_once('.') {
                    if let Ok(idx) = idx_s.parse::<usize>() {
                        if (1..=7).contains(&idx) {
                            let ent = net_map.entry(idx).or_insert_with(|| {
                                (format!("eth{idx}"), "vmbr0".into(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new(), String::new())
                            });
                            match field {
                                "name" if !v.is_empty() => ent.0 = v.to_string(),
                                "link" if !v.is_empty() => ent.1 = v.to_string(),
                                "ipv4.address" => ent.2 = v.to_string(),
                                "ipv4.gateway" => ent.3 = v.to_string(),
                                "hwaddr" => ent.5 = v.to_string(),
                                "ipv6.address" => ent.6 = v.to_string(),
                                "ipv6.gateway" => ent.7 = v.to_string(),
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }
    let extra_nics = net_map
        .into_iter()
        .map(|(idx, (iface, br, ip4, gw4, vlan, mac, ip6, gw6, rate))| {
            format!("net{idx}|{iface}|{br}|{ip4}|{gw4}|{vlan}|{mac}|{ip6}|{gw6}|{rate}")
        })
        .collect();
    (protection, keyctl, fuse, console_mode, extra_nics)
}

fn read_ct_pve9_opts(name: &str) -> (u32, String, Vec<String>) {
    let mut tty = 2u32;
    let mut entrypoint = "/sbin/init".to_string();
    let mut env_vars = Vec::new();
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            if let Some((k, v)) = line.trim().split_once('=') {
                match k.trim() {
                    "lxc.tty.max" => tty = v.trim().parse::<u32>().unwrap_or(2),
                    "lxc.init.cmd" if !v.trim().is_empty() => entrypoint = v.trim().to_string(),
                    "lxc.environment.runtime" if v.contains('=') => env_vars.push(v.trim().to_string()),
                    _ => {}
                }
            }
        }
    }
    (tty, entrypoint, env_vars)
}

pub fn read_ct_extended_meta(name: &str) -> (bool, bool, bool, String, Vec<String>) {
    let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) else {
        return (false, false, false, "tty".into(), Vec::new());
    };
    parse_ct_extended_meta_from_str(&cfg)
}

pub fn read_ct_features_ext(name: &str) -> (bool, String) {
    let mut mknod = false;
    let mut mount_fstypes = String::new();
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let t = line.trim();
            if t == "# cero-features-mknod: 1" {
                mknod = true;
            } else if let Some(rest) = t.strip_prefix("# cero-features-mount:") {
                mount_fstypes = rest.trim().to_string();
            }
        }
    }
    (mknod, mount_fstypes)
}

fn read_ct_pve_meta(name: &str, mounts: &[String]) -> (String, String, String, f64, u32, Vec<String>) {
    let mut gw4 = String::new();
    let mut gw6 = String::new();
    let mut searchdomain = String::new();
    let mut cpu_limit = 0.0f64;
    let mut cpu_units = 1024u32;
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let t = line.trim();
            if let Some(rest) = t.strip_prefix("# cero-searchdomain:") {
                searchdomain = rest.trim().to_string();
            } else if let Some(rest) = t.strip_prefix("# cero-cpulimit:") {
                cpu_limit = rest.trim().parse::<f64>().unwrap_or(0.0);
            } else if let Some(rest) = t.strip_prefix("# cero-cpuunits:") {
                cpu_units = rest.trim().parse::<u32>().unwrap_or(1024);
            } else if let Some((k, v)) = t.split_once('=') {
                match k.trim() {
                    "lxc.net.0.ipv4.gateway" => gw4 = v.trim().to_string(),
                    "lxc.net.0.ipv6.gateway" => gw6 = v.trim().to_string(),
                    _ => {}
                }
            }
        }
    }
    let mut mp_volumes = Vec::new();
    let mut mp_idx = 0usize;
    for m in mounts {
        let cols: Vec<&str> = m.split_whitespace().collect();
        if cols.len() >= 2 {
            let src = cols[0];
            let target = cols[1];
            if src.starts_with('/') && src.ends_with(".raw") && src.contains("-mp") {
                let gb = fs::metadata(src)
                    .map(|md| (md.len() / (1024 * 1024 * 1024)).max(1))
                    .unwrap_or(1);
                mp_volumes.push(format!("mp{mp_idx}|{src}|{target}|{gb}"));
                mp_idx += 1;
            }
        }
    }
    (gw4, gw6, searchdomain, cpu_limit, cpu_units, mp_volumes)
}

pub fn apply_ct_static_net_to_rootfs(
    rootfs_dir: &Path,
    ip_cidr: Option<&str>,
    gw: Option<&str>,
    ip6_cidr: Option<&str>,
    gw6: Option<&str>,
    dns: Option<&str>,
) {
    let has_v4 = ip_cidr.map(|s| s.contains('/')).unwrap_or(false);
    let has_v6 = ip6_cidr.map(|s| s.contains('/')).unwrap_or(false);
    if !has_v4 && !has_v6 {
        let sd_cero = rootfs_dir.join("etc/systemd/network/10-cero-eth0.network");
        if sd_cero.exists() {
            let _ = fs::write(&sd_cero, "[Match]\nName=eth0\n\n[Network]\nDHCP=yes\n");
        }
        let np_file = rootfs_dir.join("etc/netplan/10-lxc.yaml");
        if let Ok(raw) = fs::read_to_string(&np_file) {
            if raw.contains("dhcp4: false") {
                let _ = fs::write(
                    &np_file,
                    "network:\n  version: 2\n  ethernets:\n    eth0:\n      dhcp4: true\n",
                );
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&np_file, fs::Permissions::from_mode(0o600));
                }
            }
        }
        let ifaces_path = rootfs_dir.join("etc/network/interfaces");
        if let Ok(raw) = fs::read_to_string(&ifaces_path) {
            if raw.contains("iface eth0 inet manual") {
                let _ = fs::write(&ifaces_path, raw.replace("iface eth0 inet manual", "iface eth0 inet dhcp"));
            }
        }
        return;
    }
    // 1. systemd-networkd (Debian/Ubuntu/Rocky/Arch templates): disable template DHCP=yes and write static eth0.network
    let sd_dir = rootfs_dir.join("etc/systemd/network");
    if sd_dir.exists() {
        let mut net = String::from("[Match]\nName=eth0\n\n[Network]\nDHCP=no\n");
        if let Some(v4) = ip_cidr.filter(|s| s.contains('/')) {
            net.push_str(&format!("Address={v4}\n"));
        }
        if let Some(g4) = gw.filter(|s| !s.is_empty()) {
            net.push_str(&format!("Gateway={g4}\n"));
        }
        if let Some(v6) = ip6_cidr.filter(|s| s.contains('/')) {
            net.push_str(&format!("Address={v6}\n"));
        }
        if let Some(g6) = gw6.filter(|s| !s.is_empty()) {
            net.push_str(&format!("Gateway={g6}\n"));
        }
        if let Some(d) = dns.filter(|s| !s.is_empty()) {
            for s in d.split(|c: char| c == ',' || c.is_whitespace()).filter(|x| !x.is_empty()) {
                net.push_str(&format!("DNS={s}\n"));
            }
        }
        let _ = fs::remove_file(sd_dir.join("eth0.network"));
        let _ = fs::write(sd_dir.join("10-cero-eth0.network"), net);
    }
    // 2. ifupdown (/etc/network/interfaces on Debian/Alpine): prevent dhclient from clobbering static IP
    let ifaces_path = rootfs_dir.join("etc/network/interfaces");
    if let Ok(raw) = fs::read_to_string(&ifaces_path) {
        if raw.contains("iface eth0 inet dhcp") {
            let replaced = raw.replace("iface eth0 inet dhcp", "iface eth0 inet manual");
            let _ = fs::write(&ifaces_path, replaced);
        }
    }
    // 3. Netplan (/etc/netplan on Ubuntu Noble/Jammy LXC templates): override template dhcp4 yaml
    let netplan_dir = rootfs_dir.join("etc/netplan");
    if netplan_dir.exists() {
        if let Ok(entries) = fs::read_dir(&netplan_dir) {
            for e in entries.flatten() {
                if e.path().extension().and_then(|s| s.to_str()) == Some("yaml") {
                    let _ = fs::remove_file(e.path());
                }
            }
        }
        let mut yaml = String::from(
            "network:\n  version: 2\n  ethernets:\n    eth0:\n      dhcp4: false\n      dhcp6: false\n      addresses:\n",
        );
        if let Some(v4) = ip_cidr.filter(|s| s.contains('/')) {
            yaml.push_str(&format!("        - {v4}\n"));
        }
        if let Some(v6) = ip6_cidr.filter(|s| s.contains('/')) {
            yaml.push_str(&format!("        - {v6}\n"));
        }
        let has_gw4 = gw.map(|s| !s.is_empty()).unwrap_or(false);
        let has_gw6 = gw6.map(|s| !s.is_empty()).unwrap_or(false);
        if has_gw4 || has_gw6 {
            yaml.push_str("      routes:\n");
            if let Some(g4) = gw.filter(|s| !s.is_empty()) {
                yaml.push_str(&format!("        - to: default\n          via: {g4}\n"));
            }
            if let Some(g6) = gw6.filter(|s| !s.is_empty()) {
                yaml.push_str(&format!("        - to: \"::/0\"\n          via: {g6}\n"));
            }
        }
        if let Some(d) = dns.filter(|s| !s.is_empty()) {
            let servers: Vec<&str> = d
                .split(|c: char| c == ',' || c.is_whitespace())
                .filter(|x| !x.is_empty())
                .collect();
            if !servers.is_empty() {
                yaml.push_str(&format!(
                    "      nameservers:\n        addresses: [{}]\n",
                    servers.join(", ")
                ));
            }
        }
        let np_file = netplan_dir.join("10-lxc.yaml");
        let _ = fs::write(&np_file, yaml);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&np_file, fs::Permissions::from_mode(0o600));
        }
    }
}

fn read_ct_config_meta(name: &str) -> (Option<u32>, u32, u64, u64, String, String, bool, bool, bool, Vec<String>, Vec<String>, Vec<String>, u32, String) {
    let mut ctid = name.parse::<u32>().ok();
    let mut cores = 1u32;
    let mut mem = 512u64;
    let mut swap = 0u64;
    let mut bridge = "vmbr0".to_string();
    let mut arch = "amd64".to_string();
    let mut unpriv = false;
    let mut nesting = false;
    let mut is_template = false;
    let mut mounts = Vec::new();
    let mut devices = Vec::new();
    let mut tags = Vec::new();
    let mut startup_order = 0u32;
    let mut rootfs = format!("/var/lib/lxc/{name}/rootfs");
    if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{name}/config")) {
        for line in cfg.lines() {
            let line = line.trim();
            if line == "# cero-template" {
                is_template = true;
                continue;
            }
            if let Some(rest) = line.strip_prefix("# cero-ctid:") {
                if let Ok(id) = rest.trim().parse::<u32>() {
                    ctid = Some(id);
                }
                continue;
            }
            if let Some(rest) = line.strip_prefix("# cero-tags:") {
                tags = rest.split(',').map(str::trim).filter(|s| !s.is_empty()).map(String::from).collect();
                continue;
            }
            if let Some(rest) = line.strip_prefix("# cero-order:") {
                startup_order = rest.trim().parse::<u32>().unwrap_or(0);
                continue;
            }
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
                    "lxc.apparmor.allow_nesting" if v == "1" => nesting = true,
                    "lxc.include" if v.contains("nesting.conf") => nesting = true,
                    "lxc.mount.entry" => {
                        if v.starts_with("/dev/") && !v.starts_with("/dev/fuse") {
                            devices.push(v.to_string());
                        } else if !v.starts_with("/dev/fuse") {
                            mounts.push(v.to_string());
                        }
                    }
                    "lxc.rootfs.path" if !v.is_empty() => {
                        rootfs = v
                            .strip_prefix("dir:")
                            .or_else(|| v.strip_prefix("loop:"))
                            .unwrap_or(v)
                            .to_string();
                    }
                    _ => {}
                }
            }
        }
    }
    (ctid, cores, mem, swap, bridge, arch, unpriv, nesting, is_template, mounts, devices, tags, startup_order, rootfs)
}

fn cached_dir_usage_bytes(path: &str) -> Option<u64> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, u64)>>> = OnceLock::new();
    let map = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = map.lock() {
        if let Some((ts, bytes)) = guard.get(path) {
            if ts.elapsed() < Duration::from_secs(60) {
                return Some(*bytes);
            }
        }
    }
    let out = Command::new("du").args(["-skx", path]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let kb = String::from_utf8_lossy(&out.stdout)
        .split_whitespace()
        .next()?
        .parse::<u64>()
        .ok()?;
    let bytes = kb.saturating_mul(1024);
    if let Ok(mut guard) = map.lock() {
        guard.insert(path.to_string(), (Instant::now(), bytes));
    }
    Some(bytes)
}

fn cached_proc_root_used_bytes(pid: u32) -> Option<u64> {
    static CACHE: OnceLock<Mutex<HashMap<u32, (Instant, u64)>>> = OnceLock::new();
    let map = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = map.lock() {
        if let Some((ts, used)) = guard.get(&pid) {
            if ts.elapsed() < Duration::from_secs(15) {
                return Some(*used);
            }
        }
    }
    let root_p = format!("/proc/{pid}/root");
    let out = Command::new("df")
        .args(["-B1", "--output=used", &root_p])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let used = String::from_utf8_lossy(&out.stdout)
        .lines()
        .nth(1)?
        .trim()
        .parse::<u64>()
        .ok()?;
    if let Ok(mut guard) = map.lock() {
        guard.insert(pid, (Instant::now(), used));
    }
    Some(used)
}

fn read_ct_disk_usage_for(rootfs_path: &str, pid: Option<u32>) -> (u64, u64, u64) {
    if rootfs_path.ends_with(".raw") {
        if let Ok(meta) = fs::metadata(rootfs_path) {
            let total_bytes = meta.len();
            let total_gb = (total_bytes / (1024 * 1024 * 1024)).max(1);
            if let Some(p) = pid {
                if let Some(live_used) = cached_proc_root_used_bytes(p) {
                    return (total_gb, live_used.min(total_bytes), total_bytes);
                }
            }
            #[cfg(unix)]
            let used = {
                use std::os::unix::fs::MetadataExt;
                meta.blocks().saturating_mul(512)
            };
            #[cfg(not(unix))]
            let used = total_bytes;
            return (total_gb, used, total_bytes);
        }
    }
    read_ct_disk_usage(rootfs_path)
}

fn read_ct_disk_usage(rootfs_path: &str) -> (u64, u64, u64) {
    if rootfs_path.ends_with(".raw") {
        if let Ok(meta) = fs::metadata(rootfs_path) {
            let total_bytes = meta.len();
            let total_gb = (total_bytes / (1024 * 1024 * 1024)).max(1);
            #[cfg(unix)]
            let used = {
                use std::os::unix::fs::MetadataExt;
                meta.blocks().saturating_mul(512)
            };
            #[cfg(not(unix))]
            let used = total_bytes;
            return (total_gb, used, total_bytes);
        }
    } else if Path::new(rootfs_path).exists() {
        let mut total = 0u64;
        let mut fallback_used = 0u64;
        if let Ok(out) = Command::new("df")
            .args(["-B1", "--output=used,size", rootfs_path])
            .output()
        {
            if out.status.success() {
                if let Some(line) = String::from_utf8_lossy(&out.stdout).lines().nth(1) {
                    let cols: Vec<&str> = line.split_whitespace().collect();
                    if cols.len() >= 2 {
                        fallback_used = cols[0].parse::<u64>().unwrap_or(0);
                        total = cols[1].parse::<u64>().unwrap_or(0);
                    }
                }
            }
        }
        let used = cached_dir_usage_bytes(rootfs_path).unwrap_or(fallback_used);
        let total_gb = total / (1024 * 1024 * 1024);
        return (total_gb, used, total);
    }
    (0, 0, 0)
}

fn read_ct_cgroup_u64(name: &str, file: &str) -> u64 {
    for p in [
        format!("/sys/fs/cgroup/lxc.payload.{name}/{file}"),
        format!("/sys/fs/cgroup/lxc/{name}/{file}"),
    ] {
        if let Ok(raw) = fs::read_to_string(p) {
            if let Ok(b) = raw.trim().parse::<u64>() {
                return b;
            }
        }
    }
    0
}

fn read_ct_cpu_usec(name: &str) -> u64 {
    for p in [
        format!("/sys/fs/cgroup/lxc.payload.{name}/cpu.stat"),
        format!("/sys/fs/cgroup/lxc/{name}/cpu.stat"),
    ] {
        if let Ok(raw) = fs::read_to_string(p) {
            for line in raw.lines() {
                if let Some(rest) = line.strip_prefix("usage_usec ") {
                    if let Ok(v) = rest.trim().parse::<u64>() {
                        return v;
                    }
                }
            }
        }
    }
    0
}

fn read_ct_io_bytes(name: &str) -> u64 {
    for p in [
        format!("/sys/fs/cgroup/lxc.payload.{name}/io.stat"),
        format!("/sys/fs/cgroup/lxc/{name}/io.stat"),
    ] {
        if let Ok(raw) = fs::read_to_string(p) {
            let mut total = 0u64;
            for tok in raw.split_whitespace() {
                if let Some(v) = tok.strip_prefix("rbytes=").or_else(|| tok.strip_prefix("wbytes=")) {
                    total = total.saturating_add(v.parse::<u64>().unwrap_or(0));
                }
            }
            return total;
        }
    }
    0
}

fn find_ct_pid(name: &str) -> Option<u32> {
    for p in [
        format!("/sys/fs/cgroup/lxc.payload.{name}/init.scope/cgroup.procs"),
        format!("/sys/fs/cgroup/lxc.payload.{name}/cgroup.procs"),
        format!("/sys/fs/cgroup/lxc/{name}/init.scope/cgroup.procs"),
        format!("/sys/fs/cgroup/lxc/{name}/cgroup.procs"),
    ] {
        if let Ok(raw) = fs::read_to_string(p) {
            if let Some(pid) = raw.lines().next().and_then(|l| l.trim().parse::<u32>().ok()) {
                return Some(pid);
            }
        }
    }
    None
}

pub fn proc_uptime_secs(pid: u32) -> u64 {
    let sys_up = fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next().and_then(|v| v.parse::<f64>().ok()))
        .unwrap_or(0.0);
    // Field 19 after ')' in /proc/<pid>/stat is starttime in 100Hz clock ticks since boot
    let start_ticks = fs::read_to_string(format!("/proc/{pid}/stat"))
        .ok()
        .and_then(|s| s.rsplit_once(')').map(|(_, r)| r.to_string()))
        .and_then(|r| {
            r.split_whitespace()
                .nth(19)
                .and_then(|v| v.parse::<u64>().ok())
        });
    if let Some(ticks) = start_ticks {
        let proc_start_secs = (ticks as f64) / 100.0;
        return (sys_up - proc_start_secs).max(0.0) as u64;
    }
    0
}

fn read_proc_net_bytes(pid: u32) -> u64 {
    let Ok(raw) = fs::read_to_string(format!("/proc/{pid}/net/dev")) else {
        return 0;
    };
    let mut total = 0u64;
    for line in raw.lines().skip(2) {
        if let Some((iface, rest)) = line.split_once(':') {
            if iface.trim() == "lo" {
                continue;
            }
            let cols: Vec<&str> = rest.split_whitespace().collect();
            if cols.len() >= 9 {
                let rx = cols[0].parse::<u64>().unwrap_or(0);
                let tx = cols[8].parse::<u64>().unwrap_or(0);
                total = total.saturating_add(rx).saturating_add(tx);
            }
        }
    }
    total
}

fn read_ct_dns(name: &str, rootfs_path: &str) -> String {
    if let Some(found) = fs::read_to_string(format!("{rootfs_path}/etc/resolv.conf"))
        .ok()
        .map(|s| {
            s.lines()
                .filter_map(|l| l.trim().strip_prefix("nameserver "))
                .map(str::trim)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|s| !s.is_empty())
    {
        return found;
    }
    if let Some(cfg_dns) = fs::read_to_string(format!("/var/lib/lxc/{name}/config"))
        .ok()
        .and_then(|c| {
            c.lines()
                .find_map(|l| l.trim().strip_prefix("# cero-dns:").map(|v| v.trim().to_string()))
        })
        .filter(|s| !s.is_empty())
    {
        return cfg_dns;
    }
    "use host settings".into()
}

pub fn create_container(req: CreateContainerRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    let ct_dir = format!("/var/lib/lxc/{name}");
    if Path::new(&ct_dir).exists() {
        return Err(format!("Container '{name}' already exists"));
    }
    let assigned_id = if let Some(cid) = req.ctid {
        if let Some(owner) = crate::kvm::guest_id_in_use(cid) {
            return Err(format!("Guest ID {cid} is already used by {owner}"));
        }
        cid
    } else {
        let vms = crate::kvm::list_vms().unwrap_or_default();
        crate::kvm::next_vm_id(&vms)
    };

    // Validate target storage pool compatibility before downloading/extracting template
    let target_pool = req
        .storage
        .as_deref()
        .and_then(|sid| crate::storage_pools::list_pools().into_iter().find(|p| p.id == sid));
    if let Some(ref pool_rec) = target_pool {
        if matches!(pool_rec.kind.as_str(), "lvmthin" | "rbd") {
            return Err(format!(
                "Storage pool '{}' (kind '{}') is block-only and does not support LXC containers yet; choose a dir, zfs, nfs, or cifs pool",
                pool_rec.id, pool_rec.kind
            ));
        }
    }

    // Validate static IP/gateway format before provisioning (Proxmox JSONSchema parity)
    if let Some(ip) = req.ip_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        validate_ip_cidr(ip, false)?;
    }
    if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        validate_ip_addr(gw, false)?;
    }
    if let Some(ip6) = req.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        validate_ip_cidr(ip6, true)?;
    }
    if let Some(gw6) = req.ipv6_gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        validate_ip_addr(gw6, true)?;
    }

    let orig_rootfs = format!("{ct_dir}/rootfs");
    if let Some(tpl_file) = req.local_template.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let clean_tpl = crate::storage::sanitize_filename(tpl_file)?;
        let tpl_path = templates_cache_dir_for(req.tpl_storage.as_deref()).join(&clean_tpl);
        if !tpl_path.is_file() {
            return Err(format!("Local CT template '{}' not found", tpl_path.display()));
        }
        fs::create_dir_all(&orig_rootfs).map_err(|e| format!("mkdir rootfs failed: {e}"))?;
        let tpl_str = tpl_path.to_string_lossy().to_string();
        let mut out = Command::new("tar")
            .args(["--numeric-owner", "--xattrs", "-xaf", &tpl_str, "-C", &orig_rootfs])
            .output()
            .map_err(|e| format!("tar template extract failed: {e}"))?;
        if !out.status.success() {
            out = Command::new("tar")
                .args(["--numeric-owner", "-xaf", &tpl_str, "-C", &orig_rootfs])
                .output()
                .map_err(|e| format!("tar template extract failed: {e}"))?;
        }
        if !out.status.success() {
            let _ = fs::remove_dir_all(&ct_dir);
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let _ = fs::remove_dir_all(Path::new(&orig_rootfs).join("etc/vzdump"));
        let arch = sanitize_tag(req.arch.as_deref().unwrap_or("amd64")).unwrap_or_else(|_| "amd64".into());
        let lxc_arch = if arch == "arm64" || arch == "aarch64" { "arm64" } else { "linux64" };
        let base_cfg = format!(
            "lxc.include = /usr/share/lxc/config/common.conf\nlxc.arch = {lxc_arch}\nlxc.uts.name = {name}\nlxc.rootfs.path = dir:{orig_rootfs}\n"
        );
        fs::write(format!("{ct_dir}/config"), base_cfg).map_err(|e| format!("write lxc config failed: {e}"))?;
    } else {
        let dist = sanitize_tag(&req.dist)?;
        let release = req.release.trim().to_string();
        if release.is_empty()
            || release.contains("..")
            || !release
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
        {
            return Err("Invalid release name".into());
        }
        let arch = sanitize_tag(req.arch.as_deref().unwrap_or("amd64"))?;

        let out = Command::new("lxc-create")
            .args([
                "-n",
                &name,
                "-t",
                "download",
                "--",
                "-d",
                &dist,
                "-r",
                &release,
                "-a",
                &arch,
            ])
            .output()
            .map_err(|e| format!("lxc-create failed: {e}"))?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let msg = if stderr.is_empty() { stdout } else { stderr };
            return Err(msg);
        }
    }

    // Proxmox-style hard-quota sparse ext4 .raw loop image (enforces disk_gb on any pool: local, RAID/NAS, NFS)
    let disk_gb = req.disk_gb.unwrap_or(8).clamp(1, 4096);
    let images_dir = crate::storage_pools::pool_root(req.storage.as_deref()).join("images");
    let _ = fs::create_dir_all(&images_dir);
    let raw_img = images_dir.join(format!("ct-{name}.raw"));
    let raw_str = raw_img.to_string_lossy().to_string();
    let tmp_mnt = format!("/tmp/cero-ct-mnt-{name}");
    let _ = fs::create_dir_all(&tmp_mnt);

    // Apply DNS, static network config (disabling template DHCP), & root password before packing into loop image
    let effective_dns = req
        .dns
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.contains('\n'))
        .map(String::from)
        .or_else(|| {
            fs::read_to_string("/etc/resolv.conf").ok().and_then(|raw| {
                let ns: Vec<&str> = raw
                    .lines()
                    .filter_map(|l| l.trim().strip_prefix("nameserver "))
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.starts_with("127."))
                    .collect();
                if ns.is_empty() {
                    None
                } else {
                    Some(ns.join(", "))
                }
            })
        });
    if let Some(dns) = req.dns.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
        let content: String = dns
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|x| !x.is_empty())
            .map(|x| format!("nameserver {x}\n"))
            .collect();
        if !content.is_empty() {
            let _ = fs::write(format!("{orig_rootfs}/etc/resolv.conf"), content);
        }
    }
    apply_ct_static_net_to_rootfs(
        Path::new(&orig_rootfs),
        req.ip_cidr.as_deref().map(str::trim),
        req.gateway.as_deref().map(str::trim),
        req.ipv6_cidr.as_deref().map(str::trim),
        req.ipv6_gateway.as_deref().map(str::trim),
        effective_dns.as_deref(),
    );
    if let Some(pw) = req.password.as_deref().filter(|p| !p.is_empty() && !p.contains('\n') && !p.contains('\r')) {
        use std::io::Write;
        use std::process::Stdio;
        if let Ok(mut child) = Command::new("chroot")
            .args([&orig_rootfs, "/usr/sbin/chpasswd"])
            .stdin(Stdio::piped())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = writeln!(stdin, "root:{pw}");
            }
            let _ = child.wait();
        }
    }
    if let Some(ssh_k) = req.ssh_key.as_deref().map(str::trim).filter(|k| !k.is_empty() && !k.contains('\n')) {
        let ssh_dir = Path::new(&orig_rootfs).join("root/.ssh");
        if fs::create_dir_all(&ssh_dir).is_ok() {
            let auth_keys = ssh_dir.join("authorized_keys");
            let mut existing = fs::read_to_string(&auth_keys).unwrap_or_default();
            if !existing.lines().any(|l| l.trim() == ssh_k) {
                if !existing.is_empty() && !existing.ends_with('\n') {
                    existing.push('\n');
                }
                existing.push_str(ssh_k);
                existing.push('\n');
                let _ = fs::write(&auth_keys, existing);
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&ssh_dir, fs::Permissions::from_mode(0o700));
                let _ = fs::set_permissions(&auth_keys, fs::Permissions::from_mode(0o600));
            }
        }
    }
    // Shift rootfs UID/GIDs by +100000 when creating an unprivileged container
    if req.unprivileged.unwrap_or(false) {
        shift_dir_uids(Path::new(&orig_rootfs), 100_000);
    }

    let mut rootfs_path = orig_rootfs.clone();
    let mut rootfs_spec = format!("dir:{orig_rootfs}");
    let zfs_pool_name = target_pool
        .as_ref()
        .filter(|p| p.kind == "zfs" && !p.target.trim_matches('/').is_empty())
        .map(|p| p.target.trim_matches('/').to_string());
    if let Some(zp) = zfs_pool_name {
        let zfs_ds = format!("{zp}/subvol-{assigned_id}-disk-0");
        let zc = Command::new("zfs")
            .args(["create", "-o", &format!("refquota={disk_gb}G"), &zfs_ds])
            .output()
            .map_err(|e| format!("zfs create subvol failed: {e}"))?;
        if !zc.status.success() {
            let _ = fs::remove_dir_all(&ct_dir);
            return Err(format!(
                "Failed creating ZFS subvol {zfs_ds}: {}",
                String::from_utf8_lossy(&zc.stderr).trim()
            ));
        }
        let zfs_mp = Command::new("zfs")
            .args(["get", "-H", "-o", "value", "mountpoint", &zfs_ds])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| s.starts_with('/'))
            .unwrap_or_else(|| format!("/{zfs_ds}"));
        if copy_rootfs_tree(&orig_rootfs, &zfs_mp).is_ok() {
            let _ = fs::remove_dir_all(&orig_rootfs);
            rootfs_path = zfs_mp.clone();
            rootfs_spec = format!("dir:{zfs_mp}");
        } else {
            let _ = Command::new("zfs").args(["destroy", "-r", &zfs_ds]).status();
            let _ = fs::remove_dir_all(&ct_dir);
            return Err(format!("Failed populating ZFS subvol {zfs_ds}"));
        }
    } else {
        let _ = Command::new("modprobe").arg("loop").status();
        let made_raw = Command::new("truncate")
            .args(["-s", &format!("{disk_gb}G"), &raw_str])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            && Command::new("mkfs.ext4")
                .args(["-q", "-F", "-m", "1", &raw_str])
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
            && Command::new("mount")
                .args(["-o", "loop", &raw_str, &tmp_mnt])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);

        if made_raw {
            let copied = copy_rootfs_tree(&orig_rootfs, &tmp_mnt).is_ok();
            let _ = Command::new("umount").arg(&tmp_mnt).status();
            let _ = fs::remove_dir(&tmp_mnt);
            if copied {
                let _ = fs::remove_dir_all(&orig_rootfs);
                rootfs_path = raw_str.clone();
                rootfs_spec = format!("loop:{raw_str}");
            } else {
                let _ = fs::remove_file(&raw_img);
            }
        } else {
            let _ = fs::remove_file(&raw_img);
            let _ = fs::remove_dir(&tmp_mnt);
        }
    }

    // Apply Proxmox-style CT resource, network, autostart, and DNS settings to LXC config
    let cfg_path = format!("/var/lib/lxc/{name}/config");
    if let Ok(raw_cfg) = fs::read_to_string(&cfg_path) {
        // Strip inherited lxc.net.0.* defaults (e.g. Debian 13 default `lxc.net.0.type = empty`) so veth bridge config is clean
        let strip_aa = !has_lxc_apparmor_profile();
        let mut lines: Vec<String> = raw_cfg
            .lines()
            .filter(|l| {
                let t = l.trim();
                !t.starts_with("lxc.net.0.") && !(strip_aa && t.starts_with("lxc.apparmor.profile"))
            })
            .map(|l| {
                if rootfs_path != orig_rootfs && l.trim().starts_with("lxc.rootfs.path") {
                    format!("lxc.rootfs.path = {rootfs_spec}")
                } else {
                    l.to_string()
                }
            })
            .collect();
        if rootfs_path != orig_rootfs && !lines.iter().any(|l| l.trim().starts_with("lxc.rootfs.path")) {
            lines.push(format!("lxc.rootfs.path = {rootfs_spec}"));
        }
        let mut cfg = format!("{}\n", lines.join("\n"));
        let net_mode = crate::network::normalize_net_mode(req.net_mode.as_deref())?;
        let bridge = req
            .bridge
            .as_deref()
            .and_then(|b| sanitize_tag(b).ok())
            .unwrap_or_else(|| "vmbr0".into());
        if net_mode == "none" {
            cfg.push_str("\n# cero-net-mode: none\nlxc.net.0.type = empty\n");
        } else if net_mode == "nat" {
            cfg.push_str(&format!(
                "\n# cero-net-mode: nat\nlxc.net.0.type = veth\nlxc.net.0.name = eth0\nlxc.net.0.flags = up\nlxc.net.0.link = {}\n",
                crate::network::NAT_BRIDGE
            ));
        } else {
            cfg.push_str(&format!(
                "\n# cero-net-mode: bridge\nlxc.net.0.type = veth\nlxc.net.0.name = eth0\nlxc.net.0.flags = up\nlxc.net.0.link = {bridge}\n"
            ));
        }
        if let Some(mem) = req.memory_mb {
            cfg.push_str(&format!("lxc.cgroup2.memory.max = {}M\n", mem.max(128)));
        }
        if let Some(swap) = req.swap_mb {
            cfg.push_str(&format!("lxc.cgroup2.memory.swap.max = {}M\n", swap));
        }
        if let Some(cores) = req.cores {
            cfg.push_str(&format!("lxc.cgroup2.cpu.max = {}00000 100000\n", cores.clamp(1, 64)));
        }
        if let Some(lim) = req.cpu_limit.filter(|l| *l > 0.0) {
            let clamped = lim.clamp(0.05, 64.0);
            let quota = ((clamped * 100_000.0).round() as u64).max(5_000);
            cfg.push_str(&format!("# cero-cpulimit: {clamped}\nlxc.cgroup2.cpu.max = {quota} 100000\n"));
        }
        if let Some(units) = req.cpu_units {
            let u = units.clamp(8, 10000);
            cfg.push_str(&format!("# cero-cpuunits: {u}\nlxc.cgroup2.cpu.weight = {}\n", (u / 10).clamp(1, 10000)));
        }
        if net_mode != "none" {
            if let Some(ip) = req.ip_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
                cfg.push_str(&format!("lxc.net.0.ipv4.address = {ip}\n"));
            }
            if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
                cfg.push_str(&format!("lxc.net.0.ipv4.gateway = {gw}\n"));
            }
            if let Some(ip6) = req.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
                cfg.push_str(&format!("lxc.net.0.ipv6.address = {ip6}\n"));
            }
            if let Some(gw6) = req.ipv6_gateway.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
                cfg.push_str(&format!("lxc.net.0.ipv6.gateway = {gw6}\n"));
            }
            if let Some(mac) = req.mac_addr.as_deref().map(str::trim).filter(|m| m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':')) {
                cfg.push_str(&format!("lxc.net.0.hwaddr = {mac}\n"));
            }
            if let Some(v) = req.vlan.filter(|v| (1..=4094).contains(v)) {
                cfg.push_str(&format!("# cero-vlan: {v}\n"));
            }
            if let Some(r) = req.rate_mbps.filter(|r| *r > 0) {
                cfg.push_str(&format!("# cero-rate: {}\n", r.min(100_000)));
            }
        }
        if req.onboot.unwrap_or(false) {
            cfg.push_str("lxc.start.auto = 1\n");
        }
        if req.unprivileged.unwrap_or(false) {
            ensure_root_subids();
            if Path::new("/usr/share/lxc/config/userns.conf").exists() && !cfg.contains("userns.conf") {
                cfg.push_str("lxc.include = /usr/share/lxc/config/userns.conf\n");
            }
            if !cfg.contains("lxc.idmap") {
                cfg.push_str("lxc.idmap = u 0 100000 65536\nlxc.idmap = g 0 100000 65536\n");
            }
        }
        if req.nesting.unwrap_or(false) {
            if Path::new("/usr/share/lxc/config/nesting.conf").exists() && !cfg.contains("nesting.conf") {
                cfg.push_str("lxc.include = /usr/share/lxc/config/nesting.conf\n");
            }
            cfg.push_str("lxc.apparmor.allow_nesting = 1\nlxc.mount.auto = proc:mixed sys:mixed cgroup:mixed\n");
        }
        if !has_lxc_apparmor_profile() && !cfg.contains("lxc.apparmor.profile") {
            cfg.push_str("lxc.apparmor.profile = unconfined\n");
        }
        if let Some(d) = req.dns.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            cfg.push_str(&format!("# cero-dns: {d}\n"));
        }
        if let Some(sd) = req.searchdomain.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            cfg.push_str(&format!("# cero-searchdomain: {sd}\n"));
        }
        cfg.push_str(&format!("# cero-ctid: {assigned_id}\n"));
        cfg.push_str(&format!("lxc.net.0.veth.pair = veth{assigned_id}i0\n"));
        if let Some(ord) = req.startup_order {
            cfg.push_str(&format!("# cero-order: {ord}\n"));
        }
        if let Some(tags) = &req.tags {
            let clean_tags: Vec<String> = tags.iter().filter_map(|t| sanitize_tag(t).ok()).collect();
            if !clean_tags.is_empty() {
                cfg.push_str(&format!("# cero-tags: {}\n", clean_tags.join(",")));
            }
        }
        let _ = fs::write(&cfg_path, cfg);
    }
    Ok(())
}

pub fn shift_dir_uids(root: &Path, offset: u32) {
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::{lchown, MetadataExt, PermissionsExt};
        use std::process::Stdio;
        let saved_caps = Command::new("getfattr")
            .current_dir("/")
            .args(["-h", "-R", "-d", "-m", "^security\\.capability$"])
            .arg(root)
            .output()
            .ok()
            .filter(|o| o.status.success() && !o.stdout.is_empty())
            .map(|o| o.stdout);
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            if let Ok(meta) = fs::symlink_metadata(&dir) {
                let mode = meta.mode();
                let is_file = meta.is_file();
                let is_dir = meta.is_dir();
                let _ = lchown(
                    &dir,
                    Some(meta.uid().saturating_add(offset)),
                    Some(meta.gid().saturating_add(offset)),
                );
                if is_file && (mode & 0o6000) != 0 {
                    let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(mode));
                }
                if is_dir {
                    if let Ok(entries) = fs::read_dir(&dir) {
                        for e in entries.flatten() {
                            stack.push(e.path());
                        }
                    }
                }
            }
        }
        if let Some(caps_dump) = saved_caps {
            if let Ok(mut child) = Command::new("setfattr")
                .current_dir("/")
                .args(["-h", "--restore=-"])
                .stdin(Stdio::piped())
                .spawn()
            {
                if let Some(mut sin) = child.stdin.take() {
                    let _ = sin.write_all(&caps_dump);
                }
                let _ = child.wait();
            }
        }
    }
    #[cfg(not(unix))]
    let _ = (root, offset);
}

fn ensure_root_subids() {
    for path in ["/etc/subuid", "/etc/subgid"] {
        let cur = fs::read_to_string(path).unwrap_or_default();
        if !cur.lines().any(|l| l.starts_with("root:")) {
            let mut next = cur;
            if !next.is_empty() && !next.ends_with('\n') {
                next.push('\n');
            }
            next.push_str("root:100000:65536\n");
            let _ = fs::write(path, next);
        }
    }
}

pub fn update_container(name: &str, req: UpdateContainerRequest) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let cfg_path = format!("/var/lib/lxc/{clean}/config");
    let raw = fs::read_to_string(&cfg_path).map_err(|_| format!("Container '{clean}' config not found"))?;
    let mut updates: Vec<(&str, String)> = Vec::new();
    let mut removals: Vec<&str> = Vec::new();
    if let Some(mem) = req.memory_mb {
        updates.push(("lxc.cgroup2.memory.max", format!("{}M", mem.max(128))));
    }
    if let Some(swap) = req.swap_mb {
        updates.push(("lxc.cgroup2.memory.swap.max", format!("{swap}M")));
    }
    if let Some(ref h) = req.hostname {
        let host_clean = sanitize_tag(h)?;
        updates.push(("lxc.uts.name", host_clean));
    }
    if req.cores.is_some() || req.cpu_limit.is_some() {
        let existing_cores = raw
            .lines()
            .find_map(|l| {
                let (k, v) = l.trim().split_once('=')?;
                if k.trim() == "lxc.cgroup2.cpu.max" {
                    v.split_whitespace().next()?.parse::<u64>().ok().map(|q| (q / 100_000).max(1) as u32)
                } else {
                    None
                }
            })
            .unwrap_or(1);
        let existing_lim = raw
            .lines()
            .find_map(|l| l.trim().strip_prefix("# cero-cpulimit:")?.trim().parse::<f64>().ok())
            .unwrap_or(0.0);
        let eff_cores = req.cores.unwrap_or(existing_cores).clamp(1, 64);
        let eff_lim = req.cpu_limit.unwrap_or(existing_lim);
        let cpu_max_val = if eff_lim > 0.0 {
            let quota = ((eff_lim.clamp(0.05, 64.0) * 100_000.0).round() as u64).max(5_000);
            format!("{quota} 100000")
        } else {
            format!("{}00000 100000", eff_cores)
        };
        updates.push(("lxc.cgroup2.cpu.max", cpu_max_val));
    }
    if let Some(units) = req.cpu_units {
        updates.push(("lxc.cgroup2.cpu.weight", format!("{}", (units.clamp(8, 10000) / 10).clamp(1, 10000))));
    }
    let cur_net_mode = parse_ct_net_mode_from_str(&raw);
    let eff_net_mode = if let Some(ref m) = req.net_mode {
        crate::network::normalize_net_mode(Some(m))?
    } else if req.bridge.as_deref().map(str::trim) == Some(crate::network::NAT_BRIDGE) {
        "nat".into()
    } else {
        cur_net_mode
    };
    if let Some(ref m) = req.net_mode {
        let _ = m;
        if eff_net_mode == "none" {
            updates.push(("lxc.net.0.type", "empty".into()));
            removals.extend_from_slice(&[
                "lxc.net.0.name",
                "lxc.net.0.flags",
                "lxc.net.0.link",
                "lxc.net.0.ipv4.address",
                "lxc.net.0.ipv4.gateway",
                "lxc.net.0.ipv6.address",
                "lxc.net.0.ipv6.gateway",
                "lxc.net.0.hwaddr",
            ]);
        } else if eff_net_mode == "nat" {
            updates.push(("lxc.net.0.type", "veth".into()));
            updates.push(("lxc.net.0.name", "eth0".into()));
            updates.push(("lxc.net.0.flags", "up".into()));
            updates.push(("lxc.net.0.link", crate::network::NAT_BRIDGE.into()));
        } else {
            let br = req
                .bridge
                .as_deref()
                .filter(|b| b.trim() != crate::network::NAT_BRIDGE)
                .and_then(|b| sanitize_tag(b).ok())
                .unwrap_or_else(|| "vmbr0".into());
            updates.push(("lxc.net.0.type", "veth".into()));
            updates.push(("lxc.net.0.name", "eth0".into()));
            updates.push(("lxc.net.0.flags", "up".into()));
            updates.push(("lxc.net.0.link", br));
        }
    } else if eff_net_mode != "none" {
        if let Some(br) = req.bridge.as_deref().and_then(|b| sanitize_tag(b).ok()) {
            updates.push(("lxc.net.0.link", br));
        }
    }
    if eff_net_mode != "none" {
        if let Some(ip_raw) = req.ip_cidr.as_deref() {
            let ip = ip_raw.trim();
            if ip.is_empty() {
                removals.push("lxc.net.0.ipv4.address");
                if req.gateway.as_deref().map(str::trim).unwrap_or("").is_empty() {
                    removals.push("lxc.net.0.ipv4.gateway");
                }
            } else {
                updates.push(("lxc.net.0.ipv4.address", validate_ip_cidr(ip, false)?));
            }
        }
        if let Some(gw_raw) = req.gateway.as_deref() {
            let gw = gw_raw.trim();
            if gw.is_empty() {
                removals.push("lxc.net.0.ipv4.gateway");
            } else {
                updates.push(("lxc.net.0.ipv4.gateway", validate_ip_addr(gw, false)?));
            }
        }
        if let Some(ip6_raw) = req.ipv6_cidr.as_deref() {
            let ip6 = ip6_raw.trim();
            if ip6.is_empty() {
                removals.push("lxc.net.0.ipv6.address");
                if req.ipv6_gateway.as_deref().map(str::trim).unwrap_or("").is_empty() {
                    removals.push("lxc.net.0.ipv6.gateway");
                }
            } else {
                updates.push(("lxc.net.0.ipv6.address", validate_ip_cidr(ip6, true)?));
            }
        }
        if let Some(gw6_raw) = req.ipv6_gateway.as_deref() {
            let gw6 = gw6_raw.trim();
            if gw6.is_empty() {
                removals.push("lxc.net.0.ipv6.gateway");
            } else {
                updates.push(("lxc.net.0.ipv6.gateway", validate_ip_addr(gw6, true)?));
            }
        }
        if let Some(mac) = req.mac_addr.as_deref().map(str::trim).filter(|m| m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':')) {
            updates.push(("lxc.net.0.hwaddr", mac.to_string()));
        }
    }
    if let Some(onboot) = req.onboot {
        updates.push(("lxc.start.auto", if onboot { "1".into() } else { "0".into() }));
    }
    if let Some(nesting) = req.nesting {
        updates.push(("lxc.apparmor.allow_nesting", if nesting { "1".into() } else { "0".into() }));
        if nesting {
            updates.push(("lxc.mount.auto", "proc:mixed sys:mixed cgroup:mixed".into()));
        }
    }

    let mut lines: Vec<String> = raw
        .lines()
        .filter(|l| {
            let t = l.trim();
            !(req.net_mode.is_some() && t.starts_with("# cero-net-mode:"))
                && !(eff_net_mode == "none" && (t.starts_with("lxc.net.0.") || t.starts_with("# cero-vlan:") || t.starts_with("# cero-rate:")))
                && !updates.iter().any(|(k, _)| t.starts_with(k) && t[k.len()..].trim_start().starts_with('='))
                && !removals.iter().any(|k| t.starts_with(k) && t[k.len()..].trim_start().starts_with('='))
        })
        .map(String::from)
        .collect();
    if req.net_mode.is_some() {
        lines.push(format!("# cero-net-mode: {eff_net_mode}"));
    }
    for (k, v) in &updates {
        lines.push(format!("{k} = {v}"));
    }
    // Append bind mount (host_path:ct_rel_path, e.g. /mnt/cero-disks/naspool:mnt/nas)
    if let Some(mp) = req.add_mount.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
        if let Some((host_p, ct_p)) = mp.split_once(':') {
            let hp = host_p.trim();
            let cp = ct_p.trim().trim_start_matches('/');
            if hp.starts_with('/') && !cp.is_empty() && !hp.contains("..") && !cp.contains("..") {
                lines.push(format!("lxc.mount.entry = {hp} {cp} none bind,create=dir 0 0"));
            }
        }
    }
    // Append device passthrough (e.g. /dev/dri for Intel/AMD iGPU Jellyfin/Plex)
    if let Some(dev) = req.add_device.as_deref().map(str::trim).filter(|s| s.starts_with("/dev/") && !s.contains('\n') && !s.contains("..")) {
        let rel = dev.trim_start_matches('/');
        if dev == "/dev/dri" {
            lines.push("lxc.cgroup2.devices.allow = c 226:* rwm".into());
            lines.push("lxc.mount.entry = /dev/dri dev/dri none bind,optional,create=dir".into());
        } else {
            lines.push(format!("lxc.mount.entry = {dev} {rel} none bind,optional,create=file"));
        }
    }
    if let Some(ref nic) = req.add_nic {
        let br_n = sanitize_tag(&nic.bridge)?;
        if let Some(ip4) = nic.ip_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            validate_ip_cidr(ip4, false)?;
        }
        if let Some(gw4) = nic.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            validate_ip_addr(gw4, false)?;
        }
        if let Some(ip6) = nic.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            validate_ip_cidr(ip6, true)?;
        }
        if let Some(gw6) = nic.ipv6_gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            validate_ip_addr(gw6, true)?;
        }
        let mut idx = 1usize;
        while idx <= 7 && lines.iter().any(|l| l.trim().starts_with(&format!("lxc.net.{idx}.type"))) {
            idx += 1;
        }
        if idx > 7 {
            return Err("Maximum 7 extra NICs (net1..net7) reached".into());
        }
        let cur_ctid = lines
            .iter()
            .find_map(|l| l.trim().strip_prefix("# cero-ctid:").and_then(|s| s.trim().parse::<u32>().ok()))
            .unwrap_or(100);
        lines.push(format!("lxc.net.{idx}.type = veth"));
        lines.push(format!("lxc.net.{idx}.name = eth{idx}"));
        lines.push(format!("lxc.net.{idx}.link = {br_n}"));
        lines.push(format!("lxc.net.{idx}.flags = up"));
        lines.push(format!("lxc.net.{idx}.veth.pair = veth{cur_ctid}i{idx}"));
        if let Some(ip4) = nic.ip_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("lxc.net.{idx}.ipv4.address = {ip4}"));
        }
        if let Some(gw4) = nic.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("lxc.net.{idx}.ipv4.gateway = {gw4}"));
        }
        if let Some(ip6) = nic.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("lxc.net.{idx}.ipv6.address = {ip6}"));
        }
        if let Some(gw6) = nic.ipv6_gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("lxc.net.{idx}.ipv6.gateway = {gw6}"));
        }
        if let Some(mac) = nic.mac_addr.as_deref().map(str::trim).filter(|m| m.len() == 17 && m.chars().all(|c| c.is_ascii_hexdigit() || c == ':')) {
            lines.push(format!("lxc.net.{idx}.hwaddr = {mac}"));
        }
        if let Some(v) = nic.vlan.filter(|v| (1..=4094).contains(v)) {
            lines.push(format!("# cero-net{idx}-vlan: {v}"));
        }
        if let Some(r) = nic.rate_mbps.filter(|r| *r > 0) {
            lines.push(format!("# cero-net{idx}-rate: {}", r.min(100_000)));
        }
    }
    if let Some(rm_nic) = req.remove_nic_idx.filter(|i| (1..=7).contains(i)) {
        let pfx = format!("lxc.net.{rm_nic}.");
        let vpfx = format!("# cero-net{rm_nic}-vlan:");
        let rpfx = format!("# cero-net{rm_nic}-rate:");
        lines.retain(|l| !l.trim().starts_with(&pfx) && !l.trim().starts_with(&vpfx) && !l.trim().starts_with(&rpfx));
    }
    if let Some(br2) = req.extra_nic.as_deref().and_then(|b| sanitize_tag(b).ok()) {
        let idx = lines.iter().filter(|l| l.trim().starts_with("lxc.net.") && l.contains(".type")).count().max(1);
        lines.push(format!("lxc.net.{idx}.type = veth"));
        lines.push(format!("lxc.net.{idx}.name = eth{idx}"));
        lines.push(format!("lxc.net.{idx}.link = {br2}"));
        lines.push(format!("lxc.net.{idx}.flags = up"));
    }
    if let Some(kctl) = req.features_keyctl {
        lines.retain(|l| !l.trim().starts_with("lxc.seccomp.profile"));
        if kctl {
            if let Some(prof) = ensure_seccomp_keyctl_profile() {
                lines.push(format!("lxc.seccomp.profile = {prof}"));
            } else {
                // Keep default seccomp intact rather than disabling syscall filtering entirely.
                lines.push("# cero-features-keyctl: requested".into());
            }
        }
    }
    if let Some(fuse_en) = req.features_fuse {
        lines.retain(|l| !l.contains("/dev/fuse") && !l.contains("c 10:229"));
        if fuse_en {
            lines.push("lxc.cgroup2.devices.allow = c 10:229 rwm".into());
            lines.push("lxc.mount.entry = /dev/fuse dev/fuse none bind,optional,create=file".into());
        }
    }
    if let Some(mknod_en) = req.features_mknod {
        lines.retain(|l| !l.trim().starts_with("# cero-features-mknod:") && !l.trim().starts_with("lxc.cap.keep = mknod"));
        if mknod_en {
            // Track intent only; never grant raw mknod capability via lxc.cap.keep.
            lines.push("# cero-features-mknod: 1".into());
        }
    }
    if let Some(ref fm) = req.features_mount {
        let allowed: Vec<&str> = fm
            .split(|c: char| c == ',' || c == ';' || c.is_whitespace())
            .map(str::trim)
            .filter(|s| matches!(*s, "nfs" | "cifs"))
            .collect();
        lines.retain(|l| {
            let t = l.trim();
            !t.starts_with("# cero-features-mount:")
                && !(t.starts_with("lxc.apparmor.raw") && t.contains("mount fstype="))
                && t != "lxc.apparmor.profile = unconfined"
        });
        if !allowed.is_empty() {
            lines.push(format!("# cero-features-mount: {}", allowed.join(",")));
            for fstype in &allowed {
                lines.push(format!("lxc.apparmor.raw = mount fstype={fstype},"));
            }
        }
    }
    if let Some(ref cm) = req.console_mode {
        if matches!(cm.as_str(), "tty" | "shell") {
            lines.retain(|l| !l.trim().starts_with("# cero-console:"));
            lines.push(format!("# cero-console: {cm}"));
        }
    }
    if let Some(prot) = req.protection {
        lines.retain(|l| l.trim() != "# cero-protection: 1");
        if prot {
            lines.push("# cero-protection: 1".into());
        }
    }
    if let Some(mbps) = req.io_mbps {
        lines.retain(|l| !l.trim().starts_with("lxc.cgroup2.io.max"));
        if mbps > 0 {
            let bps = mbps.min(100_000) * 1_048_576;
            let rootfs = lines
                .iter()
                .find_map(|l| l.trim().strip_prefix("lxc.rootfs.path"))
                .and_then(|r| r.split_once('=').map(|(_, v)| v.trim().strip_prefix("loop:").or_else(|| v.trim().strip_prefix("dir:")).unwrap_or(v.trim())))
                .unwrap_or("/");
            let dev_mm = resolve_mount_maj_min(rootfs).unwrap_or_else(|| "8:0".into());
            lines.push(format!("lxc.cgroup2.io.max = {dev_mm} rbps={bps} wbps={bps}"));
        }
    }
    if let Some(cid) = req.ctid {
        if let Some(owner) = crate::kvm::guest_id_in_use(cid) {
            if !owner.starts_with(&format!("CT '{clean}'")) {
                return Err(format!("Guest ID {cid} is already used by {owner}"));
            }
        }
        lines.retain(|l| {
            let t = l.trim();
            !t.starts_with("# cero-ctid:") && !(t.starts_with("lxc.net.") && t.contains(".veth.pair"))
        });
        lines.push(format!("# cero-ctid: {cid}"));
        lines.push(format!("lxc.net.0.veth.pair = veth{cid}i0"));
        for idx in 1..=7usize {
            if lines.iter().any(|l| l.trim().starts_with(&format!("lxc.net.{idx}.type"))) {
                lines.push(format!("lxc.net.{idx}.veth.pair = veth{cid}i{idx}"));
            }
        }
    }
    if let Some(dns_raw) = req.dns.as_deref().map(str::trim).filter(|s| !s.contains('\n')) {
        lines.retain(|l| !l.trim().starts_with("# cero-dns:"));
        if !dns_raw.is_empty() {
            lines.push(format!("# cero-dns: {dns_raw}"));
        }
    }
    if let Some(sd_raw) = req.searchdomain.as_deref().map(str::trim).filter(|s| !s.contains('\n')) {
        lines.retain(|l| !l.trim().starts_with("# cero-searchdomain:"));
        if !sd_raw.is_empty() {
            lines.push(format!("# cero-searchdomain: {sd_raw}"));
        }
    }
    if let Some(lim) = req.cpu_limit {
        lines.retain(|l| !l.trim().starts_with("# cero-cpulimit:"));
        if lim > 0.0 {
            lines.push(format!("# cero-cpulimit: {}", lim.clamp(0.05, 64.0)));
        }
    }
    if let Some(units) = req.cpu_units {
        lines.retain(|l| !l.trim().starts_with("# cero-cpuunits:"));
        lines.push(format!("# cero-cpuunits: {}", units.clamp(8, 10000)));
    }
    if let Some(vmp) = &req.add_volume_mp {
        let mp_rel = vmp.mp_path.trim().trim_start_matches('/');
        if mp_rel.is_empty()
            || mp_rel.contains("..")
            || mp_rel.chars().any(|c| c.is_whitespace())
        {
            return Err("Invalid container mount path (e.g. mnt/data)".into());
        }
        let images_dir = crate::storage_pools::pool_root(Some(vmp.storage.as_str())).join("images");
        fs::create_dir_all(&images_dir).map_err(|e| format!("mkdir images failed: {e}"))?;
        let pools = crate::storage_pools::list_pools();
        let mut idx = 0usize;
        let mp_raw = loop {
            let fname = format!("ct-{clean}-mp{idx}.raw");
            let taken = pools
                .iter()
                .any(|p| crate::storage_pools::pool_root(Some(&p.id)).join("images").join(&fname).exists());
            if !taken && !images_dir.join(&fname).exists() {
                break images_dir.join(fname);
            }
            idx += 1;
        };
        let mp_str = mp_raw.to_string_lossy().to_string();
        let gb = vmp.size_gb.clamp(1, 4096);
        let trunc = Command::new("truncate")
            .args(["-s", &format!("{gb}G"), mp_str.as_str()])
            .output()
            .map_err(|e| format!("truncate mp volume failed: {e}"))?;
        if !trunc.status.success() {
            return Err(String::from_utf8_lossy(&trunc.stderr).trim().to_string());
        }
        let mkfs = Command::new("mkfs.ext4")
            .args(["-q", "-F", "-m", "1", mp_str.as_str()])
            .output()
            .map_err(|e| format!("mkfs.ext4 mp volume failed: {e}"))?;
        if !mkfs.status.success() {
            let _ = fs::remove_file(&mp_raw);
            return Err(String::from_utf8_lossy(&mkfs.stderr).trim().to_string());
        }
        if lines.iter().any(|l| l.trim().starts_with("lxc.idmap")) {
            let tmp_mp = format!("/tmp/cero-mp-chown-{clean}");
            let _ = fs::create_dir_all(&tmp_mp);
            if Command::new("mount").args(["-o", "loop", mp_str.as_str(), tmp_mp.as_str()]).status().map(|s| s.success()).unwrap_or(false) {
                #[cfg(unix)]
                {
                    let _ = std::os::unix::fs::lchown(&tmp_mp, Some(100_000), Some(100_000));
                }
                let _ = Command::new("umount").arg(&tmp_mp).status();
            }
            let _ = fs::remove_dir(&tmp_mp);
        }
        lines.push(format!("lxc.mount.entry = {mp_str} {mp_rel} ext4 loop,create=dir 0 0"));
    }
    if let Some(ord) = req.startup_order {
        lines.retain(|l| !l.trim().starts_with("# cero-order:"));
        lines.push(format!("# cero-order: {ord}"));
    }
    if let Some(v) = req.vlan {
        lines.retain(|l| !l.trim().starts_with("# cero-vlan:"));
        if (1..=4094).contains(&v) {
            lines.push(format!("# cero-vlan: {v}"));
        }
    }
    if let Some(r) = req.rate_mbps {
        lines.retain(|l| !l.trim().starts_with("# cero-rate:"));
        if r > 0 {
            lines.push(format!("# cero-rate: {}", r.min(100_000)));
        }
    }
    if let Some(tags) = &req.tags {
        lines.retain(|l| !l.trim().starts_with("# cero-tags:"));
        let clean_tags: Vec<String> = tags.iter().filter_map(|t| sanitize_tag(t).ok()).collect();
        if !clean_tags.is_empty() {
            lines.push(format!("# cero-tags: {}", clean_tags.join(",")));
        }
    }
    if let Some(tty) = req.tty {
        lines.retain(|l| !l.trim().starts_with("lxc.tty.max"));
        lines.push(format!("lxc.tty.max = {}", tty.clamp(0, 6)));
    }
    if let Some(ref ep) = req.entrypoint {
        let ep_clean = ep.trim();
        if ep_clean.contains('\n') {
            return Err("Invalid entrypoint".into());
        }
        lines.retain(|l| !l.trim().starts_with("lxc.init.cmd"));
        if !ep_clean.is_empty() && ep_clean != "/sbin/init" {
            lines.push(format!("lxc.init.cmd = {ep_clean}"));
        }
    }
    if let Some(ref envs) = req.env_vars {
        lines.retain(|l| !l.trim().starts_with("lxc.environment.runtime"));
        for kv in envs {
            let t = kv.trim();
            if t.contains('=') && !t.contains('\n') && !t.contains('\0') {
                lines.push(format!("lxc.environment.runtime = {t}"));
            }
        }
    }
    if let Some(rm_idx) = req.remove_mount_idx {
        let mut cur_mp = 0usize;
        let mut removed_vol: Option<String> = None;
        lines.retain(|l| {
            if l.trim().starts_with("lxc.mount.entry") {
                if let Some((_, val)) = l.split_once('=') {
                    let v = val.trim();
                    if v.starts_with("/dev/") {
                        return true;
                    }
                    let keep = cur_mp != rm_idx;
                    if !keep {
                        if let Some(src) = v.split_whitespace().next() {
                            if src.starts_with('/') && src.ends_with(".raw") && src.contains("-mp") {
                                removed_vol = Some(src.to_string());
                            }
                        }
                    }
                    cur_mp += 1;
                    return keep;
                }
            }
            true
        });
        if let Some(vol) = removed_vol {
            if find_ct_pid(&clean).is_none() {
                let _ = fs::remove_file(vol);
            }
        }
    }
    if let Some(rm_dev) = req.remove_device_idx {
        let mut cur_dev = 0usize;
        let mut removed_dri = false;
        lines.retain(|l| {
            if l.trim().starts_with("lxc.mount.entry") {
                if let Some((_, val)) = l.split_once('=') {
                    let v = val.trim();
                    if v.starts_with("/dev/") && !v.starts_with("/dev/fuse") {
                        let keep = cur_dev != rm_dev;
                        if !keep && v.starts_with("/dev/dri") {
                            removed_dri = true;
                        }
                        cur_dev += 1;
                        return keep;
                    }
                }
            }
            true
        });
        if removed_dri && !lines.iter().any(|l| l.contains("/dev/dri")) {
            lines.retain(|l| l.trim() != "lxc.cgroup2.devices.allow = c 226:* rwm");
        }
    }
    if let Some(ref hs) = req.hookscript {
        let valid_hs = crate::kvm::validate_hookscript(hs)?;
        lines.retain(|l| !l.trim().starts_with("# cero-hookscript:"));
        if !valid_hs.is_empty() {
            lines.push(format!("# cero-hookscript: {valid_hs}"));
        }
    }
    fs::write(&cfg_path, format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;

    // Live cgroup2 hot-apply when container is running (1:1 Proxmox online memory/cpu resize)
    if find_ct_pid(&clean).is_some() {
        let cg_dir = [
            format!("/sys/fs/cgroup/lxc.payload.{clean}"),
            format!("/sys/fs/cgroup/lxc/{clean}"),
        ]
        .into_iter()
        .find(|p| Path::new(p).is_dir());
        if let Some(cg) = cg_dir {
            for (k, v) in &updates {
                match *k {
                    "lxc.cgroup2.memory.max" => {
                        let mb = v.trim_end_matches('M').parse::<u64>().unwrap_or(128);
                        let _ = fs::write(format!("{cg}/memory.max"), format!("{}", mb.saturating_mul(1024 * 1024)));
                    }
                    "lxc.cgroup2.memory.swap.max" => {
                        let mb = v.trim_end_matches('M').parse::<u64>().unwrap_or(0);
                        let _ = fs::write(format!("{cg}/memory.swap.max"), format!("{}", mb.saturating_mul(1024 * 1024)));
                    }
                    "lxc.cgroup2.cpu.max" => {
                        let _ = fs::write(format!("{cg}/cpu.max"), v);
                    }
                    "lxc.cgroup2.cpu.weight" => {
                        let _ = fs::write(format!("{cg}/cpu.weight"), v);
                    }
                    _ => {}
                }
            }
        }
    }

    if req.ip_cidr.is_some()
        || req.gateway.is_some()
        || req.ipv6_cidr.is_some()
        || req.ipv6_gateway.is_some()
        || req.dns.is_some()
        || req.searchdomain.is_some()
        || req.hostname.is_some()
        || req.add_nic.is_some()
    {
        sync_ct_network_to_rootfs(&clean);
    }
    Ok(())
}

fn chown_if_unpriv(path: &Path, unpriv: bool) {
    #[cfg(unix)]
    if unpriv && path.exists() {
        let _ = std::os::unix::fs::lchown(path, Some(100_000), Some(100_000));
    }
    #[cfg(not(unix))]
    let _ = (path, unpriv);
}

fn apply_rootfs_sync_at(
    root: &Path,
    hostname: Option<&str>,
    ip4: Option<&str>,
    gw4: Option<&str>,
    ip6: Option<&str>,
    gw6: Option<&str>,
    dns: Option<&str>,
    searchdomain: Option<&str>,
    extra_nics_net: &[(usize, Option<String>, Option<String>, Option<String>, Option<String>)],
    unpriv: bool,
    has_eth0: bool,
) {
    if has_eth0 {
        apply_ct_static_net_to_rootfs(root, ip4, gw4, ip6, gw6, dns);
    } else {
        let _ = fs::remove_file(root.join("etc/systemd/network/10-cero-eth0.network"));
    }
    let np_file = root.join("etc/netplan/10-lxc.yaml");
    if np_file.exists() && !extra_nics_net.is_empty() {
        if let Ok(mut yaml) = fs::read_to_string(&np_file) {
            for (idx, e_ip4, e_gw4, e_ip6, e_gw6) in extra_nics_net {
                if e_ip4.is_some() || e_ip6.is_some() {
                    yaml.push_str(&format!("    eth{idx}:\n      dhcp4: false\n      dhcp6: false\n      addresses:\n"));
                    if let Some(v4) = e_ip4.as_deref().filter(|s| s.contains('/')) {
                        yaml.push_str(&format!("        - {v4}\n"));
                    }
                    if let Some(v6) = e_ip6.as_deref().filter(|s| s.contains('/')) {
                        yaml.push_str(&format!("        - {v6}\n"));
                    }
                    let has_g4 = e_gw4.as_deref().is_some_and(|s| !s.is_empty());
                    let has_g6 = e_gw6.as_deref().is_some_and(|s| !s.is_empty());
                    if has_g4 || has_g6 {
                        yaml.push_str("      routes:\n");
                        if let Some(g4) = e_gw4.as_deref().filter(|s| !s.is_empty()) {
                            yaml.push_str(&format!("        - to: default\n          via: {g4}\n"));
                        }
                        if let Some(g6) = e_gw6.as_deref().filter(|s| !s.is_empty()) {
                            yaml.push_str(&format!("        - to: \"::/0\"\n          via: {g6}\n"));
                        }
                    }
                }
            }
            let _ = fs::write(&np_file, yaml);
        }
    }
    chown_if_unpriv(&np_file, unpriv);
    let sd_dir = root.join("etc/systemd/network");
    if sd_dir.exists() {
        for (idx, e_ip4, e_gw4, e_ip6, e_gw6) in extra_nics_net {
            if e_ip4.is_some() || e_ip6.is_some() {
                let mut net = format!("[Match]\nName=eth{idx}\n\n[Network]\nDHCP=no\n");
                if let Some(v4) = e_ip4.as_deref().filter(|s| s.contains('/')) {
                    net.push_str(&format!("Address={v4}\n"));
                }
                if let Some(g4) = e_gw4.as_deref().filter(|s| !s.is_empty()) {
                    net.push_str(&format!("Gateway={g4}\n"));
                }
                if let Some(v6) = e_ip6.as_deref().filter(|s| s.contains('/')) {
                    net.push_str(&format!("Address={v6}\n"));
                }
                if let Some(g6) = e_gw6.as_deref().filter(|s| !s.is_empty()) {
                    net.push_str(&format!("Gateway={g6}\n"));
                }
                let p = sd_dir.join(format!("10-cero-eth{idx}.network"));
                let _ = fs::write(&p, net);
                chown_if_unpriv(&p, unpriv);
            }
        }
        chown_if_unpriv(&sd_dir.join("10-cero-eth0.network"), unpriv);
    }
    if root.join("etc").is_dir() {
        if let Some(h) = hostname.map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            let hp = root.join("etc/hostname");
            let _ = fs::write(&hp, format!("{h}\n"));
            chown_if_unpriv(&hp, unpriv);
        }
        let mut rconf = Vec::new();
        if let Some(sd) = searchdomain.map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            rconf.push(format!("search {sd}"));
        }
        if let Some(d) = dns.map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n')) {
            for s in d.split(|c: char| c == ',' || c.is_whitespace()).filter(|x| !x.is_empty()) {
                rconf.push(format!("nameserver {s}"));
            }
        }
        if !rconf.is_empty() {
            let rp = root.join("etc/resolv.conf");
            let _ = fs::write(&rp, format!("{}\n", rconf.join("\n")));
            chown_if_unpriv(&rp, unpriv);
        }
    }
}

pub fn sync_ct_network_to_rootfs(name: &str) {
    let Ok(clean) = sanitize_tag(name) else { return };
    let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{clean}/config")) else { return };
    let unpriv = cfg.lines().any(|l| l.trim().starts_with("lxc.idmap"));
    let mut rootfs_path = format!("/var/lib/lxc/{clean}/rootfs");
    let mut hostname: Option<String> = None;
    let mut ip4: Option<String> = None;
    let mut gw4: Option<String> = None;
    let mut ip6: Option<String> = None;
    let mut gw6: Option<String> = None;
    let mut dns: Option<String> = None;
    let mut searchdomain: Option<String> = None;
    let mut extra_map: std::collections::BTreeMap<usize, (Option<String>, Option<String>, Option<String>, Option<String>)> =
        std::collections::BTreeMap::new();
    for line in cfg.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# cero-dns:") {
            let v = rest.trim();
            if !v.is_empty() {
                dns = Some(v.to_string());
            }
            continue;
        }
        if let Some(rest) = t.strip_prefix("# cero-searchdomain:") {
            let v = rest.trim();
            if !v.is_empty() {
                searchdomain = Some(v.to_string());
            }
            continue;
        }
        if let Some((k, v)) = t.split_once('=') {
            let val = v.trim().to_string();
            let key = k.trim();
            match key {
                "lxc.rootfs.path" if !val.is_empty() => {
                    rootfs_path = val
                        .strip_prefix("dir:")
                        .or_else(|| val.strip_prefix("loop:"))
                        .unwrap_or(&val)
                        .to_string();
                }
                "lxc.uts.name" if !val.is_empty() => hostname = Some(val),
                "lxc.net.0.ipv4.address" if !val.is_empty() => ip4 = Some(val),
                "lxc.net.0.ipv4.gateway" if !val.is_empty() => gw4 = Some(val),
                "lxc.net.0.ipv6.address" if !val.is_empty() => ip6 = Some(val),
                "lxc.net.0.ipv6.gateway" if !val.is_empty() => gw6 = Some(val),
                _ if key.starts_with("lxc.net.") && !val.is_empty() => {
                    if let Some((idx_s, fld)) = key.strip_prefix("lxc.net.").and_then(|r| r.split_once('.')) {
                        if let Ok(idx) = idx_s.parse::<usize>() {
                            if (1..=7).contains(&idx) {
                                let ent = extra_map.entry(idx).or_insert((None, None, None, None));
                                match fld {
                                    "ipv4.address" => ent.0 = Some(val),
                                    "ipv4.gateway" => ent.1 = Some(val),
                                    "ipv6.address" => ent.2 = Some(val),
                                    "ipv6.gateway" => ent.3 = Some(val),
                                    _ => {}
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    }
    let extra_vec: Vec<(usize, Option<String>, Option<String>, Option<String>, Option<String>)> =
        extra_map.into_iter().map(|(i, (a, b, c, d))| (i, a, b, c, d)).collect();
    let has_eth0 = parse_ct_net_mode_from_str(&cfg) != "none";
    if rootfs_path.ends_with(".raw") {
        if !is_ct_running_live(&clean) {
            wait_loop_detached(&rootfs_path);
        }
        let attached = find_loop_for_file(&rootfs_path).is_some();
        if attached || !Path::new(&rootfs_path).exists() {
            return;
        }
        let _ = Command::new("modprobe").arg("loop").status();
        let tmp_mnt = format!("/tmp/cero-netsync-{clean}");
        let _ = fs::create_dir_all(&tmp_mnt);
        if Command::new("mount")
            .args(["-o", "loop", &rootfs_path, &tmp_mnt])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
        {
            apply_rootfs_sync_at(
                Path::new(&tmp_mnt),
                hostname.as_deref(),
                ip4.as_deref(),
                gw4.as_deref(),
                ip6.as_deref(),
                gw6.as_deref(),
                dns.as_deref(),
                searchdomain.as_deref(),
                &extra_vec,
                unpriv,
                has_eth0,
            );
            let _ = Command::new("umount").arg(&tmp_mnt).status();
        }
        let _ = fs::remove_dir(&tmp_mnt);
    } else if Path::new(&rootfs_path).is_dir() {
        apply_rootfs_sync_at(
            Path::new(&rootfs_path),
            hostname.as_deref(),
            ip4.as_deref(),
            gw4.as_deref(),
            ip6.as_deref(),
            gw6.as_deref(),
            dns.as_deref(),
            searchdomain.as_deref(),
            &extra_vec,
            unpriv,
            has_eth0,
        );
    }
}

struct ResizeLockGuard(String);

impl Drop for ResizeLockGuard {
    fn drop(&mut self) {
        if let Some(m) = RESIZE_LOCKS.get() {
            if let Ok(mut set) = m.lock() {
                set.remove(&self.0);
            }
        }
    }
}

static RESIZE_LOCKS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

pub fn copy_rootfs_tree(src: &str, dst: &str) -> Result<(), String> {
    if src.contains('\'') || dst.contains('\'') {
        return Err("Invalid rootfs path".into());
    }
    let pipe = format!(
        "tar --numeric-owner --xattrs -C '{src}' -cf - . | tar --numeric-owner --xattrs -C '{dst}' -xf -"
    );
    let tar_out = Command::new("sh").args(["-c", &pipe]).output();
    if let Ok(o) = tar_out {
        if o.status.success() {
            return Ok(());
        }
    }
    let cp = Command::new("cp")
        .args(["-a", &format!("{src}/."), dst])
        .output()
        .map_err(|e| format!("cp rootfs failed: {e}"))?;
    if !cp.status.success() {
        return Err(String::from_utf8_lossy(&cp.stderr).trim().to_string());
    }
    Ok(())
}

pub fn compute_ct_target_gb(
    cur_gb: u64,
    used_gb: u64,
    req_gb: u64,
    exact: bool,
    is_dir: bool,
) -> Result<u64, String> {
    let r = req_gb.clamp(1, 4096);
    if exact {
        let min_safe = used_gb.saturating_add(1).max(2);
        if r < min_safe {
            return Err(format!(
                "Target size ({r} GiB) must be at least {min_safe} GiB (used: {used_gb} GiB + 1 GiB safety headroom)"
            ));
        }
        Ok(r)
    } else {
        let base = if is_dir { used_gb.max(1) } else { cur_gb.max(1) };
        Ok(base.saturating_add(r).clamp(2, 4096))
    }
}

pub fn resize_ct_disk(name: &str, add_gb: u64) -> Result<String, String> {
    resize_ct_disk_opts(name, add_gb, "add")
}

pub fn resize_ct_disk_opts(name: &str, size_gb: u64, mode: &str) -> Result<String, String> {
    resize_ct_volume_opts(name, None, size_gb, mode)
}

pub fn resize_ct_volume_opts(
    name: &str,
    volume: Option<&str>,
    size_gb: u64,
    mode: &str,
) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    {
        let locks = RESIZE_LOCKS.get_or_init(|| Mutex::new(HashSet::new()));
        let mut guard = locks.lock().map_err(|_| "Resize lock poisoned".to_string())?;
        if !guard.insert(clean.clone()) {
            return Err(format!("Disk resize already in progress for CT '{clean}': wait for current operation to finish"));
        }
    }
    let _resize_guard = ResizeLockGuard(clean.clone());
    let vol = volume.map(str::trim).filter(|s| !s.is_empty() && *s != "rootfs");
    if let Some(mp_tag) = vol {
        let (_, _, _, _, _, _, _, _, _, mounts, _, _, _, _) = read_ct_config_meta(&clean);
        let (_, _, _, _, _, mp_vols) = read_ct_pve_meta(&clean, &mounts);
        let matched = mp_vols
            .into_iter()
            .find(|row| row.split('|').next() == Some(mp_tag))
            .ok_or_else(|| format!("Volume '{mp_tag}' not found on CT '{clean}'"))?;
        let raw_path = matched.split('|').nth(1).unwrap_or("").to_string();
        return resize_raw_loop_image(&clean, mp_tag, &raw_path, size_gb, mode.eq_ignore_ascii_case("set"));
    }
    let exact = mode.eq_ignore_ascii_case("set");

    let (_, _, _, _, _, _, _, _, _, _, _, _, _, rootfs_path) = read_ct_config_meta(&clean);

    // Native ZFS subvol resize via zfs refquota when rootfs sits on a ZFS dataset.
    if !rootfs_path.ends_with(".raw") {
        if let Some(zfs_ds) = zfs_dataset_for_mountpoint(&rootfs_path) {
            let cur_gb = read_ct_disk_usage(&rootfs_path).0.max(1);
            let used_gb = cached_dir_usage_bytes(&rootfs_path)
                .unwrap_or(0)
                .div_ceil(1024 * 1024 * 1024)
                .max(1);
            let target_gb = compute_ct_target_gb(cur_gb, used_gb, size_gb, exact, false)?;
            let out = Command::new("zfs")
                .args(["set", &format!("refquota={target_gb}G"), &zfs_ds])
                .output()
                .map_err(|e| format!("zfs set refquota failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            return Ok(format!(
                "Resized ZFS subvol '{zfs_ds}' for CT '{clean}' to {target_gb} GiB"
            ));
        }
    }

    // If CT currently uses directory rootfs (e.g. older restore), convert to a resizable .raw loop image when stopped
    if !rootfs_path.ends_with(".raw") {
        if !Path::new(&rootfs_path).exists() {
            return Err(format!("Container rootfs not found at {rootfs_path}"));
        }
        let running = Command::new("lxc-info")
            .args(["-n", &clean, "-sH"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().eq_ignore_ascii_case("RUNNING"))
            .unwrap_or(false);
        if running {
            return Err(format!(
                "CT '{clean}' uses directory rootfs. Stop CT first to convert & resize it into a .raw disk image."
            ));
        }
        let used_bytes = cached_dir_usage_bytes(&rootfs_path).unwrap_or(0);
        let used_gb = used_bytes.div_ceil(1024 * 1024 * 1024).max(1);
        let target_gb = compute_ct_target_gb(0, used_gb, size_gb, exact, true)?;
        let images_dir = Path::new(DATA_ROOT).join("images");
        let _ = fs::create_dir_all(&images_dir);
        let raw_img = images_dir.join(format!("ct-{clean}.raw"));
        let raw_str = raw_img.to_string_lossy().to_string();
        let tmp_mnt = format!("/tmp/cero-ct-conv-{clean}");
        let _ = fs::create_dir_all(&tmp_mnt);
        let _ = Command::new("modprobe").arg("loop").status();

        let trunc = Command::new("truncate")
            .args(["-s", &format!("{target_gb}G"), &raw_str])
            .output()
            .map_err(|e| format!("truncate failed: {e}"))?;
        if !trunc.status.success() {
            let _ = fs::remove_dir(&tmp_mnt);
            return Err(String::from_utf8_lossy(&trunc.stderr).trim().to_string());
        }
        let mkfs = Command::new("mkfs.ext4")
            .args(["-q", "-F", "-m", "1", &raw_str])
            .output()
            .map_err(|e| format!("mkfs.ext4 failed: {e}"))?;
        if !mkfs.status.success() {
            let _ = fs::remove_file(&raw_img);
            let _ = fs::remove_dir(&tmp_mnt);
            return Err(String::from_utf8_lossy(&mkfs.stderr).trim().to_string());
        }
        let mnt = Command::new("mount")
            .args(["-o", "loop", &raw_str, &tmp_mnt])
            .output()
            .map_err(|e| format!("mount loop failed: {e}"))?;
        if !mnt.status.success() {
            let _ = fs::remove_file(&raw_img);
            let _ = fs::remove_dir(&tmp_mnt);
            return Err(String::from_utf8_lossy(&mnt.stderr).trim().to_string());
        }
        let cp_res = copy_rootfs_tree(&rootfs_path, &tmp_mnt);
        let _ = Command::new("umount").arg(&tmp_mnt).status();
        let _ = fs::remove_dir(&tmp_mnt);
        if let Err(err) = cp_res {
            let _ = fs::remove_file(&raw_img);
            return Err(err);
        }

        let cfg_path = format!("/var/lib/lxc/{clean}/config");
        if let Ok(cfg) = fs::read_to_string(&cfg_path) {
            let mut lines: Vec<String> = cfg
                .lines()
                .map(|l| {
                    if l.trim().starts_with("lxc.rootfs.path") {
                        format!("lxc.rootfs.path = loop:{raw_str}")
                    } else {
                        l.to_string()
                    }
                })
                .collect();
            if !lines.iter().any(|l| l.trim().starts_with("lxc.rootfs.path")) {
                lines.push(format!("lxc.rootfs.path = loop:{raw_str}"));
            }
            fs::write(&cfg_path, format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;
        }
        let _ = fs::remove_dir_all(&rootfs_path);
        return Ok(format!(
            "Converted CT '{clean}' to resizable {target_gb} GiB .raw disk ({used_gb} GiB used)"
        ));
    }

    if !Path::new(&rootfs_path).exists() {
        return Err(format!("CT loop disk image not found at {rootfs_path}"));
    }

    let (cur_gb, used_bytes, _) = read_ct_disk_usage(&rootfs_path);
    let cur_gb = cur_gb.max(1);
    let used_gb = used_bytes.div_ceil(1024 * 1024 * 1024).max(1);
    let target_gb = compute_ct_target_gb(cur_gb, used_gb, size_gb, exact, false)?;
    if target_gb == cur_gb {
        return Ok(format!("CT '{clean}' disk is already {cur_gb} GiB"));
    }

    let active_loop = active_ct_loop_device(&clean, &rootfs_path);

    if target_gb < cur_gb {
        // Safe offline ext4 shrink: requires CT stopped & loop detached; shrink filesystem FIRST, then truncate file
        let running = is_ct_running_live(&clean);
        if running || active_loop.is_some() {
            return Err(format!(
                "Stop CT '{clean}' first before shrinking disk from {cur_gb} GiB to {target_gb} GiB"
            ));
        }
        let fsck = Command::new("e2fsck")
            .args(["-f", "-y", &rootfs_path])
            .output()
            .map_err(|e| format!("e2fsck failed: {e}"))?;
        let fsck_code = fsck.status.code().unwrap_or(8);
        if fsck_code >= 4 {
            return Err(format!(
                "e2fsck reported filesystem errors (exit {fsck_code}): {}",
                String::from_utf8_lossy(&fsck.stderr).trim()
            ));
        }
        let r = Command::new("resize2fs")
            .args([&rootfs_path, &format!("{target_gb}G")])
            .output()
            .map_err(|e| format!("resize2fs shrink failed: {e}"))?;
        if !r.status.success() {
            return Err(String::from_utf8_lossy(&r.stderr).trim().to_string());
        }
        let trunc = Command::new("truncate")
            .args(["-s", &format!("{target_gb}G"), &rootfs_path])
            .output()
            .map_err(|e| format!("truncate shrink failed: {e}"))?;
        if !trunc.status.success() {
            return Err(String::from_utf8_lossy(&trunc.stderr).trim().to_string());
        }
        return Ok(format!(
            "Shrunk CT '{clean}' disk safely from {cur_gb} GiB to {target_gb} GiB"
        ));
    }

    // Grow .raw sparse image; if attached to a live loop device, grow online with losetup -c + resize2fs
    let out = Command::new("truncate")
        .args(["-s", &format!("{target_gb}G"), &rootfs_path])
        .output()
        .map_err(|e| format!("truncate failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    if let Some(loop_dev) = active_loop {
        if let Err(e) = online_resize_loop_ext4(&loop_dev) {
            let _ = Command::new("truncate").args(["-s", &format!("{cur_gb}G"), &rootfs_path]).status();
            return Err(e);
        }
        return Ok(format!(
            "Resized running CT '{clean}' disk online from {cur_gb} GiB to {target_gb} GiB"
        ));
    }

    let _ = Command::new("e2fsck").args(["-f", "-p", &rootfs_path]).output();
    let r = Command::new("resize2fs")
        .arg(&rootfs_path)
        .output()
        .map_err(|e| format!("resize2fs failed: {e}"))?;
    if !r.status.success() {
        return Err(String::from_utf8_lossy(&r.stderr).trim().to_string());
    }
    Ok(format!(
        "Resized CT '{clean}' disk from {cur_gb} GiB to {target_gb} GiB"
    ))
}

fn find_loop_for_file(img_path: &str) -> Option<String> {
    Command::new("losetup")
        .args(["-j", img_path, "-O", "NAME", "--noheadings"])
        .output()
        .ok()
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .next()
                .map(|s| s.trim().to_string())
                .filter(|s| s.starts_with("/dev/loop"))
        })
}

fn is_ct_running_live(clean: &str) -> bool {
    find_ct_pid(clean).is_some()
        || Command::new("lxc-info")
            .args(["-n", clean, "-sH"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().eq_ignore_ascii_case("RUNNING"))
            .unwrap_or(false)
}

/// Wait briefly for kernel autoclear teardown of a stopped CT's `.raw` loop device.
fn wait_loop_detached(img_path: &str) {
    if !img_path.ends_with(".raw") {
        return;
    }
    for attempt in 0..20 {
        let Some(dev) = find_loop_for_file(img_path) else {
            return;
        };
        if attempt >= 5 {
            let _ = Command::new("losetup").args(["-d", &dev]).status();
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

fn active_ct_loop_device(clean: &str, img_path: &str) -> Option<String> {
    if !is_ct_running_live(clean) {
        wait_loop_detached(img_path);
        return find_loop_for_file(img_path);
    }
    let dev = find_loop_for_file(img_path)?;
    let size = Command::new("blockdev")
        .args(["--getsize64", &dev])
        .output()
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
        .unwrap_or(0);
    if size > 0 { Some(dev) } else { None }
}

fn online_resize_loop_ext4(loop_dev: &str) -> Result<(), String> {
    let _ = Command::new("losetup").args(["-c", loop_dev]).status();
    let direct = Command::new("resize2fs")
        .arg(loop_dev)
        .output()
        .map_err(|e| format!("online resize2fs failed: {e}"))?;
    if direct.status.success() {
        return Ok(());
    }
    // Container loop mounts often live only in the container's mount namespace, so expose a host vfsmount briefly.
    #[cfg(unix)]
    let tmp_base = {
        use std::os::unix::fs::PermissionsExt;
        let base = std::path::PathBuf::from("/run/cero-ve/tmp");
        fs::create_dir_all(&base).map_err(|e| e.to_string())?;
        let _ = fs::set_permissions(&base, fs::Permissions::from_mode(0o700));
        base
    };
    #[cfg(not(unix))]
    let tmp_base = std::env::temp_dir();
    let mnt = tmp_base.join(format!("resize-{}", crate::auth::random_hex(6)));
    fs::create_dir_all(&mnt).map_err(|e| format!("create resize mountpoint failed: {e}"))?;
    let mnt_s = mnt.to_string_lossy().to_string();
    let mnt_out = Command::new("mount")
        .args([loop_dev, &mnt_s])
        .output()
        .map_err(|e| {
            let _ = fs::remove_dir(&mnt);
            format!("resize mount failed: {e}")
        })?;
    if !mnt_out.status.success() {
        let _ = fs::remove_dir(&mnt);
        let d_err = String::from_utf8_lossy(&direct.stderr).trim().to_string();
        let m_err = String::from_utf8_lossy(&mnt_out.stderr).trim().to_string();
        return Err(format!("{d_err}; host mount fallback failed: {m_err}"));
    }
    let res = Command::new("resize2fs")
        .arg(loop_dev)
        .output()
        .map_err(|e| format!("online resize2fs failed: {e}"));
    let _ = Command::new("umount").arg(&mnt_s).status();
    let _ = fs::remove_dir(&mnt);
    let out = res?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

fn resize_raw_loop_image(clean: &str, label: &str, img_path: &str, size_gb: u64, exact: bool) -> Result<String, String> {
    if !Path::new(img_path).exists() {
        return Err(format!("CT volume {label} not found at {img_path}"));
    }
    let (cur_gb, used_bytes, _) = read_ct_disk_usage(img_path);
    let cur_gb = cur_gb.max(1);
    let used_gb = used_bytes.div_ceil(1024 * 1024 * 1024).max(1);
    let target_gb = compute_ct_target_gb(cur_gb, used_gb, size_gb, exact, false)?;
    if target_gb == cur_gb {
        return Ok(format!("CT '{clean}' {label} is already {cur_gb} GiB"));
    }
    let active_loop = active_ct_loop_device(clean, img_path);
    if target_gb < cur_gb {
        if find_ct_pid(clean).is_some() || active_loop.is_some() {
            return Err(format!("Stop CT '{clean}' before shrinking {label} from {cur_gb} GiB to {target_gb} GiB"));
        }
        let fsck = Command::new("e2fsck").args(["-f", "-y", img_path]).output().map_err(|e| e.to_string())?;
        if !matches!(fsck.status.code(), Some(0) | Some(1)) {
            return Err(format!(
                "e2fsck failed before shrink ({}): {}",
                fsck.status,
                String::from_utf8_lossy(&fsck.stderr).trim()
            ));
        }
        let r = Command::new("resize2fs").args([img_path, &format!("{target_gb}G")]).output().map_err(|e| e.to_string())?;
        if !r.status.success() { return Err(String::from_utf8_lossy(&r.stderr).trim().to_string()); }
        let t = Command::new("truncate").args(["-s", &format!("{target_gb}G"), img_path]).output().map_err(|e| e.to_string())?;
        if !t.status.success() { return Err(String::from_utf8_lossy(&t.stderr).trim().to_string()); }
        return Ok(format!("Shrunk CT '{clean}' {label} from {cur_gb} GiB to {target_gb} GiB"));
    }
    let t = Command::new("truncate").args(["-s", &format!("{target_gb}G"), img_path]).output().map_err(|e| e.to_string())?;
    if !t.status.success() { return Err(String::from_utf8_lossy(&t.stderr).trim().to_string()); }
    if let Some(loop_dev) = active_loop {
        if let Err(e) = online_resize_loop_ext4(&loop_dev) {
            let _ = Command::new("truncate").args(["-s", &format!("{cur_gb}G"), img_path]).status();
            return Err(e);
        }
    } else {
        let fsck = Command::new("e2fsck").args(["-f", "-p", img_path]).output().map_err(|e| e.to_string())?;
        if !matches!(fsck.status.code(), Some(0) | Some(1)) {
            return Err(format!(
                "e2fsck failed before resize ({}): {}",
                fsck.status,
                String::from_utf8_lossy(&fsck.stderr).trim()
            ));
        }
        let r = Command::new("resize2fs").arg(img_path).output().map_err(|e| e.to_string())?;
        if !r.status.success() { return Err(String::from_utf8_lossy(&r.stderr).trim().to_string()); }
    }
    Ok(format!("Resized CT '{clean}' {label} from {cur_gb} GiB to {target_gb} GiB"))
}

pub fn clone_container(src: &str, dst: &str) -> Result<String, String> {
    clone_container_opts(src, dst, None, None)
}

pub fn clone_container_opts(
    src: &str,
    dst: &str,
    target_id: Option<u32>,
    target_storage: Option<&str>,
) -> Result<String, String> {
    let s = sanitize_tag(src)?;
    let d = sanitize_tag(dst)?;
    let dst_dir = format!("/var/lib/lxc/{d}");
    if Path::new(&dst_dir).exists() {
        return Err(format!("Container '{d}' already exists"));
    }
    let new_id = if let Some(cid) = target_id {
        if let Some(owner) = crate::kvm::guest_id_in_use(cid) {
            return Err(format!("Guest ID {cid} is already used by {owner}"));
        }
        cid
    } else {
        crate::kvm::next_vm_id(&crate::kvm::list_vms().unwrap_or_default())
    };
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, src_rootfs) = read_ct_config_meta(&s);
    if src_rootfs.ends_with(".raw") && Path::new(&src_rootfs).exists() {
        if find_ct_pid(&s).is_some() {
            return Err(format!("Stop CT '{s}' first before cloning its .raw disk"));
        }
        let images_dir = crate::storage_pools::pool_root(target_storage).join("images");
        fs::create_dir_all(&images_dir).map_err(|e| e.to_string())?;
        let dst_raw = images_dir.join(format!("ct-{d}.raw"));
        let dst_raw_str = dst_raw.to_string_lossy().to_string();
        let cp = Command::new("cp")
            .args(["--reflink=auto", "--sparse=always", &src_rootfs, &dst_raw_str])
            .output();
        if !matches!(cp, Ok(ref o) if o.status.success()) {
            fs::copy(&src_rootfs, &dst_raw).map_err(|e| format!("copy .raw disk failed: {e}"))?;
        }
        fs::create_dir_all(&dst_dir).map_err(|e| format!("mkdir dst ct failed: {e}"))?;
        let (_, _, _, _, _, _, _, _, _, src_mounts, _, _, _, _) = read_ct_config_meta(&s);
        let (_, _, _, _, _, src_mps) = read_ct_pve_meta(&s, &src_mounts);
        let raw_cfg = fs::read_to_string(format!("/var/lib/lxc/{s}/config")).unwrap_or_default();
        let mut lines: Vec<String> = raw_cfg
            .lines()
            .filter(|l| {
                let t = l.trim();
                let is_net_reset = (1..=7).any(|i| {
                    t.starts_with(&format!("lxc.net.{i}.hwaddr"))
                        || t.starts_with(&format!("lxc.net.{i}.veth.pair"))
                });
                t != "# cero-template"
                    && t != "# cero-protection: 1"
                    && !t.starts_with("# cero-ctid:")
                    && !t.starts_with("lxc.net.0.veth.pair")
                    && !t.starts_with("lxc.net.0.hwaddr")
                    && !t.starts_with("lxc.uts.name")
                    && !t.starts_with("lxc.rootfs.path")
                    && !is_net_reset
            })
            .map(String::from)
            .collect();
        for row in src_mps {
            let cols: Vec<&str> = row.split('|').collect();
            if cols.len() >= 2 {
                let mp_tag = cols[0];
                let src_mp_raw = cols[1];
                if Path::new(src_mp_raw).is_file() {
                    let dst_mp_raw = images_dir.join(format!("ct-{d}-{mp_tag}.raw"));
                    let dst_mp_str = dst_mp_raw.to_string_lossy().to_string();
                    let cp_mp = Command::new("cp")
                        .args(["--reflink=auto", "--sparse=always", src_mp_raw, &dst_mp_str])
                        .output();
                    if !matches!(cp_mp, Ok(ref o) if o.status.success()) {
                        let _ = fs::copy(src_mp_raw, &dst_mp_raw);
                    }
                    for l in &mut lines {
                        if l.contains(src_mp_raw) {
                            *l = l.replace(src_mp_raw, &dst_mp_str);
                        }
                    }
                }
            }
        }
        for idx in 1..=7usize {
            if lines.iter().any(|l| l.trim().starts_with(&format!("lxc.net.{idx}.type"))) {
                lines.push(format!("lxc.net.{idx}.veth.pair = veth{new_id}i{idx}"));
            }
        }
        lines.push(format!("lxc.uts.name = {d}"));
        lines.push(format!("lxc.rootfs.path = loop:{dst_raw_str}"));
        lines.push(format!("# cero-ctid: {new_id}"));
        lines.push(format!("lxc.net.0.veth.pair = veth{new_id}i0"));
        fs::write(format!("{dst_dir}/config"), format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;
        sync_ct_network_to_rootfs(&d);
        return Ok(format!("Cloned .raw CT '{s}' to '{d}' (ID {new_id})"));
    }

    let out = Command::new("lxc-copy")
        .args(["-n", &s, "-N", &d])
        .output()
        .map_err(|e| format!("lxc-copy failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    // Strip template marker & assign unique CTID on clone
    let cfg_path = format!("{dst_dir}/config");
    if let Ok(cfg) = fs::read_to_string(&cfg_path) {
        let mut cleaned: Vec<String> = cfg
            .lines()
            .filter(|l| {
                let t = l.trim();
                let is_net_reset = (0..=7usize).any(|idx| {
                    t.starts_with(&format!("lxc.net.{idx}.veth.pair"))
                        || t.starts_with(&format!("lxc.net.{idx}.hwaddr"))
                });
                t != "# cero-template"
                    && t != "# cero-protection: 1"
                    && !t.starts_with("# cero-ctid:")
                    && !is_net_reset
            })
            .map(String::from)
            .collect();
        cleaned.push(format!("# cero-ctid: {new_id}"));
        cleaned.push(format!("lxc.net.0.veth.pair = veth{new_id}i0"));
        for idx in 1..=7usize {
            if cleaned.iter().any(|l| l.trim().starts_with(&format!("lxc.net.{idx}.type"))) {
                cleaned.push(format!("lxc.net.{idx}.veth.pair = veth{new_id}i{idx}"));
            }
        }
        let _ = fs::write(&cfg_path, format!("{}\n", cleaned.join("\n")));
    }
    Ok(format!("Cloned CT '{s}' to '{d}' (ID {new_id})"))
}

pub fn move_ct_volume(name: &str, target_storage: &str) -> Result<String, String> {
    move_ct_volume_opts(name, None, target_storage, true)
}

pub fn move_ct_volume_opts(
    name: &str,
    volume: Option<&str>,
    target_storage: &str,
    delete_source: bool,
) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    if find_ct_pid(&clean).is_some() {
        return Err(format!("Stop CT '{clean}' first before moving volume"));
    }
    let vol = volume.map(str::trim).filter(|s| !s.is_empty() && *s != "rootfs");
    if let Some(mp_tag) = vol {
        let (_, _, _, _, _, _, _, _, _, mounts, _, _, _, _) = read_ct_config_meta(&clean);
        let (_, _, _, _, _, mp_vols) = read_ct_pve_meta(&clean, &mounts);
        let matched = mp_vols
            .into_iter()
            .find(|row| row.split('|').next() == Some(mp_tag))
            .ok_or_else(|| format!("Volume '{mp_tag}' not found on CT '{clean}'"))?;
        let src_raw = matched.split('|').nth(1).unwrap_or("").to_string();
        let fname = Path::new(&src_raw).file_name().and_then(|s| s.to_str()).ok_or("Invalid mountpoint path")?;
        let target_images = crate::storage_pools::pool_root(Some(target_storage)).join("images");
        fs::create_dir_all(&target_images).map_err(|e| format!("mkdir target images failed: {e}"))?;
        let dst_raw = target_images.join(fname);
        let dst_str = dst_raw.to_string_lossy().to_string();
        if src_raw == dst_str {
            return Ok(format!("CT '{clean}' {mp_tag} is already on '{target_storage}'"));
        }
        let cp = Command::new("cp").args(["--reflink=auto", "--sparse=always", &src_raw, &dst_str]).output();
        if !matches!(cp, Ok(ref o) if o.status.success()) {
            fs::copy(&src_raw, &dst_raw).map_err(|e| format!("copy {mp_tag} failed: {e}"))?;
        }
        let cfg_path = format!("/var/lib/lxc/{clean}/config");
        let cfg = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
        let updated = cfg.replace(&src_raw, &dst_str);
        fs::write(&cfg_path, updated).map_err(|e| e.to_string())?;
        if delete_source {
            let _ = fs::remove_file(&src_raw);
        }
        return Ok(format!("Moved CT '{clean}' {mp_tag} to '{target_storage}' ({dst_str})"));
    }
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, src_rootfs) = read_ct_config_meta(&clean);
    let target_images = crate::storage_pools::pool_root(Some(target_storage)).join("images");
    fs::create_dir_all(&target_images).map_err(|e| format!("mkdir target images failed: {e}"))?;
    let dst_raw = target_images.join(format!("ct-{clean}.raw"));
    let dst_str = dst_raw.to_string_lossy().to_string();

    if src_rootfs.ends_with(".raw") {
        if src_rootfs == dst_str {
            return Ok(format!("CT '{clean}' volume is already on '{target_storage}'"));
        }
        if !Path::new(&src_rootfs).exists() {
            return Err(format!("Source CT volume {src_rootfs} not found"));
        }
        let cp = Command::new("cp")
            .args(["--reflink=auto", "--sparse=always", &src_rootfs, &dst_str])
            .output();
        if !matches!(cp, Ok(ref o) if o.status.success()) {
            fs::copy(&src_rootfs, &dst_raw).map_err(|e| format!("copy volume failed: {e}"))?;
        }
    } else if Path::new(&src_rootfs).is_dir() {
        let used_bytes = cached_dir_usage_bytes(&src_rootfs).unwrap_or(1_073_741_824);
        let alloc_gb = (used_bytes.div_ceil(1024 * 1024 * 1024).saturating_add(4)).clamp(8, 4096);
        let tmp_mnt = format!("/tmp/cero-ct-move-{clean}");
        let _ = fs::create_dir_all(&tmp_mnt);
        let _ = Command::new("modprobe").arg("loop").status();
        let ok = Command::new("truncate")
            .args(["-s", &format!("{alloc_gb}G"), &dst_str])
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
            && Command::new("mkfs.ext4")
                .args(["-q", "-F", "-m", "1", &dst_str])
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
            && Command::new("mount")
                .args(["-o", "loop", &dst_str, &tmp_mnt])
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        if !ok {
            let _ = fs::remove_file(&dst_raw);
            let _ = fs::remove_dir(&tmp_mnt);
            return Err("Failed creating/mounting target .raw volume".into());
        }
        let cp_res = copy_rootfs_tree(&src_rootfs, &tmp_mnt);
        let _ = Command::new("umount").arg(&tmp_mnt).status();
        let _ = fs::remove_dir(&tmp_mnt);
        if let Err(e) = cp_res {
            let _ = fs::remove_file(&dst_raw);
            return Err(e);
        }
    } else {
        return Err(format!("CT rootfs {src_rootfs} not found"));
    }

    let cfg_path = format!("/var/lib/lxc/{clean}/config");
    let cfg = fs::read_to_string(&cfg_path).map_err(|e| e.to_string())?;
    let mut lines: Vec<String> = cfg
        .lines()
        .map(|l| {
            if l.trim().starts_with("lxc.rootfs.path") {
                format!("lxc.rootfs.path = loop:{dst_str}")
            } else {
                l.to_string()
            }
        })
        .collect();
    if !lines.iter().any(|l| l.trim().starts_with("lxc.rootfs.path")) {
        lines.push(format!("lxc.rootfs.path = loop:{dst_str}"));
    }
    fs::write(&cfg_path, format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;

    if delete_source {
        if src_rootfs.ends_with(".raw") {
            let _ = fs::remove_file(&src_rootfs);
        } else {
            let _ = fs::remove_dir_all(&src_rootfs);
        }
    }
    Ok(format!("Moved CT '{clean}' volume to storage '{target_storage}' ({dst_str})"))
}

pub fn convert_ct_to_template(name: &str) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    if is_ct_running_live(&clean) {
        return Err(format!("Stop CT '{clean}' before converting it to a template"));
    }
    let cfg_path = format!("/var/lib/lxc/{clean}/config");
    let mut cfg = fs::read_to_string(&cfg_path).map_err(|_| format!("Container '{clean}' not found"))?;
    if !cfg.lines().any(|l| l.trim() == "# cero-template") {
        cfg.push_str("\n# cero-template\n");
        fs::write(&cfg_path, cfg).map_err(|e| e.to_string())?;
    }
    Ok(format!("Converted CT '{clean}' to template"))
}

pub fn has_lxc_apparmor_profile() -> bool {
    fs::read_to_string("/sys/kernel/security/apparmor/profiles")
        .map(|s| s.contains("lxc-container-default"))
        .unwrap_or(false)
}

pub fn compute_cpuset_range(ctid: u32, cores: u32, host_cores: u32) -> Option<String> {
    if host_cores <= 1 || cores == 0 || cores >= host_cores {
        return None;
    }
    let start = ctid % host_cores;
    let mut cpus: Vec<u32> = (0..cores).map(|i| (start + i) % host_cores).collect();
    cpus.sort_unstable();
    cpus.dedup();
    Some(cpus.into_iter().map(|c| c.to_string()).collect::<Vec<_>>().join(","))
}

fn cgroup2_has_cpuset() -> bool {
    fs::read_to_string("/sys/fs/cgroup/cgroup.subtree_control")
        .map(|s| s.split_whitespace().any(|c| c == "cpuset"))
        .unwrap_or(false)
}

pub fn container_action(name: &str, action: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    if action == "destroy" && read_ct_extended_meta(&clean).0 {
        return Err(format!("CT '{clean}' is protected: disable Protection in Options before removing"));
    }
    let mut applied_cpuset = false;
    let hook = read_ct_view_extras(&clean).4;
    if action == "start" {
        if let Ok(raw_cfg) = fs::read_to_string(format!("/var/lib/lxc/{clean}/config")) {
            if raw_cfg.lines().any(|l| l.trim() == "# cero-template") {
                return Err(format!("CT '{clean}' is a template; clone it before starting"));
            }
        }
        crate::kvm::run_guest_hookscript(&hook, &clean, "pre-start")?;
        // Ensure lxcfs is active so /proc/meminfo, /proc/cpuinfo, /proc/stat & /sys cpu reflect CT quotas (1:1 Proxmox)
        if Path::new("/usr/bin/lxcfs").exists() && !Path::new("/var/lib/lxcfs/proc/meminfo").exists() {
            let _ = Command::new("systemctl").args(["start", "lxcfs.service"]).status();
        }
        if read_ct_net_mode(&clean) == "nat" {
            crate::network::ensure_nat_bridge()?;
        }
        // Proxmox pre-start hook: sync configured network/DNS/hostname to rootfs before boot
        sync_ct_network_to_rootfs(&clean);
        // Auto-remap missing bridge (e.g. br0 from migrated vzdump) to host vmbr0/lxcbr0 and sync cpuset.cpus
        let cfg_path = format!("/var/lib/lxc/{clean}/config");
        let (ctid_opt, cores, _, _, _, _, _, _, _, _, _, _, _, _) = read_ct_config_meta(&clean);
        let host_cores = std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1);
        let desired_cpuset = if cgroup2_has_cpuset() {
            compute_cpuset_range(ctid_opt.unwrap_or(100), cores, host_cores)
        } else {
            None
        };
        if let Ok(cfg) = fs::read_to_string(&cfg_path) {
            let mut changed = false;
            let mut out_lines = Vec::new();
            let mut had_cpuset = false;
            for line in cfg.lines() {
                if line.trim().starts_with("lxc.cgroup2.cpuset.cpus") {
                    had_cpuset = true;
                    changed = true;
                    continue;
                }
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
            if let Some(ref cpuset) = desired_cpuset {
                out_lines.push(format!("lxc.cgroup2.cpuset.cpus = {cpuset}"));
                applied_cpuset = true;
                changed = true;
            } else if had_cpuset {
                changed = true;
            }
            if changed {
                let _ = fs::write(&cfg_path, format!("{}\n", out_lines.join("\n")));
            }
        }
    }
    if action == "start" {
        ensure_root_subids();
    }
    let (bin, args): (&str, Vec<&str>) = match action {
        "start" => ("lxc-start", vec!["-n", &clean, "-d"]),
        "stop" => ("lxc-stop", vec!["-n", &clean, "-t", "15"]),
        "reboot" => ("lxc-stop", vec!["-n", &clean, "-r"]),
        "kill" => ("lxc-stop", vec!["-n", &clean, "-k"]),
        "destroy" => ("lxc-destroy", vec!["-n", &clean, "-f"]),
        _ => return Err("Unsupported container action".into()),
    };

    let (destroy_ctid, destroy_files, destroy_zfs): (Option<u32>, Vec<String>, Vec<String>) = if action == "destroy" {
        let (cid_opt, _, _, _, _, _, _, _, _, mounts, _, _, _, rpath) = read_ct_config_meta(&clean);
        let mut files = Vec::new();
        let mut zfs_datasets = Vec::new();
        if rpath.ends_with(".raw") {
            files.push(rpath);
        } else if let Some(ds) = zfs_dataset_for_mountpoint(&rpath) {
            zfs_datasets.push(ds);
        }
        for m in mounts {
            if let Some(src) = m.split_whitespace().next() {
                if src.starts_with('/') && src.ends_with(".raw") && src.contains("-mp") {
                    files.push(src.to_string());
                } else if src.starts_with('/') {
                    if let Some(ds) = zfs_dataset_for_mountpoint(src) {
                        zfs_datasets.push(ds);
                    }
                }
            }
        }
        (cid_opt, files, zfs_datasets)
    } else {
        (None, Vec::new(), Vec::new())
    };

    if action == "stop" || action == "kill" {
        let _ = crate::kvm::run_guest_hookscript(&hook, &clean, "pre-stop");
    }

    let mut out = Command::new(bin)
        .args(&args)
        .output()
        .map_err(|e| format!("{bin} failed: {e}"))?;
    if !out.status.success() && applied_cpuset {
        // Fallback: if host cgroup slice rejects cpuset delegation, strip cpuset.cpus and retry start with lxcfs + cpu.max
        let cfg_path = format!("/var/lib/lxc/{clean}/config");
        if let Ok(cfg) = fs::read_to_string(&cfg_path) {
            let cleaned: Vec<&str> = cfg
                .lines()
                .filter(|l| !l.trim().starts_with("lxc.cgroup2.cpuset.cpus"))
                .collect();
            let _ = fs::write(&cfg_path, format!("{}\n", cleaned.join("\n")));
        }
        out = Command::new(bin)
            .args(&args)
            .output()
            .map_err(|e| format!("{bin} failed: {e}"))?;
    }
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    if action == "stop" || action == "kill" {
        let (_, _, _, _, _, _, _, _, _, _, _, _, _, rpath) = read_ct_config_meta(&clean);
        wait_loop_detached(&rpath);
        let _ = crate::kvm::run_guest_hookscript(&hook, &clean, "post-stop");
    }
    if action == "start" || action == "reboot" {
        let _ = crate::kvm::run_guest_hookscript(&hook, &clean, "post-start");
        let (ctid_opt, _, _, _, bridge, _, _, _, _, _, _, _, _, _) = read_ct_config_meta(&clean);
        let (vlan, rate_mbps, _) = read_ct_net_extras(&clean);
        let veth = format!("veth{}i0", ctid_opt.unwrap_or(100));
        if Path::new(&format!("/sys/class/net/{veth}")).exists() {
            if let Some(vid) = vlan {
                let _ = Command::new("ip")
                    .args(["link", "set", "dev", &bridge, "type", "bridge", "vlan_filtering", "1"])
                    .status();
                let _ = Command::new("bridge").args(["vlan", "del", "dev", &veth, "vid", "1"]).status();
                let _ = Command::new("bridge")
                    .args(["vlan", "add", "dev", &veth, "vid", &vid.to_string(), "pvid", "untagged"])
                    .status();
            }
            if rate_mbps > 0 {
                let _ = Command::new("tc")
                    .args([
                        "qdisc", "replace", "dev", &veth, "root", "tbf",
                        "rate", &format!("{}mbit", rate_mbps.saturating_mul(8)),
                        "burst", "64kbit", "latency", "50ms",
                    ])
                    .status();
            }
        }
        let (_, _, _, _, extra_nics) = read_ct_extended_meta(&clean);
        let ctid = ctid_opt.unwrap_or(100);
        let cfg_raw = fs::read_to_string(format!("/var/lib/lxc/{clean}/config")).unwrap_or_default();
        for spec in extra_nics {
            let cols: Vec<&str> = spec.split('|').collect();
            if cols.len() >= 6 {
                let idx_s = cols[0].trim_start_matches("net");
                let br = cols[2];
                if let Ok(idx) = idx_s.parse::<usize>() {
                    let vn = format!("veth{ctid}i{idx}");
                    if Path::new(&format!("/sys/class/net/{vn}")).exists() {
                        if let Ok(vid) = cols[5].parse::<u16>() {
                            if (1..=4094).contains(&vid) {
                                let _ = Command::new("ip")
                                    .args(["link", "set", "dev", br, "type", "bridge", "vlan_filtering", "1"])
                                    .status();
                                let _ = Command::new("bridge").args(["vlan", "del", "dev", &vn, "vid", "1"]).status();
                                let _ = Command::new("bridge")
                                    .args(["vlan", "add", "dev", &vn, "vid", &vid.to_string(), "pvid", "untagged"])
                                    .status();
                            }
                        }
                        if let Some(rate_mbps) = cfg_raw
                            .lines()
                            .find_map(|l| l.trim().strip_prefix(&format!("# cero-net{idx}-rate:")).and_then(|s| s.trim().parse::<u32>().ok()))
                        {
                            if rate_mbps > 0 {
                                let _ = Command::new("tc")
                                    .args([
                                        "qdisc", "replace", "dev", &vn, "root", "tbf",
                                        "rate", &format!("{}mbit", rate_mbps.saturating_mul(8)),
                                        "burst", "64kbit", "latency", "50ms",
                                    ])
                                    .status();
                            }
                        }
                    }
                }
            }
        }
    }
    for img in destroy_files {
        let _ = fs::remove_file(img);
    }
    for ds in destroy_zfs {
        let _ = Command::new("zfs").args(["destroy", "-r", &ds]).status();
    }
    if action == "destroy" {
        let _ = fs::remove_dir_all(ct_snaps_dir(&clean));
        if let Some(cid) = destroy_ctid {
            crate::cluster::unregister_cluster_guest_id(cid);
        }
    }
    Ok(())
}

pub fn templates_cache_dir() -> std::path::PathBuf {
    Path::new(DATA_ROOT).join("template/cache")
}

pub fn templates_cache_dir_for(storage: Option<&str>) -> std::path::PathBuf {
    crate::storage_pools::pool_root(storage).join("template/cache")
}

const TEMPLATE_CATALOG_FILE: &str = "/var/lib/cero-ve/template-catalog.json";

pub fn parse_aplinfo(raw: &str, base_url: &str, default_section: &str, source: &str) -> Vec<LxcTemplateView> {
    let mut out = Vec::new();
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut last_key = String::new();
    let flush = |f: &mut HashMap<String, String>, dest: &mut Vec<LxcTemplateView>| {
        if f.is_empty() {
            return;
        }
        let pkg = f.get("package").cloned().unwrap_or_default().trim().to_string();
        let loc = f.get("location").cloned().unwrap_or_default().trim().to_string();
        let kind = f.get("type").cloned().unwrap_or_default().trim().to_lowercase();
        let arch = f.get("architecture").cloned().unwrap_or_else(|| "amd64".into()).trim().to_lowercase();
        let type_ok = kind.is_empty() || kind == "lxc";
        let arch_ok = arch.is_empty() || arch == "amd64" || arch == "all";
        if !pkg.is_empty() && !loc.is_empty() && type_ok && arch_ok {
            let ver = f.get("version").cloned().unwrap_or_default().trim().to_string();
            let sec = f
                .get("section")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| default_section.to_string());
            let os = f.get("os").cloned().unwrap_or_default().trim().to_string();
            let dist = if !os.is_empty() {
                os
            } else {
                pkg.split('-').next().unwrap_or(&pkg).to_string()
            };
            let id = loc.rsplit('/').next().unwrap_or(&loc).trim().to_string();
            let download_url = if loc.starts_with("http://") || loc.starts_with("https://") {
                loc.clone()
            } else {
                format!("{}/{}", base_url.trim_end_matches('/'), loc.trim_start_matches('/'))
            };
            let desc_raw = f.get("description").cloned().unwrap_or_default().trim().to_string();
            let hl = f
                .get("headline")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    desc_raw
                        .lines()
                        .next()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(String::from)
                        .unwrap_or_else(|| pkg.clone())
                });
            let description = if desc_raw.is_empty() { hl.clone() } else { desc_raw };
            dest.push(LxcTemplateView {
                id,
                package: pkg,
                version: ver.clone(),
                section: sec,
                dist,
                release: ver,
                arch,
                headline: hl,
                description,
                download_url,
                source: source.to_string(),
                cached: false,
                size_bytes: 0,
            });
        }
        f.clear();
    };

    for line in raw.lines() {
        let trimmed = line.trim_end_matches('\r');
        if trimmed.trim().is_empty() {
            flush(&mut fields, &mut out);
            last_key.clear();
            continue;
        }
        if (trimmed.starts_with(' ') || trimmed.starts_with('\t')) && !last_key.is_empty() {
            let cont = trimmed.trim();
            let cur = fields.entry(last_key.clone()).or_default();
            if cont == "." {
                cur.push('\n');
            } else {
                if !cur.is_empty() && !cur.ends_with('\n') {
                    cur.push(' ');
                }
                cur.push_str(cont);
            }
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim().to_lowercase();
            fields.insert(key.clone(), v.trim().to_string());
            last_key = key;
        }
    }
    flush(&mut fields, &mut out);
    out
}

pub fn parse_lxc_index_system(raw: &str) -> Vec<LxcTemplateView> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = t.split(';').collect();
        if cols.len() < 6 {
            continue;
        }
        let (dist, rel, arch, variant, build, path) = (
            cols[0].trim(),
            cols[1].trim(),
            cols[2].trim(),
            cols[3].trim(),
            cols[4].trim(),
            cols[5].trim(),
        );
        if arch != "amd64" || variant != "default" || dist.is_empty() || rel.is_empty() || path.is_empty() {
            continue;
        }
        out.push(LxcTemplateView {
            id: format!("{dist}-{rel}-amd64.tar.xz"),
            package: format!("{dist}-{rel}"),
            version: build.to_string(),
            section: "system".into(),
            dist: dist.to_string(),
            release: rel.to_string(),
            arch: arch.to_string(),
            headline: format!("{dist} {rel} ({arch} {variant})"),
            description: format!("Official Linux Containers rootfs image for {dist} {rel} ({arch})."),
            download_url: format!("https://images.linuxcontainers.org/{}/rootfs.tar.xz", path.trim_matches('/')),
            source: "linuxcontainers".into(),
            cached: false,
            size_bytes: 0,
        });
    }
    out
}

fn builtin_lxc_templates() -> Vec<LxcTemplateView> {
    let catalog = [
        ("debian", "trixie", "Debian 13 (Trixie) standard system"),
        ("debian", "bookworm", "Debian 12 (Bookworm) standard system"),
        ("debian", "bullseye", "Debian 11 (Bullseye) standard system"),
        ("ubuntu", "noble", "Ubuntu 24.04 LTS (Noble Numbat)"),
        ("ubuntu", "jammy", "Ubuntu 22.04 LTS (Jammy Jellyfish)"),
        ("ubuntu", "focal", "Ubuntu 20.04 LTS (Focal Fossa)"),
        ("ubuntu", "plucky", "Ubuntu 25.04 (Plucky Puffin)"),
        ("alpine", "3.21", "Alpine Linux 3.21 lightweight container"),
        ("alpine", "3.20", "Alpine Linux 3.20 lightweight container"),
        ("alpine", "3.19", "Alpine Linux 3.19 lightweight container"),
        ("alpine", "3.18", "Alpine Linux 3.18 lightweight container"),
        ("alpine", "edge", "Alpine Linux Edge rolling release"),
        ("rockylinux", "9", "Rocky Linux 9 Enterprise Linux"),
        ("rockylinux", "8", "Rocky Linux 8 Enterprise Linux"),
        ("almalinux", "9", "AlmaLinux OS 9 Enterprise Linux"),
        ("almalinux", "8", "AlmaLinux OS 8 Enterprise Linux"),
        ("centos", "9-Stream", "CentOS Stream 9 Linux"),
        ("fedora", "42", "Fedora Linux 42 Workstation/Server"),
        ("fedora", "41", "Fedora Linux 41"),
        ("fedora", "40", "Fedora Linux 40"),
        ("archlinux", "current", "Arch Linux rolling release"),
        ("opensuse", "15.6", "openSUSE Leap 15.6"),
        ("opensuse", "tumbleweed", "openSUSE Tumbleweed rolling release"),
        ("devuan", "daedalus", "Devuan 5 (Daedalus) init-free Debian"),
        ("kali", "current", "Kali Linux rolling security distro"),
        ("voidlinux", "current", "Void Linux rolling release"),
        ("gentoo", "current", "Gentoo Linux stage3 rootfs"),
        ("oracle", "9", "Oracle Linux 9"),
        ("nixos", "unstable", "NixOS Linux rootfs"),
    ];
    catalog
        .iter()
        .map(|(dist, rel, hl)| LxcTemplateView {
            id: format!("{dist}-{rel}-amd64.tar.xz"),
            package: format!("{dist}-{rel}"),
            version: (*rel).into(),
            section: "system".into(),
            dist: (*dist).into(),
            release: (*rel).into(),
            arch: "amd64".into(),
            headline: (*hl).into(),
            description: format!("{hl} - downloaded on demand from images.linuxcontainers.org."),
            download_url: String::new(),
            source: "builtin".into(),
            cached: false,
            size_bytes: 0,
        })
        .collect()
}

async fn fetch_text_maybe_gz(url: &str) -> Option<String> {
    let out = tokio::process::Command::new("curl")
        .args(["-fsSL", "--max-time", "15", url])
        .output()
        .await
        .ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    if url.ends_with(".gz") || out.stdout.starts_with(&[0x1f, 0x8b]) {
        use tokio::io::AsyncWriteExt;
        let mut gz = tokio::process::Command::new("gzip")
            .arg("-dc")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .ok()?;
        if let Some(mut sin) = gz.stdin.take() {
            let _ = sin.write_all(&out.stdout).await;
        }
        let dec = gz.wait_with_output().await.ok()?;
        if dec.status.success() {
            return Some(String::from_utf8_lossy(&dec.stdout).to_string());
        }
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

pub fn template_catalog_stale() -> bool {
    let Ok(meta) = fs::metadata(TEMPLATE_CATALOG_FILE) else {
        return true;
    };
    if meta.len() < 128 {
        return true;
    }
    meta.modified()
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map(|d| d > Duration::from_secs(24 * 3600))
        .unwrap_or(true)
}

pub async fn refresh_template_catalog() -> Result<usize, String> {
    let (pve_raw, tkl_gz, tkl_plain, lxc_raw) = tokio::join!(
        fetch_text_maybe_gz("http://download.proxmox.com/images/aplinfo-pve-9.dat.gz"),
        fetch_text_maybe_gz("https://releases.turnkeylinux.org/pve/aplinfo.dat.gz"),
        fetch_text_maybe_gz("https://releases.turnkeylinux.org/pve/aplinfo.dat"),
        fetch_text_maybe_gz("https://images.linuxcontainers.org/meta/1.0/index-system"),
    );

    let mut merged = Vec::new();
    if let Some(raw) = pve_raw {
        merged.extend(parse_aplinfo(&raw, "http://download.proxmox.com/images", "system", "proxmox"));
    }
    if let Some(raw) = tkl_gz.or(tkl_plain) {
        merged.extend(parse_aplinfo(
            &raw,
            "http://mirror.turnkeylinux.org/turnkeylinux/images/proxmox",
            "turnkeylinux",
            "turnkey",
        ));
    }
    if let Some(raw) = lxc_raw {
        merged.extend(parse_lxc_index_system(&raw));
    }

    if merged.is_empty() {
        return Err("Failed to fetch remote template indexes".into());
    }

    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut deduped = Vec::new();
    for item in merged {
        let key = (item.package.to_lowercase(), item.version.to_lowercase());
        if seen.insert(key) {
            deduped.push(item);
        }
    }
    deduped.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "system" => 0,
            "turnkeylinux" => 1,
            _ => 2,
        };
        rank(&a.section)
            .cmp(&rank(&b.section))
            .then_with(|| a.package.cmp(&b.package))
            .then_with(|| a.version.cmp(&b.version))
    });

    let cnt = deduped.len();
    let _ = fs::create_dir_all(DATA_ROOT);
    let json = serde_json::to_string(&deduped).map_err(|e| e.to_string())?;
    fs::write(TEMPLATE_CATALOG_FILE, json).map_err(|e| e.to_string())?;
    Ok(cnt)
}

pub fn list_lxc_templates() -> Vec<LxcTemplateView> {
    list_lxc_templates_in(None)
}

pub fn list_lxc_templates_in(storage: Option<&str>) -> Vec<LxcTemplateView> {
    let cache_dir = templates_cache_dir_for(storage);
    let mut list: Vec<LxcTemplateView> = fs::read_to_string(TEMPLATE_CATALOG_FILE)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<LxcTemplateView>>(&s).ok())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(builtin_lxc_templates);
    for t in &mut list {
        let exact = cache_dir.join(&t.id);
        let alt = cache_dir.join(format!("{}-{}-amd64.tar.xz", t.dist, t.release));
        let hit = if exact.exists() {
            Some(exact)
        } else if alt.exists() {
            Some(alt)
        } else {
            None
        };
        if let Some(p) = hit {
            t.cached = true;
            t.size_bytes = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        } else {
            t.cached = false;
            t.size_bytes = 0;
        }
    }
    list
}

pub fn list_local_lxc_templates() -> Vec<LocalTemplateView> {
    list_local_lxc_templates_in(None)
}

pub fn list_local_lxc_templates_in(storage: Option<&str>) -> Vec<LocalTemplateView> {
    let st = storage.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("local");
    let dir = templates_cache_dir_for(storage);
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
                let modified = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push(LocalTemplateView {
                    volid: format!("{st}:vztmpl/{name}"),
                    name,
                    format: format.into(),
                    size_bytes: meta.len(),
                    modified,
                });
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub fn delete_lxc_template(name: &str) -> Result<(), String> {
    delete_lxc_template_in(None, name)
}

pub fn delete_lxc_template_in(storage: Option<&str>, name: &str) -> Result<(), String> {
    let clean = crate::storage::sanitize_filename(name)?;
    fs::remove_file(templates_cache_dir_for(storage).join(clean)).map_err(|e| e.to_string())
}

pub async fn download_lxc_template_url(url: &str, filename: &str) -> Result<String, String> {
    download_lxc_template_url_in(None, url, filename).await
}

pub async fn download_lxc_template_url_in(storage: Option<&str>, url: &str, filename: &str) -> Result<String, String> {
    let clean = crate::storage::sanitize_filename(filename)?;
    crate::storage::validate_external_http_url(url)?;
    let dir = templates_cache_dir_for(storage);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(&clean);
    let out = tokio::process::Command::new("curl")
        .args([
            "-fsSL",
            "--proto", "=http,https",
            "--proto-redir", "=http,https",
            "--max-redirs", "5",
            "-o", &dest.to_string_lossy(),
            "--",
            url,
        ])
        .output()
        .await
        .map_err(|e| format!("curl failed: {e}"))?;
    if !out.status.success() {
        let _ = fs::remove_file(&dest);
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(clean)
}

pub fn validate_oci_ref(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty()
        || t.len() > 200
        || t.starts_with('-')
        || t.contains("..")
        || !t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '@' | '-'))
    {
        return Err("Invalid OCI image reference (e.g. docker.io/library/alpine:latest)".into());
    }
    Ok(t.to_string())
}

pub async fn pull_oci_template_in(
    storage: Option<&str>,
    image_ref: &str,
    filename: Option<&str>,
) -> Result<String, String> {
    let clean_ref = validate_oci_ref(image_ref)?;
    let default_fname = {
        let stem = clean_ref
            .rsplit('/')
            .next()
            .unwrap_or("oci-image")
            .split('@')
            .next()
            .unwrap_or("oci-image")
            .replace(':', "-");
        let safe_stem: String = stem
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '-' })
            .collect();
        format!("oci-{safe_stem}.tar.gz")
    };
    let fname = filename
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(crate::storage::sanitize_filename)
        .transpose()?
        .unwrap_or(default_fname);
    let cache_dir = templates_cache_dir_for(storage);
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let dest = cache_dir.join(&fname);

    let has_crane = Command::new("crane").arg("version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_skopeo = Command::new("skopeo").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_umoci = Command::new("umoci").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);

    #[cfg(unix)]
    let tmp_base = {
        use std::os::unix::fs::PermissionsExt;
        let base = std::path::PathBuf::from("/run/cero-ve/tmp");
        fs::create_dir_all(&base).map_err(|e| e.to_string())?;
        let _ = fs::set_permissions(&base, fs::Permissions::from_mode(0o700));
        base
    };
    #[cfg(not(unix))]
    let tmp_base = std::env::temp_dir();

    if has_crane {
        let tmp_tar = tmp_base.join(format!("cero-oci-{}.tar", crate::auth::random_hex(8)));
        let exp = tokio::process::Command::new("crane")
            .args(["export", &clean_ref, &tmp_tar.to_string_lossy()])
            .output()
            .await
            .map_err(|e| format!("crane export failed: {e}"))?;
        if !exp.status.success() {
            let _ = fs::remove_file(&tmp_tar);
            return Err(String::from_utf8_lossy(&exp.stderr).trim().to_string());
        }
        let gz = tokio::process::Command::new("gzip")
            .args(["-c", &tmp_tar.to_string_lossy()])
            .output()
            .await
            .map_err(|e| {
                let _ = fs::remove_file(&tmp_tar);
                format!("gzip failed: {e}")
            })?;
        let _ = fs::remove_file(&tmp_tar);
        if !gz.status.success() {
            return Err(String::from_utf8_lossy(&gz.stderr).trim().to_string());
        }
        fs::write(&dest, gz.stdout).map_err(|e| e.to_string())?;
        return Ok(fname);
    }

    if has_skopeo && has_umoci {
        let work = tmp_base.join(format!("cero-oci-{}", crate::auth::random_hex(8)));
        let _ = fs::remove_dir_all(&work);
        fs::create_dir_all(&work).map_err(|e| e.to_string())?;
        let oci_dir = work.join("img");
        let bundle_dir = work.join("bundle");
        let cp = tokio::process::Command::new("skopeo")
            .args([
                "copy",
                &format!("docker://{clean_ref}"),
                &format!("oci:{}:latest", oci_dir.display()),
            ])
            .output()
            .await
            .map_err(|e| {
                let _ = fs::remove_dir_all(&work);
                format!("skopeo copy failed: {e}")
            })?;
        if !cp.status.success() {
            let _ = fs::remove_dir_all(&work);
            return Err(String::from_utf8_lossy(&cp.stderr).trim().to_string());
        }
        let unpack = tokio::process::Command::new("umoci")
            .args([
                "unpack",
                "--rootless",
                "--image",
                &format!("{}:latest", oci_dir.display()),
                &bundle_dir.to_string_lossy(),
            ])
            .output()
            .await
            .map_err(|e| {
                let _ = fs::remove_dir_all(&work);
                format!("umoci unpack failed: {e}")
            })?;
        if !unpack.status.success() {
            let _ = fs::remove_dir_all(&work);
            return Err(String::from_utf8_lossy(&unpack.stderr).trim().to_string());
        }
        let zflag = if fname.ends_with(".zst") { "--zstd" } else { "-z" };
        let tar = tokio::process::Command::new("tar")
            .args([
                zflag,
                "-cf",
                &dest.to_string_lossy(),
                "-C",
                &bundle_dir.join("rootfs").to_string_lossy(),
                ".",
            ])
            .output()
            .await
            .map_err(|e| {
                let _ = fs::remove_dir_all(&work);
                format!("tar pack failed: {e}")
            })?;
        let _ = fs::remove_dir_all(&work);
        if !tar.status.success() {
            let _ = fs::remove_file(&dest);
            return Err(String::from_utf8_lossy(&tar.stderr).trim().to_string());
        }
        return Ok(fname);
    }

    Err("OCI pull requires 'crane' or 'skopeo' + 'umoci' installed on host (apt install skopeo umoci)".into())
}

pub async fn download_lxc_template(dist: &str, release: &str) -> Result<String, String> {
    download_lxc_template_in(None, dist, release).await
}

pub async fn download_lxc_template_in(storage: Option<&str>, dist: &str, release: &str) -> Result<String, String> {
    let d = sanitize_tag(dist)?;
    let r = release.trim();
    if r.is_empty() || !r.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_') {
        return Err("Invalid release name".into());
    }
    let cache_dir = templates_cache_dir_for(storage);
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

fn ensure_seccomp_keyctl_profile() -> Option<String> {
    let dst = "/etc/cero-ve/seccomp-keyctl.conf";
    let src = "/usr/share/lxc/config/common.seccomp";
    if let Ok(raw) = fs::read_to_string(src) {
        let filtered: Vec<&str> = raw
            .lines()
            .filter(|l| {
                let first = l.split_whitespace().next().unwrap_or("");
                first != "keyctl"
            })
            .collect();
        let _ = fs::create_dir_all("/etc/cero-ve");
        if fs::write(dst, format!("{}\n", filtered.join("\n"))).is_ok() {
            return Some(dst.into());
        }
    }
    Path::new(dst).exists().then(|| dst.into())
}

fn resolve_mount_maj_min(target_path: &str) -> Option<String> {
    let mountinfo = fs::read_to_string("/proc/self/mountinfo").ok()?;
    let mut best_len = 0usize;
    let mut best_mm = None;
    for line in mountinfo.lines() {
        let mut cols = line.split_whitespace();
        let _id = cols.next()?;
        let _parent = cols.next()?;
        let maj_min = cols.next()?;
        let _root = cols.next()?;
        let mp = cols.next()?;
        let matches = mp == "/"
            || target_path == mp
            || target_path.starts_with(&format!("{}/", mp.trim_end_matches('/')));
        if matches && mp.len() >= best_len {
            best_len = mp.len();
            best_mm = Some(maj_min.to_string());
        }
    }
    best_mm
}

pub(crate) fn parse_zfs_dataset_mountpoint(tsv: &str, mp: &str) -> Option<String> {
    let target = mp.trim().trim_end_matches('/');
    if target.is_empty() {
        return None;
    }
    tsv.lines().find_map(|line| {
        let (ds, mnt) = line.split_once('\t')?;
        let ds = ds.trim();
        let mnt = mnt.trim().trim_end_matches('/');
        if !ds.is_empty() && !mnt.is_empty() && mnt != "none" && mnt != "-" && mnt == target {
            Some(ds.to_string())
        } else {
            None
        }
    })
}

fn zfs_dataset_for_mountpoint(mp: &str) -> Option<String> {
    let out = Command::new("zfs")
        .args(["list", "-H", "-o", "name,mountpoint"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    parse_zfs_dataset_mountpoint(&String::from_utf8_lossy(&out.stdout), mp)
}

fn ct_snaps_dir(clean: &str) -> std::path::PathBuf {
    Path::new(DATA_ROOT).join("snapshots").join(format!("ct-{clean}"))
}

pub fn list_ct_snapshots(name: &str) -> Vec<String> {
    let Ok(clean) = sanitize_tag(name) else {
        return Vec::new();
    };
    let mut snaps = Vec::new();
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, rootfs_path) = read_ct_config_meta(&clean);
    if !rootfs_path.ends_with(".raw") {
        if let Some(ds) = zfs_dataset_for_mountpoint(&rootfs_path) {
            if let Ok(out) = Command::new("zfs")
                .args(["list", "-H", "-t", "snapshot", "-o", "name,used", &ds])
                .output()
            {
                if out.status.success() {
                    for l in String::from_utf8_lossy(&out.stdout).lines() {
                        let mut parts = l.split('\t');
                        if let (Some(full), Some(used)) = (parts.next(), parts.next()) {
                            if let Some((_, sid)) = full.trim().split_once('@') {
                                snaps.push(format!("{sid} (ZFS {})", used.trim()));
                            }
                        }
                    }
                }
            }
        }
    }
    let sdir = ct_snaps_dir(&clean);
    if let Ok(entries) = fs::read_dir(&sdir) {
        let mut dirs: Vec<(u64, String, u64)> = Vec::new();
        for e in entries.flatten() {
            if e.path().join("rootfs.raw").is_file() {
                let sid = e.file_name().to_string_lossy().to_string();
                let meta = e.path().join("rootfs.raw").metadata().ok();
                let mtime = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let sz_mb = meta.map(|m| m.len() / (1024 * 1024)).unwrap_or(0);
                dirs.push((mtime, sid, sz_mb));
            }
        }
        dirs.sort_by_key(|x| x.0);
        for (_, sid, sz_mb) in dirs {
            snaps.push(format!("{sid} (.raw {sz_mb} MiB)"));
        }
    }
    if let Ok(out) = Command::new("lxc-snapshot").args(["-n", &clean, "-L"]).output() {
        for l in String::from_utf8_lossy(&out.stdout).lines() {
            if !l.trim().is_empty() && !l.starts_with("No snapshots") {
                snaps.push(l.to_string());
            }
        }
    }
    snaps
}

pub fn create_ct_snapshot(name: &str) -> Result<(), String> {
    create_ct_snapshot_named(name, None)
}

pub fn create_ct_snapshot_named(name: &str, snap_name: Option<&str>) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, rootfs_path) = read_ct_config_meta(&clean);
    if !rootfs_path.ends_with(".raw") {
        if let Some(ds) = zfs_dataset_for_mountpoint(&rootfs_path) {
            let sid = match snap_name.map(str::trim).filter(|s| !s.is_empty()) {
                Some(raw) => sanitize_tag(raw)?,
                None => format!("snap{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)),
            };
            let out = Command::new("zfs")
                .args(["snapshot", &format!("{ds}@{sid}")])
                .output()
                .map_err(|e| format!("zfs snapshot failed: {e}"))?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
            }
            return Ok(());
        }
    }
    if rootfs_path.ends_with(".raw") && Path::new(&rootfs_path).exists() {
        let sroot = ct_snaps_dir(&clean);
        fs::create_dir_all(&sroot).map_err(|e| e.to_string())?;
        let sid = match snap_name.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => sanitize_tag(raw)?,
            None => {
                let mut n = 0usize;
                loop {
                    let cand = format!("snap{n}");
                    if !sroot.join(&cand).exists() {
                        break cand;
                    }
                    n += 1;
                }
            }
        };
        let sdir = sroot.join(&sid);
        if sdir.exists() {
            return Err(format!("Snapshot '{sid}' already exists for CT '{clean}'"));
        }
        fs::create_dir_all(&sdir).map_err(|e| e.to_string())?;
        let was_running = find_ct_pid(&clean).is_some();
        if was_running {
            let _ = Command::new("lxc-freeze").args(["-n", &clean]).status();
        }
        let _ = Command::new("sync").status();
        let dst_raw = sdir.join("rootfs.raw");
        let dst_raw_str = dst_raw.to_string_lossy().to_string();
        let cp = Command::new("cp")
            .args(["--reflink=auto", "--sparse=always", &rootfs_path, &dst_raw_str])
            .output();
        let copy_res = if matches!(cp, Ok(ref o) if o.status.success()) {
            Ok(())
        } else {
            fs::copy(&rootfs_path, &dst_raw).map(|_| ()).map_err(|e| {
                let _ = fs::remove_dir_all(&sdir);
                format!("Snapshot copy failed: {e}")
            })
        };
        if let Err(err) = copy_res {
            if was_running {
                let _ = Command::new("lxc-unfreeze").args(["-n", &clean]).status();
            }
            return Err(err);
        }
        let cfg_src = format!("/var/lib/lxc/{clean}/config");
        if Path::new(&cfg_src).exists() {
            let _ = fs::copy(&cfg_src, sdir.join("config"));
        }
        let (_, _, _, _, _, _, _, _, _, mounts, _, _, _, _) = read_ct_config_meta(&clean);
        let (_, _, _, _, _, mp_vols) = read_ct_pve_meta(&clean, &mounts);
        for row in mp_vols {
            let cols: Vec<&str> = row.split('|').collect();
            if cols.len() >= 2 && Path::new(cols[1]).is_file() {
                let dst_mp = sdir.join(format!("{}.raw", cols[0]));
                let dst_mp_str = dst_mp.to_string_lossy().to_string();
                let cp_mp = Command::new("cp")
                    .args(["--reflink=auto", "--sparse=always", cols[1], &dst_mp_str])
                    .output();
                if !matches!(cp_mp, Ok(ref o) if o.status.success()) {
                    let _ = fs::copy(cols[1], &dst_mp);
                }
            }
        }
        if was_running {
            let _ = Command::new("lxc-unfreeze").args(["-n", &clean]).status();
        }
        return Ok(());
    }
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
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, rootfs_path) = read_ct_config_meta(&clean);
    if !rootfs_path.ends_with(".raw") {
        if let Some(ds) = zfs_dataset_for_mountpoint(&rootfs_path) {
            let out = Command::new("zfs")
                .args(["destroy", &format!("{ds}@{sid}")])
                .output()
                .map_err(|e| format!("zfs destroy snapshot failed: {e}"))?;
            if out.status.success() {
                return Ok(());
            }
        }
    }
    let sdir = ct_snaps_dir(&clean).join(&sid);
    if sdir.exists() {
        fs::remove_dir_all(&sdir).map_err(|e| format!("Failed removing CT snapshot '{sid}': {e}"))?;
        return Ok(());
    }
    let out = Command::new("lxc-snapshot")
        .args(["-n", &clean, "-d", &sid])
        .output()
        .map_err(|e| format!("lxc-snapshot -d failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn rollback_ct_snapshot(name: &str, snap_id: &str) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    let sid = sanitize_tag(snap_id)?;
    if find_ct_pid(&clean).is_some() {
        let _ = Command::new("lxc-stop").args(["-n", &clean, "-k"]).status();
    }
    let (_, _, _, _, _, _, _, _, _, _, _, _, _, cur_rootfs_path) = read_ct_config_meta(&clean);
    wait_loop_detached(&cur_rootfs_path);
    if !cur_rootfs_path.ends_with(".raw") {
        if let Some(ds) = zfs_dataset_for_mountpoint(&cur_rootfs_path) {
            let out = Command::new("zfs")
                .args(["rollback", "-r", &format!("{ds}@{sid}")])
                .output()
                .map_err(|e| format!("zfs rollback failed: {e}"))?;
            if out.status.success() {
                return Ok(format!("Rolled back CT '{clean}' to ZFS snapshot '{sid}'"));
            }
        }
    }
    let sdir = ct_snaps_dir(&clean).join(&sid);
    let snap_raw = sdir.join("rootfs.raw");
    if snap_raw.is_file() {
        let snap_cfg = sdir.join("config");
        let snap_rootfs_path = if snap_cfg.is_file() {
            fs::read_to_string(&snap_cfg).ok().and_then(|c| {
                c.lines().find_map(|l| {
                    let (k, v) = l.trim().split_once('=')?;
                    if k.trim() == "lxc.rootfs.path" {
                        Some(v.trim().strip_prefix("loop:").unwrap_or(v.trim()).to_string())
                    } else {
                        None
                    }
                })
            })
        } else {
            None
        };
        let rootfs_path = snap_rootfs_path.unwrap_or(cur_rootfs_path);
        if !rootfs_path.ends_with(".raw") {
            return Err(format!("CT '{clean}' rootfs is not a .raw image ({rootfs_path})"));
        }
        wait_loop_detached(&rootfs_path);
        if let Some(p) = Path::new(&rootfs_path).parent() {
            let _ = fs::create_dir_all(p);
        }
        let snap_raw_str = snap_raw.to_string_lossy().to_string();
        let cp = Command::new("cp")
            .args(["--reflink=auto", "--sparse=always", &snap_raw_str, &rootfs_path])
            .output();
        if !matches!(cp, Ok(ref o) if o.status.success()) {
            fs::copy(&snap_raw, &rootfs_path).map_err(|e| format!("Rollback copy failed: {e}"))?;
        }
        if snap_cfg.is_file() {
            let _ = fs::copy(&snap_cfg, format!("/var/lib/lxc/{clean}/config"));
        }
        let (_, _, _, _, _, _, _, _, _, mounts, _, _, _, _) = read_ct_config_meta(&clean);
        let (_, _, _, _, _, mp_vols) = read_ct_pve_meta(&clean, &mounts);
        for row in mp_vols {
            let cols: Vec<&str> = row.split('|').collect();
            if cols.len() >= 2 {
                let src_mp = sdir.join(format!("{}.raw", cols[0]));
                if src_mp.is_file() {
                    if let Some(p) = Path::new(cols[1]).parent() {
                        let _ = fs::create_dir_all(p);
                    }
                    let src_mp_str = src_mp.to_string_lossy().to_string();
                    let cp_mp = Command::new("cp")
                        .args(["--reflink=auto", "--sparse=always", &src_mp_str, cols[1]])
                        .output();
                    if !matches!(cp_mp, Ok(ref o) if o.status.success()) {
                        let _ = fs::copy(&src_mp, cols[1]);
                    }
                }
            }
        }
        return Ok(format!("Rolled back CT '{clean}' to snapshot '{sid}'"));
    }
    let out = Command::new("lxc-snapshot")
        .args(["-n", &clean, "-r", &sid])
        .output()
        .map_err(|e| format!("lxc-snapshot -r failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(format!("Rolled back CT '{clean}' to snapshot '{sid}'"))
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

    #[test]
    fn computes_balanced_cpuset_ranges() {
        assert_eq!(compute_cpuset_range(100, 1, 4), Some("0".into()));
        assert_eq!(compute_cpuset_range(101, 1, 4), Some("1".into()));
        assert_eq!(compute_cpuset_range(101, 2, 4), Some("1,2".into()));
        assert_eq!(compute_cpuset_range(103, 2, 4), Some("0,3".into()));
        assert_eq!(compute_cpuset_range(100, 4, 4), None);
    }

    #[test]
    fn computes_ct_resize_and_shrink_targets_safely() {
        assert_eq!(compute_ct_target_gb(125, 5, 20, true, false).unwrap(), 20);
        assert!(compute_ct_target_gb(125, 5, 5, true, false).is_err());
        assert_eq!(compute_ct_target_gb(20, 5, 10, false, false).unwrap(), 30);
        assert_eq!(compute_ct_target_gb(0, 5, 20, true, true).unwrap(), 20);
        assert_eq!(compute_ct_target_gb(0, 5, 10, false, true).unwrap(), 15);
    }

    #[test]
    fn injects_netplan_static_ip_for_ubuntu_ct() {
        let dir = std::env::temp_dir().join("cero_ct_netplan_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("etc/netplan")).unwrap();
        fs::write(dir.join("etc/netplan/10-lxc.yaml"), "network:\n  version: 2\n  ethernets:\n    eth0:\n      dhcp4: true\n").unwrap();
        apply_ct_static_net_to_rootfs(
            &dir,
            Some("192.168.100.100/24"),
            Some("192.168.100.55"),
            None,
            None,
            Some("1.1.1.1, 8.8.8.8"),
        );
        let out = fs::read_to_string(dir.join("etc/netplan/10-lxc.yaml")).unwrap();
        assert!(out.contains("dhcp4: false"));
        assert!(out.contains("- 192.168.100.100/24"));
        assert!(out.contains("via: 192.168.100.55"));
        assert!(out.contains("addresses: [1.1.1.1, 8.8.8.8]"));
        apply_ct_static_net_to_rootfs(&dir, None, None, None, None, None);
        let dhcp = fs::read_to_string(dir.join("etc/netplan/10-lxc.yaml")).unwrap();
        assert!(dhcp.contains("dhcp4: true"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_ct_ip_cidr_and_gateway() {
        assert_eq!(validate_ip_cidr("192.168.100.100/24", false).unwrap(), "192.168.100.100/24");
        assert!(validate_ip_cidr("192.168.100/24", false).is_err());
        assert!(validate_ip_cidr("192.168.100.100", false).is_err());
        assert!(validate_ip_cidr("192.168.100.100/33", false).is_err());
        assert_eq!(validate_ip_addr("192.168.100.55", false).unwrap(), "192.168.100.55");
        assert!(validate_ip_addr("192.168.100", false).is_err());
        assert_eq!(validate_ip_cidr("fd00::100/64", true).unwrap(), "fd00::100/64");
        assert!(validate_ip_cidr("fd00::100/129", true).is_err());
        assert_eq!(validate_ip_addr("fd00::1", true).unwrap(), "fd00::1");
    }

    #[test]
    fn parses_ct_extended_meta_features_and_extra_nics() {
        let cfg = "\
# cero-protection: 1
# cero-console: shell
lxc.seccomp.profile =
lxc.mount.entry = /dev/fuse dev/fuse none bind,optional,create=file
lxc.net.1.type = veth
lxc.net.1.name = eth1
lxc.net.1.link = vmbr1
lxc.net.1.ipv4.address = 10.10.0.5/24
# cero-net1-vlan: 30
";
        let (prot, keyctl, fuse, console_mode, nics) = parse_ct_extended_meta_from_str(cfg);
        assert!(prot);
        assert!(keyctl);
        assert!(fuse);
        assert_eq!(console_mode, "shell");
        assert_eq!(nics, vec!["net1|eth1|vmbr1|10.10.0.5/24||30||||"]);
    }

    #[test]
    fn parses_lxc_ls_with_multi_ips() {
        let sample = "NAME STATE IPV4 IPV6 AUTOSTART PID\nweb RUNNING 192.168.100.10, 10.0.0.2 fe80::1 1 2048\ndb STOPPED - - 0 -\n";
        let cts = parse_lxc_ls(sample);
        assert_eq!(cts.len(), 2);
        let web = cts.iter().find(|c| c.name == "web").unwrap();
        assert_eq!(web.ipv4, "192.168.100.10, 10.0.0.2");
        assert_eq!(web.ipv6, "fe80::1");
        assert!(web.autostart);
        let db = cts.iter().find(|c| c.name == "db").unwrap();
        assert_eq!(db.ipv4, "-");
        assert_eq!(db.ipv6, "-");
        assert!(!db.autostart);
    }

    #[test]
    fn parses_aplinfo_and_lxc_index_system() {
        let apl = "\
Package: debian-13-standard
Version: 13.0-1
Type: lxc
Section: system
Architecture: amd64
OS: debian-13
Headline: Debian 13 (standard)
Description: Debian 13 standard system
 Minimal Debian Trixie image.
 .
 Includes systemd.
Location: system/debian-13-standard_13.0-1_amd64.tar.zst

Package: turnkey-wordpress
Version: 18.1-1
Architecture: arm64
Location: turnkey-wordpress.tar.gz

Package: turnkey-lamp
Version: 18.1-1
Architecture: amd64
Description: TurnKey LAMP stack
Location: turnkey-lamp-18.1-bookworm-amd64.tar.gz
";
        let items = parse_aplinfo(apl, "http://download.proxmox.com/images", "turnkeylinux", "proxmox");
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].id, "debian-13-standard_13.0-1_amd64.tar.zst");
        assert_eq!(items[0].section, "system");
        assert_eq!(items[0].download_url, "http://download.proxmox.com/images/system/debian-13-standard_13.0-1_amd64.tar.zst");
        assert!(items[0].description.contains("Minimal Debian Trixie image.\nIncludes systemd."));
        assert_eq!(items[1].package, "turnkey-lamp");
        assert_eq!(items[1].section, "turnkeylinux");

        let idx = "\
# comment
alpine;3.21;amd64;default;20261201_13:00;/images/alpine/3.21/amd64/default/20261201_13:00/
alpine;3.21;arm64;default;20261201_13:00;/images/alpine/3.21/arm64/default/20261201_13:00/
ubuntu;noble;amd64;cloud;20261201_07:42;/images/ubuntu/noble/amd64/cloud/20261201_07:42/
";
        let sys = parse_lxc_index_system(idx);
        assert_eq!(sys.len(), 1);
        assert_eq!(sys[0].id, "alpine-3.21-amd64.tar.xz");
        assert_eq!(sys[0].download_url, "https://images.linuxcontainers.org/images/alpine/3.21/amd64/default/20261201_13:00/rootfs.tar.xz");
    }

    #[test]
    fn parses_ct_net_mode_bridge_nat_none() {
        assert_eq!(parse_ct_net_mode_from_str("lxc.net.0.type = veth\nlxc.net.0.link = vmbr0\n"), "bridge");
        assert_eq!(parse_ct_net_mode_from_str("lxc.net.0.type = veth\nlxc.net.0.link = ceronat0\n"), "nat");
        assert_eq!(parse_ct_net_mode_from_str("lxc.net.0.type = empty\n"), "none");
        assert_eq!(parse_ct_net_mode_from_str("# cero-net-mode: nat\nlxc.net.0.type = empty\n"), "none");
    }
}
