use serde::{Deserialize, Serialize};
use std::fs;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kvm::sanitize_tag;

const SDN_FILE: &str = "/etc/cero-ve/sdn.json";
const REPLICATION_FILE: &str = "/etc/cero-ve/replication.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SdnVnet {
    pub name: String,
    pub zone: String,
    pub vni: u32,
    pub peers: String,
    #[serde(default)]
    pub cidr: String,
}

#[derive(Debug, Deserialize)]
pub struct AddVnetRequest {
    pub name: String,
    pub zone: Option<String>,
    pub vni: u32,
    pub peers: Option<String>,
    pub cidr: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReplicationJob {
    pub id: u64,
    pub dataset: String,
    pub target_host: String,
    pub target_dataset: String,
    pub interval_mins: u64,
    pub enabled: bool,
    pub last_run: u64,
    #[serde(default)]
    pub last_status: String,
}

#[derive(Debug, Deserialize)]
pub struct AddReplicationRequest {
    pub dataset: String,
    pub target_host: String,
    pub target_dataset: String,
    pub interval_mins: u64,
}

pub fn list_vnets() -> Vec<SdnVnet> {
    fs::read_to_string(SDN_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_vnets(list: &[SdnVnet]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(SDN_FILE, json).map_err(|e| e.to_string())
}

pub fn add_vnet(req: AddVnetRequest) -> Result<SdnVnet, String> {
    let name = sanitize_tag(&req.name)?;
    if req.vni == 0 || req.vni > 16_777_215 {
        return Err("VXLAN VNI must be between 1 and 16777215".into());
    }
    let mut list = list_vnets();
    if list.iter().any(|v| v.name == name) {
        return Err(format!("VNet '{name}' already exists"));
    }
    let item = SdnVnet {
        name,
        zone: req
            .zone
            .filter(|z| !z.trim().is_empty())
            .unwrap_or_else(|| "vxlan-zone".into()),
        vni: req.vni,
        peers: req.peers.unwrap_or_default().trim().to_string(),
        cidr: req.cidr.unwrap_or_default().trim().to_string(),
    };
    list.push(item.clone());
    save_vnets(&list)?;
    Ok(item)
}

pub fn delete_vnet(name: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let mut list = list_vnets();
    if let Some(v) = list.iter().find(|x| x.name == clean) {
        let _ = Command::new("ip").args(["link", "del", &v.name]).status();
        let _ = Command::new("ip")
            .args(["link", "del", &format!("vxlan{}", v.vni)])
            .status();
    }
    list.retain(|x| x.name != clean);
    save_vnets(&list)
}

pub fn apply_sdn() -> Result<(), String> {
    for v in list_vnets() {
        let vx = format!("vxlan{}", v.vni);
        let _ = Command::new("ip").args(["link", "add", &v.name, "type", "bridge"]).status();
        let _ = Command::new("ip")
            .args(["link", "add", &vx, "type", "vxlan", "id", &v.vni.to_string(), "dstport", "4789"])
            .status();
        let _ = Command::new("ip").args(["link", "set", &vx, "master", &v.name]).status();
        let _ = Command::new("ip").args(["link", "set", &vx, "up"]).status();
        let _ = Command::new("ip").args(["link", "set", &v.name, "up"]).status();
        if !v.cidr.is_empty() {
            let _ = Command::new("ip").args(["addr", "replace", &v.cidr, "dev", &v.name]).status();
        }
        for peer in v.peers.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            let _ = Command::new("bridge")
                .args(["fdb", "append", "00:00:00:00:00:00", "dev", &vx, "dst", peer])
                .status();
        }
    }
    Ok(())
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn list_replication_jobs() -> Vec<ReplicationJob> {
    fs::read_to_string(REPLICATION_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_replication_jobs(list: &[ReplicationJob]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(REPLICATION_FILE, json).map_err(|e| e.to_string())
}

fn valid_dataset(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
}

pub fn add_replication_job(req: AddReplicationRequest) -> Result<ReplicationJob, String> {
    if !valid_dataset(req.dataset.trim()) || !valid_dataset(req.target_dataset.trim()) {
        return Err("Invalid ZFS dataset name".into());
    }
    let host = req.target_host.trim().to_string();
    if host.is_empty() || !host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '@')) {
        return Err("Invalid target host".into());
    }
    let mut list = list_replication_jobs();
    let id = list.iter().map(|r| r.id).max().unwrap_or(0) + 1;
    let job = ReplicationJob {
        id,
        dataset: req.dataset.trim().to_string(),
        target_host: host,
        target_dataset: req.target_dataset.trim().to_string(),
        interval_mins: req.interval_mins.clamp(5, 10080),
        enabled: true,
        last_run: 0,
        last_status: "pending".into(),
    };
    list.push(job.clone());
    save_replication_jobs(&list)?;
    Ok(job)
}

pub fn delete_replication_job(id: u64) -> Result<(), String> {
    let mut list = list_replication_jobs();
    list.retain(|j| j.id != id);
    save_replication_jobs(&list)
}

pub async fn run_due_replications() {
    let mut list = list_replication_jobs();
    let now = now_secs();
    let mut changed = false;
    for job in &mut list {
        if !job.enabled || now.saturating_sub(job.last_run) < job.interval_mins.saturating_mul(60) {
            continue;
        }
        let snap = format!("{}@cero-rep-{now}", job.dataset);
        let snap_ok = tokio::process::Command::new("zfs")
            .args(["snapshot", &snap])
            .status()
            .await
            .map(|s| s.success())
            .unwrap_or(false);
        if snap_ok {
            let cmd = format!(
                "zfs send '{}' | ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new '{}' zfs recv -F '{}'",
                snap, job.target_host, job.target_dataset
            );
            let ok = tokio::process::Command::new("sh")
                .args(["-c", &cmd])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            job.last_status = if ok { "ok".into() } else { "error".into() };
        } else {
            job.last_status = "zfs-not-available".into();
        }
        job.last_run = now;
        changed = true;
    }
    if changed {
        let _ = save_replication_jobs(&list);
    }
}
