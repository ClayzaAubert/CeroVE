use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use crate::kvm::sanitize_tag;

const SHARES_FILE: &str = "/etc/cero-ve/smb-shares.json";
const SMB_USERS_FILE: &str = "/etc/cero-ve/smb-users.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmbShare {
    pub name: String,
    pub path: String,
    #[serde(default = "default_true")]
    pub browseable: bool,
    #[serde(default)]
    pub read_only: bool,
    #[serde(default = "default_true")]
    pub guest_ok: bool,
    #[serde(default)]
    pub valid_users: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct AddShareRequest {
    pub name: String,
    pub path: String,
    pub read_only: Option<bool>,
    pub guest_ok: Option<bool>,
    pub valid_users: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SetSmbUserRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SmbStatus {
    pub installed: bool,
    pub active: bool,
    pub shares: Vec<SmbShare>,
    pub users: Vec<String>,
}

pub fn list_shares() -> Vec<SmbShare> {
    fs::read_to_string(SHARES_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_shares(list: &[SmbShare]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(SHARES_FILE, json).map_err(|e| e.to_string())
}

pub fn list_smb_users() -> Vec<String> {
    fs::read_to_string(SMB_USERS_FILE)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_smb_users(list: &[String]) -> Result<(), String> {
    let _ = fs::create_dir_all("/etc/cero-ve");
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(SMB_USERS_FILE, json).map_err(|e| e.to_string())
}

pub fn smb_status() -> SmbStatus {
    let installed = Path::new("/usr/sbin/smbd").exists();
    let active = if installed {
        Command::new("systemctl")
            .args(["is-active", "smbd"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "active")
            .unwrap_or(false)
    } else {
        false
    };
    SmbStatus {
        installed,
        active,
        shares: list_shares(),
        users: list_smb_users(),
    }
}

pub async fn install_samba() -> Result<(), String> {
    let _ = tokio::process::Command::new("dpkg")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["--configure", "-a"])
        .status()
        .await;
    let _ = tokio::process::Command::new("apt-get")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["update", "-q"])
        .status()
        .await;
    let out = tokio::process::Command::new("apt-get")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .args(["install", "-y", "samba"])
        .output()
        .await
        .map_err(|e| format!("apt-get install samba failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let _ = apply_smb_config();
    Ok(())
}

pub fn render_smb_conf(shares: &[SmbShare]) -> String {
    let mut conf = String::from(
        "[global]\n   workgroup = WORKGROUP\n   server string = Cero VE NAS\n   security = user\n   map to guest = Bad User\n   dns proxy = no\n",
    );
    for s in shares {
        conf.push_str(&format!(
            "\n[{}]\n   path = {}\n   browseable = {}\n   read only = {}\n   guest ok = {}\n   create mask = 0664\n   directory mask = 0775\n",
            s.name,
            s.path,
            if s.browseable { "yes" } else { "no" },
            if s.read_only { "yes" } else { "no" },
            if s.guest_ok { "yes" } else { "no" },
        ));
        if !s.valid_users.trim().is_empty() {
            conf.push_str(&format!("   valid users = {}\n", s.valid_users.trim()));
        }
    }
    conf
}

pub fn apply_smb_config() -> Result<(), String> {
    let shares = list_shares();
    for s in &shares {
        let _ = fs::create_dir_all(&s.path);
    }
    let _ = fs::create_dir_all("/etc/samba");
    fs::write("/etc/samba/smb.conf", render_smb_conf(&shares))
        .map_err(|e| format!("Failed writing /etc/samba/smb.conf: {e}"))?;
    if Path::new("/usr/sbin/smbd").exists() {
        let _ = Command::new("systemctl").args(["enable", "--now", "smbd"]).status();
        let _ = Command::new("systemctl").args(["restart", "smbd"]).status();
    }
    Ok(())
}

fn is_forbidden_smb_path(raw: &str) -> bool {
    let norm = raw.trim().trim_end_matches('/');
    let forbidden = [
        "", "/etc", "/var/lib/cero-ve", "/var", "/usr", "/bin", "/sbin",
        "/boot", "/root", "/proc", "/sys", "/dev", "/lib", "/lib64",
    ];
    let check = |p: &str| {
        let t = p.trim_end_matches('/');
        forbidden.contains(&t)
            || t == "/etc"
            || t.starts_with("/etc/")
            || t == "/var/lib/cero-ve"
            || t.starts_with("/var/lib/cero-ve/")
            || t == "/root"
            || t.starts_with("/root/")
            || t == "/boot"
            || t.starts_with("/boot/")
            || t == "/proc"
            || t.starts_with("/proc/")
            || t == "/sys"
            || t.starts_with("/sys/")
            || t == "/dev"
            || t.starts_with("/dev/")
    };
    if check(norm) {
        return true;
    }
    if let Ok(canon) = fs::canonicalize(norm) {
        if check(&canon.to_string_lossy()) {
            return true;
        }
    }
    false
}

pub fn add_share(req: AddShareRequest) -> Result<SmbShare, String> {
    let name = sanitize_tag(&req.name)?;
    let path = req.path.trim().to_string();
    if !path.starts_with('/')
        || path.contains('\n')
        || path.contains('\r')
        || path.contains("..")
        || is_forbidden_smb_path(&path)
    {
        return Err("Share path must be a dedicated non-system absolute path".into());
    }
    let vu = req.valid_users.unwrap_or_default().trim().to_string();
    if vu.contains('\n') || vu.contains('\r') || vu.contains('[') || vu.contains(']') {
        return Err("Invalid valid_users string".into());
    }
    let mut list = list_shares();
    if list.iter().any(|s| s.name == name) {
        return Err(format!("SMB share '{name}' already exists"));
    }
    let share = SmbShare {
        name,
        path,
        browseable: true,
        read_only: req.read_only.unwrap_or(false),
        guest_ok: req.guest_ok.unwrap_or(true),
        valid_users: vu,
    };
    list.push(share.clone());
    save_shares(&list)?;
    apply_smb_config()?;
    Ok(share)
}

pub fn delete_share(name: &str) -> Result<(), String> {
    let mut list = list_shares();
    list.retain(|s| s.name != name);
    save_shares(&list)?;
    apply_smb_config()
}

pub fn set_smb_user(username: &str, password: &str) -> Result<(), String> {
    let user = sanitize_tag(username)?;
    if password.len() < 4 || password.contains('\n') {
        return Err("Password must be at least 4 characters".into());
    }
    let exists = Command::new("id").arg(&user).status().map(|s| s.success()).unwrap_or(false);
    if !exists {
        let _ = Command::new("useradd")
            .args(["-M", "-s", "/usr/sbin/nologin", &user])
            .status();
    }
    let mut child = Command::new("smbpasswd")
        .args(["-a", "-s", &user])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("smbpasswd failed (install Samba first): {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "{password}\n{password}");
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let mut users = list_smb_users();
    if !users.contains(&user) {
        users.push(user);
        let _ = save_smb_users(&users);
    }
    Ok(())
}

pub fn delete_smb_user(username: &str) -> Result<(), String> {
    let user = sanitize_tag(username)?;
    let _ = Command::new("smbpasswd").args(["-x", &user]).status();
    let mut users = list_smb_users();
    users.retain(|u| u != &user);
    save_smb_users(&users)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_valid_smb_conf() {
        let conf = render_smb_conf(&[SmbShare {
            name: "media".into(),
            path: "/mnt/cero-disks/media".into(),
            browseable: true,
            read_only: false,
            guest_ok: true,
            valid_users: String::new(),
        }]);
        assert!(conf.contains("[media]"));
        assert!(conf.contains("path = /mnt/cero-disks/media"));
        assert!(conf.contains("guest ok = yes"));
    }
}
