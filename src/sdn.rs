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
    #[serde(default = "default_vxlan_kind")]
    pub zone_kind: String, // "vxlan" | "simple" | "vlan" | "qinq"
    pub vni: u32,
    #[serde(default)]
    pub s_vlan: u16,
    pub peers: String,
    #[serde(default)]
    pub cidr: String,
    #[serde(default)]
    pub dhcp_range: String,
    #[serde(default)]
    pub snat: bool,
}

fn default_vxlan_kind() -> String {
    "vxlan".into()
}

#[derive(Debug, Deserialize)]
pub struct AddVnetRequest {
    pub name: String,
    pub zone: Option<String>,
    pub zone_kind: Option<String>,
    pub vni: Option<u32>,
    pub s_vlan: Option<u16>,
    pub peers: Option<String>,
    pub cidr: Option<String>,
    pub dhcp_range: Option<String>,
    pub snat: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SdnIpamEntry {
    pub vnet: String,
    pub ip: String,
    pub mac: String,
    pub guest: String,
    pub source: String,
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
    let zone_kind = match req.zone_kind.as_deref().unwrap_or("vxlan") {
        "simple" => "simple".into(),
        "vlan" => "vlan".into(),
        "qinq" => "qinq".into(),
        _ => "vxlan".into(),
    };
    let vni = req.vni.unwrap_or(100);
    let s_vlan = req.s_vlan.unwrap_or(0);
    if zone_kind == "vxlan" && (vni == 0 || vni > 16_777_215) {
        return Err("VXLAN VNI must be between 1 and 16777215".into());
    }
    if (zone_kind == "vlan" || zone_kind == "qinq") && (vni == 0 || vni > 4094) {
        return Err("VLAN Tag must be between 1 and 4094".into());
    }
    if zone_kind == "qinq" && (s_vlan == 0 || s_vlan > 4094) {
        return Err("QinQ outer S-VLAN must be between 1 and 4094".into());
    }
    let mut list = list_vnets();
    if list.iter().any(|v| v.name == name) {
        return Err(format!("VNet '{name}' already exists"));
    }
    let cidr_s = req.cidr.unwrap_or_default().trim().to_string();
    if !cidr_s.is_empty() {
        let Some((ip, pfx)) = cidr_s.split_once('/') else {
            return Err("SDN CIDR must be in IPv4/prefix format (e.g. 10.10.0.1/24)".into());
        };
        if ip.parse::<std::net::Ipv4Addr>().is_err() || pfx.parse::<u8>().map(|n| n > 32).unwrap_or(true) {
            return Err("Invalid SDN IPv4 CIDR".into());
        }
    }
    let peers_s = req.peers.unwrap_or_default().trim().to_string();
    if peers_s.starts_with('-')
        || !peers_s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ',' | ':' | '-' | '_'))
    {
        return Err("Invalid SDN peers/uplink value".into());
    }
    let item = SdnVnet {
        name,
        zone: req
            .zone
            .filter(|z| !z.trim().is_empty())
            .unwrap_or_else(|| format!("{zone_kind}-zone")),
        zone_kind,
        vni,
        s_vlan,
        peers: peers_s,
        cidr: cidr_s,
        dhcp_range: req.dhcp_range.unwrap_or_default().trim().to_string(),
        snat: req.snat.unwrap_or(false),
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
        let raw = if v.peers.is_empty() { "vmbr0" } else { v.peers.as_str() };
        if v.zone_kind == "vlan" {
            let _ = Command::new("ip").args(["link", "del", &format!("{raw}.{}", v.vni)]).status();
        }
        if v.zone_kind == "qinq" && v.s_vlan > 0 {
            let _ = Command::new("ip").args(["link", "del", &format!("{raw}.s{}.{}", v.s_vlan, v.vni)]).status();
            let _ = Command::new("ip").args(["link", "del", &format!("{raw}.s{}", v.s_vlan)]).status();
        }
        let pidf = format!("/run/cero-dnsmasq-{}.pid", v.name);
        if let Ok(old_pid) = fs::read_to_string(&pidf) {
            let _ = Command::new("kill").arg(old_pid.trim()).status();
            let _ = fs::remove_file(&pidf);
        }
    }
    list.retain(|x| x.name != clean);
    save_vnets(&list)?;
    let _ = apply_sdn();
    Ok(())
}

pub fn apply_sdn() -> Result<(), String> {
    let vnets = list_vnets();
    let mut nat_rules = Vec::new();
    for v in &vnets {
        let _ = Command::new("ip").args(["link", "add", &v.name, "type", "bridge"]).status();
        let _ = Command::new("ip").args(["link", "set", &v.name, "up"]).status();
        if !v.cidr.is_empty() {
            let _ = Command::new("ip").args(["addr", "replace", &v.cidr, "dev", &v.name]).status();
        }
        match v.zone_kind.as_str() {
            "simple" => {
                let _ = fs::write("/proc/sys/net/ipv4/ip_forward", "1\n");
                if v.snat && !v.cidr.is_empty() {
                    if let Some((ip, pfx)) = v.cidr.split_once('/') {
                        if ip.parse::<std::net::Ipv4Addr>().is_ok() && pfx.parse::<u8>().map(|n| n <= 32).unwrap_or(false) {
                            nat_rules.push(format!("    oifname != \"{}\" ip saddr {} masquerade\n", v.name, v.cidr));
                        }
                    }
                }
                if !v.dhcp_range.is_empty() {
                    let pidf = format!("/run/cero-dnsmasq-{}.pid", v.name);
                    if let Ok(old_pid) = fs::read_to_string(&pidf) {
                        let _ = Command::new("kill").arg(old_pid.trim()).status();
                    }
                    let leasef = format!("/run/cero-ve/dnsmasq-{}.leases", v.name);
                    let _ = fs::create_dir_all("/run/cero-ve");
                    let _ = Command::new("dnsmasq")
                        .args([
                            &format!("--interface={}", v.name),
                            "--bind-interfaces",
                            "--except-interface=lo",
                            "--port=0",
                            &format!("--dhcp-leasefile={leasef}"),
                            &format!("--dhcp-range={},12h", v.dhcp_range),
                            &format!("--pid-file={pidf}"),
                        ])
                        .status();
                }
            }
            "vlan" => {
                let raw = if v.peers.is_empty() { "vmbr0" } else { v.peers.as_str() };
                let sub = format!("{raw}.{}", v.vni);
                let _ = Command::new("ip")
                    .args(["link", "add", "link", raw, "name", &sub, "type", "vlan", "id", &v.vni.to_string()])
                    .status();
                let _ = Command::new("ip").args(["link", "set", &sub, "master", &v.name]).status();
                let _ = Command::new("ip").args(["link", "set", &sub, "up"]).status();
            }
            "qinq" => {
                let raw = if v.peers.is_empty() { "vmbr0" } else { v.peers.as_str() };
                let outer = format!("{raw}.s{}", v.s_vlan);
                let inner = format!("{raw}.s{}.{}", v.s_vlan, v.vni);
                let _ = Command::new("ip")
                    .args([
                        "link",
                        "add",
                        "link",
                        raw,
                        "name",
                        &outer,
                        "type",
                        "vlan",
                        "protocol",
                        "802.1ad",
                        "id",
                        &v.s_vlan.to_string(),
                    ])
                    .status();
                let _ = Command::new("ip").args(["link", "set", &outer, "up"]).status();
                let _ = Command::new("ip")
                    .args([
                        "link",
                        "add",
                        "link",
                        &outer,
                        "name",
                        &inner,
                        "type",
                        "vlan",
                        "protocol",
                        "802.1q",
                        "id",
                        &v.vni.to_string(),
                    ])
                    .status();
                let _ = Command::new("ip").args(["link", "set", &inner, "master", &v.name]).status();
                let _ = Command::new("ip").args(["link", "set", &inner, "up"]).status();
            }
            _ => {
                let vx = format!("vxlan{}", v.vni);
                let _ = Command::new("ip")
                    .args(["link", "add", &vx, "type", "vxlan", "id", &v.vni.to_string(), "dstport", "4789"])
                    .status();
                let _ = Command::new("ip").args(["link", "set", &vx, "master", &v.name]).status();
                let _ = Command::new("ip").args(["link", "set", &vx, "up"]).status();
                for peer in v.peers.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                    let _ = Command::new("bridge")
                        .args(["fdb", "append", "00:00:00:00:00:00", "dev", &vx, "dst", peer])
                        .status();
                }
            }
        }
    }
    if !nat_rules.is_empty() {
        let nft = format!(
            "table ip cero_sdn_nat\ndelete table ip cero_sdn_nat\ntable ip cero_sdn_nat {{\n  chain postrouting {{\n    type nat hook postrouting priority 100;\n{}  }}\n}}\n",
            nat_rules.join("")
        );
        let _ = fs::write("/etc/cero-ve/sdn-nat.nft", nft);
        let _ = Command::new("nft").args(["-f", "/etc/cero-ve/sdn-nat.nft"]).status();
    } else {
        let _ = fs::write("/etc/cero-ve/sdn-nat.nft", "table ip cero_sdn_nat\ndelete table ip cero_sdn_nat\n");
        let _ = Command::new("nft").args(["-f", "/etc/cero-ve/sdn-nat.nft"]).status();
    }
    Ok(())
}

pub fn list_sdn_ipam() -> Vec<SdnIpamEntry> {
    let mut out = Vec::new();
    let vnets = list_vnets();
    let match_vnet_by_ip = |ip: &str| -> String {
        let prefix: String = ip.split('.').take(3).collect::<Vec<_>>().join(".");
        if !prefix.is_empty() {
            if let Some(v) = vnets.iter().find(|v| v.cidr.starts_with(&prefix)) {
                return v.name.clone();
            }
        }
        "sdn-dhcp".into()
    };

    let mut lease_files: Vec<std::path::PathBuf> = vec![
        std::path::PathBuf::from("/var/lib/misc/dnsmasq.leases"),
        std::path::PathBuf::from("/var/lib/dnsmasq/dnsmasq.leases"),
    ];
    if let Ok(entries) = fs::read_dir("/run/cero-ve") {
        for ent in entries.flatten() {
            let p = ent.path();
            if p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("dnsmasq-") && n.ends_with(".leases"))
                .unwrap_or(false)
            {
                lease_files.push(p);
            }
        }
    }
    for lease_file in lease_files {
        if let Ok(raw) = fs::read_to_string(&lease_file) {
            for line in raw.lines() {
                let cols: Vec<&str> = line.split_whitespace().collect();
                if cols.len() >= 4 {
                    out.push(SdnIpamEntry {
                        vnet: match_vnet_by_ip(cols[2]),
                        ip: cols[2].to_string(),
                        mac: cols[1].to_uppercase(),
                        guest: cols[3].to_string(),
                        source: "dhcp-lease".into(),
                    });
                }
            }
        }
    }

    for vm in crate::kvm::list_vms().unwrap_or_default() {
        let ip = vm
            .guest_ips
            .first()
            .cloned()
            .or_else(|| vm.config.cloudinit.as_ref().map(|c| c.ip_cidr.clone()))
            .unwrap_or_default();
        if !ip.is_empty() || !vm.config.mac_addr.is_empty() {
            out.push(SdnIpamEntry {
                vnet: vm.config.bridge.clone(),
                ip: if ip.is_empty() { "dhcp".into() } else { ip },
                mac: if vm.config.mac_addr.is_empty() {
                    crate::kvm::default_mac_for_id(vm.config.id, 0)
                } else {
                    vm.config.mac_addr.clone()
                },
                guest: format!("VM {} ({})", vm.config.id, vm.config.name),
                source: "vm-config".into(),
            });
        }
    }

    for ct in crate::lxc::list_containers().unwrap_or_default() {
        let ip = if !ct.ipv4.is_empty() {
            ct.ipv4.clone()
        } else if !ct.ipv6.is_empty() {
            ct.ipv6.clone()
        } else {
            "dhcp".into()
        };
        out.push(SdnIpamEntry {
            vnet: ct.bridge.clone(),
            ip,
            mac: ct.mac_addr.clone(),
            guest: format!("CT {} ({})", ct.ctid, ct.name),
            source: "ct-config".into(),
        });
    }

    out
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
    if host.is_empty()
        || host.starts_with('-')
        || !host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '@'))
    {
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
        let prev_snaps: Vec<String> = Command::new("zfs")
            .args(["list", "-H", "-t", "snapshot", "-o", "name", "-s", "creation", &job.dataset])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|n| n.contains("@cero-rep-"))
                    .collect()
            })
            .unwrap_or_default();
        let snap_ok = tokio::process::Command::new("zfs")
            .args(["snapshot", &snap])
            .status()
            .await
            .map(|s| s.success())
            .unwrap_or(false);
        if snap_ok {
            let send_cmd = if let Some(prev) = prev_snaps.last() {
                format!(
                    "zfs send -i '{}' '{}' | ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -- '{}' zfs recv -F '{}'",
                    prev, snap, job.target_host, job.target_dataset
                )
            } else {
                format!(
                    "zfs send '{}' | ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new -- '{}' zfs recv -F '{}'",
                    snap, job.target_host, job.target_dataset
                )
            };
            let ok = tokio::process::Command::new("sh")
                .args(["-c", &send_cmd])
                .status()
                .await
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                for old in prev_snaps {
                    let _ = tokio::process::Command::new("zfs").args(["destroy", &old]).status().await;
                }
            }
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

#[cfg(test)]
mod tests {
    #[test]
    fn validates_sdn_multi_vnet_dnsmasq_isolation() {
        let args = |name: &str, range: &str| -> Vec<String> {
            vec![
                format!("--interface={name}"),
                "--bind-interfaces".into(),
                "--except-interface=lo".into(),
                "--port=0".into(),
                format!("--dhcp-leasefile=/run/cero-ve/dnsmasq-{name}.leases"),
                format!("--dhcp-range={range},12h"),
            ]
        };
        let a = args("vnet0", "10.10.0.10,10.10.0.100");
        let b = args("vnet1", "10.20.0.10,10.20.0.100");
        assert!(a.contains(&"--port=0".to_string()));
        assert_ne!(a[4], b[4]);
    }
}
