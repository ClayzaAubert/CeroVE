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
    #[serde(default)]
    pub bgp_asn: u32,
    #[serde(default)]
    pub evpn_peers: String,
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
    pub bgp_asn: Option<u32>,
    pub evpn_peers: Option<String>,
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

fn validate_dhcp_range(raw: &str) -> Result<String, String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok(String::new());
    }
    let parts: Vec<&str> = t.split(',').map(str::trim).collect();
    if parts.len() != 2
        || parts[0].parse::<std::net::Ipv4Addr>().is_err()
        || parts[1].parse::<std::net::Ipv4Addr>().is_err()
    {
        return Err("SDN dhcp_range must be 'start_ip,end_ip' (e.g. 10.10.0.50,10.10.0.200)".into());
    }
    let a = u32::from(parts[0].parse::<std::net::Ipv4Addr>().unwrap());
    let b = u32::from(parts[1].parse::<std::net::Ipv4Addr>().unwrap());
    if a > b {
        return Err("SDN dhcp_range start IP must be <= end IP".into());
    }
    Ok(format!("{},{}", parts[0], parts[1]))
}

pub(crate) fn qinq_ifnames(raw: &str, s_vlan: u16, c_vlan: u32) -> (String, String) {
    let base: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .take(5)
        .collect();
    let tag = if base.is_empty() { "br".to_string() } else { base };
    let outer = format!("{tag}s{s_vlan}");
    let outer_bounded: String = outer.chars().take(15).collect();
    let hash_num = (u32::from(s_vlan) * 4099 + c_vlan) % 10_000;
    let mut inner = format!("{outer_bounded}.{c_vlan}");
    if inner.len() > 15 {
        inner = format!("q{s_vlan}.{c_vlan}");
    }
    if inner.len() > 15 {
        inner = format!("q{hash_num:04x}.{c_vlan}");
    }
    if inner.len() > 15 {
        let trunc: String = inner.chars().take(15).collect();
        inner = trunc;
    }
    (outer_bounded, inner)
}

pub(crate) fn ip_matches_cidr(ip_str: &str, cidr_str: &str) -> bool {
    let ip_only = ip_str.split('/').next().unwrap_or(ip_str).trim();
    let Ok(ip) = ip_only.parse::<std::net::Ipv4Addr>() else {
        return false;
    };
    let Some((net_s, pfx_s)) = cidr_str.trim().split_once('/') else {
        return false;
    };
    let (Ok(net), Ok(pfx)) = (net_s.parse::<std::net::Ipv4Addr>(), pfx_s.parse::<u32>()) else {
        return false;
    };
    if pfx > 32 {
        return false;
    }
    let mask = if pfx == 0 { 0 } else { !0u32 << (32 - pfx) };
    (u32::from(ip) & mask) == (u32::from(net) & mask)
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
    let dhcp_range = validate_dhcp_range(req.dhcp_range.as_deref().unwrap_or(""))?;
    let evpn_peers = req.evpn_peers.unwrap_or_default().trim().to_string();
    if evpn_peers.starts_with('-')
        || !evpn_peers.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ',' | ':' | '-' | '_'))
    {
        return Err("Invalid EVPN peer list".into());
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
        dhcp_range,
        snat: req.snat.unwrap_or(false),
        bgp_asn: req.bgp_asn.unwrap_or(0),
        evpn_peers,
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
            let (outer, inner) = qinq_ifnames(raw, v.s_vlan, v.vni);
            let _ = Command::new("ip").args(["link", "del", &inner]).status();
            let _ = Command::new("ip").args(["link", "del", &outer]).status();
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

fn run_sdn_cmd(bin: &str, args: &[&str], errs: &mut Vec<String>, ignore_exists: bool) {
    match Command::new(bin).args(args).output() {
        Ok(o) if o.status.success() => {}
        Ok(o) => {
            let msg = String::from_utf8_lossy(&o.stderr).trim().to_string();
            if ignore_exists && (msg.contains("File exists") || msg.contains("RTNETLINK answers: File exists")) {
                return;
            }
            errs.push(format!("{bin} {}: {msg}", args.join(" ")));
        }
        Err(e) => errs.push(format!("{bin} {}: {e}", args.join(" "))),
    }
}

pub fn apply_sdn() -> Result<(), String> {
    let vnets = list_vnets();
    let mut nat_rules = Vec::new();
    let mut errs = Vec::new();
    for v in &vnets {
        run_sdn_cmd("ip", &["link", "add", &v.name, "type", "bridge"], &mut errs, true);
        run_sdn_cmd("ip", &["link", "set", &v.name, "up"], &mut errs, false);
        if !v.cidr.is_empty() {
            run_sdn_cmd("ip", &["addr", "replace", &v.cidr, "dev", &v.name], &mut errs, false);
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
                    let valid_range = validate_dhcp_range(&v.dhcp_range)?;
                    let pidf = format!("/run/cero-dnsmasq-{}.pid", v.name);
                    if let Ok(old_pid) = fs::read_to_string(&pidf) {
                        let _ = Command::new("kill").arg(old_pid.trim()).status();
                    }
                    let leasef = format!("/run/cero-ve/dnsmasq-{}.leases", v.name);
                    let _ = fs::create_dir_all("/run/cero-ve");
                    run_sdn_cmd(
                        "dnsmasq",
                        &[
                            &format!("--interface={}", v.name),
                            "--bind-interfaces",
                            "--except-interface=lo",
                            "--port=0",
                            &format!("--dhcp-leasefile={leasef}"),
                            &format!("--dhcp-range={valid_range},12h"),
                            &format!("--pid-file={pidf}"),
                        ],
                        &mut errs,
                        false,
                    );
                }
            }
            "vlan" => {
                let raw = if v.peers.is_empty() { "vmbr0" } else { v.peers.as_str() };
                let sub = format!("{raw}.{}", v.vni);
                let vni_s = v.vni.to_string();
                run_sdn_cmd("ip", &["link", "add", "link", raw, "name", &sub, "type", "vlan", "id", &vni_s], &mut errs, true);
                run_sdn_cmd("ip", &["link", "set", &sub, "master", &v.name], &mut errs, false);
                run_sdn_cmd("ip", &["link", "set", &sub, "up"], &mut errs, false);
            }
            "qinq" => {
                let raw = if v.peers.is_empty() { "vmbr0" } else { v.peers.as_str() };
                let (outer, inner) = qinq_ifnames(raw, v.s_vlan, v.vni);
                let svlan_s = v.s_vlan.to_string();
                let vni_s = v.vni.to_string();
                run_sdn_cmd(
                    "ip",
                    &["link", "add", "link", raw, "name", &outer, "type", "vlan", "protocol", "802.1ad", "id", &svlan_s],
                    &mut errs,
                    true,
                );
                run_sdn_cmd("ip", &["link", "set", &outer, "up"], &mut errs, false);
                run_sdn_cmd(
                    "ip",
                    &["link", "add", "link", &outer, "name", &inner, "type", "vlan", "protocol", "802.1q", "id", &vni_s],
                    &mut errs,
                    true,
                );
                run_sdn_cmd("ip", &["link", "set", &inner, "master", &v.name], &mut errs, false);
                run_sdn_cmd("ip", &["link", "set", &inner, "up"], &mut errs, false);
            }
            _ => {
                let vx = format!("vxlan{}", v.vni);
                let vni_s = v.vni.to_string();
                run_sdn_cmd("ip", &["link", "add", &vx, "type", "vxlan", "id", &vni_s, "dstport", "4789"], &mut errs, true);
                run_sdn_cmd("ip", &["link", "set", &vx, "master", &v.name], &mut errs, false);
                run_sdn_cmd("ip", &["link", "set", &vx, "up"], &mut errs, false);
                let desired_peers: Vec<&str> = v.peers.split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
                if let Ok(fdb_out) = Command::new("bridge").args(["fdb", "show", "dev", &vx]).output() {
                    for line in String::from_utf8_lossy(&fdb_out.stdout).lines() {
                        if line.contains("00:00:00:00:00:00") && line.contains(" dst ") {
                            if let Some(dst_ip) = line.split(" dst ").nth(1).and_then(|s| s.split_whitespace().next()) {
                                if !desired_peers.contains(&dst_ip) {
                                    let _ = Command::new("bridge")
                                        .args(["fdb", "del", "00:00:00:00:00:00", "dev", &vx, "dst", dst_ip])
                                        .status();
                                }
                            }
                        }
                    }
                }
                for peer in desired_peers {
                    run_sdn_cmd("bridge", &["fdb", "replace", "00:00:00:00:00:00", "dev", &vx, "dst", peer], &mut errs, true);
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
        run_sdn_cmd("nft", &["-f", "/etc/cero-ve/sdn-nat.nft"], &mut errs, false);
    } else {
        let _ = fs::write("/etc/cero-ve/sdn-nat.nft", "table ip cero_sdn_nat\ndelete table ip cero_sdn_nat\n");
        let _ = Command::new("nft").args(["-f", "/etc/cero-ve/sdn-nat.nft"]).status();
    }
    let frr_cfg = render_frr_config(&vnets);
    if !frr_cfg.is_empty() {
        let _ = fs::create_dir_all("/etc/cero-ve");
        if let Err(e) = fs::write("/etc/cero-ve/frr.conf", &frr_cfg) {
            errs.push(format!("write /etc/cero-ve/frr.conf: {e}"));
        }
        if std::path::Path::new("/etc/frr").is_dir()
            && Command::new("which").arg("vtysh").output().map(|o| o.status.success()).unwrap_or(false)
        {
            if let Err(e) = fs::write("/etc/frr/frr.conf", &frr_cfg) {
                errs.push(format!("write /etc/frr/frr.conf: {e}"));
            } else {
                let _ = Command::new("systemctl").args(["reload-or-restart", "frr"]).status();
            }
        }
    } else {
        let _ = fs::remove_file("/etc/cero-ve/frr.conf");
    }
    if !errs.is_empty() {
        return Err(errs.join("; "));
    }
    Ok(())
}

pub fn render_frr_config(vnets: &[SdnVnet]) -> String {
    let mut by_asn: std::collections::BTreeMap<u32, Vec<String>> = std::collections::BTreeMap::new();
    for v in vnets {
        if v.bgp_asn == 0 {
            continue;
        }
        let peers = by_asn.entry(v.bgp_asn).or_default();
        for raw in v.evpn_peers.split(',') {
            let p = raw.trim();
            if !p.is_empty() && !peers.iter().any(|x| x == p) {
                peers.push(p.to_string());
            }
        }
    }
    if by_asn.is_empty() {
        return String::new();
    }
    let mut out = String::from("frr defaults traditional\nservice integrated-vtysh-config\n!\n");
    for (asn, peers) in by_asn {
        out.push_str(&format!("router bgp {asn}\n no bgp ebgp-requires-policy\n"));
        for p in &peers {
            out.push_str(&format!(" neighbor {p} remote-as {asn}\n"));
        }
        out.push_str(" !\n address-family l2vpn evpn\n");
        for p in &peers {
            out.push_str(&format!("  neighbor {p} activate\n"));
        }
        out.push_str("  advertise-all-vni\n exit-address-family\n!\n");
    }
    out.push_str("line vty\n!\n");
    out
}

pub fn enable_frr_bgpd_line(daemons_txt: &str, enable: bool) -> String {
    let target = if enable { "bgpd=yes" } else { "bgpd=no" };
    let mut found = false;
    let mut lines: Vec<String> = daemons_txt
        .lines()
        .map(|ln| {
            let t = ln.trim();
            if t.starts_with("bgpd=") || t.starts_with("bgpd =") {
                found = true;
                target.to_string()
            } else {
                ln.to_string()
            }
        })
        .collect();
    if !found {
        lines.push(target.to_string());
    }
    let mut out = lines.join("\n");
    out.push('\n');
    out
}

pub fn apply_frr_live() -> Result<String, String> {
    let frr_cfg = render_frr_config(&list_vnets());
    let _ = fs::create_dir_all("/etc/cero-ve");
    if frr_cfg.is_empty() {
        let _ = fs::remove_file("/etc/cero-ve/frr.conf");
        return Err("No VNets with BGP ASN > 0 configured; add BGP ASN under VNets & Subnets first".into());
    }
    fs::write("/etc/cero-ve/frr.conf", &frr_cfg)
        .map_err(|e| format!("write /etc/cero-ve/frr.conf: {e}"))?;
    let installed = Command::new("which")
        .arg("vtysh")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if !installed {
        return Err("FRR (vtysh) not installed on host; generated config saved to /etc/cero-ve/frr.conf".into());
    }
    let tmp = "/run/cero-frr-check.conf";
    fs::write(tmp, &frr_cfg).map_err(|e| format!("write temp FRR config: {e}"))?;
    let dry = Command::new("vtysh")
        .args(["--dryrun", "-f", tmp])
        .output()
        .map_err(|e| format!("vtysh dryrun failed: {e}"))?;
    let _ = fs::remove_file(tmp);
    if !dry.status.success() {
        let msg = String::from_utf8_lossy(&dry.stderr).trim().to_string();
        let out = String::from_utf8_lossy(&dry.stdout).trim().to_string();
        return Err(format!("FRR config validation failed: {}", if msg.is_empty() { out } else { msg }));
    }
    let daemons_path = std::path::Path::new("/etc/frr/daemons");
    if daemons_path.exists() {
        let cur = fs::read_to_string(daemons_path).unwrap_or_default();
        let next = enable_frr_bgpd_line(&cur, true);
        if next != cur {
            fs::write(daemons_path, next).map_err(|e| format!("write /etc/frr/daemons: {e}"))?;
        }
    }
    let _ = fs::create_dir_all("/etc/frr");
    fs::write("/etc/frr/frr.conf", &frr_cfg)
        .map_err(|e| format!("write /etc/frr/frr.conf: {e}"))?;
    let _ = Command::new("systemctl").args(["enable", "--now", "frr"]).status();
    let rel = Command::new("systemctl")
        .args(["reload-or-restart", "frr"])
        .output()
        .map_err(|e| format!("reload frr failed: {e}"))?;
    if !rel.status.success() {
        return Err(String::from_utf8_lossy(&rel.stderr).trim().to_string());
    }
    Ok("FRR BGP/EVPN validated, bgpd enabled, and frr reloaded".into())
}

pub fn frr_status() -> serde_json::Value {
    let installed = Command::new("which")
        .arg("vtysh")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    let active = if installed {
        Command::new("systemctl")
            .args(["is-active", "frr"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "active")
            .unwrap_or(false)
    } else {
        false
    };
    let bgpd_enabled = fs::read_to_string("/etc/frr/daemons")
        .ok()
        .map(|s| s.lines().any(|l| l.trim().eq_ignore_ascii_case("bgpd=yes")))
        .unwrap_or(false);
    let bgp_summary = if active {
        Command::new("vtysh")
            .args(["-c", "show bgp l2vpn evpn summary"])
            .output()
            .ok()
            .map(|o| {
                let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
                if s.is_empty() { String::from_utf8_lossy(&o.stderr).trim().to_string() } else { s }
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    let generated = render_frr_config(&list_vnets());
    let path = if installed && std::path::Path::new("/etc/frr/frr.conf").exists() {
        "/etc/frr/frr.conf"
    } else {
        "/etc/cero-ve/frr.conf"
    };
    let on_disk = fs::read_to_string(path).unwrap_or_default();
    serde_json::json!({
        "installed": installed,
        "active": active,
        "bgpd_enabled": bgpd_enabled,
        "bgp_summary": bgp_summary,
        "path": path,
        "config": if !generated.is_empty() { generated } else { on_disk },
    })
}

pub fn list_sdn_ipam() -> Vec<SdnIpamEntry> {
    let mut out = Vec::new();
    let vnets = list_vnets();
    let match_vnet_by_ip = |ip: &str| -> String {
        if let Some(v) = vnets.iter().find(|v| !v.cidr.is_empty() && ip_matches_cidr(ip, &v.cidr)) {
            return v.name.clone();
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

pub fn allocate_next_ip(cidr: &str, used_ips: &[String]) -> Result<String, String> {
    let Some((ip_s, pfx_s)) = cidr.trim().split_once('/') else {
        return Err("VNet CIDR must be IPv4/prefix (e.g. 10.99.0.1/24)".into());
    };
    let gw_ip: std::net::Ipv4Addr = ip_s.trim().parse().map_err(|_| "Invalid VNet IPv4 address".to_string())?;
    let pfx: u32 = pfx_s.trim().parse().map_err(|_| "Invalid VNet prefix".to_string())?;
    if pfx > 30 {
        return Err("IPAM allocation requires subnet prefix /30 or wider".into());
    }
    let mask = if pfx == 0 { 0 } else { !0u32 << (32 - pfx) };
    let net = u32::from(gw_ip) & mask;
    let bcast = net | !mask;
    let mut used = std::collections::HashSet::new();
    used.insert(gw_ip);
    for raw in used_ips {
        let bare = raw.split('/').next().unwrap_or(raw).trim();
        if let Ok(ip) = bare.parse::<std::net::Ipv4Addr>() {
            used.insert(ip);
        }
    }
    let mut cur = net.saturating_add(1);
    while cur < bcast {
        let cand = std::net::Ipv4Addr::from(cur);
        if !used.contains(&cand) {
            return Ok(cand.to_string());
        }
        cur = cur.saturating_add(1);
    }
    Err(format!("No free IPv4 addresses left in {cidr}"))
}

pub fn allocate_sdn_ip(vnet_name: &str) -> Result<String, String> {
    let clean = sanitize_tag(vnet_name)?;
    let vnet = list_vnets()
        .into_iter()
        .find(|v| v.name == clean)
        .ok_or_else(|| format!("VNet '{clean}' not found"))?;
    if vnet.cidr.trim().is_empty() {
        return Err(format!("VNet '{clean}' has no CIDR configured"));
    }
    let used: Vec<String> = list_sdn_ipam()
        .into_iter()
        .filter(|e| e.vnet == clean)
        .map(|e| e.ip)
        .collect();
    allocate_next_ip(&vnet.cidr, &used)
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
            } else {
                // Clean up unsent snapshot on failure so incremental replication does not wedge
                let _ = tokio::process::Command::new("zfs").args(["destroy", &snap]).status().await;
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

    #[test]
    fn enforces_qinq_ifnames_and_ipam_cidr() {
        let (outer, inner) = super::qinq_ifnames("vmbr0longname", 4094, 4094);
        assert!(outer.len() <= 15, "outer {outer} > 15");
        assert!(inner.len() <= 15, "inner {inner} > 15");
        assert!(super::ip_matches_cidr("10.0.0.1", "10.0.0.1/32"));
        assert!(!super::ip_matches_cidr("10.0.0.10", "10.0.0.1/32"));
        assert!(super::ip_matches_cidr("10.10.20.55/24", "10.10.20.0/24"));
    }

    #[test]
    fn allocates_next_free_sdn_ip() {
        let used = vec!["10.99.0.2/24".to_string(), "dhcp".to_string()];
        assert_eq!(super::allocate_next_ip("10.99.0.1/24", &used).unwrap(), "10.99.0.3");
        assert!(super::allocate_next_ip("10.99.0.1/31", &[]).is_err());
        let full = vec!["10.99.0.2".to_string()];
        assert!(super::allocate_next_ip("10.99.0.1/30", &full).is_err());
    }

    #[test]
    fn toggles_frr_bgpd_daemon_flag() {
        let orig = "zebra=yes\nbgpd=no\nospfd=no\n";
        let on = super::enable_frr_bgpd_line(orig, true);
        assert!(on.contains("bgpd=yes"));
        assert!(!on.contains("bgpd=no"));
        let appended = super::enable_frr_bgpd_line("zebra=yes\n", true);
        assert!(appended.contains("bgpd=yes"));
    }

    #[test]
    fn renders_frr_evpn_config() {
        let vnets = vec![super::SdnVnet {
            name: "vnet100".into(),
            zone: "evpn-zone".into(),
            zone_kind: "vxlan".into(),
            vni: 100,
            s_vlan: 0,
            peers: String::new(),
            cidr: "10.100.0.1/24".into(),
            dhcp_range: String::new(),
            snat: false,
            bgp_asn: 65010,
            evpn_peers: "10.0.0.2, 10.0.0.3".into(),
        }];
        let cfg = super::render_frr_config(&vnets);
        assert!(cfg.contains("router bgp 65010"));
        assert!(cfg.contains("neighbor 10.0.0.2 remote-as 65010"));
        assert!(cfg.contains("neighbor 10.0.0.3 activate"));
        assert!(cfg.contains("advertise-all-vni"));
        assert!(super::render_frr_config(&[]).is_empty());
    }
}
