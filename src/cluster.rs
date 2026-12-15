use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(unix)]
use crate::kvm::RUN_ROOT;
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
    pub enabled: bool,
}

fn default_vm_kind() -> String {
    "vm".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaGroup {
    pub name: String,
    pub nodes: Vec<String>,
    #[serde(default)]
    pub restricted: bool,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Deserialize)]
pub struct UpsertHaGroupRequest {
    pub name: String,
    pub nodes: Vec<String>,
    pub restricted: Option<bool>,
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
        || path.contains('%')
        || path.contains('\\')
        || path.contains('@')
        || !path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.' | '?' | '=' | '&' | ':'))
    {
        return Err("Invalid peer proxy path".into());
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
        return format!("http://{ip}:8006");
    }
    "http://127.0.0.1:8006".into()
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
    fs::write("/etc/cero-ve/ha-watchdog.json", json).map_err(|e| e.to_string())?;
    if cfg.softdog_enabled {
        let _ = std::process::Command::new("modprobe").arg("softdog").status();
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
    let entry = HaResource {
        vmid: req.vmid,
        resource_type: rtype.into(),
        ct_name: req.ct_name.unwrap_or_default(),
        group: req.group.unwrap_or_default(),
        owner_node: req.owner_node.filter(|s| !s.trim().is_empty()).unwrap_or(local_host),
        desired_state: if req.desired_state == "stopped" {
            "stopped".into()
        } else {
            "started".into()
        },
        max_restart: req.max_restart.unwrap_or(3).min(10),
        enabled: req.enabled.unwrap_or(true),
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
                                    let _ = fs::write(cluster_path(), serde_json::to_string_pretty(&cl).unwrap_or_default());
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

        for ha in ha_list.iter().filter(|h| h.enabled && h.desired_state == "started") {
            let group_allows = if ha.group.is_empty() {
                true
            } else {
                groups
                    .iter()
                    .find(|g| g.name == ha.group)
                    .map(|g| !g.restricted || g.nodes.contains(&local_host))
                    .unwrap_or(true)
            };
            if !group_allows {
                continue;
            }
            let res_key = format!("{}:{}", ha.resource_type, ha.vmid);
            let is_failover = !ha.owner_node.is_empty()
                && ha.owner_node != local_host
                && fenced_peers.contains(&ha.owner_node);
            let is_mine = ha.owner_node.is_empty() || ha.owner_node == local_host || is_failover;
            if !is_mine {
                continue;
            }
            if is_failover && !peer_loads.is_empty() {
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
                        *pscore + 1.0 < local_load_score
                            || ((*pscore - local_load_score).abs() <= 1.0 && pname < &local_host)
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
                let cnt = restart_counts.entry(rk.clone()).or_insert(0);
                if *cnt < ha.max_restart.max(1) {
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

/// Aggregate live telemetry, VMs, and CTs from all remote cluster peers for Single-Pane-of-Glass tree.
pub async fn fetch_cluster_peers(cookie: Option<&str>, auth: Option<&str>) -> Vec<ClusterPeerOverview> {
    let Some(cl) = load_cluster() else { return Vec::new() };
    let ctok = cl.join_token.clone();
    let local_host = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());
    let mut out = Vec::new();
    for node in cl.nodes {
        if node.name == local_host || is_loopback_host(&extract_host(&node.endpoint)) {
            continue;
        }
        let tel = peer_http_get(&node.endpoint, "/api/v1/node/telemetry", cookie, auth, Some(&ctok)).await;
        let online = tel.is_some();
        let (vms, containers, pools) = if online {
            let (vms_res, cts_res, pools_res) = tokio::join!(
                peer_http_get(&node.endpoint, "/api/v1/vms", cookie, auth, Some(&ctok)),
                peer_http_get(&node.endpoint, "/api/v1/containers", cookie, auth, Some(&ctok)),
                peer_http_get(&node.endpoint, "/api/v1/storage/pools", cookie, auth, Some(&ctok)),
            );
            (
                vms_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
                cts_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
                pools_res.and_then(|v| v.get("data").and_then(|d| d.as_array()).cloned()).unwrap_or_default(),
            )
        } else {
            (Vec::new(), Vec::new(), Vec::new())
        };
        out.push(ClusterPeerOverview {
            name: node.name,
            endpoint: node.endpoint,
            role: node.role,
            online,
            telemetry: tel.and_then(|v| v.get("telemetry").cloned()),
            vms,
            containers,
            pools,
        });
    }
    out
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
    let max_time = if api_path.contains("/download") || api_path.contains("/oci") || api_path.contains("/updates/upgrade") {
        "120"
    } else {
        "15"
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
        return Err(format!("Refusing CT migration to local/loopback endpoint '{host}' — sync cluster or fix node endpoint first"));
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
            return Err(String::from_utf8_lossy(&rs_raw.stderr).trim().to_string());
        }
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
            return Err(format!("Target CT start failed on {target_node}: {}", String::from_utf8_lossy(&st_out.stderr).trim()));
        }
    }
    if has_shared_vol {
        // Keep shared .raw volume intact; remove only source node container config and local volumes
        let _ = fs::remove_dir_all(format!("/var/lib/lxc/{clean}"));
        let _ = fs::remove_dir_all(format!("/var/lib/cero-ve/ct-snapshots/{clean}"));
        for (rv, is_shared) in &raw_vols {
            if !*is_shared {
                let _ = fs::remove_file(rv);
            }
        }
    } else {
        let _ = crate::lxc::container_action(&clean, "destroy");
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
        return Err(format!("Refusing VM migration to local/loopback endpoint '{host}' — sync cluster or fix node endpoint first"));
    }

    let cfg = vm_config_path(vmid);
    let vm_cfg = crate::kvm::get_vm_config(vmid).ok();
    let vm_storage = vm_cfg
        .as_ref()
        .map(|c| c.storage.clone())
        .unwrap_or_else(|| "local".into());
    let disk = crate::kvm::vm_disk_path_for(vmid, &vm_storage);
    let primary_is_rbd = vm_cfg.as_ref().map(|c| c.volume_uri.starts_with("rbd:")).unwrap_or(false);
    let primary_shared = primary_is_rbd
        || crate::storage_pools::is_shared_storage(&vm_storage)
        || crate::storage_pools::is_shared_volume_path(&disk.to_string_lossy());
    if !cfg.exists() || (!primary_is_rbd && !disk.exists()) {
        return Err(format!("VM {vmid} files not found"));
    }

    // Build list of disks (primary + extra disks) with shared-storage flags before touching peer files
    let mut disk_transfers: Vec<(std::path::PathBuf, String, bool)> = Vec::new();
    if !primary_is_rbd {
        disk_transfers.push((
            disk.clone(),
            disk.to_string_lossy().to_string(),
            primary_shared,
        ));
    }
    if let Some(ref c) = vm_cfg {
        for (idx, _) in c.extra_disks.iter().enumerate() {
            let (st, _) = crate::kvm::extra_disk_storage_and_bus(c, idx);
            let p = crate::kvm::vm_extra_disk_path_for(vmid, idx + 1, &st);
            if p.exists() {
                let ps = p.to_string_lossy().to_string();
                let is_sh = crate::storage_pools::is_shared_storage(&st)
                    || crate::storage_pools::is_shared_volume_path(&ps);
                disk_transfers.push((p, ps, is_sh));
            }
        }
    }

    if disk_transfers.iter().any(|(_, _, sh)| *sh) {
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
        for (_, dst_p, is_shared) in &disk_transfers {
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

    // Copy OVMF efivars if present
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

    if online {
        // Pre-copy local disks to peer, launch incoming QEMU listener, then execute QMP live TCP RAM migration
        for (src_p, dst_p, is_shared) in &disk_transfers {
            if *is_shared {
                continue;
            }
            let rs = tokio::process::Command::new("rsync")
                .args([
                    "-a",
                    "--sparse",
                    "-e",
                    "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
                    &src_p.to_string_lossy(),
                    &format!("root@{host}:{dst_p}"),
                ])
                .output()
                .await
                .map_err(|e| format!("rsync failed: {e}"))?;
            if !rs.status.success() {
                return Err(format!("Pre-copy rsync failed: {}", String::from_utf8_lossy(&rs.stderr).trim()));
            }
        }
        let inc = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                &format!("cero vm start-incoming {vmid} 49152"),
            ])
            .output()
            .await
            .map_err(|e| format!("ssh start-incoming failed: {e}"))?;
        if !inc.status.success() {
            return Err(format!("Remote incoming start failed: {}", String::from_utf8_lossy(&inc.stderr).trim()));
        }
        #[cfg(not(unix))]
        {
            return Err(format!("Live migration of VM {vmid} requires Linux"));
        }
        #[cfg(unix)]
        {
        let qmp = Path::new(RUN_ROOT).join(format!("vm-{vmid}.qmp"));
        let mut stream = crate::kvm::connect_unix_async_timeout(&qmp, std::time::Duration::from_secs(3))
            .await
            .map_err(|e| format!("VM {vmid} QMP unavailable for live migration: {e}"))?;
        use tokio::io::AsyncReadExt;
        let mut buf = [0u8; 4096];
        let _ = tokio::time::timeout(std::time::Duration::from_millis(250), stream.read(&mut buf)).await;
        stream.write_all(b"{\"execute\":\"qmp_capabilities\"}\n").await.map_err(|e| e.to_string())?;
        let _ = tokio::time::timeout(std::time::Duration::from_millis(250), stream.read(&mut buf)).await;
        let cmd = format!(
            "{{\"execute\":\"migrate\",\"arguments\":{{\"uri\":\"tcp:{host}:49152\"}}}}\n"
        );
        stream.write_all(cmd.as_bytes()).await.map_err(|e| format!("QMP migrate failed: {e}"))?;
        let mut done = false;
        for _ in 0..600 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            if stream.write_all(b"{\"execute\":\"query-migrate\"}\n").await.is_err() {
                break;
            }
            if let Ok(Ok(n)) = tokio::time::timeout(std::time::Duration::from_secs(2), stream.read(&mut buf)).await {
                let txt = String::from_utf8_lossy(&buf[..n]);
                if txt.contains("\"completed\"") {
                    done = true;
                    break;
                }
                if txt.contains("\"failed\"") || txt.contains("\"cancelled\"") {
                    return Err(format!("Live migration failed on QMP: {}", txt.trim()));
                }
            }
        }
        if !done {
            return Err("Live migration timed out before QMP completion (source VM preserved)".into());
        }
        let _ = crate::kvm::stop_vm(vmid, true);
        let _ = fs::remove_file(&cfg);
        let _ = fs::remove_file(&efivars_q);
        let _ = fs::remove_file(&efivars_raw);
        for (src_p, _, is_shared) in &disk_transfers {
            if !*is_shared {
                let _ = fs::remove_file(src_p);
            }
        }
        let mut ha_list = list_ha_resources();
        if let Some(ent) = ha_list.iter_mut().find(|r| r.vmid == vmid && r.resource_type == "vm") {
            ent.owner_node = target_node.to_string();
            let _ = fs::write(ha_path(), serde_json::to_string_pretty(&ha_list).unwrap_or_default());
        }
        return Ok(format!("Live migration completed to {target_node} ({host}:49152)"));
        }
    }

    if list_vms().unwrap_or_default().iter().any(|v| v.config.id == vmid && v.status == "running") {
        return Err(format!("Stop VM {vmid} before offline migration or enable Online migration"));
    }
    for (src_p, dst_p, is_shared) in &disk_transfers {
        if *is_shared {
            continue;
        }
        let scp_disk = tokio::process::Command::new("scp")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &src_p.to_string_lossy(),
                &format!("root@{host}:{dst_p}"),
            ])
            .output()
            .await
            .map_err(|e| format!("scp disk failed: {e}"))?;
        if !scp_disk.status.success() {
            return Err(format!("scp disk failed ({}): {}", src_p.display(), String::from_utf8_lossy(&scp_disk.stderr).trim()));
        }
    }
    let _ = fs::remove_file(&cfg);
    let _ = fs::remove_file(&efivars_q);
    let _ = fs::remove_file(&efivars_raw);
    for (src_p, _, is_shared) in &disk_transfers {
        if !*is_shared {
            let _ = fs::remove_file(src_p);
        }
    }
    let mut ha_list = list_ha_resources();
    if let Some(ent) = ha_list.iter_mut().find(|r| r.vmid == vmid && r.resource_type == "vm") {
        ent.owner_node = target_node.to_string();
        let _ = fs::write(ha_path(), serde_json::to_string_pretty(&ha_list).unwrap_or_default());
    }
    let disk_cnt = if primary_is_rbd { disk_transfers.len() + 1 } else { disk_transfers.len() };
    Ok(format!("VM {vmid} migrated ({disk_cnt} disk(s)) to {target_node} ({host})"))
}

pub async fn sync_cluster_configs() -> Result<usize, String> {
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
    let _ = fs::write(&by_node_path, serde_json::to_string(&by_node).unwrap_or_default());

    let mut guest_ids: Vec<u32> = by_node.values().flatten().copied().collect();
    guest_ids.sort_unstable();
    guest_ids.dedup();
    let _ = fs::write("/var/lib/cero-ve/cluster-guests.json", serde_json::to_string(&guest_ids).unwrap_or_default());

    let prev_ver: u64 = fs::read_to_string("/etc/cero-ve/cluster.version")
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    let _ = fs::create_dir_all("/etc/cero-ve");
    let _ = fs::write("/etc/cero-ve/cluster.version", (prev_ver + 1).to_string());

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
        ("/etc/cero-ve/mappings.json", "/etc/cero-ve/mappings.json"),
        ("/etc/cero-ve/resource-pools.json", "/etc/cero-ve/resource-pools.json"),
        ("/etc/cero-ve/storage.json", "/etc/cero-ve/storage.json"),
        ("/etc/cero-ve/ha-watchdog.json", "/etc/cero-ve/ha-watchdog.json"),
        ("/etc/cero-ve/cluster.version", "/etc/cero-ve/cluster.version"),
        ("/etc/corosync/corosync.conf", "/etc/corosync/corosync.conf"),
        ("/etc/corosync/authkey", "/etc/corosync/authkey"),
    ];
    let ha_cfg_dir = ha_config_cache_dir();
    let _ = fs::create_dir_all(&ha_cfg_dir);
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
        let _ = tokio::process::Command::new("ssh")
            .args([
                "-o", "BatchMode=yes",
                "-o", "ConnectTimeout=5",
                "-o", "StrictHostKeyChecking=accept-new",
                &format!("root@{host}"),
                "mkdir -p /etc/corosync /etc/cero-ve /var/lib/cero-ve/ha-configs",
            ])
            .status()
            .await;
        let mut node_ok = false;
        for (src, dst) in sync_files.iter().map(|(a, b)| (*a, *b)).chain(dynamic_sync.iter().map(|(a, b)| (a.as_str(), b.as_str()))) {
            if !Path::new(src).exists() {
                continue;
            }
            let ok = tokio::process::Command::new("scp")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    src,
                    &format!("root@{host}:{dst}"),
                ])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                node_ok = true;
            }
        }
        if node_ok {
            let _ = tokio::process::Command::new("ssh")
                .args([
                    "-o", "BatchMode=yes",
                    "-o", "ConnectTimeout=5",
                    "-o", "StrictHostKeyChecking=accept-new",
                    &format!("root@{host}"),
                    "chmod 600 /etc/cero-ve/cifs-*.cred 2>/dev/null || true; cero storage sync-mounts >/dev/null 2>&1 || true",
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
    fn hardens_curl_headers_and_proxy_paths() {
        assert_eq!(
            curl_cfg_header("Cookie", "a=\"b\"\\c"),
            Some("header = \"Cookie: a=\\\"b\\\"\\\\c\"\n".to_string())
        );
        assert_eq!(curl_cfg_header("Cookie", "bad\nurl = http://evil"), None);
        assert!(validate_peer_proxy_path("/api/v1/vms/101/start").is_ok());
        assert!(validate_peer_proxy_path("/api/v1/vms/101/%2e%2e/%2e%2e/users").is_err());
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
    }
}
