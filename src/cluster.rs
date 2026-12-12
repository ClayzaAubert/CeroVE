use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kvm::{ensure_dirs, list_vms, sanitize_tag, start_vm, DATA_ROOT};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClusterNode {
    pub name: String,
    pub endpoint: String,
    pub role: String,
    pub status: String,
    pub added_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClusterState {
    pub cluster_name: String,
    pub join_token: String,
    pub nodes: Vec<ClusterNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaResource {
    pub vmid: u32,
    pub desired_state: String,
    pub max_restart: u32,
    pub enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateClusterRequest {
    pub cluster_name: String,
}

#[derive(Debug, Deserialize)]
pub struct JoinNodeRequest {
    pub name: String,
    pub endpoint: String,
    pub token: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertHaRequest {
    pub vmid: u32,
    pub desired_state: String,
    pub max_restart: Option<u32>,
    pub enabled: Option<bool>,
}

fn cluster_path() -> PathBuf {
    Path::new(DATA_ROOT).join("cluster.json")
}

fn ha_path() -> PathBuf {
    Path::new(DATA_ROOT).join("ha.json")
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn load_cluster() -> Option<ClusterState> {
    let raw = fs::read_to_string(cluster_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn create_cluster(req: CreateClusterRequest) -> Result<ClusterState, String> {
    ensure_dirs()?;
    let name = sanitize_tag(&req.cluster_name)?;
    let now = now_secs();
    let token = format!("cero-join-{now:x}-{:x}", std::process::id());
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());

    let state = ClusterState {
        cluster_name: name,
        join_token: token,
        nodes: vec![ClusterNode {
            name: local_host,
            endpoint: "http://127.0.0.1:8006".into(),
            role: "primary".into(),
            status: "online".into(),
            added_at: now,
        }],
    };
    let json = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(cluster_path(), json).map_err(|e| e.to_string())?;
    Ok(state)
}

pub fn add_cluster_node(req: JoinNodeRequest) -> Result<ClusterState, String> {
    ensure_dirs()?;
    let mut state = load_cluster().ok_or_else(|| "Create a cluster first".to_string())?;
    let node_name = sanitize_tag(&req.name)?;
    let endpoint = req.endpoint.trim().trim_end_matches('/').to_string();
    if !endpoint.starts_with("http://") && !endpoint.starts_with("https://") {
        return Err("Node endpoint must start with http:// or https://".into());
    }
    if state.nodes.iter().any(|n| n.name == node_name) {
        return Err(format!("Node '{node_name}' is already in the cluster"));
    }
    state.nodes.push(ClusterNode {
        name: node_name,
        endpoint,
        role: "member".into(),
        status: "joined".into(),
        added_at: now_secs(),
    });
    let json = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(cluster_path(), json).map_err(|e| e.to_string())?;
    Ok(state)
}

pub fn remove_cluster_node(name: &str) -> Result<ClusterState, String> {
    let mut state = load_cluster().ok_or_else(|| "No cluster configured".to_string())?;
    state.nodes.retain(|n| n.name != name || n.role == "primary");
    let json = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    fs::write(cluster_path(), json).map_err(|e| e.to_string())?;
    Ok(state)
}

pub fn list_ha_resources() -> Vec<HaResource> {
    fs::read_to_string(ha_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn upsert_ha_resource(req: UpsertHaRequest) -> Result<Vec<HaResource>, String> {
    ensure_dirs()?;
    let mut list = list_ha_resources();
    let entry = HaResource {
        vmid: req.vmid,
        desired_state: if req.desired_state == "stopped" {
            "stopped".into()
        } else {
            "started".into()
        },
        max_restart: req.max_restart.unwrap_or(3).min(10),
        enabled: req.enabled.unwrap_or(true),
    };
    if let Some(existing) = list.iter_mut().find(|r| r.vmid == req.vmid) {
        *existing = entry;
    } else {
        list.push(entry);
    }
    let json = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    fs::write(ha_path(), json).map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_ha_resource(vmid: u32) -> Result<Vec<HaResource>, String> {
    let mut list = list_ha_resources();
    list.retain(|r| r.vmid != vmid);
    let json = serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?;
    fs::write(ha_path(), json).map_err(|e| e.to_string())?;
    Ok(list)
}

/// Background HA watchdog: auto-restarts any HA-managed VM whose desired_state is "started".
pub async fn run_ha_watchdog() {
    let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
    loop {
        interval.tick().await;
        let ha_list = list_ha_resources();
        if ha_list.is_empty() {
            continue;
        }
        let Ok(vms) = list_vms() else { continue };
        for ha in ha_list.iter().filter(|h| h.enabled && h.desired_state == "started") {
            if let Some(vm) = vms.iter().find(|v| v.config.id == ha.vmid) {
                if vm.status == "stopped" {
                    let _ = start_vm(ha.vmid);
                }
            }
        }
    }
}
