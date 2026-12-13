use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;

pub const TELEMETRY_CACHE_PATH: &str = "/run/cero-ve/telemetry.json";
pub const HISTORY_CACHE_PATH: &str = "/run/cero-ve/history.json";
pub const PERSISTENT_HISTORY_PATH: &str = "/var/lib/cero-ve/metrics-history.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPoint {
    pub ts: u64,
    pub cpu_pct: f64,
    pub mem_pct: f64,
    pub net_rx_kbs: f64,
    pub net_tx_kbs: f64,
}

pub fn load_history_range(range: &str) -> Vec<HistoryPoint> {
    match range {
        "day" | "week" => {
            let max_age: u64 = if range == "week" { 7 * 86400 } else { 86400 };
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let pts: Vec<HistoryPoint> = fs::read_to_string(PERSISTENT_HISTORY_PATH)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let filtered: Vec<HistoryPoint> = pts
                .into_iter()
                .filter(|p| now.saturating_sub(p.ts) <= max_age)
                .collect();
            if filtered.len() > 1 {
                return filtered;
            }
            fs::read_to_string(HISTORY_CACHE_PATH)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        }
        _ => fs::read_to_string(HISTORY_CACHE_PATH)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeTelemetry {
    pub hostname: String,
    pub kernel: String,
    pub kvm_available: bool,
    pub cpu_cores: usize,
    pub cpu_usage_pct: f64,
    pub load_avg: [f64; 3],
    pub mem_used_bytes: u64,
    pub mem_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub uptime_secs: u64,
    pub bridges: Vec<String>,
}

pub fn collect_telemetry() -> NodeTelemetry {
    let hostname = fs::read_to_string("/etc/hostname")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "cerove".into());

    let kernel = fs::read_to_string("/proc/sys/kernel/osrelease")
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "unknown".into());

    let kvm_available = Path::new("/dev/kvm").exists();
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    let (mem_total_bytes, mem_used_bytes) = read_meminfo();
    let (disk_total_bytes, disk_used_bytes) = read_root_disk();
    let uptime_secs = read_uptime();
    let load_avg = read_loadavg();
    let cpu_usage_pct = ((load_avg[0] / cpu_cores as f64) * 100.0).clamp(0.0, 100.0);
    let bridges = detect_bridges();

    NodeTelemetry {
        hostname,
        kernel,
        kvm_available,
        cpu_cores,
        cpu_usage_pct: (cpu_usage_pct * 10.0).round() / 10.0,
        load_avg,
        mem_used_bytes,
        mem_total_bytes,
        disk_used_bytes,
        disk_total_bytes,
        uptime_secs,
        bridges,
    }
}

pub fn parse_meminfo(content: &str) -> (u64, u64) {
    let mut total_kb = 0u64;
    let mut avail_kb = 0u64;
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            total_kb = rest.split_whitespace().next().and_then(|v| v.parse().ok()).unwrap_or(0);
        } else if let Some(rest) = line.strip_prefix("MemAvailable:") {
            avail_kb = rest.split_whitespace().next().and_then(|v| v.parse().ok()).unwrap_or(0);
        }
    }
    let total = total_kb * 1024;
    let used = total.saturating_sub(avail_kb * 1024);
    (total, used)
}

fn read_meminfo() -> (u64, u64) {
    fs::read_to_string("/proc/meminfo")
        .map(|s| parse_meminfo(&s))
        .unwrap_or((0, 0))
}

fn read_uptime() -> u64 {
    fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next()?.parse::<f64>().ok())
        .map(|v| v as u64)
        .unwrap_or(0)
}

fn read_loadavg() -> [f64; 3] {
    let Ok(s) = fs::read_to_string("/proc/loadavg") else {
        return [0.0, 0.0, 0.0];
    };
    let nums: Vec<f64> = s
        .split_whitespace()
        .take(3)
        .filter_map(|p| p.parse().ok())
        .collect();
    if nums.len() == 3 {
        [nums[0], nums[1], nums[2]]
    } else {
        [0.0, 0.0, 0.0]
    }
}

fn read_root_disk() -> (u64, u64) {
    let Ok(out) = Command::new("df").args(["-B1", "--output=size,used", "/"]).output() else {
        return (0, 0);
    };
    let text = String::from_utf8_lossy(&out.stdout);
    if let Some(line) = text.lines().nth(1) {
        let parts: Vec<u64> = line
            .split_whitespace()
            .filter_map(|p| p.parse().ok())
            .collect();
        if parts.len() >= 2 {
            return (parts[0], parts[1]);
        }
    }
    (0, 0)
}

fn detect_bridges() -> Vec<String> {
    let mut bridges = Vec::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.join("bridge").is_dir() {
                if let Some(name) = entry.file_name().to_str() {
                    bridges.push(name.to_string());
                }
            }
        }
    }
    if bridges.is_empty() {
        bridges.push("vmbr0".into());
    }
    bridges.sort_by_key(|b| (!b.starts_with("vmbr"), b.clone()));
    bridges
}

pub fn read_net_totals() -> (u64, u64) {
    let Ok(content) = fs::read_to_string("/proc/net/dev") else {
        return (0, 0);
    };
    let mut rx_total = 0u64;
    let mut tx_total = 0u64;
    for line in content.lines().skip(2) {
        let Some((iface, rest)) = line.split_once(':') else { continue };
        let name = iface.trim();
        if name == "lo" || name.starts_with("lxcbr") {
            continue;
        }
        let cols: Vec<u64> = rest
            .split_whitespace()
            .filter_map(|p| p.parse().ok())
            .collect();
        if cols.len() >= 9 {
            rx_total = rx_total.saturating_add(cols[0]);
            tx_total = tx_total.saturating_add(cols[8]);
        }
    }
    (rx_total, tx_total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_proc_meminfo_correctly() {
        let sample = "MemTotal:       16384000 kB\nMemFree:         2000000 kB\nMemAvailable:   12288000 kB\n";
        let (total, used) = parse_meminfo(sample);
        assert_eq!(total, 16384000 * 1024);
        assert_eq!(used, (16384000 - 12288000) * 1024);
    }
}
