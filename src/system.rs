use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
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
    "lxcfs",
    "ssh",
    "nftables",
    "networking",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KsmStatus {
    pub available: bool,
    pub run: bool,
    pub pages_shared: u64,
    pub pages_sharing: u64,
    pub pages_unshared: u64,
    pub pages_to_scan: u64,
    pub sleep_millisecs: u64,
    pub saved_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ServiceStatus {
    pub name: String,
    pub active: String,
    pub enabled: String,
    pub description: String,
}

fn default_smtp_port() -> u16 {
    587
}

fn default_notify_true() -> bool {
    true
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct NotificationConfig {
    #[serde(default)]
    pub webhook_url: String,
    #[serde(default)]
    pub gotify_url: String,
    #[serde(default)]
    pub gotify_token: String,
    #[serde(default)]
    pub smtp_host: String,
    #[serde(default = "default_smtp_port")]
    pub smtp_port: u16,
    #[serde(default)]
    pub smtp_user: String,
    #[serde(default)]
    pub smtp_pass: String,
    #[serde(default)]
    pub smtp_from: String,
    #[serde(default)]
    pub smtp_to: String,
    #[serde(default = "default_notify_true")]
    pub notify_on_backup: bool,
    #[serde(default = "default_notify_true")]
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
                "lxcfs" => "LXC Resource Virtualization (/proc & /sys)",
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

pub fn get_ksm_status() -> KsmStatus {
    let base = std::path::Path::new("/sys/kernel/mm/ksm");
    let read_u64 = |f: &str| -> u64 {
        fs::read_to_string(base.join(f))
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0)
    };
    let available = base.join("run").exists();
    let run = read_u64("run") == 1;
    let pages_shared = read_u64("pages_shared");
    let pages_sharing = read_u64("pages_sharing");
    let pages_unshared = read_u64("pages_unshared");
    let pages_to_scan = read_u64("pages_to_scan");
    let sleep_millisecs = read_u64("sleep_millisecs");
    KsmStatus {
        available,
        run,
        pages_shared,
        pages_sharing,
        pages_unshared,
        pages_to_scan,
        sleep_millisecs,
        saved_bytes: pages_sharing.saturating_mul(4096),
    }
}

pub fn set_ksm(
    enabled: bool,
    pages_to_scan: Option<u64>,
    sleep_millisecs: Option<u64>,
) -> Result<KsmStatus, String> {
    let base = std::path::Path::new("/sys/kernel/mm/ksm");
    if !base.join("run").exists() {
        return Err("Kernel KSM (/sys/kernel/mm/ksm/run) not available on this host".into());
    }
    fs::write(base.join("run"), if enabled { "1\n" } else { "0\n" })
        .map_err(|e| format!("Failed updating KSM run state: {e}"))?;
    if let Some(pts) = pages_to_scan {
        let _ = fs::write(base.join("pages_to_scan"), format!("{}\n", pts.clamp(10, 10000)));
    }
    if let Some(ms) = sleep_millisecs {
        let _ = fs::write(base.join("sleep_millisecs"), format!("{}\n", ms.clamp(10, 5000)));
    }
    Ok(get_ksm_status())
}

pub fn get_notification_config() -> NotificationConfig {
    fs::read_to_string(NOTIFY_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| NotificationConfig {
            smtp_port: 587,
            notify_on_backup: true,
            notify_on_ha: true,
            ..NotificationConfig::default()
        })
}

pub fn save_notification_config(cfg: NotificationConfig) -> Result<NotificationConfig, String> {
    if !cfg.webhook_url.is_empty()
        && !cfg.webhook_url.starts_with("http://")
        && !cfg.webhook_url.starts_with("https://")
    {
        return Err("Webhook URL must start with http:// or https://".into());
    }
    if !cfg.gotify_url.is_empty()
        && !cfg.gotify_url.starts_with("http://")
        && !cfg.gotify_url.starts_with("https://")
    {
        return Err("Gotify URL must start with http:// or https://".into());
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(NOTIFY_FILE, json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub async fn dispatch_notification(title: &str, message: &str) -> Result<Vec<String>, String> {
    let cfg = get_notification_config();
    let mut delivered = Vec::new();
    let mut errors = Vec::new();

    if !cfg.webhook_url.trim().is_empty() {
        let body = serde_json::json!({
            "title": title,
            "text": format!("{title}: {message}"),
            "content": format!("**{title}**\n{message}")
        })
        .to_string();
        let out = tokio::process::Command::new("curl")
            .args(["-sf", "--max-time", "6", "-X", "POST", "-H", "Content-Type: application/json", "-d", &body, cfg.webhook_url.trim()])
            .output()
            .await;
        match out {
            Ok(o) if o.status.success() => delivered.push("webhook".into()),
            Ok(o) => errors.push(format!("webhook: {}", String::from_utf8_lossy(&o.stderr).trim())),
            Err(e) => errors.push(format!("webhook: {e}")),
        }
    }

    if !cfg.gotify_url.trim().is_empty() && !cfg.gotify_token.trim().is_empty() {
        let url = format!("{}/message?token={}", cfg.gotify_url.trim().trim_end_matches('/'), cfg.gotify_token.trim());
        let body = serde_json::json!({ "title": title, "message": message, "priority": 5 }).to_string();
        let out = tokio::process::Command::new("curl")
            .args(["-sf", "--max-time", "6", "-X", "POST", "-H", "Content-Type: application/json", "-d", &body, &url])
            .output()
            .await;
        match out {
            Ok(o) if o.status.success() => delivered.push("gotify".into()),
            Ok(o) => errors.push(format!("gotify: {}", String::from_utf8_lossy(&o.stderr).trim())),
            Err(e) => errors.push(format!("gotify: {e}")),
        }
    }

    if !cfg.smtp_host.trim().is_empty() && !cfg.smtp_to.trim().is_empty() {
        let port = if cfg.smtp_port == 0 { 587 } else { cfg.smtp_port };
        let scheme = if port == 465 { "smtps" } else { "smtp" };
        let from = if cfg.smtp_from.trim().is_empty() { "cerove@localhost" } else { cfg.smtp_from.trim() };
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let _ = fs::create_dir_all("/run/cero-ve");
        let mail_path = format!("/run/cero-ve/notify-{}-{stamp}.eml", std::process::id());
        let netrc_path = format!("/run/cero-ve/notify-{}-{stamp}.netrc", std::process::id());
        let eml = format!("From: {from}\r\nTo: {}\r\nSubject: [Cero VE] {title}\r\n\r\n{message}\r\n", cfg.smtp_to.trim());
        let _ = fs::write(&mail_path, eml);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&mail_path, fs::Permissions::from_mode(0o600));
        }
        let mut cmd = tokio::process::Command::new("curl");
        cmd.args([
            "-sf",
            "--max-time",
            "8",
            "--url",
            &format!("{scheme}://{}:{port}", cfg.smtp_host.trim()),
            "--mail-from",
            from,
            "--mail-rcpt",
            cfg.smtp_to.trim(),
            "--upload-file",
            &mail_path,
        ]);
        if port == 587 {
            cmd.arg("--ssl-reqd");
        }
        let has_auth = !cfg.smtp_user.trim().is_empty();
        if has_auth {
            let line = format!("machine {} login {} password {}\n", cfg.smtp_host.trim(), cfg.smtp_user.trim(), cfg.smtp_pass);
            let _ = fs::write(&netrc_path, line);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&netrc_path, fs::Permissions::from_mode(0o600));
            }
            cmd.args(["--netrc-file", &netrc_path]);
        }
        let out = cmd.output().await;
        let _ = fs::remove_file(&mail_path);
        if has_auth {
            let _ = fs::remove_file(&netrc_path);
        }
        match out {
            Ok(o) if o.status.success() => delivered.push("smtp".into()),
            Ok(o) => errors.push(format!("smtp: {}", String::from_utf8_lossy(&o.stderr).trim())),
            Err(e) => errors.push(format!("smtp: {e}")),
        }
    }

    if delivered.is_empty() {
        if errors.is_empty() {
            return Err("No notification target configured (set Webhook, Gotify, or SMTP first)".into());
        }
        return Err(errors.join("; "));
    }
    Ok(delivered)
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

#[derive(Debug, Clone, Serialize)]
pub struct TlsCertInfo {
    pub present: bool,
    pub subject: String,
    pub issuer: String,
    pub not_before: String,
    pub not_after: String,
    pub san: Vec<String>,
    pub sha256: String,
}

const TLS_CERT_PATH: &str = "/etc/cero-ve/tls/cert.pem";
const TLS_KEY_PATH: &str = "/etc/cero-ve/tls/key.pem";

pub fn get_tls_cert_info() -> TlsCertInfo {
    if !Path::new(TLS_CERT_PATH).exists() {
        return TlsCertInfo {
            present: false,
            subject: "-".into(),
            issuer: "-".into(),
            not_before: "-".into(),
            not_after: "-".into(),
            san: Vec::new(),
            sha256: "-".into(),
        };
    }
    let out = Command::new("openssl")
        .args(["x509", "-in", TLS_CERT_PATH, "-noout", "-subject", "-issuer", "-dates", "-fingerprint", "-sha256", "-ext", "subjectAltName"])
        .output();
    let Ok(o) = out else {
        return TlsCertInfo {
            present: true,
            subject: "Unknown".into(),
            issuer: "Unknown".into(),
            not_before: "-".into(),
            not_after: "-".into(),
            san: Vec::new(),
            sha256: "-".into(),
        };
    };
    let text = String::from_utf8_lossy(&o.stdout);
    let mut subject = String::new();
    let mut issuer = String::new();
    let mut not_before = String::new();
    let mut not_after = String::new();
    let mut sha256 = String::new();
    let mut san = Vec::new();
    let mut next_is_san = false;
    for line in text.lines() {
        let t = line.trim();
        if next_is_san {
            next_is_san = false;
            san = t.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
            continue;
        }
        if let Some(v) = t.strip_prefix("subject=") {
            subject = v.trim().to_string();
        } else if let Some(v) = t.strip_prefix("issuer=") {
            issuer = v.trim().to_string();
        } else if let Some(v) = t.strip_prefix("notBefore=") {
            not_before = v.trim().to_string();
        } else if let Some(v) = t.strip_prefix("notAfter=") {
            not_after = v.trim().to_string();
        } else if let Some(v) = t.strip_prefix("sha256 Fingerprint=") {
            sha256 = v.trim().to_string();
        } else if t.contains("Subject Alternative Name") {
            next_is_san = true;
        }
    }
    TlsCertInfo {
        present: true,
        subject,
        issuer,
        not_before,
        not_after,
        san,
        sha256,
    }
}

pub fn upload_custom_tls_cert(cert_pem: &str, key_pem: &str) -> Result<TlsCertInfo, String> {
    let cert = cert_pem.trim();
    let key = key_pem.trim();
    if !cert.contains("BEGIN CERTIFICATE") || !key.contains("PRIVATE KEY") {
        return Err("Provide valid PEM certificate and private key".into());
    }
    fs::create_dir_all("/etc/cero-ve/tls").map_err(|e| e.to_string())?;
    let tmp_cert = "/etc/cero-ve/tls/.upload-cert.pem.tmp";
    let tmp_key = "/etc/cero-ve/tls/.upload-key.pem.tmp";
    let cleanup = || {
        let _ = fs::remove_file(tmp_cert);
        let _ = fs::remove_file(tmp_key);
    };
    fs::write(tmp_key, format!("{key}\n")).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(tmp_key, fs::Permissions::from_mode(0o600));
    }
    fs::write(tmp_cert, format!("{cert}\n")).map_err(|e| {
        cleanup();
        e.to_string()
    })?;
    let verify_cert = Command::new("openssl")
        .args(["x509", "-in", tmp_cert, "-noout"])
        .output()
        .map_err(|e| {
            cleanup();
            format!("openssl failed: {e}")
        })?;
    if !verify_cert.status.success() {
        cleanup();
        return Err(format!("Invalid X.509 certificate: {}", String::from_utf8_lossy(&verify_cert.stderr).trim()));
    }
    let verify_key = Command::new("openssl")
        .args(["pkey", "-in", tmp_key, "-noout"])
        .output()
        .map_err(|e| {
            cleanup();
            format!("openssl pkey failed: {e}")
        })?;
    if !verify_key.status.success() {
        cleanup();
        return Err(format!("Invalid private key: {}", String::from_utf8_lossy(&verify_key.stderr).trim()));
    }
    let cert_pub = Command::new("openssl").args(["x509", "-in", tmp_cert, "-pubkey", "-noout"]).output().ok();
    let key_pub = Command::new("openssl").args(["pkey", "-in", tmp_key, "-pubout"]).output().ok();
    if let (Some(cp), Some(kp)) = (cert_pub, key_pub) {
        if cp.status.success() && kp.status.success() && cp.stdout != kp.stdout {
            cleanup();
            return Err("Certificate public key does not match private key".into());
        }
    }
    fs::rename(tmp_cert, TLS_CERT_PATH).map_err(|e| { cleanup(); e.to_string() })?;
    fs::rename(tmp_key, TLS_KEY_PATH).map_err(|e| { cleanup(); e.to_string() })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(TLS_KEY_PATH, fs::Permissions::from_mode(0o600));
        let _ = fs::set_permissions(TLS_CERT_PATH, fs::Permissions::from_mode(0o644));
    }
    let _ = Command::new("chown").args(["-R", "cero:cero", "/etc/cero-ve/tls"]).status();
    let _ = Command::new("systemctl").args(["try-restart", "cero-proxy"]).status();
    Ok(get_tls_cert_info())
}

#[derive(Debug, Clone, Serialize)]
pub struct AptRepoEntry {
    pub file: String,
    pub index: usize,
    pub enabled: bool,
    pub kind: String,
    pub uri: String,
    pub suites: String,
    pub components: String,
    pub raw: String,
}

fn apt_repo_files() -> Vec<String> {
    let mut files = Vec::new();
    if Path::new("/etc/apt/sources.list").exists() {
        files.push("/etc/apt/sources.list".into());
    }
    if let Ok(entries) = fs::read_dir("/etc/apt/sources.list.d") {
        let mut d_files: Vec<String> = entries
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                let ext = p.extension().and_then(|s| s.to_str());
                if matches!(ext, Some("list" | "sources")) {
                    Some(p.to_string_lossy().to_string())
                } else {
                    None
                }
            })
            .collect();
        d_files.sort();
        files.extend(d_files);
    }
    files
}

pub fn list_apt_repos() -> Vec<AptRepoEntry> {
    let mut out = Vec::new();
    for file in apt_repo_files() {
        let Ok(raw) = fs::read_to_string(&file) else { continue };
        if file.ends_with(".sources") {
            let mut stanza_start = 0usize;
            let mut kind = String::new();
            let mut uri = String::new();
            let mut suites = String::new();
            let mut components = String::new();
            let mut enabled = true;
            let flush = |out: &mut Vec<AptRepoEntry>, file: &str, idx: usize, kind: &mut String, uri: &mut String, suites: &mut String, components: &mut String, enabled: &mut bool| {
                if !uri.is_empty() {
                    out.push(AptRepoEntry {
                        file: file.to_string(),
                        index: idx,
                        enabled: *enabled,
                        kind: if kind.is_empty() { "deb".into() } else { kind.clone() },
                        uri: uri.clone(),
                        suites: suites.clone(),
                        components: components.clone(),
                        raw: format!("{} {} {} {}", kind, uri, suites, components),
                    });
                }
                kind.clear();
                uri.clear();
                suites.clear();
                components.clear();
                *enabled = true;
            };
            for (idx, line) in raw.lines().enumerate() {
                let t = line.trim();
                if t.is_empty() {
                    flush(&mut out, &file, stanza_start, &mut kind, &mut uri, &mut suites, &mut components, &mut enabled);
                    stanza_start = idx + 1;
                    continue;
                }
                if t.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = t.split_once(':') {
                    let kl = k.trim().to_ascii_lowercase();
                    let val = v.trim().to_string();
                    match kl.as_str() {
                        "types" => kind = val,
                        "uris" => uri = val,
                        "suites" => suites = val,
                        "components" => components = val,
                        "enabled" => enabled = !val.eq_ignore_ascii_case("no") && !val.eq_ignore_ascii_case("false"),
                        _ => {}
                    }
                }
            }
            flush(&mut out, &file, stanza_start, &mut kind, &mut uri, &mut suites, &mut components, &mut enabled);
            continue;
        }
        for (idx, line) in raw.lines().enumerate() {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            let (enabled, body) = if let Some(rest) = t.strip_prefix('#') {
                let r = rest.trim();
                if r.starts_with("deb ") || r.starts_with("deb-src ") || r.starts_with("deb [") {
                    (false, r)
                } else {
                    continue;
                }
            } else if t.starts_with("deb ") || t.starts_with("deb-src ") || t.starts_with("deb [") {
                (true, t)
            } else {
                continue;
            };
            let parts: Vec<&str> = body.split_whitespace().collect();
            let kind = parts.first().copied().unwrap_or("deb").to_string();
            let uri_idx = if parts.get(1).map(|p| p.starts_with('[')).unwrap_or(false) {
                parts.iter().position(|p| p.ends_with(']')).map(|i| i + 1).unwrap_or(2)
            } else {
                1
            };
            let uri = parts.get(uri_idx).copied().unwrap_or("").to_string();
            let suites = parts.get(uri_idx + 1).copied().unwrap_or("").to_string();
            let components = if parts.len() > uri_idx + 2 {
                parts[uri_idx + 2..].join(" ")
            } else {
                String::new()
            };
            out.push(AptRepoEntry {
                file: file.clone(),
                index: idx,
                enabled,
                kind,
                uri,
                suites,
                components,
                raw: line.to_string(),
            });
        }
    }
    out
}

pub fn toggle_apt_repo(file: &str, index: usize, enabled: bool) -> Result<Vec<AptRepoEntry>, String> {
    let valid = apt_repo_files();
    if !valid.iter().any(|f| f == file) {
        return Err("Unauthorized APT repository file path".into());
    }
    let raw = fs::read_to_string(file).map_err(|e| e.to_string())?;
    let mut lines: Vec<String> = raw.lines().map(String::from).collect();
    if index >= lines.len() {
        return Err("Invalid repository line index".into());
    }
    if file.ends_with(".sources") {
        let end = ((index)..lines.len())
            .find(|&i| lines[i].trim().is_empty())
            .unwrap_or(lines.len());
        let en_line = format!("Enabled: {}", if enabled { "yes" } else { "no" });
        if let Some(ei) = (index..end).find(|&i| lines[i].trim().to_ascii_lowercase().starts_with("enabled:")) {
            lines[ei] = en_line;
        } else {
            lines.insert(end, en_line);
        }
        fs::write(file, format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;
        return Ok(list_apt_repos());
    }
    let cur = lines[index].trim().to_string();
    lines[index] = if enabled {
        cur.trim_start_matches('#').trim().to_string()
    } else if cur.starts_with('#') {
        cur
    } else {
        format!("# {cur}")
    };
    fs::write(file, format!("{}\n", lines.join("\n"))).map_err(|e| e.to_string())?;
    Ok(list_apt_repos())
}

pub fn add_apt_repo(line: &str, filename: Option<&str>) -> Result<Vec<AptRepoEntry>, String> {
    let clean = line.trim();
    if (!clean.starts_with("deb ") && !clean.starts_with("deb-src "))
        || clean.contains('\n')
        || clean.contains(';')
        || clean.contains('&')
        || clean.contains('|')
    {
        return Err("Repository line must start with 'deb ' or 'deb-src ' and contain no shell characters".into());
    }
    let fname = filename
        .and_then(|s| crate::kvm::sanitize_tag(s).ok())
        .unwrap_or_else(|| "cero-custom".into());
    let path = format!("/etc/apt/sources.list.d/{fname}.list");
    let mut existing = fs::read_to_string(&path).unwrap_or_default();
    if !existing.is_empty() && !existing.ends_with('\n') {
        existing.push('\n');
    }
    existing.push_str(clean);
    existing.push('\n');
    let _ = fs::create_dir_all("/etc/apt/sources.list.d");
    fs::write(path, existing).map_err(|e| e.to_string())?;
    Ok(list_apt_repos())
}
