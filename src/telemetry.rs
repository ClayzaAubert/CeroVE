use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::{Mutex, OnceLock};

pub const TELEMETRY_CACHE_PATH: &str = "/run/cero-ve/telemetry.json";
pub const HISTORY_CACHE_PATH: &str = "/run/cero-ve/history.json";
pub const PERSISTENT_HISTORY_PATH: &str = "/var/lib/cero-ve/metrics-history.json";
pub const GUEST_RRD_PATH: &str = "/var/lib/cero-ve/rrd-guests.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuestRrdSample {
    pub ts: u64,
    pub cpu_usage_usec: u64,
    pub mem_used_bytes: u64,
    pub mem_total_bytes: u64,
    pub disk_io_bytes: u64,
    pub net_bytes: u64,
}

type GuestRrdMap = std::collections::BTreeMap<String, Vec<GuestRrdSample>>;

fn load_guest_rrd_map(path: &Path) -> GuestRrdMap {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn push_guest_rrd_sample(map: &mut GuestRrdMap, key: &str, sample: GuestRrdSample) {
    let series = map.entry(key.to_string()).or_default();
    if series.len() >= 120 {
        let excess = series.len() + 1 - 120;
        series.drain(0..excess);
    }
    series.push(sample);
}

pub fn record_guest_rrd_samples() {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let path = Path::new(GUEST_RRD_PATH);
    let mut map = load_guest_rrd_map(path);
    let mut active_keys = std::collections::HashSet::new();
    if let Ok(vms) = crate::kvm::list_vms() {
        for v in vms {
            let key = format!("vm:{}", v.config.id);
            active_keys.insert(key.clone());
            if v.status == "running" {
                push_guest_rrd_sample(
                    &mut map,
                    &key,
                    GuestRrdSample {
                        ts,
                        cpu_usage_usec: v.cpu_usage_usec,
                        mem_used_bytes: v.mem_used_bytes,
                        mem_total_bytes: v.config.memory_mb.saturating_mul(1024 * 1024),
                        disk_io_bytes: v.disk_io_bytes,
                        net_bytes: v.net_bytes,
                    },
                );
            }
        }
    }
    if let Ok(cts) = crate::lxc::list_containers() {
        for c in cts {
            let key = format!("ct:{}", c.name);
            active_keys.insert(key.clone());
            if c.state == "running" {
                push_guest_rrd_sample(
                    &mut map,
                    &key,
                    GuestRrdSample {
                        ts,
                        cpu_usage_usec: c.cpu_usage_usec,
                        mem_used_bytes: c.memory_used_bytes,
                        mem_total_bytes: c.memory_max_mb.saturating_mul(1024 * 1024),
                        disk_io_bytes: c.disk_io_bytes,
                        net_bytes: c.net_bytes,
                    },
                );
            }
        }
    }
    if !active_keys.is_empty() {
        map.retain(|k, _| active_keys.contains(k));
    }
    if let Ok(json) = serde_json::to_string(&map) {
        let tmp = format!("{GUEST_RRD_PATH}.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }
}

pub fn read_guest_rrd(key: &str) -> Vec<GuestRrdSample> {
    load_guest_rrd_map(Path::new(GUEST_RRD_PATH))
        .remove(key)
        .unwrap_or_default()
}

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
    #[serde(default)]
    pub power_watts: Option<f64>,
}

pub fn load_history_range(range: &str) -> Vec<HistoryPoint> {
    match range {
        "day" | "week" | "month" | "year" => {
            let max_age: u64 = match range {
                "week" => 7 * 86400,
                "month" => 30 * 86400,
                "year" => 365 * 86400,
                _ => 86400,
            };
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
    #[serde(default)]
    pub power_watts: Option<f64>,
    #[serde(default)]
    pub energy_kwh: Option<f64>,
    #[serde(default)]
    pub power_source: Option<String>,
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
    let (power_watts, energy_kwh, power_source) = read_power_usage();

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
        power_watts,
        energy_kwh,
        power_source,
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

#[derive(Clone)]
struct PowerSample {
    ts: std::time::Instant,
    packages: std::collections::BTreeMap<String, (u64, Option<u64>)>,
    cumulative_uj: u64,
    watts: Option<f64>,
}

#[derive(Serialize, Deserialize)]
struct PersistedPowerState {
    unix_ts: u64,
    cumulative_uj: u64,
    watts: Option<f64>,
}

const POWER_STATE_PATH: &str = "/run/cero-ve/power-state.json";

static PREV_POWER_SAMPLE: OnceLock<Mutex<Option<PowerSample>>> = OnceLock::new();

pub fn compute_rapl_packages_delta(
    prev: &std::collections::BTreeMap<String, (u64, Option<u64>)>,
    cur: &std::collections::BTreeMap<String, (u64, Option<u64>)>,
) -> Option<u64> {
    let mut sum = 0u64;
    let mut matched = false;
    for (pkg, &(cur_uj, max_uj)) in cur {
        if let Some(&(prev_uj, prev_max)) = prev.get(pkg) {
            if let Some(d) = compute_rapl_delta_uj(prev_uj, cur_uj, max_uj.or(prev_max)) {
                sum = sum.saturating_add(d);
                matched = true;
            }
        }
    }
    if matched { Some(sum) } else { None }
}

pub fn uj_to_kwh(total_uj: u64) -> f64 {
    ((total_uj as f64 / 3_600_000_000_000.0) * 1000.0).round() / 1000.0
}

pub fn compute_rapl_delta_uj(
    prev_uj: u64,
    cur_uj: u64,
    max_range_uj: Option<u64>,
) -> Option<u64> {
    if cur_uj >= prev_uj {
        Some(cur_uj - prev_uj)
    } else if let Some(max_uj) = max_range_uj.filter(|&m| m > prev_uj) {
        Some((max_uj - prev_uj).saturating_add(cur_uj))
    } else {
        None
    }
}

pub fn compute_rapl_watts(
    prev_uj: u64,
    cur_uj: u64,
    max_range_uj: Option<u64>,
    dt_secs: f64,
) -> Option<f64> {
    if dt_secs < 0.5 || !dt_secs.is_finite() {
        return None;
    }
    let delta_uj = compute_rapl_delta_uj(prev_uj, cur_uj, max_range_uj)?;
    let watts = (delta_uj as f64 / 1_000_000.0 / dt_secs).clamp(0.0, 5000.0);
    Some((watts * 10.0).round() / 10.0)
}

fn read_uw_power_file(path: &Path) -> Option<f64> {
    let raw = fs::read_to_string(path).ok()?;
    let uw = raw.trim().parse::<u64>().ok()?;
    if uw == 0 || uw >= 5_000_000_000 {
        return None;
    }
    Some(((uw as f64 / 1_000_000.0) * 10.0).round() / 10.0)
}

fn scan_rapl_packages(root: &Path) -> Option<std::collections::BTreeMap<String, (u64, Option<u64>)>> {
    let entries = fs::read_dir(root).ok()?;
    let mut map = std::collections::BTreeMap::new();

    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else { continue };
        // Track top-level package domains independently (intel-rapl:0, intel-rapl:1) so per-socket wraparound never corrupts delta.
        if !name_str.starts_with("intel-rapl:") || name_str.matches(':').count() != 1 {
            continue;
        }
        let dir = entry.path();
        let Ok(raw) = fs::read_to_string(dir.join("energy_uj")) else { continue };
        let Ok(val) = raw.trim().parse::<u64>() else { continue };
        let max_uj = fs::read_to_string(dir.join("max_energy_range_uj"))
            .ok()
            .and_then(|s| s.trim().parse::<u64>().ok())
            .filter(|&m| m > 0);
        map.insert(name_str.to_string(), (val, max_uj));
    }

    if map.is_empty() { None } else { Some(map) }
}

fn read_power_usage() -> (Option<f64>, Option<f64>, Option<String>) {
    // 1. hwmon real-time power sensors (prefer CPU / platform power drivers over GPU/NIC peripherals)
    let mut fallback_hwmon: Option<f64> = None;
    if let Ok(entries) = fs::read_dir("/sys/class/hwmon") {
        for entry in entries.flatten() {
            let dir = entry.path();
            let drv = fs::read_to_string(dir.join("name"))
                .unwrap_or_default()
                .trim()
                .to_ascii_lowercase();
            let watts = read_uw_power_file(&dir.join("power1_input"))
                .or_else(|| read_uw_power_file(&dir.join("power1_average")));
            let Some(w) = watts else { continue };
            let is_cpu_or_sys = [
                "power_meter",
                "acpi",
                "coretemp",
                "k10temp",
                "zenpower",
                "fam15h_power",
                "amd_energy",
                "rapl",
                "dell_smm",
            ]
            .iter()
            .any(|k| drv.contains(k));
            if is_cpu_or_sys {
                return (Some(w), None, Some("hwmon".into()));
            }
            let is_peripheral = ["amdgpu", "nouveau", "nvidia", "radeon", "i915", "xe", "iwlwifi", "r8169", "igb", "ixgbe", "mlx"]
                .iter()
                .any(|k| drv.contains(k));
            if !is_peripheral && fallback_hwmon.is_none() {
                fallback_hwmon = Some(w);
            }
        }
    }
    if let Some(w) = fallback_hwmon {
        return (Some(w), None, Some("hwmon".into()));
    }

    // 2. Intel / AMD RAPL energy counter (/sys/class/powercap)
    let rapl = scan_rapl_packages(Path::new("/sys/class/powercap"))
        .or_else(|| scan_rapl_packages(Path::new("/sys/class/powercap/intel-rapl")));
    if let Some(pkgs) = rapl {
        let now = std::time::Instant::now();
        let now_unix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let hw_sum_uj: u64 = pkgs.values().fold(0u64, |acc, (u, _)| acc.saturating_add(*u));
        let lock = PREV_POWER_SAMPLE.get_or_init(|| Mutex::new(None));
        let (watts, cumulative_uj) = if let Ok(mut prev) = lock.lock() {
            match prev.as_ref() {
                Some(sample) => {
                    let dt = now.duration_since(sample.ts).as_secs_f64();
                    if dt >= 0.5 {
                        let (cum, w) = if let Some(delta) = compute_rapl_packages_delta(&sample.packages, &pkgs) {
                            let c = sample.cumulative_uj.saturating_add(delta);
                            let calc = (delta as f64 / 1_000_000.0 / dt).clamp(0.0, 5000.0);
                            (c, Some((calc * 10.0).round() / 10.0))
                        } else {
                            (sample.cumulative_uj, sample.watts)
                        };
                        *prev = Some(PowerSample {
                            ts: now,
                            packages: pkgs,
                            cumulative_uj: cum,
                            watts: w,
                        });
                        if let Ok(pj) = serde_json::to_string(&PersistedPowerState {
                            unix_ts: now_unix,
                            cumulative_uj: cum,
                            watts: w,
                        }) {
                            let _ = fs::write(POWER_STATE_PATH, pj);
                        }
                        (w, cum)
                    } else {
                        (sample.watts, sample.cumulative_uj)
                    }
                }
                None => {
                    let restored = fs::read_to_string(POWER_STATE_PATH)
                        .ok()
                        .and_then(|s| serde_json::from_str::<PersistedPowerState>(&s).ok())
                        .filter(|p| now_unix.saturating_sub(p.unix_ts) < 3600);
                    let cum = restored.as_ref().map(|p| p.cumulative_uj).unwrap_or(hw_sum_uj);
                    let w = restored.and_then(|p| p.watts);
                    *prev = Some(PowerSample {
                        ts: now,
                        packages: pkgs,
                        cumulative_uj: cum,
                        watts: w,
                    });
                    (w, cum)
                }
            }
        } else {
            (None, hw_sum_uj)
        };
        return (watts, Some(uj_to_kwh(cumulative_uj)), Some("rapl".into()));
    }

    // 3. ACPI power_supply fallback (e.g. battery/PSU power_now in microWatts)
    if let Ok(entries) = fs::read_dir("/sys/class/power_supply") {
        for entry in entries.flatten() {
            if let Some(w) = read_uw_power_file(&entry.path().join("power_now")) {
                return (Some(w), None, Some("acpi".into()));
            }
        }
    }

    (None, None, None)
}

fn detect_bridges() -> Vec<String> {
    let mut bridges = Vec::new();
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.join("bridge").is_dir() {
                if let Some(name) = entry.file_name().to_str() {
                    if name != crate::network::NAT_BRIDGE {
                        bridges.push(name.to_string());
                    }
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
            || name.starts_with("ceronat")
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

    #[test]
    fn caps_guest_rrd_ring_buffer_at_120() {
        let mut map = GuestRrdMap::new();
        for i in 0..135u64 {
            push_guest_rrd_sample(
                &mut map,
                "vm:100",
                GuestRrdSample {
                    ts: i,
                    cpu_usage_usec: i * 1000,
                    mem_used_bytes: 512,
                    mem_total_bytes: 1024,
                    disk_io_bytes: 0,
                    net_bytes: 0,
                },
            );
        }
        let s = map.get("vm:100").unwrap();
        assert_eq!(s.len(), 120);
        assert_eq!(s.first().unwrap().ts, 15);
        assert_eq!(s.last().unwrap().ts, 134);
    }

    #[test]
    fn computes_rapl_watts_and_wraparound() {
        assert_eq!(compute_rapl_delta_uj(990_000_000, 10_000_000, Some(1_000_000_000)), Some(20_000_000));
        assert_eq!(compute_rapl_watts(10_000_000, 35_000_000, None, 2.0), Some(12.5));
        assert_eq!(compute_rapl_watts(10_000_000, 12_000_000, None, 0.2), None);
        assert_eq!(
            compute_rapl_watts(990_000_000, 10_000_000, Some(1_000_000_000), 2.0),
            Some(10.0)
        );
        assert_eq!(compute_rapl_watts(500, 100, None, 2.0), None);
    }

    #[test]
    fn converts_microjoules_to_kwh() {
        assert!((uj_to_kwh(3_600_000_000_000) - 1.0).abs() < f64::EPSILON);
        assert!((uj_to_kwh(450_000_000_000) - 0.125).abs() < f64::EPSILON);
    }

    #[test]
    fn computes_multisocket_rapl_delta_independently() {
        let mut prev = std::collections::BTreeMap::new();
        prev.insert("intel-rapl:0".into(), (990_000_000, Some(1_000_000_000)));
        prev.insert("intel-rapl:1".into(), (500_000_000, Some(1_000_000_000)));
        let mut cur = std::collections::BTreeMap::new();
        cur.insert("intel-rapl:0".into(), (10_000_000, Some(1_000_000_000)));
        cur.insert("intel-rapl:1".into(), (520_000_000, Some(1_000_000_000)));
        assert_eq!(compute_rapl_packages_delta(&prev, &cur), Some(40_000_000));
    }

    #[test]
    fn deserializes_legacy_telemetry_without_power_fields() {
        let json = r#"{
            "hostname":"cero1","kernel":"6.12","kvm_available":true,"cpu_cores":4,
            "cpu_usage_pct":12.5,"load_avg":[0.1,0.1,0.1],
            "mem_used_bytes":100,"mem_total_bytes":1000,
            "disk_used_bytes":200,"disk_total_bytes":2000,
            "uptime_secs":60,"bridges":["vmbr0"]
        }"#;
        let t: NodeTelemetry = serde_json::from_str(json).expect("legacy telemetry");
        assert_eq!(t.power_watts, None);
        assert_eq!(t.energy_kwh, None);
        assert_eq!(t.power_source, None);
    }
}
