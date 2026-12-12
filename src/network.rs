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

pub fn add_bridge(req: CreateBridgeRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    if !name.starts_with("vmbr") && !name.starts_with("br") {
        return Err("Bridge name must start with 'vmbr' or 'br' (e.g. vmbr1)".into());
    }
    let path = "/etc/network/interfaces";
    let existing = fs::read_to_string(path).unwrap_or_default();
    if existing.contains(&format!("iface {name} ")) {
        return Err(format!("Interface {name} already exists in {path}"));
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

    let mut updated = existing;
    updated.push_str(&stanza);
    fs::write(path, updated).map_err(|e| format!("Failed writing {path}: {e}"))?;
    Ok(())
}

pub fn apply_network() -> Result<(), String> {
    let out = Command::new("ifreload")
        .arg("-a")
        .output()
        .map_err(|e| format!("ifreload failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}
