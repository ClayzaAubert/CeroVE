use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::kvm::{
    ensure_dirs, list_vms, sanitize_tag, start_vm, vm_config_path, DATA_ROOT,
};
use tokio::io::AsyncWriteExt;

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
    #[serde(default = "default_vm_kind")]
    pub resource_type: String, // "vm" | "ct"
    #[serde(default)]
    pub ct_name: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub owner_node: String,
    pub desired_state: String,
    pub max_restart: u32,
    #[serde(default = "default_one")]
    pub max_relocate: u32,
    pub enabled: bool,
}

fn default_vm_kind() -> String {
    "vm".into()
}

fn default_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaGroup {
    pub name: String,
    pub nodes: Vec<String>,
    #[serde(default)]
    pub restricted: bool,
    #[serde(default)]
    pub nofailback: bool,
    #[serde(default)]
    pub priorities: std::collections::HashMap<String, i32>,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Deserialize)]
pub struct UpsertHaGroupRequest {
    pub name: String,
    pub nodes: Vec<String>,
    pub restricted: Option<bool>,
    pub nofailback: Option<bool>,
    pub priorities: Option<std::collections::HashMap<String, i32>>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaAffinityRule {
    pub name: String,
    #[serde(default = "default_affinity_kind")]
    pub kind: String, // "positive" | "negative"
    #[serde(default)]
    pub resources: Vec<String>, // e.g. ["vm:100", "ct:101"]
    #[serde(default)]
    pub comment: String,
}

fn default_affinity_kind() -> String {
    "negative".into()
}

#[derive(Debug, Deserialize)]
pub struct UpsertHaAffinityRequest {
    pub name: String,
    pub kind: String,
    pub resources: Vec<String>,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HaWatchdogConfig {
    #[serde(default)]
    pub softdog_enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateClusterRequest {
    pub cluster_name: String,
    #[serde(default)]
    pub endpoint: Option<String>,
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
    pub resource_type: Option<String>,
    pub ct_name: Option<String>,
    pub group: Option<String>,
    pub owner_node: Option<String>,
    pub desired_state: String,
    pub max_restart: Option<u32>,
    pub max_relocate: Option<u32>,
    pub enabled: Option<bool>,
}

const HA_MAINTENANCE_FILE: &str = "/etc/cero-ve/ha-maintenance.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct HaMaintenanceState {
    #[serde(default)]
    pub maintenance_nodes: Vec<String>,
}

pub fn get_ha_maintenance() -> HaMaintenanceState {
    fs::read_to_string(HA_MAINTENANCE_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn set_ha_maintenance(node: &str, enabled: bool) -> Result<HaMaintenanceState, String> {
    let clean = sanitize_tag(node)?;
    let mut st = get_ha_maintenance();
    st.maintenance_nodes.retain(|n| n != &clean);
    if enabled {
        st.maintenance_nodes.push(clean);
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(HA_MAINTENANCE_FILE, serde_json::to_string_pretty(&st).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(st)
}

pub async fn evacuate_node_ha_guests(node: &str) -> Vec<String> {
    let mut log = Vec::new();
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    if node != local_host {
        return log;
    }
    let Some(cl) = load_cluster() else { return log };
    let maint = get_ha_maintenance();
    let mut target_peer: Option<String> = None;
    for peer in &cl.nodes {
        if peer.name == local_host || maint.maintenance_nodes.contains(&peer.name) {
            continue;
        }
        if peer_http_get(&peer.endpoint, "/api/v1/health", None, None, None).await.is_some() {
            target_peer = Some(peer.name.clone());
            break;
        }
    }
    let Some(dst) = target_peer else {
        return log;
    };
    let ha_list = list_ha_resources();
    let vms = list_vms().unwrap_or_default();
    let cts = crate::lxc::list_containers().unwrap_or_default();
    for ha in ha_list.into_iter().filter(|h| h.enabled && h.desired_state == "started") {
        if ha.resource_type == "vm" {
            if vms.iter().any(|v| v.config.id == ha.vmid && v.status == "running") {
                match migrate_vm_to_peer(ha.vmid, &dst, true).await {
                    Ok(m) => log.push(format!("Evacuated VM {}: {m}", ha.vmid)),
                    Err(e) => log.push(format!("VM {} evacuate failed: {e}", ha.vmid)),
                }
            }
        } else if ha.resource_type == "ct" && !ha.ct_name.is_empty() {
            if cts.iter().any(|c| c.name == ha.ct_name && c.state == "running") {
                match migrate_ct_to_peer(&ha.ct_name, &dst, true).await {
                    Ok(m) => log.push(format!("Evacuated CT {}: {m}", ha.ct_name)),
                    Err(e) => log.push(format!("CT {} evacuate failed: {e}", ha.ct_name)),
                }
            }
        }
    }
    log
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

fn save_cluster(state: &ClusterState) -> Result<(), String> {
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(&cluster_path(), &json)
}

pub fn curl_cfg_header(name: &str, value: &str) -> Option<String> {
    if value.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return None;
    }
    let escaped = value.replace('\\', "\\\\").replace('"', "\\\"");
    Some(format!("header = \"{name}: {escaped}\"\n"))
}

pub fn validate_peer_proxy_path(path: &str) -> Result<(), String> {
    if !path.starts_with("/api/v1/")
        || path.contains("..")
        || path.contains('\\')
        || !path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.' | '?' | '=' | '&' | ':' | '%' | '@' | '+'))
    {
        return Err("Invalid peer proxy path".into());
    }
    let bytes = path.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len()
                || !bytes[i + 1].is_ascii_hexdigit()
                || !bytes[i + 2].is_ascii_hexdigit()
            {
                return Err("Invalid percent encoding in peer proxy path".into());
            }
            let hex = &path[i + 1..i + 3];
            if matches!(hex.to_ascii_lowercase().as_str(), "2e" | "2f" | "5c" | "00") {
                return Err("Disallowed encoded sequence in peer proxy path".into());
            }
            i += 3;
            continue;
        }
        i += 1;
    }
    Ok(())
}

pub fn is_loopback_host(host: &str) -> bool {
    let h = host.trim();
    h.is_empty() || h.eq_ignore_ascii_case("localhost") || h == "::1" || h.starts_with("127.")
}

fn pick_preferred_cluster_ip(local_ips: &[String], peer_hosts: &[String]) -> Option<String> {
    let cands: Vec<&String> = local_ips.iter().filter(|ip| !is_loopback_host(ip)).collect();
    for ph in peer_hosts {
        let parts: Vec<&str> = ph.split('.').collect();
        if parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok()) {
            let prefix = format!("{}.{}.{}.", parts[0], parts[1], parts[2]);
            if let Some(m) = cands.iter().find(|ip| ip.starts_with(&prefix)) {
                return Some((*m).clone());
            }
        }
    }
    if let Some(lan) = cands.iter().find(|ip| !ip.starts_with("10.0.2.") && !ip.starts_with("10.0.3.") && !ip.starts_with("169.254.")) {
        return Some((*lan).clone());
    }
    cands.first().map(|ip| (*ip).clone())
}

fn list_local_global_ipv4s() -> Vec<String> {
    #[cfg(unix)]
    {
        if let Ok(out) = std::process::Command::new("ip").args(["-4", "-o", "addr", "show", "scope", "global"]).output() {
            let mut ips = Vec::new();
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let cols: Vec<&str> = line.split_whitespace().collect();
                if let Some(pos) = cols.iter().position(|c| *c == "inet") {
                    if let Some(cidr) = cols.get(pos + 1) {
                        if let Some(ip) = cidr.split('/').next() {
                            if !ip.is_empty() {
                                ips.push(ip.to_string());
                            }
                        }
                    }
                }
            }
            return ips;
        }
    }
    Vec::new()
}

fn detect_primary_endpoint(requested: Option<&str>, peer_hosts: &[String]) -> String {
    if let Some(raw) = requested {
        let clean = raw.trim().trim_end_matches('/');
        if (clean.starts_with("http://") || clean.starts_with("https://")) && !is_loopback_host(&extract_host(clean)) {
            return clean.to_string();
        }
    }
    if let Some(ip) = pick_preferred_cluster_ip(&list_local_global_ipv4s(), peer_hosts) {
        return format!("https://{ip}:8006");
    }
    "https://127.0.0.1:8006".into()
}

fn evaluate_cluster_quorum(
    total_nodes: usize,
    reachable_peers: usize,
    corosync_installed: bool,
    corosync_quorate: bool,
) -> bool {
    if total_nodes <= 1 {
        return true;
    }
    if corosync_installed {
        return corosync_quorate;
    }
    // Majority peer-heartbeat fallback when Corosync package is not installed
    (reachable_peers + 1) * 2 > total_nodes
}

pub fn unregister_cluster_guest_id(id: u32) {
    let reg = Path::new(DATA_ROOT).join("cluster-guests.json");
    if let Ok(raw) = fs::read_to_string(&reg) {
        if let Ok(mut ids) = serde_json::from_str::<Vec<u32>>(&raw) {
            let prev = ids.len();
            ids.retain(|x| *x != id);
            if ids.len() != prev {
                let _ = fs::write(&reg, serde_json::to_string(&ids).unwrap_or_default());
            }
        }
    }
    let by_node = Path::new(DATA_ROOT).join("cluster-guests-by-node.json");
    if let Ok(raw) = fs::read_to_string(&by_node) {
        if let Ok(mut map) = serde_json::from_str::<std::collections::HashMap<String, Vec<u32>>>(&raw) {
            let mut changed = false;
            for list in map.values_mut() {
                let prev = list.len();
                list.retain(|x| *x != id);
                if list.len() != prev {
                    changed = true;
                }
            }
            if changed {
                let _ = fs::write(&by_node, serde_json::to_string(&map).unwrap_or_default());
            }
        }
    }
}

pub fn create_cluster(req: CreateClusterRequest) -> Result<ClusterState, String> {
    ensure_dirs()?;
    let name = sanitize_tag(&req.cluster_name)?;
    let now = now_secs();
    let token = format!("cero-join-{}", crate::auth::random_hex(24));
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let primary_endpoint = detect_primary_endpoint(req.endpoint.as_deref(), &[]);

    let state = ClusterState {
        cluster_name: name,
        join_token: token,
        nodes: vec![ClusterNode {
            name: local_host,
            endpoint: primary_endpoint,
            role: "primary".into(),
            status: "online".into(),
            added_at: now,
        }],
    };
    save_cluster(&state)?;
    Ok(state)
}

pub fn add_cluster_node(req: JoinNodeRequest) -> Result<ClusterState, String> {
    ensure_dirs()?;
    let mut state = load_cluster().ok_or_else(|| "Create a cluster first".to_string())?;
    let provided_tok = req.token.as_deref().map(str::trim).unwrap_or("");
    if !state.join_token.is_empty() && !crate::auth::constant_time_eq(provided_tok, &state.join_token) {
        return Err("Invalid cluster join token".into());
    }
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
    save_cluster(&state)?;
    Ok(state)
}

pub fn remove_cluster_node(name: &str) -> Result<ClusterState, String> {
    let mut state = load_cluster().ok_or_else(|| "No cluster configured".to_string())?;
    state.nodes.retain(|n| n.name != name || n.role == "primary");
    save_cluster(&state)?;
    Ok(state)
}

pub fn list_ha_resources() -> Vec<HaResource> {
    fs::read_to_string(ha_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn ha_groups_path() -> PathBuf {
    Path::new(DATA_ROOT).join("ha-groups.json")
}

pub fn list_ha_groups() -> Vec<HaGroup> {
    fs::read_to_string(ha_groups_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_ha_group(req: UpsertHaGroupRequest) -> Result<Vec<HaGroup>, String> {
    ensure_dirs()?;
    let name = sanitize_tag(&req.name)?;
    let mut list = list_ha_groups();
    list.retain(|g| g.name != name);
    list.push(HaGroup {
        name,
        nodes: req.nodes.into_iter().filter_map(|n| sanitize_tag(&n).ok()).collect(),
        restricted: req.restricted.unwrap_or(false),
        nofailback: req.nofailback.unwrap_or(false),
        priorities: req.priorities.unwrap_or_default(),
        comment: req.comment.unwrap_or_default(),
    });
    fs::write(ha_groups_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_ha_group(name: &str) -> Result<Vec<HaGroup>, String> {
    let mut list = list_ha_groups();
    list.retain(|g| g.name != name);
    fs::write(ha_groups_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

fn ha_affinity_path() -> PathBuf {
    Path::new(DATA_ROOT).join("ha-affinity.json")
}

pub fn list_ha_affinity() -> Vec<HaAffinityRule> {
    fs::read_to_string(ha_affinity_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_ha_affinity(req: UpsertHaAffinityRequest) -> Result<Vec<HaAffinityRule>, String> {
    ensure_dirs()?;
    let name = sanitize_tag(&req.name)?;
    let kind = match req.kind.trim().to_lowercase().as_str() {
        "positive" => "positive".into(),
        "negative" => "negative".into(),
        _ => return Err("Affinity rule kind must be 'positive' or 'negative'".into()),
    };
    let resources: Vec<String> = req
        .resources
        .into_iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_'))
        })
        .collect();
    if resources.len() < 2 {
        return Err("Affinity rule needs at least 2 resources (e.g. vm:100, ct:101)".into());
    }
    let mut list = list_ha_affinity();
    list.retain(|r| r.name != name);
    list.push(HaAffinityRule {
        name,
        kind,
        resources,
        comment: req.comment.unwrap_or_default(),
    });
    fs::write(
        ha_affinity_path(),
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_ha_affinity(name: &str) -> Result<Vec<HaAffinityRule>, String> {
    let mut list = list_ha_affinity();
    list.retain(|r| r.name != name);
    fs::write(
        ha_affinity_path(),
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

fn load_watchdog_cfg() -> HaWatchdogConfig {
    fs::read_to_string("/etc/cero-ve/ha-watchdog.json")
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn get_watchdog_cfg() -> HaWatchdogConfig {
    load_watchdog_cfg()
}

pub fn save_watchdog_cfg(cfg: HaWatchdogConfig) -> Result<HaWatchdogConfig, String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    crate::auth::write_secret_file(Path::new("/etc/cero-ve/ha-watchdog.json"), &json)?;
    let _ = fs::create_dir_all("/etc/modules-load.d");
    if cfg.softdog_enabled {
        let _ = fs::write("/etc/modules-load.d/cero-softdog.conf", "softdog\n");
        let _ = std::process::Command::new("modprobe")
            .args(["softdog", "soft_margin=30"])
            .status();
    } else {
        let _ = fs::remove_file("/etc/modules-load.d/cero-softdog.conf");
    }
    Ok(cfg)
}

async fn push_ha_state_to_alive_peers(peers: &[ClusterNode], local_host: &str, fenced_peers: &[String]) {
    let hp = ha_path();
    if !hp.exists() {
        return;
    }
    for peer in peers {
        if peer.name == local_host || fenced_peers.contains(&peer.name) {
            continue;
        }
        let host = extract_host(&peer.endpoint);
        if host.is_empty() || is_loopback_host(&host) {
            continue;
        }
        let _ = tokio::process::Command::new("scp")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &hp.to_string_lossy(),
                &format!("root@{host}:/var/lib/cero-ve/ha.json"),
            ])
            .status()
            .await;
    }
}

fn ha_config_cache_dir() -> PathBuf {
    Path::new(DATA_ROOT).join("ha-configs")
}

pub fn upsert_ha_resource(req: UpsertHaRequest) -> Result<Vec<HaResource>, String> {
    ensure_dirs()?;
    let mut list = list_ha_resources();
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let rtype = if req.resource_type.as_deref() == Some("ct") { "ct" } else { "vm" };
    let desired_state = match req.desired_state.trim().to_lowercase().as_str() {
        "stopped" => "stopped",
        "disabled" => "disabled",
        "ignored" => "ignored",
        _ => "started",
    }
    .to_string();
    let enabled = if desired_state == "disabled" || desired_state == "ignored" {
        false
    } else {
        req.enabled.unwrap_or(true)
    };
    let entry = HaResource {
        vmid: req.vmid,
        resource_type: rtype.into(),
        ct_name: req.ct_name.unwrap_or_default(),
        group: req.group.unwrap_or_default(),
        owner_node: req.owner_node.filter(|s| !s.trim().is_empty()).unwrap_or(local_host),
        desired_state,
        max_restart: req.max_restart.unwrap_or(3).min(10),
        max_relocate: req.max_relocate.unwrap_or(1).min(10),
        enabled,
    };
    if let Some(existing) = list.iter_mut().find(|r| r.vmid == req.vmid && r.resource_type == entry.resource_type) {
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

/// Background HA watchdog: checks cluster quorum, optionally pets /dev/watchdog (softdog),
/// enforces HA Groups + PVE 9 Affinity Rules + CRS load-aware peer selection,
/// auto-restarts local HA VMs & LXC CTs, and performs cross-node failover for dead peers.
pub async fn run_ha_watchdog() {
    use std::io::Write;
    let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
    let mut dead_streaks: std::collections::HashMap<String, u8> = std::collections::HashMap::new();
    let mut restart_counts: std::collections::HashMap<(String, u32), u32> = std::collections::HashMap::new();
    let mut relocate_counts: std::collections::HashMap<(String, u32), u32> = std::collections::HashMap::new();
    let mut wdt_fd: Option<fs::File> = None;
    loop {
        interval.tick().await;
        let _ = tokio::task::spawn_blocking(crate::storage_pools::ensure_remote_pools_mounted).await;
        let ha_list = list_ha_resources();
        let local_host = fs::read_to_string("/etc/hostname")
            .map(|s| s.trim().to_string())
            .unwrap_or_else(|_| "cerove".into());

        let mut fenced_peers: Vec<String> = Vec::new();
        let mut peer_loads: Vec<(String, f64)> = Vec::new();
        let mut cluster_nodes: Vec<ClusterNode> = Vec::new();
        let mut cluster_token = String::new();
        let mut has_quorum = true;
        let local_tel = crate::telemetry::collect_telemetry();
        let local_mem_pct = if local_tel.mem_total_bytes > 0 {
            (local_tel.mem_used_bytes as f64 / local_tel.mem_total_bytes as f64) * 100.0
        } else {
            0.0
        };
        let local_load_score = local_tel.cpu_usage_pct as f64 + local_mem_pct;

        if let Some(mut cl) = load_cluster() {
            cluster_nodes = cl.nodes.clone();
            cluster_token = cl.join_token.clone();
            if cl.nodes.len() > 1 {
                let qs = crate::enterprise::quorum_status();
                let ctok = cl.join_token.clone();
                let mut reachable_peers = 0usize;
                for peer in &cl.nodes {
                    if peer.name == local_host || is_loopback_host(&extract_host(&peer.endpoint)) {
                        continue;
                    }
                    let alive_tel = peer_http_get(&peer.endpoint, "/api/v1/node/telemetry", None, None, Some(&ctok)).await;
                    let alive = alive_tel.is_some()
                        || peer_http_get(&peer.endpoint, "/api/v1/health", None, None, None).await.is_some();
                    if alive {
                        reachable_peers += 1;
                        dead_streaks.insert(peer.name.clone(), 0);
                        let p_cpu = alive_tel
                            .as_ref()
                            .and_then(|v| v.get("telemetry"))
                            .and_then(|d| d.get("cpu_usage_pct"))
                            .and_then(|x| x.as_f64())
                            .unwrap_or(50.0);
                        let p_mem_u = alive_tel
                            .as_ref()
                            .and_then(|v| v.get("telemetry"))
                            .and_then(|d| d.get("mem_used_bytes"))
                            .and_then(|x| x.as_f64())
                            .unwrap_or(0.0);
                        let p_mem_t = alive_tel
                            .as_ref()
                            .and_then(|v| v.get("telemetry"))
                            .and_then(|d| d.get("mem_total_bytes"))
                            .and_then(|x| x.as_f64())
                            .unwrap_or(1.0);
                        let score = p_cpu + (p_mem_u / p_mem_t.max(1.0)) * 100.0;
                        peer_loads.push((peer.name.clone(), score));
                    } else {
                        let cnt = dead_streaks.entry(peer.name.clone()).or_insert(0);
                        *cnt = cnt.saturating_add(1);
                        if *cnt == 3 {
                            println!("HA watchdog: fenced dead peer {}", peer.name);
                        }
                        if *cnt >= 3 {
                            fenced_peers.push(peer.name.clone());
                        }
                    }
                }
                has_quorum = evaluate_cluster_quorum(
                    cl.nodes.len(),
                    reachable_peers,
                    qs.corosync_installed,
                    qs.quorate,
                );
                if has_quorum {
                    // Automatic primary promotion if primary is fenced and this node is first surviving member
                    if let Some(prim) = cl.nodes.iter().find(|n| n.role == "primary").map(|n| n.name.clone()) {
                        if fenced_peers.contains(&prim) {
                            if let Some(first_alive) = cl.nodes.iter().find(|n| !fenced_peers.contains(&n.name)).map(|n| n.name.clone()) {
                                if first_alive == local_host {
                                    for n in &mut cl.nodes {
                                        n.role = if n.name == local_host { "primary".into() } else { "member".into() };
                                    }
                                    let _ = save_cluster(&cl);
                                }
                            }
                        }
                    }
                }
            }
        }
        if has_quorum && load_watchdog_cfg().softdog_enabled && Path::new("/dev/watchdog").exists() {
            if wdt_fd.is_none() {
                wdt_fd = fs::OpenOptions::new().write(true).open("/dev/watchdog").ok();
            }
            if let Some(ref mut f) = wdt_fd {
                let _ = f.write_all(b"1");
            }
        }
        if !has_quorum || ha_list.is_empty() {
            continue;
        }

        let ha_maint = get_ha_maintenance();
        if ha_maint.maintenance_nodes.contains(&local_host) {
            continue;
        }
        let groups = list_ha_groups();
        let affinity_rules = list_ha_affinity();
        let vms = list_vms().unwrap_or_default();
        let cts = crate::lxc::list_containers().unwrap_or_default();
        let running_keys: Vec<String> = vms
            .iter()
            .filter(|v| v.status == "running")
            .map(|v| format!("vm:{}", v.config.id))
            .chain(
                cts.iter()
                    .filter(|c| c.state == "running")
                    .map(|c| format!("ct:{}", c.ctid)),
            )
            .collect();

        for ha in ha_list.iter().filter(|h| h.enabled && h.desired_state == "stopped") {
            let is_mine = ha.owner_node.is_empty() || ha.owner_node == local_host;
            if !is_mine {
                continue;
            }
            if ha.resource_type == "vm" {
                if vms.iter().any(|v| v.config.id == ha.vmid && v.status == "running") {
                    let _ = crate::kvm::stop_vm(ha.vmid, false);
                }
            } else if ha.resource_type == "ct" {
                let target_ct = if !ha.ct_name.is_empty() {
                    cts.iter().find(|c| c.name == ha.ct_name)
                } else {
                    cts.iter().find(|c| c.ctid == ha.vmid)
                };
                if let Some(ct) = target_ct.filter(|c| c.state == "running") {
                    let _ = crate::lxc::container_action(&ct.name, "stop");
                }
            }
        }

        for ha in ha_list.iter().filter(|h| h.enabled && h.desired_state == "started") {
            let group_ref = groups.iter().find(|g| g.name == ha.group);
            let group_allows = group_ref
                .map(|g| !g.restricted || g.nodes.contains(&local_host))
                .unwrap_or(true);
            if !group_allows {
                continue;
            }
            let res_key = format!("{}:{}", ha.resource_type, ha.vmid);
            let owner_in_maint = !ha.owner_node.is_empty() && ha_maint.maintenance_nodes.contains(&ha.owner_node);
            let owner_alive = !ha.owner_node.is_empty() && peer_loads.iter().any(|(p, _)| p == &ha.owner_node);
            if group_ref.map(|g| g.nofailback).unwrap_or(false) && !ha.owner_node.is_empty() && ha.owner_node != local_host && owner_alive && !owner_in_maint {
                continue;
            }
            let is_failover = !ha.owner_node.is_empty()
                && ha.owner_node != local_host
                && (fenced_peers.contains(&ha.owner_node) || owner_in_maint);
            if is_failover && !owner_in_maint && !load_watchdog_cfg().softdog_enabled {
                eprintln!(
                    "HA failover skipped for {}:{} (enable softdog watchdog or maintenance mode to avoid split-brain)",
                    ha.resource_type, ha.vmid
                );
                continue;
            }
            let is_mine = ha.owner_node.is_empty() || ha.owner_node == local_host || is_failover;
            if !is_mine {
                continue;
            }
            if is_failover && !peer_loads.is_empty() {
                // Respect HA Group per-node priorities during failover (higher wins).
                let local_prio = group_ref.and_then(|g| g.priorities.get(&local_host).copied()).unwrap_or(0);
                let higher_prio_alive = peer_loads.iter().any(|(pname, _)| {
                    if ha_maint.maintenance_nodes.contains(pname) {
                        return false;
                    }
                    let allowed = group_ref.map(|g| !g.restricted || g.nodes.contains(pname)).unwrap_or(true);
                    allowed && group_ref.and_then(|g| g.priorities.get(pname).copied()).unwrap_or(0) > local_prio
                });
                if higher_prio_alive {
                    continue;
                }
                // Enforce negative/positive affinity & CRS load score during failover
                let neg_conflict = affinity_rules.iter().any(|r| {
                    r.kind == "negative"
                        && r.resources.contains(&res_key)
                        && r.resources.iter().any(|other| other != &res_key && running_keys.contains(other))
                });
                let pos_bonus = affinity_rules.iter().any(|r| {
                    r.kind == "positive"
                        && r.resources.contains(&res_key)
                        && r.resources.iter().any(|other| other != &res_key && running_keys.contains(other))
                });
                if neg_conflict {
                    continue;
                }
                if !pos_bonus {
                    let better_peer_exists = peer_loads.iter().any(|(pname, pscore)| {
                        if ha_maint.maintenance_nodes.contains(pname) {
                            return false;
                        }
                        let same_or_higher = group_ref.and_then(|g| g.priorities.get(pname).copied()).unwrap_or(0) >= local_prio;
                        same_or_higher && (*pscore + 1.0 < local_load_score
                            || ((*pscore - local_load_score).abs() <= 1.0 && pname < &local_host))
                    });
                    if better_peer_exists {
                        continue;
                    }
                }
            }
            let rk = (ha.resource_type.clone(), ha.vmid);
            if ha.resource_type == "ct" {
                let target_ct = if !ha.ct_name.is_empty() {
                    cts.iter().find(|c| c.name == ha.ct_name)
                } else {
                    cts.iter().find(|c| c.ctid == ha.vmid)
                };
                if let Some(ct) = target_ct {
                    if ct.state == "running" {
                        restart_counts.remove(&rk);
                    } else {
                        let cnt = restart_counts.entry(rk.clone()).or_insert(0);
                        if *cnt < ha.max_restart.max(1) {
                            *cnt += 1;
                            if crate::lxc::container_action(&ct.name, "start").is_ok() {
                                if is_failover {
                                    let mut updated = list_ha_resources();
                                    if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "ct") {
                                        ent.owner_node = local_host.clone();
                                        let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                                    }
                                }
                                if crate::system::get_notification_config().notify_on_ha {
                                    let _ = crate::system::dispatch_notification(
                                        "HA Auto-Recovery",
                                        &format!("Started CT {} ({}) on {}", ct.name, ct.ctid, local_host),
                                    )
                                    .await;
                                }
                            }
                        }
                    }
                }
            } else if let Some(vm) = vms.iter().find(|v| v.config.id == ha.vmid) {
                if vm.status == "running" {
                    restart_counts.remove(&rk);
                } else if vm.status == "stopped" {
                    let cnt = restart_counts.entry(rk.clone()).or_insert(0);
                    if *cnt < ha.max_restart.max(1) {
                        *cnt += 1;
                        if start_vm(ha.vmid).is_ok() {
                            if is_failover {
                                println!(
                                    "HA failover: started VM {} ({}) on {} (from dead peer {})",
                                    vm.config.name, vm.config.id, local_host, ha.owner_node
                                );
                                let mut updated = list_ha_resources();
                                if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "vm") {
                                    ent.owner_node = local_host.clone();
                                    let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                                }
                                push_ha_state_to_alive_peers(&cluster_nodes, &local_host, &fenced_peers).await;
                            }
                            if crate::system::get_notification_config().notify_on_ha {
                                let _ = crate::system::dispatch_notification(
                                    "HA Auto-Recovery",
                                    &format!("Started VM {} ({}) on {}", vm.config.name, vm.config.id, local_host),
                                )
                                .await;
                            }
                        }
                    }
                }
            } else if is_failover && ha.resource_type == "vm" {
                // Split-brain check: verify no alive non-fenced peer already has this VM running
                let mut already_running_on: Option<String> = None;
                for peer in &cluster_nodes {
                    if peer.name == local_host || fenced_peers.contains(&peer.name) || is_loopback_host(&extract_host(&peer.endpoint)) {
                        continue;
                    }
                    if let Some(v) = peer_http_get(&peer.endpoint, "/api/v1/vms", None, None, Some(&cluster_token)).await {
                        let running_here = v
                            .get("data")
                            .and_then(|d| d.as_array())
                            .map(|arr| {
                                arr.iter().any(|item| {
                                    item.get("config").and_then(|c| c.get("id")).and_then(|x| x.as_u64()) == Some(ha.vmid as u64)
                                        && item.get("status").and_then(|s| s.as_str()) == Some("running")
                                })
                            })
                            .unwrap_or(false);
                        if running_here {
                            already_running_on = Some(peer.name.clone());
                            break;
                        }
                    }
                }
                if let Some(live_owner) = already_running_on {
                    let mut updated = list_ha_resources();
                    if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "vm") {
                        ent.owner_node = live_owner;
                        let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                    }
                    continue;
                }
                let shadow_cfg_path = ha_config_cache_dir().join(format!("vm-{}.json", ha.vmid));
                let Ok(raw_cfg) = fs::read_to_string(&shadow_cfg_path) else { continue };
                let Ok(shadow_vm) = serde_json::from_str::<crate::kvm::VmConfig>(&raw_cfg) else { continue };
                let disk_ok = if !shadow_vm.volume_uri.is_empty() {
                    shadow_vm.volume_uri.starts_with("rbd:") || Path::new(&shadow_vm.volume_uri).exists()
                } else {
                    crate::kvm::vm_disk_path_for(ha.vmid, &shadow_vm.storage).exists()
                };
                if !disk_ok {
                    continue;
                }
                let cnt = relocate_counts.entry(rk.clone()).or_insert(0);
                if *cnt < ha.max_relocate.max(1) {
                    *cnt += 1;
                    let _ = ensure_dirs();
                    let dst_cfg = vm_config_path(ha.vmid);
                    if fs::copy(&shadow_cfg_path, &dst_cfg).is_ok() {
                        let shadow_efi = ha_config_cache_dir().join(format!("vm-{}-efivars.qcow2", ha.vmid));
                        if shadow_efi.exists() {
                            let _ = fs::copy(&shadow_efi, crate::kvm::vm_efivars_path(ha.vmid));
                        }
                        match start_vm(ha.vmid) {
                            Ok(()) => {
                                println!(
                                    "HA failover: started VM {} ({}) on {} (from dead peer {})",
                                    shadow_vm.name, ha.vmid, local_host, ha.owner_node
                                );
                                let mut updated = list_ha_resources();
                                if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "vm") {
                                    ent.owner_node = local_host.clone();
                                    let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                                }
                                push_ha_state_to_alive_peers(&cluster_nodes, &local_host, &fenced_peers).await;
                                if crate::system::get_notification_config().notify_on_ha {
                                    let _ = crate::system::dispatch_notification(
                                        "HA Auto-Recovery",
                                        &format!("Failover started VM {} ({}) on {}", shadow_vm.name, ha.vmid, local_host),
                                    )
                                    .await;
                                }
                            }
                            Err(e) => {
                                eprintln!("HA failover: failed starting VM {} on {}: {}", ha.vmid, local_host, e);
                                let _ = fs::remove_file(&dst_cfg);
                            }
                        }
                    }
                }
            } else if is_failover && ha.resource_type == "ct" && !ha.ct_name.is_empty() {
                // Split-brain check: verify no alive non-fenced peer already has this CT running
                let mut ct_running_on: Option<String> = None;
                for peer in &cluster_nodes {
                    if peer.name == local_host || fenced_peers.contains(&peer.name) || is_loopback_host(&extract_host(&peer.endpoint)) {
                        continue;
                    }
                    if let Some(v) = peer_http_get(&peer.endpoint, "/api/v1/containers", None, None, Some(&cluster_token)).await {
                        let running_here = v
                            .get("data")
                            .and_then(|d| d.as_array())
                            .map(|arr| {
                                arr.iter().any(|item| {
                                    (item.get("ctid").and_then(|x| x.as_u64()) == Some(ha.vmid as u64)
                                        || item.get("name").and_then(|x| x.as_str()) == Some(ha.ct_name.as_str()))
                                        && item.get("state").and_then(|s| s.as_str()) == Some("running")
                                })
                            })
                            .unwrap_or(false);
                        if running_here {
                            ct_running_on = Some(peer.name.clone());
                            break;
                        }
                    }
                }
                if let Some(live_owner) = ct_running_on {
                    let mut updated = list_ha_resources();
                    if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "ct") {
                        ent.owner_node = live_owner;
                        let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                    }
                    continue;
                }
                let shadow_ct_cfg = ha_config_cache_dir().join(format!("ct-{}.conf", ha.vmid));
                let Ok(raw_ct_cfg) = fs::read_to_string(&shadow_ct_cfg) else { continue };
                let rootfs_line = raw_ct_cfg
                    .lines()
                    .find_map(|l| l.trim().strip_prefix("lxc.rootfs.path = "))
                    .map(str::trim)
                    .unwrap_or("");
                let rootfs_clean = rootfs_line.strip_prefix("loop:").unwrap_or(rootfs_line);
                if rootfs_clean.is_empty() || !crate::storage_pools::is_shared_volume_path(rootfs_clean) || !Path::new(rootfs_clean).exists() {
                    continue;
                }
                let cnt = relocate_counts.entry(rk.clone()).or_insert(0);
                if *cnt < ha.max_relocate.max(1) {
                    *cnt += 1;
                    let ct_dir = Path::new("/var/lib/lxc").join(&ha.ct_name);
                    let _ = fs::create_dir_all(&ct_dir);
                    if fs::copy(&shadow_ct_cfg, ct_dir.join("config")).is_ok() {
                        match crate::lxc::container_action(&ha.ct_name, "start") {
                            Ok(()) => {
                                println!("HA failover: started CT {} ({}) on {} (from peer {})", ha.ct_name, ha.vmid, local_host, ha.owner_node);
                                let mut updated = list_ha_resources();
                                if let Some(ent) = updated.iter_mut().find(|r| r.vmid == ha.vmid && r.resource_type == "ct") {
                                    ent.owner_node = local_host.clone();
                                    let _ = fs::write(ha_path(), serde_json::to_string_pretty(&updated).unwrap_or_default());
                                }
                                push_ha_state_to_alive_peers(&cluster_nodes, &local_host, &fenced_peers).await;
                            }
                            Err(e) => {
                                eprintln!("HA failover: failed starting CT {} on {}: {}", ha.ct_name, local_host, e);
                                let _ = fs::remove_dir_all(&ct_dir);
                            }
                        }
                    }
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ClusterPeerOverview {
    pub name: String,
    pub endpoint: String,
    pub role: String,
    pub online: bool,
    pub telemetry: Option<serde_json::Value>,
    pub vms: Vec<serde_json::Value>,
    pub containers: Vec<serde_json::Value>,
    pub pools: Vec<serde_json::Value>,
}

async fn peer_http_get(
    endpoint: &str,
    path: &str,
    cookie: Option<&str>,
    auth: Option<&str>,
    cluster_token: Option<&str>,
) -> Option<serde_json::Value> {
    let url = format!("{}{}", endpoint.trim_end_matches('/'), path);
    let mut hdrs = String::new();
    if let Some(h) = cookie.and_then(|c| curl_cfg_header("Cookie", c)) {
        hdrs.push_str(&h);
    }
    if let Some(h) = auth.and_then(|a| curl_cfg_header("Authorization", a)) {
        hdrs.push_str(&h);
    }
    if let Some(h) = cluster_token.filter(|s| !s.is_empty()).and_then(|t| curl_cfg_header("X-Cero-Cluster-Token", t)) {
        hdrs.push_str(&h);
    }
    let mut cmd = tokio::process::Command::new("curl");
    cmd.args(["-skf", "--max-time", "3"]);
    if !hdrs.is_empty() {
        cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped());
    }
    cmd.arg(&url).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().ok()?;
    if !hdrs.is_empty() {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(hdrs.as_bytes()).await;
        }
    }
    let out = child.wait_with_output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}

/// Seed instant cluster peer placeholders from local config so UI renders multi-node tree before live polling completes.
pub fn seed_peers_from_nodes(nodes: &[ClusterNode], local_host: &str) -> Vec<ClusterPeerOverview> {
    nodes
        .iter()
        .filter(|node| node.name != local_host && !is_loopback_host(&extract_host(&node.endpoint)))
        .map(|node| ClusterPeerOverview {
            name: node.name.clone(),
            endpoint: node.endpoint.clone(),
            role: node.role.clone(),
            online: false,
            telemetry: None,
            vms: Vec::new(),
            containers: Vec::new(),
            pools: Vec::new(),
        })
        .collect()
}

pub fn seed_cluster_peers_from_config() -> Vec<ClusterPeerOverview> {
    let Some(cl) = load_cluster() else { return Vec::new() };
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    seed_peers_from_nodes(&cl.nodes, &local_host)
}

/// Aggregate live telemetry, VMs, and CTs from all remote cluster peers for Single-Pane-of-Glass tree.
pub async fn fetch_cluster_peers(cookie: Option<&str>, auth: Option<&str>) -> Vec<ClusterPeerOverview> {
    let Some(cl) = load_cluster() else { return Vec::new() };
    let ctok = std::sync::Arc::new(cl.join_token);
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let ck = cookie.map(str::to_string);
    let au = auth.map(str::to_string);
    let mut set = tokio::task::JoinSet::new();
    for (idx, node) in cl.nodes.into_iter().enumerate() {
        if node.name == local_host || is_loopback_host(&extract_host(&node.endpoint)) {
            continue;
        }
        let ck_i = ck.clone();
        let au_i = au.clone();
        let tok_i = std::sync::Arc::clone(&ctok);
        set.spawn(async move {
            let ck_ref = ck_i.as_deref();
            let au_ref = au_i.as_deref();
            let tel = peer_http_get(&node.endpoint, "/api/v1/node/telemetry", ck_ref, au_ref, Some(&tok_i)).await;
            let online = tel.is_some();
            let (vms, containers, pools) = if online {
                let (vms_res, cts_res, pools_res) = tokio::join!(
                    peer_http_get(&node.endpoint, "/api/v1/vms", ck_ref, au_ref, Some(&tok_i)),
                    peer_http_get(&node.endpoint, "/api/v1/containers", ck_ref, au_ref, Some(&tok_i)),
                    peer_http_get(&node.endpoint, "/api/v1/storage/pools", ck_ref, au_ref, Some(&tok_i)),
                );
                (
                    vms_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
                    cts_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
                    pools_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
                )
            } else {
                (Vec::new(), Vec::new(), Vec::new())
            };
            (
                idx,
                ClusterPeerOverview {
                    name: node.name,
                    endpoint: node.endpoint,
                    role: node.role,
                    online,
                    telemetry: tel.and_then(|v| v.get("telemetry").cloned()),
                    vms,
                    containers,
                    pools,
                },
            )
        });
    }
    let mut indexed = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(item) = res {
            indexed.push(item);
        }
    }
    indexed.sort_by_key(|(idx, _)| *idx);
    indexed.into_iter().map(|(_, v)| v).collect()
}

/// Forward an API call from the local coordinator to a remote cluster peer node.
pub async fn proxy_peer_api(
    node_name: &str,
    method: &str,
    api_path: &str,
    body: Option<serde_json::Value>,
    cookie: Option<&str>,
    auth: Option<&str>,
) -> Result<serde_json::Value, String> {
    let cl = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let peer = cl
        .nodes
        .iter()
        .find(|n| n.name == node_name)
        .ok_or_else(|| format!("Cluster node '{node_name}' not found"))?;
    validate_peer_proxy_path(api_path)?;
    let m = match method.to_uppercase().as_str() {
        "GET" => "GET",
        "POST" => "POST",
        "PUT" => "PUT",
        "DELETE" => "DELETE",
        _ => return Err("Unsupported HTTP method".into()),
    };
    let url = format!("{}{}", peer.endpoint.trim_end_matches('/'), api_path);
    let mut hdrs = String::new();
    if let Some(h) = cookie.and_then(|c| curl_cfg_header("Cookie", c)) {
        hdrs.push_str(&h);
    }
    if let Some(h) = auth.and_then(|a| curl_cfg_header("Authorization", a)) {
        hdrs.push_str(&h);
    }
    if !cl.join_token.is_empty() {
        if let Some(h) = curl_cfg_header("X-Cero-Cluster-Token", &cl.join_token) {
            hdrs.push_str(&h);
        }
    }
    let max_time = if api_path.contains("/download")
        || api_path.contains("/oci")
        || api_path.contains("/updates/upgrade")
        || api_path.contains("/migrate")
        || api_path.contains("/backup")
        || api_path.contains("/restore")
        || api_path.contains("/templates")
        || api_path.contains("/iso")
    {
        "300"
    } else {
        "30"
    };
    let mut cmd = tokio::process::Command::new("curl");
    cmd.args(["-sk", "--max-time", max_time, "-X", m, "-H", "Content-Type: application/json"]);
    if !hdrs.is_empty() {
        cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped());
    }
    if let Some(b) = body {
        cmd.args(["-d", &b.to_string()]);
    }
    cmd.arg(&url).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("peer proxy failed: {e}"))?;
    if !hdrs.is_empty() {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(hdrs.as_bytes()).await;
        }
    }
    let out = child.wait_with_output().await.map_err(|e| format!("peer proxy failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    serde_json::from_slice(&out.stdout)
        .map_err(|_| format!("Invalid JSON from peer '{node_name}'"))
}

/// Forward a multipart upload from coordinator to a peer node.
pub async fn proxy_peer_upload(
    node_name: &str,
    api_path: &str,
    bytes: &[u8],
    filename: &str,
    cookie: Option<&str>,
    auth: Option<&str>,
) -> Result<serde_json::Value, String> {
    let cl = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let peer = cl
        .nodes
        .iter()
        .find(|n| n.name == node_name)
        .ok_or_else(|| format!("Cluster node '{node_name}' not found"))?;
    validate_peer_proxy_path(api_path)?;
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    let fname = if safe_name.is_empty() { "upload.bin".to_string() } else { safe_name };
    let tmp_path = format!("/run/cero-ve/proxy-up-{}-{}.tmp", std::process::id(), now_secs());
    crate::auth::write_secret_file(Path::new(&tmp_path), "")?;
    fs::write(&tmp_path, bytes).map_err(|e| format!("Failed writing proxy temp file: {e}"))?;

    let mut hdrs = String::new();
    if let Some(h) = cookie.and_then(|c| curl_cfg_header("Cookie", c)) {
        hdrs.push_str(&h);
    }
    if let Some(h) = auth.and_then(|a| curl_cfg_header("Authorization", a)) {
        hdrs.push_str(&h);
    }
    if !cl.join_token.is_empty() {
        if let Some(h) = curl_cfg_header("X-Cero-Cluster-Token", &cl.join_token) {
            hdrs.push_str(&h);
        }
    }
    let url = format!("{}{}", peer.endpoint.trim_end_matches('/'), api_path);
    let mut cmd = tokio::process::Command::new("curl");
    cmd.args(["-sk", "--max-time", "300", "-F", &format!("file=@{tmp_path};filename={fname}")]);
    if !hdrs.is_empty() {
        cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped());
    }
    cmd.arg(&url).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("peer upload failed: {e}")
    })?;
    if !hdrs.is_empty() {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(hdrs.as_bytes()).await;
        }
    }
    let out = child.wait_with_output().await;
    let _ = fs::remove_file(&tmp_path);
    let out = out.map_err(|e| format!("peer upload failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    serde_json::from_slice(&out.stdout).map_err(|_| format!("Invalid JSON from peer '{node_name}'"))
}

/// Forward a binary file download from a peer node (e.g. backups or exports).
pub async fn proxy_peer_download_bytes(
    node_name: &str,
    api_path: &str,
    cookie: Option<&str>,
    auth: Option<&str>,
) -> Result<(Vec<u8>, Option<String>), String> {
    let cl = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let peer = cl
        .nodes
        .iter()
        .find(|n| n.name == node_name)
        .ok_or_else(|| format!("Cluster node '{node_name}' not found"))?;
    validate_peer_proxy_path(api_path)?;
    let mut hdrs = String::new();
    if let Some(h) = cookie.and_then(|c| curl_cfg_header("Cookie", c)) {
        hdrs.push_str(&h);
    }
    if let Some(h) = auth.and_then(|a| curl_cfg_header("Authorization", a)) {
        hdrs.push_str(&h);
    }
    if !cl.join_token.is_empty() {
        if let Some(h) = curl_cfg_header("X-Cero-Cluster-Token", &cl.join_token) {
            hdrs.push_str(&h);
        }
    }
    let hdr_file = format!("/run/cero-ve/proxy-dl-{}-{}.hdr", std::process::id(), now_secs());
    let _ = fs::create_dir_all("/run/cero-ve");
    let url = format!("{}{}", peer.endpoint.trim_end_matches('/'), api_path);
    let mut cmd = tokio::process::Command::new("curl");
    cmd.args(["-sk", "--max-time", "300", "-D", &hdr_file]);
    if !hdrs.is_empty() {
        cmd.args(["-K", "-"]).stdin(std::process::Stdio::piped());
    }
    cmd.arg(&url).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("peer download failed: {e}"))?;
    if !hdrs.is_empty() {
        if let Some(mut sin) = child.stdin.take() {
            let _ = sin.write_all(hdrs.as_bytes()).await;
        }
    }
    let out = child.wait_with_output().await.map_err(|e| format!("peer download failed: {e}"))?;
    let ctype = fs::read_to_string(&hdr_file)
        .ok()
        .and_then(|raw| {
            raw.lines()
                .find_map(|l| l.split_once(':').filter(|(k, _)| k.eq_ignore_ascii_case("content-type")).map(|(_, v)| v.trim().to_string()))
        });
    let _ = fs::remove_file(&hdr_file);
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok((out.stdout, ctype))
}

/// Migrate an LXC container to a cluster peer node via rsync over SSH.
pub async fn migrate_ct_to_peer(name: &str, target_node: &str, restart_on_target: bool) -> Result<String, String> {
    let clean = sanitize_tag(name)?;
    let state = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let peer = state
        .nodes
        .iter()
        .find(|n| n.name == target_node)
        .ok_or_else(|| format!("Peer node '{target_node}' not found"))?;
    let host = extract_host(&peer.endpoint);
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    if host.is_empty() || peer.name == local_host || is_loopback_host(&host) {
        return Err(format!("Refusing CT migration to local/loopback endpoint '{host}': sync cluster or fix node endpoint first"));
    }
    let ct_dir = format!("/var/lib/lxc/{clean}/");
    if !Path::new(&ct_dir).exists() {
        return Err(format!("Container '{clean}' not found"));
    }
    let ct_info = crate::lxc::list_containers()
        .unwrap_or_default()
        .into_iter()
        .find(|c| c.name == clean);
    let was_running = ct_info.as_ref().map(|c| c.state == "running").unwrap_or(false);
    let mut raw_vols: Vec<(String, bool)> = Vec::new();
    if let Some(ref c) = ct_info {
        if c.rootfs_path.ends_with(".raw") && Path::new(&c.rootfs_path).exists() {
            let shared = crate::storage_pools::is_shared_volume_path(&c.rootfs_path);
            raw_vols.push((c.rootfs_path.clone(), shared));
        }
        for row in &c.mp_volumes {
            if let Some(mp_p) = row.split('|').nth(1) {
                if mp_p.ends_with(".raw") && Path::new(mp_p).exists() {
                    let shared = crate::storage_pools::is_shared_volume_path(mp_p);
                    raw_vols.push((mp_p.to_string(), shared));
                }
            }
        }
    }
    let has_shared_vol = raw_vols.iter().any(|(_, sh)| *sh);
    if has_shared_vol {
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                "cero storage sync-mounts >/dev/null 2>&1 || true",
            ])
            .status()
            .await;
        for (rv, is_shared) in &raw_vols {
            if !*is_shared {
                continue;
            }
            let esc = rv.replace('\'', "'\\''");
            let ok = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("test -f '{esc}'"),
                ])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if !ok {
                return Err(format!("Shared CT volume {rv} is not mounted/accessible on {target_node}; sync storage pools first"));
            }
        }
    }
    let _ = tokio::process::Command::new("lxc-stop")
        .args(["-n", &clean, "-t", "10"])
        .status()
        .await;
    let sync = tokio::process::Command::new("rsync")
        .args([
            "-aHAX",
            "--numeric-ids",
            "-e",
            "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
            &ct_dir,
            &format!("root@{host}:/var/lib/lxc/{clean}/"),
        ])
        .output()
        .await
        .map_err(|e| format!("rsync failed: {e}"))?;
    if !sync.status.success() {
        if was_running {
            let _ = crate::lxc::container_action(&clean, "start");
        }
        return Err(String::from_utf8_lossy(&sync.stderr).trim().to_string());
    }
    for (rv, is_shared) in &raw_vols {
        if *is_shared {
            continue;
        }
        let parent = Path::new(rv).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| "/var/lib/cero-ve/images".into());
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("mkdir -p '{}'", parent.replace('\'', "'\\''")),
            ])
            .status()
            .await;
        let rs_raw = tokio::process::Command::new("rsync")
            .args([
                "-a",
                "--sparse",
                "-e",
                "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
                rv,
                &format!("root@{host}:{rv}"),
            ])
            .output()
            .await
            .map_err(|e| format!("rsync volume {rv} failed: {e}"))?;
        if !rs_raw.status.success() {
            if was_running {
                let _ = crate::lxc::container_action(&clean, "start");
            }
            return Err(String::from_utf8_lossy(&rs_raw.stderr).trim().to_string());
        }
    }
    let ct_snap_dir = format!("/var/lib/cero-ve/snapshots/ct-{clean}/");
    if Path::new(&ct_snap_dir).exists() {
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("mkdir -p /var/lib/cero-ve/snapshots/ct-{clean}"),
            ])
            .status()
            .await;
        let _ = tokio::process::Command::new("rsync")
            .args([
                "-a",
                "-e", "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
                &ct_snap_dir,
                &format!("root@{host}:/var/lib/cero-ve/snapshots/ct-{clean}/"),
            ])
            .status()
            .await;
    }
    let _ = tokio::process::Command::new("ssh")
        .args([
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=accept-new",
            &format!("root@{host}"),
            "grep -q '^root:' /etc/subuid 2>/dev/null || echo 'root:100000:65536' >> /etc/subuid; grep -q '^root:' /etc/subgid 2>/dev/null || echo 'root:100000:65536' >> /etc/subgid",
        ])
        .status()
        .await;
    if restart_on_target && was_running {
        let st_out = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("lxc-start -n {clean} -d"),
            ])
            .output()
            .await
            .map_err(|e| format!("ssh lxc-start on {target_node} failed: {e}"))?;
        if !st_out.status.success() {
            let _ = crate::lxc::container_action(&clean, "start");
            return Err(format!("Target CT start failed on {target_node}: {}", String::from_utf8_lossy(&st_out.stderr).trim()));
        }
    }
    if has_shared_vol {
        // Keep shared .raw volume intact; remove only source node container config and local volumes
        let _ = fs::remove_dir_all(format!("/var/lib/lxc/{clean}"));
        let _ = fs::remove_dir_all(format!("/var/lib/cero-ve/snapshots/ct-{clean}"));
        for (rv, is_shared) in &raw_vols {
            if !*is_shared {
                let _ = fs::remove_file(rv);
            }
        }
    } else {
        let _ = crate::lxc::container_action(&clean, "destroy");
    }
    if let Some(ref c) = ct_info {
        let mut ha_list = list_ha_resources();
        if let Some(ent) = ha_list.iter_mut().find(|r| r.vmid == c.ctid && r.resource_type == "ct") {
            ent.owner_node = target_node.to_string();
            let _ = fs::write(ha_path(), serde_json::to_string_pretty(&ha_list).unwrap_or_default());
            push_ha_state_to_alive_peers(&state.nodes, &local_host, &[]).await;
        }
    }
    Ok(format!("CT '{clean}' ({} volume(s)) migrated to {target_node} ({host})", raw_vols.len() + 1))
}

fn extract_host(endpoint: &str) -> String {
    let stripped = endpoint
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    let authority = stripped.split('/').next().unwrap_or("");
    if let Some(rest) = authority.strip_prefix('[') {
        return rest.split(']').next().unwrap_or("").to_string();
    }
    authority.split(':').next().unwrap_or("").to_string()
}

/// Migrate a VM (offline disk+config transfer via SSH/SCP, or QMP live TCP migration if online=true).
pub async fn migrate_vm_to_peer(vmid: u32, target_node: &str, online: bool) -> Result<String, String> {
    let state = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let peer = state
        .nodes
        .iter()
        .find(|n| n.name == target_node)
        .ok_or_else(|| format!("Peer node '{target_node}' not found in cluster"))?;
    let host = extract_host(&peer.endpoint);
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    if host.is_empty() || peer.name == local_host || is_loopback_host(&host) {
        return Err(format!("Refusing VM migration to local/loopback endpoint '{host}': sync cluster or fix node endpoint first"));
    }

    let cfg = vm_config_path(vmid);
    let vm_cfg = crate::kvm::get_vm_config(vmid).ok();
    let vm_storage = vm_cfg
        .as_ref()
        .map(|c| c.storage.clone())
        .unwrap_or_else(|| "local".into());
    let disk = crate::kvm::vm_disk_path_for(vmid, &vm_storage);
    let primary_vol_uri = vm_cfg
        .as_ref()
        .map(|c| c.volume_uri.trim().to_string())
        .unwrap_or_default();
    let primary_is_rbd = primary_vol_uri.starts_with("rbd:");
    let primary_has_block = !primary_vol_uri.is_empty() && !primary_is_rbd;
    let primary_shared = primary_is_rbd
        || crate::storage_pools::is_shared_storage(&vm_storage)
        || crate::storage_pools::is_shared_volume_path(&disk.to_string_lossy());
    if !cfg.exists() || (!primary_is_rbd && !primary_has_block && !disk.exists())
        || (primary_has_block && !Path::new(&primary_vol_uri).exists())
    {
        return Err(format!("VM {vmid} files not found"));
    }

    // Build list of disks (primary + extra disks) with shared-storage flags & QEMU drive IDs
    let primary_drive_id = match vm_cfg.as_ref().map(|c| c.disk_bus.as_str()).unwrap_or("virtio") {
        "scsi" => "drive-scsi0",
        "sata" => "drive-sata0",
        _ => "drive-virtio0",
    }
    .to_string();
    let mut disk_transfers: Vec<(std::path::PathBuf, String, bool, String)> = Vec::new();
    if !primary_is_rbd {
        let src_p = if primary_has_block {
            std::path::PathBuf::from(&primary_vol_uri)
        } else {
            disk.clone()
        };
        let dst_p = src_p.to_string_lossy().to_string();
        disk_transfers.push((src_p, dst_p, primary_shared, primary_drive_id));
    }
    if let Some(ref c) = vm_cfg {
        for (idx, _) in c.extra_disks.iter().enumerate() {
            let (st, _) = crate::kvm::extra_disk_storage_and_bus(c, idx);
            let vol = c.extra_disk_meta.get(idx).map(|m| m.volume_uri.trim()).unwrap_or("");
            let p = if !vol.is_empty() && !vol.starts_with("rbd:") {
                std::path::PathBuf::from(vol)
            } else {
                crate::kvm::vm_extra_disk_path_for(vmid, idx + 1, &st)
            };
            if p.exists() {
                let ps = p.to_string_lossy().to_string();
                let is_sh = crate::storage_pools::is_shared_storage(&st)
                    || crate::storage_pools::is_shared_volume_path(&ps);
                disk_transfers.push((p, ps, is_sh, format!("drive-extra{}", idx + 1)));
            }
        }
    }

    if online {
        if let Some(ref c) = vm_cfg {
            if !c.pci_devices.is_empty() || !c.usb_devices.is_empty() || !c.virtiofs_shares.is_empty() {
                return Err(format!(
                    "Online migration of VM {vmid} blocked: detach host PCI/USB/virtiofs devices or use offline migration"
                ));
            }
        }
    }

    if !online && list_vms().unwrap_or_default().iter().any(|v| v.config.id == vmid && v.status == "running") {
        return Err(format!("Stop VM {vmid} before offline migration or enable Online migration"));
    }

    if disk_transfers.iter().any(|(_, _, sh, _)| *sh) {
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                "cero storage sync-mounts >/dev/null 2>&1 || true",
            ])
            .status()
            .await;
        for (_, dst_p, is_shared, _) in &disk_transfers {
            if !*is_shared {
                continue;
            }
            let esc = dst_p.replace('\'', "'\\''");
            let ok = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("test -f '{esc}'"),
                ])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if !ok {
                return Err(format!("Shared disk {dst_p} is not mounted/accessible on {target_node}; sync storage pools first"));
            }
        }
    }

    let scp_cfg = tokio::process::Command::new("scp")
        .args([
            "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=5",
            "-o", "StrictHostKeyChecking=accept-new",
            &cfg.to_string_lossy(),
            &format!("root@{host}:/var/lib/cero-ve/vms/{vmid}.json"),
        ])
        .output()
        .await
        .map_err(|e| format!("scp config failed: {e}"))?;
    if !scp_cfg.status.success() {
        return Err(format!(
            "SSH key-based access to root@{host} required: {}",
            String::from_utf8_lossy(&scp_cfg.stderr).trim()
        ));
    }

    // Copy OVMF efivars, TPM2 state, and snapshot metadata if present
    let efivars_q = crate::kvm::vm_efivars_path(vmid);
    let efivars_raw = crate::kvm::vm_efivars_legacy_path(vmid);
    let efivars = if efivars_q.exists() { Some(efivars_q.clone()) } else if efivars_raw.exists() { Some(efivars_raw.clone()) } else { None };
    if let Some(ref efi_src) = efivars {
        let fname = efi_src.file_name().and_then(|n| n.to_str()).unwrap_or("efivars.qcow2");
        let _ = tokio::process::Command::new("scp")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &efi_src.to_string_lossy(),
                &format!("root@{host}:/var/lib/cero-ve/vms/{fname}"),
            ])
            .status()
            .await;
    }
    let snaps_meta = Path::new(DATA_ROOT).join("vms").join(format!("{vmid}.snaps.json"));
    if snaps_meta.exists() {
        let _ = tokio::process::Command::new("scp")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &snaps_meta.to_string_lossy(),
                &format!("root@{host}:/var/lib/cero-ve/vms/{vmid}.snaps.json"),
            ])
            .status()
            .await;
    }
    let tpm_dir = Path::new(DATA_ROOT).join("tpm").join(format!("vm-{vmid}"));
    if tpm_dir.exists() {
        let _ = tokio::process::Command::new("rsync")
            .args([
                "-a",
                "-e", "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
                &format!("{}/", tpm_dir.to_string_lossy()),
                &format!("root@{host}:/var/lib/cero-ve/tpm/vm-{vmid}/"),
            ])
            .status()
            .await;
    }

    let mig_port: u16 = 49152 + ((vmid % 1000) as u16);
    let nbd_port: u16 = 50152 + ((vmid % 1000) as u16);
    if online {
        // Prepare empty sparse qcow2 skeletons for non-shared disks, then live-mirror over QMP NBD + RAM migrate
        let mut created_remote_disks: Vec<String> = Vec::new();
        let mut local_drive_ids: Vec<String> = Vec::new();
        let fallback_gb = vm_cfg.as_ref().map(|c| c.disk_gb).unwrap_or(20).max(1);
        for (src_p, dst_p, is_shared, drv_id) in &disk_transfers {
            if *is_shared {
                continue;
            }
            local_drive_ids.push(drv_id.clone());
            let parent = Path::new(dst_p).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| "/var/lib/cero-ve/images".into());
            let virt_size = std::process::Command::new("qemu-img")
                .args(["info", "--output=json", &src_p.to_string_lossy()])
                .output()
                .ok()
                .and_then(|o| serde_json::from_slice::<serde_json::Value>(&o.stdout).ok())
                .and_then(|v| v.get("virtual-size").and_then(|x| x.as_u64()))
                .unwrap_or_else(|| (fallback_gb as u64) * 1024 * 1024 * 1024);
            let esc_parent = parent.replace('\'', "'\\''");
            let esc_dst = dst_p.replace('\'', "'\\''");
            let prep = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("mkdir -p '{esc_parent}' && qemu-img create -f qcow2 '{esc_dst}' {virt_size}"),
                ])
                .output()
                .await
                .map_err(|e| format!("Remote disk skeleton create failed: {e}"))?;
            if !prep.status.success() {
                cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
                return Err(format!("Remote disk prepare failed: {}", String::from_utf8_lossy(&prep.stderr).trim()));
            }
            created_remote_disks.push(dst_p.clone());
        }
        let has_local_blk = !local_drive_ids.is_empty();
        let dc_opts = crate::system::get_datacenter_options();
        let secure_mig = dc_opts.migration_type != "insecure";
        let mut mig_host = host.clone();
        if !dc_opts.migration_network.trim().is_empty() {
            if let Ok(ip_out) = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    "ip -4 -o addr show scope global | awk '{print $4}'",
                ])
                .output()
                .await
            {
                for tok in String::from_utf8_lossy(&ip_out.stdout).lines() {
                    let candidate = tok.trim();
                    if crate::sdn::ip_matches_cidr(candidate, dc_opts.migration_network.trim()) {
                        if let Some(ip_only) = candidate.split('/').next() {
                            mig_host = ip_only.trim().to_string();
                            break;
                        }
                    }
                }
            }
        }
        let grab_free_port = |fallback: u16| {
            std::net::TcpListener::bind("127.0.0.1:0")
                .ok()
                .and_then(|l| l.local_addr().ok())
                .map(|a| a.port())
                .unwrap_or(fallback)
        };
        let local_mig_port = grab_free_port(49152 + (((vmid + 500) % 1000) as u16));
        let local_nbd_port = grab_free_port(50152 + (((vmid + 500) % 1000) as u16));
        #[cfg_attr(not(unix), allow(unused_variables))]
        let (tunnel_child, qmp_uri) = if secure_mig || has_local_blk {
            let mut ssh_args = vec![
                "-o".to_string(), "BatchMode=yes".into(),
                "-o".into(), "ExitOnForwardFailure=yes".into(),
                "-o".into(), "ConnectTimeout=5".into(),
                "-o".into(), "StrictHostKeyChecking=accept-new".into(),
                "-N".into(),
            ];
            if secure_mig {
                ssh_args.push("-L".into());
                ssh_args.push(format!("127.0.0.1:{local_mig_port}:127.0.0.1:{mig_port}"));
            }
            if has_local_blk {
                ssh_args.push("-L".into());
                ssh_args.push(format!("127.0.0.1:{local_nbd_port}:127.0.0.1:{nbd_port}"));
            }
            ssh_args.push(format!("root@{mig_host}"));
            let child = tokio::process::Command::new("ssh")
                .args(&ssh_args)
                .spawn()
                .map_err(|e| format!("Migration SSH tunnel failed: {e}"))?;
            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
            let uri = if secure_mig {
                format!("tcp:127.0.0.1:{local_mig_port}")
            } else {
                format!("tcp:{mig_host}:{mig_port}")
            };
            (Some(child), uri)
        } else {
            (None, format!("tcp:{mig_host}:{mig_port}"))
        };
        let inc = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("cero vm start-incoming {vmid} {mig_port}"),
            ])
            .output()
            .await
            .map_err(|e| format!("ssh start-incoming failed: {e}"))?;
        if !inc.status.success() {
            if let Some(mut tc) = tunnel_child {
                let _ = tc.kill().await;
            }
            cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
            return Err(format!("Remote incoming start failed: {}", String::from_utf8_lossy(&inc.stderr).trim()));
        }
        #[cfg(not(unix))]
        {
            if let Some(mut tc) = tunnel_child {
                let _ = tc.kill().await;
            }
            cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
            return Err(format!("Live migration of VM {vmid} requires Linux"));
        }
        #[cfg(unix)]
        {
        if has_local_blk {
            let nbd_out = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("cero vm nbd-export {vmid} {nbd_port} {}", local_drive_ids.join(" ")),
                ])
                .output()
                .await
                .map_err(|e| format!("ssh nbd-export failed: {e}"))?;
            if !nbd_out.status.success() {
                if let Some(mut tc) = tunnel_child {
                    let _ = tc.kill().await;
                }
                cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
                return Err(format!("Remote NBD export failed: {}", String::from_utf8_lossy(&nbd_out.stderr).trim()));
            }
        }
        let mut reader = match crate::kvm::qmp_connect_handshake(vmid).await {
            Ok(r) => r,
            Err(e) => {
                if let Some(mut tc) = tunnel_child {
                    let _ = tc.kill().await;
                }
                cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
                return Err(format!("VM {vmid} QMP unavailable for live migration: {e}"));
            }
        };
        if has_local_blk {
            for drv in &local_drive_ids {
                let mirror_cmd = format!(
                    "{{\"execute\":\"drive-mirror\",\"arguments\":{{\"device\":\"{drv}\",\"target\":\"nbd:127.0.0.1:{local_nbd_port}:exportname={drv}\",\"sync\":\"full\",\"format\":\"raw\",\"mode\":\"existing\"}}}}\n"
                );
                if reader.get_mut().write_all(mirror_cmd.as_bytes()).await.is_err()
                    || crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(5)).await.is_err()
                {
                    if let Some(mut tc) = tunnel_child {
                        let _ = tc.kill().await;
                    }
                    cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
                    return Err(format!("QMP drive-mirror failed for {drv}"));
                }
            }
            let mut mirror_ready = false;
            for _ in 0..600 {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                if reader.get_mut().write_all(b"{\"execute\":\"query-block-jobs\"}\n").await.is_err() {
                    break;
                }
                if let Ok(jobs_val) = crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(3)).await {
                    let jobs = jobs_val.as_array().cloned().unwrap_or_default();
                    let all_ready = local_drive_ids.iter().all(|drv| {
                        jobs.iter().any(|j| {
                            j.get("device").and_then(|d| d.as_str()) == Some(drv.as_str())
                                && j.get("ready").and_then(|r| r.as_bool()) == Some(true)
                        })
                    });
                    if all_ready {
                        mirror_ready = true;
                        break;
                    }
                }
            }
            if !mirror_ready {
                for drv in &local_drive_ids {
                    let _ = reader.get_mut().write_all(format!("{{\"execute\":\"block-job-cancel\",\"arguments\":{{\"device\":\"{drv}\"}}}}\n").as_bytes()).await;
                }
                if let Some(mut tc) = tunnel_child {
                    let _ = tc.kill().await;
                }
                cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
                return Err("Storage drive-mirror timed out before reaching ready state".into());
            }
        }
        let cmd = format!("{{\"execute\":\"migrate\",\"arguments\":{{\"uri\":\"{qmp_uri}\"}}}}\n");
        let _ = reader.get_mut().write_all(cmd.as_bytes()).await;
        let _ = reader.get_mut().flush().await;
        let _ = crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(3)).await;
        let mut done = false;
        let mut qmp_err: Option<String> = None;
        for _ in 0..600 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            if reader.get_mut().write_all(b"{\"execute\":\"query-migrate\"}\n").await.is_err() {
                break;
            }
            if let Ok(rep) = crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(2)).await {
                let st = rep.get("status").and_then(|s| s.as_str()).unwrap_or("");
                if st == "completed" {
                    done = true;
                    break;
                }
                if st == "failed" || st == "cancelled" {
                    qmp_err = Some(format!("Live migration failed on QMP: {rep}"));
                    break;
                }
            }
        }
        if has_local_blk {
            for drv in &local_drive_ids {
                let job_cmd = if done {
                    format!("{{\"execute\":\"block-job-complete\",\"arguments\":{{\"device\":\"{drv}\"}}}}\n")
                } else {
                    format!("{{\"execute\":\"block-job-cancel\",\"arguments\":{{\"device\":\"{drv}\"}}}}\n")
                };
                let _ = reader.get_mut().write_all(job_cmd.as_bytes()).await;
                let _ = crate::kvm::qmp_read_reply(&mut reader, std::time::Duration::from_secs(3)).await;
            }
            let _ = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("cero vm nbd-stop {vmid} >/dev/null 2>&1 || true"),
                ])
                .status()
                .await;
        }
        if let Some(mut tc) = tunnel_child {
            let _ = tc.kill().await;
        }
        if !done {
            cleanup_remote_vm_migration(&host, vmid, &created_remote_disks).await;
            return Err(qmp_err.unwrap_or_else(|| "Live migration timed out before QMP completion (source VM preserved)".into()));
        }
        let _ = crate::kvm::stop_vm(vmid, true);
        let _ = fs::remove_file(&cfg);
        let _ = fs::remove_file(&efivars_q);
        let _ = fs::remove_file(&efivars_raw);
        let _ = fs::remove_file(&snaps_meta);
        let _ = fs::remove_dir_all(&tpm_dir);
        for (src_p, _, is_shared, _) in &disk_transfers {
            if !*is_shared {
                let _ = fs::remove_file(src_p);
            }
        }
        let mut ha_list = list_ha_resources();
        if let Some(ent) = ha_list.iter_mut().find(|r| r.vmid == vmid && r.resource_type == "vm") {
            ent.owner_node = target_node.to_string();
            let _ = fs::write(ha_path(), serde_json::to_string_pretty(&ha_list).unwrap_or_default());
            push_ha_state_to_alive_peers(&state.nodes, &local_host, &[]).await;
        }
        return Ok(format!("Live migration completed to {target_node} ({host}:{mig_port})"));
        }
    }

    if list_vms().unwrap_or_default().iter().any(|v| v.config.id == vmid && v.status == "running") {
        return Err(format!("Stop VM {vmid} before offline migration or enable Online migration"));
    }
    let mut offline_dst_disks: Vec<String> = Vec::new();
    for (src_p, dst_p, is_shared, _) in &disk_transfers {
        if *is_shared {
            continue;
        }
        if dst_p.starts_with("/dev/zvol/") {
            let ds = dst_p.trim_start_matches("/dev/zvol/");
            let snap = format!("{ds}@ceromig");
            let snap_out = tokio::process::Command::new("zfs")
                .args(["snapshot", &snap])
                .output()
                .await
                .map_err(|e| format!("zfs snapshot failed: {e}"))?;
            if !snap_out.status.success() {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("zfs snapshot failed ({snap}): {}", String::from_utf8_lossy(&snap_out.stderr).trim()));
            }
            let send_cmd = format!(
                "zfs send '{}' | ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new root@{host} zfs recv -F '{}'",
                snap.replace('\'', "'\\''"),
                ds.replace('\'', "'\\''")
            );
            let out = tokio::process::Command::new("bash")
                .args(["-o", "pipefail", "-c", &send_cmd])
                .output()
                .await;
            let _ = tokio::process::Command::new("zfs").args(["destroy", &snap]).status().await;
            let out = match out {
                Ok(o) => o,
                Err(e) => {
                    cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                    return Err(format!("zfs send failed: {e}"));
                }
            };
            if !out.status.success() {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("zfs send failed ({ds}): {}", String::from_utf8_lossy(&out.stderr).trim()));
            }
            continue;
        } else if !src_p.is_file() && dst_p.starts_with("/dev/") {
            let sz_out = match tokio::process::Command::new("blockdev")
                .args(["--getsize64", &src_p.to_string_lossy()])
                .output()
                .await
            {
                Ok(o) => o,
                Err(e) => {
                    cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                    return Err(format!("blockdev failed: {e}"));
                }
            };
            if !sz_out.status.success() {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("Source block device {} is invalid or unreadable", src_p.display()));
            }
            let esc_dst = dst_p.replace('\'', "'\\''");
            let target_blk = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("test -b '{esc_dst}'"),
                ])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if !target_blk {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("Target block device {dst_p} does not exist on {target_node}; create target LV/volume first"));
            }
            let sh_cmd = format!(
                "dd if='{}' bs=4M status=none | gzip -1 | ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new root@{host} \"gzip -dc | dd of='{}' bs=4M conv=sparse status=none\"",
                src_p.display(), esc_dst
            );
            let out = match tokio::process::Command::new("bash")
                .args(["-o", "pipefail", "-c", &sh_cmd])
                .output()
                .await
            {
                Ok(o) => o,
                Err(e) => {
                    cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                    return Err(format!("block transfer failed: {e}"));
                }
            };
            if !out.status.success() {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("block transfer failed ({dst_p}): {}", String::from_utf8_lossy(&out.stderr).trim()));
            }
            continue;
        }
        let parent = Path::new(dst_p).parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| "/var/lib/cero-ve/images".into());
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("mkdir -p '{}'", parent.replace('\'', "'\\''")),
            ])
            .status()
            .await;
        let scp_disk = match tokio::process::Command::new("scp")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &src_p.to_string_lossy(),
                &format!("root@{host}:{dst_p}"),
            ])
            .output()
            .await
        {
            Ok(o) => o,
            Err(e) => {
                cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
                return Err(format!("scp disk failed: {e}"));
            }
        };
        if !scp_disk.status.success() {
            cleanup_remote_vm_migration(&host, vmid, &offline_dst_disks).await;
            return Err(format!("scp disk failed ({}): {}", src_p.display(), String::from_utf8_lossy(&scp_disk.stderr).trim()));
        }
        offline_dst_disks.push(dst_p.clone());
    }
    let _ = fs::remove_file(&cfg);
    let _ = fs::remove_file(&efivars_q);
    let _ = fs::remove_file(&efivars_raw);
    let _ = fs::remove_file(&snaps_meta);
    let _ = fs::remove_dir_all(&tpm_dir);
    for (src_p, dst_p, is_shared, _) in &disk_transfers {
        if !*is_shared {
            if dst_p.starts_with("/dev/zvol/") {
                let ds = dst_p.trim_start_matches("/dev/zvol/");
                let _ = tokio::process::Command::new("zfs").args(["destroy", "-r", ds]).status().await;
            } else if src_p.is_file() {
                let _ = fs::remove_file(src_p);
            }
        }
    }
    let mut ha_list = list_ha_resources();
    if let Some(ent) = ha_list.iter_mut().find(|r| r.vmid == vmid && r.resource_type == "vm") {
        ent.owner_node = target_node.to_string();
        let _ = fs::write(ha_path(), serde_json::to_string_pretty(&ha_list).unwrap_or_default());
        push_ha_state_to_alive_peers(&state.nodes, &local_host, &[]).await;
    }
    let disk_cnt = if primary_is_rbd { disk_transfers.len() + 1 } else { disk_transfers.len() };
    Ok(format!("VM {vmid} migrated ({disk_cnt} disk(s)) to {target_node} ({host})"))
}

async fn cleanup_remote_vm_migration(host: &str, vmid: u32, remote_disks: &[String]) {
    let mut rm_parts = vec![
        format!("'/var/lib/cero-ve/vms/{vmid}.json'"),
        format!("'/var/lib/cero-ve/vms/vm-{vmid}-efivars.qcow2'"),
        format!("'/var/lib/cero-ve/vms/{vmid}.snaps.json'"),
    ];
    for p in remote_disks {
        rm_parts.push(format!("'{}'", p.replace('\'', "'\\''")));
    }
    let _ = tokio::process::Command::new("ssh")
        .args([
            "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=5",
            "-o", "StrictHostKeyChecking=accept-new",
            &format!("root@{host}"),
            &format!(
                "cero vm stop {vmid} >/dev/null 2>&1 || true; rm -f {} && rm -rf '/var/lib/cero-ve/tpm/vm-{vmid}'",
                rm_parts.join(" ")
            ),
        ])
        .status()
        .await;
}

struct SyncLockGuard(std::path::PathBuf);

impl SyncLockGuard {
    fn acquire(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(meta) = fs::metadata(path) {
            let stale = meta.modified()
                .ok()
                .and_then(|m| m.elapsed().ok())
                .map(|d| d.as_secs() > 120)
                .unwrap_or(false);
            if stale {
                let _ = fs::remove_file(path);
            }
        }
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path)
            .map(|_| Self(path.to_path_buf()))
            .map_err(|_| "Cluster sync already in progress".to_string())
    }
}

impl Drop for SyncLockGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn atomic_write_file(path: &Path, contents: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = path.with_extension(format!("cero-tmp.{}", std::process::id()));
    fs::write(&tmp, contents).map_err(|e| format!("write temp {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("rename {} -> {}: {e}", tmp.display(), path.display())
    })
}

pub fn should_push_cluster_version(local_ver: u64, peer_ver: u64) -> bool {
    local_ver >= peer_ver
}

pub async fn sync_cluster_configs() -> Result<usize, String> {
    let _lock = SyncLockGuard::acquire(Path::new("/run/cero-ve/cluster-sync.lock"))?;
    let mut state = load_cluster().ok_or_else(|| "Cluster not configured".to_string())?;
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let is_primary = state
        .nodes
        .iter()
        .find(|n| n.name == local_host)
        .map(|n| n.role == "primary")
        .unwrap_or(false);
    if !is_primary {
        return Ok(0);
    }
    let _ = tokio::task::spawn_blocking(crate::storage_pools::ensure_remote_pools_mounted).await;
    let peer_hosts: Vec<String> = state
        .nodes
        .iter()
        .filter(|n| n.role != "primary")
        .map(|n| extract_host(&n.endpoint))
        .filter(|h| !is_loopback_host(h))
        .collect();
    if let Some(prim) = state.nodes.iter_mut().find(|n| n.role == "primary") {
        if is_loopback_host(&extract_host(&prim.endpoint)) {
            let fixed = detect_primary_endpoint(None, &peer_hosts);
            if !is_loopback_host(&extract_host(&fixed)) {
                prim.endpoint = fixed;
                let _ = save_cluster(&state);
            }
        }
    }

    // Reconcile per-node live guest IDs so deleted VMs/CTs are pruned automatically
    let active_nodes: std::collections::HashSet<String> = state.nodes.iter().map(|n| n.name.clone()).collect();
    let by_node_path = Path::new(DATA_ROOT).join("cluster-guests-by-node.json");
    let mut by_node: std::collections::HashMap<String, Vec<u32>> = fs::read_to_string(&by_node_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    by_node.retain(|node, _| active_nodes.contains(node));

    let mut local_ids: Vec<u32> = list_vms().unwrap_or_default().into_iter().map(|v| v.config.id).collect();
    if let Ok(cts) = crate::lxc::list_containers() {
        local_ids.extend(cts.into_iter().map(|c| c.ctid));
    }
    local_ids.sort_unstable();
    local_ids.dedup();
    by_node.insert(local_host.clone(), local_ids);

    let ctok = state.join_token.clone();
    for node in state.nodes.iter().filter(|n| n.role != "primary") {
        if let (Some(vm_val), Some(ct_val)) = (
            peer_http_get(&node.endpoint, "/api/v1/vms", None, None, Some(&ctok)).await,
            peer_http_get(&node.endpoint, "/api/v1/containers", None, None, Some(&ctok)).await,
        ) {
            let mut ids: Vec<u32> = vm_val
                .get("data")
                .and_then(|d| d.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.get("config").and_then(|c| c.get("id")).and_then(|x| x.as_u64()).map(|n| n as u32))
                        .collect()
                })
                .unwrap_or_default();
            if let Some(arr) = ct_val.get("data").and_then(|d| d.as_array()) {
                ids.extend(arr.iter().filter_map(|c| c.get("ctid").and_then(|x| x.as_u64()).map(|n| n as u32)));
            }
            ids.sort_unstable();
            ids.dedup();
            by_node.insert(node.name.clone(), ids);
        }
    }
    let _ = atomic_write_file(&by_node_path, serde_json::to_string(&by_node).unwrap_or_default().as_bytes());

    let mut guest_ids: Vec<u32> = by_node.values().flatten().copied().collect();
    guest_ids.sort_unstable();
    guest_ids.dedup();
    let _ = atomic_write_file(Path::new("/var/lib/cero-ve/cluster-guests.json"), serde_json::to_string(&guest_ids).unwrap_or_default().as_bytes());

    let prev_ver: u64 = fs::read_to_string("/etc/cero-ve/cluster.version")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let local_ver = prev_ver + 1;
    let _ = atomic_write_file(Path::new("/etc/cero-ve/cluster.version"), local_ver.to_string().as_bytes());

    let sync_files = [
        ("/var/lib/cero-ve/cluster.json", "/var/lib/cero-ve/cluster.json"),
        ("/var/lib/cero-ve/cluster-guests.json", "/var/lib/cero-ve/cluster-guests.json"),
        ("/var/lib/cero-ve/cluster-guests-by-node.json", "/var/lib/cero-ve/cluster-guests-by-node.json"),
        ("/var/lib/cero-ve/ha.json", "/var/lib/cero-ve/ha.json"),
        ("/var/lib/cero-ve/ha-groups.json", "/var/lib/cero-ve/ha-groups.json"),
        ("/var/lib/cero-ve/ha-affinity.json", "/var/lib/cero-ve/ha-affinity.json"),
        ("/var/lib/cero-ve/firewall.json", "/var/lib/cero-ve/firewall.json"),
        ("/var/lib/cero-ve/fw-aliases.json", "/var/lib/cero-ve/fw-aliases.json"),
        ("/var/lib/cero-ve/fw-groups.json", "/var/lib/cero-ve/fw-groups.json"),
        ("/var/lib/cero-ve/fw-ipsets.json", "/var/lib/cero-ve/fw-ipsets.json"),
        ("/var/lib/cero-ve/fw-options.json", "/var/lib/cero-ve/fw-options.json"),
        ("/var/lib/cero-ve/fw-guest-options.json", "/var/lib/cero-ve/fw-guest-options.json"),
        ("/etc/cero-ve/acl.json", "/etc/cero-ve/acl.json"),
        ("/etc/cero-ve/groups.json", "/etc/cero-ve/groups.json"),
        ("/etc/cero-ve/users.json", "/etc/cero-ve/users.json"),
        ("/etc/cero-ve/realms.json", "/etc/cero-ve/realms.json"),
        ("/etc/cero-ve/sdn.json", "/etc/cero-ve/sdn.json"),
        ("/etc/cero-ve/backup-schedules.json", "/etc/cero-ve/backup-schedules.json"),
        ("/etc/cero-ve/pbs-jobs.json", "/etc/cero-ve/pbs-jobs.json"),
        ("/etc/cero-ve/esxi-sources.json", "/etc/cero-ve/esxi-sources.json"),
        ("/etc/cero-ve/webauthn.json", "/etc/cero-ve/webauthn.json"),
        ("/etc/cero-ve/mappings.json", "/etc/cero-ve/mappings.json"),
        ("/etc/cero-ve/cpu-models.json", "/etc/cero-ve/cpu-models.json"),
        ("/etc/cero-ve/resource-pools.json", "/etc/cero-ve/resource-pools.json"),
        ("/etc/cero-ve/ha-watchdog.json", "/etc/cero-ve/ha-watchdog.json"),
        ("/etc/cero-ve/ha-maintenance.json", "/etc/cero-ve/ha-maintenance.json"),
        ("/etc/cero-ve/security.json", "/etc/cero-ve/security.json"),
        ("/etc/cero-ve/tokens.json", "/etc/cero-ve/tokens.json"),
        ("/etc/cero-ve/notifications.json", "/etc/cero-ve/notifications.json"),
        ("/etc/cero-ve/metric-server.json", "/etc/cero-ve/metric-server.json"),
        ("/etc/cero-ve/replication.json", "/etc/cero-ve/replication.json"),
        ("/var/lib/cero-ve/datacenter.json", "/var/lib/cero-ve/datacenter.json"),
        ("/etc/cero-ve/cluster.version", "/etc/cero-ve/cluster.version"),
        ("/etc/corosync/corosync.conf", "/etc/corosync/corosync.conf"),
        ("/etc/corosync/authkey", "/etc/corosync/authkey"),
    ];
    let ha_cfg_dir = ha_config_cache_dir();
    let _ = fs::create_dir_all(&ha_cfg_dir);
    for ha in list_ha_resources().into_iter().filter(|h| h.enabled && h.resource_type == "ct" && !h.ct_name.is_empty()) {
        let dst_ct = ha_cfg_dir.join(format!("ct-{}.conf", ha.vmid));
        if ha.owner_node.is_empty() || ha.owner_node == local_host {
            let src_ct = Path::new("/var/lib/lxc").join(&ha.ct_name).join("config");
            if src_ct.exists() {
                let _ = fs::copy(&src_ct, &dst_ct);
            }
        } else if let Some(owner_peer) = state.nodes.iter().find(|n| n.name == ha.owner_node) {
            let ohost = extract_host(&owner_peer.endpoint);
            if !ohost.is_empty() && !is_loopback_host(&ohost) {
                let _ = tokio::process::Command::new("scp")
                    .args([
                        "-o", "BatchMode=yes",
                        "-o", "ConnectTimeout=5",
                        "-o", "StrictHostKeyChecking=accept-new",
                        &format!("root@{ohost}:/var/lib/lxc/{}/config", ha.ct_name),
                        &dst_ct.to_string_lossy(),
                    ])
                    .status()
                    .await;
            }
        }
    }
    for ha in list_ha_resources().into_iter().filter(|h| h.enabled && h.resource_type == "vm") {
        let dst_cfg = ha_cfg_dir.join(format!("vm-{}.json", ha.vmid));
        let dst_efi = ha_cfg_dir.join(format!("vm-{}-efivars.qcow2", ha.vmid));
        if ha.owner_node.is_empty() || ha.owner_node == local_host {
            let src_cfg = vm_config_path(ha.vmid);
            if src_cfg.exists() {
                let _ = fs::copy(&src_cfg, &dst_cfg);
            }
            let src_efi = crate::kvm::vm_efivars_path(ha.vmid);
            if src_efi.exists() {
                let _ = fs::copy(&src_efi, &dst_efi);
            }
        } else if let Some(owner_peer) = state.nodes.iter().find(|n| n.name == ha.owner_node) {
            let ohost = extract_host(&owner_peer.endpoint);
            if !ohost.is_empty() && !is_loopback_host(&ohost) {
                let _ = tokio::process::Command::new("scp")
                    .args([
                        "-o", "BatchMode=yes",
                        "-o", "ConnectTimeout=5",
                        "-o", "StrictHostKeyChecking=accept-new",
                        &format!("root@{ohost}:/var/lib/cero-ve/vms/{}.json", ha.vmid),
                        &dst_cfg.to_string_lossy(),
                    ])
                    .status()
                    .await;
                let _ = tokio::process::Command::new("scp")
                    .args([
                        "-o", "BatchMode=yes",
                        "-o", "ConnectTimeout=5",
                        "-o", "StrictHostKeyChecking=accept-new",
                        &format!("root@{ohost}:/var/lib/cero-ve/vms/vm-{}-efivars.qcow2", ha.vmid),
                        &dst_efi.to_string_lossy(),
                    ])
                    .status()
                    .await;
            }
        }
    }
    let mut dynamic_sync: Vec<(String, String)> = Vec::new();
    if let Ok(entries) = fs::read_dir("/etc/cero-ve") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("cifs-") && name.ends_with(".cred") && entry.path().is_file() {
                let p = entry.path().to_string_lossy().to_string();
                dynamic_sync.push((p.clone(), p));
            }
        }
    }
    if let Ok(entries) = fs::read_dir(&ha_cfg_dir) {
        for entry in entries.flatten() {
            if entry.path().is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                let src = entry.path().to_string_lossy().to_string();
                dynamic_sync.push((src, format!("/var/lib/cero-ve/ha-configs/{name}")));
            }
        }
    }
    let _has_corosync_sync = Path::new("/etc/corosync/corosync.conf").exists() || Path::new("/etc/corosync/authkey").exists();
    let mut synced = 0usize;
    for node in state.nodes.iter().filter(|n| n.role != "primary") {
        let host = extract_host(&node.endpoint);
        if is_loopback_host(&host) {
            continue;
        }
        let pre = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                "mkdir -p /etc/corosync /etc/cero-ve /var/lib/cero-ve/ha-configs && (cat /etc/cero-ve/cluster.version 2>/dev/null || echo 0)",
            ])
            .output()
            .await;
        if let Ok(po) = pre {
            let peer_ver: u64 = String::from_utf8_lossy(&po.stdout).trim().lines().last().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
            if !should_push_cluster_version(local_ver, peer_ver) {
                continue;
            }
        }
        let mut mv_cmds: Vec<String> = Vec::new();
        let mut node_ok = false;
        for (src, dst) in sync_files.iter().map(|(a, b)| (*a, *b)).chain(dynamic_sync.iter().map(|(a, b)| (a.as_str(), b.as_str()))) {
            if !Path::new(src).exists() {
                continue;
            }
            let tmp_dst = format!("{dst}.cero-tmp");
            let ok = tokio::process::Command::new("scp")
                .args([
                    "-p",
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    src,
                    &format!("root@{host}:{tmp_dst}"),
                ])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                mv_cmds.push(format!("mv -f '{tmp_dst}' '{dst}'"));
                node_ok = true;
            }
        }
        if node_ok {
            let mv_line = mv_cmds.join(" && ");
            let reload_coro = if _has_corosync_sync {
                "systemctl enable corosync >/dev/null 2>&1 || true; systemctl reload-or-restart corosync >/dev/null 2>&1 || true;"
            } else {
                ""
            };
            let _ = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    &format!("{mv_line}; chmod 600 /etc/cero-ve/*.json /etc/cero-ve/admin.conf /etc/cero-ve/cifs-*.cred /etc/corosync/authkey 2>/dev/null || true; {reload_coro} cero cluster apply-synced >/dev/null 2>&1 || cero storage sync-mounts >/dev/null 2>&1 || true"),
                ])
                .status()
                .await;
            synced += 1;
        }
    }
    Ok(synced)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guards_cluster_version_and_sync_lock() {
        assert!(should_push_cluster_version(5, 5));
        assert!(should_push_cluster_version(6, 5));
        assert!(!should_push_cluster_version(4, 5));
        let lp = std::env::temp_dir().join(format!("cero-lock-test-{}.lock", std::process::id()));
        let _ = fs::remove_file(&lp);
        {
            let _g1 = SyncLockGuard::acquire(&lp).expect("acquire 1");
            assert!(SyncLockGuard::acquire(&lp).is_err());
        }
        let _g2 = SyncLockGuard::acquire(&lp).expect("acquire after drop");
    }

    #[test]
    fn hardens_curl_headers_and_proxy_paths() {
        assert_eq!(
            curl_cfg_header("Cookie", "a=\"b\"\\c"),
            Some("header = \"Cookie: a=\\\"b\\\"\\\\c\"\n".to_string())
        );
        assert_eq!(curl_cfg_header("Cookie", "bad\nurl = http://evil"), None);
        assert!(validate_peer_proxy_path("/api/v1/vms/101/start").is_ok());
        assert!(validate_peer_proxy_path("/api/v1/tasks/cero2%3A101%3Abackup").is_ok());
        assert!(validate_peer_proxy_path("/api/v1/node/services/systemd-journald@cero1/restart").is_ok());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/%2e%2e/%2e%2e/users").is_err());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/%2fetc%2fpasswd").is_err());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/%00bad").is_err());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/../users").is_err());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/start evil").is_err());
    }

    #[test]
    fn picks_cluster_ip_and_evaluates_quorum_cleanly() {
        assert!(is_loopback_host("127.0.0.1"));
        assert!(is_loopback_host("localhost"));
        assert!(!is_loopback_host("192.168.56.11"));
        let ips = vec!["10.0.2.16".into(), "192.168.56.11".into()];
        let peers = vec!["192.168.56.12".into()];
        assert_eq!(pick_preferred_cluster_ip(&ips, &peers).as_deref(), Some("192.168.56.11"));
        assert_eq!(pick_preferred_cluster_ip(&ips, &[]).as_deref(), Some("192.168.56.11"));
        assert!(evaluate_cluster_quorum(1, 0, false, false));
        assert!(evaluate_cluster_quorum(3, 2, false, false));
        assert!(evaluate_cluster_quorum(3, 1, false, false));
        assert!(!evaluate_cluster_quorum(3, 0, false, false));
        assert!(!evaluate_cluster_quorum(3, 2, true, false));
        assert!(evaluate_cluster_quorum(3, 0, true, true));
    }

    #[test]
    fn serializes_ha_watchdog_config() {
        let def: HaWatchdogConfig = serde_json::from_str("{}").unwrap();
        assert!(!def.softdog_enabled);
        let on = HaWatchdogConfig { softdog_enabled: true };
        let j = serde_json::to_string(&on).unwrap();
        let back: HaWatchdogConfig = serde_json::from_str(&j).unwrap();
        assert!(back.softdog_enabled);

        let maint: HaMaintenanceState = serde_json::from_str("{}").unwrap();
        assert!(maint.maintenance_nodes.is_empty());

        let grp: HaGroup = serde_json::from_str(r#"{"name":"g1","nodes":["n1","n2"]}"#).unwrap();
        assert!(!grp.nofailback);
        assert!(grp.priorities.is_empty());

        let ha: HaResource = serde_json::from_str(r#"{"vmid":100,"desired_state":"started","max_restart":3,"enabled":true}"#).unwrap();
        assert_eq!(ha.max_relocate, 1);
    }

    #[test]
    fn seeds_cluster_peers_skipping_local_and_loopback() {
        let nodes = vec![
            ClusterNode {
                name: "cero1".into(),
                endpoint: "https://192.168.56.11:8006".into(),
                role: "primary".into(),
                status: "online".into(),
                added_at: 1,
            },
            ClusterNode {
                name: "looppeer".into(),
                endpoint: "https://127.0.0.1:8006".into(),
                role: "node".into(),
                status: "online".into(),
                added_at: 2,
            },
            ClusterNode {
                name: "cero2".into(),
                endpoint: "https://192.168.56.12:8006".into(),
                role: "node".into(),
                status: "online".into(),
                added_at: 3,
            },
            ClusterNode {
                name: "cero3".into(),
                endpoint: "https://192.168.56.13:8006".into(),
                role: "node".into(),
                status: "online".into(),
                added_at: 4,
            },
        ];
        let seeded = seed_peers_from_nodes(&nodes, "cero1");
        assert_eq!(seeded.len(), 2);
        assert_eq!(seeded[0].name, "cero2");
        assert_eq!(seeded[1].name, "cero3");
        assert!(!seeded[0].online);
        assert!(seeded[0].vms.is_empty());
    }
}
