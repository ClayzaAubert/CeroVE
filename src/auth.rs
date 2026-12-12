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

#[derive(Debug, Clone, Serialize)]
pub struct SessionInfo {
    pub username: String,
    pub role: String,
}

impl SessionInfo {
    pub fn can_write(&self) -> bool {
        self.role != "PVEAuditor"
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
}

#[derive(Debug, Deserialize)]
pub struct CreateUserRequest {
    pub username: String,
    pub password: String,
    pub role: String,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ApiTokenRecord {
    pub id: String,
    pub user: String,
    pub token_name: String,
    pub role: String,
    pub secret: String,
    pub created_at: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ApiTokenView {
    pub id: String,
    pub user: String,
    pub token_name: String,
    pub role: String,
    pub created_at: u64,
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
}

#[derive(Clone)]
pub struct AuthStore {
    sessions: Arc<RwLock<HashMap<String, SessionInfo>>>,
}

impl AuthStore {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub fn verify_credentials(&self, user: &str, pass: &str) -> Option<String> {
        let (expected_user, expected_pass) = load_admin_credentials();
        if user == expected_user && pass == expected_pass {
            return Some("Administrator".into());
        }
        for u in load_users() {
            if u.enabled && u.username == user && u.password == pass {
                return Some(u.role);
            }
        }
        None
    }

    pub async fn create_session(&self, username: &str, role: &str) -> String {
        let token = format!("cero_{}", random_hex(16));
        self.sessions.write().await.insert(
            token.clone(),
            SessionInfo {
                username: username.to_string(),
                role: role.to_string(),
            },
        );
        token
    }

    pub async fn validate_session(&self, token: &str) -> Option<SessionInfo> {
        self.sessions.read().await.get(token).cloned()
    }

    pub async fn validate_request(
        &self,
        cookie_header: Option<&str>,
        auth_header: Option<&str>,
    ) -> Option<SessionInfo> {
        if let Some(tok) = extract_cookie_token(cookie_header) {
            if let Some(info) = self.validate_session(&tok).await {
                return Some(info);
            }
        }
        if let Some((id, secret)) = extract_api_token(auth_header) {
            for t in load_tokens() {
                if t.id == id && t.secret == secret {
                    return Some(SessionInfo {
                        username: t.user,
                        role: t.role,
                    });
                }
            }
        }
        None
    }

    pub async fn revoke(&self, token: &str) {
        self.sessions.write().await.remove(token);
    }
}

fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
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
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn normalize_role(raw: &str) -> Result<String, String> {
    match raw.trim() {
        "Administrator" | "PVEAdmin" | "PVEAuditor" => Ok(raw.trim().to_string()),
        _ => Err("Role must be Administrator, PVEAdmin, or PVEAuditor".into()),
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
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(USERS_FILE, json).map_err(|e| e.to_string())
}

pub fn list_users() -> Vec<UserView> {
    let (admin_user, _) = load_admin_credentials();
    let mut out = vec![UserView {
        username: admin_user,
        role: "Administrator".into(),
        enabled: true,
        comment: "Built-in system administrator".into(),
    }];
    for u in load_users() {
        out.push(UserView {
            username: u.username,
            role: u.role,
            enabled: u.enabled,
            comment: u.comment,
        });
    }
    out
}

pub fn create_user(req: CreateUserRequest) -> Result<UserView, String> {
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
    let rec = UserRecord {
        username: username.clone(),
        password: req.password,
        role: role.clone(),
        enabled: true,
        comment: req.comment.unwrap_or_default(),
    };
    list.push(rec.clone());
    save_users(&list)?;
    Ok(UserView {
        username,
        role,
        enabled: true,
        comment: rec.comment,
    })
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
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(TOKENS_FILE, json).map_err(|e| e.to_string())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_cero_api_token_header() {
        let parsed = extract_api_token(Some("CeroAPIToken=root!ci-bot=deadbeef1234"));
        assert_eq!(parsed, Some(("root!ci-bot".into(), "deadbeef1234".into())));
        assert_eq!(extract_api_token(Some("Bearer xyz")), None);
    }

    #[test]
    fn enforces_auditor_read_only_role() {
        let auditor = SessionInfo {
            username: "viewer".into(),
            role: "PVEAuditor".into(),
        };
        assert!(!auditor.can_write());
        assert!(!auditor.is_admin());

        let admin = SessionInfo {
            username: "root".into(),
            role: "Administrator".into(),
        };
        assert!(admin.can_write());
        assert!(admin.is_admin());
    }
}
