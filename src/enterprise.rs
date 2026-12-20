use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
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
    #[serde(default)]
    pub client_secret: String,
    pub default_role: String,
    #[serde(default)]
    pub tls_verify: bool,
    #[serde(default)]
    pub ca_cert_path: String,
}

#[derive(Debug, Deserialize)]
pub struct AddRealmRequest {
    pub name: String,
    pub kind: String,
    pub endpoint: String,
    pub base_dn_or_client: String,
    pub client_secret: Option<String>,
    pub default_role: Option<String>,
    pub tls_verify: Option<bool>,
    pub ca_cert_path: Option<String>,
}

fn default_acme_challenge() -> String {
    "http-01".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AcmeConfig {
    pub domain: String,
    pub email: String,
    pub enabled: bool,
    #[serde(default = "default_acme_challenge")]
    pub challenge_type: String, // "http-01" | "dns-01"
    #[serde(default)]
    pub dns_provider: String, // "cloudflare" | "digitalocean" | "route53" | "rfc2136"
    #[serde(default)]
    pub dns_api_token: String,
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
    let dev = crate::raid::ensure_disk_safe_to_wipe(device)?;
    let keyring_ok = fs::read_to_string("/var/lib/ceph/bootstrap-osd/ceph.keyring")
        .map(|s| s.contains("key ="))
        .unwrap_or(false);
    if !keyring_ok && Path::new("/etc/ceph/ceph.client.admin.keyring").exists() {
        let _ = fs::create_dir_all("/var/lib/ceph/bootstrap-osd");
        let got = Command::new("ceph")
            .args([
                "auth",
                "get",
                "client.bootstrap-osd",
                "-o",
                "/var/lib/ceph/bootstrap-osd/ceph.keyring",
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !got {
            let _ = Command::new("ceph")
                .args([
                    "auth",
                    "get-or-create",
                    "client.bootstrap-osd",
                    "mon",
                    "allow profile bootstrap-osd",
                    "-o",
                    "/var/lib/ceph/bootstrap-osd/ceph.keyring",
                ])
                .status();
        }
        let _ = Command::new("chmod").args(["600", "/var/lib/ceph/bootstrap-osd/ceph.keyring"]).status();
        let _ = Command::new("chown").args(["-R", "ceph:ceph", "/var/lib/ceph/bootstrap-osd"]).status();
    }
    let out = Command::new("ceph-volume")
        .args(["lvm", "create", "--data", &dev])
        .output()
        .map_err(|e| format!("ceph-volume failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[derive(Debug, Clone, Serialize)]
pub struct CephPoolView {
    pub id: String,
    pub name: String,
}

pub fn list_ceph_pools() -> Vec<CephPoolView> {
    let Ok(out) = Command::new("ceph").args(["osd", "lspools"]).output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let mut p = l.split_whitespace();
            let id = p.next()?.to_string();
            let name = p.next()?.to_string();
            Some(CephPoolView { id, name })
        })
        .collect()
}

fn pick_ceph_mon_ip(ips: &[String], public_network: &str) -> String {
    let prefix = if let Some((net, bits_str)) = public_network.trim().split_once('/') {
        let octs: Vec<&str> = net.split('.').collect();
        match bits_str.parse::<u32>().ok() {
            Some(24) if octs.len() >= 3 => Some(format!("{}.{}.{}.", octs[0], octs[1], octs[2])),
            Some(16) if octs.len() >= 2 => Some(format!("{}.{}.", octs[0], octs[1])),
            Some(8) if !octs.is_empty() => Some(format!("{}.", octs[0])),
            _ => None,
        }
    } else {
        None
    };
    let non_loop: Vec<&String> = ips
        .iter()
        .filter(|s| !s.is_empty() && !s.starts_with("127.") && *s != "::1")
        .collect();
    if let Some(ref pfx) = prefix {
        if let Some(hit) = non_loop.iter().find(|ip| ip.starts_with(pfx.as_str())) {
            return (*hit).clone();
        }
    }
    non_loop
        .first()
        .map(|s| (*s).clone())
        .unwrap_or_else(|| "127.0.0.1".into())
}

pub fn bootstrap_ceph_mon(public_network: &str) -> Result<String, String> {
    let host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let fsid = fs::read_to_string("/proc/sys/kernel/random/uuid")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "00000000-0000-4000-8000-000000000001".into());
    let ips: Vec<String> = Command::new("hostname")
        .arg("-I")
        .output()
        .ok()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .split_whitespace()
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let ip = pick_ceph_mon_ip(&ips, public_network);
    let net = if public_network.trim().is_empty() {
        format!("{ip}/24")
    } else {
        let t = public_network.trim();
        if !t.contains('/') || !t.chars().all(|c| c.is_ascii_hexdigit() || matches!(c, '.' | ':' | '/')) {
            return Err("Invalid Ceph public_network CIDR".into());
        }
        t.to_string()
    };
    let _ = fs::create_dir_all("/etc/ceph");
    let conf = format!(
        "[global]\nfsid = {fsid}\nmon initial members = {host}\nmon host = {ip}\npublic network = {net}\nauth cluster required = cephx\nauth service required = cephx\nauth client required = cephx\nosd pool default size = 2\nosd pool default min size = 1\n"
    );
    fs::write("/etc/ceph/ceph.conf", conf).map_err(|e| e.to_string())?;
    let script = format!(
        "set -e; \
         ceph-authtool --create-keyring /tmp/ceph.mon.keyring --gen-key -n mon. --cap mon 'allow *'; \
         ceph-authtool --create-keyring /etc/ceph/ceph.client.admin.keyring --gen-key -n client.admin --cap mon 'allow *' --cap osd 'allow *' --cap mds 'allow *' --cap mgr 'allow *'; \
         ceph-authtool /tmp/ceph.mon.keyring --import-keyring /etc/ceph/ceph.client.admin.keyring; \
         monmaptool --create --add {host} {ip} --fsid {fsid} /tmp/monmap --clobber; \
         mkdir -p /var/lib/ceph/mon/ceph-{host} /var/lib/ceph/mgr/ceph-{host} /var/lib/ceph/bootstrap-osd /var/lib/ceph/bootstrap-mds /var/lib/ceph/bootstrap-mgr; \
         ceph-mon --mkfs -i {host} --monmap /tmp/monmap --keyring /tmp/ceph.mon.keyring; \
         chown -R ceph:ceph /var/lib/ceph /etc/ceph || true; \
         systemctl enable --now ceph-mon@{host}; \
         (ceph auth get client.bootstrap-osd -o /var/lib/ceph/bootstrap-osd/ceph.keyring || ceph auth get-or-create client.bootstrap-osd mon 'allow profile bootstrap-osd' -o /var/lib/ceph/bootstrap-osd/ceph.keyring); \
         chmod 600 /var/lib/ceph/bootstrap-osd/ceph.keyring; \
         ceph auth get-or-create mgr.{host} mon 'allow profile mgr' osd 'allow *' mds 'allow *' -o /var/lib/ceph/mgr/ceph-{host}/keyring; \
         chown -R ceph:ceph /var/lib/ceph/mgr/ceph-{host} /var/lib/ceph/bootstrap-osd /var/lib/ceph/bootstrap-mds /var/lib/ceph/bootstrap-mgr || true; \
         systemctl enable --now ceph-mgr@{host}"
    );
    let out = Command::new("bash")
        .args(["-c", &script])
        .output()
        .map_err(|e| format!("ceph MON/MGR bootstrap failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(format!("Ceph MON + MGR bootstrapped on {host} ({ip})"))
}

pub fn create_ceph_pool(name: &str, pg_num: u32, register_storage: bool) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    let pgs = pg_num.clamp(8, 512).to_string();
    let out = Command::new("ceph")
        .args(["osd", "pool", "create", &clean, &pgs])
        .output()
        .map_err(|e| format!("ceph pool create failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = Command::new("rbd").args(["pool", "init", &clean]).status();
    if register_storage {
        let _ = crate::storage_pools::add_pool(crate::storage_pools::AddPoolRequest {
            id: clean.clone(),
            kind: "rbd".into(),
            target: clean.clone(),
            content: Some("images, rootdir".into()),
            username: None,
            password: None,
        });
    }
    Ok(format!("Created Ceph RBD pool '{clean}' ({pgs} PGs)"))
}

pub fn create_cephfs(name: &str) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    let host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let script = format!(
        "set -e; \
         ceph osd pool create {clean}_data 32; \
         ceph osd pool create {clean}_meta 32; \
         OSD_CNT=$(ceph osd ls 2>/dev/null | wc -l); \
         if [ \"$OSD_CNT\" -le 1 ]; then \
           ceph osd pool set {clean}_data size 1 --yes-i-really-mean-it || true; \
           ceph osd pool set {clean}_data min_size 1 || true; \
           ceph osd pool set {clean}_meta size 1 --yes-i-really-mean-it || true; \
           ceph osd pool set {clean}_meta min_size 1 || true; \
         fi; \
         ceph fs new {clean} {clean}_meta {clean}_data; \
         mkdir -p /var/lib/ceph/mds/ceph-{host}; \
         ceph auth get-or-create mds.{host} mon 'profile mds' mgr 'profile mds' mds 'allow *' osd 'allow *' -o /var/lib/ceph/mds/ceph-{host}/keyring; \
         chown -R ceph:ceph /var/lib/ceph/mds/ceph-{host} || true; \
         systemctl enable --now ceph-mds@{host}; \
         for i in $(seq 1 30); do ceph mds stat 2>/dev/null | grep -q 'up:active' && break; sleep 1; done; \
         ceph auth print-key client.admin | tr -d '\\r\\n' > /etc/ceph/admin.secret; \
         chmod 600 /etc/ceph/admin.secret; \
         MON_HOST=$(awk -F= '/^[[:space:]]*mon host[[:space:]]*=/{{gsub(/[[:space:]]/,\"\",$2); print $2; exit}}' /etc/ceph/ceph.conf); \
         [ -n \"$MON_HOST\" ] || MON_HOST=$(hostname -I | awk '{{print $1}}'); \
         mkdir -p /mnt/cero-cephfs/{clean}; \
         (mount -t ceph \"admin@.{clean}=/\" /mnt/cero-cephfs/{clean} -o \"mon_addr=${{MON_HOST}},secretfile=/etc/ceph/admin.secret\" \
          || mount -t ceph \"${{MON_HOST}}:/\" /mnt/cero-cephfs/{clean} -o \"name=admin,secretfile=/etc/ceph/admin.secret,fs={clean}\" \
          || mount -t ceph \"${{MON_HOST}}:6789:/\" /mnt/cero-cephfs/{clean} -o \"name=admin,secretfile=/etc/ceph/admin.secret\" \
          || mount -t ceph \":/\" /mnt/cero-cephfs/{clean} -o \"name=admin,secretfile=/etc/ceph/admin.secret\" \
          || ceph-fuse -r / /mnt/cero-cephfs/{clean}); \
         mountpoint -q /mnt/cero-cephfs/{clean} || {{ echo 'CephFS mount failed at /mnt/cero-cephfs/{clean}' >&2; exit 1; }}"
    );
    let out = Command::new("bash")
        .args(["-c", &script])
        .output()
        .map_err(|e| format!("cephfs create failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = crate::storage_pools::add_pool(crate::storage_pools::AddPoolRequest {
        id: format!("cephfs-{clean}"),
        kind: "cephfs".into(),
        target: format!("/mnt/cero-cephfs/{clean}"),
        content: Some("iso, vztmpl, backups".into()),
        username: None,
        password: None,
    });
    Ok(format!("Created CephFS '{clean}' + MDS on {host}"))
}

#[derive(Debug, Deserialize)]
pub struct UpdateCephPoolRequest {
    pub size: Option<u32>,
    pub min_size: Option<u32>,
    pub pg_num: Option<u32>,
}

pub fn validate_ceph_osd_action(action: &str, weight: Option<f64>) -> Result<(), String> {
    match action {
        "out" | "in" | "down" | "destroy" => Ok(()),
        "reweight" => match weight {
            Some(w) if w.is_finite() && (0.0..=100.0).contains(&w) => Ok(()),
            _ => Err("CRUSH reweight requires a finite weight between 0.0 and 100.0".into()),
        },
        _ => Err("Unsupported OSD action (use out, in, down, reweight, or destroy)".into()),
    }
}

pub fn validate_ceph_pool_update(req: &UpdateCephPoolRequest) -> Result<(), String> {
    if req.size.is_none() && req.min_size.is_none() && req.pg_num.is_none() {
        return Err("Provide at least one of size, min_size, or pg_num".into());
    }
    if let Some(s) = req.size {
        if !(1..=8).contains(&s) {
            return Err("Pool size must be between 1 and 8".into());
        }
        if let Some(ms) = req.min_size {
            if ms < 1 || ms > s {
                return Err("Pool min_size must be between 1 and size".into());
            }
        }
    } else if let Some(ms) = req.min_size {
        if !(1..=8).contains(&ms) {
            return Err("Pool min_size must be between 1 and 8".into());
        }
    }
    if let Some(pg) = req.pg_num {
        if !(8..=512).contains(&pg) {
            return Err("Pool pg_num must be between 8 and 512".into());
        }
    }
    Ok(())
}

pub fn ceph_osd_action(osd_id: u32, action: &str, weight: Option<f64>) -> Result<String, String> {
    validate_ceph_osd_action(action, weight)?;
    let osd_name = format!("osd.{osd_id}");
    let run = |args: &[&str]| -> Result<String, String> {
        let out = Command::new("ceph").args(args).output().map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                "Ceph CLI not installed on host".to_string()
            } else {
                format!("ceph command failed: {e}")
            }
        })?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    let id_s = osd_id.to_string();
    match action {
        "out" => { run(&["osd", "out", &id_s])?; Ok(format!("Marked {osd_name} out")) }
        "in" => { run(&["osd", "in", &id_s])?; Ok(format!("Marked {osd_name} in")) }
        "down" => { run(&["osd", "down", &id_s])?; Ok(format!("Marked {osd_name} down")) }
        "reweight" => {
            let w_s = format!("{:.4}", weight.unwrap_or(1.0));
            run(&["osd", "crush", "reweight", &osd_name, &w_s])?;
            Ok(format!("Reweighted {osd_name} to {w_s}"))
        }
        "destroy" => {
            let _ = run(&["osd", "out", &id_s]);
            let _ = run(&["osd", "down", &id_s]);
            run(&["osd", "purge", &id_s, "--yes-i-really-mean-it"])?;
            Ok(format!("Purged {osd_name}"))
        }
        _ => Err("Unsupported OSD action".into()),
    }
}

pub fn update_ceph_pool(name: &str, req: UpdateCephPoolRequest) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    validate_ceph_pool_update(&req)?;
    let mut changed = Vec::new();
    let run_set = |key: &str, val: String| -> Result<(), String> {
        let out = Command::new("ceph")
            .args(["osd", "pool", "set", &clean, key, &val])
            .output()
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::NotFound {
                    "Ceph CLI not installed on host".to_string()
                } else {
                    format!("ceph pool set failed: {e}")
                }
            })?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(())
    };
    if let Some(s) = req.size { run_set("size", s.to_string())?; changed.push(format!("size={s}")); }
    if let Some(ms) = req.min_size { run_set("min_size", ms.to_string())?; changed.push(format!("min_size={ms}")); }
    if let Some(pg) = req.pg_num { run_set("pg_num", pg.to_string())?; changed.push(format!("pg_num={pg}")); }
    Ok(format!("Updated Ceph pool '{clean}': {}", changed.join(", ")))
}

pub fn delete_ceph_pool(name: &str) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    let _ = Command::new("ceph")
        .args(["tell", "mon.*", "injectargs", "--mon-allow-pool-delete=true"])
        .status();
    let out = Command::new("ceph")
        .args(["osd", "pool", "delete", &clean, &clean, "--yes-i-really-really-mean-it"])
        .output()
        .map_err(|e| format!("ceph pool delete failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = crate::storage_pools::delete_pool(&clean);
    Ok(format!("Deleted Ceph pool '{clean}'"))
}

pub fn list_ceph_osds() -> Vec<serde_json::Value> {
    let Ok(out) = Command::new("ceph").args(["osd", "tree", "-f", "json"]).output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    serde_json::from_slice::<serde_json::Value>(&out.stdout)
        .ok()
        .and_then(|v| v.get("nodes").and_then(|n| n.as_array()).cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|n| n.get("type").and_then(|t| t.as_str()) == Some("osd"))
        .collect()
}

pub async fn sync_ceph_to_cluster() -> Result<usize, String> {
    let cluster = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    if !std::path::Path::new("/etc/ceph/ceph.conf").exists() {
        return Err("Bootstrap Ceph MON on primary first".into());
    }
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let mut synced = 0usize;
    for node in &cluster.nodes {
        if node.name == local_host {
            continue;
        }
        let host = node
            .endpoint
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap_or("")
            .split(':')
            .next()
            .unwrap_or("")
            .to_string();
        if host.is_empty() || host == "127.0.0.1" {
            continue;
        }
        let _ = tokio::process::Command::new("ssh")
            .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "StrictHostKeyChecking=accept-new", &format!("root@{host}"), "mkdir -p /etc/ceph /var/lib/ceph/bootstrap-osd"])
            .status()
            .await;
        for (src, dst) in [
            ("/etc/ceph/ceph.conf", "/etc/ceph/ceph.conf"),
            ("/etc/ceph/ceph.client.admin.keyring", "/etc/ceph/ceph.client.admin.keyring"),
            ("/etc/ceph/admin.secret", "/etc/ceph/admin.secret"),
            ("/var/lib/ceph/bootstrap-osd/ceph.keyring", "/var/lib/ceph/bootstrap-osd/ceph.keyring"),
        ] {
            if std::path::Path::new(src).exists() {
                let _ = tokio::process::Command::new("scp")
                    .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "StrictHostKeyChecking=accept-new", src, &format!("root@{host}:{dst}")])
                    .status()
                    .await;
            }
        }
        let _ = tokio::process::Command::new("ssh")
            .args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "StrictHostKeyChecking=accept-new", &format!("root@{host}"), "chmod 600 /etc/ceph/admin.secret /var/lib/ceph/bootstrap-osd/ceph.keyring 2>/dev/null || true; chown -R ceph:ceph /var/lib/ceph /etc/ceph 2>/dev/null || true"])
            .status()
            .await;
        synced += 1;
    }
    Ok(synced)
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
        "totem {{\n  version: 2\n  cluster_name: {}\n  transport: knet\n  crypto_cipher: aes256\n  crypto_hash: sha256\n}}\n\nnodelist {{\n",
        cluster.cluster_name
    );
    for (idx, n) in cluster.nodes.iter().enumerate() {
        let stripped = n
            .endpoint
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .split('/')
            .next()
            .unwrap_or("127.0.0.1");
        let addr = if let Some(v6) = stripped.strip_prefix('[') {
            v6.split(']').next().unwrap_or("127.0.0.1")
        } else {
            stripped.split(':').next().unwrap_or("127.0.0.1")
        };
        conf.push_str(&format!(
            "  node {{\n    ring0_addr: {addr}\n    name: {}\n    nodeid: {}\n  }}\n",
            n.name,
            idx + 1
        ));
    }
    if cluster.nodes.len() == 2 {
        conf.push_str("}\n\nquorum {\n  provider: corosync_votequorum\n  two_node: 1\n  wait_for_all: 1\n}\n");
    } else {
        conf.push_str("}\n\nquorum {\n  provider: corosync_votequorum\n}\n");
    }
    Ok(conf)
}

pub fn init_corosync() -> Result<String, String> {
    let conf = render_corosync_conf()?;
    let _ = fs::create_dir_all("/etc/corosync");
    if !std::path::Path::new("/etc/corosync/authkey").exists() {
        let _ = Command::new("corosync-keygen").arg("-l").status();
    }
    fs::write("/etc/corosync/corosync.conf", &conf)
        .map_err(|e| format!("Failed writing /etc/corosync/corosync.conf: {e}"))?;
    let _ = Command::new("systemctl").args(["enable", "corosync"]).status();
    let _ = Command::new("systemctl").args(["restart", "corosync"]).status();
    Ok(conf)
}

pub fn read_or_render_corosync_conf() -> serde_json::Value {
    let path = "/etc/corosync/corosync.conf";
    if let Ok(text) = fs::read_to_string(path) {
        return serde_json::json!({ "path": path, "exists": true, "conf": text });
    }
    match render_corosync_conf() {
        Ok(preview) => serde_json::json!({ "path": path, "exists": false, "conf": preview }),
        Err(e) => serde_json::json!({ "path": path, "exists": false, "conf": "", "message": e }),
    }
}

pub fn ceph_crush_and_logs() -> serde_json::Value {
    let installed = Command::new("which")
        .arg("ceph")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !installed {
        return serde_json::json!({
            "installed": false,
            "crush": "",
            "logs": "",
            "message": "Ceph CLI not installed on host"
        });
    }
    let crush = Command::new("ceph")
        .args(["osd", "tree"])
        .output()
        .map(|o| {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if s.is_empty() { String::from_utf8_lossy(&o.stderr).trim().to_string() } else { s }
        })
        .unwrap_or_default();
    let logs = Command::new("ceph")
        .args(["log", "last", "30"])
        .output()
        .map(|o| {
            let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if s.is_empty() { String::from_utf8_lossy(&o.stderr).trim().to_string() } else { s }
        })
        .unwrap_or_default();
    serde_json::json!({ "installed": true, "crush": crush, "logs": logs, "message": "ok" })
}

// --- External Auth Realms (LDAP / AD / OIDC) ---

pub fn list_realms() -> Vec<AuthRealm> {
    fs::read_to_string(REALMS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_realms(list: &[AuthRealm]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(std::path::Path::new(REALMS_FILE), &json)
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
    let ca_cert_path = crate::auth::validate_ca_cert_path(req.ca_cert_path.as_deref().unwrap_or(""))?;
    let item = AuthRealm {
        name,
        kind,
        endpoint,
        base_dn_or_client: req.base_dn_or_client.trim().to_string(),
        client_secret: req.client_secret.unwrap_or_default().trim().to_string(),
        default_role: req.default_role.unwrap_or_else(|| "PVEAuditor".into()),
        tls_verify: req.tls_verify.unwrap_or(!ca_cert_path.is_empty()),
        ca_cert_path,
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

pub fn save_acme_config(mut cfg: AcmeConfig) -> Result<AcmeConfig, String> {
    let domain = cfg.domain.trim();
    if !domain.is_empty()
        && !domain
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*'))
    {
        return Err("Invalid domain name".into());
    }
    cfg.challenge_type = if cfg.challenge_type.trim() == "dns-01" {
        "dns-01".into()
    } else {
        "http-01".into()
    };
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(std::path::Path::new(ACME_FILE), &json)?;
    Ok(cfg)
}

pub async fn renew_acme_cert() -> Result<String, String> {
    let cfg = get_acme_config();
    let domain = cfg.domain.trim();
    let email = cfg.email.trim();
    if domain.is_empty() || email.is_empty() || !email.contains('@') || email.starts_with('-') || domain.starts_with('-') {
        return Err("Configure valid ACME domain and email first".into());
    }
    let mut args: Vec<String> = vec![
        "certonly".into(),
        "--non-interactive".into(),
        "--agree-tos".into(),
        "-m".into(),
        email.into(),
        "-d".into(),
        domain.into(),
    ];
    if cfg.challenge_type == "dns-01" {
        let cred_file = "/etc/cero-ve/acme-dns.ini";
        match cfg.dns_provider.trim().to_lowercase().as_str() {
            "cloudflare" => {
                crate::auth::write_secret_file(std::path::Path::new(cred_file), &format!("dns_cloudflare_api_token = {}\n", cfg.dns_api_token.trim()))?;
                args.extend([
                    "--dns-cloudflare".to_string(),
                    "--dns-cloudflare-credentials".to_string(),
                    cred_file.to_string(),
                ]);
            }
            "digitalocean" => {
                crate::auth::write_secret_file(std::path::Path::new(cred_file), &format!("dns_digitalocean_token = {}\n", cfg.dns_api_token.trim()))?;
                args.extend([
                    "--dns-digitalocean".to_string(),
                    "--dns-digitalocean-credentials".to_string(),
                    cred_file.to_string(),
                ]);
            }
            "route53" => {
                args.push("--dns-route53".into());
            }
            "rfc2136" => {
                crate::auth::write_secret_file(std::path::Path::new(cred_file), &format!("{}\n", cfg.dns_api_token.trim()))?;
                args.extend([
                    "--dns-rfc2136".to_string(),
                    "--dns-rfc2136-credentials".to_string(),
                    cred_file.to_string(),
                ]);
            }
            other => {
                return Err(format!("Unsupported DNS-01 provider '{other}' (use cloudflare, digitalocean, route53, or rfc2136)"));
            }
        }
    } else {
        args.push("--standalone".into());
    }
    let out = tokio::process::Command::new("certbot")
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("certbot not installed or failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let cert_dir = cfg.domain.trim().trim_start_matches("*.");
    let live = format!("/etc/letsencrypt/live/{cert_dir}");
    let _ = fs::create_dir_all("/etc/cero-ve/tls");
    fs::copy(format!("{live}/fullchain.pem"), "/etc/cero-ve/tls/cert.pem")
        .map_err(|e| format!("copy cert failed: {e}"))?;
    fs::copy(format!("{live}/privkey.pem"), "/etc/cero-ve/tls/key.pem")
        .map_err(|e| format!("copy key failed: {e}"))?;
    let _ = Command::new("chown")
        .args(["-R", "cero:cero", "/etc/cero-ve/tls"])
        .status();
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let _ = tokio::process::Command::new("systemctl")
            .args(["restart", "--no-block", "cero-proxy"])
            .status()
            .await;
    });
    Ok(format!("ACME ({}) certificate renewed for {}", cfg.challenge_type, cfg.domain))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ceph_osd_and_pool_ops() {
        assert!(validate_ceph_osd_action("out", None).is_ok());
        assert!(validate_ceph_osd_action("reweight", Some(1.5)).is_ok());
        assert!(validate_ceph_osd_action("reweight", Some(-0.1)).is_err());
        assert!(validate_ceph_osd_action("reweight", None).is_err());
        assert!(validate_ceph_osd_action("format", None).is_err());
        assert!(validate_ceph_pool_update(&UpdateCephPoolRequest { size: Some(3), min_size: Some(2), pg_num: Some(64) }).is_ok());
        assert!(validate_ceph_pool_update(&UpdateCephPoolRequest { size: Some(2), min_size: Some(3), pg_num: None }).is_err());
        assert!(validate_ceph_pool_update(&UpdateCephPoolRequest { size: None, min_size: None, pg_num: None }).is_err());
    }

    #[test]
    fn picks_ceph_mon_ip_by_subnet() {
        let ips = vec!["10.0.2.16".into(), "192.168.56.11".into()];
        assert_eq!(pick_ceph_mon_ip(&ips, "192.168.56.0/24"), "192.168.56.11");
        assert_eq!(pick_ceph_mon_ip(&ips, ""), "10.0.2.16");
        assert_eq!(pick_ceph_mon_ip(&["127.0.0.1".into()], ""), "127.0.0.1");
    }
}
