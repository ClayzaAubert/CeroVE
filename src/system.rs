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
pub struct NotificationMatcher {
    pub name: String,
    #[serde(default = "default_notify_true")]
    pub enabled: bool,
    #[serde(default)]
    pub match_severity: String, // "" (any) | "info" | "warning" | "error"
    #[serde(default)]
    pub match_field: String,    // "" (any) | substring such as "backup" | "ha" | "test"
    #[serde(default)]
    pub target: String,         // "all" | "webhook" | "gotify" | "smtp"
    #[serde(default)]
    pub comment: String,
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
    #[serde(default)]
    pub subject_template: String,
    #[serde(default)]
    pub body_template: String,
    #[serde(default)]
    pub matchers: Vec<NotificationMatcher>,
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
        return Ok("Upgrade already in progress in background - watch live log below".into());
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

pub fn apply_saved_ksm() {
    let Ok(raw) = fs::read_to_string("/etc/cero-ve/ksm.conf") else {
        return;
    };
    let mut en = false;
    let mut pts = None;
    let mut ms = None;
    for l in raw.lines() {
        if let Some((k, v)) = l.split_once('=') {
            match k.trim() {
                "enabled" => en = v.trim() == "1",
                "pages_to_scan" => pts = v.trim().parse::<u64>().ok(),
                "sleep_millisecs" => ms = v.trim().parse::<u64>().ok(),
                _ => {}
            }
        }
    }
    let _ = set_ksm(en, pts, ms);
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
    let st = get_ksm_status();
    let _ = fs::create_dir_all("/etc/cero-ve");
    let _ = fs::write(
        "/etc/cero-ve/ksm.conf",
        format!(
            "enabled={}\npages_to_scan={}\nsleep_millisecs={}\n",
            if st.run { 1 } else { 0 },
            st.pages_to_scan,
            st.sleep_millisecs
        ),
    );
    Ok(st)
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
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(Path::new(NOTIFY_FILE), &json)?;
    Ok(cfg)
}

pub fn allowed_notification_targets(cfg: &NotificationConfig, title: &str, message: &str) -> Vec<&'static str> {
    if cfg.matchers.is_empty() {
        return vec!["webhook", "gotify", "smtp"];
    }
    let hay = format!("{title} {message}").to_lowercase();
    let mut out = Vec::new();
    for m in &cfg.matchers {
        if !m.enabled {
            continue;
        }
        let sev = m.match_severity.trim().to_lowercase();
        let fld = m.match_field.trim().to_lowercase();
        if !sev.is_empty() && !hay.contains(&sev) {
            continue;
        }
        if !fld.is_empty() && !hay.contains(&fld) {
            continue;
        }
        match m.target.trim().to_lowercase().as_str() {
            "webhook" => { if !out.contains(&"webhook") { out.push("webhook"); } }
            "gotify" => { if !out.contains(&"gotify") { out.push("gotify"); } }
            "smtp" => { if !out.contains(&"smtp") { out.push("smtp"); } }
            _ => {
                for t in ["webhook", "gotify", "smtp"] {
                    if !out.contains(&t) { out.push(t); }
                }
            }
        }
    }
    out
}

pub fn render_notify_template(tpl: &str, title: &str, message: &str) -> String {
    if tpl.trim().is_empty() {
        return String::new();
    }
    tpl.replace("{title}", title).replace("{message}", message)
}

fn targets_for_matcher(target: &str) -> Vec<&'static str> {
    match target.trim().to_lowercase().as_str() {
        "webhook" => vec!["webhook"],
        "gotify" => vec!["gotify"],
        "smtp" => vec!["smtp"],
        _ => vec!["webhook", "gotify", "smtp"],
    }
}

pub fn resolve_notification_targets(
    cfg: &NotificationConfig,
    title: &str,
    message: &str,
    target_filter: Option<&str>,
    matcher_name: Option<&str>,
) -> Result<Vec<&'static str>, String> {
    if let Some(tf) = target_filter.map(str::trim).filter(|s| !s.is_empty()) {
        return match tf.to_lowercase().as_str() {
            "webhook" => Ok(vec!["webhook"]),
            "gotify" => Ok(vec!["gotify"]),
            "smtp" => Ok(vec!["smtp"]),
            "all" => Ok(vec!["webhook", "gotify", "smtp"]),
            _ => Err(format!("Unknown notification target '{tf}'")),
        };
    }
    if let Some(mn) = matcher_name.map(str::trim).filter(|s| !s.is_empty()) {
        let m = cfg
            .matchers
            .iter()
            .find(|x| x.name.eq_ignore_ascii_case(mn))
            .ok_or_else(|| format!("Notification matcher '{mn}' not found"))?;
        return Ok(targets_for_matcher(&m.target));
    }
    Ok(allowed_notification_targets(cfg, title, message))
}

pub async fn dispatch_notification_filtered(
    title: &str,
    message: &str,
    target_filter: Option<&str>,
    matcher_name: Option<&str>,
) -> Result<Vec<String>, String> {
    let cfg = get_notification_config();
    let targets = resolve_notification_targets(&cfg, title, message, target_filter, matcher_name)?;
    let rendered_subject = {
        let s = render_notify_template(&cfg.subject_template, title, message);
        if s.is_empty() { format!("[Cero VE] {title}") } else { s }
    };
    let rendered_body = {
        let b = render_notify_template(&cfg.body_template, title, message);
        if b.is_empty() { message.to_string() } else { b }
    };
    let mut delivered = Vec::new();
    let mut errors = Vec::new();

    if targets.contains(&"webhook") && !cfg.webhook_url.trim().is_empty() {
        let body = serde_json::json!({
            "title": rendered_subject,
            "text": format!("{rendered_subject}: {rendered_body}"),
            "content": format!("**{rendered_subject}**\n{rendered_body}")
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

    if targets.contains(&"gotify") && !cfg.gotify_url.trim().is_empty() && !cfg.gotify_token.trim().is_empty() {
        use tokio::io::AsyncWriteExt;
        let url = format!("{}/message", cfg.gotify_url.trim().trim_end_matches('/'));
        let body = serde_json::json!({ "title": rendered_subject, "message": rendered_body, "priority": 5 }).to_string();
        let hdr_cfg = crate::cluster::curl_cfg_header("X-Gotify-Key", cfg.gotify_token.trim()).unwrap_or_default();
        let out = match tokio::process::Command::new("curl")
            .args(["-sf", "--max-time", "6", "-X", "POST", "-K", "-", "-H", "Content-Type: application/json", "-d", &body, &url])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
        {
            Ok(mut child) => {
                if let Some(mut sin) = child.stdin.take() {
                    let _ = sin.write_all(hdr_cfg.as_bytes()).await;
                }
                child.wait_with_output().await
            }
            Err(e) => Err(e),
        };
        match out {
            Ok(o) if o.status.success() => delivered.push("gotify".into()),
            Ok(o) => errors.push(format!("gotify: {}", String::from_utf8_lossy(&o.stderr).trim())),
            Err(e) => errors.push(format!("gotify: {e}")),
        }
    }

    if targets.contains(&"smtp") && !cfg.smtp_host.trim().is_empty() && !cfg.smtp_to.trim().is_empty() {
        let port = if cfg.smtp_port == 0 { 587 } else { cfg.smtp_port };
        let scheme = if port == 465 { "smtps" } else { "smtp" };
        let sanitize_hdr = |s: &str| s.chars().filter(|c| !matches!(c, '\r' | '\n' | '\0')).collect::<String>();
        let raw_from = if cfg.smtp_from.trim().is_empty() { "cerove@localhost" } else { cfg.smtp_from.trim() };
        let safe_from = sanitize_hdr(raw_from);
        let safe_to = sanitize_hdr(cfg.smtp_to.trim());
        let safe_subject = sanitize_hdr(&rendered_subject);
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let _ = fs::create_dir_all("/run/cero-ve");
        let mail_path = format!("/run/cero-ve/notify-{}-{stamp}.eml", std::process::id());
        let netrc_path = format!("/run/cero-ve/notify-{}-{stamp}.netrc", std::process::id());
        let eml = format!("From: {safe_from}\r\nTo: {safe_to}\r\nSubject: {safe_subject}\r\n\r\n{rendered_body}\r\n");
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
            &safe_from,
            "--mail-rcpt",
            &safe_to,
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

pub async fn dispatch_notification(title: &str, message: &str) -> Result<Vec<String>, String> {
    dispatch_notification_filtered(title, message, None, None).await
}

fn escape_prom_label(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n")
}

pub fn render_prometheus_metrics() -> String {
    let t = fs::read_to_string(crate::telemetry::TELEMETRY_CACHE_PATH)
        .ok()
        .and_then(|s| serde_json::from_str::<crate::telemetry::NodeTelemetry>(&s).ok())
        .unwrap_or_else(collect_telemetry);
    let vms = list_vms().unwrap_or_default();
    let cts = list_containers().unwrap_or_default();
    let vms_running = vms.iter().filter(|v| v.status == "running").count();
    let cts_running = cts.iter().filter(|c| c.state == "running").count();
    let mut out = format!(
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
    );
    out.push_str("# HELP cero_guest_up Guest power state (1=running, 0=stopped)\n# TYPE cero_guest_up gauge\n");
    out.push_str("# HELP cero_guest_mem_used_bytes Guest used memory bytes\n# TYPE cero_guest_mem_used_bytes gauge\n");
    for v in &vms {
        let state = if v.status == "running" { 1 } else { 0 };
        let lbl = escape_prom_label(&v.config.name);
        out.push_str(&format!(
            "cero_guest_up{{kind=\"vm\",id=\"{}\",name=\"{lbl}\"}} {}\ncero_guest_mem_used_bytes{{kind=\"vm\",id=\"{}\",name=\"{lbl}\"}} {}\n",
            v.config.id, state, v.config.id, v.mem_used_bytes
        ));
    }
    for c in &cts {
        let state = if c.state == "running" { 1 } else { 0 };
        let lbl = escape_prom_label(&c.name);
        out.push_str(&format!(
            "cero_guest_up{{kind=\"ct\",id=\"{}\",name=\"{lbl}\"}} {}\ncero_guest_mem_used_bytes{{kind=\"ct\",id=\"{}\",name=\"{lbl}\"}} {}\n",
            c.ctid, state, c.ctid, c.memory_used_bytes
        ));
    }
    out
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MetricServerConfig {
    #[serde(default)]
    pub kind: String, // "disabled" | "influxdb" | "graphite"
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub org: String,
    #[serde(default)]
    pub bucket: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub prefix: String,
}

const METRIC_SERVER_FILE: &str = "/etc/cero-ve/metric-server.json";

pub fn get_metric_server_config() -> MetricServerConfig {
    fs::read_to_string(METRIC_SERVER_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_metric_server_config(mut cfg: MetricServerConfig) -> Result<MetricServerConfig, String> {
    cfg.kind = match cfg.kind.trim().to_lowercase().as_str() {
        "influxdb" => "influxdb".into(),
        "graphite" => "graphite".into(),
        _ => "disabled".into(),
    };
    cfg.url = cfg.url.trim().to_string();
    if cfg.kind != "disabled" && (cfg.url.is_empty() || cfg.url.chars().any(char::is_whitespace)) {
        return Err("Metric server URL/host:port required".into());
    }
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(Path::new(METRIC_SERVER_FILE), &json)?;
    Ok(cfg)
}

pub fn push_external_metrics(snap: &crate::telemetry::NodeTelemetry, ts: u64) {
    let cfg = get_metric_server_config();
    if cfg.kind == "disabled" || cfg.url.is_empty() {
        return;
    }
    if cfg.kind == "influxdb" && (cfg.url.starts_with("http://") || cfg.url.starts_with("https://")) {
        use std::io::Write;
        let ep = format!(
            "{}/api/v2/write?org={}&bucket={}&precision=s",
            cfg.url.trim_end_matches('/'),
            cfg.org.trim(),
            cfg.bucket.trim()
        );
        let body = format!(
            "cerove_host,host={} cpu_pct={},mem_used={},mem_total={},load1={} {}\n",
            snap.hostname, snap.cpu_usage_pct, snap.mem_used_bytes, snap.mem_total_bytes, snap.load_avg[0], ts
        );
        let mut cmd = std::process::Command::new("curl");
        cmd.args(["-s", "--max-time", "2", "-X", "POST", &ep, "-d", &body]);
        let hdr_cfg = if !cfg.token.trim().is_empty() {
            crate::cluster::curl_cfg_header("Authorization", &format!("Token {}", cfg.token.trim()))
        } else {
            None
        };
        if hdr_cfg.is_some() {
            cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped());
        }
        if let Ok(mut child) = cmd.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn() {
            if let (Some(cfg_str), Some(mut sin)) = (hdr_cfg, child.stdin.take()) {
                let _ = sin.write_all(cfg_str.as_bytes());
            }
            let _ = child.wait();
        }
    } else if cfg.kind == "graphite" {
        use std::io::Write;
        use std::net::ToSocketAddrs;
        let timeout = std::time::Duration::from_secs(2);
        if let Ok(mut addrs) = cfg.url.to_socket_addrs() {
            if let Some(addr) = addrs.next() {
                if let Ok(mut sock) = std::net::TcpStream::connect_timeout(&addr, timeout) {
                    let _ = sock.set_write_timeout(Some(timeout));
                    let pfx = if cfg.prefix.trim().is_empty() { "cerove" } else { cfg.prefix.trim() };
                    let payload = format!(
                        "{pfx}.{}.cpu {} {ts}\n{pfx}.{}.mem_used {} {ts}\n",
                        snap.hostname, snap.cpu_usage_pct, snap.hostname, snap.mem_used_bytes
                    );
                    let _ = sock.write_all(payload.as_bytes());
                }
            }
        }
    }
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
    crate::auth::write_secret_file(std::path::Path::new(tmp_key), &format!("{key}\n"))?;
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
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = Command::new("systemctl").args(["try-restart", "--no-block", "cero-proxy"]).status();
    });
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

const DC_OPTIONS_FILE: &str = "/var/lib/cero-ve/datacenter.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DatacenterOptions {
    #[serde(default = "default_dc_keyboard")]
    pub keyboard: String,
    #[serde(default = "default_dc_lang")]
    pub language: String,
    #[serde(default = "default_dc_console")]
    pub console: String,
    #[serde(default = "default_dc_mig_type")]
    pub migration_type: String,
    #[serde(default)]
    pub migration_network: String,
    #[serde(default = "default_dc_mac_prefix")]
    pub mac_prefix: String,
    #[serde(default = "default_dc_workers")]
    pub max_workers: u32,
    #[serde(default = "default_dc_id_min")]
    pub next_id_min: u32,
    #[serde(default = "default_dc_id_max")]
    pub next_id_max: u32,
}

fn default_dc_keyboard() -> String { "en-us".into() }
fn default_dc_lang() -> String { "en".into() }
fn default_dc_console() -> String { "novnc".into() }
fn default_dc_mig_type() -> String { "secure".into() }
fn default_dc_mac_prefix() -> String { "52:54:00".into() }
fn default_dc_workers() -> u32 { 4 }
fn default_dc_id_min() -> u32 { 100 }
fn default_dc_id_max() -> u32 { 999999 }

impl Default for DatacenterOptions {
    fn default() -> Self {
        Self {
            keyboard: default_dc_keyboard(),
            language: default_dc_lang(),
            console: default_dc_console(),
            migration_type: default_dc_mig_type(),
            migration_network: String::new(),
            mac_prefix: default_dc_mac_prefix(),
            max_workers: default_dc_workers(),
            next_id_min: default_dc_id_min(),
            next_id_max: default_dc_id_max(),
        }
    }
}

pub fn normalize_mac_prefix(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok("52:54:00".into());
    }
    let parts: Vec<&str> = t.split(':').collect();
    if parts.len() != 3 || parts.iter().any(|p| p.len() != 2 || !p.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("MAC prefix must be 3 colon-separated hex octets (e.g. 52:54:00 or BC:24:11)".into());
    }
    let first = u8::from_str_radix(parts[0], 16).map_err(|_| "Invalid hex MAC prefix".to_string())?;
    if first & 0x01 != 0 {
        return Err("MAC prefix first byte must be unicast (even lowest bit)".into());
    }
    Ok(parts.iter().map(|p| p.to_ascii_uppercase()).collect::<Vec<_>>().join(":"))
}

pub fn validate_datacenter_options(mut opts: DatacenterOptions) -> Result<DatacenterOptions, String> {
    let kb = opts.keyboard.trim().to_ascii_lowercase();
    if kb.is_empty() || !kb.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Invalid keyboard layout".into());
    }
    opts.keyboard = kb;
    let lang = opts.language.trim().to_ascii_lowercase();
    if lang.is_empty() || !lang.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) {
        return Err("Invalid language code".into());
    }
    opts.language = lang;
    opts.console = match opts.console.trim().to_ascii_lowercase().as_str() {
        "novnc" | "" => "novnc".into(),
        "xtermjs" => "xtermjs".into(),
        _ => return Err("Console viewer must be novnc or xtermjs".into()),
    };
    opts.migration_type = match opts.migration_type.trim().to_ascii_lowercase().as_str() {
        "secure" | "" => "secure".into(),
        "insecure" => "insecure".into(),
        _ => return Err("Migration type must be secure or insecure".into()),
    };
    let mn = opts.migration_network.trim().to_string();
    if !mn.is_empty() {
        let Some((ip_s, pfx_s)) = mn.split_once('/') else {
            return Err("Migration network must be CIDR (e.g. 10.10.0.0/24)".into());
        };
        if let Ok(_) = ip_s.parse::<std::net::Ipv4Addr>() {
            if pfx_s.parse::<u8>().map(|n| n > 32).unwrap_or(true) {
                return Err("Invalid IPv4 migration network prefix".into());
            }
        } else if let Ok(_) = ip_s.parse::<std::net::Ipv6Addr>() {
            if pfx_s.parse::<u8>().map(|n| n > 128).unwrap_or(true) {
                return Err("Invalid IPv6 migration network prefix".into());
            }
        } else {
            return Err("Invalid migration network IP/CIDR".into());
        }
    }
    opts.migration_network = mn;
    opts.mac_prefix = normalize_mac_prefix(&opts.mac_prefix)?;
    opts.max_workers = opts.max_workers.clamp(1, 32);
    opts.next_id_min = opts.next_id_min.clamp(100, 999_999);
    opts.next_id_max = opts.next_id_max.clamp(opts.next_id_min, 999_999);
    Ok(opts)
}

pub fn get_datacenter_options() -> DatacenterOptions {
    fs::read_to_string(DC_OPTIONS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_datacenter_options(opts: DatacenterOptions) -> Result<DatacenterOptions, String> {
    let valid = validate_datacenter_options(opts)?;
    let _ = fs::create_dir_all("/var/lib/cero-ve");
    fs::write(
        DC_OPTIONS_FILE,
        serde_json::to_string_pretty(&valid).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(valid)
}

pub fn add_apt_repo_preset(preset: &str) -> Result<Vec<AptRepoEntry>, String> {
    let (fname, body) = match preset.trim() {
        "debian-security" => (
            "cero-debian-security.sources",
            "Types: deb\nURIs: https://security.debian.org/debian-security\nSuites: trixie-security\nComponents: main contrib non-free-firmware\nEnabled: yes\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\n",
        ),
        "debian-updates" => (
            "cero-debian-updates.sources",
            "Types: deb\nURIs: https://deb.debian.org/debian\nSuites: trixie-updates\nComponents: main contrib non-free-firmware\nEnabled: yes\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\n",
        ),
        "debian-backports" => (
            "cero-debian-backports.sources",
            "Types: deb\nURIs: https://deb.debian.org/debian\nSuites: trixie-backports\nComponents: main contrib non-free-firmware\nEnabled: yes\nSigned-By: /usr/share/keyrings/debian-archive-keyring.gpg\n",
        ),
        _ => return Err("Unknown APT preset (expected debian-security, debian-updates, or debian-backports)".into()),
    };
    let _ = fs::create_dir_all("/etc/apt/sources.list.d");
    fs::write(format!("/etc/apt/sources.list.d/{fname}"), body).map_err(|e| e.to_string())?;
    Ok(list_apt_repos())
}

pub fn parse_apt_history(raw: &str, limit: usize) -> Vec<serde_json::Value> {
    let mut entries = Vec::new();
    let mut cur = serde_json::Map::new();
    let push_cur = |entries: &mut Vec<serde_json::Value>, cur: &mut serde_json::Map<String, serde_json::Value>| {
        if !cur.is_empty() {
            entries.push(serde_json::Value::Object(std::mem::take(cur)));
        }
    };
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            push_cur(&mut entries, &mut cur);
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = match k.trim() {
                "Start-Date" => "start_date",
                "End-Date" => "end_date",
                "Commandline" => "command",
                "Requested-By" => "requested_by",
                "Install" => "install",
                "Upgrade" => "upgrade",
                "Remove" => "remove",
                "Purge" => "purge",
                "Error" => "error",
                _ => continue,
            };
            cur.insert(key.into(), serde_json::Value::String(v.trim().to_string()));
        }
    }
    push_cur(&mut entries, &mut cur);
    entries.reverse();
    entries.truncate(limit);
    entries
}

pub fn list_apt_history(limit: usize) -> Vec<serde_json::Value> {
    let raw = fs::read_to_string("/var/log/apt/history.log").unwrap_or_default();
    parse_apt_history(&raw, limit)
}

pub fn sanitize_apt_pkg_name(pkg: &str) -> Result<String, String> {
    let t = pkg.trim();
    if t.is_empty() || t.len() > 128 || t.starts_with('-') {
        return Err("Invalid package name".into());
    }
    if !t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '+' | ':' | '-' | '_')) {
        return Err("Invalid characters in package name".into());
    }
    Ok(t.to_string())
}

pub fn get_apt_changelog(pkg: &str) -> Result<String, String> {
    let clean = sanitize_apt_pkg_name(pkg)?;
    let base_pkg = clean.split(':').next().unwrap_or(&clean);
    for cand in [
        format!("/usr/share/doc/{base_pkg}/changelog.Debian.gz"),
        format!("/usr/share/doc/{base_pkg}/changelog.gz"),
    ] {
        if Path::new(&cand).exists() {
            if let Ok(out) = Command::new("gzip").args(["-dc", &cand]).output() {
                if out.status.success() {
                    let txt = String::from_utf8_lossy(&out.stdout);
                    let snippet: String = txt.lines().take(200).collect::<Vec<_>>().join("\n");
                    if !snippet.trim().is_empty() {
                        return Ok(snippet);
                    }
                }
            }
        }
    }
    let out = Command::new("timeout")
        .args(["8", "apt-get", "changelog", base_pkg])
        .output()
        .map_err(|e| format!("apt-get changelog failed: {e}"))?;
    if out.status.success() {
        let txt = String::from_utf8_lossy(&out.stdout);
        return Ok(txt.lines().take(250).collect::<Vec<_>>().join("\n"));
    }
    let err = String::from_utf8_lossy(&out.stderr);
    Err(format!("Changelog unavailable for '{base_pkg}': {}", err.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_datacenter_options_and_mac_prefix() {
        assert_eq!(normalize_mac_prefix("bc:24:11").as_deref(), Ok("BC:24:11"));
        assert!(normalize_mac_prefix("53:00:00").is_err()); // multicast bit set
        assert!(normalize_mac_prefix("52:54").is_err());
        let mut opts = DatacenterOptions::default();
        opts.next_id_min = 200;
        opts.next_id_max = 150;
        opts.migration_network = "10.10.20.0/24".into();
        let validated = validate_datacenter_options(opts).unwrap();
        assert_eq!(validated.next_id_min, 200);
        assert_eq!(validated.next_id_max, 200);
        assert_eq!(validated.mac_prefix, "52:54:00");
    }

    #[test]
    fn parses_apt_history_and_validates_pkg_and_matchers() {
        let raw = "Start-Date: 2026-12-18  14:00:00\nCommandline: apt-get upgrade -y\nUpgrade: curl:amd64 (8.0, 8.1)\nEnd-Date: 2026-12-18  14:00:05\n\nStart-Date: 2026-12-19  01:00:00\nCommandline: apt-get install htop\nInstall: htop:amd64 (3.3)\nEnd-Date: 2026-12-19  01:00:02\n";
        let hist = parse_apt_history(raw, 10);
        assert_eq!(hist.len(), 2);
        assert_eq!(hist[0]["command"], "apt-get install htop");
        assert!(sanitize_apt_pkg_name("curl:amd64").is_ok());
        assert!(sanitize_apt_pkg_name("--purge").is_err());
        assert!(sanitize_apt_pkg_name("curl;id").is_err());

        let mut cfg = NotificationConfig::default();
        assert_eq!(allowed_notification_targets(&cfg, "Backup OK", "done"), vec!["webhook", "gotify", "smtp"]);
        cfg.matchers.push(NotificationMatcher {
            name: "backup-only".into(),
            enabled: true,
            match_severity: "".into(),
            match_field: "backup".into(),
            target: "smtp".into(),
            comment: "".into(),
        });
        assert_eq!(allowed_notification_targets(&cfg, "Backup failed", "error"), vec!["smtp"]);
        assert!(allowed_notification_targets(&cfg, "HA failover", "node2").is_empty());
        assert_eq!(render_notify_template("[Alert] {title}", "Disk", "Full"), "[Alert] Disk");
        assert_eq!(resolve_notification_targets(&cfg, "any", "any", Some("webhook"), None).unwrap(), vec!["webhook"]);
        assert_eq!(resolve_notification_targets(&cfg, "any", "any", None, Some("backup-only")).unwrap(), vec!["smtp"]);
        assert!(resolve_notification_targets(&cfg, "any", "any", None, Some("missing")).is_err());
    }
}
