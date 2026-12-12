use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use crossterm::event::{self, Event, KeyCode, KeyEventKind};
use crossterm::execute;
use crossterm::terminal::{
    disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen,
};
use ratatui::backend::CrosstermBackend;
use ratatui::layout::{Alignment, Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Gauge, List, ListItem, ListState, Paragraph, Wrap};
use ratatui::Terminal;

// CeroSphere Brand Guidelines v1.1 exact RGB palette
const DEEP_NAVY: Color = Color::Rgb(9, 13, 22);     // #090D16
const SURFACE: Color = Color::Rgb(16, 22, 36);      // #101624
const INDIGO: Color = Color::Rgb(91, 110, 245);     // #5B6EF5
const TEAL: Color = Color::Rgb(23, 232, 196);       // #17E8C4
const PAPER: Color = Color::Rgb(245, 247, 250);     // #F5F7FA
const SLATE: Color = Color::Rgb(139, 150, 175);     // #8B96AF
const DANGER: Color = Color::Rgb(248, 113, 113);    // #F87171

const FIXED_HOSTNAME: &str = "cerove";
const SQUASHFS_PATH: &str = "/run/live/medium/live/cero-ve-base.squashfs";

const CERO_LOGO: &[&str] = &[
    "   ██████╗███████╗██████╗  ██████╗    ██╗   ██╗███████╗",
    "  ██╔════╝██╔════╝██╔══██╗██╔═══██╗   ██║   ██║██╔════╝",
    "  ██║     █████╗  ██████╔╝██║   ██║   ██║   ██║█████╗  ",
    "  ██║     ██╔══╝  ██╔══██╗██║   ██║   ╚██╗ ██╔╝██╔══╝  ",
    "  ╚██████╗███████╗██║  ██║╚██████╔╝    ╚████╔╝ ███████╗",
    "   ╚═════╝╚══════╝╚═╝  ╚═╝ ╚═════╝      ╚═══╝  ╚══════╝",
];

#[derive(Debug, Clone)]
struct DiskInfo {
    device: String,
    size: String,
    model: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum NetMode {
    Dhcp,
    Static,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Step {
    Welcome,
    SelectDisk,
    ConfigureSystem,
    Confirm,
    Installing,
    Done,
    Failed(String),
}

struct InstallerApp {
    step: Step,
    disks: Vec<DiskInfo>,
    disk_state: ListState,
    nic_name: String,
    hostname: String,
    password: String,
    confirm_password: String,
    net_mode: NetMode,
    static_ip: String,
    gateway: String,
    dns: String,
    active_field: usize,
    validation_error: Option<String>,
    progress_pct: u16,
    progress_msg: String,
    logs: Vec<String>,
}

impl InstallerApp {
    fn new() -> Self {
        let disks = detect_disks();
        let mut disk_state = ListState::default();
        if !disks.is_empty() {
            disk_state.select(Some(0));
        }
        Self {
            step: Step::Welcome,
            disks,
            disk_state,
            nic_name: detect_primary_nic(),
            hostname: FIXED_HOSTNAME.to_string(),
            password: String::new(),
            confirm_password: String::new(),
            net_mode: NetMode::Dhcp,
            static_ip: "192.168.1.50/24".to_string(),
            gateway: "192.168.1.1".to_string(),
            dns: "1.1.1.1".to_string(),
            active_field: 0,
            validation_error: None,
            progress_pct: 0,
            progress_msg: String::new(),
            logs: Vec::new(),
        }
    }

    fn selected_disk(&self) -> Option<&DiskInfo> {
        self.disk_state.selected().and_then(|i| self.disks.get(i))
    }

    fn field_count(&self) -> usize {
        if self.net_mode == NetMode::Dhcp {
            3 // password, confirm, net_mode
        } else {
            6 // password, confirm, net_mode, static_ip, gateway, dns
        }
    }

    fn validate_config(&mut self) -> bool {
        if self.password.len() < 5 {
            self.validation_error = Some("Root password must be at least 5 characters.".into());
            return false;
        }
        if self.password != self.confirm_password {
            self.validation_error = Some("Password confirmation does not match.".into());
            return false;
        }
        if self.net_mode == NetMode::Static && !self.static_ip.contains('/') {
            self.validation_error = Some("Static IP must include CIDR prefix (e.g. 192.168.1.50/24).".into());
            return false;
        }
        self.validation_error = None;
        true
    }
}

fn detect_disks() -> Vec<DiskInfo> {
    let out = Command::new("lsblk")
        .args(["-dnpo", "NAME,SIZE,MODEL,TYPE"])
        .output();

    let Ok(output) = out else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let mut disks = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 3 && parts.last() == Some(&"disk") {
            let dev = parts[0].to_string();
            let size = parts[1].to_string();
            let model = if parts.len() > 3 {
                parts[2..parts.len() - 1].join(" ")
            } else {
                "Virtual/Local Disk".to_string()
            };
            disks.push(DiskInfo {
                device: dev,
                size,
                model,
            });
        }
    }
    disks
}

fn detect_primary_nic() -> String {
    if let Ok(entries) = fs::read_dir("/sys/class/net") {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name != "lo" && !name.starts_with("vmbr") && !name.starts_with("docker") {
                return name;
            }
        }
    }
    "enp0s3".to_string()
}

pub fn render_interfaces_config(
    nic: &str,
    mode_static: bool,
    ip_cidr: &str,
    gateway: &str,
) -> String {
    let mut out = format!(
        "auto lo\niface lo inet loopback\n\niface {nic} inet manual\n\nauto vmbr0\n"
    );
    if mode_static {
        out.push_str(&format!(
            "iface vmbr0 inet static\n    address {ip_cidr}\n    gateway {gateway}\n    bridge-ports {nic}\n    bridge-stp off\n    bridge-fd 0\n"
        ));
    } else {
        out.push_str(&format!(
            "iface vmbr0 inet dhcp\n    bridge-ports {nic}\n    bridge-stp off\n    bridge-fd 0\n"
        ));
    }
    out
}

fn partition_suffix(dev: &str, num: u8) -> String {
    if dev.contains("nvme") || dev.contains("mmcblk") {
        format!("{dev}p{num}")
    } else {
        format!("{dev}{num}")
    }
}

fn run_cmd(program: &str, args: &[&str]) -> Result<(), String> {
    let status = Command::new(program)
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Gagal menjalankan {program}: {e}"))?;

    if !status.status.success() {
        let err = String::from_utf8_lossy(&status.stderr);
        return Err(format!("{program} gagal: {}", err.trim()));
    }
    Ok(())
}

fn get_uuid(part: &str) -> Result<String, String> {
    let out = Command::new("blkid")
        .args(["-s", "UUID", "-o", "value", part])
        .output()
        .map_err(|e| format!("blkid gagal: {e}"))?;
    let uuid = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if uuid.is_empty() {
        return Err(format!("UUID tidak ditemukan untuk {part}"));
    }
    Ok(uuid)
}

fn draw_ui(terminal: &mut Terminal<CrosstermBackend<io::Stdout>>, app: &mut InstallerApp) {
    let _ = terminal.draw(|f| {
        let area = f.area();
        f.render_widget(Block::default().style(Style::default().bg(DEEP_NAVY)), area);

        let chunks = Layout::default()
            .direction(Direction::Vertical)
            .margin(1)
            .constraints([
                Constraint::Length(9),
                Constraint::Min(10),
                Constraint::Length(3),
            ])
            .split(area);

        // Header with CeroSphere emblem
        let mut header_lines: Vec<Line> = CERO_LOGO
            .iter()
            .map(|l| Line::from(Span::styled(*l, Style::default().fg(TEAL).add_modifier(Modifier::BOLD))))
            .collect();
        header_lines.push(Line::from(vec![
            Span::styled("  CEROSPHERE ", Style::default().fg(INDIGO).add_modifier(Modifier::BOLD)),
            Span::styled("• Cero VE Native Rust Installer (Debian 13 Trixie) • Hostname: ", Style::default().fg(SLATE)),
            Span::styled(&app.hostname, Style::default().fg(PAPER).add_modifier(Modifier::BOLD)),
        ]));
        let header = Paragraph::new(header_lines)
            .alignment(Alignment::Center)
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(INDIGO))
                    .style(Style::default().bg(SURFACE)),
            );
        f.render_widget(header, chunks[0]);

        // Main panel by step
        render_step_panel(f, chunks[1], app);

        // Footer key hints
        let footer_text = match &app.step {
            Step::Welcome => " [Enter] Start Installation    [q] Drop to Shell ",
            Step::SelectDisk => " [Up/Down] Select Disk    [Enter] Next    [Esc] Back ",
            Step::ConfigureSystem => " [Tab/Up/Down] Switch Field    [Space] Toggle DHCP/Static    [Enter] Next    [Esc] Back ",
            Step::Confirm => " [Enter] INSTALL (Erase Target Disk)    [Esc] Back ",
            Step::Installing => " Installing Cero VE offline... Please wait. ",
            Step::Done => " [Enter] Reboot into Cero VE now ",
            Step::Failed(_) => " [Enter] Back to Start    [q] Drop to Shell ",
        };
        let footer = Paragraph::new(footer_text)
            .alignment(Alignment::Center)
            .style(Style::default().fg(PAPER).bg(SURFACE))
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .border_style(Style::default().fg(INDIGO)),
            );
        f.render_widget(footer, chunks[2]);
    });
}

fn render_step_panel(f: &mut ratatui::Frame, area: Rect, app: &mut InstallerApp) {
    let block = Block::default()
        .borders(Borders::ALL)
        .border_style(Style::default().fg(INDIGO))
        .style(Style::default().bg(SURFACE).fg(PAPER));

    match &app.step {
        Step::Welcome => {
            let text = vec![
                Line::from(""),
                Line::from(Span::styled(
                    "Welcome to Cero VE Offline Installer",
                    Style::default().fg(TEAL).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
                Line::from("• Engine     : Cero VE Native (100% Rust KVM/QEMU + LXC, ZERO Proxmox/Perl)"),
                Line::from("• Web UI     : Embedded Responsive CeroSphere UI on http://<IP>:8006"),
                Line::from(format!("• Hostname   : {} (fixed)", app.hostname)),
                Line::from(format!("• Network    : Automatic vmbr0 bridge via {}", app.nic_name)),
                Line::from("• Mode       : 100% Offline SquashFS (~2-3 minutes)"),
                Line::from(""),
                Line::from(Span::styled(
                    "Press [Enter] to select the target harddisk.",
                    Style::default().fg(SLATE),
                )),
            ];
            let p = Paragraph::new(text).wrap(Wrap { trim: true }).block(block.title(" 1 / 4  Welcome "));
            f.render_widget(p, area);
        }
        Step::SelectDisk => {
            if app.disks.is_empty() {
                let p = Paragraph::new("No target harddisks detected by lsblk.")
                    .style(Style::default().fg(DANGER))
                    .block(block.title(" 2 / 4  Target Harddisk "));
                f.render_widget(p, area);
            } else {
                let items: Vec<ListItem> = app
                    .disks
                    .iter()
                    .map(|d| ListItem::new(format!("  {}   ({})   {}", d.device, d.size, d.model)))
                    .collect();
                let list = List::new(items)
                    .style(Style::default().fg(Color::White))
                    .block(block.title(" 2 / 4  Target Harddisk (All existing data will be erased) "))
                    .highlight_style(
                        Style::default()
                            .bg(INDIGO)
                            .fg(Color::White)
                            .add_modifier(Modifier::BOLD),
                    )
                    .highlight_symbol(" > ");
                f.render_stateful_widget(list, area, &mut app.disk_state);
            }
        }
        Step::ConfigureSystem => {
            let masked_pass = "*".repeat(app.password.len());
            let masked_conf = "*".repeat(app.confirm_password.len());
            let mode_str = if app.net_mode == NetMode::Dhcp {
                "DHCP (Automatic)"
            } else {
                "Static IP"
            };

            let mut fields = vec![
                ("Root Password       ", masked_pass),
                ("Confirm Password    ", masked_conf),
                ("vmbr0 Network Mode  ", mode_str.to_string()),
            ];
            if app.net_mode == NetMode::Static {
                fields.push(("IP Address (CIDR)   ", app.static_ip.clone()));
                fields.push(("Gateway             ", app.gateway.clone()));
                fields.push(("DNS Server          ", app.dns.clone()));
            }

            let mut lines = vec![
                Line::from(vec![
                    Span::styled("  Fixed Hostname      : ", Style::default().fg(SLATE)),
                    Span::styled(&app.hostname, Style::default().fg(TEAL).add_modifier(Modifier::BOLD)),
                    Span::styled(format!("   (NIC: {})", app.nic_name), Style::default().fg(SLATE)),
                ]),
                Line::from(""),
            ];

            for (idx, (label, val)) in fields.iter().enumerate() {
                let active = idx == app.active_field;
                let style = if active {
                    Style::default().bg(INDIGO).fg(PAPER).add_modifier(Modifier::BOLD)
                } else {
                    Style::default().fg(PAPER)
                };
                lines.push(Line::from(Span::styled(
                    format!("  {} {}: {}", if active { ">" } else { " " }, label, val),
                    style,
                )));
            }

            if let Some(err) = &app.validation_error {
                lines.push(Line::from(""));
                lines.push(Line::from(Span::styled(
                    format!("  ! {err}"),
                    Style::default().fg(DANGER).add_modifier(Modifier::BOLD),
                )));
            }

            let p = Paragraph::new(lines).block(block.title(" 3 / 4  Administration & Network "));
            f.render_widget(p, area);
        }
        Step::Confirm => {
            let disk_label = app
                .selected_disk()
                .map(|d| format!("{} ({} - {})", d.device, d.size, d.model))
                .unwrap_or_else(|| "-".into());
            let net_label = if app.net_mode == NetMode::Dhcp {
                format!("DHCP via bridge vmbr0 ({})", app.nic_name)
            } else {
                format!("Static {} GW {} via vmbr0 ({})", app.static_ip, app.gateway, app.nic_name)
            };
            let lines = vec![
                Line::from(""),
                Line::from(Span::styled(
                    "Review installation summary before writing to disk:",
                    Style::default().fg(TEAL).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
                Line::from(format!("  • Hostname    : {}", app.hostname)),
                Line::from(format!("  • Target Disk : {disk_label}")),
                Line::from(format!("  • Network     : {net_label}")),
                Line::from("  • System      : Debian 13 Trixie + PVE 9 + Cero VE Full Web UI (:8006)"),
                Line::from(""),
                Line::from(Span::styled(
                    "WARNING: All data on the selected disk will be permanently erased!",
                    Style::default().fg(DANGER).add_modifier(Modifier::BOLD),
                )),
            ];
            let p = Paragraph::new(lines).block(block.title(" 4 / 4  Summary "));
            f.render_widget(p, area);
        }
        Step::Installing => {
            let inner = Layout::default()
                .direction(Direction::Vertical)
                .margin(1)
                .constraints([Constraint::Length(3), Constraint::Min(5)])
                .split(area);
            f.render_widget(block.title(" Installing Cero VE "), area);

            let gauge = Gauge::default()
                .block(Block::default().borders(Borders::ALL).title(app.progress_msg.as_str()))
                .gauge_style(Style::default().fg(TEAL).bg(DEEP_NAVY))
                .percent(app.progress_pct);
            f.render_widget(gauge, inner[0]);

            let log_lines: Vec<Line> = app
                .logs
                .iter()
                .rev()
                .take(10)
                .rev()
                .map(|l| Line::from(Span::styled(format!("  {l}"), Style::default().fg(SLATE))))
                .collect();
            let logs = Paragraph::new(log_lines);
            f.render_widget(logs, inner[1]);
        }
        Step::Done => {
            let lines = vec![
                Line::from(""),
                Line::from(Span::styled(
                    "Cero VE Installation Successful!",
                    Style::default().fg(TEAL).add_modifier(Modifier::BOLD),
                )),
                Line::from(""),
                Line::from("• Remove the ISO/USB installation media after reboot."),
                Line::from("• Open Cero VE Native Web UI at http://<SERVER-IP>:8006"),
                Line::from("• Sign in using user 'root' (Linux PAM) and the password you set."),
                Line::from(""),
                Line::from(Span::styled("Press [Enter] to reboot now.", Style::default().fg(PAPER))),
            ];
            let p = Paragraph::new(lines).block(block.title(" Complete "));
            f.render_widget(p, area);
        }
        Step::Failed(msg) => {
            let lines = vec![
                Line::from(""),
                Line::from(Span::styled("Installation Failed:", Style::default().fg(DANGER).add_modifier(Modifier::BOLD))),
                Line::from(Span::styled(msg.as_str(), Style::default().fg(PAPER))),
                Line::from(""),
                Line::from("Press [Enter] to restart or [q] to drop to a debug shell."),
            ];
            let p = Paragraph::new(lines).wrap(Wrap { trim: true }).block(block.title(" Error "));
            f.render_widget(p, area);
        }
    }
}

fn report_progress(
    terminal: &mut Terminal<CrosstermBackend<io::Stdout>>,
    app: &mut InstallerApp,
    pct: u16,
    msg: &str,
) {
    app.progress_pct = pct;
    app.progress_msg = msg.to_string();
    app.logs.push(format!("[{pct}%] {msg}"));
    draw_ui(terminal, app);
}

fn perform_install(
    terminal: &mut Terminal<CrosstermBackend<io::Stdout>>,
    app: &mut InstallerApp,
) -> Result<(), String> {
    let disk = app
        .selected_disk()
        .ok_or_else(|| "Tidak ada disk dipilih".to_string())?
        .device
        .clone();

    if !Path::new(SQUASHFS_PATH).exists() {
        return Err(format!("Image offline tidak ditemukan di {SQUASHFS_PATH}"));
    }

    let efi_part = partition_suffix(&disk, 2);
    let root_part = partition_suffix(&disk, 3);

    report_progress(terminal, app, 10, &format!("Mempartisi disk GPT {disk}..."));
    run_cmd("wipefs", &["-af", &disk])?;
    run_cmd("parted", &["-s", &disk, "mklabel", "gpt"])?;
    run_cmd("parted", &["-s", &disk, "mkpart", "bios", "1MiB", "3MiB"])?;
    run_cmd("parted", &["-s", &disk, "set", "1", "bios_grub", "on"])?;
    run_cmd("parted", &["-s", &disk, "mkpart", "EFI", "fat32", "3MiB", "515MiB"])?;
    run_cmd("parted", &["-s", &disk, "set", "2", "esp", "on"])?;
    run_cmd("parted", &["-s", &disk, "mkpart", "root", "ext4", "515MiB", "100%"])?;
    let _ = run_cmd("partprobe", &[&disk]);
    std::thread::sleep(Duration::from_secs(2));

    report_progress(terminal, app, 25, "Memformat partisi EFI & Root (ext4)...");
    run_cmd("mkfs.vfat", &["-F32", &efi_part])?;
    run_cmd("mkfs.ext4", &["-F", "-L", "cerove-root", &root_part])?;

    report_progress(terminal, app, 35, "Mount target filesystem...");
    fs::create_dir_all("/target").map_err(|e| e.to_string())?;
    run_cmd("mount", &[&root_part, "/target"])?;
    fs::create_dir_all("/target/boot/efi").map_err(|e| e.to_string())?;
    run_cmd("mount", &[&efi_part, "/target/boot/efi"])?;

    report_progress(terminal, app, 45, "Mengekstrak image offline Cero VE (Debian 13 + PVE 9)...");
    run_cmd("unsquashfs", &["-f", "-d", "/target", SQUASHFS_PATH])?;

    report_progress(terminal, app, 75, "Mengonfigurasi hostname cerove, fstab, jaringan vmbr0 & root...");
    fs::write("/target/etc/hostname", format!("{}\n", app.hostname)).map_err(|e| e.to_string())?;

    let ip_for_hosts = if app.net_mode == NetMode::Static {
        app.static_ip.split('/').next().unwrap_or("127.0.1.1")
    } else {
        "127.0.1.1"
    };
    let hosts = format!(
        "127.0.0.1 localhost\n{ip_for_hosts} {0}.local {0}\n\n::1 localhost ip6-localhost ip6-loopback\n",
        app.hostname
    );
    fs::write("/target/etc/hosts", hosts).map_err(|e| e.to_string())?;

    let iface_cfg = render_interfaces_config(
        &app.nic_name,
        app.net_mode == NetMode::Static,
        &app.static_ip,
        &app.gateway,
    );
    fs::write("/target/etc/network/interfaces", iface_cfg).map_err(|e| e.to_string())?;

    if app.net_mode == NetMode::Static {
        let _ = fs::write("/target/etc/resolv.conf", format!("nameserver {}\n", app.dns));
    }

    let root_uuid = get_uuid(&root_part)?;
    let efi_uuid = get_uuid(&efi_part)?;
    let fstab = format!(
        "UUID={root_uuid} / ext4 errors=remount-ro 0 1\nUUID={efi_uuid} /boot/efi vfat umask=0077 0 1\n"
    );
    fs::write("/target/etc/fstab", fstab).map_err(|e| e.to_string())?;

    // Set root password via chpasswd inside chroot
    let mut chpass = Command::new("chroot")
        .args(["/target", "chpasswd"])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("chpasswd gagal: {e}"))?;
    if let Some(mut stdin) = chpass.stdin.take() {
        writeln!(stdin, "root:{}", app.password).map_err(|e| e.to_string())?;
    }
    let chpass_status = chpass.wait().map_err(|e| e.to_string())?;
    if !chpass_status.success() {
        return Err("Gagal mengatur password root".into());
    }

    // Store admin credentials for Cero VE Native Rust Web UI (root-only 0600)
    fs::create_dir_all("/target/etc/cero-ve").map_err(|e| e.to_string())?;
    fs::write(
        "/target/etc/cero-ve/admin.conf",
        format!("user=root\npass={}\n", app.password),
    )
    .map_err(|e| e.to_string())?;
    let _ = run_cmd("chmod", &["0600", "/target/etc/cero-ve/admin.conf"]);

    report_progress(terminal, app, 88, "Memasang bootloader GRUB (BIOS + UEFI)...");
    for bind in ["dev", "proc", "sys", "run"] {
        let _ = run_cmd("mount", &["--bind", &format!("/{bind}"), &format!("/target/{bind}")]);
    }
    if Path::new("/sys/firmware/efi").exists() {
        run_cmd(
            "chroot",
            &[
                "/target",
                "/usr/sbin/grub-install",
                "--target=x86_64-efi",
                "--efi-directory=/boot/efi",
                "--bootloader-id=cerove",
                "--recheck",
                "--removable",
            ],
        )?;
    } else {
        run_cmd(
            "chroot",
            &["/target", "/usr/sbin/grub-install", "--target=i386-pc", "--recheck", &disk],
        )?;
    }
    run_cmd("chroot", &["/target", "/usr/sbin/update-grub"])?;

    report_progress(terminal, app, 98, "Melepas mount & sinkronisasi disk...");
    for bind in ["run", "sys", "proc", "dev"] {
        let _ = run_cmd("umount", &["-lf", &format!("/target/{bind}")]);
    }
    let _ = run_cmd("umount", &["-lf", "/target/boot/efi"]);
    let _ = run_cmd("umount", &["-lf", "/target"]);
    let _ = run_cmd("sync", &[]);

    report_progress(terminal, app, 100, "Selesai!");
    Ok(())
}

fn main() -> io::Result<()> {
    enable_raw_mode()?;
    let mut stdout = io::stdout();
    execute!(stdout, EnterAlternateScreen)?;
    let backend = CrosstermBackend::new(stdout);
    let mut terminal = Terminal::new(backend)?;

    let mut app = InstallerApp::new();

    loop {
        draw_ui(&mut terminal, &mut app);

        if app.step == Step::Installing {
            match perform_install(&mut terminal, &mut app) {
                Ok(()) => app.step = Step::Done,
                Err(e) => app.step = Step::Failed(e),
            }
            continue;
        }

        if event::poll(Duration::from_millis(200))? {
            if let Event::Key(key) = event::read()? {
                if key.kind != KeyEventKind::Press {
                    continue;
                }
                match &app.step {
                    Step::Welcome => match key.code {
                        KeyCode::Enter => app.step = Step::SelectDisk,
                        KeyCode::Char('q') => break,
                        _ => {}
                    },
                    Step::SelectDisk => match key.code {
                        KeyCode::Esc => app.step = Step::Welcome,
                        KeyCode::Up => {
                            if let Some(i) = app.disk_state.selected() {
                                if i > 0 {
                                    app.disk_state.select(Some(i - 1));
                                }
                            }
                        }
                        KeyCode::Down => {
                            if let Some(i) = app.disk_state.selected() {
                                if i + 1 < app.disks.len() {
                                    app.disk_state.select(Some(i + 1));
                                }
                            }
                        }
                        KeyCode::Enter => {
                            if app.selected_disk().is_some() {
                                app.step = Step::ConfigureSystem;
                            }
                        }
                        _ => {}
                    },
                    Step::ConfigureSystem => match key.code {
                        KeyCode::Esc => app.step = Step::SelectDisk,
                        KeyCode::Tab | KeyCode::Down => {
                            app.active_field = (app.active_field + 1) % app.field_count();
                        }
                        KeyCode::BackTab | KeyCode::Up => {
                            let count = app.field_count();
                            app.active_field = (app.active_field + count - 1) % count;
                        }
                        KeyCode::Char(' ') if app.active_field == 2 => {
                            app.net_mode = if app.net_mode == NetMode::Dhcp {
                                NetMode::Static
                            } else {
                                NetMode::Dhcp
                            };
                        }
                        KeyCode::Backspace => match app.active_field {
                            0 => { app.password.pop(); }
                            1 => { app.confirm_password.pop(); }
                            3 => { app.static_ip.pop(); }
                            4 => { app.gateway.pop(); }
                            5 => { app.dns.pop(); }
                            _ => {}
                        },
                        KeyCode::Char(c) => match app.active_field {
                            0 => app.password.push(c),
                            1 => app.confirm_password.push(c),
                            3 => app.static_ip.push(c),
                            4 => app.gateway.push(c),
                            5 => app.dns.push(c),
                            _ => {}
                        },
                        KeyCode::Enter => {
                            if app.validate_config() {
                                app.step = Step::Confirm;
                            }
                        }
                        _ => {}
                    },
                    Step::Confirm => match key.code {
                        KeyCode::Esc => app.step = Step::ConfigureSystem,
                        KeyCode::Enter => app.step = Step::Installing,
                        _ => {}
                    },
                    Step::Done => {
                        if key.code == KeyCode::Enter {
                            let _ = Command::new("systemctl").arg("reboot").status();
                            break;
                        }
                    }
                    Step::Failed(_) => match key.code {
                        KeyCode::Enter => app.step = Step::Welcome,
                        KeyCode::Char('q') => break,
                        _ => {}
                    },
                    Step::Installing => {}
                }
            }
        }
    }

    disable_raw_mode()?;
    execute!(terminal.backend_mut(), LeaveAlternateScreen)?;
    terminal.show_cursor()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dhcp_bridge_config_uses_vmbr0() {
        let cfg = render_interfaces_config("enp0s3", false, "", "");
        assert!(cfg.contains("iface enp0s3 inet manual"));
        assert!(cfg.contains("iface vmbr0 inet dhcp"));
        assert!(cfg.contains("bridge-ports enp0s3"));
    }

    #[test]
    fn static_bridge_config_includes_cidr_and_gateway() {
        let cfg = render_interfaces_config("ens18", true, "10.0.0.10/24", "10.0.0.1");
        assert!(cfg.contains("address 10.0.0.10/24"));
        assert!(cfg.contains("gateway 10.0.0.1"));
        assert!(cfg.contains("bridge-ports ens18"));
    }

    #[test]
    fn nvme_partition_suffix_adds_p() {
        assert_eq!(partition_suffix("/dev/sda", 3), "/dev/sda3");
        assert_eq!(partition_suffix("/dev/nvme0n1", 3), "/dev/nvme0n1p3");
    }
}
