use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::process::Command;

use crate::kvm::list_vms;
use crate::lxc::list_containers;
use crate::telemetry::collect_telemetry;

const NOTIFY_FILE: &str = "/etc/cero-ve/notifications.json";
const NOTES_FILE: &str = "/etc/cero-ve/notes.json";
const ALLOWED_SERVICES: &[&str] = &[
    "cero-proxy",
    "cero-daemon",
    "cero-statd",
    "cero-ha",
    "ssh",
    "nftables",
    "networking",
];

#[derive(Debug, Clone, Serialize)]
pub struct ServiceStatus {
    pub name: String,
    pub active: String,
    pub enabled: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationConfig {
    #[serde(default)]
    pub webhook_url: String,
    #[serde(default)]
    pub notify_on_backup: bool,
    #[serde(default)]
    pub notify_on_ha: bool,
}

pub fn list_services() -> Vec<ServiceStatus> {
    ALLOWED_SERVICES
        .iter()
        .map(|&name| {
            let active = Command::new("systemctl")
                .args(["is-active", name])
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_else(|_| "unknown".into());
            let enabled = Command::new("systemctl")
                .args(["is-enabled", name])
                .output()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_else(|_| "unknown".into());
            let desc = match name {
                "cero-proxy" => "Cero VE API & Web UI Proxy (:8006)",
                "cero-daemon" => "Cero VE Core Hypervisor Daemon (127.0.0.1:85)",
                "cero-statd" => "Cero VE Telemetry Collector",
                "cero-ha" => "Cero VE HA Watchdog & Scheduler",
                "ssh" => "OpenSSH Server",
                "nftables" => "Netfilter Firewall",
                _ => "Debian Network Interfaces",
            };
            ServiceStatus {
                name: name.into(),
                active: if active.is_empty() { "inactive".into() } else { active },
                enabled: if enabled.is_empty() { "disabled".into() } else { enabled },
                description: desc.into(),
            }
        })
        .collect()
}

pub fn service_action(name: &str, action: &str) -> Result<(), String> {
    if !ALLOWED_SERVICES.contains(&name) {
        return Err(format!("Service '{name}' is not managed"));
    }
    if !matches!(action, "start" | "stop" | "restart" | "reload") {
        return Err("Unsupported service action".into());
    }
    let out = Command::new("systemctl")
        .args([action, name])
        .output()
        .map_err(|e| format!("systemctl failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn read_syslog(lines: u32) -> Vec<String> {
    let n = lines.clamp(10, 500).to_string();
    let Ok(out) = Command::new("journalctl")
        .args(["-n", &n, "--no-pager", "-o", "short-iso"])
        .output()
    else {
        return vec!["journalctl not available on this host".into()];
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(String::from)
        .collect()
}

pub fn list_apt_updates() -> Vec<String> {
    let Ok(out) = Command::new("apt")
        .args(["list", "--upgradable"])
        .output()
    else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .skip(1)
        .filter(|l| !l.trim().is_empty())
        .map(String::from)
        .collect()
}

pub async fn refresh_apt_updates() -> Result<usize, String> {
    let out = tokio::process::Command::new("apt-get")
        .args(["update", "-q"])
        .output()
        .await
        .map_err(|e| format!("apt-get update failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(list_apt_updates().len())
}

pub fn apt_upgrade_status() -> (bool, Vec<String>) {
    let running = Command::new("systemctl")
        .args(["list-units", "cero-apt-upgrade-*", "--state=running", "--no-legend"])
        .output()
        .map(|o| !String::from_utf8_lossy(&o.stdout).trim().is_empty())
        .unwrap_or(false);
    let log = Command::new("journalctl")
        .args(["-u", "cero-apt-upgrade-*", "-n", "25", "--no-pager", "--output=cat"])
        .output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    (running, log)
}

pub async fn upgrade_apt_packages() -> Result<String, String> {
    let (already_running, _) = apt_upgrade_status();
    if already_running {
        return Ok("Upgrade already in progress in background — watch live log below".into());
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let unit = format!("cero-apt-upgrade-{ts}");
    // Run inside an independent transient systemd unit so restarting cero-daemon during
    // self-upgrade does not kill apt-get/dpkg inside cero-daemon.service's cgroup.
    let cmd = "dpkg --configure -a; DEBIAN_FRONTEND=noninteractive apt-get update && DEBIAN_FRONTEND=noninteractive apt-get upgrade --with-new-pkgs -y";
    let out = tokio::process::Command::new("systemd-run")
        .args(["--quiet", "--no-block", "--unit", &unit, "/bin/sh", "-c", cmd])
        .output()
        .await;
    if let Ok(o) = out {
        if o.status.success() {
            return Ok(format!("Upgrade scheduled in background ({unit}); reconnect in ~15s"));
        }
    }
    // Fallback when systemd-run is unavailable (e.g. non-systemd container)
    let _ = tokio::process::Command::new("dpkg")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["--configure", "-a"])
        .status()
        .await;
    let out = tokio::process::Command::new("apt-get")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["upgrade", "--with-new-pkgs", "-y"])
        .output()
        .await
        .map_err(|e| format!("apt-get upgrade failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok("Packages upgraded successfully".into())
}

pub fn list_notes() -> HashMap<String, String> {
    fs::read_to_string(NOTES_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_note(key: &str, text: String) -> Result<(), String> {
    if key.len() > 120 {
        return Err("Invalid note key".into());
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    let mut map = list_notes();
    if text.trim().is_empty() {
        map.remove(key);
    } else {
        map.insert(key.to_string(), text);
    }
    let json = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    fs::write(NOTES_FILE, json).map_err(|e| e.to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct HostSystemInfo {
    pub dns: String,
    pub hosts: String,
    pub time: String,
}

pub fn get_host_system_info() -> HostSystemInfo {
    let dns = fs::read_to_string("/etc/resolv.conf").unwrap_or_default();
    let hosts = fs::read_to_string("/etc/hosts").unwrap_or_default();
    let time = Command::new("date")
        .arg("+%Y-%m-%d %H:%M:%S %Z")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|_| "unknown".into());
    HostSystemInfo { dns, hosts, time }
}

pub fn update_host_dns(dns_text: &str) -> Result<(), String> {
    if dns_text.len() > 4096 {
        return Err("DNS config too large".into());
    }
    fs::write("/etc/resolv.conf", dns_text).map_err(|e| format!("write /etc/resolv.conf failed: {e}"))
}

pub fn update_host_hosts(hosts_text: &str) -> Result<(), String> {
    if hosts_text.len() > 16384 || !hosts_text.contains("127.0.0.1") {
        return Err("Hosts file must keep 127.0.0.1 localhost entry".into());
    }
    fs::write("/etc/hosts", hosts_text).map_err(|e| format!("write /etc/hosts failed: {e}"))
}

pub fn set_host_timezone(tz: &str) -> Result<String, String> {
    let clean = tz.trim();
    if clean.is_empty() || !clean.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '+')) {
        return Err("Invalid timezone (e.g. Asia/Jakarta or UTC)".into());
    }
    let out = Command::new("timedatectl")
        .args(["set-timezone", clean])
        .output()
        .map_err(|e| format!("timedatectl failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(format!("Timezone updated to {clean}"))
}

pub fn node_power_action(action: &str) -> Result<(), String> {
    let cmd = match action {
        "reboot" => "reboot",
        "shutdown" => "poweroff",
        _ => return Err("Unsupported power action".into()),
    };
    Command::new("systemctl")
        .arg(cmd)
        .spawn()
        .map_err(|e| format!("systemctl {cmd} failed: {e}"))?;
    Ok(())
}

pub fn get_notification_config() -> NotificationConfig {
    fs::read_to_string(NOTIFY_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(NotificationConfig {
            webhook_url: String::new(),
            notify_on_backup: true,
            notify_on_ha: true,
        })
}

pub fn save_notification_config(cfg: NotificationConfig) -> Result<NotificationConfig, String> {
    if !cfg.webhook_url.is_empty()
        && !cfg.webhook_url.starts_with("http://")
        && !cfg.webhook_url.starts_with("https://")
    {
        return Err("Webhook URL must start with http:// or https://".into());
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(NOTIFY_FILE, json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn render_prometheus_metrics() -> String {
    let t = collect_telemetry();
    let vms = list_vms().unwrap_or_default();
    let cts = list_containers().unwrap_or_default();
    let vms_running = vms.iter().filter(|v| v.status == "running").count();
    let cts_running = cts.iter().filter(|c| c.state == "running").count();
    format!(
        "# HELP cero_cpu_usage_percent Host CPU usage percentage\n\
         # TYPE cero_cpu_usage_percent gauge\n\
         cero_cpu_usage_percent {}\n\
         # HELP cero_memory_used_bytes Host used memory in bytes\n\
         # TYPE cero_memory_used_bytes gauge\n\
         cero_memory_used_bytes {}\n\
         # HELP cero_memory_total_bytes Host total memory in bytes\n\
         # TYPE cero_memory_total_bytes gauge\n\
         cero_memory_total_bytes {}\n\
         # HELP cero_vms_total Total configured KVM VMs\n\
         # TYPE cero_vms_total gauge\n\
         cero_vms_total {}\n\
         # HELP cero_vms_running Running KVM VMs\n\
         # TYPE cero_vms_running gauge\n\
         cero_vms_running {}\n\
         # HELP cero_containers_total Total LXC containers\n\
         # TYPE cero_containers_total gauge\n\
         cero_containers_total {}\n\
         # HELP cero_containers_running Running LXC containers\n\
         # TYPE cero_containers_running gauge\n\
         cero_containers_running {}\n",
        t.cpu_usage_pct,
        t.mem_used_bytes,
        t.mem_total_bytes,
        vms.len(),
        vms_running,
        cts.len(),
        cts_running
    )
}
