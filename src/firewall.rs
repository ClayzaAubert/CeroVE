use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::kvm::{ensure_dirs, DATA_ROOT};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirewallRule {
    pub id: u32,
    #[serde(default = "default_scope")]
    pub scope: String,
    #[serde(default)]
    pub target_ip: String,
    pub direction: String,
    pub action: String,
    pub protocol: String,
    pub port: String,
    pub comment: String,
    pub enabled: bool,
}

fn default_scope() -> String {
    "datacenter".into()
}

#[derive(Debug, Deserialize)]
pub struct AddFirewallRuleRequest {
    pub scope: Option<String>,
    pub target_ip: Option<String>,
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
    let scope = req
        .scope
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_')))
        .unwrap_or("datacenter")
        .to_string();
    let target_ip = req
        .target_ip
        .as_deref()
        .map(str::trim)
        .filter(|s| s.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '/')))
        .unwrap_or("")
        .to_string();
    rules.push(FirewallRule {
        id: next_id,
        scope,
        target_ip,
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

pub fn render_nftables_ruleset(rules: &[FirewallRule]) -> String {
    let mut out = String::from(
        "table inet cero_fw\ndelete table inet cero_fw\ntable inet cero_fw {\n  chain input {\n    type filter hook input priority 0; policy accept;\n    iif \"lo\" accept\n    ct state established,related accept\n    tcp dport { 22, 8006 } accept\n",
    );
    for r in rules.iter().filter(|r| r.enabled && r.scope == "datacenter" && r.direction == "IN") {
        out.push_str(&format_nft_rule(r, ""));
    }
    out.push_str("  }\n  chain forward {\n    type filter hook forward priority 0; policy accept;\n    ct state established,related accept\n");
    for r in rules.iter().filter(|r| r.enabled && r.scope != "datacenter") {
        let ip_match = if r.target_ip.is_empty() {
            String::new()
        } else if r.direction == "IN" {
            format!("ip daddr {} ", r.target_ip)
        } else {
            format!("ip saddr {} ", r.target_ip)
        };
        out.push_str(&format_nft_rule(r, &ip_match));
    }
    out.push_str("  }\n  chain output {\n    type filter hook output priority 0; policy accept;\n");
    for r in rules.iter().filter(|r| r.enabled && r.scope == "datacenter" && r.direction == "OUT") {
        out.push_str(&format_nft_rule(r, ""));
    }
    out.push_str("  }\n}\n");
    out
}

fn format_nft_rule(r: &FirewallRule, prefix: &str) -> String {
    let verdict = r.action.to_lowercase();
    let port = r.port.trim();
    if (r.protocol == "tcp" || r.protocol == "udp")
        && !port.is_empty()
        && port != "any"
        && port.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '-')
    {
        format!("    {prefix}{} dport {{ {} }} {}\n", r.protocol, port, verdict)
    } else if r.protocol == "icmp" {
        format!("    {prefix}ip protocol icmp {}\n", verdict)
    } else {
        format!("    {prefix}meta l4proto {} {}\n", r.protocol, verdict)
    }
}

pub fn apply_nftables() -> Result<(), String> {
    let rules = list_rules();
    let nft_text = render_nftables_ruleset(&rules);
    let nft_file = "/etc/cero-ve/firewall.nft";
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(nft_file, nft_text).map_err(|e| e.to_string())?;
    let out = std::process::Command::new("nft")
        .args(["-f", nft_file])
        .output()
        .map_err(|e| format!("nft failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nftables_always_protects_ssh_and_ui_ports() {
        let txt = render_nftables_ruleset(&[
            FirewallRule {
                id: 1,
                scope: "datacenter".into(),
                target_ip: "".into(),
                direction: "IN".into(),
                action: "DROP".into(),
                protocol: "tcp".into(),
                port: "8080".into(),
                comment: "".into(),
                enabled: true,
            },
            FirewallRule {
                id: 2,
                scope: "vm:100".into(),
                target_ip: "10.0.2.50".into(),
                direction: "IN".into(),
                action: "ACCEPT".into(),
                protocol: "tcp".into(),
                port: "443".into(),
                comment: "https".into(),
                enabled: true,
            },
        ]);
        assert!(txt.contains("tcp dport { 22, 8006 } accept"));
        assert!(txt.contains("tcp dport { 8080 } drop"));
        assert!(txt.contains("ip daddr 10.0.2.50 tcp dport { 443 } accept"));
    }
}
