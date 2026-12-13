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
}

#[derive(Debug, Deserialize)]
pub struct CreateBridgeRequest {
    pub name: String,
    pub ports: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
    pub vlan_aware: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct CreateBondRequest {
    pub name: String,
    pub slaves: String,
    pub mode: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateVlanRequest {
    pub name: String,
    pub raw_device: Option<String>,
    pub cidr: Option<String>,
    pub gateway: Option<String>,
}

pub fn list_interfaces() -> Vec<NetInterfaceView> {
    let Ok(out) = Command::new("ip").args(["-j", "addr"]).output() else {
        return Vec::new();
    };
    let Ok(raw) = serde_json::from_slice::<Vec<serde_json::Value>>(&out.stdout) else {
        return Vec::new();
    };
    let mut list = Vec::new();
    for item in raw {
        let name = item.get("ifname").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if name.is_empty() || name == "lo" {
            continue;
        }
        let state = item.get("operstate").and_then(|v| v.as_str()).unwrap_or("UNKNOWN").to_string();
        let mac = item.get("address").and_then(|v| v.as_str()).unwrap_or("-").to_string();
        let kind = if Path::new(&format!("/sys/class/net/{name}/bridge")).is_dir() {
            "bridge"
        } else {
            "nic"
        }
        .to_string();
        let mut ipv4 = Vec::new();
        if let Some(addrs) = item.get("addr_info").and_then(|v| v.as_array()) {
            for a in addrs {
                if a.get("family").and_then(|v| v.as_str()) == Some("inet") {
                    if let (Some(local), Some(prefix)) = (
                        a.get("local").and_then(|v| v.as_str()),
                        a.get("prefixlen").and_then(|v| v.as_u64()),
                    ) {
                        ipv4.push(format!("{local}/{prefix}"));
                    }
                }
            }
        }
        list.push(NetInterfaceView { name, kind, state, mac, ipv4 });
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
    let mut stanza = format!("\nauto {name}\n");
    if let Some(cidr) = req.cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        stanza.push_str(&format!("iface {name} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else {
        stanza.push_str(&format!("iface {name} inet manual\n"));
    }
    stanza.push_str(&format!("    bond-slaves {slaves}\n    bond-miimon 100\n    bond-mode {mode}\n"));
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
    let mut stanza = format!("\nauto {name}\n");
    if let Some(cidr) = req.cidr.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        stanza.push_str(&format!("iface {name} inet static\n    address {cidr}\n"));
        if let Some(gw) = req.gateway.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            stanza.push_str(&format!("    gateway {gw}\n"));
        }
    } else {
        stanza.push_str(&format!("iface {name} inet manual\n"));
    }
    if let Some(raw) = req.raw_device.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        stanza.push_str(&format!("    vlan-raw-device {raw}\n"));
    }
    fs::write(NET_STAGED, format!("{existing}{stanza}")).map_err(|e| e.to_string())
}

pub fn delete_interface(name: &str) -> Result<(), String> {
    let clean = name.trim();
    if clean.is_empty() || clean == "lo" || clean == "vmbr0" {
        return Err("Refusing to delete primary management interface (lo/vmbr0)".into());
    }
    let existing = read_staged_or_active();
    let mut out = Vec::new();
    let mut skip = false;
    for line in existing.lines() {
        let t = line.trim();
        if t == format!("auto {clean}") {
            continue;
        }
        if t.starts_with(&format!("iface {clean} ")) {
            skip = true;
            continue;
        }
        if skip && (t.starts_with("auto ") || t.starts_with("iface ") || t.starts_with("source")) {
            skip = false;
        }
        if !skip {
            out.push(line);
        }
    }
    fs::write(NET_STAGED, format!("{}\n", out.join("\n"))).map_err(|e| e.to_string())
}

pub fn apply_network() -> Result<(), String> {
    if std::path::Path::new(NET_STAGED).exists() {
        fs::copy(NET_STAGED, NET_ACTIVE).map_err(|e| format!("Failed promoting {NET_STAGED}: {e}"))?;
        let _ = fs::remove_file(NET_STAGED);
    }
    let out = Command::new("ifreload")
        .arg("-a")
        .output()
        .map_err(|e| format!("ifreload failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}
