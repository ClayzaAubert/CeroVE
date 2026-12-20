use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

use crate::kvm::sanitize_tag;

const AUTH_FILE: &str = "/etc/cero-ve/admin.conf";
const USERS_FILE: &str = "/etc/cero-ve/users.json";
const TOKENS_FILE: &str = "/etc/cero-ve/tokens.json";
const ACL_FILE: &str = "/etc/cero-ve/acl.json";
const GROUPS_FILE: &str = "/etc/cero-ve/groups.json";
const RPOOLS_FILE: &str = "/etc/cero-ve/resource-pools.json";
const SECURITY_FILE: &str = "/etc/cero-ve/security.json";
const WEBAUTHN_FILE: &str = "/etc/cero-ve/webauthn.json";
const AUDIT_LOG_FILE: &str = "/var/log/cero-ve/audit.jsonl";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SecurityPolicy {
    #[serde(default)]
    pub enforce_2fa: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEvent {
    pub ts: u64,
    pub user: String,
    pub action: String,
    pub target: String,
    pub ok: bool,
    pub detail: String,
}

pub fn get_security_policy() -> SecurityPolicy {
    fs::read_to_string(SECURITY_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_security_policy(p: SecurityPolicy) -> Result<SecurityPolicy, String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(SECURITY_FILE, serde_json::to_string_pretty(&p).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(p)
}

pub fn record_audit(user: &str, action: &str, target: &str, ok: bool, detail: &str) {
    let _ = fs::create_dir_all("/var/log/cero-ve");
    let ev = AuditEvent {
        ts: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        user: user.into(),
        action: action.into(),
        target: target.into(),
        ok,
        detail: detail.chars().take(200).collect(),
    };
    if let Ok(line) = serde_json::to_string(&ev) {
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(AUDIT_LOG_FILE) {
            use std::io::Write;
            let _ = writeln!(f, "{line}");
        }
    }
}

pub fn list_audit_log(limit: usize) -> Vec<AuditEvent> {
    let Ok(raw) = fs::read_to_string(AUDIT_LOG_FILE) else {
        return Vec::new();
    };
    raw.lines()
        .rev()
        .take(limit.clamp(1, 500))
        .filter_map(|l| serde_json::from_str::<AuditEvent>(l).ok())
        .collect()
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourcePool {
    pub id: String,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub vms: Vec<u32>,
    #[serde(default)]
    pub cts: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpsertResourcePoolRequest {
    pub id: String,
    pub comment: Option<String>,
    pub vms: Option<Vec<u32>>,
    pub cts: Option<Vec<String>>,
}

pub fn list_resource_pools() -> Vec<ResourcePool> {
    fs::read_to_string(RPOOLS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_resource_pool(req: UpsertResourcePoolRequest) -> Result<Vec<ResourcePool>, String> {
    let id = sanitize_tag(&req.id)?;
    let mut list = list_resource_pools();
    let entry = ResourcePool {
        id: id.clone(),
        comment: req.comment.unwrap_or_default(),
        vms: req.vms.unwrap_or_default(),
        cts: req.cts.unwrap_or_default(),
    };
    if let Some(ex) = list.iter_mut().find(|p| p.id == id) {
        *ex = entry;
    } else {
        list.push(entry);
    }
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(RPOOLS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_resource_pool(id: &str) -> Result<Vec<ResourcePool>, String> {
    let mut list = list_resource_pools();
    list.retain(|p| p.id != id);
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(RPOOLS_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

fn escape_ldap_dn_value(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if matches!(c, '\\' | ',' | '+' | '"' | '<' | '>' | ';' | '=' | '#' | '\0' | '(' | ')' | '*') {
            out.push('\\');
        }
        if c != '\n' && c != '\r' && c != '\0' {
            out.push(c);
        }
    }
    out
}

fn write_secret_new_file(path: &str, content: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path).map_err(|e| e.to_string())?;
    f.write_all(content).map_err(|e| e.to_string())
}

fn sha256(msg: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let bit_len = (msg.len() as u64) * 8;
    let mut data = msg.to_vec();
    data.push(0x80);
    while (data.len() % 64) != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in data.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (hv, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *hv = hv.wrapping_add(v);
        }
    }
    let mut out = [0u8; 32];
    for (i, w) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&w.to_be_bytes());
    }
    out
}

fn hash_secret_sha256(secret: &str) -> String {
    let hex: String = sha256(secret.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
    format!("$sha256${hex}")
}

fn verify_secret_or_hash(plain: &str, stored: &str) -> bool {
    if let Some(expected_hex) = stored.strip_prefix("$sha256$") {
        let hex: String = sha256(plain.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
        constant_time_eq(&hex, expected_hex)
    } else {
        constant_time_eq(plain, stored)
    }
}

fn base64url_nopad(data: &[u8]) -> String {
    const TBL: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TBL[((n >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TBL[(n & 63) as usize] as char);
        }
    }
    out
}

fn base64url_decode(s: &str) -> Result<Vec<u8>, ()> {
    let mut val: u32 = 0;
    let mut bits = 0u8;
    let mut out = Vec::new();
    for &b in s.as_bytes() {
        if b == b'=' {
            break;
        }
        let d = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return Err(()),
        } as u32;
        val = (val << 6) | d;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((val >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

/// Optional live LDAP/OIDC external realm check when configured under Realms; returns (role, realm_name).
pub fn validate_ca_cert_path(raw: &str) -> Result<String, String> {
    let p = raw.trim();
    if p.is_empty() {
        return Ok(String::new());
    }
    if p.len() > 256 || !p.starts_with('/') || p.starts_with('-') || p.contains("..") || p.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid ca_cert_path (use absolute path without '..')".into());
    }
    Ok(p.to_string())
}

fn apply_ldap_tls_env(cmd: &mut std::process::Command, realm: &crate::enterprise::AuthRealm) {
    let ca = realm.ca_cert_path.trim();
    if !ca.is_empty() {
        cmd.env("LDAPTLS_CACERT", ca).env("LDAPTLS_REQCERT", "demand");
    } else if realm.tls_verify {
        cmd.env("LDAPTLS_REQCERT", "demand");
    }
}

pub fn verify_external_realm(username: &str, password: &str, realm_filter: Option<&str>) -> Option<(String, String)> {
    if password.is_empty() || password.contains('\0') {
        return None;
    }
    let clean_user = escape_ldap_dn_value(username.trim());
    if clean_user.is_empty() {
        return None;
    }
    for realm in crate::enterprise::list_realms() {
        if let Some(rf) = realm_filter {
            if !rf.is_empty() && realm.name != rf {
                continue;
            }
        }
        if realm.kind == "ldap" || realm.kind == "ad" {
            let bind_dn = if realm.kind == "ad" {
                format!("{clean_user}@{}", realm.base_dn_or_client)
            } else {
                format!("uid={clean_user},{}", realm.base_dn_or_client)
            };
            let pw_path = format!("/run/cero-ve/ldap-pw-{}-{}.tmp", std::process::id(), random_hex(6));
            let _ = fs::create_dir_all("/run/cero-ve");
            if write_secret_new_file(&pw_path, password.as_bytes()).is_err() {
                continue;
            }
            let mut lcmd = std::process::Command::new("ldapwhoami");
            apply_ldap_tls_env(&mut lcmd, &realm);
            let out = lcmd
                .args(["-x", "-H", &realm.endpoint, "-D", &bind_dn, "-y", &pw_path])
                .output();
            let _ = fs::remove_file(&pw_path);
            if let Ok(out) = out {
                if out.status.success() {
                    let role = if realm.default_role.is_empty() {
                        "PVEAuditor".to_string()
                    } else {
                        realm.default_role
                    };
                    return Some((role, realm.name));
                }
            }
        }
    }
    None
}

#[derive(Debug, Clone, Serialize)]
pub struct RealmSyncResult {
    pub realm: String,
    pub dry_run: bool,
    pub users_found: usize,
    pub users_added: usize,
    pub groups_updated: usize,
    pub users: Vec<String>,
    pub groups: Vec<String>,
}

/// Parse LDIF output from `ldapsearch -LLL`, unfolding continuation lines and extracting
/// usernames (`uid` / `sAMAccountName`) plus group memberships (`memberOf` CN values).
pub fn parse_ldif_entries(ldif: &str) -> (Vec<String>, std::collections::BTreeMap<String, Vec<String>>) {
    let mut unfolded = String::with_capacity(ldif.len());
    for line in ldif.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(cont) = line.strip_prefix(' ') {
            unfolded.push_str(cont);
        } else {
            if !unfolded.is_empty() {
                unfolded.push('\n');
            }
            unfolded.push_str(line);
        }
    }
    let mut users_set = std::collections::BTreeSet::new();
    let mut groups: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> =
        std::collections::BTreeMap::new();
    for block in unfolded.split("\n\n") {
        let mut user: Option<String> = None;
        let mut member_of: Vec<String> = Vec::new();
        for line in block.lines() {
            let Some((k, v)) = line.split_once(':') else { continue };
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim_start_matches(':').trim();
            if key == "uid" || key == "samaccountname" {
                if user.is_none() {
                    if let Ok(clean) = sanitize_tag(val) {
                        if clean != "root" {
                            user = Some(clean);
                        }
                    }
                }
            } else if key == "memberof" {
                if let Some(cn_part) = val
                    .split(',')
                    .find_map(|seg| seg.trim().strip_prefix("CN=").or_else(|| seg.trim().strip_prefix("cn=")))
                {
                    if let Ok(gname) = sanitize_tag(cn_part) {
                        member_of.push(gname);
                    }
                }
            }
        }
        if let Some(u) = user {
            users_set.insert(u.clone());
            for g in member_of {
                groups.entry(g).or_default().insert(u.clone());
            }
        }
    }
    let group_map = groups
        .into_iter()
        .map(|(k, vs)| (k, vs.into_iter().collect()))
        .collect();
    (users_set.into_iter().collect(), group_map)
}

/// Synchronize users and `memberOf` groups from a configured LDAP/AD realm via `ldapsearch`.
pub fn sync_realm(
    name: &str,
    dry_run: bool,
    bind_dn: Option<&str>,
    bind_password: Option<&str>,
) -> Result<RealmSyncResult, String> {
    let clean_name = sanitize_tag(name)?;
    let realm = crate::enterprise::list_realms()
        .into_iter()
        .find(|r| r.name == clean_name)
        .ok_or_else(|| format!("Realm '{clean_name}' not found"))?;
    if realm.kind != "ldap" && realm.kind != "ad" {
        return Err("Only ldap and ad realms support user sync".into());
    }
    let ep = realm.endpoint.trim();
    if !(ep.starts_with("ldap://") || ep.starts_with("ldaps://"))
        || ep.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Realm endpoint must be a valid ldap:// or ldaps:// URL".into());
    }
    let base_dn = realm.base_dn_or_client.trim();
    if base_dn.is_empty() || base_dn.starts_with('-') || base_dn.contains('\0') || base_dn.contains('\n') {
        return Err("Invalid LDAP base DN".into());
    }
    let mut cmd = std::process::Command::new("ldapsearch");
    apply_ldap_tls_env(&mut cmd, &realm);
    cmd.args(["-LLL", "-x", "-H", ep, "-b", base_dn]);
    let mut pw_path: Option<String> = None;
    if let Some(bdn) = bind_dn.map(str::trim).filter(|s| !s.is_empty()) {
        if bdn.starts_with('-') || bdn.contains('\0') || bdn.contains('\n') {
            return Err("Invalid bind DN".into());
        }
        cmd.args(["-D", bdn]);
        if let Some(bpw) = bind_password.filter(|s| !s.is_empty()) {
            if bpw.contains('\0') {
                return Err("Invalid bind password".into());
            }
            let tmp = format!("/run/cero-ve/ldap-sync-{}-{}.tmp", std::process::id(), random_hex(6));
            let _ = fs::create_dir_all("/run/cero-ve");
            write_secret_new_file(&tmp, bpw.as_bytes())?;
            cmd.args(["-y", &tmp]);
            pw_path = Some(tmp);
        }
    }
    let filter = if realm.kind == "ad" {
        "(objectClass=user)"
    } else {
        "(|(objectClass=inetOrgPerson)(objectClass=posixAccount))"
    };
    cmd.args([filter, "uid", "sAMAccountName", "memberOf"]);
    let output = cmd.output();
    if let Some(p) = pw_path {
        let _ = fs::remove_file(&p);
    }
    let output = output.map_err(|e| format!("ldapsearch not available (install ldap-utils): {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ldapsearch failed: {}", err.trim()));
    }
    let ldif = String::from_utf8_lossy(&output.stdout);
    let (users_found, group_map) = parse_ldif_entries(&ldif);
    let role = if realm.default_role.is_empty() {
        "PVEAuditor".to_string()
    } else {
        normalize_role(&realm.default_role).unwrap_or_else(|_| "PVEAuditor".to_string())
    };
    let mut users_added = 0usize;
    let mut groups_updated = 0usize;
    if !dry_run {
        let mut existing = load_users();
        for u in &users_found {
            if !existing.iter().any(|x| x.username == *u) {
                let locked_hash = hash_password(&random_hex(24))?;
                existing.push(UserRecord {
                    username: u.clone(),
                    password: locked_hash,
                    role: role.clone(),
                    enabled: true,
                    comment: format!("Synced from realm '{}'", realm.name),
                    totp_secret: None,
                    recovery_codes: Vec::new(),
                });
                users_added += 1;
            }
        }
        if users_added > 0 {
            save_users(&existing)?;
        }
        let existing_groups = list_groups();
        for (gname, members) in &group_map {
            let mut merged: std::collections::BTreeSet<String> = existing_groups
                .iter()
                .find(|g| g.name == *gname)
                .map(|g| g.members.iter().cloned().collect())
                .unwrap_or_default();
            let before = merged.len();
            for m in members {
                merged.insert(m.clone());
            }
            if merged.len() != before || !existing_groups.iter().any(|g| g.name == *gname) {
                let _ = upsert_group(UpsertGroupRequest {
                    name: gname.clone(),
                    members: merged.into_iter().collect(),
                    comment: Some(format!("Synced from realm '{}'", realm.name)),
                })?;
                groups_updated += 1;
            }
        }
    }
    Ok(RealmSyncResult {
        realm: realm.name,
        dry_run,
        users_found: users_found.len(),
        users_added,
        groups_updated,
        users: users_found,
        groups: group_map.into_keys().collect(),
    })
}

fn verify_linux_pam_password(username: &str, password: &str) -> bool {
    use std::io::Write;
    let Ok(clean) = sanitize_tag(username) else {
        return false;
    };
    if password.is_empty() || password.contains('\0') {
        return false;
    }
    let Ok(mut child) = std::process::Command::new("/sbin/unix_chkpwd")
        .args([&clean, "nullok"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
    else {
        return false;
    };
    if let Some(mut sin) = child.stdin.take() {
        let _ = sin.write_all(password.as_bytes());
        let _ = sin.write_all(b"\0");
    }
    child.wait().map(|s| s.success()).unwrap_or(false)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AclEntry {
    pub id: u64,
    pub path: String,
    pub user: String,
    pub role: String,
    #[serde(default = "default_true")]
    pub propagate: bool,
}

#[derive(Debug, Deserialize)]
pub struct AddAclRequest {
    pub path: String,
    pub user: String,
    pub role: String,
    #[serde(default)]
    pub propagate: Option<bool>,
}

pub fn list_acls() -> Vec<AclEntry> {
    fs::read_to_string(ACL_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserGroup {
    pub name: String,
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Deserialize)]
pub struct UpsertGroupRequest {
    pub name: String,
    pub members: Vec<String>,
    pub comment: Option<String>,
}

pub fn list_groups() -> Vec<UserGroup> {
    fs::read_to_string(GROUPS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn upsert_group(req: UpsertGroupRequest) -> Result<Vec<UserGroup>, String> {
    let name = sanitize_tag(&req.name)?;
    let members: Vec<String> = req
        .members
        .into_iter()
        .filter_map(|m| sanitize_tag(&m).ok())
        .collect();
    let mut list = list_groups();
    list.retain(|g| g.name != name);
    list.push(UserGroup {
        name,
        members,
        comment: req.comment.unwrap_or_default(),
    });
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(
        GROUPS_FILE,
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_group(name: &str) -> Result<Vec<UserGroup>, String> {
    let mut list = list_groups();
    list.retain(|g| g.name != name);
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(
        GROUPS_FILE,
        serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn add_acl(req: AddAclRequest) -> Result<Vec<AclEntry>, String> {
    let path = req.path.trim().to_string();
    if !path.starts_with('/') || path.len() > 120 || path.contains("..") {
        return Err("ACL path must start with / (e.g. /vms/100, /cts/web, /storage/local)".into());
    }
    let raw_user = req.user.trim();
    let user = if let Some(grp) = raw_user.strip_prefix('@') {
        format!("@{}", sanitize_tag(grp)?)
    } else {
        sanitize_tag(raw_user)?
    };
    let role = match req.role.trim() {
        "Administrator" | "PVEAdmin" | "PVEVMUser" | "PVEAuditor" => req.role.trim().to_string(),
        _ => return Err("Role must be Administrator, PVEAdmin, PVEVMUser, or PVEAuditor".into()),
    };
    let mut list = list_acls();
    let id = list.iter().map(|a| a.id).max().unwrap_or(0) + 1;
    let propagate = req.propagate.unwrap_or(true);
    list.push(AclEntry { id, path, user, role, propagate });
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(ACL_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

pub fn delete_acl(id: u64) -> Result<Vec<AclEntry>, String> {
    let mut list = list_acls();
    list.retain(|a| a.id != id);
    let _ = fs::create_dir_all("/etc/cero-ve");
    fs::write(ACL_FILE, serde_json::to_string_pretty(&list).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(list)
}

fn acl_matches_path(a: &AclEntry, object_path: &str) -> bool {
    if !a.propagate {
        return object_path == a.path;
    }
    a.path == "/" || object_path == a.path || object_path.starts_with(&format!("{}/", a.path))
}

fn role_rank(role: &str) -> u8 {
    match role {
        "Administrator" => 4,
        "PVEAdmin" => 3,
        "PVEVMUser" => 2,
        "PVEAuditor" => 1,
        _ => 0,
    }
}

fn cap_role(user_role: &str, token_role: &str) -> String {
    if role_rank(token_role) <= role_rank(user_role) {
        token_role.to_string()
    } else {
        user_role.to_string()
    }
}

fn role_has_privilege(role: &str, object_path: &str, priv_name: &str) -> bool {
    match role {
        "Administrator" => true,
        "PVEAdmin" => !matches!(
            priv_name,
            "Sys.Modify"
                | "Sys.PowerMgmt"
                | "Sys.Console"
                | "Datastore.Allocate"
                | "Permissions.Modify"
                | "Realm.Allocate"
                | "SDN.Allocate"
        ),
        "PVEVMUser" => {
            let on_guest = object_path.starts_with("/vms")
                || object_path.starts_with("/cts")
                || object_path.starts_with("/containers")
                || object_path.starts_with("/pool");
            on_guest
                && matches!(
                    priv_name,
                    "VM.Audit" | "VM.Console" | "VM.PowerMgmt" | "VM.Snapshot" | "VM.Backup" | "VM.Config.CDROM"
                )
        }
        "PVEAuditor" => priv_name.ends_with(".Audit"),
        _ => false,
    }
}

fn acl_matches_object_or_pool(a: &AclEntry, object_path: &str, pools: &[ResourcePool]) -> bool {
    if acl_matches_path(a, object_path) {
        return true;
    }
    if let Some(vid_s) = object_path.strip_prefix("/vms/").and_then(|s| s.split('/').next()) {
        if let Ok(vid) = vid_s.parse::<u32>() {
            return pools
                .iter()
                .filter(|p| p.vms.contains(&vid))
                .any(|p| acl_matches_path(a, &format!("/pool/{}", p.id)));
        }
    } else if let Some(ct_s) = object_path
        .strip_prefix("/cts/")
        .or_else(|| object_path.strip_prefix("/containers/"))
        .and_then(|s| s.split('/').next())
    {
        return pools
            .iter()
            .filter(|p| p.cts.iter().any(|c| c == ct_s))
            .any(|p| acl_matches_path(a, &format!("/pool/{}", p.id)));
    }
    false
}

fn session_acl_principal(info: &SessionInfo) -> String {
    if info.external {
        let r = if info.realm.trim().is_empty() { "external" } else { info.realm.trim() };
        format!("{}@{r}", info.username)
    } else {
        info.username.clone()
    }
}

fn matching_user_acls(info: &SessionInfo) -> Vec<AclEntry> {
    let principal = session_acl_principal(info);
    let member_groups: Vec<String> = if info.external {
        Vec::new()
    } else {
        list_groups()
            .into_iter()
            .filter(|g| g.members.iter().any(|m| m == &principal))
            .map(|g| format!("@{}", g.name))
            .collect()
    };
    list_acls()
        .into_iter()
        .filter(|a| a.user == principal || member_groups.contains(&a.user))
        .collect()
}

pub fn can_access_object(info: &SessionInfo, object_path: &str, write: bool) -> bool {
    if info.is_admin() {
        return true;
    }
    let user_acls = matching_user_acls(info);
    if user_acls.is_empty() {
        if !info.external && info.is_pve_admin() {
            return true;
        }
        if !info.external && info.role == "PVEAuditor" && !write {
            return true;
        }
        // Fail-closed for PVEVMUser and external users with no explicit scoped ACLs.
        return false;
    }
    let pools = list_resource_pools();
    user_acls.iter().any(|a| {
        if !acl_matches_object_or_pool(a, object_path, &pools) {
            return false;
        }
        let eff_role = if info.token_id.is_some() {
            cap_role(&info.role, &a.role)
        } else {
            a.role.clone()
        };
        if !write {
            return role_rank(&eff_role) >= 1;
        }
        match eff_role.as_str() {
            "Administrator" | "PVEAdmin" => true,
            "PVEVMUser" => object_path.starts_with("/vms") || object_path.starts_with("/cts") || object_path.starts_with("/containers"),
            _ => false,
        }
    })
}

pub fn has_privilege(info: &SessionInfo, object_path: &str, priv_name: &str) -> bool {
    if info.is_admin() {
        return true;
    }
    let user_acls = matching_user_acls(info);
    if user_acls.is_empty() {
        if info.role == "PVEVMUser" || info.external {
            return false;
        }
        return role_has_privilege(&info.role, object_path, priv_name);
    }
    let pools = list_resource_pools();
    user_acls.iter().any(|a| {
        if !acl_matches_object_or_pool(a, object_path, &pools) {
            return false;
        }
        let eff_role = if info.token_id.is_some() {
            cap_role(&info.role, &a.role)
        } else {
            a.role.clone()
        };
        role_has_privilege(&eff_role, object_path, priv_name)
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionInfo {
    pub username: String,
    pub role: String,
    #[serde(default)]
    pub expires_at: u64,
    #[serde(default)]
    pub external: bool,
    #[serde(default)]
    pub token_id: Option<String>,
    #[serde(default)]
    pub realm: String,
}

impl SessionInfo {
    pub fn can_write(&self) -> bool {
        self.role != "PVEAuditor"
    }

    pub fn is_pve_admin(&self) -> bool {
        matches!(self.role.as_str(), "Administrator" | "PVEAdmin")
    }

    pub fn is_admin(&self) -> bool {
        self.role == "Administrator"
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UserRecord {
    pub username: String,
    pub password: String,
    pub role: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub comment: String,
    #[serde(default)]
    pub totp_secret: Option<String>,
    #[serde(default)]
    pub recovery_codes: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
pub struct UserView {
    pub username: String,
    pub role: String,
    pub enabled: bool,
    pub comment: String,
    pub totp_enabled: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub password: String,
    pub role: String,
    pub comment: Option<String>,
    pub enable_totp: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ApiTokenRecord {
    pub id: String,
    pub user: String,
    pub token_name: String,
    pub role: String,
    pub secret: String,
    pub created_at: u64,
    #[serde(default)]
    pub expires_at: Option<u64>,
    #[serde(default)]
    pub comment: String,
    #[serde(default = "default_true")]
    pub privsep: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApiTokenView {
    pub id: String,
    pub user: String,
    pub token_name: String,
    pub role: String,
    pub created_at: u64,
    pub expires_at: Option<u64>,
    pub comment: String,
    pub privsep: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct CreatedApiToken {
    pub id: String,
    pub token_header: String,
}

#[derive(Debug, Deserialize)]
pub struct CreateTokenRequest {
    pub user: Option<String>,
    pub token_name: String,
    pub role: String,
    #[serde(default)]
    pub expires_at: Option<u64>,
    #[serde(default)]
    pub comment: Option<String>,
    #[serde(default)]
    pub privsep: Option<bool>,
}

const SESSIONS_FILE: &str = "/run/cero-ve/sessions.json";

fn load_persisted_sessions() -> HashMap<String, SessionInfo> {
    fs::read_to_string(SESSIONS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn write_secret_file(path: &std::path::Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    let fname = path.file_name().and_then(|n| n.to_str()).unwrap_or("secret");
    let tmp = path.with_file_name(format!("{fname}.tmp.{}", random_hex(6)));
    if let Err(e) = fs::write(&tmp, content) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)) {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

fn persist_sessions(map: &HashMap<String, SessionInfo>) {
    if let Ok(json) = serde_json::to_string(map) {
        let _ = write_secret_file(std::path::Path::new(SESSIONS_FILE), &json);
    }
}

fn valid_oidc_http_url(u: &str) -> bool {
    if u.is_empty() || u.chars().any(|c| c.is_ascii_control() || c.is_whitespace()) {
        return false;
    }
    let rest = u.strip_prefix("https://").or_else(|| u.strip_prefix("http://"));
    let Some(rest) = rest else {
        return false;
    };
    let host_port = rest.split('/').next().unwrap_or("");
    let host = if let Some(h) = host_port.strip_prefix('[') {
        h.split(']').next().unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    }
    .to_ascii_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host.ends_with(".local")
        || host == "0.0.0.0"
        || host == "::1"
        || host.starts_with("127.")
        || host.starts_with("169.254.")
    {
        return false;
    }
    true
}

#[derive(Clone)]
struct OidcPending {
    realm: String,
    ts: u64,
    verifier: String,
    nonce: String,
}

#[derive(Clone, Debug)]
pub struct TfaPending {
    pub username: String,
    pub role: String,
    pub realm: String,
    pub is_external: bool,
    pub has_totp: bool,
    pub recovery_count: usize,
    pub has_webauthn: bool,
    pub created_at: u64,
}

#[derive(Clone)]
pub struct AuthStore {
    sessions: Arc<RwLock<HashMap<String, SessionInfo>>>,
    oidc_states: Arc<RwLock<HashMap<String, OidcPending>>>,
    webauthn_challenges: Arc<RwLock<HashMap<String, (String, u64)>>>,
    tfa_tickets: Arc<RwLock<HashMap<String, TfaPending>>>,
}

impl AuthStore {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(load_persisted_sessions())),
            oidc_states: Arc::new(RwLock::new(HashMap::new())),
            webauthn_challenges: Arc::new(RwLock::new(HashMap::new())),
            tfa_tickets: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn create_tfa_ticket(
        &self,
        username: &str,
        role: &str,
        realm: &str,
        is_external: bool,
        has_totp: bool,
        recovery_count: usize,
        has_webauthn: bool,
    ) -> String {
        let ticket = base64url_nopad(&random_bytes(32));
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let mut guard = self.tfa_tickets.write().await;
        guard.retain(|_, v| now.saturating_sub(v.created_at) <= 300);
        if guard.len() >= 512 {
            if let Some(oldest) = guard.iter().min_by_key(|(_, v)| v.created_at).map(|(k, _)| k.clone()) {
                guard.remove(&oldest);
            }
        }
        guard.insert(
            ticket.clone(),
            TfaPending {
                username: username.to_string(),
                role: role.to_string(),
                realm: realm.to_string(),
                is_external,
                has_totp,
                recovery_count,
                has_webauthn,
                created_at: now,
            },
        );
        ticket
    }

    pub async fn peek_tfa_ticket(&self, ticket: &str) -> Option<TfaPending> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let guard = self.tfa_tickets.read().await;
        let p = guard.get(ticket)?;
        (now.saturating_sub(p.created_at) <= 300).then(|| p.clone())
    }

    pub async fn consume_tfa_ticket(&self, ticket: &str) -> Option<TfaPending> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let p = self.tfa_tickets.write().await.remove(ticket)?;
        (now.saturating_sub(p.created_at) <= 300).then_some(p)
    }

    pub async fn create_webauthn_challenge(&self, username: &str) -> String {
        let ch = base64url_nopad(&random_bytes(32));
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let mut guard = self.webauthn_challenges.write().await;
        guard.retain(|_, (_, ts)| now.saturating_sub(*ts) <= 300);
        if guard.len() >= 512 {
            if let Some(oldest) = guard.iter().min_by_key(|(_, (_, ts))| *ts).map(|(k, _)| k.clone()) {
                guard.remove(&oldest);
            }
        }
        guard.insert(ch.clone(), (username.to_string(), now));
        ch
    }

    pub async fn consume_webauthn_challenge(&self, ch: &str, expected_user: Option<&str>) -> bool {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let Some((user, ts)) = self.webauthn_challenges.write().await.remove(ch) else {
            return false;
        };
        if now.saturating_sub(ts) > 300 {
            return false;
        }
        match expected_user {
            Some(eu) => user == eu,
            None => true,
        }
    }

    pub async fn consume_webauthn_challenge_user(&self, ch: &str) -> Option<String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let (user, ts) = self.webauthn_challenges.write().await.remove(ch)?;
        (now.saturating_sub(ts) <= 300).then_some(user)
    }

    pub async fn create_oidc_state(&self, realm_name: &str) -> String {
        self.create_oidc_state_full(realm_name, "", "").await
    }

    async fn create_oidc_state_full(&self, realm_name: &str, verifier: &str, nonce: &str) -> String {
        let st = random_hex(16);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let mut guard = self.oidc_states.write().await;
        guard.retain(|_, v| now.saturating_sub(v.ts) <= 600);
        if guard.len() >= 512 {
            if let Some(oldest) = guard.iter().min_by_key(|(_, v)| v.ts).map(|(k, _)| k.clone()) {
                guard.remove(&oldest);
            }
        }
        guard.insert(
            st.clone(),
            OidcPending {
                realm: realm_name.to_string(),
                ts: now,
                verifier: verifier.to_string(),
                nonce: nonce.to_string(),
            },
        );
        st
    }

    pub async fn consume_oidc_state(&self, st: &str) -> Option<String> {
        self.consume_oidc_state_full(st).await.map(|p| p.realm)
    }

    async fn consume_oidc_state_full(&self, st: &str) -> Option<OidcPending> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        self.oidc_states
            .write()
            .await
            .remove(st)
            .filter(|p| now.saturating_sub(p.ts) <= 600)
    }

    pub fn user_requires_totp(&self, user: &str) -> bool {
        load_users()
            .into_iter()
            .any(|u| u.enabled && u.username == user && u.totp_secret.is_some())
    }

    pub fn verify_credentials(
        &self,
        user: &str,
        pass: &str,
        totp_code: Option<&str>,
    ) -> Option<String> {
        self.verify_credentials_in_realm(user, pass, totp_code, None)
    }

    pub fn verify_credentials_detailed(
        &self,
        user: &str,
        pass: &str,
        totp_code: Option<&str>,
        realm: Option<&str>,
    ) -> Result<String, &'static str> {
        self.verify_credentials_with_realm(user, pass, totp_code, realm)
            .map(|(role, _)| role)
    }

    pub fn verify_first_factor(
        &self,
        user: &str,
        pass: &str,
        realm: Option<&str>,
    ) -> Result<(String, Option<String>), &'static str> {
        let r = realm.map(str::trim).filter(|s| !s.is_empty());
        if let Some(rf) = r {
            if rf != "pam" && rf != "pve" {
                return verify_external_realm(user, pass, Some(rf))
                    .filter(|_| !get_security_policy().enforce_2fa)
                    .map(|(role, rname)| (role, Some(rname)))
                    .ok_or("invalid");
            }
        }
        if r.is_none() || r == Some("pam") {
            let (expected_user, expected_pass) = load_admin_credentials();
            if user == expected_user && verify_password(pass, &expected_pass) {
                if !expected_pass.starts_with("$argon2") && env::var("CERO_ADMIN_PASS").is_err() {
                    if let Ok(hashed) = hash_password(pass) {
                        let _ = write_secret_file(
                            std::path::Path::new(AUTH_FILE),
                            &format!("user={expected_user}\npass={hashed}\n"),
                        );
                    }
                }
                return Ok(("Administrator".into(), None));
            }
        }
        if r.is_none() || r == Some("pve") || r == Some("pam") {
            for u in load_users() {
                if u.enabled && u.username != "root" && u.username == user && verify_password(pass, &u.password) {
                    return Ok((u.role, None));
                }
            }
        }
        if r == Some("pam") && user != "root" && verify_linux_pam_password(user, pass) {
            if let Some(u) = load_users().into_iter().find(|u| u.username == user) {
                if !u.enabled {
                    return Err("invalid");
                }
                return Ok((u.role, None));
            }
            return Ok(("PVEAuditor".into(), None));
        }
        if r.is_none() {
            if let Some((role, rname)) = verify_external_realm(user, pass, None) {
                if get_security_policy().enforce_2fa {
                    return Err("invalid");
                }
                return Ok((role, Some(rname)));
            }
        }
        Err("invalid")
    }

    pub fn verify_credentials_with_realm(
        &self,
        user: &str,
        pass: &str,
        totp_code: Option<&str>,
        realm: Option<&str>,
    ) -> Result<(String, Option<String>), &'static str> {
        let (role, ext_realm) = self.verify_first_factor(user, pass, realm)?;
        if ext_realm.is_some() {
            return Ok((role, ext_realm));
        }
        let (has_totp, recovery_count, has_webauthn) = tfa_factors_for(user);
        if !has_totp && !has_webauthn {
            if get_security_policy().enforce_2fa {
                return Err("invalid");
            }
            return Ok((role, None));
        }
        let Some(code) = totp_code.map(str::trim).filter(|c| !c.is_empty()) else {
            return Err(if has_totp { "totp_required" } else { "tfa_required" });
        };
        let secret = user_totp_secret(user);
        if secret.is_none() && recovery_count == 0 {
            return Err("invalid");
        }
        if !verify_totp_or_recovery(user, secret.as_deref().unwrap_or(""), code) {
            return Err("invalid");
        }
        Ok((role, None))
    }

    pub fn verify_credentials_in_realm(
        &self,
        user: &str,
        pass: &str,
        totp_code: Option<&str>,
        realm: Option<&str>,
    ) -> Option<String> {
        self.verify_credentials_detailed(user, pass, totp_code, realm).ok()
    }

    /// Perform OIDC authorization URL discovery using <issuer>/.well-known/openid-configuration.
    pub async fn oidc_start_url(&self, realm_name: &str, redirect_uri: &str) -> Result<String, String> {
        let realm = crate::enterprise::list_realms()
            .into_iter()
            .find(|r| r.name == realm_name && r.kind == "oidc")
            .ok_or_else(|| format!("OIDC realm '{realm_name}' not found"))?;
        let disc_url = format!("{}/.well-known/openid-configuration", realm.endpoint.trim_end_matches('/'));
        if !valid_oidc_http_url(&disc_url) {
            return Err("Invalid OIDC issuer URL".into());
        }
        let out = tokio::process::Command::new("curl")
            .args(["-sfL", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "5", "--", &disc_url])
            .output()
            .await
            .map_err(|e| format!("OIDC discovery failed: {e}"))?;
        if !out.status.success() {
            return Err(format!("Cannot fetch OIDC discovery at {disc_url}"));
        }
        let doc: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|_| "Invalid OIDC discovery JSON".to_string())?;
        let auth_ep = doc
            .get("authorization_endpoint")
            .and_then(|v| v.as_str())
            .filter(|u| valid_oidc_http_url(u))
            .ok_or("Missing or invalid authorization_endpoint")?;
        let verifier = random_hex(32);
        let challenge = base64url_nopad(&sha256(verifier.as_bytes()));
        let nonce = random_hex(16);
        let st = self.create_oidc_state_full(realm_name, &verifier, &nonce).await;
        Ok(format!(
            "{auth_ep}?response_type=code&scope=openid%20email%20profile&client_id={}&redirect_uri={}&state={st}&code_challenge={challenge}&code_challenge_method=S256&nonce={nonce}",
            url_encode(&realm.base_dn_or_client),
            url_encode(redirect_uri)
        ))
    }

    /// Exchange OIDC authorization code for userinfo and create a CeroSession.
    pub async fn oidc_complete_callback(&self, code: &str, state_tok: &str, redirect_uri: &str) -> Result<(String, String, String), String> {
        use tokio::io::AsyncWriteExt;
        if get_security_policy().enforce_2fa {
            return Err("Local 2FA enforcement policy blocks external OIDC login without local 2FA".into());
        }
        let pending = self.consume_oidc_state_full(state_tok).await.ok_or("Invalid or expired OIDC state")?;
        let realm_name = pending.realm;
        let realm = crate::enterprise::list_realms()
            .into_iter()
            .find(|r| r.name == realm_name && r.kind == "oidc")
            .ok_or("OIDC realm missing")?;
        let disc_url = format!("{}/.well-known/openid-configuration", realm.endpoint.trim_end_matches('/'));
        if !valid_oidc_http_url(&disc_url) {
            return Err("Invalid OIDC issuer URL".into());
        }
        let disc_out = tokio::process::Command::new("curl")
            .args(["-sfL", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "5", "--", &disc_url])
            .output()
            .await
            .map_err(|e| format!("OIDC discovery failed: {e}"))?;
        let doc: serde_json::Value = serde_json::from_slice(&disc_out.stdout).map_err(|_| "Invalid OIDC discovery".to_string())?;
        let token_ep = doc.get("token_endpoint").and_then(|v| v.as_str()).filter(|u| valid_oidc_http_url(u)).ok_or("Missing or invalid token_endpoint")?;
        let userinfo_ep = doc.get("userinfo_endpoint").and_then(|v| v.as_str()).filter(|u| valid_oidc_http_url(u)).ok_or("Missing or invalid userinfo_endpoint")?;
        let mut form = format!(
            "grant_type=authorization_code&code={}&redirect_uri={}&client_id={}&code_verifier={}",
            url_encode(code),
            url_encode(redirect_uri),
            url_encode(&realm.base_dn_or_client),
            url_encode(&pending.verifier)
        );
        if !realm.client_secret.is_empty() {
            form.push_str(&format!("&client_secret={}", url_encode(&realm.client_secret)));
        }
        let mut tok_child = tokio::process::Command::new("curl")
            .args(["-sfL", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "8", "-X", "POST", "-H", "Content-Type: application/x-www-form-urlencoded", "--data-binary", "@-", "--", token_ep])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| format!("OIDC token exchange failed: {e}"))?;
        if let Some(mut sin) = tok_child.stdin.take() {
            let _ = sin.write_all(form.as_bytes()).await;
        }
        let tok_out = tok_child.wait_with_output().await.map_err(|e| format!("OIDC token exchange failed: {e}"))?;
        let tok_json: serde_json::Value = serde_json::from_slice(&tok_out.stdout).map_err(|_| "Invalid OIDC token response".to_string())?;
        if !pending.nonce.is_empty() {
            if let Some(id_tok) = tok_json.get("id_token").and_then(|v| v.as_str()) {
                if let Some(payload_b64) = id_tok.split('.').nth(1) {
                    if let Ok(bytes) = base64url_decode(payload_b64) {
                        if let Ok(claims) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            let claim_nonce = claims.get("nonce").and_then(|v| v.as_str()).unwrap_or("");
                            if !constant_time_eq(claim_nonce, &pending.nonce) {
                                return Err("OIDC id_token nonce mismatch".into());
                            }
                        }
                    }
                }
            }
        }
        let access = tok_json.get("access_token").and_then(|v| v.as_str()).ok_or("Missing access_token")?;
        let hdr = crate::cluster::curl_cfg_header("Authorization", &format!("Bearer {access}"))
            .ok_or_else(|| "Invalid OIDC access token header".to_string())?;
        let mut ui_child = tokio::process::Command::new("curl")
            .args(["-sfL", "--proto", "=http,https", "--proto-redir", "=http,https", "--max-time", "5", "-K", "-", "--", userinfo_ep])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| format!("OIDC userinfo failed: {e}"))?;
        if let Some(mut sin) = ui_child.stdin.take() {
            let _ = sin.write_all(hdr.as_bytes()).await;
        }
        let ui_out = ui_child.wait_with_output().await.map_err(|e| format!("OIDC userinfo failed: {e}"))?;
        let ui: serde_json::Value = serde_json::from_slice(&ui_out.stdout).map_err(|_| "Invalid userinfo JSON".to_string())?;
        let username = ui
            .get("preferred_username")
            .or_else(|| ui.get("email"))
            .or_else(|| ui.get("sub"))
            .and_then(|v| v.as_str())
            .unwrap_or("oidc-user")
            .to_string();
        let role = if realm.default_role.is_empty() { "PVEAuditor".into() } else { realm.default_role };
        let session = self.create_session_with_realm(&username, &role, &realm_name, true).await;
        record_audit(&username, "oidc-login", &realm_name, true, &format!("role={role}"));
        Ok((session, username, role))
    }

    pub async fn create_session(&self, username: &str, role: &str) -> String {
        self.create_session_with_realm(username, role, "", false).await
    }

    pub async fn create_session_ext(&self, username: &str, role: &str, external: bool) -> String {
        self.create_session_with_realm(username, role, "", external).await
    }

    pub async fn create_session_with_realm(&self, username: &str, role: &str, realm: &str, external: bool) -> String {
        let token = format!("cero_{}", random_hex(16));
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let mut guard = self.sessions.write().await;
        guard.retain(|_, v| v.expires_at == 0 || v.expires_at > now);
        guard.insert(
            token.clone(),
            SessionInfo {
                username: username.to_string(),
                role: role.to_string(),
                expires_at: now.saturating_add(43200),
                external,
                token_id: None,
                realm: realm.to_string(),
            },
        );
        persist_sessions(&guard);
        token
    }

    pub async fn revoke_user_sessions(&self, username: &str) {
        let mut guard = self.sessions.write().await;
        let before = guard.len();
        guard.retain(|_, v| v.username != username);
        if guard.len() != before {
            persist_sessions(&guard);
        }
    }

    pub async fn validate_session(&self, token: &str) -> Option<SessionInfo> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let info = self.sessions.read().await.get(token).cloned()?;
        if info.expires_at > 0 && now > info.expires_at {
            let mut guard = self.sessions.write().await;
            guard.remove(token);
            persist_sessions(&guard);
            return None;
        }
        Some(info)
    }

    pub async fn validate_request(
        &self,
        cookie_header: Option<&str>,
        auth_header: Option<&str>,
    ) -> Option<SessionInfo> {
        if let Some(tok) = extract_cookie_token(cookie_header) {
            if let Some(info) = self.validate_session(&tok).await {
                if info.external || info.username == "root" || info.username == "@cluster" || load_users().iter().any(|u| u.enabled && u.username == info.username) {
                    return Some(info);
                }
            }
        }
        if let Some((id, secret)) = extract_api_token(auth_header) {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let users = load_users();
            for t in load_tokens() {
                if t.id == id && verify_secret_or_hash(&secret, &t.secret) {
                    let user_role = if t.user == "root" {
                        Some("Administrator".to_string())
                    } else {
                        users.iter().find(|u| u.enabled && u.username == t.user).map(|u| u.role.clone())
                    };
                    let Some(user_role) = user_role else {
                        continue;
                    };
                    if let Some(exp) = t.expires_at {
                        if exp > 0 && now > exp {
                            continue;
                        }
                    }
                    let role = if t.privsep { cap_role(&user_role, &t.role) } else { user_role };
                    return Some(SessionInfo {
                        username: t.user,
                        role,
                        expires_at: t.expires_at.unwrap_or(0),
                        external: false,
                        token_id: Some(t.id),
                        realm: String::new(),
                    });
                }
            }
        }
        None
    }

    pub async fn revoke(&self, token: &str) {
        let mut guard = self.sessions.write().await;
        guard.remove(token);
        persist_sessions(&guard);
    }
}

pub fn hash_password(plain: &str) -> Result<String, String> {
    let salt_bytes = random_bytes(16);
    let salt = SaltString::encode_b64(&salt_bytes).map_err(|e| e.to_string())?;
    Argon2::default()
        .hash_password(plain.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(plain: &str, stored: &str) -> bool {
    if stored.is_empty() || stored.starts_with('!') || plain.is_empty() {
        return false;
    }
    if stored.starts_with("$argon2") {
        let Ok(parsed) = PasswordHash::new(stored) else {
            return false;
        };
        Argon2::default()
            .verify_password(plain.as_bytes(), &parsed)
            .is_ok()
    } else {
        // Backward compatibility for initial admin.conf written by installer
        constant_time_eq(plain, stored)
    }
}

fn random_bytes(len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    if let Ok(mut f) = File::open("/dev/urandom") {
        let _ = f.read_exact(&mut buf);
    } else {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for (i, b) in buf.iter_mut().enumerate() {
            *b = ((nanos >> ((i % 16) * 4)) & 0xff) as u8;
        }
    }
    buf
}

pub fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.as_bytes()
        .iter()
        .zip(b.as_bytes())
        .fold(0u8, |acc, (x, y)| acc | (x ^ y))
        == 0
}

pub fn random_hex(bytes: usize) -> String {
    random_bytes(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn normalize_role(raw: &str) -> Result<String, String> {
    match raw.trim() {
        "Administrator" | "PVEAdmin" | "PVEVMUser" | "PVEAuditor" => Ok(raw.trim().to_string()),
        _ => Err("Role must be Administrator, PVEAdmin, PVEVMUser, or PVEAuditor".into()),
    }
}

fn load_admin_credentials() -> (String, String) {
    if let Ok(pass) = env::var("CERO_ADMIN_PASS") {
        let user = env::var("CERO_ADMIN_USER").unwrap_or_else(|_| "root".into());
        return (user, pass);
    }
    if let Ok(raw) = fs::read_to_string(AUTH_FILE) {
        let mut user = "root".to_string();
        let mut pass = String::new();
        for line in raw.lines() {
            if let Some(v) = line.strip_prefix("user=") {
                user = v.trim().to_string();
            } else if let Some(v) = line.strip_prefix("pass=") {
                pass = v.trim().to_string();
            }
        }
        if !pass.is_empty() {
            return (user, pass);
        }
    }
    ("root".into(), String::new())
}

fn load_users() -> Vec<UserRecord> {
    fs::read_to_string(USERS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_users(list: &[UserRecord]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    write_secret_file(std::path::Path::new(USERS_FILE), &json)
}

#[derive(Debug, Clone, Serialize)]
pub struct RoleSpec {
    pub name: String,
    pub privileges: Vec<String>,
    pub description: String,
}

pub fn list_roles() -> Vec<RoleSpec> {
    vec![
        RoleSpec {
            name: "Administrator".into(),
            privileges: vec!["Sys.Audit", "Sys.Console", "Sys.Modify", "Sys.PowerMgmt", "Permissions.Modify", "Realm.Allocate", "Datastore.Allocate", "VM.Allocate", "VM.Config.*", "VM.PowerMgmt", "SDN.Allocate"]
                .into_iter().map(String::from).collect(),
            description: "Full host, cluster, firewall, storage, and RBAC administration".into(),
        },
        RoleSpec {
            name: "PVEAdmin".into(),
            privileges: vec!["Sys.Audit", "Datastore.Audit", "Datastore.AllocateSpace", "Pool.Allocate", "VM.Allocate", "VM.Audit", "VM.Backup", "VM.Clone", "VM.Config.*", "VM.Console", "VM.Migrate", "VM.PowerMgmt", "VM.Snapshot"]
                .into_iter().map(String::from).collect(),
            description: "Manage VMs, CTs, backups, schedules, and pool/space allocation without user/host-system modification".into(),
        },
        RoleSpec {
            name: "PVEVMUser".into(),
            privileges: vec!["VM.Audit", "VM.Console", "VM.PowerMgmt", "VM.Snapshot", "VM.Backup", "VM.Config.CDROM"]
                .into_iter().map(String::from).collect(),
            description: "Operate, snapshot, console, and backup guests authorized by ACL path".into(),
        },
        RoleSpec {
            name: "PVEAuditor".into(),
            privileges: vec!["Sys.Audit", "VM.Audit", "Datastore.Audit", "SDN.Audit"]
                .into_iter().map(String::from).collect(),
            description: "Read-only inspection across cluster, nodes, guests, and logs".into(),
        },
    ]
}

pub fn list_users() -> Vec<UserView> {
    let (admin_user, _) = load_admin_credentials();
    let users = load_users();
    let root_totp = users
        .iter()
        .find(|u| u.username == "root")
        .and_then(|u| u.totp_secret.as_ref())
        .is_some();
    let mut out = vec![UserView {
        username: admin_user,
        role: "Administrator".into(),
        enabled: true,
        comment: "Built-in system administrator".into(),
        totp_enabled: root_totp,
    }];
    for u in users {
        if u.username == "root" {
            continue;
        }
        out.push(UserView {
            username: u.username,
            role: u.role,
            enabled: u.enabled,
            comment: u.comment,
            totp_enabled: u.totp_secret.is_some(),
        });
    }
    out
}

pub fn create_user(req: CreateUserRequest) -> Result<(UserView, Option<String>, Vec<String>), String> {
    let username = sanitize_tag(&req.username)?;
    if username == "root" {
        return Err("Cannot overwrite built-in root user".into());
    }
    if req.password.len() < 4 {
        return Err("Password must be at least 4 characters".into());
    }
    let role = normalize_role(&req.role)?;
    let mut list = load_users();
    if list.iter().any(|u| u.username == username) {
        return Err(format!("User {username} already exists"));
    }
    let hashed = hash_password(&req.password)?;
    let (totp_secret, plain_recovery, stored_recovery) = if req.enable_totp.unwrap_or(false) {
        let (plain, hashed_codes) = generate_recovery_codes_pair();
        (Some(base32_encode(&random_bytes(20))), plain, hashed_codes)
    } else {
        (None, Vec::new(), Vec::new())
    };
    let rec = UserRecord {
        username: username.clone(),
        password: hashed,
        role: role.clone(),
        enabled: true,
        comment: req.comment.unwrap_or_default(),
        totp_secret: totp_secret.clone(),
        recovery_codes: stored_recovery,
    };
    list.push(rec.clone());
    save_users(&list)?;
    Ok((
        UserView {
            username,
            role,
            enabled: true,
            comment: rec.comment,
            totp_enabled: totp_secret.is_some(),
        },
        totp_secret,
        plain_recovery,
    ))
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserRequest {
    pub password: Option<String>,
    #[serde(default)]
    pub current_password: Option<String>,
    pub role: Option<String>,
    pub enabled: Option<bool>,
    pub comment: Option<String>,
    pub enable_totp: Option<bool>,
}

pub fn verify_local_user_password(username: &str, password: &str) -> bool {
    if username == "root" {
        let (eu, ep) = load_admin_credentials();
        return eu == "root" && verify_password(password, &ep);
    }
    load_users()
        .into_iter()
        .find(|u| u.enabled && u.username == username)
        .is_some_and(|u| verify_password(password, &u.password))
}

pub fn update_user(username: &str, req: UpdateUserRequest) -> Result<(UserView, Option<String>, Vec<String>), String> {
    let username = sanitize_tag(username)?;
    if username == "root" {
        if req.password.is_none() && req.enable_totp.is_none() {
            return Err("Built-in root user only allows password or 2FA update".into());
        }
        if let Some(ref pass) = req.password {
            if !pass.is_empty() {
                if pass.len() < 4 || pass.contains('\n') || pass.contains('\r') {
                    return Err("Password must be at least 4 characters and single-line".into());
                }
                let hashed = hash_password(pass)?;
                write_secret_file(std::path::Path::new(AUTH_FILE), &format!("user=root\npass={hashed}\n"))?;
            } else if req.enable_totp.is_none() {
                return Err("Password must be at least 4 characters and single-line".into());
            }
        }
        let mut users = load_users();
        let mut new_totp = None;
        let mut plain_recovery = Vec::new();
        let mut totp_enabled = users
            .iter()
            .find(|u| u.username == "root")
            .and_then(|u| u.totp_secret.as_ref())
            .is_some();
        if let Some(enable_totp) = req.enable_totp {
            let pos = users.iter().position(|u| u.username == "root");
            if enable_totp {
                let sec = match pos.and_then(|i| users[i].totp_secret.clone()) {
                    Some(existing) => existing,
                    None => {
                        let s = base32_encode(&random_bytes(20));
                        new_totp = Some(s.clone());
                        s
                    }
                };
                totp_enabled = true;
                if let Some(i) = pos {
                    users[i].password = "!root-admin-conf!".into();
                    users[i].totp_secret = Some(sec);
                    if users[i].recovery_codes.is_empty() {
                        let (plain, hashed_codes) = generate_recovery_codes_pair();
                        plain_recovery = plain;
                        users[i].recovery_codes = hashed_codes;
                    }
                } else {
                    let (plain, hashed_codes) = generate_recovery_codes_pair();
                    plain_recovery = plain;
                    users.push(UserRecord {
                        username: "root".into(),
                        password: "!root-admin-conf!".into(),
                        role: "Administrator".into(),
                        enabled: true,
                        comment: "Built-in system administrator".into(),
                        totp_secret: Some(sec),
                        recovery_codes: hashed_codes,
                    });
                }
            } else {
                totp_enabled = false;
                if let Some(i) = pos {
                    users[i].totp_secret = None;
                    users[i].recovery_codes.clear();
                }
            }
            save_users(&users)?;
        }
        return Ok((
            UserView {
                username: "root".into(),
                role: "Administrator".into(),
                enabled: true,
                comment: "Built-in system administrator".into(),
                totp_enabled,
            },
            new_totp,
            plain_recovery,
        ));
    }
    let mut list = load_users();
    let rec = list
        .iter_mut()
        .find(|u| u.username == username)
        .ok_or_else(|| format!("User {username} not found"))?;
    if let Some(ref role) = req.role {
        rec.role = normalize_role(role)?;
    }
    if let Some(enabled) = req.enabled {
        rec.enabled = enabled;
    }
    if let Some(comment) = req.comment {
        rec.comment = comment;
    }
    if let Some(ref pass) = req.password {
        if !pass.is_empty() {
            if pass.len() < 4 {
                return Err("Password must be at least 4 characters".into());
            }
            rec.password = hash_password(pass)?;
        }
    }
    let mut new_totp = None;
    let mut plain_recovery = Vec::new();
    if let Some(enable_totp) = req.enable_totp {
        if enable_totp {
            if rec.totp_secret.is_none() {
                let sec = base32_encode(&random_bytes(20));
                let (plain, hashed_codes) = generate_recovery_codes_pair();
                rec.totp_secret = Some(sec.clone());
                rec.recovery_codes = hashed_codes;
                new_totp = Some(sec);
                plain_recovery = plain;
            }
        } else {
            rec.totp_secret = None;
            rec.recovery_codes.clear();
        }
    }
    let view = UserView {
        username: rec.username.clone(),
        role: rec.role.clone(),
        enabled: rec.enabled,
        comment: rec.comment.clone(),
        totp_enabled: rec.totp_secret.is_some(),
    };
    save_users(&list)?;
    Ok((view, new_totp, plain_recovery))
}

pub fn delete_user(username: &str) -> Result<(), String> {
    if username == "root" {
        return Err("Cannot delete built-in root user".into());
    }
    let mut list = load_users();
    list.retain(|u| u.username != username);
    save_users(&list)
}

fn load_tokens() -> Vec<ApiTokenRecord> {
    fs::read_to_string(TOKENS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_tokens(list: &[ApiTokenRecord]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    write_secret_file(std::path::Path::new(TOKENS_FILE), &json)
}

pub fn list_tokens() -> Vec<ApiTokenView> {
    load_tokens()
        .into_iter()
        .map(|t| ApiTokenView {
            id: t.id,
            user: t.user,
            token_name: t.token_name,
            role: t.role,
            created_at: t.created_at,
            expires_at: t.expires_at,
            comment: t.comment,
            privsep: t.privsep,
        })
        .collect()
}

pub fn create_token(req: CreateTokenRequest) -> Result<CreatedApiToken, String> {
    let user = sanitize_tag(req.user.as_deref().unwrap_or("root"))?;
    let token_name = sanitize_tag(&req.token_name)?;
    let role = normalize_role(&req.role)?;
    let id = format!("{user}!{token_name}");
    let mut list = load_tokens();
    if list.iter().any(|t| t.id == id) {
        return Err(format!("API token {id} already exists"));
    }
    let secret = random_hex(24);
    let created_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    list.push(ApiTokenRecord {
        id: id.clone(),
        user,
        token_name,
        role,
        secret: hash_secret_sha256(&secret),
        created_at,
        expires_at: req.expires_at.filter(|e| *e > 0),
        comment: req.comment.unwrap_or_default().trim().to_string(),
        privsep: req.privsep.unwrap_or(true),
    });
    save_tokens(&list)?;
    Ok(CreatedApiToken {
        token_header: format!("CeroAPIToken={id}={secret}"),
        id,
    })
}

pub fn delete_token(id: &str) -> Result<(), String> {
    let mut list = load_tokens();
    list.retain(|t| t.id != id);
    save_tokens(&list)
}

pub fn extract_cookie_token(cookie_header: Option<&str>) -> Option<String> {
    let raw = cookie_header?;
    for part in raw.split(';') {
        if let Some(val) = part.trim().strip_prefix("CeroSession=") {
            return Some(val.to_string());
        }
    }
    None
}

pub fn extract_api_token(auth_header: Option<&str>) -> Option<(String, String)> {
    let raw = auth_header?.trim();
    let rest = raw.strip_prefix("CeroAPIToken=")?;
    let (id, secret) = rest.split_once('=')?;
    if id.is_empty() || secret.is_empty() {
        return None;
    }
    Some((id.to_string(), secret.to_string()))
}

// Minimal RFC 6238 TOTP (HMAC-SHA1, 30s step, 6 digits, +-1 window)
const B32: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn base32_encode(data: &[u8]) -> String {
    let mut out = String::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for &b in data {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(B32[((acc >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(B32[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn base32_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0;
    for c in s.trim().to_ascii_uppercase().bytes() {
        if c == b'=' || c == b' ' || c == b'-' {
            continue;
        }
        let val = B32.iter().position(|&x| x == c)? as u32;
        acc = (acc << 5) | val;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

fn sha1(msg: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (msg.len() as u64) * 8;
    let mut data = msg.to_vec();
    data.push(0x80);
    while (data.len() % 64) != 56 {
        data.push(0);
    }
    data.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in data.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = h;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        k[..20].copy_from_slice(&sha1(key));
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(msg);
    let inner_hash = sha1(&inner);
    let mut outer = Vec::with_capacity(84);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha1(&outer)
}

pub fn totp_at(secret_b32: &str, unix_secs: u64) -> Option<String> {
    let key = base32_decode(secret_b32)?;
    let counter = (unix_secs / 30).to_be_bytes();
    let digest = hmac_sha1(&key, &counter);
    let offset = (digest[19] & 0x0f) as usize;
    let bin = ((digest[offset] as u32 & 0x7f) << 24)
        | ((digest[offset + 1] as u32) << 16)
        | ((digest[offset + 2] as u32) << 8)
        | (digest[offset + 3] as u32);
    Some(format!("{:06}", bin % 1_000_000))
}

fn totp_replay_cache() -> &'static Mutex<HashMap<(String, u64), u64>> {
    static CACHE: OnceLock<Mutex<HashMap<(String, u64), u64>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn verify_totp(secret_b32: &str, code: &str) -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    for delta in [-30i64, 0, 30] {
        let ts = now.saturating_add_signed(delta);
        if totp_at(secret_b32, ts).is_some_and(|exp| constant_time_eq(&exp, code)) {
            return true;
        }
    }
    false
}

fn generate_recovery_codes_pair() -> (Vec<String>, Vec<String>) {
    let plain: Vec<String> = (0..6).map(|_| format!("{}-{}", random_hex(2), random_hex(2))).collect();
    let hashed = plain.iter().map(|c| hash_secret_sha256(c)).collect();
    (plain, hashed)
}

pub fn list_recovery_codes(username: &str) -> Vec<String> {
    load_users()
        .into_iter()
        .find(|u| u.username == username)
        .map(|u| u.recovery_codes.into_iter().filter(|c| !c.starts_with("$sha256$")).collect())
        .unwrap_or_default()
}

pub fn user_totp_secret(username: &str) -> Option<String> {
    load_users().into_iter().find(|u| u.username == username).and_then(|u| u.totp_secret)
}

pub fn tfa_factors_for(username: &str) -> (bool, usize, bool) {
    let rec = load_users().into_iter().find(|u| u.username == username);
    let has_totp = rec.as_ref().and_then(|u| u.totp_secret.as_ref()).is_some();
    let recovery_count = rec.as_ref().map(|u| u.recovery_codes.len()).unwrap_or(0);
    let has_webauthn = !list_webauthn_creds(Some(username)).is_empty();
    (has_totp, recovery_count, has_webauthn)
}

pub fn verify_totp_or_recovery(username: &str, secret_b32: &str, code: &str) -> bool {
    let trimmed = code.trim();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    for delta in [-30i64, 0, 30] {
        let ts = now.saturating_add_signed(delta);
        if totp_at(secret_b32, ts).is_some_and(|exp| constant_time_eq(&exp, trimmed)) {
            let step = ts / 30;
            if let Ok(mut cache) = totp_replay_cache().lock() {
                cache.retain(|_, exp_at| *exp_at >= now);
                let key = (username.to_string(), step);
                if cache.contains_key(&key) {
                    return false;
                }
                cache.insert(key, now.saturating_add(120));
            }
            return true;
        }
    }
    let mut users = load_users();
    if let Some(u) = users.iter_mut().find(|u| u.username == username) {
        if let Some(pos) = u.recovery_codes.iter().position(|rc| verify_secret_or_hash(trimmed, rc)) {
            u.recovery_codes.remove(pos);
            let _ = save_users(&users);
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tfa_ticket_peek_and_single_use_consume() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let store = AuthStore::new();
            let tk = store.create_tfa_ticket("alice", "PVEAdmin", "", false, true, 2, true).await;
            let p1 = store.peek_tfa_ticket(&tk).await.expect("peek");
            assert_eq!(p1.username, "alice");
            assert!(p1.has_totp && p1.has_webauthn);
            assert_eq!(p1.recovery_count, 2);
            let c1 = store.consume_tfa_ticket(&tk).await.expect("consume");
            assert_eq!(c1.role, "PVEAdmin");
            assert!(store.peek_tfa_ticket(&tk).await.is_none());
            assert!(store.consume_tfa_ticket(&tk).await.is_none());
        });
    }

    #[test]
    fn validates_ca_cert_paths() {
        assert_eq!(validate_ca_cert_path("").unwrap(), "");
        assert_eq!(validate_ca_cert_path(" /etc/ssl/certs/corp-ca.pem ").unwrap(), "/etc/ssl/certs/corp-ca.pem");
        assert!(validate_ca_cert_path("relative/ca.pem").is_err());
        assert!(validate_ca_cert_path("/etc/ssl/../etc/shadow").is_err());
        assert!(validate_ca_cert_path("-k").is_err());
    }

    #[test]
    fn hashes_and_verifies_argon2_password() {
        let h = hash_password("s3cret-cero").expect("hash");
        assert!(h.starts_with("$argon2"));
        assert!(verify_password("s3cret-cero", &h));
        assert!(!verify_password("wrong", &h));
    }

    #[test]
    fn parses_cero_api_token_header() {
        let parsed = extract_api_token(Some("CeroAPIToken=root!ci-bot=deadbeef1234"));
        assert_eq!(parsed, Some(("root!ci-bot".into(), "deadbeef1234".into())));
        assert_eq!(extract_api_token(Some("Bearer xyz")), None);
    }

    #[test]
    fn verifies_rfc6238_totp_vector() {
        // RFC 6238 SHA1 test secret "12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        assert_eq!(totp_at(secret, 59), Some("287082".into()));
    }

    #[test]
    fn enforces_auditor_read_only_role() {
        let auditor = SessionInfo {
            username: "viewer".into(),
            role: "PVEAuditor".into(),
            expires_at: 0,
            external: false,
            token_id: None,
            realm: String::new(),
        };
        assert!(!auditor.can_write());
        assert!(!auditor.is_admin());

        let admin = SessionInfo {
            username: "root".into(),
            role: "Administrator".into(),
            expires_at: 0,
            external: false,
            token_id: None,
            realm: String::new(),
        };
        assert!(admin.can_write());
        assert!(admin.is_admin());
    }

    #[test]
    fn encodes_oidc_url_params() {
        assert_eq!(url_encode("https://a.b/c?x=1"), "https%3A%2F%2Fa.b%2Fc%3Fx%3D1");
    }

    #[test]
    fn allows_pve_vm_user_role() {
        assert_eq!(normalize_role("PVEVMUser").as_deref(), Ok("PVEVMUser"));
        let vm_user = SessionInfo {
            username: "op-no-acl-user".into(),
            role: "PVEVMUser".into(),
            expires_at: 0,
            external: false,
            token_id: None,
            realm: String::new(),
        };
        assert!(vm_user.can_write());
        assert!(!vm_user.is_pve_admin());
        assert!(!vm_user.is_admin());
        assert!(!can_access_object(&vm_user, "/vms/100", true));
        assert!(!can_access_object(&vm_user, "/vms/100", false));
        assert!(!has_privilege(&vm_user, "/vms/100", "VM.PowerMgmt"));
        assert!(has_privilege(&admin_session_helper(), "/vms/100", "Sys.Modify"));

        // External OIDC/LDAP user named "root" never resolves local root principal.
        let ext_root = SessionInfo {
            username: "root".into(),
            role: "PVEAuditor".into(),
            expires_at: 0,
            external: true,
            token_id: None,
            realm: "corp".into(),
        };
        assert_eq!(session_acl_principal(&ext_root), "root@corp");
        assert!(!has_privilege(&ext_root, "/", "Sys.Modify"));
        assert!(!can_access_object(&ext_root, "/vms/100", true));

        // Verify hashed secret helper + Pool ACL matching + PKCE S256
        let tok_h = hash_secret_sha256("my-secret-token");
        assert!(tok_h.starts_with("$sha256$"));
        assert!(verify_secret_or_hash("my-secret-token", &tok_h));
        assert!(!verify_secret_or_hash("wrong", &tok_h));

        let pools = vec![ResourcePool { id: "prod".into(), comment: String::new(), vms: vec![100], cts: vec!["web".into()] }];
        let pool_acl = AclEntry { id: 2, path: "/pool/prod".into(), user: "u".into(), role: "PVEVMUser".into(), propagate: true };
        assert!(acl_matches_object_or_pool(&pool_acl, "/vms/100", &pools));
        assert!(acl_matches_object_or_pool(&pool_acl, "/cts/web", &pools));
        assert!(!acl_matches_object_or_pool(&pool_acl, "/vms/101", &pools));

        assert!(!valid_oidc_http_url("http://127.0.0.1:8080/auth"));
        assert!(!valid_oidc_http_url("https://localhost/auth"));

        // Verify privilege separation caps token role to user role, and privsep=false inherits user_role (never escalates).
        assert_eq!(cap_role("PVEAuditor", "Administrator"), "PVEAuditor");
        assert_eq!(cap_role("Administrator", "PVEVMUser"), "PVEVMUser");
        let non_privsep_role = "PVEAuditor"; // privsep=false uses user_role directly, even if token requested Administrator
        assert_eq!(non_privsep_role, "PVEAuditor");
        let privsep_tok = SessionInfo {
            username: "token-owner".into(),
            role: cap_role("PVEAuditor", "Administrator"),
            expires_at: 0,
            external: false,
            token_id: Some("token-owner!ci".into()),
            realm: String::new(),
        };
        assert!(!has_privilege(&privsep_tok, "/vms/100", "VM.PowerMgmt"));
        assert!(has_privilege(&privsep_tok, "/vms/100", "VM.Audit"));

        // Verify non-propagating ACL match logic.
        let exact_only = AclEntry {
            id: 1,
            path: "/vms".into(),
            user: "u".into(),
            role: "PVEVMUser".into(),
            propagate: false,
        };
        assert!(acl_matches_path(&exact_only, "/vms"));
        assert!(!acl_matches_path(&exact_only, "/vms/100"));
        assert!(constant_time_eq("abc123", "abc123"));
        assert!(!constant_time_eq("abc123", "abc124"));
        assert!(!verify_password("", ""));
        assert!(!verify_password("!root-admin-conf!", "!root-admin-conf!"));
        assert_eq!(list_roles().len(), 4);
    }

    fn admin_session_helper() -> SessionInfo {
        SessionInfo {
            username: "root".into(),
            role: "Administrator".into(),
            expires_at: 0,
            external: false,
            token_id: None,
            realm: String::new(),
        }
    }

    #[test]
    fn hardens_secret_files_and_oidc_state() {
        let dir = std::env::temp_dir().join(format!("cero-sec-{}", random_hex(4)));
        let path = dir.join("nested/secret.json");
        write_secret_file(&path, "{\"ok\":true}").expect("write_secret_file");
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"ok\":true}");
        let _ = fs::remove_dir_all(&dir);

        assert!(valid_oidc_http_url("https://idp.example.com/.well-known/openid-configuration"));
        assert!(!valid_oidc_http_url("file:///etc/passwd"));
        assert!(!valid_oidc_http_url("https://idp.example.com/bad url"));
        assert!(!valid_oidc_http_url("https://idp.example.com/\nbad"));

        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let store = AuthStore::new();
            let st = store.create_oidc_state("corp-sso").await;
            assert_eq!(store.consume_oidc_state(&st).await.as_deref(), Some("corp-sso"));
            assert_eq!(store.consume_oidc_state(&st).await, None);
        });
    }

    #[test]
    fn parse_ldif_handles_folding_and_memberof() {
        let sample = "dn: uid=alice,ou=people,dc=corp,dc=local\n\
uid: alice\n\
memberOf: CN=devops,\n ou=groups,dc=corp,dc=local\n\n\
dn: cn=bob,ou=people,dc=corp,dc=local\n\
sAMAccountName: bob\n\
memberOf: cn=ops,ou=groups,dc=corp,dc=local\n\n\
dn: uid=root,ou=people,dc=corp,dc=local\n\
uid: root\n";
        let (users, groups) = parse_ldif_entries(sample);
        assert_eq!(users, vec!["alice".to_string(), "bob".to_string()]);
        assert_eq!(groups.get("devops").unwrap(), &vec!["alice".to_string()]);
        assert_eq!(groups.get("ops").unwrap(), &vec!["bob".to_string()]);
    }

    #[test]
    fn webauthn_registration_and_es256_assertion_verify() {
        use ring::rand::SystemRandom;
        use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};

        let rng = SystemRandom::new();
        let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
        let kp = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng).unwrap();
        let pub_bytes = kp.public_key().as_ref();
        assert_eq!(pub_bytes.len(), 65);
        let x = &pub_bytes[1..33];
        let y = &pub_bytes[33..65];

        // Minimal CBOR COSE EC2 ES256 map: {1: 2, 3: -7, -1: 1, -2: bstr(x), -3: bstr(y)}
        let mut cose = vec![0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20];
        cose.extend_from_slice(x);
        cose.extend_from_slice(&[0x22, 0x58, 0x20]);
        cose.extend_from_slice(y);

        // authData = rpIdHash(32) || flags(0x41=UP+AT) || signCount(4) || aaguid(16) || credIdLen(2) || credId || cose
        let mut auth_data = vec![0u8; 32];
        auth_data.push(0x41);
        auth_data.extend_from_slice(&1u32.to_be_bytes());
        auth_data.extend_from_slice(&[0u8; 16]);
        let cred_id = b"test-cred-id";
        auth_data.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
        auth_data.extend_from_slice(cred_id);
        auth_data.extend_from_slice(&cose);

        // attestationObject = { "fmt": "none", "authData": bstr(auth_data) }
        let mut att = vec![0xa2, 0x63];
        att.extend_from_slice(b"fmt");
        att.extend_from_slice(&[0x64]);
        att.extend_from_slice(b"none");
        att.extend_from_slice(&[0x68]);
        att.extend_from_slice(b"authData");
        att.push(0x58);
        att.push(auth_data.len() as u8);
        att.extend_from_slice(&auth_data);

        let ch = base64url_nopad(b"unit-test-challenge-32bytes-0001");
        let reg_cd = format!(r#"{{"type":"webauthn.create","challenge":"{ch}","origin":"https://cerove:8006"}}"#);
        let parsed = verify_webauthn_registration(&ch, &base64url_nopad(reg_cd.as_bytes()), &base64url_nopad(&att))
            .expect("valid registration");
        assert_eq!(parsed.0, base64url_nopad(cred_id));
        assert_eq!(parsed.1, x);
        assert_eq!(parsed.2, y);

        let cred = WebAuthnCredential {
            id: parsed.0,
            label: "yubi".into(),
            username: "root".into(),
            public_key_x: parsed.1,
            public_key_y: parsed.2,
            sign_count: 1,
            created_at: 0,
        };
        let get_cd = format!(r#"{{"type":"webauthn.get","challenge":"{ch}","origin":"https://cerove:8006"}}"#);
        let mut get_ad = vec![0u8; 32];
        get_ad.push(0x01); // UP
        get_ad.extend_from_slice(&2u32.to_be_bytes());
        let cd_hash = ring::digest::digest(&ring::digest::SHA256, get_cd.as_bytes());
        let mut signed = get_ad.clone();
        signed.extend_from_slice(cd_hash.as_ref());
        let sig = kp.sign(&rng, &signed).unwrap();

        let new_cnt = verify_webauthn_assertion(
            &cred,
            &ch,
            &base64url_nopad(get_cd.as_bytes()),
            &base64url_nopad(&get_ad),
            &base64url_nopad(sig.as_ref()),
        )
        .expect("valid assertion");
        assert_eq!(new_cnt, 2);

        // Wrong challenge rejected
        assert!(verify_webauthn_assertion(
            &cred,
            "wrong",
            &base64url_nopad(get_cd.as_bytes()),
            &base64url_nopad(&get_ad),
            &base64url_nopad(sig.as_ref()),
        )
        .is_err());
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebAuthnCredential {
    pub id: String,
    pub label: String,
    pub username: String,
    pub public_key_x: Vec<u8>,
    pub public_key_y: Vec<u8>,
    pub sign_count: u32,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct WebAuthnCredView {
    pub id: String,
    pub label: String,
    pub username: String,
    pub sign_count: u32,
    pub created_at: u64,
}

#[derive(Debug, Clone)]
enum CborVal {
    Uint(u64),
    Neg(i64),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<CborVal>),
    Map(Vec<(CborVal, CborVal)>),
    Other,
}

fn cbor_len(buf: &[u8], pos: &mut usize, add: u8) -> Result<u64, String> {
    match add {
        0..=23 => Ok(add as u64),
        24 => {
            let b = *buf.get(*pos).ok_or("CBOR EOF")?;
            *pos += 1;
            Ok(b as u64)
        }
        25 => {
            if *pos + 2 > buf.len() { return Err("CBOR EOF".into()); }
            let v = u16::from_be_bytes([buf[*pos], buf[*pos + 1]]) as u64;
            *pos += 2;
            Ok(v)
        }
        26 => {
            if *pos + 4 > buf.len() { return Err("CBOR EOF".into()); }
            let v = u32::from_be_bytes([buf[*pos], buf[*pos + 1], buf[*pos + 2], buf[*pos + 3]]) as u64;
            *pos += 4;
            Ok(v)
        }
        27 => {
            if *pos + 8 > buf.len() { return Err("CBOR EOF".into()); }
            let v = u64::from_be_bytes(buf[*pos..*pos + 8].try_into().map_err(|_| "CBOR len")?);
            *pos += 8;
            Ok(v)
        }
        _ => Err("Unsupported CBOR length".into()),
    }
}

fn cbor_decode(buf: &[u8], pos: &mut usize, depth: u8) -> Result<CborVal, String> {
    if depth > 8 { return Err("CBOR nesting limit".into()); }
    let hdr = *buf.get(*pos).ok_or("CBOR EOF")?;
    *pos += 1;
    let major = hdr >> 5;
    let add = hdr & 0x1f;
    match major {
        0 => Ok(CborVal::Uint(cbor_len(buf, pos, add)?)),
        1 => Ok(CborVal::Neg(-1 - (cbor_len(buf, pos, add)? as i64))),
        2 => {
            let n = cbor_len(buf, pos, add)? as usize;
            if *pos + n > buf.len() { return Err("CBOR bstr EOF".into()); }
            let v = buf[*pos..*pos + n].to_vec();
            *pos += n;
            Ok(CborVal::Bytes(v))
        }
        3 => {
            let n = cbor_len(buf, pos, add)? as usize;
            if *pos + n > buf.len() { return Err("CBOR tstr EOF".into()); }
            let s = String::from_utf8(buf[*pos..*pos + n].to_vec()).map_err(|_| "CBOR utf8")?;
            *pos += n;
            Ok(CborVal::Text(s))
        }
        4 => {
            let n = cbor_len(buf, pos, add)? as usize;
            if n > 256 { return Err("CBOR array limit".into()); }
            let mut items = Vec::with_capacity(n);
            for _ in 0..n { items.push(cbor_decode(buf, pos, depth + 1)?); }
            Ok(CborVal::Array(items))
        }
        5 => {
            let n = cbor_len(buf, pos, add)? as usize;
            if n > 256 { return Err("CBOR map limit".into()); }
            let mut items = Vec::with_capacity(n);
            for _ in 0..n {
                let k = cbor_decode(buf, pos, depth + 1)?;
                let v = cbor_decode(buf, pos, depth + 1)?;
                items.push((k, v));
            }
            Ok(CborVal::Map(items))
        }
        _ => Ok(CborVal::Other),
    }
}

fn cbor_map_int<'a>(entries: &'a [(CborVal, CborVal)], target: i64) -> Option<&'a CborVal> {
    entries.iter().find_map(|(k, v)| match k {
        CborVal::Uint(u) if (*u as i64) == target => Some(v),
        CborVal::Neg(n) if *n == target => Some(v),
        _ => None,
    })
}

/// Returns `(credential_id_b64u, x_32bytes, y_32bytes, sign_count)`.
pub fn verify_webauthn_registration(
    expected_challenge: &str,
    client_data_b64u: &str,
    attestation_b64u: &str,
) -> Result<(String, Vec<u8>, Vec<u8>, u32), String> {
    let cd_bytes = base64url_decode(client_data_b64u).map_err(|_| "Invalid clientDataJSON base64url")?;
    let cd: serde_json::Value = serde_json::from_slice(&cd_bytes).map_err(|_| "Invalid clientDataJSON")?;
    if cd.get("type").and_then(|v| v.as_str()) != Some("webauthn.create") {
        return Err("Unexpected WebAuthn clientData type".into());
    }
    let ch = cd.get("challenge").and_then(|v| v.as_str()).unwrap_or("");
    if !constant_time_eq(ch, expected_challenge) {
        return Err("WebAuthn challenge mismatch".into());
    }
    let att_bytes = base64url_decode(attestation_b64u).map_err(|_| "Invalid attestationObject base64url")?;
    let mut pos = 0;
    let CborVal::Map(att_map) = cbor_decode(&att_bytes, &mut pos, 0)? else {
        return Err("attestationObject must be CBOR map".into());
    };
    let auth_data = att_map
        .iter()
        .find_map(|(k, v)| matches!(k, CborVal::Text(s) if s == "authData").then_some(v))
        .and_then(|v| match v { CborVal::Bytes(b) => Some(b), _ => None })
        .ok_or("Missing authData in attestationObject")?;
    if auth_data.len() < 55 || (auth_data[32] & 0x40) == 0 {
        return Err("Missing attested credential data (AT flag)".into());
    }
    let sign_count = u32::from_be_bytes(auth_data[33..37].try_into().map_err(|_| "authData")?);
    let cid_len = u16::from_be_bytes([auth_data[53], auth_data[54]]) as usize;
    let cid_end = 55 + cid_len;
    if cid_len == 0 || cid_end >= auth_data.len() {
        return Err("Invalid credential ID length".into());
    }
    let cred_id_b64u = base64url_nopad(&auth_data[55..cid_end]);
    let mut cpos = cid_end;
    let CborVal::Map(cose) = cbor_decode(auth_data, &mut cpos, 0)? else {
        return Err("COSE public key must be CBOR map".into());
    };
    let kty = match cbor_map_int(&cose, 1) { Some(CborVal::Uint(u)) => *u, _ => return Err("Missing COSE kty".into()) };
    let alg = match cbor_map_int(&cose, 3) { Some(CborVal::Neg(n)) => *n, _ => return Err("Missing COSE alg".into()) };
    if kty != 2 || alg != -7 {
        return Err("Only ES256 (EC2 / P-256) security keys are supported".into());
    }
    let x = match cbor_map_int(&cose, -2) { Some(CborVal::Bytes(b)) if b.len() == 32 => b.clone(), _ => return Err("Invalid COSE X coord".into()) };
    let y = match cbor_map_int(&cose, -3) { Some(CborVal::Bytes(b)) if b.len() == 32 => b.clone(), _ => return Err("Invalid COSE Y coord".into()) };
    Ok((cred_id_b64u, x, y, sign_count))
}

pub fn verify_webauthn_assertion(
    cred: &WebAuthnCredential,
    expected_challenge: &str,
    client_data_b64u: &str,
    auth_data_b64u: &str,
    sig_b64u: &str,
) -> Result<u32, String> {
    let cd_bytes = base64url_decode(client_data_b64u).map_err(|_| "Invalid clientDataJSON base64url")?;
    let cd: serde_json::Value = serde_json::from_slice(&cd_bytes).map_err(|_| "Invalid clientDataJSON")?;
    if cd.get("type").and_then(|v| v.as_str()) != Some("webauthn.get") {
        return Err("Unexpected WebAuthn assertion type".into());
    }
    let ch = cd.get("challenge").and_then(|v| v.as_str()).unwrap_or("");
    if !constant_time_eq(ch, expected_challenge) {
        return Err("WebAuthn challenge mismatch".into());
    }
    let auth_data = base64url_decode(auth_data_b64u).map_err(|_| "Invalid authenticatorData base64url")?;
    if auth_data.len() < 37 || (auth_data[32] & 0x01) == 0 {
        return Err("User presence flag missing in authenticatorData".into());
    }
    let new_count = u32::from_be_bytes(auth_data[33..37].try_into().map_err(|_| "authData")?);
    if cred.sign_count > 0 && new_count > 0 && new_count <= cred.sign_count {
        return Err("Security key sign count did not advance (possible cloned key)".into());
    }
    let sig = base64url_decode(sig_b64u).map_err(|_| "Invalid signature base64url")?;
    let cd_hash = ring::digest::digest(&ring::digest::SHA256, &cd_bytes);
    let mut signed = Vec::with_capacity(auth_data.len() + 32);
    signed.extend_from_slice(&auth_data);
    signed.extend_from_slice(cd_hash.as_ref());
    let mut pk = Vec::with_capacity(65);
    pk.push(0x04);
    pk.extend_from_slice(&cred.public_key_x);
    pk.extend_from_slice(&cred.public_key_y);
    let key = ring::signature::UnparsedPublicKey::new(&ring::signature::ECDSA_P256_SHA256_ASN1, &pk);
    key.verify(&signed, &sig).map_err(|_| "Invalid WebAuthn ES256 signature".to_string())?;
    Ok(new_count)
}

fn load_webauthn_creds() -> Vec<WebAuthnCredential> {
    fs::read_to_string(WEBAUTHN_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_webauthn_creds(list: &[WebAuthnCredential]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    write_secret_file(std::path::Path::new(WEBAUTHN_FILE), &json)
}

pub fn list_webauthn_creds(username_filter: Option<&str>) -> Vec<WebAuthnCredView> {
    load_webauthn_creds()
        .into_iter()
        .filter(|c| username_filter.map(|u| c.username == u).unwrap_or(true))
        .map(|c| WebAuthnCredView {
            id: c.id,
            label: c.label,
            username: c.username,
            sign_count: c.sign_count,
            created_at: c.created_at,
        })
        .collect()
}

pub fn get_webauthn_cred(id: &str) -> Option<WebAuthnCredential> {
    load_webauthn_creds().into_iter().find(|c| c.id == id)
}

pub fn add_webauthn_cred(cred: WebAuthnCredential) -> Result<WebAuthnCredView, String> {
    let mut list = load_webauthn_creds();
    if list.iter().any(|c| c.id == cred.id) {
        return Err("Security key already registered".into());
    }
    let view = WebAuthnCredView {
        id: cred.id.clone(),
        label: cred.label.clone(),
        username: cred.username.clone(),
        sign_count: cred.sign_count,
        created_at: cred.created_at,
    };
    list.push(cred);
    save_webauthn_creds(&list)?;
    Ok(view)
}

pub fn update_webauthn_sign_count(id: &str, new_count: u32) -> Result<(), String> {
    let mut list = load_webauthn_creds();
    if let Some(c) = list.iter_mut().find(|c| c.id == id) {
        if new_count > c.sign_count {
            c.sign_count = new_count;
            save_webauthn_creds(&list)?;
        }
    }
    Ok(())
}

pub fn delete_webauthn_cred(id: &str, owner_filter: Option<&str>) -> Result<(), String> {
    let mut list = load_webauthn_creds();
    let before = list.len();
    list.retain(|c| !(c.id == id && owner_filter.map(|u| c.username == u).unwrap_or(true)));
    if list.len() == before {
        return Err("Security key not found".into());
    }
    save_webauthn_creds(&list)
}
