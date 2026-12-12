use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::kvm::{ensure_dirs, DATA_ROOT};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirewallRule {
    pub id: u32,
    pub direction: String,
    pub action: String,
    pub protocol: String,
    pub port: String,
    pub comment: String,
    pub enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct AddFirewallRuleRequest {
    pub direction: String,
    pub action: String,
    pub protocol: String,
    pub port: Option<String>,
    pub comment: Option<String>,
}

fn fw_path() -> PathBuf {
    Path::new(DATA_ROOT).join("firewall.json")
}

pub fn list_rules() -> Vec<FirewallRule> {
    fs::read_to_string(fw_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn add_rule(req: AddFirewallRuleRequest) -> Result<Vec<FirewallRule>, String> {
    ensure_dirs()?;
    let dir = match req.direction.to_lowercase().as_str() {
        "in" | "out" => req.direction.to_uppercase(),
        _ => return Err("Direction must be IN or OUT".into()),
    };
    let act = match req.action.to_uppercase().as_str() {
        "ACCEPT" | "DROP" | "REJECT" => req.action.to_uppercase(),
        _ => return Err("Action must be ACCEPT, DROP, or REJECT".into()),
    };
    let proto = match req.protocol.to_lowercase().as_str() {
        "tcp" | "udp" | "icmp" => req.protocol.to_lowercase(),
        _ => return Err("Protocol must be tcp, udp, or icmp".into()),
    };
    let mut rules = list_rules();
    let next_id = rules.iter().map(|r| r.id).max().unwrap_or(0) + 1;
    rules.push(FirewallRule {
        id: next_id,
        direction: dir,
        action: act,
        protocol: proto,
        port: req.port.unwrap_or_else(|| "any".into()),
        comment: req.comment.unwrap_or_default(),
        enabled: true,
    });
    let json = serde_json::to_string_pretty(&rules).map_err(|e| e.to_string())?;
    fs::write(fw_path(), json).map_err(|e| e.to_string())?;
    Ok(rules)
}

pub fn delete_rule(id: u32) -> Result<Vec<FirewallRule>, String> {
    let mut rules = list_rules();
    rules.retain(|r| r.id != id);
    let json = serde_json::to_string_pretty(&rules).map_err(|e| e.to_string())?;
    fs::write(fw_path(), json).map_err(|e| e.to_string())?;
    Ok(rules)
}
