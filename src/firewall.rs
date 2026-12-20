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
    #[serde(default)]
    pub iface: String,
    #[serde(default)]
    pub security_group: String,
    #[serde(default)]
    pub macro_name: String,
    pub direction: String,
    pub action: String,
    pub protocol: String,
    pub port: String,
    #[serde(default)]
    pub src_ip: String,
    #[serde(default)]
    pub src_port: String,
    #[serde(default)]
    pub log_level: String,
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
    pub iface: Option<String>,
    pub security_group: Option<String>,
    #[serde(default)]
    pub macro_name: Option<String>,
    pub direction: String,
    pub action: String,
    pub protocol: String,
    pub port: Option<String>,
    #[serde(default)]
    pub src_ip: Option<String>,
    #[serde(default)]
    pub src_port: Option<String>,
    #[serde(default)]
    pub log_level: Option<String>,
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

fn is_valid_fw_addr_or_ref(s: &str) -> bool {
    let t = s.trim();
    if t.is_empty() || t.eq_ignore_ascii_case("any") {
        return true;
    }
    if let Some(ipset) = t.strip_prefix('+') {
        return crate::kvm::sanitize_tag(ipset).is_ok();
    }
    if t.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    if let Some((ip_s, mask_s)) = t.split_once('/') {
        if let (Ok(ip), Ok(mask)) = (ip_s.parse::<std::net::IpAddr>(), mask_s.parse::<u8>()) {
            return match ip {
                std::net::IpAddr::V4(_) => mask <= 32,
                std::net::IpAddr::V6(_) => mask <= 128,
            };
        }
    }
    crate::kvm::sanitize_tag(t).is_ok()
}

fn is_valid_fw_ports(s: &str) -> bool {
    let t: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if t.is_empty() || t.eq_ignore_ascii_case("any") {
        return true;
    }
    t.split(',').all(|part| {
        if let Some((a, b)) = part.split_once('-') {
            matches!((a.parse::<u16>(), b.parse::<u16>()), (Ok(x), Ok(y)) if x > 0 && x <= y)
        } else {
            matches!(part.parse::<u16>(), Ok(x) if x > 0)
        }
    })
}

fn is_strict_ip_or_cidr(s: &str) -> bool {
    let t = s.trim();
    if t.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    if let Some((ip_s, mask_s)) = t.split_once('/') {
        if let (Ok(ip), Ok(mask)) = (ip_s.parse::<std::net::IpAddr>(), mask_s.parse::<u8>()) {
            return match ip {
                std::net::IpAddr::V4(_) => mask <= 32,
                std::net::IpAddr::V6(_) => mask <= 128,
            };
        }
    }
    false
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
        "tcp" | "udp" | "icmp" | "icmpv6" => req.protocol.to_lowercase(),
        _ => return Err("Protocol must be tcp, udp, icmp, or icmpv6".into()),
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
        .filter(|s| {
            s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | '+'))
        })
        .unwrap_or("")
        .to_string();
    let iface = req
        .iface
        .as_deref()
        .and_then(|i| crate::kvm::sanitize_tag(i).ok())
        .unwrap_or_default();
    let security_group = req
        .security_group
        .as_deref()
        .and_then(|g| crate::kvm::sanitize_tag(g).ok())
        .unwrap_or_default();
    if !is_valid_fw_addr_or_ref(&target_ip) {
        return Err("Invalid Dest/Target IP, CIDR, Alias, or +IPSet".into());
    }
    let src_ip = req.src_ip.unwrap_or_default().trim().to_string();
    if !is_valid_fw_addr_or_ref(&src_ip) {
        return Err("Invalid Source IP/CIDR".into());
    }
    let port = req.port.unwrap_or_else(|| "any".into()).trim().to_string();
    if !is_valid_fw_ports(&port) {
        return Err("Invalid destination port specification".into());
    }
    let src_port = req.src_port.unwrap_or_default().trim().to_string();
    if !is_valid_fw_ports(&src_port) {
        return Err("Invalid source port specification".into());
    }
    let log_level = req.log_level.unwrap_or_default().trim().to_ascii_lowercase();
    if !log_level.is_empty() && !matches!(log_level.as_str(), "nolog" | "emerg" | "alert" | "crit" | "err" | "warning" | "notice" | "info" | "debug") {
        return Err("Invalid firewall log_level".into());
    }
    let macro_name = req
        .macro_name
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty() && expand_macro(m).is_some())
        .unwrap_or("")
        .to_string();
    rules.push(FirewallRule {
        id: next_id,
        scope,
        target_ip,
        iface,
        security_group,
        macro_name,
        direction: dir,
        action: act,
        protocol: proto,
        port,
        src_ip,
        src_port,
        log_level,
        comment: req.comment.unwrap_or_default(),
        enabled: true,
    });
    let json = serde_json::to_string_pretty(&rules).map_err(|e| e.to_string())?;
    fs::write(fw_path(), json).map_err(|e| e.to_string())?;
    Ok(rules)
}

#[derive(Debug, Deserialize)]
pub struct UpdateFirewallRuleRequest {
    pub scope: Option<String>,
    pub target_ip: Option<String>,
    pub iface: Option<String>,
    pub security_group: Option<String>,
    #[serde(default)]
    pub macro_name: Option<String>,
    pub direction: Option<String>,
    pub action: Option<String>,
    pub protocol: Option<String>,
    pub port: Option<String>,
    #[serde(default)]
    pub src_ip: Option<String>,
    #[serde(default)]
    pub src_port: Option<String>,
    #[serde(default)]
    pub log_level: Option<String>,
    pub comment: Option<String>,
    pub enabled: Option<bool>,
    #[serde(default)]
    pub move_dir: Option<String>,
}

pub fn get_rule_scope(id: u32) -> Option<String> {
    list_rules().into_iter().find(|r| r.id == id).map(|r| r.scope)
}

pub fn delete_rule(id: u32) -> Result<Vec<FirewallRule>, String> {
    let mut rules = list_rules();
    rules.retain(|r| r.id != id);
    let json = serde_json::to_string_pretty(&rules).map_err(|e| e.to_string())?;
    fs::write(fw_path(), json).map_err(|e| e.to_string())?;
    Ok(rules)
}

pub fn update_rule(id: u32, req: UpdateFirewallRuleRequest) -> Result<Vec<FirewallRule>, String> {
    ensure_dirs()?;
    let mut rules = list_rules();
    let rule = rules
        .iter_mut()
        .find(|r| r.id == id)
        .ok_or_else(|| format!("Firewall rule {id} not found"))?;
    if let Some(en) = req.enabled {
        rule.enabled = en;
    }
    if let Some(ref cm) = req.comment {
        rule.comment = cm.trim().to_string();
    }
    if let Some(ref d) = req.direction {
        match d.to_lowercase().as_str() {
            "in" | "out" => rule.direction = d.to_uppercase(),
            _ => return Err("Direction must be IN or OUT".into()),
        }
    }
    if let Some(ref a) = req.action {
        match a.to_uppercase().as_str() {
            "ACCEPT" | "DROP" | "REJECT" => rule.action = a.to_uppercase(),
            _ => return Err("Action must be ACCEPT, DROP, or REJECT".into()),
        }
    }
    if let Some(ref p) = req.protocol {
        match p.to_lowercase().as_str() {
            "tcp" | "udp" | "icmp" | "icmpv6" => rule.protocol = p.to_lowercase(),
            _ => return Err("Protocol must be tcp, udp, icmp, or icmpv6".into()),
        }
    }
    if let Some(ref pt) = req.port {
        let p = pt.trim();
        if !is_valid_fw_ports(p) {
            return Err("Invalid destination port specification".into());
        }
        rule.port = p.to_string();
    }
    if let Some(ref sip) = req.src_ip {
        let t = sip.trim();
        if !is_valid_fw_addr_or_ref(t) {
            return Err("Invalid Source IP/CIDR".into());
        }
        rule.src_ip = t.to_string();
    }
    if let Some(ref spt) = req.src_port {
        let sp = spt.trim();
        if !is_valid_fw_ports(sp) {
            return Err("Invalid source port specification".into());
        }
        rule.src_port = sp.to_string();
    }
    if let Some(ref ll) = req.log_level {
        let l = ll.trim().to_ascii_lowercase();
        if l.is_empty() || matches!(l.as_str(), "nolog" | "emerg" | "alert" | "crit" | "err" | "warning" | "notice" | "info" | "debug") {
            rule.log_level = l;
        }
    }
    if let Some(ref sc) = req.scope {
        let s = sc.trim();
        if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '-' | '_')) {
            rule.scope = s.to_string();
        }
    }
    if let Some(ref ip) = req.target_ip {
        let t = ip.trim();
        if t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_' | '+')) {
            rule.target_ip = t.to_string();
        }
    }
    if let Some(ref ifc) = req.iface {
        rule.iface = if ifc.trim().is_empty() {
            String::new()
        } else {
            crate::kvm::sanitize_tag(ifc)?
        };
    }
    if let Some(ref sg) = req.security_group {
        rule.security_group = if sg.trim().is_empty() {
            String::new()
        } else {
            crate::kvm::sanitize_tag(sg)?
        };
    }
    if let Some(ref mn) = req.macro_name {
        let t = mn.trim();
        rule.macro_name = if t.is_empty() {
            String::new()
        } else if expand_macro(t).is_some() {
            t.to_string()
        } else {
            return Err(format!("Unknown firewall macro '{t}'"));
        };
    }
    if let Some(ref mv) = req.move_dir {
        let target_scope = rule.scope.clone();
        if let Some(pos) = rules.iter().position(|r| r.id == id) {
            if mv == "up" {
                if let Some(prev) = (0..pos).rev().find(|&i| rules[i].scope == target_scope) {
                    rules.swap(pos, prev);
                }
            } else if mv == "down" {
                if let Some(next) = ((pos + 1)..rules.len()).find(|&i| rules[i].scope == target_scope) {
                    rules.swap(pos, next);
                }
            }
        }
    }
    let json = serde_json::to_string_pretty(&rules).map_err(|e| e.to_string())?;
    fs::write(fw_path(), json).map_err(|e| e.to_string())?;
    Ok(rules)
}

pub fn render_nftables_ruleset(rules: &[FirewallRule]) -> String {
    render_nftables_ruleset_v2(rules, &[], &[], &[], &FwOptions::default())
}

pub fn render_nftables_ruleset_full(
    rules: &[FirewallRule],
    aliases: &[FwAlias],
    groups: &[FwSecurityGroup],
) -> String {
    render_nftables_ruleset_v2(rules, aliases, groups, &[], &FwOptions::default())
}

fn is_valid_ip_cidr(s: &str, v6: bool) -> bool {
    let Some((ip, pfx)) = s.split_once('/') else { return false };
    if v6 {
        ip.parse::<std::net::Ipv6Addr>().is_ok() && pfx.parse::<u8>().map(|n| n <= 128).unwrap_or(false)
    } else {
        ip.parse::<std::net::Ipv4Addr>().is_ok() && pfx.parse::<u8>().map(|n| n <= 32).unwrap_or(false)
    }
}

fn expand_addr_prefixes(
    target_ip: &str,
    dir_kw: &str,
    aliases: &[FwAlias],
    ipsets: &[FwIpSet],
) -> Vec<(String, bool)> {
    let clean = target_ip.trim();
    if clean.is_empty() || clean.eq_ignore_ascii_case("any") {
        return vec![(String::new(), false), (String::new(), true)].into_iter().take(1).collect();
    }
    if let Some(set_name) = clean.strip_prefix('+') {
        let Some(set) = ipsets.iter().find(|s| s.name == set_name) else {
            return Vec::new();
        };
        let v4: Vec<&str> = set
            .cidrs
            .iter()
            .map(String::as_str)
            .filter(|c| !c.contains(':') && (c.parse::<std::net::Ipv4Addr>().is_ok() || is_valid_ip_cidr(c, false)))
            .collect();
        let v6: Vec<&str> = set
            .cidrs
            .iter()
            .map(String::as_str)
            .filter(|c| c.contains(':') && (c.parse::<std::net::Ipv6Addr>().is_ok() || is_valid_ip_cidr(c, true)))
            .collect();
        let mut out = Vec::new();
        if !v4.is_empty() {
            out.push((format!("ip {dir_kw} {{ {} }} ", v4.join(", ")), false));
        }
        if !v6.is_empty() {
            out.push((format!("ip6 {dir_kw} {{ {} }} ", v6.join(", ")), true));
        }
        return out;
    }
    let resolved = aliases
        .iter()
        .find(|a| a.name == clean)
        .map(|a| a.cidr.as_str())
        .unwrap_or(clean);
    if resolved.parse::<std::net::Ipv4Addr>().is_ok() || is_valid_ip_cidr(resolved, false) {
        vec![(format!("ip {dir_kw} {resolved} "), false)]
    } else if resolved.parse::<std::net::Ipv6Addr>().is_ok() || is_valid_ip_cidr(resolved, true) {
        vec![(format!("ip6 {dir_kw} {resolved} "), true)]
    } else {
        Vec::new()
    }
}

pub fn render_nftables_ruleset_v2(
    rules: &[FirewallRule],
    aliases: &[FwAlias],
    groups: &[FwSecurityGroup],
    ipsets: &[FwIpSet],
    opts: &FwOptions,
) -> String {
    render_nftables_ruleset_v3(rules, aliases, groups, ipsets, opts, &std::collections::BTreeMap::new())
}

pub fn expand_macro(name: &str) -> Option<&'static [(&'static str, &'static str)]> {
    match name.trim().to_ascii_uppercase().as_str() {
        "SSH" => Some(&[("tcp", "22")]),
        "HTTP" => Some(&[("tcp", "80")]),
        "HTTPS" => Some(&[("tcp", "443")]),
        "HTTP_HTTPS" => Some(&[("tcp", "80,443")]),
        "PING" => Some(&[("icmp", "any"), ("icmpv6", "any")]),
        "DNS" => Some(&[("tcp", "53"), ("udp", "53")]),
        "CEROVE" => Some(&[("tcp", "8006")]),
        "SMB" => Some(&[("tcp", "445")]),
        "NFS" => Some(&[("tcp", "2049")]),
        "NTP" => Some(&[("udp", "123")]),
        "SMTP" => Some(&[("tcp", "25,465,587")]),
        _ => None,
    }
}

pub fn render_nftables_ruleset_v3(
    rules: &[FirewallRule],
    aliases: &[FwAlias],
    groups: &[FwSecurityGroup],
    ipsets: &[FwIpSet],
    opts: &FwOptions,
    guest_opts: &std::collections::BTreeMap<String, GuestFwOptions>,
) -> String {
    if !opts.enabled {
        return "table inet cero_fw\ndelete table inet cero_fw\ntable bridge cero_fw_bridge\ndelete table bridge cero_fw_bridge\n".into();
    }

    let scope_iface_pattern = |scope: &str| -> Option<String> {
        if let Some(vmid) = scope.strip_prefix("vm:") {
            if !vmid.is_empty() && vmid.chars().all(|c| c.is_ascii_digit()) {
                return Some(format!("tap{vmid}i*"));
            }
        } else if let Some(ct_ref) = scope.strip_prefix("ct:") {
            if !ct_ref.is_empty() && ct_ref.chars().all(|c| c.is_ascii_digit()) {
                return Some(format!("veth{ct_ref}i*"));
            } else if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{ct_ref}/config")) {
                if let Some(cid) = cfg.lines().find_map(|l| l.trim().strip_prefix("# cero-ctid:").map(|s| s.trim().to_string())) {
                    if cid.chars().all(|c| c.is_ascii_digit()) {
                        return Some(format!("veth{cid}i*"));
                    }
                }
            }
        } else if let Some(vnet_name) = scope.strip_prefix("vnet:") {
            if crate::kvm::sanitize_tag(vnet_name).is_ok() {
                return Some(vnet_name.to_string());
            }
        }
        None
    };

    let expand_rules = |r: &FirewallRule| -> Vec<FirewallRule> {
        let mut base = r.clone();
        if base.iface.is_empty() {
            if let Some(pat) = scope_iface_pattern(&base.scope) {
                base.iface = pat;
            }
        }
        if !base.security_group.is_empty() {
            if let Some(g) = groups.iter().find(|x| x.name == base.security_group) {
                if !g.rules.is_empty() {
                    return g
                        .rules
                        .iter()
                        .map(|gr| {
                            let mut sub = base.clone();
                            sub.protocol = gr.protocol.clone();
                            sub.port = gr.ports.clone();
                            if !gr.direction.is_empty() {
                                sub.direction = gr.direction.clone();
                            }
                            if !gr.action.is_empty() {
                                sub.action = gr.action.clone();
                            }
                            sub
                        })
                        .collect();
                }
                base.protocol = g.protocol.clone();
                base.port = g.ports.clone();
                return vec![base];
            }
        }
        if !base.macro_name.is_empty() {
            if let Some(entries) = expand_macro(&base.macro_name) {
                return entries
                    .iter()
                    .map(|&(proto, ports)| {
                        let mut sub = base.clone();
                        sub.protocol = proto.into();
                        sub.port = ports.into();
                        sub
                    })
                    .collect();
            }
        }
        vec![base]
    };

    let policy_in_base = if opts.policy_in == "DROP" { "drop" } else { "accept" };
    let policy_out_base = if opts.policy_out == "DROP" { "drop" } else { "accept" };
    let log_drop = !opts.log_level.eq_ignore_ascii_case("nolog");

    // Key: (is_wildcard, if_match_pattern, chain_iface_id, dir_tag) - exact NICs jump before wildcards
    let mut guest_chains: std::collections::BTreeMap<(bool, String, String, String), Vec<String>> = std::collections::BTreeMap::new();

    let mut out = format!(
        "table inet cero_fw\ndelete table inet cero_fw\ntable bridge cero_fw_bridge\ndelete table bridge cero_fw_bridge\ntable inet cero_fw {{\n  chain input {{\n    type filter hook input priority 0; policy {policy_in_base};\n    iif \"lo\" accept\n    iifname \"ceronat0\" udp dport {{ 53, 67 }} accept\n    ct state established,related accept\n"
    );
    let mut blocks_mgmt_22 = false;
    let mut blocks_mgmt_8006 = false;
    for raw in rules.iter().filter(|r| r.enabled && (r.scope == "datacenter" || r.scope == "node")) {
        for r in expand_rules(raw).into_iter().filter(|r| r.direction == "IN") {
            let p_str = r.port.replace(' ', "");
            let p_list: Vec<&str> = p_str.split(',').collect();
            if p_list.contains(&"22") { blocks_mgmt_22 = true; }
            if p_list.contains(&"8006") { blocks_mgmt_8006 = true; }
            let dir_kw = if !r.src_ip.trim().is_empty() && !r.src_ip.trim().eq_ignore_ascii_case("any") { "daddr" } else { "saddr" };
            for (addr_p, is_v6) in expand_addr_prefixes(&r.target_ip, dir_kw, aliases, ipsets) {
                let any_addr = addr_p.is_empty();
                out.push_str(&format_nft_rule(&r, &addr_p, any_addr, is_v6, log_drop));
            }
        }
    }
    if !blocks_mgmt_22 && !blocks_mgmt_8006 {
        out.push_str("    tcp dport { 22, 8006 } accept\n");
    } else {
        if !blocks_mgmt_22 {
            out.push_str("    tcp dport 22 accept\n");
        }
        if !blocks_mgmt_8006 {
            out.push_str("    tcp dport 8006 accept\n");
        }
    }
    if opts.policy_in == "REJECT" {
        if log_drop {
            out.push_str("    limit rate 5/second log prefix \"cero_fw DROP: \"\n");
        }
        out.push_str("    reject\n");
    }
    out.push_str("  }\n  chain forward {\n    type filter hook forward priority 0; policy accept;\n    ct state established,related accept\n");
    for raw in rules.iter().filter(|r| r.enabled && r.scope != "datacenter" && r.scope != "node") {
        if let Some(gopt) = guest_opts.get(&raw.scope) {
            if !gopt.enabled {
                continue;
            }
        }
        for r in expand_rules(raw) {
            let dir_kw = if !r.src_ip.trim().is_empty() && !r.src_ip.trim().eq_ignore_ascii_case("any") {
                "daddr"
            } else if r.direction == "IN" {
                "saddr"
            } else {
                "daddr"
            };
            let match_if: String = r.iface.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '*')).collect();
            let chain_if = match_if.replace('*', "all");
            let is_wild = match_if.contains('*');
            if !match_if.is_empty() {
                let dir_tag = if r.direction == "IN" { "in" } else { "out" };
                let entry = guest_chains.entry((is_wild, match_if, chain_if, dir_tag.to_string())).or_default();
                for (addr_p, is_v6) in expand_addr_prefixes(&r.target_ip, dir_kw, aliases, ipsets) {
                    let any_addr = addr_p.is_empty();
                    entry.push(format_nft_rule(&r, &addr_p, any_addr, is_v6, log_drop));
                }
            } else {
                for (addr_p, is_v6) in expand_addr_prefixes(&r.target_ip, dir_kw, aliases, ipsets) {
                    let any_addr = addr_p.is_empty();
                    out.push_str(&format_nft_rule(&r, &addr_p, any_addr, is_v6, log_drop));
                }
            }
        }
    }
    let resolve_guest_macs = |scope: &str| -> Vec<(String, String)> {
        let mut pairs = Vec::new();
        if let Some(vmid_s) = scope.strip_prefix("vm:") {
            if let Ok(vid) = vmid_s.parse::<u32>() {
                if let Ok(cfg) = crate::kvm::get_vm_config(vid) {
                    let mac0 = if cfg.mac_addr.is_empty() { crate::kvm::default_mac_for_id(vid, 0) } else { cfg.mac_addr };
                    pairs.push((format!("tap{vid}i0"), mac0));
                    for (idx, nic) in cfg.extra_nics.iter().enumerate() {
                        let m = nic
                            .split([';', ','])
                            .find_map(|kv| kv.trim().strip_prefix("mac=").or_else(|| kv.trim().strip_prefix("hwaddr=")))
                            .filter(|s| s.len() == 17)
                            .map(String::from)
                            .unwrap_or_else(|| crate::kvm::default_mac_for_id(vid, (idx + 1) as u8));
                        pairs.push((format!("tap{vid}i{}", idx + 1), m));
                    }
                }
            }
        } else if let Some(ct_ref) = scope.strip_prefix("ct:") {
            if let Ok(cfg) = fs::read_to_string(format!("/var/lib/lxc/{ct_ref}/config")) {
                if let Some(cid) = cfg.lines().find_map(|l| l.trim().strip_prefix("# cero-ctid:").map(|s| s.trim().to_string())).filter(|s| s.chars().all(|c| c.is_ascii_digit())) {
                    for nic_idx in 0..8usize {
                        let key = format!("lxc.net.{nic_idx}.hwaddr");
                        if let Some(mac) = cfg.lines().find_map(|l| l.trim().split_once('=').filter(|(k, _)| k.trim() == key).map(|(_, v)| v.trim().to_string())) {
                            if mac.len() == 17 {
                                pairs.push((format!("veth{cid}i{nic_idx}"), mac));
                            }
                        } else if nic_idx == 0 {
                            pairs.push((format!("veth{cid}i0"), crate::kvm::default_mac_for_id(cid.parse().unwrap_or(100), 0)));
                        }
                    }
                }
            }
        }
        pairs
    };

    for (scope, gopt) in guest_opts {
        if !gopt.enabled {
            continue;
        }
        if let Some(match_if) = scope_iface_pattern(scope) {
            let chain_if = match_if.replace('*', "all");
            if gopt.macfilter {
                let entry = guest_chains.entry((true, match_if.clone(), chain_if.clone(), "out".into())).or_default();
                for (ifn, macn) in resolve_guest_macs(scope).into_iter().rev() {
                    entry.insert(0, format!("    iifname \"{ifn}\" ether saddr != {} drop\n", macn.to_lowercase()));
                }
            }
            if gopt.policy_in != "ACCEPT" {
                let entry = guest_chains.entry((true, match_if.clone(), chain_if.clone(), "in".into())).or_default();
                if gopt.dhcp {
                    entry.push("    udp dport 68 accept\n".into());
                }
                if log_drop {
                    entry.push("    limit rate 5/second log prefix \"cero_fw DROP: \"\n".into());
                }
                entry.push(if gopt.policy_in == "REJECT" { "    reject\n".into() } else { "    drop\n".into() });
            }
            if gopt.policy_out != "ACCEPT" {
                let entry = guest_chains.entry((true, match_if, chain_if, "out".into())).or_default();
                if gopt.dhcp {
                    entry.push("    udp dport 67 accept\n".into());
                }
                if log_drop {
                    entry.push("    limit rate 5/second log prefix \"cero_fw DROP: \"\n".into());
                }
                entry.push(if gopt.policy_out == "REJECT" { "    reject\n".into() } else { "    drop\n".into() });
            }
        }
    }
    let non_mac_guest_jumps: Vec<String> = guest_chains
        .iter()
        .map(|((_, match_if, chain_if, dir_tag), _)| {
            let hook_if = if dir_tag == "in" { "oifname" } else { "iifname" };
            format!("    {hook_if} \"{match_if}\" jump guest_{chain_if}_{dir_tag}\n")
        })
        .collect();
    for j in &non_mac_guest_jumps {
        out.push_str(j);
    }
    out.push_str(&format!(
        "  }}\n  chain output {{\n    type filter hook output priority 0; policy {policy_out_base};\n"
    ));
    if opts.policy_out != "ACCEPT" {
        out.push_str("    oif \"lo\" accept\n    ct state established,related accept\n    tcp sport { 22, 8006 } accept\n");
    }
    for raw in rules.iter().filter(|r| r.enabled && (r.scope == "datacenter" || r.scope == "node")) {
        for r in expand_rules(raw).into_iter().filter(|r| r.direction == "OUT") {
            for (addr_p, is_v6) in expand_addr_prefixes(&r.target_ip, "daddr", aliases, ipsets) {
                let any_addr = addr_p.is_empty();
                out.push_str(&format_nft_rule(&r, &addr_p, any_addr, is_v6, log_drop));
            }
        }
    }
    if opts.policy_out == "REJECT" {
        out.push_str("    reject\n");
    }
    out.push_str("  }\n");
    for ((_, _match_if, chain_if, dir_tag), chain_rules) in &guest_chains {
        out.push_str(&format!("  chain guest_{chain_if}_{dir_tag} {{\n"));
        for line in chain_rules {
            if !line.contains("ether saddr") {
                out.push_str(line);
            }
        }
        out.push_str("  }\n");
    }
    out.push_str("}\ntable bridge cero_fw_bridge {\n  chain forward {\n    type filter hook forward priority 0; policy accept;\n    ct state established,related accept\n");
    for ((_, match_if, chain_if, dir_tag), _) in &guest_chains {
        let hook_if = if dir_tag == "in" { "oifname" } else { "iifname" };
        out.push_str(&format!("    {hook_if} \"{match_if}\" jump guest_{chain_if}_{dir_tag}\n"));
    }
    out.push_str("  }\n");
    for ((_, _match_if, chain_if, dir_tag), chain_rules) in guest_chains {
        out.push_str(&format!("  chain guest_{chain_if}_{dir_tag} {{\n"));
        for line in chain_rules {
            out.push_str(&line);
        }
        out.push_str("  }\n");
    }
    out.push_str("}\n");
    out
}

fn format_nft_rule(r: &FirewallRule, prefix: &str, any_addr: bool, is_v6: bool, log_drop: bool) -> String {
    if !any_addr && ((r.protocol == "icmp" && is_v6) || (r.protocol == "icmpv6" && !is_v6)) {
        return String::new();
    }
    let verdict = r.action.to_lowercase();
    let rule_log = r.log_level.trim();
    let log_active = if !rule_log.is_empty() { rule_log != "nolog" } else { log_drop && matches!(verdict.as_str(), "drop" | "reject") };
    let log_prefix = if log_active {
        format!("limit rate 5/second log prefix \"cero_fw {}: \" ", verdict.to_uppercase())
    } else {
        String::new()
    };
    let port: String = r.port.chars().filter(|c| !c.is_whitespace()).collect();
    let sport: String = r.src_port.chars().filter(|c| !c.is_whitespace()).collect();
    let sip = r.src_ip.trim();
    let sip_clause = if is_strict_ip_or_cidr(sip) {
        if sip.contains(':') {
            if is_v6 || any_addr { format!("ip6 saddr {sip} ") } else { String::new() }
        } else if !is_v6 || any_addr {
            format!("ip saddr {sip} ")
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    let sp_clause = if (r.protocol == "tcp" || r.protocol == "udp")
        && !sport.is_empty()
        && sport != "any"
        && sport.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '-')
    {
        format!("{} sport {{ {} }} ", r.protocol, sport)
    } else {
        String::new()
    };
    if (r.protocol == "tcp" || r.protocol == "udp")
        && !port.is_empty()
        && port != "any"
        && port.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '-')
    {
        format!("    {prefix}{sip_clause}{sp_clause}{} dport {{ {} }} {log_prefix}{verdict}\n", r.protocol, port)
    } else if r.protocol == "icmp" {
        format!("    {prefix}{sip_clause}ip protocol icmp {log_prefix}{verdict}\n")
    } else if r.protocol == "icmpv6" {
        format!("    {prefix}{sip_clause}ip6 nexthdr icmpv6 {log_prefix}{verdict}\n")
    } else {
        format!("    {prefix}{sip_clause}{sp_clause}meta l4proto {} {log_prefix}{verdict}\n", r.protocol)
    }
}

pub fn apply_nftables() -> Result<(), String> {
    let rules = list_rules();
    let aliases = list_aliases();
    let groups = list_security_groups();
    let ipsets = list_ipsets();
    let opts = get_fw_options();
    let gopts = list_all_guest_fw_options();
    let nft_text = render_nftables_ruleset_v3(&rules, &aliases, &groups, &ipsets, &opts, &gopts);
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FwIpSet {
    pub name: String,
    pub cidrs: Vec<String>,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FwOptions {
    #[serde(default = "default_fw_true")]
    pub enabled: bool,
    #[serde(default = "default_fw_accept")]
    pub policy_in: String,
    #[serde(default = "default_fw_accept")]
    pub policy_out: String,
    #[serde(default = "default_fw_log_level")]
    pub log_level: String,
}

fn default_fw_true() -> bool {
    true
}
fn default_fw_accept() -> String {
    "ACCEPT".into()
}
fn default_fw_log_level() -> String {
    "nolog".into()
}

impl Default for FwOptions {
    fn default() -> Self {
        Self {
            enabled: true,
            policy_in: "ACCEPT".into(),
            policy_out: "ACCEPT".into(),
            log_level: "nolog".into(),
        }
    }
}

fn ipsets_path() -> PathBuf {
    Path::new(DATA_ROOT).join("fw-ipsets.json")
}

fn fw_options_path() -> PathBuf {
    Path::new(DATA_ROOT).join("fw-options.json")
}

pub fn list_ipsets() -> Vec<FwIpSet> {
    fs::read_to_string(ipsets_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn add_ipset(name: &str, cidrs: &[String], comment: &str) -> Result<Vec<FwIpSet>, String> {
    ensure_dirs()?;
    let n = crate::kvm::sanitize_tag(name)?;
    let clean: Vec<String> = cidrs
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.chars().all(|ch| ch.is_ascii_hexdigit() || matches!(ch, '.' | ':' | '/')) {
                Ok(s.to_string())
            } else {
                Err(format!("Invalid CIDR/IP in IPSet: {s}"))
            }
        })
        .collect::<Result<Vec<_>, _>>()?;
    if clean.is_empty() {
        return Err("IPSet requires at least one valid CIDR or IP".into());
    }
    let mut list = list_ipsets();
    list.retain(|s| s.name != n);
    list.push(FwIpSet {
        name: n,
        cidrs: clean,
        comment: comment.trim().into(),
    });
    fs::write(
        ipsets_path(),
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_ipset(name: &str) -> Result<Vec<FwIpSet>, String> {
    let mut list = list_ipsets();
    list.retain(|s| s.name != name);
    fs::write(
        ipsets_path(),
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn get_fw_options() -> FwOptions {
    fs::read_to_string(fw_options_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_fw_options(mut opts: FwOptions) -> Result<FwOptions, String> {
    ensure_dirs()?;
    let norm = |p: &str| -> Result<String, String> {
        match p.trim().to_uppercase().as_str() {
            "DROP" => Ok("DROP".to_string()),
            "REJECT" => Ok("REJECT".to_string()),
            "ACCEPT" => Ok("ACCEPT".to_string()),
            _ => Err("Firewall policy must be ACCEPT, DROP, or REJECT".to_string()),
        }
    };
    opts.policy_in = norm(&opts.policy_in)?;
    opts.policy_out = norm(&opts.policy_out)?;
    opts.log_level = match opts.log_level.trim().to_lowercase().as_str() {
        "emerg" | "alert" | "crit" | "err" | "warning" | "notice" | "info" | "debug" => {
            opts.log_level.trim().to_lowercase()
        }
        _ => "nolog".into(),
    };
    fs::write(
        fw_options_path(),
        serde_json::to_string_pretty(&opts).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(opts)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuestFwOptions {
    #[serde(default = "default_fw_true")]
    pub enabled: bool,
    #[serde(default = "default_fw_accept")]
    pub policy_in: String,
    #[serde(default = "default_fw_accept")]
    pub policy_out: String,
    #[serde(default = "default_fw_true")]
    pub dhcp: bool,
    #[serde(default = "default_fw_true")]
    pub macfilter: bool,
}

impl Default for GuestFwOptions {
    fn default() -> Self {
        Self {
            enabled: true,
            policy_in: "ACCEPT".into(),
            policy_out: "ACCEPT".into(),
            dhcp: true,
            macfilter: true,
        }
    }
}

fn guest_fw_options_path() -> PathBuf {
    Path::new(DATA_ROOT).join("fw-guest-options.json")
}

pub fn list_all_guest_fw_options() -> std::collections::BTreeMap<String, GuestFwOptions> {
    fs::read_to_string(guest_fw_options_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn get_guest_fw_options(scope: &str) -> GuestFwOptions {
    list_all_guest_fw_options()
        .get(scope)
        .cloned()
        .unwrap_or_default()
}

pub fn save_guest_fw_options(scope: &str, mut opts: GuestFwOptions) -> Result<GuestFwOptions, String> {
    ensure_dirs()?;
    if !scope.starts_with("vm:") && !scope.starts_with("ct:") {
        return Err("Guest firewall scope must start with vm: or ct:".into());
    }
    let norm = |p: &str| -> Result<String, String> {
        match p.trim().to_uppercase().as_str() {
            "DROP" => Ok("DROP".to_string()),
            "REJECT" => Ok("REJECT".to_string()),
            "ACCEPT" => Ok("ACCEPT".to_string()),
            _ => Err("Firewall policy must be ACCEPT, DROP, or REJECT".to_string()),
        }
    };
    opts.policy_in = norm(&opts.policy_in)?;
    opts.policy_out = norm(&opts.policy_out)?;
    let mut map = list_all_guest_fw_options();
    map.insert(scope.to_string(), opts.clone());
    fs::write(
        guest_fw_options_path(),
        serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(opts)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FwAlias {
    pub name: String,
    pub cidr: String,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FwGroupRule {
    #[serde(default = "default_fw_dir_in")]
    pub direction: String,
    #[serde(default = "default_fw_accept")]
    pub action: String,
    pub protocol: String,
    pub ports: String,
    #[serde(default)]
    pub comment: String,
}

fn default_fw_dir_in() -> String {
    "IN".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FwSecurityGroup {
    pub name: String,
    pub comment: String,
    #[serde(default)]
    pub ports: String,
    #[serde(default = "default_tcp")]
    pub protocol: String,
    #[serde(default)]
    pub rules: Vec<FwGroupRule>,
}

fn default_tcp() -> String {
    "tcp".into()
}

fn aliases_path() -> PathBuf {
    Path::new(DATA_ROOT).join("fw-aliases.json")
}

fn groups_path() -> PathBuf {
    Path::new(DATA_ROOT).join("fw-groups.json")
}

pub fn list_aliases() -> Vec<FwAlias> {
    fs::read_to_string(aliases_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn add_alias(name: &str, cidr: &str, comment: &str) -> Result<Vec<FwAlias>, String> {
    ensure_dirs()?;
    let n = crate::kvm::sanitize_tag(name)?;
    let c = cidr.trim();
    if c.is_empty() || !c.chars().all(|ch| ch.is_ascii_hexdigit() || matches!(ch, '.' | ':' | '/')) {
        return Err("Invalid CIDR / IP".into());
    }
    let mut list = list_aliases();
    list.retain(|a| a.name != n);
    list.push(FwAlias { name: n, cidr: c.into(), comment: comment.trim().into() });
    fs::write(aliases_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_alias(name: &str) -> Result<Vec<FwAlias>, String> {
    let mut list = list_aliases();
    list.retain(|a| a.name != name);
    fs::write(aliases_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn list_security_groups() -> Vec<FwSecurityGroup> {
    fs::read_to_string(groups_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn add_security_group(name: &str, protocol: &str, ports: &str, comment: &str) -> Result<Vec<FwSecurityGroup>, String> {
    add_security_group_v2(name, protocol, ports, comment, Vec::new())
}

pub fn add_security_group_v2(
    name: &str,
    protocol: &str,
    ports: &str,
    comment: &str,
    rules: Vec<FwGroupRule>,
) -> Result<Vec<FwSecurityGroup>, String> {
    ensure_dirs()?;
    let n = crate::kvm::sanitize_tag(name)?;
    let validate_proto_ports = |p_raw: &str, pts_raw: &str| -> Result<(String, String), String> {
        let proto = p_raw.trim().to_lowercase();
        if !matches!(proto.as_str(), "tcp" | "udp" | "icmp" | "icmpv6") {
            return Err("Security group protocol must be tcp, udp, icmp, or icmpv6".into());
        }
        let clean_ports: String = pts_raw.chars().filter(|c| !c.is_whitespace()).collect();
        if clean_ports != "any"
            && !clean_ports.is_empty()
            && !clean_ports.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '-')
        {
            return Err("Security group ports must be digits, commas, ranges, or 'any'".into());
        }
        Ok((proto, if clean_ports.is_empty() { "any".into() } else { clean_ports }))
    };
    let (proto, clean_ports) = validate_proto_ports(protocol, ports)?;
    let mut valid_rules = Vec::new();
    for mut gr in rules {
        let (rp, rpts) = validate_proto_ports(&gr.protocol, &gr.ports)?;
        gr.protocol = rp;
        gr.ports = rpts;
        gr.direction = if gr.direction.eq_ignore_ascii_case("OUT") { "OUT".into() } else { "IN".into() };
        gr.action = match gr.action.to_uppercase().as_str() {
            "DROP" => "DROP".into(),
            "REJECT" => "REJECT".into(),
            _ => "ACCEPT".into(),
        };
        valid_rules.push(gr);
    }
    let mut list = list_security_groups();
    list.retain(|g| g.name != n);
    list.push(FwSecurityGroup {
        name: n,
        protocol: proto,
        ports: clean_ports,
        comment: comment.trim().into(),
        rules: valid_rules,
    });
    fs::write(groups_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_security_group(name: &str) -> Result<Vec<FwSecurityGroup>, String> {
    let mut list = list_security_groups();
    list.retain(|g| g.name != name);
    fs::write(groups_path(), serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn read_firewall_log() -> Vec<String> {
    std::process::Command::new("journalctl")
        .args(["-k", "-n", "40", "--no-pager", "-g", "nft|cero_fw|DROP|REJECT"])
        .output()
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.to_string())
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nftables_always_protects_ssh_and_ui_ports() {
        let txt = render_nftables_ruleset_full(
            &[
                FirewallRule {
                    id: 1,
                    scope: "datacenter".into(),
                    target_ip: "".into(),
                    iface: "".into(),
                    security_group: "".into(),
                    macro_name: "".into(),
                    direction: "IN".into(),
                    action: "DROP".into(),
                    protocol: "tcp".into(),
                    port: "8080".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "".into(),
                    enabled: true,
                },
                FirewallRule {
                    id: 2,
                    scope: "ct:Hermes-Agent".into(),
                    target_ip: "lan_net".into(),
                    iface: "veth100i0".into(),
                    security_group: "web".into(),
                    macro_name: "".into(),
                    direction: "IN".into(),
                    action: "ACCEPT".into(),
                    protocol: "tcp".into(),
                    port: "any".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "https".into(),
                    enabled: true,
                },
            ],
            &[FwAlias {
                name: "lan_net".into(),
                cidr: "10.0.2.0/24".into(),
                comment: "".into(),
            }],
            &[FwSecurityGroup {
                name: "web".into(),
                protocol: "tcp".into(),
                ports: "80,443".into(),
                comment: "".into(),
                rules: Vec::new(),
            }],
        );
        assert!(txt.contains("tcp dport { 22, 8006 } accept"));
        assert!(txt.contains("tcp dport { 8080 } drop"));
        assert!(txt.contains("oifname \"veth100i0\" jump guest_veth100i0_in"));
        assert!(txt.contains("chain guest_veth100i0_in"));
        assert!(txt.contains("ip saddr 10.0.2.0/24 tcp dport { 80,443 } accept"));
    }

    #[test]
    fn nftables_expands_ipsets_and_vm_tap_policy() {
        let txt = render_nftables_ruleset_v2(
            &[
                FirewallRule {
                    id: 1,
                    scope: "datacenter".into(),
                    target_ip: "+mgmt".into(),
                    iface: "".into(),
                    security_group: "".into(),
                    macro_name: "".into(),
                    direction: "IN".into(),
                    action: "ACCEPT".into(),
                    protocol: "tcp".into(),
                    port: "443".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "mgmt".into(),
                    enabled: true,
                },
                FirewallRule {
                    id: 2,
                    scope: "vm:105".into(),
                    target_ip: "".into(),
                    iface: "".into(),
                    security_group: "".into(),
                    macro_name: "".into(),
                    direction: "IN".into(),
                    action: "DROP".into(),
                    protocol: "tcp".into(),
                    port: "3306".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "block-mysql".into(),
                    enabled: true,
                },
            ],
            &[],
            &[],
            &[FwIpSet {
                name: "mgmt".into(),
                cidrs: vec!["192.168.100.0/24".into(), "fd00::/64".into()],
                comment: "admin".into(),
            }],
            &FwOptions {
                enabled: true,
                policy_in: "DROP".into(),
                policy_out: "ACCEPT".into(),
                log_level: "nolog".into(),
            },
        );
        assert!(txt.contains("policy drop;"));
        assert!(txt.contains("tcp dport { 22, 8006 } accept"));
        assert!(txt.contains("ip saddr { 192.168.100.0/24 } tcp dport { 443 } accept"));
        assert!(txt.contains("ip6 saddr { fd00::/64 } tcp dport { 443 } accept"));
        assert!(txt.contains("oifname \"tap105i*\" jump guest_tap105iall_in"));
        assert!(txt.contains("chain guest_tap105iall_in"));
        assert!(txt.contains("tcp dport { 3306 } drop"));
        let logged = render_nftables_ruleset_v2(
            &[],
            &[],
            &[],
            &[],
            &FwOptions {
                enabled: true,
                policy_in: "REJECT".into(),
                policy_out: "ACCEPT".into(),
                log_level: "info".into(),
            },
        );
        assert!(logged.contains("log prefix \"cero_fw DROP: \""));

        // Node scope + Macro DNS + Multi-rule Security Group expansion
        let node_macro_txt = render_nftables_ruleset_v2(
            &[
                FirewallRule {
                    id: 10,
                    scope: "node".into(),
                    target_ip: "".into(),
                    iface: "".into(),
                    security_group: "".into(),
                    macro_name: "DNS".into(),
                    direction: "IN".into(),
                    action: "ACCEPT".into(),
                    protocol: "tcp".into(),
                    port: "any".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "dns".into(),
                    enabled: true,
                },
                FirewallRule {
                    id: 11,
                    scope: "vm:200".into(),
                    target_ip: "".into(),
                    iface: "".into(),
                    security_group: "multi".into(),
                    macro_name: "".into(),
                    direction: "IN".into(),
                    action: "ACCEPT".into(),
                    protocol: "tcp".into(),
                    port: "any".into(),
                    src_ip: "".into(),
                    src_port: "".into(),
                    log_level: "".into(),
                    comment: "".into(),
                    enabled: true,
                },
            ],
            &[],
            &[FwSecurityGroup {
                name: "multi".into(),
                comment: "".into(),
                ports: "80".into(),
                protocol: "tcp".into(),
                rules: vec![
                    FwGroupRule { direction: "IN".into(), action: "ACCEPT".into(), protocol: "tcp".into(), ports: "80,443".into(), comment: "".into() },
                    FwGroupRule { direction: "OUT".into(), action: "ACCEPT".into(), protocol: "udp".into(), ports: "443".into(), comment: "".into() },
                ],
            }],
            &[],
            &FwOptions::default(),
        );
        assert!(node_macro_txt.contains("tcp dport { 53 } accept"));
        assert!(node_macro_txt.contains("udp dport { 53 } accept"));
        assert!(node_macro_txt.contains("tcp dport { 80,443 } accept"));
        assert!(node_macro_txt.contains("chain guest_tap200iall_out"));
        assert!(node_macro_txt.contains("udp dport { 443 } accept"));
        assert!(node_macro_txt.contains("ct state established,related accept"));

        let disabled = render_nftables_ruleset_v2(
            &[],
            &[],
            &[],
            &[],
            &FwOptions {
                enabled: false,
                policy_in: "ACCEPT".into(),
                policy_out: "ACCEPT".into(),
                log_level: "nolog".into(),
            },
        );
        assert!(disabled.contains("delete table inet cero_fw"));
        assert!(disabled.contains("delete table bridge cero_fw_bridge"));
    }

    #[test]
    fn updates_and_renders_src_ip_and_src_port_in_nft_rule() {
        let r = FirewallRule {
            id: 99,
            scope: "datacenter".into(),
            target_ip: "".into(),
            iface: "".into(),
            security_group: "".into(),
            macro_name: "".into(),
            direction: "IN".into(),
            action: "ACCEPT".into(),
            protocol: "tcp".into(),
            port: "443".into(),
            src_ip: "192.168.56.0/24".into(),
            src_port: "1024-65535".into(),
            log_level: "info".into(),
            comment: "allow lan".into(),
            enabled: true,
        };
        let line = format_nft_rule(&r, "", true, false, false);
        assert!(line.contains("ip saddr 192.168.56.0/24 "));
        assert!(line.contains("tcp sport { 1024-65535 } "));
        assert!(line.contains("tcp dport { 443 } "));
        assert!(line.contains("log prefix "));

        assert!(is_valid_fw_ports("22,80,8000-8010"));
        assert!(!is_valid_fw_ports("80; rm -rf /"));
        assert!(is_strict_ip_or_cidr("10.0.0.1/24"));
        assert!(!is_strict_ip_or_cidr("10.0.0.999"));
        let dual_line = format_nft_rule(&r, "iifname \"eth0\" ", false, false, false);
        assert!(dual_line.contains("ip saddr 192.168.56.0/24"));
    }

    #[test]
    fn vnet_scope_renders_nftables_chain() {
        let rules = vec![FirewallRule {
            id: 1,
            scope: "vnet:vnet100".into(),
            target_ip: "10.99.0.0/24".into(),
            iface: "".into(),
            security_group: "".into(),
            macro_name: "".into(),
            src_ip: "".into(),
            src_port: "".into(),
            log_level: "".into(),
            port: "443".into(),
            protocol: "tcp".into(),
            direction: "IN".into(),
            action: "ACCEPT".into(),
            comment: "vnet web".into(),
            enabled: true,
        }];
        let txt = render_nftables_ruleset_v2(&rules, &[], &[], &[], &FwOptions::default());
        assert!(txt.contains("oifname \"vnet100\" jump guest_vnet100_in"));
        assert!(txt.contains("chain guest_vnet100_in"));
        assert!(txt.contains("ip saddr 10.99.0.0/24 tcp dport { 443 } accept"));
    }
}
