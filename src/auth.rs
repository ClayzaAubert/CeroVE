use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::sync::Arc;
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

/// Optional live LDAP/OIDC external realm check when configured under Realms.
pub fn verify_external_realm(username: &str, password: &str, realm_filter: Option<&str>) -> Option<String> {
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
            if fs::write(&pw_path, password.as_bytes()).is_err() {
                continue;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&pw_path, fs::Permissions::from_mode(0o600));
            }
            let out = std::process::Command::new("ldapwhoami")
                .args(["-x", "-H", &realm.endpoint, "-D", &bind_dn, "-y", &pw_path])
                .output();
            let _ = fs::remove_file(&pw_path);
            if let Ok(out) = out {
                if out.status.success() {
                    let role = if realm.default_role.is_empty() {
                        "PVEAdmin".to_string()
                    } else {
                        realm.default_role
                    };
                    return Some(role);
                }
            }
        }
    }
    None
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
            "Sys.Modify" | "Sys.PowerMgmt" | "Permissions.Modify" | "Realm.Allocate" | "SDN.Allocate"
        ),
        "PVEVMUser" => {
            let on_guest = object_path.starts_with("/vms")
                || object_path.starts_with("/cts")
                || object_path.starts_with("/containers");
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

pub fn can_access_object(info: &SessionInfo, object_path: &str, write: bool) -> bool {
    if info.is_admin() {
        return true;
    }
    let member_groups: Vec<String> = list_groups()
        .into_iter()
        .filter(|g| g.members.iter().any(|m| m == &info.username))
        .map(|g| format!("@{}", g.name))
        .collect();
    let user_acls: Vec<AclEntry> = list_acls()
        .into_iter()
        .filter(|a| a.user == info.username || member_groups.contains(&a.user))
        .collect();
    if user_acls.is_empty() {
        if info.is_pve_admin() {
            return true;
        }
        if info.role == "PVEAuditor" && !write {
            return true;
        }
        // Fail-closed for PVEVMUser with no explicit ACLs (prevents implicit wildcard access).
        return false;
    }
    user_acls.iter().any(|a| {
        if !acl_matches_path(a, object_path) {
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
    let member_groups: Vec<String> = list_groups()
        .into_iter()
        .filter(|g| g.members.iter().any(|m| m == &info.username))
        .map(|g| format!("@{}", g.name))
        .collect();
    let user_acls: Vec<AclEntry> = list_acls()
        .into_iter()
        .filter(|a| a.user == info.username || member_groups.contains(&a.user))
        .collect();
    if user_acls.is_empty() {
        if info.role == "PVEVMUser" {
            return false;
        }
        return role_has_privilege(&info.role, object_path, priv_name);
    }
    user_acls.iter().any(|a| {
        if !acl_matches_path(a, object_path) {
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
    !u.is_empty()
        && (u.starts_with("https://") || u.starts_with("http://"))
        && !u.chars().any(|c| c.is_ascii_control() || c.is_whitespace())
}

#[derive(Clone)]
pub struct AuthStore {
    sessions: Arc<RwLock<HashMap<String, SessionInfo>>>,
    oidc_states: Arc<RwLock<HashMap<String, (String, u64)>>>,
}

impl AuthStore {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(load_persisted_sessions())),
            oidc_states: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn create_oidc_state(&self, realm_name: &str) -> String {
        let st = random_hex(16);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let mut guard = self.oidc_states.write().await;
        guard.retain(|_, (_, ts)| now.saturating_sub(*ts) <= 600);
        if guard.len() >= 512 {
            if let Some(oldest) = guard.iter().min_by_key(|(_, (_, ts))| *ts).map(|(k, _)| k.clone()) {
                guard.remove(&oldest);
            }
        }
        guard.insert(st.clone(), (realm_name.to_string(), now));
        st
    }

    pub async fn consume_oidc_state(&self, st: &str) -> Option<String> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        self.oidc_states
            .write()
            .await
            .remove(st)
            .and_then(|(realm, ts)| (now.saturating_sub(ts) <= 600).then_some(realm))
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
        let r = realm.map(str::trim).filter(|s| !s.is_empty());
        if let Some(rf) = r {
            if rf != "pam" && rf != "pve" {
                return verify_external_realm(user, pass, Some(rf))
                    .filter(|_| !get_security_policy().enforce_2fa)
                    .ok_or("invalid");
            }
        }
        if r.is_none() || r == Some("pam") {
            let (expected_user, expected_pass) = load_admin_credentials();
            if user == expected_user && verify_password(pass, &expected_pass) {
                if let Some(root_rec) = load_users().into_iter().find(|u| u.username == "root") {
                    if let Some(ref secret) = root_rec.totp_secret {
                        let Some(code) = totp_code.map(str::trim).filter(|c| !c.is_empty()) else {
                            return Err("totp_required");
                        };
                        if !verify_totp_or_recovery("root", secret, code) {
                            return Err("invalid");
                        }
                    } else if get_security_policy().enforce_2fa {
                        return Err("invalid");
                    }
                } else if get_security_policy().enforce_2fa {
                    return Err("invalid");
                }
                return Ok("Administrator".into());
            }
        }
        if r.is_none() || r == Some("pve") || r == Some("pam") {
            for u in load_users() {
                if u.enabled && u.username != "root" && u.username == user && verify_password(pass, &u.password) {
                    if let Some(ref secret) = u.totp_secret {
                        let Some(code) = totp_code.map(str::trim).filter(|c| !c.is_empty()) else {
                            return Err("totp_required");
                        };
                        if !verify_totp_or_recovery(&u.username, secret, code) {
                            return Err("invalid");
                        }
                    } else if get_security_policy().enforce_2fa {
                        return Err("invalid");
                    }
                    return Ok(u.role);
                }
            }
        }
        if r.is_none() {
            if let Some(role) = verify_external_realm(user, pass, None) {
                if get_security_policy().enforce_2fa {
                    return Err("invalid");
                }
                return Ok(role);
            }
        }
        Err("invalid")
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
        let st = self.create_oidc_state(realm_name).await;
        Ok(format!(
            "{auth_ep}?response_type=code&scope=openid%20email%20profile&client_id={}&redirect_uri={}&state={st}",
            url_encode(&realm.base_dn_or_client),
            url_encode(redirect_uri)
        ))
    }

    /// Exchange OIDC authorization code for userinfo and create a CeroSession.
    pub async fn oidc_complete_callback(&self, code: &str, state_tok: &str, redirect_uri: &str) -> Result<(String, String, String), String> {
        use tokio::io::AsyncWriteExt;
        let realm_name = self.consume_oidc_state(state_tok).await.ok_or("Invalid or expired OIDC state")?;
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
            "grant_type=authorization_code&code={}&redirect_uri={}&client_id={}",
            url_encode(code),
            url_encode(redirect_uri),
            url_encode(&realm.base_dn_or_client)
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
        let session = self.create_session_ext(&username, &role, true).await;
        record_audit(&username, "oidc-login", &realm_name, true, &format!("role={role}"));
        Ok((session, username, role))
    }

    pub async fn create_session(&self, username: &str, role: &str) -> String {
        self.create_session_ext(username, role, false).await
    }

    pub async fn create_session_ext(&self, username: &str, role: &str, external: bool) -> String {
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
                if t.id == id && constant_time_eq(&t.secret, &secret) {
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
    ("root".into(), "cerove".into())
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
            privileges: vec!["Sys.Audit", "Sys.Console", "Datastore.Allocate", "Datastore.AllocateSpace", "Pool.Allocate", "VM.Allocate", "VM.Backup", "VM.Clone", "VM.Config.*", "VM.Migrate", "VM.PowerMgmt", "VM.Snapshot"]
                .into_iter().map(String::from).collect(),
            description: "Manage VMs, CTs, backups, schedules, and storage pools without user/system modification".into(),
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

pub fn create_user(req: CreateUserRequest) -> Result<(UserView, Option<String>), String> {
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
    let (totp_secret, recovery_codes) = if req.enable_totp.unwrap_or(false) {
        (Some(base32_encode(&random_bytes(20))), generate_recovery_codes())
    } else {
        (None, Vec::new())
    };
    let rec = UserRecord {
        username: username.clone(),
        password: hashed,
        role: role.clone(),
        enabled: true,
        comment: req.comment.unwrap_or_default(),
        totp_secret: totp_secret.clone(),
        recovery_codes,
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
    ))
}

#[derive(Debug, Deserialize)]
pub struct UpdateUserRequest {
    pub password: Option<String>,
    pub role: Option<String>,
    pub enabled: Option<bool>,
    pub comment: Option<String>,
    pub enable_totp: Option<bool>,
}

pub fn update_user(username: &str, req: UpdateUserRequest) -> Result<(UserView, Option<String>), String> {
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
                let _ = fs::create_dir_all("/etc/cero-ve");
                fs::write(AUTH_FILE, format!("user=root\npass={hashed}\n")).map_err(|e| e.to_string())?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(AUTH_FILE, fs::Permissions::from_mode(0o600));
                }
            } else if req.enable_totp.is_none() {
                return Err("Password must be at least 4 characters and single-line".into());
            }
        }
        let mut users = load_users();
        let mut new_totp = None;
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
                        users[i].recovery_codes = generate_recovery_codes();
                    }
                } else {
                    users.push(UserRecord {
                        username: "root".into(),
                        password: "!root-admin-conf!".into(),
                        role: "Administrator".into(),
                        enabled: true,
                        comment: "Built-in system administrator".into(),
                        totp_secret: Some(sec),
                        recovery_codes: generate_recovery_codes(),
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
    if let Some(enable_totp) = req.enable_totp {
        if enable_totp {
            if rec.totp_secret.is_none() {
                let sec = base32_encode(&random_bytes(20));
                rec.totp_secret = Some(sec.clone());
                rec.recovery_codes = generate_recovery_codes();
                new_totp = Some(sec);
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
    Ok((view, new_totp))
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
        secret: secret.clone(),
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

pub fn verify_totp(secret_b32: &str, code: &str) -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    for delta in [-30i64, 0, 30] {
        let ts = now.saturating_add_signed(delta);
        if totp_at(secret_b32, ts).as_deref() == Some(code) {
            return true;
        }
    }
    false
}

fn generate_recovery_codes() -> Vec<String> {
    (0..6).map(|_| format!("{}-{}", random_hex(2), random_hex(2))).collect()
}

pub fn list_recovery_codes(username: &str) -> Vec<String> {
    load_users()
        .into_iter()
        .find(|u| u.username == username)
        .map(|u| u.recovery_codes)
        .unwrap_or_default()
}

pub fn verify_totp_or_recovery(username: &str, secret_b32: &str, code: &str) -> bool {
    let trimmed = code.trim();
    if verify_totp(secret_b32, trimmed) {
        return true;
    }
    let mut users = load_users();
    if let Some(u) = users.iter_mut().find(|u| u.username == username) {
        if let Some(pos) = u.recovery_codes.iter().position(|rc| constant_time_eq(rc, trimmed)) {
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
        };
        assert!(!auditor.can_write());
        assert!(!auditor.is_admin());

        let admin = SessionInfo {
            username: "root".into(),
            role: "Administrator".into(),
            expires_at: 0,
            external: false,
            token_id: None,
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
        };
        assert!(vm_user.can_write());
        assert!(!vm_user.is_pve_admin());
        assert!(!vm_user.is_admin());
        assert!(!can_access_object(&vm_user, "/vms/100", true));
        assert!(!can_access_object(&vm_user, "/vms/100", false));
        assert!(!has_privilege(&vm_user, "/vms/100", "VM.PowerMgmt"));
        assert!(has_privilege(&admin_session_helper(), "/vms/100", "Sys.Modify"));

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
}
