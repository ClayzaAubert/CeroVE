use serde::{Deserialize, Serialize};
use std::process::Command;

use crate::kvm::sanitize_tag;

#[derive(Debug, Clone, Serialize)]
pub struct ContainerView {
    pub name: String,
    pub state: String,
    pub ipv4: String,
    pub autostart: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateContainerRequest {
    pub name: String,
    pub dist: String,
    pub release: String,
    pub arch: Option<String>,
}

pub fn list_containers() -> Result<Vec<ContainerView>, String> {
    let Ok(out) = Command::new("lxc-ls")
        .args(["-f", "-F", "NAME,STATE,IPV4,AUTOSTART"])
        .output()
    else {
        return Ok(Vec::new());
    };
    if !out.status.success() {
        return Ok(Vec::new());
    }
    let text = String::from_utf8_lossy(&out.stdout);
    Ok(parse_lxc_ls(&text))
}

pub fn parse_lxc_ls(output: &str) -> Vec<ContainerView> {
    let mut list = Vec::new();
    for line in output.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() >= 4 {
            list.push(ContainerView {
                name: cols[0].to_string(),
                state: cols[1].to_lowercase(),
                ipv4: cols[2].to_string(),
                autostart: cols[3] == "1" || cols[3].eq_ignore_ascii_case("yes"),
            });
        }
    }
    list
}

pub fn create_container(req: CreateContainerRequest) -> Result<(), String> {
    let name = sanitize_tag(&req.name)?;
    let dist = sanitize_tag(&req.dist)?;
    let release = sanitize_tag(&req.release)?;
    let arch = sanitize_tag(req.arch.as_deref().unwrap_or("amd64"))?;

    let out = Command::new("lxc-create")
        .args([
            "-n", &name,
            "-t", "download",
            "--",
            "-d", &dist,
            "-r", &release,
            "-a", &arch,
        ])
        .output()
        .map_err(|e| format!("lxc-create failed: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

pub fn container_action(name: &str, action: &str) -> Result<(), String> {
    let clean = sanitize_tag(name)?;
    let (bin, args): (&str, Vec<&str>) = match action {
        "start" => ("lxc-start", vec!["-n", &clean, "-d"]),
        "stop" => ("lxc-stop", vec!["-n", &clean]),
        "kill" => ("lxc-stop", vec!["-n", &clean, "-k"]),
        "destroy" => ("lxc-destroy", vec!["-n", &clean, "-f"]),
        _ => return Err("Unsupported container action".into()),
    };

    let out = Command::new(bin)
        .args(&args)
        .output()
        .map_err(|e| format!("{bin} failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lxc_ls_output() {
        let sample = "NAME      STATE   IPV4          AUTOSTART\nweb-01    RUNNING 192.168.1.55  1\nredis-01  STOPPED -             0\n";
        let cts = parse_lxc_ls(sample);
        assert_eq!(cts.len(), 2);
        assert_eq!(cts[0].name, "web-01");
        assert_eq!(cts[0].state, "running");
        assert!(cts[0].autostart);
        assert_eq!(cts[1].state, "stopped");
    }
}
