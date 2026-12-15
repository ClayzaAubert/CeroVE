use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, OnceLock};

pub const TELEMETRY_CACHE_PATH: &str = "/run/cero-ve/telemetry.json";
pub const HISTORY_CACHE_PATH: &str = "/run/cero-ve/history.json";
pub const PERSISTENT_HISTORY_PATH: &str = "/var/lib/cero-ve/metrics-history.json";

static PREV_PROC_STAT: OnceLock<Mutex<Option<(u64, u64, u64)>>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPoint {
    pub ts: u64,
    pub cpu_pct: f64,
    pub mem_pct: f64,
    pub net_rx_kbs: f64,
    pub net_tx_kbs: f64,
    #[serde(default)]
    pub iowait_pct: f64,
    #[serde(default)]
    pub load1: f64,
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
    #[serde(default)]
    pub cpu_iowait_pct: f64,
    #[serde(default)]
    pub cpu_model: String,
    #[serde(default)]
    pub cpu_sockets: usize,
    pub load_avg: [f64; 3],
    pub mem_used_bytes: u64,
    pub mem_total_bytes: u64,
    #[serde(default)]
    pub swap_used_bytes: u64,
    #[serde(default)]
    pub swap_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub uptime_secs: u64,
    #[serde(default)]
    pub boot_mode: String,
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
    let (swap_total_bytes, swap_used_bytes) = read_swapinfo();
    let (disk_total_bytes, disk_used_bytes) = read_root_disk();
    let uptime_secs = read_uptime();
    let load_avg = read_loadavg();
    let (cpu_usage_pct, cpu_iowait_pct) = read_cpu_stat_delta(cpu_cores, load_avg[0]);
    let (cpu_model, cpu_sockets) = read_cpuinfo();
    let boot_mode = detect_boot_mode();
    let bridges = detect_bridges();

    NodeTelemetry {
        hostname,
        kernel,
        kvm_available,
        cpu_cores,
        cpu_usage_pct: (cpu_usage_pct * 10.0).round() / 10.0,
        cpu_iowait_pct: (cpu_iowait_pct * 10.0).round() / 10.0,
        cpu_model,
        cpu_sockets,
        load_avg,
        mem_used_bytes,
        mem_total_bytes,
        swap_used_bytes,
        swap_total_bytes,
        disk_used_bytes,
        disk_total_bytes,
        uptime_secs,
        boot_mode,
        bridges,
    }
}

pub fn parse_proc_stat(content: &str) -> Option<(u64, u64, u64)> {
    let line = content.lines().find(|l| l.starts_with("cpu "))?;
    let cols: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .filter_map(|v| v.parse::<u64>().ok())
        .collect();
    if cols.len() < 4 {
        return None;
    }
    let user = cols[0];
    let nice = cols[1];
    let system = cols[2];
    let idle = cols[3];
    let iowait = cols.get(4).copied().unwrap_or(0);
    let irq = cols.get(5).copied().unwrap_or(0);
    let softirq = cols.get(6).copied().unwrap_or(0);
    let steal = cols.get(7).copied().unwrap_or(0);
    let busy = user + nice + system + irq + softirq + steal;
    let total = busy + idle + iowait;
    Some((busy, iowait, total))
}

fn read_cpu_stat_delta(cpu_cores: usize, load1: f64) -> (f64, f64) {
    let fallback = ((load1 / cpu_cores.max(1) as f64) * 100.0).clamp(0.0, 100.0);
    let Ok(raw) = fs::read_to_string("/proc/stat") else {
        return (fallback, 0.0);
    };
    let Some(cur) = parse_proc_stat(&raw) else {
        return (fallback, 0.0);
    };
    let lock = PREV_PROC_STAT.get_or_init(|| Mutex::new(None));
    let Ok(mut prev) = lock.lock() else {
        return (fallback, 0.0);
    };
    let out = if let Some(p) = *prev {
        let d_total = cur.2.saturating_sub(p.2);
        if d_total > 0 {
            let d_busy = cur.0.saturating_sub(p.0);
            let d_iowait = cur.1.saturating_sub(p.1);
            (
                ((d_busy as f64 / d_total as f64) * 100.0).clamp(0.0, 100.0),
                ((d_iowait as f64 / d_total as f64) * 100.0).clamp(0.0, 100.0),
            )
        } else {
            (fallback, 0.0)
        }
    } else {
        (fallback, 0.0)
    };
    *prev = Some(cur);
    out
}

pub fn parse_swapinfo(content: &str) -> (u64, u64) {
    let mut total_kb = 0u64;
    let mut free_kb = 0u64;
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("SwapTotal:") {
            total_kb = rest.split_whitespace().next().and_then(|v| v.parse().ok()).unwrap_or(0);
        } else if let Some(rest) = line.strip_prefix("SwapFree:") {
            free_kb = rest.split_whitespace().next().and_then(|v| v.parse().ok()).unwrap_or(0);
        }
    }
    let total = total_kb * 1024;
    let used = total.saturating_sub(free_kb * 1024);
    (total, used)
}

fn read_swapinfo() -> (u64, u64) {
    fs::read_to_string("/proc/meminfo")
        .map(|s| parse_swapinfo(&s))
        .unwrap_or((0, 0))
}

fn read_cpuinfo() -> (String, usize) {
    let Ok(raw) = fs::read_to_string("/proc/cpuinfo") else {
        return ("Unknown x86_64".into(), 1);
    };
    let mut model = String::new();
    let mut sockets = std::collections::BTreeSet::new();
    for line in raw.lines() {
        if model.is_empty() && line.starts_with("model name") {
            if let Some((_, val)) = line.split_once(':') {
                model = val.trim().to_string();
            }
        } else if line.starts_with("physical id") {
            if let Some((_, val)) = line.split_once(':') {
                sockets.insert(val.trim().to_string());
            }
        }
    }
    if model.is_empty() {
        model = "Unknown x86_64".into();
    }
    (model, sockets.len().max(1))
}

fn detect_boot_mode() -> String {
    if Path::new("/sys/firmware/efi").exists() {
        "UEFI (OVMF)".into()
    } else {
        "Legacy BIOS".into()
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
        if name == "lo"
            || name.starts_with("lxcbr")
            || name.starts_with("vmbr")
            || name.starts_with("tap")
            || name.starts_with("veth")
            || name.starts_with("fwbr")
            || name.starts_with("fwpr")
            || name.starts_with("fwln")
            || name.starts_with("docker")
            || name.starts_with("br-")
            || name.starts_with("virbr")
            || name.starts_with("vxlan")
            || name.starts_with("bond")
        {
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
        let sample = "MemTotal:       16384000 kB\nMemFree:         2000000 kB\nMemAvailable:   12288000 kB\nSwapTotal:       2097152 kB\nSwapFree:        1048576 kB\n";
        let (total, used) = parse_meminfo(sample);
        assert_eq!(total, 16384000 * 1024);
        assert_eq!(used, (16384000 - 12288000) * 1024);
        let (st, su) = parse_swapinfo(sample);
        assert_eq!(st, 2097152 * 1024);
        assert_eq!(su, 1048576 * 1024);
    }

    #[test]
    fn parses_proc_stat_cpu_and_iowait() {
        let stat1 = "cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 50 0 25 400 25 0 0 0 0 0\n";
        let (b, io, t) = parse_proc_stat(stat1).expect("stat");
        assert_eq!(b, 150);
        assert_eq!(io, 50);
        assert_eq!(t, 1000);
    }
}
