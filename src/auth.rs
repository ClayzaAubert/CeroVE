use std::collections::HashSet;
use std::env;
use std::fs;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

const AUTH_FILE: &str = "/etc/cero-ve/admin.conf";

#[derive(Clone)]
pub struct AuthStore {
    sessions: Arc<RwLock<HashSet<String>>>,
}

impl AuthStore {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashSet::new())),
        }
    }

    pub fn verify_credentials(&self, user: &str, pass: &str) -> bool {
        let (expected_user, expected_pass) = load_admin_credentials();
        user == expected_user && pass == expected_pass
    }

    pub async fn create_session(&self) -> String {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let token = format!("cero_{nanos:x}_{:x}", std::process::id());
        self.sessions.write().await.insert(token.clone());
        token
    }

    pub async fn validate(&self, token: &str) -> bool {
        self.sessions.read().await.contains(token)
    }

    pub async fn revoke(&self, token: &str) {
        self.sessions.write().await.remove(token);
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

pub fn extract_cookie_token(cookie_header: Option<&str>) -> Option<String> {
    let raw = cookie_header?;
    for part in raw.split(';') {
        if let Some(val) = part.trim().strip_prefix("CeroSession=") {
            return Some(val.to_string());
        }
    }
    None
}
