use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;

use crate::cluster::load_cluster;
use crate::kvm::sanitize_tag;

const REALMS_FILE: &str = "/etc/cero-ve/realms.json";
const ACME_FILE: &str = "/etc/cero-ve/acme.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthRealm {
    pub name: String,
    pub kind: String, // "ldap" | "ad" | "oidc"
    pub endpoint: String,
    pub base_dn_or_client: String,
    pub default_role: String,
}

#[derive(Debug, Deserialize)]
pub struct AddRealmRequest {
    pub name: String,
    pub kind: String,
    pub endpoint: String,
    pub base_dn_or_client: String,
    pub default_role: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AcmeConfig {
    pub domain: String,
    pub email: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CephOverview {
    pub installed: bool,
    pub health: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuorumStatus {
    pub corosync_installed: bool,
    pub quorate: bool,
    pub raw: String,
}

// --- Ceph Distributed Storage ---

pub fn ceph_status() -> CephOverview {
    let Ok(out) = Command::new("ceph").args(["-s"]).output() else {
        return CephOverview {
            installed: false,
            health: "NOT_INSTALLED".into(),
            summary: "Ceph CLI not installed. Click 'Install Ceph' or run apt install ceph.".into(),
        };
    };
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let health = if text.contains("HEALTH_OK") {
        "HEALTH_OK"
    } else if text.contains("HEALTH_WARN") {
        "HEALTH_WARN"
    } else if out.status.success() {
        "HEALTH_ERR"
    } else {
        "UNCONFIGURED"
    };
    CephOverview {
        installed: true,
        health: health.into(),
        summary: if text.trim().is_empty() {
            String::from_utf8_lossy(&out.stderr).trim().to_string()
        } else {
            text
        },
    }
}

pub async fn install_ceph() -> Result<(), String> {
    let _ = tokio::process::Command::new("dpkg")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["--configure", "-a"])
        .status()
        .await;
    let _ = tokio::process::Command::new("apt-get")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["update", "-q"])
        .status()
        .await;
    let out = tokio::process::Command::new("apt-get")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["install", "-y", "ceph"])
        .output()
        .await
        .map_err(|e| format!("apt-get install ceph failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn create_ceph_osd(device: &str) -> Result<String, String> {
    let dev = device.trim();
    if !dev.starts_with("/dev/") || dev.contains(' ') || dev.contains('\n') {
        return Err("Device must be a valid /dev/... path".into());
    }
    let out = Command::new("ceph-volume")
        .args(["lvm", "create", "--data", dev])
        .output()
        .map_err(|e| format!("ceph-volume failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

// --- Corosync Quorum ---

pub fn quorum_status() -> QuorumStatus {
    let Ok(out) = Command::new("corosync-quorumtool").arg("-s").output() else {
        return QuorumStatus {
            corosync_installed: false,
            quorate: false,
            raw: "corosync not installed. Click 'Init Corosync Config' or apt install corosync.".into(),
        };
    };
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let quorate = text.contains("Quorate:          Yes") || text.contains("Quorate: Yes");
    QuorumStatus {
        corosync_installed: true,
        quorate,
        raw: if text.trim().is_empty() {
            String::from_utf8_lossy(&out.stderr).trim().to_string()
        } else {
            text
        },
    }
}

pub fn render_corosync_conf() -> Result<String, String> {
    let cluster = load_cluster().ok_or_else(|| "Create a cluster first".to_string())?;
    let mut conf = format!(
        "totem {{\n  version: 2\n  cluster_name: {}\n  transport: knet\n}}\n\nnodelist {{\n",
        cluster.cluster_name
    );
    for (idx, n) in cluster.nodes.iter().enumerate() {
        let addr = n
            .endpoint
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap_or("127.0.0.1")
            .split(':')
            .next()
            .unwrap_or("127.0.0.1");
        conf.push_str(&format!(
            "  node {{\n    ring0_addr: {addr}\n    name: {}\n    nodeid: {}\n  }}\n",
            n.name,
            idx + 1
        ));
    }
    conf.push_str("}\n\nquorum {\n  provider: corosync_votequorum\n  two_node: 1\n}\n");
    Ok(conf)
}

pub fn init_corosync() -> Result<String, String> {
    let conf = render_corosync_conf()?;
    let _ = fs::create_dir_all("/etc/corosync");
    fs::write("/etc/corosync/corosync.conf", &conf)
        .map_err(|e| format!("Failed writing /etc/corosync/corosync.conf: {e}"))?;
    let _ = Command::new("systemctl").args(["restart", "corosync"]).status();
    Ok(conf)
}

// --- External Auth Realms (LDAP / AD / OIDC) ---

pub fn list_realms() -> Vec<AuthRealm> {
    fs::read_to_string(REALMS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_realms(list: &[AuthRealm]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(REALMS_FILE, json).map_err(|e| e.to_string())
}

pub fn add_realm(req: AddRealmRequest) -> Result<AuthRealm, String> {
    let name = sanitize_tag(&req.name)?;
    let kind = match req.kind.trim() {
        "ldap" | "ad" | "oidc" => req.kind.trim().to_string(),
        _ => return Err("Realm type must be ldap, ad, or oidc".into()),
    };
    let endpoint = req.endpoint.trim().to_string();
    if endpoint.is_empty() || endpoint.contains('\n') {
        return Err("Endpoint / Issuer URL is required".into());
    }
    let mut list = list_realms();
    if list.iter().any(|r| r.name == name) {
        return Err(format!("Realm '{name}' already exists"));
    }
    let item = AuthRealm {
        name,
        kind,
        endpoint,
        base_dn_or_client: req.base_dn_or_client.trim().to_string(),
        default_role: req.default_role.unwrap_or_else(|| "PVEAuditor".into()),
    };
    list.push(item.clone());
    save_realms(&list)?;
    Ok(item)
}

pub fn delete_realm(name: &str) -> Result<(), String> {
    let mut list = list_realms();
    list.retain(|r| r.name != name);
    save_realms(&list)
}

// --- ACME / Let's Encrypt TLS ---

pub fn get_acme_config() -> AcmeConfig {
    fs::read_to_string(ACME_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_acme_config(cfg: AcmeConfig) -> Result<AcmeConfig, String> {
    let domain = cfg.domain.trim();
    if !domain.is_empty()
        && !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
    {
        return Err("Invalid domain name".into());
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(ACME_FILE, json).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub async fn renew_acme_cert() -> Result<String, String> {
    let cfg = get_acme_config();
    if cfg.domain.trim().is_empty() || cfg.email.trim().is_empty() {
        return Err("Configure ACME domain and email first".into());
    }
    let out = tokio::process::Command::new("certbot")
        .args([
            "certonly",
            "--standalone",
            "--non-interactive",
            "--agree-tos",
            "-m",
            cfg.email.trim(),
            "-d",
            cfg.domain.trim(),
        ])
        .output()
        .await
        .map_err(|e| format!("certbot not installed or failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let live = format!("/etc/letsencrypt/live/{}", cfg.domain.trim());
    let _ = fs::create_dir_all("/etc/cero-ve/tls");
    fs::copy(format!("{live}/fullchain.pem"), "/etc/cero-ve/tls/cert.pem")
        .map_err(|e| format!("copy cert failed: {e}"))?;
    fs::copy(format!("{live}/privkey.pem"), "/etc/cero-ve/tls/key.pem")
        .map_err(|e| format!("copy key failed: {e}"))?;
    let _ = Command::new("chown")
        .args(["-R", "cero:cero", "/etc/cero-ve/tls"])
        .status();
    let _ = Command::new("systemctl")
        .args(["restart", "cero-proxy"])
        .status();
    Ok(format!("ACME certificate renewed for {}", cfg.domain))
}
