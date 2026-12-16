use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

use crate::kvm::sanitize_tag;

#[derive(Debug, Clone, Serialize)]
pub struct NetInterfaceView {
    pub name: String,
    pub kind: String,
    pub state: String,
    pub mac: String,
    pub ipv4: Vec<String>,
    pub ipv6: Vec<String>,
    pub gateway: String,
    pub ipv6_gateway: String,
    pub dhcp: bool,
    pub ports: String,
    pub autostart: bool,
    pub vlan_aware: bool,
    pub mtu: Option<u32>,
    pub comment: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateInterfaceRequest {
    pub cidr: Option<String>,
    pub gateway: Option<String>,
    pub ipv6_cidr: Option<String>,
    pub ipv6_gateway: Option<String>,
    pub dhcp: Option<bool>,
    pub ports: Option<String>,
    pub vlan_aware: Option<bool>,
    pub autostart: Option<bool>,
    pub mtu: Option<u32>,
    pub comment: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateBridgeRequest {
    pub name: String,
    pub ports: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
    pub ipv6_cidr: Option<String>,
    pub vlan_aware: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct CreateBondRequest {
    pub name: String,
    pub slaves: String,
    pub mode: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
    pub xmit_hash_policy: Option<String>,
    pub lacp_rate: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateVlanRequest {
    pub name: String,
    pub raw_device: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
}

#[derive(Default)]
struct IfaceConfigMeta {
    autostart: bool,
    gateway: String,
    ipv6_gateway: String,
    dhcp: bool,
    ports: String,
    vlan_aware: bool,
    mtu: Option<u32>,
    comment: String,
}

fn parse_interfaces_meta() -> std::collections::HashMap<String, IfaceConfigMeta> {
    parse_interfaces_meta_str(&read_staged_or_active())
}

fn parse_interfaces_meta_str(raw: &str) -> std::collections::HashMap<String, IfaceConfigMeta> {
    let mut map: std::collections::HashMap<String, IfaceConfigMeta> = std::collections::HashMap::new();
    let mut current: Option<(String, bool)> = None;
    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if let Some(name) = t.strip_prefix("auto ").map(str::trim) {
            for iface in name.split_whitespace() {
                map.entry(iface.to_string()).or_default().autostart = true;
            }
            continue;
        }
        if let Some(rest) = t.strip_prefix("iface ") {
            let mut cols = rest.split_whitespace();
            if let Some(iface) = cols.next() {
                let family = cols.next().unwrap_or("");
                let method = cols.next().unwrap_or("");
                let is_v6 = family == "inet6";
                let entry = map.entry(iface.to_string()).or_default();
                if !is_v6 && method == "dhcp" {
                    entry.dhcp = true;
                }
                current = Some((iface.to_string(), is_v6));
            }
            continue;
        }
        if t.starts_with("source") || t.starts_with("mapping ") || t.starts_with("allow-") {
            current = None;
            continue;
        }
        if let Some((ref cur, is_v6)) = current {
            let meta = map.entry(cur.clone()).or_default();
            if let Some(v) = t.strip_prefix("gateway ") {
                if is_v6 {
                    meta.ipv6_gateway = v.trim().to_string();
                } else {
                    meta.gateway = v.trim().to_string();
                }
            } else if let Some(v) = t.strip_prefix("bridge-ports ").or_else(|| t.strip_prefix("bond-slaves ")) {
                meta.ports = v.trim().to_string();
            } else if let Some(v) = t.strip_prefix("bridge-vlan-aware ") {
                meta.vlan_aware = v.trim() == "yes";
            } else if let Some(v) = t.strip_prefix("mtu ") {
                meta.mtu = v.trim().parse::<u32>().ok();
            } else if let Some(v) = t.strip_prefix("#") {
                if meta.comment.is_empty() {
                    meta.comment = v.trim().to_string();
                }
            }
        }
    }
    map
}

pub fn list_interfaces() -> Vec<NetInterfaceView> {
    let Ok(out) = Command::new("ip").args(["-j", "addr"]).output() else {
        return Vec::new();
    };
    let Ok(raw) = serde_json::from_slice::<Vec<serde_json::Value>>(&out.stdout) else {
        return Vec::new();
    };
    let cfg_meta = parse_interfaces_meta();
    let mut list = Vec::new();
    for item in raw {
        let name = item.get("ifname").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if name.is_empty() || name == "lo" {
            continue;
        }
        let state = item.get("operstate").and_then(|v| v.as_str()).unwrap_or("UNKNOWN").to_string();
        let mac = item.get("address").and_then(|v| v.as_str()).unwrap_or("-").to_string();
        let live_mtu = item.get("mtu").and_then(|v| v.as_u64()).map(|v| v as u32);
        let kind = if Path::new(&format!("/sys/class/net/{name}/bridge")).is_dir() {
            "bridge"
        } else if Path::new(&format!("/sys/class/net/{name}/bonding")).is_dir() {
            "bond"
        } else if name.contains('.') {
            "vlan"
        } else {
            "nic"
        }
        .to_string();
        let mut ipv4 = Vec::new();
        let mut ipv6 = Vec::new();
        if let Some(addrs) = item.get("addr_info").and_then(|v| v.as_array()) {
            for a in addrs {
                let fam = a.get("family").and_then(|v| v.as_str());
                if let (Some(local), Some(prefix)) = (
                    a.get("local").and_then(|v| v.as_str()),
                    a.get("prefixlen").and_then(|v| v.as_u64()),
                ) {
                    if fam == Some("inet") {
                        ipv4.push(format!("{local}/{prefix}"));
                    } else if fam == Some("inet6") && !local.starts_with("fe80:") {
                        ipv6.push(format!("{local}/{prefix}"));
                    }
                }
            }
        }
        let meta = cfg_meta.get(&name);
        list.push(NetInterfaceView {
            name,
            kind,
            state,
            mac,
            ipv4,
            ipv6,
            gateway: meta.map(|m| m.gateway.clone()).unwrap_or_default(),
            ipv6_gateway: meta.map(|m| m.ipv6_gateway.clone()).unwrap_or_default(),
            dhcp: meta.map(|m| m.dhcp).unwrap_or(false),
            ports: meta.map(|m| m.ports.clone()).unwrap_or_default(),
            autostart: meta.map(|m| m.autostart).unwrap_or(false),
            vlan_aware: meta.map(|m| m.vlan_aware).unwrap_or(false),
            mtu: meta.and_then(|m| m.mtu).or(live_mtu),
            comment: meta.map(|m| m.comment.clone()).unwrap_or_default(),
        });
    }
    list
}

const NET_ACTIVE: &str = "/etc/network/interfaces";
const NET_STAGED: &str = "/etc/network/interfaces.new";

fn read_staged_or_active() -> String {
    if std::path::Path::new(NET_STAGED).exists() {
        fs::read_to_string(NET_STAGED).unwrap_or_default()
    } else {
        fs::read_to_string(NET_ACTIVE).unwrap_or_default()
    }
}

pub fn get_network_pending_diff() -> String {
    if !std::path::Path::new(NET_STAGED).exists() {
        return String::new();
    }
    if let Ok(out) = Command::new("diff").args(["-u", NET_ACTIVE, NET_STAGED]).output() {
        let txt = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !txt.is_empty() {
            return txt;
        }
    }
    fs::read_to_string(NET_STAGED).unwrap_or_default()
}

pub fn revert_network_pending() -> Result<(), String> {
    if std::path::Path::new(NET_STAGED).exists() {
        fs::remove_file(NET_STAGED).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn add_bridge(req: CreateBridgeRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    if !name.starts_with("vmbr") && !name.starts_with("br") {
        return Err("Bridge name must start with 'vmbr' or 'br' (e.g. vmbr1)".into());
    }
    let existing = read_staged_or_active();
    if existing.contains(&format!("iface {name} ")) {
        return Err(format!("Interface {name} already exists"));
    }

    let ports = req.ports.as_deref().unwrap_or("none").trim();
    let ports_clean = if ports.is_empty() { "none" } else { ports };
    let valid_token = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | ' '))
    };
    if !valid_token(ports_clean) {
        return Err("Invalid bridge ports value".into());
    }

    let mut stanza = format!("\nauto {name}\n");
    if let Some(cidr) = req.cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_token(cidr) {
            return Err("Invalid CIDR address".into());
        }
        stanza.push_str(&format!("iface {name} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !valid_token(gw) {
                return Err("Invalid gateway address".into());
            }
            stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else {
        stanza.push_str(&format!("iface {name} inet manual\n"));
    }
    stanza.push_str(&format!(
        "    bridge-ports {ports_clean}\n    bridge-stp off\n    bridge-fd 0\n"
    ));
    if req.vlan_aware.unwrap_or(false) {
        stanza.push_str("    bridge-vlan-aware yes\n    bridge-vids 2-4094\n");
    }
    if let Some(v6) = req.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_token(v6) {
            return Err("Invalid IPv6 CIDR address".into());
        }
        stanza.push_str(&format!("\niface {name} inet6 static\n    address {v6}\n"));
    }

    let mut updated = existing;
    updated.push_str(&stanza);
    fs::write(NET_STAGED, updated).map_err(|e| format!("Failed writing {NET_STAGED}: {e}"))?;
    Ok(())
}

pub fn add_bond(req: CreateBondRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    if !name.starts_with("bond") {
        return Err("Bond name must start with 'bond' (e.g. bond0)".into());
    }
    let mode = match req.mode.as_deref().unwrap_or("802.3ad") {
        m @ ("802.3ad" | "active-backup" | "balance-rr" | "balance-xor" | "balance-tlb" | "balance-alb") => m,
        _ => return Err("Unsupported bond mode".into()),
    };
    let slaves = req.slaves.trim();
    if slaves.is_empty() || !slaves.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.')) {
        return Err("Invalid bond slaves list".into());
    }
    let existing = read_staged_or_active();
    if existing.contains(&format!("iface {name} ")) {
        return Err(format!("Interface {name} already exists"));
    }
    let valid_token = |s: &str| {
        !s.contains('\n')
            && !s.contains('\r')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | ' '))
    };
    let mut stanza = format!("\nauto {name}\n");
    if let Some(cidr) = req.cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_token(cidr) {
            return Err("Invalid CIDR address".into());
        }
        stanza.push_str(&format!("iface {name} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !valid_token(gw) {
                return Err("Invalid gateway address".into());
            }
            stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else {
        stanza.push_str(&format!("iface {name} inet manual\n"));
    }
    stanza.push_str(&format!("    bond-slaves {slaves}\n    bond-miimon 100\n    bond-mode {mode}\n"));
    if let Some(policy) = req.xmit_hash_policy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !matches!(policy, "layer2" | "layer2+3" | "layer3+4" | "encap2+3" | "encap3+4") {
            return Err("Invalid bond-xmit-hash-policy".into());
        }
        stanza.push_str(&format!("    bond-xmit-hash-policy {policy}\n"));
    }
    if let Some(rate) = req.lacp_rate.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !matches!(rate, "slow" | "fast" | "0" | "1") {
            return Err("Invalid bond-lacp-rate".into());
        }
        stanza.push_str(&format!("    bond-lacp-rate {rate}\n"));
    }
    fs::write(NET_STAGED, format!("{existing}{stanza}")).map_err(|e| e.to_string())
}

pub fn add_vlan(req: CreateVlanRequest) -> Result<(), String> {
    let name = req.name.trim();
    if name.is_empty() || !name.contains('.') || !name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) {
        return Err("VLAN interface must look like vmbr0.10 or enp0s3.20".into());
    }
    let existing = read_staged_or_active();
    if existing.contains(&format!("iface {name} ")) {
        return Err(format!("Interface {name} already exists"));
    }
    let valid_token = |s: &str| {
        !s.contains('\n')
            && !s.contains('\r')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | ' '))
    };
    let mut stanza = format!("\nauto {name}\n");
    if let Some(cidr) = req.cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_token(cidr) {
            return Err("Invalid CIDR address".into());
        }
        stanza.push_str(&format!("iface {name} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !valid_token(gw) {
                return Err("Invalid gateway address".into());
            }
            stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else {
        stanza.push_str(&format!("iface {name} inet manual\n"));
    }
    if let Some(raw) = req.raw_device.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !raw.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) {
            return Err("Invalid raw device name".into());
        }
        stanza.push_str(&format!("    vlan-raw-device {raw}\n"));
    }
    fs::write(NET_STAGED, format!("{existing}{stanza}")).map_err(|e| e.to_string())
}

pub fn update_interface(name: &str, req: UpdateInterfaceRequest) -> Result<(), String> {
    let clean = name.trim();
    if clean.is_empty() || clean == "lo" || !clean.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) {
        return Err("Invalid interface name".into());
    }
    let valid_token = |s: &str| {
        !s.contains('\n')
            && !s.contains('\r')
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | ' '))
    };
    let existing = read_staged_or_active();
    let mut kept_lines = Vec::new();
    let mut old_block = Vec::new();
    let mut in_target = false;
    let mut in_target_v6 = false;
    for line in existing.lines() {
        let t = line.trim();
        if let Some(auto_rest) = t.strip_prefix("auto ") {
            let mut others: Vec<&str> = auto_rest.split_whitespace().collect();
            if others.contains(&clean) {
                others.retain(|x| *x != clean);
                if !others.is_empty() {
                    kept_lines.push(format!("auto {}", others.join(" ")));
                }
                continue;
            }
        }
        if t.starts_with(&format!("iface {clean} inet6 ")) {
            in_target = false;
            in_target_v6 = true;
            if req.ipv6_cidr.is_none() {
                kept_lines.push(line.to_string());
            }
            continue;
        }
        if t.starts_with(&format!("iface {clean} ")) {
            in_target_v6 = false;
            in_target = true;
            old_block.push(line.to_string());
            continue;
        }
        if in_target_v6 {
            if t.is_empty() {
                in_target_v6 = false;
                continue;
            }
            if t.starts_with("auto ") || t.starts_with("iface ") || t.starts_with("source") {
                in_target_v6 = false;
                if t.starts_with(&format!("iface {clean} ")) {
                    in_target = true;
                    old_block.push(line.to_string());
                } else {
                    kept_lines.push(line.to_string());
                }
                continue;
            }
            if req.ipv6_cidr.is_none() {
                kept_lines.push(line.to_string());
            }
            continue;
        }
        if in_target && (t.starts_with("auto ") || t.starts_with("iface ") || t.starts_with("source") || t.is_empty()) {
            in_target = false;
        }
        if in_target {
            old_block.push(line.to_string());
        } else {
            kept_lines.push(line.to_string());
        }
    }

    let is_bridge = clean.starts_with("vmbr") || clean.starts_with("br") || old_block.iter().any(|l| l.contains("bridge-ports"));
    let is_bond = clean.starts_with("bond") || old_block.iter().any(|l| l.contains("bond-slaves"));
    let mut new_stanza = String::new();
    if req.autostart.unwrap_or(true) {
        new_stanza.push_str(&format!("\nauto {clean}\n"));
    } else {
        new_stanza.push('\n');
    }

    let cidr = req.cidr.as_deref().map(str::trim).unwrap_or("");
    if !cidr.is_empty() {
        if !valid_token(cidr) {
            return Err("Invalid CIDR address".into());
        }
        new_stanza.push_str(&format!("iface {clean} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !valid_token(gw) {
                return Err("Invalid gateway address".into());
            }
            new_stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else if req.dhcp.unwrap_or(false) {
        new_stanza.push_str(&format!("iface {clean} inet dhcp\n"));
    } else {
        new_stanza.push_str(&format!("iface {clean} inet manual\n"));
    }

    if let Some(mtu) = req.mtu.filter(|m| *m >= 576 && *m <= 65536) {
        new_stanza.push_str(&format!("    mtu {mtu}\n"));
    }
    if is_bridge {
        let old_ports = old_block
            .iter()
            .find_map(|l| l.trim().strip_prefix("bridge-ports ").map(|s| s.trim().to_string()));
        let old_vlan_aware = old_block
            .iter()
            .any(|l| l.trim().starts_with("bridge-vlan-aware ") && l.trim().ends_with("yes"));
        let ports = req
            .ports
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .or(old_ports)
            .unwrap_or_else(|| "none".into());
        if !valid_token(&ports) {
            return Err("Invalid bridge ports value".into());
        }
        new_stanza.push_str(&format!("    bridge-ports {ports}\n    bridge-stp off\n    bridge-fd 0\n"));
        if req.vlan_aware.unwrap_or(old_vlan_aware) {
            new_stanza.push_str("    bridge-vlan-aware yes\n    bridge-vids 2-4094\n");
        }
    } else if is_bond {
        for l in &old_block {
            let t = l.trim();
            if t.starts_with("bond-") {
                new_stanza.push_str(&format!("    {t}\n"));
            }
        }
    }
    for l in &old_block {
        let t = l.trim();
        if t.starts_with("vlan-raw-device ") || t.starts_with("dns-") || t.starts_with("up ") || t.starts_with("post-up ") || t.starts_with("pre-down ") {
            new_stanza.push_str(&format!("    {t}\n"));
        }
    }
    if let Some(cmt) = req.comment.as_deref().map(str::trim).filter(|s| !s.is_empty() && !s.contains('\n') && !s.contains('\r')) {
        new_stanza.push_str(&format!("    # {cmt}\n"));
    }
    if let Some(v6) = req.ipv6_cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !valid_token(v6) {
            return Err("Invalid IPv6 CIDR address".into());
        }
        new_stanza.push_str(&format!("\niface {clean} inet6 static\n    address {v6}\n"));
        if let Some(gw6) = req.ipv6_gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if !valid_token(gw6) {
                return Err("Invalid IPv6 gateway address".into());
            }
            new_stanza.push_str(&format!("    gateway {gw6}\n"));
        }
    }

    let mut result = kept_lines.join("\n");
    result.push_str(&new_stanza);
    fs::write(NET_STAGED, result).map_err(|e| format!("Failed writing {NET_STAGED}: {e}"))
}

pub fn delete_interface(name: &str) -> Result<(), String> {
    let clean = name.trim();
    if clean.is_empty() || clean == "lo" || clean == "vmbr0" {
        return Err("Refusing to delete primary management interface (lo/vmbr0)".into());
    }
    let existing = read_staged_or_active();
    let mut out: Vec<String> = Vec::new();
    let mut skip = false;
    for line in existing.lines() {
        let t = line.trim();
        if let Some(auto_rest) = t.strip_prefix("auto ") {
            let mut others: Vec<&str> = auto_rest.split_whitespace().collect();
            if others.contains(&clean) {
                others.retain(|x| *x != clean);
                if !others.is_empty() {
                    out.push(format!("auto {}", others.join(" ")));
                }
                continue;
            }
        }
        if t.starts_with(&format!("iface {clean} ")) {
            skip = true;
            continue;
        }
        if skip && (t.starts_with("auto ") || t.starts_with("iface ") || t.starts_with("source")) {
            skip = false;
        }
        if !skip {
            out.push(line.to_string());
        }
    }
    fs::write(NET_STAGED, format!("{}\n", out.join("\n"))).map_err(|e| e.to_string())
}

pub fn apply_network() -> Result<(), String> {
    let bak_path = "/etc/network/interfaces.cero.bak";
    let had_bak = if std::path::Path::new(NET_STAGED).exists() {
        let backed = std::path::Path::new(NET_ACTIVE).exists() && fs::copy(NET_ACTIVE, bak_path).is_ok();
        fs::copy(NET_STAGED, NET_ACTIVE).map_err(|e| format!("Failed promoting {NET_STAGED}: {e}"))?;
        let _ = fs::remove_file(NET_STAGED);
        backed
    } else {
        false
    };
    let out = Command::new("ifreload")
        .arg("-a")
        .output()
        .map_err(|e| format!("ifreload failed: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        if had_bak {
            let _ = fs::copy(bak_path, NET_ACTIVE);
            let _ = Command::new("ifreload").arg("-a").output();
        }
        return Err(err);
    }
    let _ = fs::remove_file(bak_path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ipv4_and_ipv6_gateways_and_dhcp_without_clobber() {
        let ifaces = "\
auto vmbr0
iface vmbr0 inet static
    address 192.168.100.10/24
    gateway 192.168.100.1
    bridge-ports eth0

iface vmbr0 inet6 static
    address fd00::10/64
    gateway fd00::1

iface eth1 inet dhcp
";
        let meta = parse_interfaces_meta_str(ifaces);
        let vmbr0 = meta.get("vmbr0").unwrap();
        assert_eq!(vmbr0.gateway, "192.168.100.1");
        assert_eq!(vmbr0.ipv6_gateway, "fd00::1");
        assert!(!vmbr0.dhcp);
        assert!(meta.get("eth1").unwrap().dhcp);
    }
}
