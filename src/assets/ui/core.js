// Core state, API client, formatters, dialogs, ACL/FW shared helpers, and preferences

let _onAuthErr = () => {};
let _onRenderMain = () => {};
export function setAuthErrCallback(fn) { _onAuthErr = fn; }
export function setRenderMainCallback(fn) { _onRenderMain = fn; }

export const state = {
  authed: false,
  // Proxmox 1:1 3-pane selection: scopeType = 'datacenter' | 'node' | 'vm' | 'ct' | 'storage'
  scopeType: "datacenter",
  scopeId: "datacenter",
  tab: "summary",
  search: "",
  treeView: "server",
  dcCollapsed: false,
  collapsedNodes: {},
  expandedCtxGroups: {},
  dockTab: "tasks",
  dockCollapsed: false,
  openDrawer: "",
  diskSubTab: "physical",
  detailedDisks: [],
  raidArrays: [],
  smb: { installed: false, active: false, shares: [], users: [] },
  activeDiskDevice: "",
  wizStep: 0,
  ctWizStep: 0,
  services: [],
  sysInfo: { dns: "", hosts: "", time: "" },
  syslog: [],
  updates: [],
  upgrading: false,
  upgradeLog: [],
  notes: {},
  ceph: null,
  quorum: null,
  realms: [],
  acme: { domain: "", email: "", enabled: false },
  ctSnapshots: [],
  notifications: { webhook_url: "", notify_on_backup: true, notify_on_ha: true },
  telemetry: null,
  disks: [],
  vms: [],
  containers: [],
  isos: [],
  backups: [],
  tasks: [],
  cluster: null,
  ha: [],
  firewall: [],
  history: [],
  ctHistory: {},
  vmHistory: {},
  interfaces: [],
  schedules: [],
  users: [],
  tokens: [],
  pools: [],
  zfsPools: [],
  zfsSnaps: [],
  lvmThin: [],
  acls: [],
  rpools: [],
  fwAliases: [],
  fwGroups: [],
  fwIpsets: [],
  fwOptions: { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", log_level: "nolog" },
  fwLog: [],
  monitorLog: "",
  clusterPeers: [],
  cephPools: [],
  iscsi: [],
  remoteBackup: {},
  secPolicy: { enforce_2fa: false },
  auditLog: [],
  backupFiles: [],
  backupFileArchive: "",
  haGroups: [],
  haAffinity: [],
  haWatchdog: { softdog_enabled: false, device_present: false },
  groups: [],
  mappings: [],
  sdnIpam: [],
  ksm: null,
  netPendingDiff: "",
  selectedHwRow: "",
  permSubTab: "users",
  fwSubTab: "rules",
  lastPower: {},
  activeTaskId: "",
  version: "1.0.1",
  authChecked: false,
  currentUser: "root",
  currentRole: "Administrator",
  tlsCert: null,
  aptRepos: [],
  guestFwOptions: {},
  poolVolumes: [],
  snippets: [],
  dcSearch: "",
  dcSearchKind: "",
  dcNodesSort: { col: "name", dir: 1 },
  dcSearchSort: { col: "id", dir: 1 },
  editingNet: null,
  editingPool: null,
  historyRange: "hour",
  lxcTemplates: [],
  localTemplates: [],
  tplSearch: "",
  tplSection: "all",
  tplLocalSearch: "",
  selectedTplId: "",
  tplUpdating: false,
  tplModalTarget: null,
  sdn: [],
  replications: [],
  pciDevices: [],
  usbDevices: [],
  peerDetail: null,
  peerDetailStatus: "idle",
  peerDetailError: "",
  clusterTasks: [],
  lastClusterTasksMs: 0,
  haMaintenance: { maintenance_nodes: [] },
  metricConfig: null,
  cephOsds: [],
  lastRecoveryCodes: [],
  taskPollTimer: null,
  activeTaskNode: "",
  taskViewerTab: "output",
  taskLogText: "",
  taskFilterStatus: "all",
  taskFilterQuery: "",
  cpuModels: [],
  aptHistory: [],
  updatesSubTab: "packages",
  localnetSubTab: "content",
  uiLang: "en",
  loginOpenId: false,
  tfaPending: null,
  tfaActiveTab: "totp",
  prefConsole: "novnc",
  notesPreview: true,
  lastCreatedToken: "",
  lastTotpSecret: "",
  snapshots: [],
  shellTarget: "host",
  shellOutput: "",
  notice: "",
  error: "",
  uploading: false,
  refreshing: false,
  ctResizing: false,
  dcOptions: null,
  roles: [],
  sdnSubTab: "zones",
  cephSubTab: "status",
  pbsSnapshots: null,
  pbsFilterNs: "",
  pbsJobs: [],
  esxiSources: [],
  esxiSelectedSource: "",
  esxiVms: null,
  frrConfig: null,
  cephDiag: null,
  hiddenCols: {},
  colWidths: {},
  tableFilters: {},
  fwVnet: "",
  webauthnCreds: [],
  searchTag: "",
  vmBakStorage: "local",
  ctBakStorage: "local",
  editingCtMpIdx: null,
  editingCtNicIdx: null,
  pruneSim: { keep_last: 5, keep_daily: 0, keep_weekly: 0, keep_monthly: 0 },
};

export function filterTaskList(tasks = []) {
  const st = state.taskFilterStatus || "all";
  const q = String(state.taskFilterQuery || "").trim().toLowerCase();
  return tasks.filter((tk) => {
    const ts = String(tk.status || "").toLowerCase();
    if (st === "ok" && ts !== "ok") return false;
    if (st === "running" && ts !== "running") return false;
    if (st === "error" && (ts === "ok" || ts === "running")) return false;
    if (!q) return true;
    const hay = `${tk.id || ""} ${tk.node || ""} ${tk.user || ""} ${tk.action || tk.kind || ""} ${tk.target || ""} ${tk.output || tk.message || ""}`.toLowerCase();
    return hay.includes(q);
  });
}

export function renderTableFilter(tbodyId, placeholder = "Filter...") {
  return `<input type="search" data-table-filter="${esc(tbodyId)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" style="min-height:28px;padding:0 8px;width:185px;" />`;
}

export function openQuickFormModal(title, html) {
  const modal = $("#quick-form-modal");
  const titleEl = $("#qfm-title");
  const bodyEl = $("#qfm-body");
  if (!modal || !bodyEl) return;
  if (titleEl) titleEl.textContent = title;
  bodyEl.innerHTML = html;
  modal.showModal();
  const first = bodyEl.querySelector("input:not([type=hidden]),select,textarea");
  first?.focus();
}

export function getCpuModelOptions(current = "") {
  const builtin = ["host", "x86-64-v2-AES", "x86-64-v2", "x86-64-v3", "x86-64-v4", "kvm64", "qemu64", "max", "EPYC", "EPYC-Rome", "EPYC-Milan", "Skylake-Client", "Cascadelake-Server", "SapphireRapids"];
  const custom = (state.cpuModels || []).map((m) => m.id).filter(Boolean);
  const merged = [...builtin, ...custom];
  if (current && !merged.includes(current)) merged.unshift(current);
  return merged;
}

export function applyUiLang(lang) {
  state.uiLang = lang === "id" ? "id" : "en";
  document.documentElement.lang = state.uiLang;
  try { localStorage.setItem("cero-lang", state.uiLang); } catch {}
  const isId = state.uiLang === "id";
  const map = isId
    ? {
        "open-vm-modal-btn": "Buat VM",
        "open-ct-modal-btn": "Buat CT",
        "open-help-btn": "Bantuan",
        "open-settings-btn": "Setelan",
        "logout-btn": "Keluar",
        "toggle-dock-btn": "Buka / Tutup",
        "usm-title": "Setelan Saya",
        "usm-reset-layout-btn": "Reset Tata Letak",
        "usm-save-btn": "Simpan",
        "login-title": "Login Cero VE",
        "login-user-label": "Pengguna:",
        "login-pass-label": "Kata sandi:",
        "login-realm-label": "Realm:",
        "login-lang-label": "Bahasa:",
        "login-save-label": "Simpan nama pengguna",
        "tfa-title": "Faktor login kedua diperlukan",
        "tfa-tab-totp": "Aplikasi TOTP",
        "tfa-tab-recovery": "Kunci Pemulihan",
        "tfa-wa-hint": "Masukkan perangkat autentikasi Anda dan tekan tombolnya",
        "tfa-wa-waiting": "Menunggu faktor kedua...",
        "tfa-totp-label": "Masukkan kode verifikasi TOTP Anda",
        "tfa-recovery-label": "Masukkan salah satu kunci pemulihan sekali pakai Anda",
        "tfa-cancel-btn": "Batal",
      }
    : {
        "open-vm-modal-btn": "Create VM",
        "open-ct-modal-btn": "Create CT",
        "open-help-btn": "Help",
        "open-settings-btn": "Settings",
        "logout-btn": "Logout",
        "toggle-dock-btn": "Expand / Collapse",
        "usm-title": "My Settings",
        "usm-reset-layout-btn": "Reset Layout",
        "usm-save-btn": "Save",
        "login-title": "Cero VE Login",
        "login-user-label": "User name:",
        "login-pass-label": "Password:",
        "login-realm-label": "Realm:",
        "login-lang-label": "Language:",
        "login-save-label": "Save User name",
        "tfa-title": "Second login factor required",
        "tfa-tab-totp": "TOTP App",
        "tfa-tab-recovery": "Recovery Key",
        "tfa-wa-hint": "Please insert your authentication device and press its button",
        "tfa-wa-waiting": "Waiting for second factor...",
        "tfa-totp-label": "Please enter your TOTP verification code",
        "tfa-recovery-label": "Please enter one of your single-use recovery keys",
        "tfa-cancel-btn": "Cancel",
      };
  for (const [id, txt] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  }
  const loginLang = document.getElementById("login-lang");
  if (loginLang) loginLang.value = state.uiLang;
  const loginSubmit = document.getElementById("login-submit-btn");
  if (loginSubmit && loginSubmit.getAttribute("aria-busy") !== "true") {
    loginSubmit.textContent = state.loginOpenId
      ? (isId ? "Login (pengalihan OpenID)" : "Login (OpenID redirect)")
      : "Login";
  }
  const pamOpt = document.querySelector('#login-realm option[value="pam"]');
  if (pamOpt) pamOpt.textContent = isId ? "Autentikasi standar Linux PAM" : "Linux PAM standard authentication";
  const totpInput = document.getElementById("tfa-totp-input");
  if (totpInput) totpInput.placeholder = isId ? "Kode 6 digit" : "6-digit code";
  const srch = document.getElementById("tree-search");
  if (srch) srch.placeholder = isId ? "Cari VM, CT, ID, tag, atau node..." : "Search VM, CT, ID, tag, or node...";
  const tvOpts = isId
    ? { server: "Tampilan Server", folder: "Tampilan Folder", storage: "Tampilan Storage", pool: "Tampilan Pool", tag: "Tampilan Tag" }
    : { server: "Server View", folder: "Folder View", storage: "Storage View", pool: "Pool View", tag: "Tag View" };
  document.querySelectorAll("#tree-view-select option").forEach((o) => {
    if (tvOpts[o.value]) o.textContent = tvOpts[o.value];
  });
  const dkMap = isId ? { tasks: "Tugas", log: "Log Klaster" } : { tasks: "Tasks", log: "Cluster Log" };
  document.querySelectorAll(".dock-tab").forEach((b) => {
    if (dkMap[b.dataset.dockTab]) b.textContent = dkMap[b.dataset.dockTab];
  });
}

const I18N_ID = {
  "Summary": "Ringkasan",
  "Search": "Cari",
  "Cluster": "Klaster",
  "Options": "Opsi",
  "Storage": "Penyimpanan",
  "Backup": "Cadangan",
  "Backups": "Cadangan",
  "Replication": "Replikasi",
  "Permissions": "Izin",
  "Updates": "Pembaruan",
  "System Log": "Log Sistem",
  "Access Log": "Log Akses",
  "Services": "Layanan",
  "Network": "Jaringan",
  "Certificates": "Sertifikat",
  "Disks": "Disk",
  "Task History": "Riwayat Tugas",
  "Tasks": "Tugas",
  "Notifications": "Notifikasi",
  "Resource Mappings": "Pemetaan Sumber Daya",
  "CPU Models": "Model CPU",
  "Metric Server": "Server Metrik",
  "Save": "Simpan",
  "Add": "Tambah",
  "Edit": "Ubah",
  "Delete": "Hapus",
  "Remove": "Hapus",
  "Cancel": "Batal",
  "Close": "Tutup",
  "Refresh": "Muat Ulang",
  "Verify": "Verifikasi",
  "Restore": "Pulihkan",
  "Download": "Unduh",
  "Upload": "Unggah",
  "Encrypt": "Enkripsi",
  "Start": "Mulai",
  "Shutdown": "Matikan",
  "Reboot": "Mulai Ulang",
  "Stop": "Hentikan",
  "Shell": "Konsol",
  "Apply SDN": "Terapkan SDN",
  "Run Prune": "Jalankan Prune",
  "Add Storage": "Tambah Storage",
  "Add Rule": "Tambah Aturan",
  "Add VNet": "Tambah VNet",
  "Add Matcher": "Tambah Matcher",
  "Create ZFS Pool": "Buat Pool ZFS",
  "Create LVM-Thin": "Buat LVM-Thin",
  "Create Cluster": "Buat Klaster",
  "Bulk Actions": "Aksi Massal",
  "Send Test Alert": "Kirim Uji Peringatan",
  "Save Notification Settings": "Simpan Setelan Notifikasi",
  "Save Remote & Encryption": "Simpan Remote & Enkripsi",
  "Zone Permissions": "Izin Zona",
  "FRR / EVPN Config": "Konfigurasi FRR / EVPN",
  "Browse PBS Snapshots": "Lihat Snapshot PBS",
  "Corosync Config": "Konfigurasi Corosync",
  "CRUSH / Logs": "CRUSH / Log",
  "Health & Resources": "Kesehatan & Sumber Daya",
  "Nodes & Operations": "Node & Operasi",
  "Name": "Nama",
  "Status": "Status",
  "Type": "Tipe",
  "Action": "Aksi",
  "Actions": "Aksi",
  "Comment": "Komentar",
  "Enabled": "Aktif",
  "Target": "Target",
  "Size": "Ukuran",
  "Time": "Waktu",
  "Message": "Pesan",
  "Node": "Node",
  "Power Usage": "Daya Listrik",
  "Guests Running": "Guest Berjalan",
  "Zones": "Zona",
  "Packages": "Paket",
  "Repositories": "Repositori",
  "History": "Riwayat",
  "Rules": "Aturan",
  "Users": "Pengguna",
  "Groups": "Grup",
  "Roles": "Peran",
  "Pools": "Pool",
  "Monitors": "Monitor",
  "OSDs": "OSD",
  "Aliases": "Alias",
  "Security Groups": "Grup Keamanan",
  "Firewall Log": "Log Firewall",
  "System Services": "Layanan Sistem",
  "Hardware": "Perangkat Keras",
  "Cloud-Init": "Cloud-Init",
  "Console": "Konsol",
  "Monitor": "Monitor",
  "Snapshots": "Snapshot",
  "Firewall": "Firewall",
  "Resources": "Sumber Daya",
  "DNS": "DNS",
  "Columns": "Kolom",
  "Filter rows...": "Filter baris...",
  "Filter...": "Filter...",
  "Filter rules...": "Filter aturan...",
  "Filter users...": "Filter pengguna...",
  "Filter mappings...": "Filter pemetaan...",
  "Filter namespace...": "Filter namespace...",
  "Controllers / FRR": "Kontroler / FRR",
  "CephFS / MDS": "CephFS / MDS",
  "Object / RGW": "Objek / RGW",
  "Two-Factor (TFA)": "Dua Faktor (TFA)",
  "API Tokens": "Token API",
  "Realms": "Realm",
  "2FA & Audit": "2FA & Audit",
  "Permissions / ACLs": "Izin / ACL",
  "Datacenter Summary": "Ringkasan Datacenter",
  "Datacenter Firewall Rules": "Aturan Firewall Datacenter",
  "Datacenter Firewall Options": "Opsi Firewall Datacenter",
  "Datacenter Options": "Opsi Datacenter",
  "Cluster Nodes": "Node Klaster",
  "Cluster Log": "Log Klaster",
  "Join Information": "Info Gabung Klaster",
  "Storage Pools": "Pool Penyimpanan",
  "Backup Jobs": "Tugas Cadangan",
  "Retention / Prune": "Retensi / Prune",
  "ZFS Storage Replication": "Replikasi ZFS",
  "HA Resources": "Sumber Daya HA",
  "HA Groups": "Grup HA",
  "HA Affinity Rules": "Aturan Afinitas HA",
  "Notification Targets": "Target Notifikasi",
  "Notification Matchers": "Matcher Notifikasi",
  "Custom CPU Models": "Model CPU Kustom",
  "Add Job": "Tambah Tugas",
  "Add Group": "Tambah Grup",
  "Add Alias": "Tambah Alias",
  "Add User": "Tambah Pengguna",
  "Add Realm": "Tambah Realm",
  "Add ACL": "Tambah ACL",
  "Add Disk": "Tambah Disk",
  "Add NIC": "Tambah NIC",
  "Add Share": "Tambah Share",
  "Add Bridge": "Tambah Bridge",
  "Add Bond": "Tambah Bond",
  "Add VLAN": "Tambah VLAN",
  "Save Options": "Simpan Opsi",
  "Save Group": "Simpan Grup",
  "Save Pool": "Simpan Pool",
  "Save Mapping": "Simpan Pemetaan",
  "Save Policy": "Simpan Kebijakan",
  "Save Watchdog": "Simpan Watchdog",
  "Save IPSet": "Simpan IPSet",
  "Save ACME Account": "Simpan Akun ACME",
  "Apply": "Terapkan",
  "Apply Configuration": "Terapkan Konfigurasi",
  "Apply to nftables": "Terapkan ke nftables",
  "Apply nftables": "Terapkan nftables",
  "Apply Live (No Reboot)": "Terapkan Langsung (Tanpa Reboot)",
  "Revert": "Batalkan",
  "Revert Pending": "Batalkan Tertunda",
  "Create API Token": "Buat Token API",
  "Create OSD": "Buat OSD",
  "Create Pool": "Buat Pool",
  "Create CephFS": "Buat CephFS",
  "Install Ceph": "Pasang Ceph",
  "Install Samba": "Pasang Samba",
  "Bootstrap MON + MGR": "Bootstrap MON + MGR",
  "Join / Sync Cluster": "Gabung / Sinkron Klaster",
  "Copy Config": "Salin Konfigurasi",
  "Edit All": "Ubah Semua",
  "Resize Disk": "Ubah Ukuran Disk",
  "Move Disk": "Pindah Disk",
  "Import Disk": "Impor Disk",
  "Live Hotplug": "Hotplug Langsung",
  "Backup Now": "Cadangkan Sekarang",
  "Take Snapshot": "Ambil Snapshot",
  "Rollback": "Kembalikan",
  "Detach": "Lepas",
  "Revoke": "Cabut",
  "Lock": "Kunci",
  "Unlock": "Buka Kunci",
  "Note": "Catatan",
  "Show Config": "Lihat Konfigurasi",
  "File Restore": "Pulihkan Berkas",
  "Sync Remote": "Sinkron Remote",
  "Order / Renew Certificate": "Pesan / Perpanjang Sertifikat",
  "Connect noVNC": "Hubungkan noVNC",
  "Pop-out Window": "Jendela Terpisah",
  "Pop-out Modal": "Modal Terpisah",
  "Clipboard": "Papan Klip",
  "Scale": "Skala",
  "Fullscreen": "Layar Penuh",
  "Execute": "Jalankan",
  "Upgrade": "Tingkatkan",
  "Dump Config": "Tampilkan Konfigurasi",
  "Regenerate & Reload Cloud-Init": "Buat Ulang & Muat Cloud-Init",
  "Set VFs": "Atur VF",
  "Restart": "Mulai Ulang",
  "Reload": "Muat Ulang",
  "Start All": "Mulai Semua",
  "Stop All": "Hentikan Semua",
  "Pause": "Jeda",
  "Resume": "Lanjutkan",
  "Hibernate": "Hibernasi",
  "Migrate": "Migrasi",
  "Clone": "Klon",
  "Convert to Template": "Ubah ke Templat",
  "Username": "Nama Pengguna",
  "Password": "Kata Sandi",
  "Role": "Peran",
  "Description": "Deskripsi",
  "Path": "Jalur",
  "Device": "Perangkat",
  "Model": "Model",
  "Bridge": "Bridge",
  "VLAN Tag": "Tag VLAN",
  "MAC Address": "Alamat MAC",
  "Memory": "Memori",
  "Processors": "Prosesor",
  "Cores": "Core",
  "Sockets": "Socket",
  "Boot Order": "Urutan Boot",
  "Display": "Tampilan",
  "Machine": "Mesin",
  "Tags": "Tag",
  "Protection": "Proteksi",
  "Start at boot": "Mulai saat boot",
  "Hookscript": "Hookscript",
  "Source": "Sumber",
  "Interval": "Interval",
  "Archive": "Arsip",
  "Notes": "Catatan",
  "Guest": "Guest",
  "Guests": "Guest",
  "Host": "Host",
  "User": "Pengguna",
  "Token ID": "ID Token",
  "Expires": "Kedaluwarsa",
  "Created": "Dibuat",
  "Realm": "Realm",
  "Endpoint": "Endpoint",
  "Interface": "Antarmuka",
  "Address": "Alamat",
  "Version": "Versi",
  "Package": "Paket",
  "Unit": "Unit",
  "Weight": "Bobot",
  "Driver": "Driver",
  "Pool Name": "Nama Pool",
  "Pool ID": "ID Pool",
  "Snapshot Tree": "Pohon Snapshot",
  "Date": "Tanggal",
  "Detail": "Detail",
  "Result": "Hasil",
  "Privileges": "Hak Akses",
  "Members": "Anggota",
  "Propagate": "Sebarkan",
  "Namespace": "Namespace",
  "Snapshot ID": "ID Snapshot",
  "Owner": "Pemilik",
  "Format": "Format",
  "Content": "Konten",
  "Used": "Terpakai",
  "Free": "Tersedia",
  "Available": "Tersedia",
  "Total": "Total",
  "Load / State": "Muat / Status",
  "Kind": "Jenis",
  "Device Class": "Kelas Perangkat",
  "VNet": "VNet",
  "Zone Type": "Tipe Zona",
  "Peers / Dev": "Peer / Dev",
  "Dir": "Arah",
  "Dest Port": "Port Tujuan",
  "Log": "Log",
  "Subject": "Subjek",
  "Issuer": "Penerbit",
  "Validity": "Masa Berlaku",
  "Optional": "Opsional",
  "No data": "Tidak ada data",
  "Storage Pool": "Pool Penyimpanan",
  "Mount / Usage": "Mount / Penggunaan",
  "EFI Disk": "Disk EFI",
  "Hard Disk": "Hard Disk",
  "Network Device": "Perangkat Jaringan",
  "Input Policy": "Kebijakan Masuk",
  "Output Policy": "Kebijakan Keluar",
  "Log Level": "Level Log",
  "Firewall Enabled": "Firewall Aktif",
  "Enable TOTP": "Aktifkan TOTP",
  "Disable TOTP": "Nonaktifkan TOTP",
  "Help": "Bantuan",
  "Settings": "Setelan",
  "Logout": "Keluar",
  "Create VM": "Buat VM",
  "Create CT": "Buat CT",
  "Expand / Collapse": "Buka / Tutup",
  "Reset Layout": "Reset Tata Letak",
  "My Settings": "Setelan Saya",
  "Dry-Run (no delete)": "Uji Coba (tanpa hapus)",
  "Auto-encrypt backups": "Enkripsi cadangan otomatis",
  "Auto-sync remote": "Sinkron remote otomatis",
  "Previous": "Sebelumnya",
  "Next": "Berikutnya",
  "Reset": "Atur Ulang",
  "Confirm": "Konfirmasi",
  "Save Tag Styles": "Simpan Gaya Tag",
  "Tag Colors (tag:#hex, comma-separated)": "Warna Tag (tag:#hex, dipisah koma)",
  "Load Snapshots": "Muat Snapshot",
  "Refresh Logs": "Muat Ulang Log",
  "Memory (MiB)": "Memori (MiB)",
  "Swap (MiB)": "Swap (MiB)",
  "Filename": "Nama Berkas",
  "Volume": "Volume",
  "Mountpoint": "Titik Mount",
  "Network Mode": "Mode Jaringan",
  "Rate Limit (MB/s)": "Batas Kecepatan (MB/s)",
  "Rate (MB/s)": "Kecepatan (MB/s)",
  "Start Order": "Urutan Mulai",
  "Source ZFS Dataset": "Dataset ZFS Sumber",
  "Target Dataset": "Dataset Tujuan",
  "Target Host": "Host Tujuan",
  "Interval (min)": "Interval (menit)",
  "Tags (comma)": "Tag (pisah koma)",
  "Keep Last": "Simpan Terakhir",
  "Daily": "Harian",
  "Weekly": "Mingguan",
  "Monthly": "Bulanan",
  "Yearly": "Tahunan",
  "Mode": "Mode",
  "Templates": "Templat",
  "CT Templates": "Templat CT",
  "ISO Images": "Image ISO",
  "Resource": "Sumber Daya",
  "CPU Type": "Tipe CPU",
  "CPU Units": "Unit CPU",
  "CPU Limit (0 = unlimited)": "Batas CPU (0 = tak terbatas)",
  "CPU Limit (0=unlim)": "Batas CPU (0=tanpa batas)",
  "IO Limit (MB/s, 0=unlim)": "Batas IO (MB/s, 0=tanpa batas)",
  "Disk size (GiB)": "Ukuran Disk (GiB)",
  "Bus / Device": "Bus / Perangkat",
  "Bridge Name": "Nama Bridge",
  "Bridge Ports": "Port Bridge",
  "Ports / Slaves": "Port / Slave",
  "Create Bridge": "Buat Bridge",
  "Create Bond": "Buat Bond",
  "Create VLAN": "Buat VLAN",
  "Compression": "Kompresi",
  "Direction": "Arah",
  "Protocol": "Protokol",
  "Proto": "Protokol",
  "Proto / Port": "Protokol / Port",
  "Source / Port": "Sumber / Port",
  "Dest / Alias / IPSet": "Tujuan / Alias / IPSet",
  "Dest IP / Alias / +IPSet": "IP Tujuan / Alias / +IPSet",
  "Macro / Group / Proto": "Makro / Grup / Proto",
  "Hostname": "Nama Host",
  "DNS (/etc/resolv.conf)": "DNS (/etc/resolv.conf)",
  "Hosts (/etc/hosts)": "Hosts (/etc/hosts)",
  "Timezone (e.g. Asia/Jakarta, UTC)": "Zona Waktu (mis. Asia/Jakarta, UTC)",
  "Save Host Settings": "Simpan Setelan Host",
  "Edit DNS / Hosts / Timezone": "Ubah DNS / Hosts / Zona Waktu",
  "Save Rule": "Simpan Aturan",
  "Service": "Layanan",
  "Share Name": "Nama Share",
  "Start at Boot": "Mulai saat Boot",
  "Target Storage Pool": "Pool Penyimpanan Tujuan",
  "Resource Pool": "Pool Sumber Daya",
  "Access": "Akses",
  "Permission": "Izin",
  "Value": "Nilai",
  "Retry": "Coba Lagi",
  "Back": "Kembali",
  "Finish": "Selesai",
  "General": "Umum",
  "Group Name": "Nama Grup",
  "Mapping ID": "ID Pemetaan",
  "Reported Model": "Model Terlapor",
  "Desired State": "Status Diinginkan",
  "Engine": "Mesin",
  "Move Volume": "Pindah Volume",
  "Node Summary": "Ringkasan Node",
  "Performance Graphs": "Grafik Performa",
  "Pop-out": "Pisahkan",
  "Pop-out Console": "Konsol Terpisah",
  "Private Key (PEM)": "Kunci Privat (PEM)",
  "Upload Custom Certificate": "Unggah Sertifikat Kustom",
  "Download from URL": "Unduh dari URL",
  "Pull OCI Image": "Tarik Image OCI",
  "RAID Level": "Level RAID",
  "User or @Group": "Pengguna atau @Grup",
  "Order": "Urutan",
  "On": "Aktif",
  "2FA Status": "Status 2FA",
  "2FA Code:": "Kode 2FA:",
  "Add Replication Job": "Tambah Tugas Replikasi",
  "No SDN VNets configured.": "Belum ada VNet SDN yang dikonfigurasi.",
  "No ZFS replication jobs configured.": "Belum ada tugas replikasi ZFS.",
  "No resource mappings defined.": "Belum ada pemetaan sumber daya.",
  "Loading roles...": "Memuat peran...",
  "No API tokens created.": "Belum ada token API.",
  "No APT history entries found.": "Tidak ada riwayat APT.",
  "No APT repositories found.": "Tidak ada repositori APT.",
  "No Ceph OSDs reported.": "Tidak ada OSD Ceph yang terlapor.",
  "No Ceph pools yet.": "Belum ada pool Ceph.",
  "No HA affinity rules defined.": "Belum ada aturan afinitas HA.",
  "No HA groups defined.": "Belum ada grup HA.",
  "No HA resources configured.": "Belum ada sumber daya HA.",
  "No IPAM allocations recorded.": "Belum ada alokasi IPAM tercatat.",
  "No IPSets defined.": "Belum ada IPSet.",
  "No ISOs.": "Belum ada image ISO.",
  "No LVM-Thin pools detected.": "Tidak ada pool LVM-Thin terdeteksi.",
  "No PBS snapshots matching filter.": "Tidak ada snapshot PBS yang cocok.",
  "No PCI devices reported (lspci).": "Tidak ada perangkat PCI (lspci).",
  "No SR-IOV or mdev-capable PCIe devices detected on host.": "Tidak ada perangkat PCIe SR-IOV/mdev di host.",
  "No VM disk files found in pool directory.": "Tidak ada berkas disk VM di direktori pool.",
  "No ZFS pools detected on host.": "Tidak ada pool ZFS terdeteksi di host.",
  "No access log entries recorded yet.": "Belum ada log akses tercatat.",
  "No active iSCSI sessions.": "Tidak ada sesi iSCSI aktif.",
  "No active mediated devices (vGPU/mdev).": "Tidak ada perangkat vGPU/mdev aktif.",
  "No aliases.": "Belum ada alias.",
  "No audit events recorded yet.": "Belum ada kejadian audit tercatat.",
  "No backup schedules configured.": "Belum ada jadwal cadangan.",
  "No container snapshots.": "Belum ada snapshot container.",
  "No custom CPU models defined.": "Belum ada model CPU kustom.",
  "No files listed.": "Tidak ada berkas.",
  "No interfaces detected.": "Tidak ada antarmuka terdeteksi.",
  "No local bridges/VLANs detected.": "Tidak ada bridge/VLAN lokal terdeteksi.",
  "No matchers configured (all enabled targets receive alerts).": "Belum ada matcher (semua target aktif menerima peringatan).",
  "No matching resources.": "Tidak ada sumber daya yang cocok.",
  "No matching tasks found.": "Tidak ada tugas yang cocok.",
  "No matching templates.": "Tidak ada templat yang cocok.",
  "No object-level ACLs configured (global user roles apply).": "Belum ada ACL objek (peran global berlaku).",
  "No private SMB users created.": "Belum ada pengguna SMB privat.",
  "No raw CT volume files found in pool directory.": "Tidak ada volume CT raw di direktori pool.",
  "No resource pools defined.": "Belum ada pool sumber daya.",
  "No security groups.": "Belum ada grup keamanan.",
  "No services reported.": "Tidak ada layanan terlapor.",
  "No user groups created.": "Belum ada grup pengguna.",
  "System is up to date.": "Sistem sudah mutakhir.",
  "Not in PVE 9 / Cero VE": "Tidak ada di PVE 9 / Cero VE",
  "Create OSD on Block Device": "Buat OSD pada Block Device",
  "Create RBD Pool": "Buat Pool RBD",
  "Create CephFS (MDS + Shared Storage)": "Buat CephFS (MDS + Penyimpanan Bersama)",
  "Install Ceph in the Status tab to create OSDs.": "Pasang Ceph di tab Status untuk membuat OSD.",
  "Install Ceph in the Status tab to manage RBD pools.": "Pasang Ceph di tab Status untuk mengelola pool RBD.",
  "Install Ceph in the Status tab to create CephFS.": "Pasang Ceph di tab Status untuk membuat CephFS.",
  "Click 'Refresh Logs' to load CRUSH tree and cluster log.": "Klik 'Muat Ulang Log' untuk memuat pohon CRUSH dan log klaster.",
  "Click 'Refresh' to render FRR configuration.": "Klik 'Muat Ulang' untuk menampilkan konfigurasi FRR.",
  "No VNets with BGP ASN or EVPN peers configured. Add them under VNets & Subnets.": "Belum ada VNet dengan BGP ASN atau EVPN peer. Tambahkan di VNets & Subnets.",
  "VNet Rules": "Aturan VNet",
  "VNet Firewall": "Firewall VNet",
  "Sync": "Sinkron",
  "Sync Realm": "Sinkron Realm",
  "Register Security Key": "Daftarkan Kunci Keamanan",
  "Sign in with Security Key": "Masuk dengan Kunci Keamanan",
  "Security Key": "Kunci Keamanan",
  "User name": "Nama pengguna",
  "Save User name": "Simpan nama pengguna",
  "Cero VE Login": "Login Cero VE",
  "Add PBS Job": "Tambah Job PBS",
  "Add ESXi Source": "Tambah Sumber ESXi",
  "Browse VMs": "Lihat VM",
  "Import VM": "Impor VM",
  "Apply FRR": "Terapkan FRR",
  "Reweight": "Ubah Bobot",
  "Destroy": "Hapus",
  "+ Add Share": "+ Tambah Share",
  "+ Backports (DEB822)": "+ Backports (DEB822)",
  "+ Create RAID": "+ Buat RAID",
  "+ Security (DEB822)": "+ Keamanan (DEB822)",
  "+ SMB User": "+ Pengguna SMB",
  "+ Updates (DEB822)": "+ Pembaruan (DEB822)",
  "/etc/hosts (blank = unchanged)": "/etc/hosts (kosong = tidak berubah)",
  "Access & Security Audit Log": "Log Audit Akses & Keamanan",
  "Access Key": "Kunci Akses",
  "Acknowledge / Clear": "Konfirmasi / Bersihkan",
  "ACME / Let's Encrypt Automatic TLS (HTTP-01 & DNS-01 Wildcard)": "TLS Otomatis ACME / Let's Encrypt (HTTP-01 & Wildcard DNS-01)",
  "Active": "Aktif",
  "Active mdev UUID": "UUID mdev Aktif",
  "Add HA Resource": "Tambah Sumber Daya HA",
  "Add Mount Point / GPU": "Tambah Mount Point / GPU",
  "Add Network (netN)": "Tambah Jaringan (netN)",
  "Add Peer Node": "Tambah Node Peer",
  "Add Permission": "Tambah Izin",
  "Add Repository": "Tambah Repositori",
  "Add Schedule": "Tambah Jadwal",
  "AES-256 Encryption Passphrase": "Frasa Sandi Enkripsi AES-256",
  "Affinity Kind": "Jenis Afinitas",
  "Alias Name": "Nama Alias",
  "All": "Semua",
  "All Backups (Restore / File-Level Restore / Encrypt / Remote Sync)": "Semua Cadangan (Pulihkan / Pulihkan Berkas / Enkripsi / Sinkron Jarak Jauh)",
  "Alloc": "Alokasi",
  "Allocated Volume Pool": "Pool Volume Teralokasi",
  "Apply CD/DVD": "Terapkan CD/DVD",
  "Apply Configuration (ifreload)": "Terapkan Konfigurasi (ifreload)",
  "APT Line (deb ...)": "Baris APT (deb ...)",
  "APT Package Updates": "Pembaruan Paket APT",
  "Array / Pool": "Array / Pool",
  "Array / Pool Name": "Nama Array / Pool",
  "Attach Disk": "Pasang Disk",
  "Attach NIC": "Pasang NIC",
  "Autostart": "Mulai Otomatis",
  "Balloon Min (MiB)": "Balloon Min (MiB)",
  "Base DN / Client": "Base DN / Klien",
  "Base DN / Client ID": "Base DN / Client ID",
  "Bind DN (opt.)": "Bind DN (ops.)",
  "Bind Password (opt.)": "Kata Sandi Bind (ops.)",
  "Block Device": "Perangkat Blok",
  "Body Template (opt.)": "Templat Isi (ops.)",
  "Bridge / VLAN": "Bridge / VLAN",
  "Bucket / Remote Path": "Bucket / Jalur Jarak Jauh",
  "Bulk Action Progress": "Progres Aksi Massal",
  "Bulk Guest Actions (VMs & Containers)": "Aksi Guest Massal (VM & Container)",
  "CA Cert Path (opt., LDAP TLS)": "Jalur Sertifikat CA (ops., LDAP TLS)",
  "CA Cert Path (opt., PBS TLS)": "Jalur Sertifikat CA (ops., PBS TLS)",
  "CA Cert Path (opt., pins TLS)": "Jalur Sertifikat CA (ops., pin TLS)",
  "Capacity": "Kapasitas",
  "Ceph CRUSH Tree & Cluster Logs": "Pohon CRUSH & Log Klaster Ceph",
  "Ceph Distributed Storage (MON / MGR / OSD / RBD / CephFS)": "Penyimpanan Terdistribusi Ceph (MON / MGR / OSD / RBD / CephFS)",
  "Ceph Monitors & Managers (MON / MGR)": "Monitor & Manajer Ceph (MON / MGR)",
  "Ceph Object Gateway (RGW / S3)": "Gateway Objek Ceph (RGW / S3)",
  "Ceph OSDs (Object Storage Daemons)": "OSD Ceph (Daemon Penyimpanan Objek)",
  "Ceph RBD Pools": "Pool RBD Ceph",
  "CephFS / Metadata Servers (MDS)": "CephFS / Server Metadata (MDS)",
  "Cero VE Help": "Bantuan Cero VE",
  "Certificate Chain (PEM)": "Rantai Sertifikat (PEM)",
  "Challenge": "Tantangan",
  "Checksum": "Checksum",
  "Class": "Kelas",
  "Clone Guest": "Klon Guest",
  "Clone Mode": "Mode Klon",
  "Cloud-Init Configuration (NoCloud ISO)": "Konfigurasi Cloud-Init (NoCloud ISO)",
  "Cluster Join Token": "Token Gabung Klaster",
  "Cluster Mesh": "Mesh Klaster",
  "Command": "Perintah",
  "Components": "Komponen",
  "Configuration Preview": "Pratinjau Konfigurasi",
  "Configure": "Konfigurasi",
  "Configured VNets": "VNet Terkonfigurasi",
  "Confirm Second Factor": "Konfirmasi Faktor Kedua",
  "Console Mode": "Mode Konsol",
  "Console Viewer": "Penampil Konsol",
  "Container Backups": "Cadangan Container",
  "Container Network": "Jaringan Container",
  "Container Options": "Opsi Container",
  "Container Resources": "Sumber Daya Container",
  "Container Snapshots": "Snapshot Container",
  "Convert & Attach": "Konversi & Pasang",
  "Copy Join Info": "Salin Info Gabung",
  "CPU Flags (comma)": "Flag CPU (koma)",
  "CPU Units (Weight)": "Unit CPU (Bobot)",
  "Create RAID": "Buat RAID",
  "Create Share": "Buat Share",
  "Create Volume MP": "Buat Volume MP",
  "Create ZFS Pool Name": "Nama Pool ZFS Baru",
  "Create: LXC Container": "Buat: Container LXC",
  "Create: Virtual Machine": "Buat: Mesin Virtual",
  "CT Disk Size (GiB, optional)": "Ukuran Disk CT (GiB, opsional)",
  "CT ID (blank = auto)": "ID CT (kosong = otomatis)",
  "CT Names (comma)": "Nama CT (koma)",
  "CT Path": "Jalur CT",
  "CT Summary": "Ringkasan CT",
  "Custom CPU Models (QEMU / KVM)": "Model CPU Kustom (QEMU / KVM)",
  "Custom Snippet (cicustom)": "Cuplikan Kustom (cicustom)",
  "Custom User-Data YAML Snippet (opt.)": "Cuplikan YAML User-Data Kustom (ops.)",
  "Dark": "Gelap",
  "Day (24h)": "Harian (24j)",
  "Delay (s)": "Jeda (dtk)",
  "Dest": "Tujuan",
  "Dest IP/CIDR (opt.)": "IP/CIDR Tujuan (ops.)",
  "Dest Port(s)": "Port Tujuan",
  "Detail / SMART": "Detail / SMART",
  "Details": "Detail",
  "Detected ZFS Pools (zpool list)": "Pool ZFS Terdeteksi (zpool list)",
  "Device / Path": "Perangkat / Jalur",
  "Device ID (BDF, vid:pid, or /abs/path)": "ID Perangkat (BDF, vid:pid, atau /jalur/abs)",
  "Device ID (BDF, vid:pid, or /path)": "ID Perangkat (BDF, vid:pid, atau /jalur)",
  "Device Passthrough": "Passthrough Perangkat",
  "Devices": "Perangkat",
  "Devices (comma)": "Perangkat (koma)",
  "Devices (comma, min 2)": "Perangkat (koma, min 2)",
  "Directory / Mounted Disk": "Direktori / Disk Terpasang",
  "Discover & Login": "Temukan & Masuk",
  "Disk detail": "Detail Disk",
  "Disk TRIM/Discard": "TRIM/Discard Disk",
  "Disks, S.M.A.R.T & RAID Storage": "Disk, S.M.A.R.T & Penyimpanan RAID",
  "DNS & Hostname Settings": "Pengaturan DNS & Hostname",
  "DNS API Token / Creds": "Token API / Kredensial DNS",
  "DNS Provider (DNS-01)": "Penyedia DNS (DNS-01)",
  "DNS Search Domain": "Domain Pencarian DNS",
  "DNS Servers": "Server DNS",
  "DNS Servers (blank = unchanged)": "Server DNS (kosong = tidak berubah)",
  "DNS Servers (comma-separated)": "Server DNS (pisahkan koma)",
  "DNS Servers (optional)": "Server DNS (opsional)",
  "Domain (FQDN / *.domain)": "Domain (FQDN / *.domain)",
  "Download Log": "Unduh Log",
  "Edit / Password": "Edit / Kata Sandi",
  "Edit Firewall Rule": "Edit Aturan Firewall",
  "Edit Setting": "Edit Pengaturan",
  "Edit System": "Edit Sistem",
  "Edit User": "Edit Pengguna",
  "Email": "Surel",
  "Endpoint URL (S3 opt.)": "URL Endpoint (S3 ops.)",
  "Endpoint URL / Host:Port": "URL Endpoint / Host:Port",
  "Environment (KEY=VAL, comma)": "Lingkungan (KUNCI=NILAI, koma)",
  "ESXi Import Sources (VMware .vmx / .vmdk & vSphere SOAP)": "Sumber Impor ESXi (VMware .vmx / .vmdk & vSphere SOAP)",
  "Expire Date (opt.)": "Tanggal Kedaluwarsa (ops.)",
  "Export Server": "Server Ekspor",
  "External Authentication Realms (LDAP / Active Directory / OIDC)": "Realm Autentikasi Eksternal (LDAP / Active Directory / OIDC)",
  "Extra Disk Size (GiB)": "Ukuran Disk Tambahan (GiB)",
  "Extra NICs (comma)": "NIC Tambahan (koma)",
  "File": "Berkas",
  "File Path inside Archive": "Jalur Berkas di dalam Arsip",
  "Filename (opt.)": "Nama Berkas (ops.)",
  "Filter by Name, ID, or Tag": "Filter berdasarkan Nama, ID, atau Tag",
  "Firewall Aliases (IP / CIDR / IPv6)": "Alias Firewall (IP / CIDR / IPv6)",
  "Firewall Log (kernel / nftables)": "Log Firewall (kernel / nftables)",
  "Flags": "Flag",
  "FRR / BGP / EVPN Controllers": "Pengendali FRR / BGP / EVPN",
  "Global 2FA Policy & Security Audit Trail": "Kebijakan 2FA Global & Jejak Audit Keamanan",
  "Gotify App Token": "Token Aplikasi Gotify",
  "Gotify Server URL": "URL Server Gotify",
  "Group": "Grup",
  "Guest Agent": "Agen Guest",
  "Guest OS": "OS Guest",
  "Guest OS Type": "Jenis OS Guest",
  "HA Group": "Grup HA",
  "HA Groups (Node Priority, NoFailback & Affinity)": "Grup HA (Prioritas Node, NoFailback & Afinitas)",
  "HA Hardware / Softdog Watchdog": "Watchdog Perangkat Keras / Softdog HA",
  "HA Node Maintenance Mode": "Mode Pemeliharaan Node HA",
  "Hash Policy": "Kebijakan Hash",
  "Headline": "Ringkasan",
  "Health": "Kesehatan",
  "High Availability Resources (VM & LXC CT + Cross-Node Failover)": "Sumber Daya High Availability (VM & LXC CT + Failover Lintas Node)",
  "Host / IP": "Host / IP",
  "Host Bridges, VLANs & Bonds": "Bridge, VLAN & Bond Host",
  "Host PCIe / GPU Devices (VFIO Passthrough)": "Perangkat PCIe / GPU Host (VFIO Passthrough)",
  "Host Time, DNS & Hosts": "Waktu Host, DNS & Hosts",
  "Host USB Add": "Tambah USB Host",
  "Hotplug Disk (+GiB, opt.)": "Hotplug Disk (+GiB, ops.)",
  "Hotplug NIC Bridge (opt.)": "Hotplug Bridge NIC (ops.)",
  "Idle Timeout:": "Batas Waktu Diam:",
  "Import & Mount": "Impor & Pasang",
  "In": "Masuk",
  "Increment (+GiB)": "Penambahan (+GiB)",
  "Init Corosync": "Inisialisasi Corosync",
  "Init GPT": "Inisialisasi GPT",
  "Install": "Pasang",
  "Interval (h)": "Interval (jam)",
  "IOPS Limit (0=unlim)": "Batas IOPS (0=tak terbatas)",
  "IP Address": "Alamat IP",
  "iSCSI SAN Initiator (open-iscsi)": "Inisiator SAN iSCSI (open-iscsi)",
  "ISO image": "Citra ISO",
  "Isolation / Encap": "Isolasi / Enkapsulasi",
  "Job Kind": "Jenis Job",
  "Join Cluster": "Gabung Klaster",
  "Join Token (opt.)": "Token Gabung (ops.)",
  "Keep Daily": "Simpan Harian",
  "Keep Monthly": "Simpan Bulanan",
  "Keep Weekly": "Simpan Mingguan",
  "Keyboard Layout": "Tata Letak Papan Ketik",
  "Label": "Label",
  "LACP Rate": "Laju LACP",
  "Language": "Bahasa",
  "Language:": "Bahasa:",
  "Last Run": "Eksekusi Terakhir",
  "Last Status": "Status Terakhir",
  "Level": "Tingkat",
  "List File Name": "Nama Berkas Daftar",
  "Live / Hour": "Aktif / Jam",
  "Live RAM (MiB Balloon)": "RAM Langsung (Balloon MiB)",
  "Live vCPU Cores": "Core vCPU Langsung",
  "Local Datastore": "Datastore Lokal",
  "Local Datastore Path (opt., NFS/SMB mount)": "Jalur Datastore Lokal (ops., mount NFS/SMB)",
  "Log Message": "Pesan Log",
  "Login": "Masuk",
  "LVM-Thin Storage Pools": "Pool Penyimpanan LVM-Thin",
  "Mail From": "Pengirim Surel",
  "Mail To (Recipient)": "Penerima Surel",
  "Maintenance Status": "Status Pemeliharaan",
  "Match Field": "Kolom Pencocokan",
  "Match Field / Keyword": "Kolom / Kata Kunci",
  "Matcher Name": "Nama Matcher",
  "Max Relocate": "Maks Relokasi",
  "Max Restart / Relocate": "Maks Mulai Ulang / Relokasi",
  "Max Workers": "Maks Worker",
  "Member Usernames (comma)": "Nama Pengguna Anggota (koma)",
  "Metric Prefix": "Awalan Metrik",
  "Metric Server (Prometheus + InfluxDB v2 / Graphite Export)": "Server Metrik (Prometheus + InfluxDB v2 / Ekspor Graphite)",
  "Migrate Guest": "Migrasi Guest",
  "Migration Mode": "Mode Migrasi",
  "Migration Network (CIDR)": "Jaringan Migrasi (CIDR)",
  "Minimum Memory (Ballooning, 0 = fixed)": "Memori Minimum (Ballooning, 0 = tetap)",
  "Model ID": "ID Model",
  "Monitor Command": "Perintah Monitor",
  "Month (30d)": "Bulanan (30h)",
  "Mount FS": "Pasang FS",
  "Mounted Storage Pools": "Pool Penyimpanan Terpasang",
  "Multi-Rule Specs (opt., e.g. tcp:80,443; udp:443)": "Spesifikasi Multi-Aturan (ops., mis. tcp:80,443; udp:443)",
  "Name / Hostname": "Nama / Hostname",
  "Namespace (opt.)": "Namespace (ops.)",
  "NAS / SMB Shares (Samba)": "Share NAS / SMB (Samba)",
  "Nesting (Docker)": "Nesting (Docker)",
  "net0 Rate (MB/s)": "Laju net0 (MB/dtk)",
  "net0 VLAN (0=none)": "VLAN net0 (0=tanpa)",
  "Network Interfaces & Linux Bridges": "Antarmuka Jaringan & Bridge Linux",
  "Network Mode (net0)": "Mode Jaringan (net0)",
  "New Password (leave blank to keep)": "Kata Sandi Baru (kosongkan untuk tetap)",
  "Next-ID Max": "Next-ID Maks",
  "Next-ID Min": "Next-ID Min",
  "NIC Model": "Model NIC",
  "NIC VLAN (opt.)": "VLAN NIC (ops.)",
  "Node / Target": "Node / Target",
  "Node Task History (Click row to inspect UPID log)": "Riwayat Tugas Node (klik baris untuk melihat log UPID)",
  "Node TLS Certificates": "Sertifikat TLS Node",
  "Nodes (node[:prio], comma)": "Node (node[:prio], koma)",
  "Nodes / Priorities": "Node / Prioritas",
  "Notification Matchers (PVE 9 Routing Rules)": "Matcher Notifikasi (Aturan Rute PVE 9)",
  "Notifications (Webhook / Gotify / SMTP Email)": "Notifikasi (Webhook / Gotify / Surel SMTP)",
  "Object Path": "Jalur Objek",
  "Object-Level ACLs (Path Permissions)": "ACL Tingkat Objek (Izin Jalur)",
  "OCI Image Reference (docker.io / ghcr.io)": "Referensi Citra OCI (docker.io / ghcr.io)",
  "OIDC Secret (opt.)": "Rahasia OIDC (ops.)",
  "OS Type": "Jenis OS",
  "Out": "Keluar",
  "Output": "Keluaran",
  "Override Network Bridge (optional)": "Timpa Bridge Jaringan (opsional)",
  "Owner Node": "Node Pemilik",
  "Parent BDF": "BDF Induk",
  "Password (SMB opt.)": "Kata Sandi (SMB ops.)",
  "Password:": "Kata Sandi:",
  "PBS Datastore & Namespace Browser": "Penjelajah Datastore & Namespace PBS",
  "PBS Jobs (Verify / Prune / GC / Sync)": "Job PBS (Verifikasi / Pangkas / GC / Sinkron)",
  "PCI Mapping Add": "Tambah Pemetaan PCI",
  "Peer / Primary Endpoint": "Endpoint Peer / Utama",
  "Peer / Primary Name": "Nama Peer / Utama",
  "Peer Endpoint": "Endpoint Peer",
  "Peer Node Name": "Nama Node Peer",
  "Peers / Parent Bridge": "Peer / Bridge Induk",
  "Physical Disks & Import": "Disk Fisik & Impor",
  "Please enter one of your single-use recovery keys": "Masukkan salah satu kunci pemulihan sekali pakai Anda",
  "Please enter your TOTP verification code": "Masukkan kode verifikasi TOTP Anda",
  "Pool / Comp / Mode": "Pool / Komp / Mode",
  "Pop-out noVNC": "Buka noVNC Terpisah",
  "Portal (IP:Port)": "Portal (IP:Port)",
  "Ports (opt.)": "Port (ops.)",
  "Preferred Console": "Konsol Pilihan",
  "Prune Job (Manual / Dry-Run)": "Job Pemangkasan (Manual / Simulasi)",
  "PVE 9 HA Affinity Rules (CRS Load-Aware Failover)": "Aturan Afinitas HA PVE 9 (Failover Berbasis Beban CRS)",
  "PVE 9 Hardware Resource Mappings (PCI / USB / Dir)": "Pemetaan Sumber Daya Perangkat Keras PVE 9 (PCI / USB / Dir)",
  "RAID Arrays (mdadm / Btrfs / ZFS)": "Array RAID (mdadm / Btrfs / ZFS)",
  "Rate": "Laju",
  "Raw Device": "Perangkat Mentah",
  "RBAC Roles & Privileges (Proxmox VE Compatible)": "Peran & Hak Akses RBAC (Kompatibel Proxmox VE)",
  "Realm Name": "Nama Realm",
  "Realm:": "Realm:",
  "Reboot Node": "Mulai Ulang Node",
  "Reconnect": "Sambungkan Ulang",
  "Recovery Key": "Kunci Pemulihan",
  "Refresh (apt-get update)": "Muat Ulang (apt-get update)",
  "Remote Action": "Aksi Jarak Jauh",
  "Remote Backup Target (S3 / rclone / SSH / PBS) & AES-256 Encryption": "Target Cadangan Jarak Jauh (S3 / rclone / SSH / PBS) & Enkripsi AES-256",
  "Remote Kind": "Jenis Jarak Jauh",
  "Repository": "Repositori",
  "Repository (opt., uses Remote Target)": "Repositori (ops., memakai Target Jarak Jauh)",
  "Resize": "Ubah Ukuran",
  "Resource Mappings (PCI / USB / Directory)": "Pemetaan Sumber Daya (PCI / USB / Direktori)",
  "Resource Pool (opt.)": "Pool Sumber Daya (ops.)",
  "Resource Pools (Visible in Pool View)": "Pool Sumber Daya (Tampil di Tampilan Pool)",
  "Resources (comma, min 2)": "Sumber Daya (koma, min 2)",
  "Restore Now": "Pulihkan Sekarang",
  "Restore: VM / Container Backup": "Pulihkan: Cadangan VM / Container",
  "Restricted": "Terbatas",
  "Retention (GFS)": "Retensi (GFS)",
  "Root Password": "Kata Sandi Root",
  "Rootfs / Volume": "Rootfs / Volume",
  "Rule": "Aturan",
  "Rule Name": "Nama Aturan",
  "Run Bulk Action": "Jalankan Aksi Massal",
  "Run Now": "Jalankan Sekarang",
  "Save CT Options": "Simpan Opsi CT",
  "Save Host Policy": "Simpan Kebijakan Host",
  "Save Metric Server": "Simpan Server Metrik",
  "Save Model": "Simpan Model",
  "Save Notes": "Simpan Catatan",
  "Save SMB User": "Simpan Pengguna SMB",
  "Save Snippet": "Simpan Cuplikan",
  "Save Source": "Simpan Sumber",
  "Save User": "Simpan Pengguna",
  "Save VM Options": "Simpan Opsi VM",
  "Scan & Import RAID": "Pindai & Impor RAID",
  "Schedule": "Jadwal",
  "Scheduled Backup Jobs (VM & CT)": "Job Cadangan Terjadwal (VM & CT)",
  "SDN IPAM (Live DHCP Leases & Guest IP Allocations)": "SDN IPAM (Lease DHCP Aktif & Alokasi IP Guest)",
  "SDN VNets & Subnets": "VNet & Subnet SDN",
  "SDN Zone Drivers (Persistent Network Fabrics)": "Driver Zona SDN (Fabric Jaringan Persisten)",
  "Sec Group": "Grup Keamanan",
  "Second login factor required": "Faktor login kedua diperlukan",
  "Secret Key": "Kunci Rahasia",
  "Section": "Bagian",
  "Security Group": "Grup Keamanan",
  "Security Group (opt.)": "Grup Keamanan (ops.)",
  "Security Groups (Multi-Rule Profiles)": "Grup Keamanan (Profil Multi-Aturan)",
  "Selection Mode": "Mode Pemilihan",
  "Send": "Kirim",
  "Server / Issuer URL": "URL Server / Penerbit",
  "Severity": "Tingkat Keparahan",
  "Severity (opt.)": "Tingkat Keparahan (ops.)",
  "Share via SMB": "Bagikan lewat SMB",
  "Shutdown Node": "Matikan Node",
  "Sign Count": "Jumlah Tanda Tangan",
  "Simulate": "Simulasikan",
  "Size (GiB)": "Ukuran (GiB)",
  "Size / Used": "Ukuran / Terpakai",
  "Sleep Now": "Tidurkan Sekarang",
  "SMB Username": "Nama Pengguna SMB",
  "SMB Users (Windows / Mac Authentication)": "Pengguna SMB (Autentikasi Windows / Mac)",
  "SMTP Password": "Kata Sandi SMTP",
  "SMTP User": "Pengguna SMTP",
  "Snapshot Entry": "Entri Snapshot",
  "Snapshot Hierarchy Tree": "Pohon Hirarki Snapshot",
  "Snapshot Name": "Nama Snapshot",
  "Source Disk Path (.vmdk / .vdi / .vhdx / .raw / .img)": "Jalur Disk Sumber (.vmdk / .vdi / .vhdx / .raw / .img)",
  "Source IP (opt.)": "IP Sumber (ops.)",
  "Source IP / Alias (opt.)": "IP / Alias Sumber (ops.)",
  "Source Port": "Port Sumber",
  "Source Port(s) (opt.)": "Port Sumber (ops.)",
  "Source Remote (for sync)": "Remote Sumber (untuk sinkron)",
  "SR-IOV Virtual Functions & vGPU (mdev)": "Fungsi Virtual SR-IOV & vGPU (mdev)",
  "SSH Public Key": "Kunci Publik SSH",
  "SSH Public Key (optional)": "Kunci Publik SSH (opsional)",
  "Stage Changes": "Siapkan Perubahan",
  "Start Date": "Tanggal Mulai",
  "Start Time": "Waktu Mulai",
  "Start/Shutdown Order": "Urutan Mulai/Matikan",
  "Startup Delay (s)": "Jeda Mulai (dtk)",
  "Startup order": "Urutan Mulai",
  "State": "Kondisi",
  "State / Action": "Kondisi / Aksi",
  "Stop Task": "Hentikan Tugas",
  "Storage Pools (Dir / NFS / SMB / ZFS / LVM-Thin / Ceph RBD / CephFS)": "Pool Penyimpanan (Dir / NFS / SMB / ZFS / LVM-Thin / Ceph RBD / CephFS)",
  "Storage Summary": "Ringkasan Penyimpanan",
  "Subject Template (opt.)": "Templat Subjek (ops.)",
  "Subnet Gateway CIDR": "CIDR Gateway Subnet",
  "Sync Configs": "Sinkron Konfigurasi",
  "System": "Sistem",
  "System Log (journalctl)": "Log Sistem (journalctl)",
  "Take ZFS Snapshot": "Ambil Snapshot ZFS",
  "Target / Export": "Target / Ekspor",
  "Target Cluster Peer": "Peer Klaster Tujuan",
  "Target CT (opt.)": "CT Tujuan (ops.)",
  "Target Disk": "Disk Tujuan",
  "Target ID (blank = auto)": "ID Tujuan (kosong = otomatis)",
  "Target IQN (optional, auto-discovers)": "IQN Tujuan (opsional, deteksi otomatis)",
  "Target Name / Hostname (optional)": "Nama / Hostname Tujuan (opsional)",
  "Target Node": "Node Tujuan",
  "Target Pool": "Pool Tujuan",
  "Target Storage": "Penyimpanan Tujuan",
  "Target Storage Pool (stop CT first)": "Pool Penyimpanan Tujuan (hentikan CT dulu)",
  "Target VM (opt.)": "VM Tujuan (ops.)",
  "Target VM/CT ID (optional)": "ID VM/CT Tujuan (opsional)",
  "Task History (Click row to inspect UPID log)": "Riwayat Tugas (klik baris untuk melihat log UPID)",
  "Task Viewer": "Penampil Tugas",
  "Template": "Templat",
  "Template URL": "URL Templat",
  "Test": "Uji",
  "Test Gotify": "Uji Gotify",
  "Test SMTP": "Uji SMTP",
  "Test Webhook": "Uji Webhook",
  "Theme": "Tema",
  "Timezone (blank = unchanged)": "Zona Waktu (kosong = tidak berubah)",
  "Toggle": "Ubah Status",
  "Toggle All": "Ubah Semua",
  "TOTP App": "Aplikasi TOTP",
  "Transport": "Transpor",
  "TTY Count": "Jumlah TTY",
  "Two-Factor Authentication (TOTP / Authenticator App)": "Autentikasi Dua Faktor (TOTP / Aplikasi Autentikator)",
  "Type / State": "Jenis / Kondisi",
  "UI Language": "Bahasa UI",
  "Update": "Perbarui",
  "Upload Backup": "Unggah Cadangan",
  "Upload Backup (.tar.zst / .vma.zst / .vma / .enc - Proxmox VM & LXC + Cero VE)": "Unggah Cadangan (.tar.zst / .vma.zst / .vma / .enc - Proxmox VM & LXC + Cero VE)",
  "Upload CT Template (.tar.xz / .tar.gz / .tar.zst)": "Unggah Templat CT (.tar.xz / .tar.gz / .tar.zst)",
  "Upload Custom Certificate (PEM)": "Unggah Sertifikat Kustom (PEM)",
  "Upload ISO": "Unggah ISO",
  "USB Mapping Add": "Tambah Pemetaan USB",
  "USB Passthrough (vid:pid)": "Passthrough USB (vid:pid)",
  "Use tablet": "Gunakan tablet",
  "User / Group": "Pengguna / Grup",
  "User name:": "Pengguna:",
  "Username (SMB opt.)": "Nama Pengguna (SMB ops.)",
  "Users (RBAC + Argon2id + 2FA TOTP)": "Pengguna (RBAC + Argon2id + 2FA TOTP)",
  "Valid Users (if Private)": "Pengguna Sah (jika Privat)",
  "VFs (Current / Total)": "VF (Saat Ini / Total)",
  "VG / Pool Name": "Nama VG / Pool",
  "View": "Lihat",
  "VirtIO-FS Host Paths": "Jalur Host VirtIO-FS",
  "VM Backups (Live QMP Fleecing / Suspend / Stop)": "Cadangan VM (QMP Fleecing Aktif / Suspend / Henti)",
  "VM Console": "Konsol VM",
  "VM Disks": "Disk VM",
  "VM ID (blank = auto)": "ID VM (kosong = otomatis)",
  "VM IDs (comma)": "ID VM (koma)",
  "VM Options": "Opsi VM",
  "VM Summary": "Ringkasan VM",
  "VNet Name": "Nama VNet",
  "WebAuthn / FIDO2 Hardware Keys": "Kunci Perangkat Keras WebAuthn / FIDO2",
  "Webhook URL (Slack / Discord / ntfy / Generic JSON)": "URL Webhook (Slack / Discord / ntfy / JSON Generik)",
  "Week (7d)": "Mingguan (7h)",
  "Wipe": "Hapus Total",
  "Year (365d)": "Tahunan (365h)",
  "ZFS Dataset": "Dataset ZFS",
  "ZFS Snapshots": "Snapshot ZFS",
  "Zone": "Zona",
};

export function applyDomI18n(root = document) {
  if (state.uiLang !== "id") return;
  const targets = root.querySelectorAll("h2, h3, th, button, label, summary, .ctx-item, .ctx-item span, .gauge-title, .sub-tab, .dock-tab, .status-tag, [data-i18n]");
  targets.forEach((el) => {
    if (el.closest("code, pre, .shell-box, td")) return;
    if (el.children.length > 0) {
      el.childNodes.forEach((n) => {
        if (n.nodeType === 3) {
          const raw = n.nodeValue.trim();
          const t = raw.replace(/\s*[▲▼]$/, "");
          if (t && I18N_ID[t]) n.nodeValue = n.nodeValue.replace(t, I18N_ID[t]);
        }
      });
      return;
    }
    const txt = (el.textContent || "").trim();
    if (txt && I18N_ID[txt]) el.textContent = I18N_ID[txt];
  });
  root.querySelectorAll("td[colspan], p.helper-text").forEach((el) => {
    if (el.children.length > 0) return;
    const txt = (el.textContent || "").trim();
    if (txt && I18N_ID[txt]) el.textContent = I18N_ID[txt];
  });
  root.querySelectorAll("input[placeholder], textarea[placeholder], [title], [aria-label]").forEach((el) => {
    if (el.closest("code, pre, .shell-box")) return;
    const ph = el.getAttribute("placeholder");
    if (ph && I18N_ID[ph.trim()]) el.setAttribute("placeholder", I18N_ID[ph.trim()]);
    const ti = el.getAttribute("title");
    if (ti && I18N_ID[ti.trim()]) el.setAttribute("title", I18N_ID[ti.trim()]);
    const al = el.getAttribute("aria-label");
    if (al && I18N_ID[al.trim()]) el.setAttribute("aria-label", I18N_ID[al.trim()]);
  });
  const mh = document.getElementById("main-heading");
  if (mh) {
    const parts = (mh.textContent || "").split(" - ");
    if (parts.length === 2 && I18N_ID[parts[1].trim()]) {
      mh.textContent = `${parts[0]} - ${I18N_ID[parts[1].trim()]}`;
    }
  }
}

export function applyHiddenCols(table, key) {
  const hidden = state.hiddenCols?.[key] || [];
  const rows = table.querySelectorAll("tr");
  rows.forEach((tr) => {
    const cells = tr.children;
    if (cells.length === 1 && cells[0].colSpan > 1) return;
    for (let i = 0; i < cells.length; i++) {
      cells[i].classList.toggle("col-hidden", hidden.includes(i));
    }
  });
}

export function enhanceDataTables(root) {
  if (!root) return;
  const skipLabels = new Set(["", "action", "actions", "on", "order", "configure", "aksi"]);
  const tables = root.querySelectorAll(".table-wrap > table:not(.kv-table):not([data-no-enhance])");
  tables.forEach((table, tIdx) => {
    const ths = [...table.querySelectorAll(":scope > thead > tr:first-child > th")];
    const tbody = table.querySelector(":scope > tbody");
    if (ths.length < 2 || !tbody) return;
    const panel = table.closest("section.panel");
    const hSlug = (panel?.querySelector(".panel-head h2")?.textContent || `t${tIdx}`)
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36);
    const tblKey = table.dataset.tblKey || `${state.scopeType}:${state.tab}:${hSlug}:${tIdx}`;
    table.dataset.tblKey = tblKey;
    if (!tbody.id) tbody.id = `auto-tb-${tblKey.replace(/[^a-z0-9_-]/gi, "_")}`;

    ths.forEach((th, idx) => {
      const label = (th.textContent || "").trim().toLowerCase();
      const hasSort = th.hasAttribute("data-sort-table") || th.hasAttribute("data-sort-tbody");
      if (!hasSort && !skipLabels.has(label) && !th.querySelector("input,button,select")) {
        th.classList.add("sortable-th");
        th.dataset.sortTbody = tbody.id;
        th.dataset.sortColIdx = String(idx);
        if (!th.hasAttribute("tabindex")) th.setAttribute("tabindex", "0");
        if (!th.hasAttribute("aria-sort")) th.setAttribute("aria-sort", "none");
      }
      const savedW = state.colWidths?.[tblKey]?.[idx];
      if (savedW && savedW >= 56) {
        th.style.width = `${savedW}px`;
        th.style.minWidth = `${savedW}px`;
      }
      if (!th.querySelector(".col-resizer")) {
        const handle = document.createElement("span");
        handle.className = "col-resizer";
        handle.setAttribute("aria-hidden", "true");
        handle.addEventListener("pointerdown", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const startX = ev.clientX;
          const startW = th.getBoundingClientRect().width;
          let lastW = Math.round(startW);
          const onMove = (mv) => {
            lastW = Math.max(56, Math.round(startW + (mv.clientX - startX)));
            th.style.width = `${lastW}px`;
            th.style.minWidth = `${lastW}px`;
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            state.colWidths[tblKey] = { ...(state.colWidths[tblKey] || {}), [idx]: lastW };
            saveUiPref("cero-col-widths", state.colWidths);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        });
        handle.addEventListener("click", (ev) => ev.stopPropagation());
        th.appendChild(handle);
      }
    });

    if (ths.length >= 4 && panel) {
      let head = panel.querySelector(".panel-head");
      let actions = head?.querySelector(".action-row");
      if (head && !actions) {
        actions = document.createElement("div");
        actions.className = "action-row";
        head.appendChild(actions);
      }
      const existingFilter = panel.querySelector(`[data-table-filter="${tbody.id}"], #dc-search-input, #task-filter-status, #pbs-ns-filter`);
      if (actions && !existingFilter) {
        const inp = document.createElement("input");
        inp.type = "search";
        inp.className = "auto-tbl-filter";
        inp.dataset.tableFilter = tbody.id;
        inp.placeholder = "Filter rows...";
        inp.setAttribute("aria-label", "Filter rows...");
        actions.prepend(inp);
      }
      if (actions && !panel.querySelector(`.col-picker-menu[data-col-for="${tblKey}"]`)) {
        const hidden = state.hiddenCols?.[tblKey] || [];
        const det = document.createElement("details");
        det.className = "btn-menu col-picker-menu";
        det.dataset.colFor = tblKey;
        const sum = document.createElement("summary");
        sum.className = "btn-secondary btn-xs";
        sum.textContent = "Columns";
        const pop = document.createElement("div");
        pop.className = "btn-menu-pop col-picker-list";
        ths.forEach((th, idx) => {
          const title = (th.textContent || "").trim();
          if (!title) return;
          const lbl = document.createElement("label");
          lbl.className = "check-row";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = !hidden.includes(idx);
          cb.addEventListener("change", () => {
            const cur = new Set(state.hiddenCols?.[tblKey] || []);
            if (cb.checked) cur.delete(idx);
            else if (ths.length - cur.size > 1) cur.add(idx);
            else { cb.checked = true; return; }
            state.hiddenCols[tblKey] = [...cur].sort((a, b) => a - b);
            saveUiPref("cero-hidden-cols", state.hiddenCols);
            applyHiddenCols(table, tblKey);
          });
          const sp = document.createElement("span");
          sp.textContent = title;
          lbl.appendChild(cb);
          lbl.appendChild(sp);
          pop.appendChild(lbl);
        });
        det.appendChild(sum);
        det.appendChild(pop);
        actions.appendChild(det);
      }
    }

    const filterInput = panel?.querySelector(`[data-table-filter="${tbody.id}"]`);
    const savedQ = state.tableFilters?.[tbody.id] || "";
    if (filterInput && savedQ) {
      filterInput.value = savedQ;
      const q = savedQ.trim().toLowerCase();
      tbody.querySelectorAll("tr").forEach((tr) => {
        if (tr.children.length === 1 && tr.children[0].colSpan > 1) return;
        tr.hidden = q ? !tr.textContent.toLowerCase().includes(q) : false;
      });
    }
    applyHiddenCols(table, tblKey);
  });
}

export function renderHelpContent(scopeType, tab) {
  const tips = {
    "dc:summary": "Ringkasan klaster, kapasitas CPU/RAM/Disk gabungan, dan daftar guest. Gunakan tombol Bulk Actions untuk start/stop/backup/migrate banyak guest sekaligus.",
    "dc:storage": "Kelola storage pool (dir/NFS/SMB/ZFS/LVM-Thin/Ceph). Pembuatan ZFS pool mendukung pilihan ashift, compression, dan checksum.",
    "dc:backup": "Jadwalkan backup GFS, simulasi retensi, jalankan Prune manual/dry-run, atau atur target remote (S3/rclone/SSH/PBS).",
    "dc:sdn": "Buat VNet (vxlan/simple/vlan/qinq), metadata opsional BGP ASN/EVPN peers, serta alokasi IP bebas berikutnya via IPAM.",
    "dc:notifications": "Atur Webhook/Gotify/SMTP, template subjek/isi ({title}, {message}), matcher routing, dan uji per-target atau per-matcher.",
    "dc:permissions": "Atur user, grup, API token, realm (LDAP/AD/OIDC), role RBAC, 2FA TOTP, dan ACL per-objek (termasuk /sdn/zones/localnetwork).",
    "node:summary": "Pantau CPU, Memory, Disk, Power Usage, serta grafik real-time per node.",
    "node:network": "Ubah interface/bridge/bond/VLAN secara bertahap. Perubahan aktif setelah menekan Apply Configuration (ifreload).",
    "node:updates": "Kelola repositori APT Debian/Cero VE, cek riwayat APT, changelog paket, dan jalankan pembaruan sistem.",
    "node:syslog": "Lihat log journalctl host. Auto-refresh menahan posisi scroll saat membaca log lama.",
    "storage:backups": "Pulihkan, cek konfigurasi, kunci proteksi, verifikasi integritas arsip (Verify), enkripsi AES-256, atau sinkronisasi ke remote.",
    "peernode:summary": "Kelola node cluster peer lewat proxy API terenkripsi. Edit DNS/Timezone, bridge jaringan, firewall, dan guest langsung dari panel ini.",
  };
  const key = `${scopeType}:${tab}`;
  const isId = state.uiLang === "id";
  const body = tips[key] || (isId
    ? `Konteks aktif: ${scopeType} / ${tab}. Pilih menu kiri untuk berpindah tab atau gunakan pencarian global di bar atas.`
    : `Active context: ${scopeType} / ${tab}. Use the left context navigation or top global search bar to navigate.`);
  return `<p style="margin:0 0 10px;"><strong>${esc(key)}</strong></p>
    <p class="helper-text" style="margin:0 0 12px;">${esc(body)}</p>
    <div class="table-wrap"><table><thead><tr><th>${isId ? "Pintasan / Aksi" : "Shortcut / Tip"}</th><th>${isId ? "Fungsi" : "Function"}</th></tr></thead><tbody>
      <tr><td><code>/</code></td><td>${isId ? "Fokus ke pencarian global VM/CT/node" : "Focus global VM/CT/node search bar"}</td></tr>
      <tr><td><code>f</code></td><td>${isId ? "Fokus ke filter tabel aktif" : "Focus active table filter input"}</td></tr>
      <tr><td><code>r</code></td><td>${isId ? "Muat ulang data dari node" : "Refresh data from host"}</td></tr>
      <tr><td><code>j / k</code></td><td>${isId ? "Pindah pilihan baris tabel atas / bawah" : "Move focused table row down / up"}</td></tr>
      <tr><td><code>Enter</code></td><td>${isId ? "Buka editor atau detail log pada baris aktif" : "Open row editor or task log on focused row"}</td></tr>
      <tr><td><code>?</code></td><td>${isId ? "Tampilkan dialog bantuan kontekstual ini" : "Open this contextual help dialog"}</td></tr>
      <tr><td><code>Ctrl + Alt + Del</code></td><td>${isId ? "Kirim kombo reboot ke konsol noVNC aktif" : "Send reboot combo to active noVNC console"}</td></tr>
      <tr><td><code>Esc</code></td><td>${isId ? "Tutup modal dialog atau menu aktif" : "Close active modal dialog or menu"}</td></tr>
      <tr><td><code>Double-click row</code></td><td>${isId ? "Edit cepat properti Hardware / Options VM & CT" : "Quick-edit VM & CT Hardware / Options rows"}</td></tr>
    </tbody></table></div>`;
}

export function renderTaskFilterBar() {
  const st = state.taskFilterStatus || "all";
  return `<div class="action-row">
    <select id="task-filter-status" aria-label="Filter task status" style="min-height:28px;padding:0 8px;width:auto;">
      <option value="all" ${st === "all" ? "selected" : ""}>All Status</option>
      <option value="running" ${st === "running" ? "selected" : ""}>Running</option>
      <option value="ok" ${st === "ok" ? "selected" : ""}>OK</option>
      <option value="error" ${st === "error" ? "selected" : ""}>Errors</option>
    </select>
    <input id="task-filter-query" type="search" value="${esc(state.taskFilterQuery || "")}" placeholder="Filter action, target, message..." aria-label="Filter tasks" style="min-height:28px;padding:0 8px;width:210px;" />
  </div>`;
}

export const FW_MACROS = [
  ["", "None (Manual)"],
  ["SSH", "SSH (22/tcp)"],
  ["HTTP", "HTTP (80/tcp)"],
  ["HTTPS", "HTTPS (443/tcp)"],
  ["HTTP_HTTPS", "HTTP+HTTPS (80,443)"],
  ["Ping", "Ping (ICMP/v6)"],
  ["DNS", "DNS (53/tcp+udp)"],
  ["CeroVE", "Cero VE (8006/tcp)"],
  ["SMB", "SMB (445/tcp)"],
  ["NFS", "NFS (2049/tcp)"],
  ["NTP", "NTP (123/udp)"],
  ["SMTP", "SMTP (25,465,587)"],
];

export function hydrateGuestRrd(targetHist, rows, cores) {
  if (!Array.isArray(rows) || rows.length < 2 || targetHist.cpu.length >= 4) return;
  const cpu = [], mem = [], net = [], io = [];
  const c = Math.max(1, cores || 1);
  for (let i = 1; i < rows.length; i += 1) {
    const p = rows[i - 1], n = rows[i];
    const dt = Math.max(1, (n.ts || 0) - (p.ts || 0));
    const dCpu = n.cpu_usage_usec >= p.cpu_usage_usec ? n.cpu_usage_usec - p.cpu_usage_usec : 0;
    const dNet = n.net_bytes >= p.net_bytes ? n.net_bytes - p.net_bytes : 0;
    const dIo = n.disk_io_bytes >= p.disk_io_bytes ? n.disk_io_bytes - p.disk_io_bytes : 0;
    cpu.push(Math.min(100, Number(((dCpu / (dt * 10000 * c)) * 1).toFixed(1))));
    mem.push(n.mem_total_bytes > 0 ? Math.min(100, Math.round((n.mem_used_bytes / n.mem_total_bytes) * 100)) : 0);
    net.push(Number(((dNet / dt) / 1024).toFixed(1)));
    io.push(Number(((dIo / dt) / 1024).toFixed(1)));
  }
  targetHist.cpu = cpu.slice(-40);
  targetHist.mem = mem.slice(-40);
  targetHist.net = net.slice(-40);
  targetHist.io = io.slice(-40);
  targetHist.cpuPct = targetHist.cpu[targetHist.cpu.length - 1] || 0;
}

export function computePruneSim(sim) {
  const real = (state.backups || []).filter((b) => !b.protected).map((b) => ({ name: b.name, ts: b.modified_at || Math.floor(Date.now() / 1000) }));
  const now = Math.floor(Date.now() / 1000);
  const items = real.length ? real : Array.from({ length: 14 }, (_, i) => ({ name: `sim-backup-day-${i}.tar.zst`, ts: now - i * 86400 }));
  const sorted = [...items].sort((a, b) => b.ts - a.ts);
  const keep = new Set();
  for (const b of sorted.slice(0, Math.max(0, sim.keep_last || 0))) keep.add(b.name);
  const days = new Set(), weeks = new Set(), months = new Set();
  for (const b of sorted) {
    const d = Math.floor(b.ts / 86400);
    if ((sim.keep_daily || 0) > 0 && days.size < sim.keep_daily && !days.has(d)) { days.add(d); keep.add(b.name); }
    const w = Math.floor((d + 3) / 7);
    if ((sim.keep_weekly || 0) > 0 && weeks.size < sim.keep_weekly && !weeks.has(w)) { weeks.add(w); keep.add(b.name); }
    const dt = new Date(b.ts * 1000);
    const ym = `${dt.getUTCFullYear()}-${dt.getUTCMonth()}`;
    if ((sim.keep_monthly || 0) > 0 && months.size < sim.keep_monthly && !months.has(ym)) { months.add(ym); keep.add(b.name); }
  }
  return sorted.map((b) => ({ ...b, action: keep.has(b.name) ? "keep" : "prune" }));
}

export const $ = (sel) => document.querySelector(sel);

export function formatBytes(b = 0) {
  if (!b || b <= 0) return "0 B";
  const u = ["B", "KiB", "MiB", "GiB", "TiB"];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
  const v = b / Math.pow(1024, i);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

export function formatUptime(sec = 0) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function formatTime(epoch) {
  if (!epoch) return "-";
  return new Date(epoch * 1000).toLocaleTimeString();
}

export function formatDateTime(epoch) {
  if (!epoch) return "-";
  return new Date(epoch * 1000).toLocaleString();
}

export function pct(used = 0, total = 0) {
  return total ? Math.min(100, Math.round((used / total) * 100)) : 0;
}

export function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function openCeroDialog({ title = "Confirm", message = "", mode = "confirm", defaultValue = "", inputLabel = "", expectedId = "", actionLabel = "" }) {
  const dlg = $("#cero-dialog");
  if (!dlg) {
    if (mode === "alert") return Promise.resolve(true);
    return Promise.resolve(mode === "prompt" ? defaultValue : true);
  }
  return new Promise((resolve) => {
    const titleEl = $("#cero-dialog-title");
    const msgEl = $("#cero-dialog-msg");
    const inpWrap = $("#cero-dialog-input-wrap");
    const inpLbl = $("#cero-dialog-input-lbl");
    const inp = $("#cero-dialog-input");
    const cancelBtn = $("#cero-dialog-cancel");
    const okBtn = $("#cero-dialog-ok");
    const xBtn = $("#cero-dialog-x");
    const needId = mode === "confirm-id";
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    if (inpWrap) inpWrap.hidden = mode !== "prompt" && !needId;
    if (inpLbl) inpLbl.textContent = needId ? (inputLabel || `Type "${expectedId}" to confirm:`) : (inputLabel || "Value");
    if (inp) {
      inp.value = mode === "prompt" ? String(defaultValue ?? "") : "";
      inp.placeholder = needId ? String(expectedId ?? "") : "";
    }
    if (cancelBtn) cancelBtn.hidden = mode === "alert";
    if (okBtn) {
      okBtn.textContent = actionLabel || (mode === "confirm" ? "Confirm" : needId ? "Remove" : "OK");
      okBtn.classList.toggle("btn-danger", needId);
      okBtn.classList.toggle("btn-primary", !needId);
      okBtn.disabled = needId;
    }
    let settled = false;
    const onInput = () => {
      if (needId && okBtn && inp) okBtn.disabled = inp.value.trim() !== String(expectedId);
    };
    const finish = (val) => {
      if (settled) return;
      settled = true;
      dlg.removeEventListener("close", onClose);
      cancelBtn?.removeEventListener("click", onCancel);
      xBtn?.removeEventListener("click", onCancel);
      inp?.removeEventListener("input", onInput);
      $("#cero-dialog-form")?.removeEventListener("submit", onSubmit);
      if (okBtn) {
        okBtn.disabled = false;
        okBtn.classList.remove("btn-danger");
        okBtn.classList.add("btn-primary");
      }
      if (inp) inp.placeholder = "";
      if (dlg.open) dlg.close();
      resolve(val);
    };
    const onSubmit = (ev) => {
      ev.preventDefault();
      if (needId && inp && inp.value.trim() !== String(expectedId)) return;
      if (mode === "prompt") finish(inp ? inp.value : "");
      else finish(true);
    };
    const onCancel = () => finish(mode === "prompt" ? null : false);
    const onClose = () => finish(mode === "prompt" ? null : false);
    $("#cero-dialog-form")?.addEventListener("submit", onSubmit);
    inp?.addEventListener("input", onInput);
    cancelBtn?.addEventListener("click", onCancel);
    xBtn?.addEventListener("click", onCancel);
    dlg.addEventListener("close", onClose);
    dlg.showModal();
    if (mode === "prompt" || needId) inp?.focus();
    else okBtn?.focus();
  });
}

export function uiAlert(message, title = "Notice") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "alert" });
}
export function uiConfirm(message, title = "Confirm Action") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "confirm" });
}
export function uiConfirmId(message, expectedId, title = "Confirm Destruction", actionLabel = "Remove") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "confirm-id", expectedId: String(expectedId ?? ""), actionLabel });
}
export function uiPrompt(message, defaultValue = "", title = "Input Required") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "prompt", defaultValue });
}

export function flash(msg, isErr = false) {
  const slot = $("#toast-slot");
  if (!slot) {
    if (isErr) state.error = msg;
    else state.notice = msg;
    _onRenderMain();
    return;
  }
  const el = document.createElement("div");
  el.className = isErr ? "toast err" : "toast";
  el.textContent = msg;
  slot.appendChild(el);
  setTimeout(() => { el.remove(); }, 4500);
}

export function storageQS() {
  if (state.scopeType === "storage" && state.scopeId) return `?storage=${encodeURIComponent(state.scopeId)}`;
  if (state.scopeType === "vm" && state.tab === "backup" && state.vmBakStorage) return `?storage=${encodeURIComponent(state.vmBakStorage)}`;
  if (state.scopeType === "ct" && state.tab === "backup" && state.ctBakStorage) return `?storage=${encodeURIComponent(state.ctBakStorage)}`;
  return "";
}

let authEpoch = 0;

export async function api(path, method = "GET", body = null) {
  const reqEpoch = authEpoch;
  const opts = { method, credentials: "include", headers: {} };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const longOp = /\/(backup|restore|clone|migrate|upgrade|install)/.test(path);
  const timeoutMs = longOp ? 180000 : 30000;
  let ctrl = null;
  let timer = null;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    opts.signal = AbortSignal.timeout(timeoutMs);
  } else if (typeof AbortController !== "undefined") {
    ctrl = new AbortController();
    opts.signal = ctrl.signal;
    timer = setTimeout(() => ctrl.abort(), timeoutMs);
  }
  let res;
  try {
    res = await fetch(`/api/v1${path}`, opts);
  } finally {
    if (timer) clearTimeout(timer);
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    if (path !== "/auth/login" && path !== "/auth/tfa" && path !== "/auth/tfa/webauthn-start") {
      if (reqEpoch === authEpoch) {
        state.authChecked = true;
        state.authed = false;
        state.clusterPeers = [];
        try { sessionStorage.removeItem("cero-cluster-peers"); } catch {}
        _onAuthErr();
      }
      throw new Error("AUTH_REQUIRED");
    }
    throw new Error(json.error || "Invalid credentials");
  }
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}


export function getAuthEpoch() { return authEpoch; }
export function bumpAuthEpoch() { authEpoch += 1; return authEpoch; }
export const ICONS = {
  datacenter: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  node: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r="1"/><circle cx="7" cy="17" r="1"/>',
  vm: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
  template: '<rect x="4" y="4" width="14" height="12" rx="1.5"/><path d="M8 20h10a2 2 0 0 0 2-2V8"/>',
  ct: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/>',
  storage: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  summary: '<path d="M4 19h16M7 15V9M12 15V5M17 15v-3"/>',
  cluster: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M12 7.5V12m0 0-5.5 4M12 12l5.5 4"/>',
  ha: '<path d="M12 2 4 6v6c0 5 3.4 9.4 8 10 4.6-.6 8-5 8-10V6l-8-4z"/><path d="m9 12 2 2 4-4"/>',
  backup: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  replication: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  sdn: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="9" y="15" width="6" height="6" rx="1"/><path d="M6 9v3h12V9M12 12v3"/>',
  firewall: '<path d="M12 2 4 5v6c0 5.5 3.8 10.2 8 11 4.2-.8 8-5.5 8-11V5l-8-3z"/>',
  permissions: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 11h5M18.5 8.5v5"/>',
  shell: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 10 3 2-3 2M12 14h5"/>',
  network: '<path d="M5 12h14M12 5v14"/><circle cx="12" cy="12" r="9"/>',
  localnetwork: '<rect x="3" y="3" width="4" height="4" rx=".5"/><rect x="10" y="3" width="4" height="4" rx=".5"/><rect x="17" y="3" width="4" height="4" rx=".5"/><rect x="3" y="10" width="4" height="4" rx=".5"/><rect x="10" y="10" width="4" height="4" rx=".5"/><rect x="17" y="10" width="4" height="4" rx=".5"/><rect x="3" y="17" width="4" height="4" rx=".5"/><rect x="10" y="17" width="4" height="4" rx=".5"/><rect x="17" y="17" width="4" height="4" rx=".5"/>',
  pci: '<rect x="4" y="6" width="16" height="12" rx="1.5"/><path d="M8 6V3M12 6V3M16 6V3M8 21v-3M12 21v-3M16 21v-3"/>',
  disks: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>',
  hardware: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  cloudinit: '<path d="M6.5 19h11a4.5 4.5 0 0 0 .9-8.9A6 6 0 0 0 7 8a4 4 0 0 0-.5 11z"/>',
  snapshots: '<path d="M4 7h4l2-2h4l2 2h4v12H4z"/><circle cx="12" cy="13" r="3"/>',
  isos: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  cttemplates: '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 19h16"/>',
  backups: '<path d="M4 6h16v12H4zM4 10h16"/>',
  services: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  syslog: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  updates: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M21 21v-5h-5"/>',
  notifications: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  metrics: '<path d="M3 3v18h18"/><path d="m7 14 4-4 4 3 5-6"/>',
  console: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 10 3 2-3 2M12 14h5"/>',
  options: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  ceph: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/>',
  acme: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  certificates: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  smb: '<path d="M4 12h16M4 6h16M4 18h10"/><circle cx="18" cy="18" r="2.5"/>',
  resources: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  dns: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  vmdisks: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>',
  ctvolumes: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M12 12v9"/>',
  monitor: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 10 3 2-3 2M12 14h5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  chevRight: '<path d="m9 6 6 6-6 6"/>',
  chevDown: '<path d="m6 9 6 6 6-6"/>',
  power: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
  mappings: '<rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="13" width="7" height="7" rx="1"/><path d="M10 7.5h4.5a2 2 0 0 1 2 2V13"/>',
  cpumodels: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  accesslog: '<path d="M12 2 4 5v6c0 5.5 3.8 10.2 8 11 4.2-.8 8-5.5 8-11V5l-8-3z"/><path d="M9 12h6M9 9h4M9 15h5"/>',
  content: '<path d="M4 6h16M4 12h16M4 18h10"/>',
};

export const TAB_TITLES = {
  summary: "Summary",
  options: "Options",
  search: "Search",
  cluster: "Cluster",
  ha: "HA",
  backup: "Backup",
  backups: "Backups",
  replication: "Replication",
  sdn: "SDN",
  firewall: "Firewall",
  permissions: "Permissions",
  storage: "Storage",
  acme: "ACME / TLS",
  notifications: "Notifications",
  metrics: "Metric Server",
  shell: "Shell",
  services: "System / Services",
  network: "Network",
  certificates: "Certificates",
  syslog: "System Log",
  updates: "Updates",
  tasks: "Task History",
  ceph: "Ceph",
  pci: "PCIe / GPU",
  disks: "Disks",
  smb: "NAS / SMB Shares",
  console: "Console",
  monitor: "Monitor",
  hardware: "Hardware",
  cloudinit: "Cloud-Init",
  snapshots: "Snapshots",
  resources: "Resources",
  dns: "DNS",
  vmdisks: "VM Disks",
  ctvolumes: "CT Volumes",
  isos: "ISO Images",
  cttemplates: "CT Templates",
  snippets: "Snippets",
  mappings: "Resource Mappings",
  cpumodels: "CPU Models",
  accesslog: "Access Log",
  content: "Content",
};

export function formatTabTitle(tab) {
  return TAB_TITLES[tab] || (tab ? tab[0].toUpperCase() + tab.slice(1) : "");
}

export function renderFwRuleForm(scope, ipPlaceholder, submitCls = "btn-secondary") {
  const macroOpts = FW_MACROS.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
  return `<form id="fw-form" class="field-row" style="margin-bottom:12px;align-items:end;">
    <input type="hidden" name="scope" value="${esc(scope)}" />
    <div class="field-group" style="margin:0;"><label for="fw-dir-${esc(scope)}">Dir</label><select id="fw-dir-${esc(scope)}" name="direction"><option value="IN">IN</option><option value="OUT">OUT</option></select></div>
    <div class="field-group" style="margin:0;"><label for="fw-act-${esc(scope)}">Action</label><select id="fw-act-${esc(scope)}" name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div>
    <div class="field-group" style="margin:0;"><label for="fw-mac-${esc(scope)}">Macro</label><select id="fw-mac-${esc(scope)}" name="macro_name">${macroOpts}</select></div>
    <div class="field-group" style="margin:0;"><label for="fw-sg-${esc(scope)}">Sec Group</label><select id="fw-sg-${esc(scope)}" name="security_group"><option value="">Manual</option>${(state.fwGroups || []).map((g) => `<option value="${esc(g.name)}">${esc(g.name)}</option>`).join("")}</select></div>
    <div class="field-group" style="margin:0;"><label for="fw-sip-${esc(scope)}">Source IP (opt.)</label><input id="fw-sip-${esc(scope)}" name="src_ip" placeholder="any" /></div>
    <div class="field-group" style="margin:0;"><label for="fw-sp-${esc(scope)}">Source Port</label><input id="fw-sp-${esc(scope)}" name="src_port" placeholder="any" /></div>
    <div class="field-group" style="margin:0;"><label for="fw-tip-${esc(scope)}">Dest IP / Alias / +IPSet</label><input id="fw-tip-${esc(scope)}" name="target_ip" placeholder="${esc(ipPlaceholder)}" /></div>
    <div class="field-group" style="margin:0;"><label for="fw-pr-${esc(scope)}">Proto</label><select id="fw-pr-${esc(scope)}" name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option><option value="icmpv6">ICMPv6</option></select></div>
    <div class="field-group" style="margin:0;"><label for="fw-dp-${esc(scope)}">Port</label><input id="fw-dp-${esc(scope)}" name="port" placeholder="80,443" /></div>
    <div class="field-group" style="margin:0;"><label for="fw-lg-${esc(scope)}">Log</label><select id="fw-lg-${esc(scope)}" name="log_level"><option value="nolog">nolog</option><option value="info">info</option><option value="warning">warning</option></select></div>
    <div class="field-group" style="margin:0;"><label for="fw-cm-${esc(scope)}">Comment</label><input id="fw-cm-${esc(scope)}" name="comment" placeholder="Note" /></div>
    <button type="submit" class="${submitCls}">Add Rule</button>
  </form>`;
}

export function renderFwRuleRows(rules, emptyMsg) {
  if (!rules.length) return `<tr><td colspan="12">${esc(emptyMsg)}</td></tr>`;
  return rules.map((r) => {
    const srcCell = `${r.src_ip || "any"}${r.src_port && r.src_port !== "any" ? `:${r.src_port}` : ""}`;
    const dstCell = r.target_ip || r.iface || "any";
    const protoCell = r.security_group
      ? `<span class="tag-pill">${esc(r.security_group)}</span>`
      : (r.macro_name ? `<span class="tag-pill t1">${esc(r.macro_name)}</span>` : esc(r.protocol));
    return `<tr data-fw-row-edit="${r.id}"><td><input type="checkbox" data-fw-toggle="${r.id}" ${r.enabled !== false ? "checked" : ""} aria-label="Toggle rule ${r.id}" /></td><td><button type="button" class="btn-secondary btn-xs" data-fw-move="${r.id}|up" title="Move Up">&uarr;</button> <button type="button" class="btn-secondary btn-xs" data-fw-move="${r.id}|down" title="Move Down">&darr;</button></td><td>${r.id}</td><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(srcCell)}</code></td><td><code>${esc(dstCell)}</code></td><td>${protoCell}</td><td>${r.macro_name ? "macro" : esc(r.port)}</td><td><code>${esc(r.log_level || "nolog")}</code></td><td>${esc(r.comment || "-")}</td><td><button type="button" class="btn-secondary btn-xs" data-fw-edit="${r.id}">Edit</button> <button type="button" class="btn-danger btn-xs" data-fw-del="${r.id}">Delete</button></td></tr>`;
  }).join("");
}

export function renderObjectAclSection(path, title) {
  const pathAcls = (state.acls || []).filter((a) => a.path === path);
  return `<section class="panel"><div class="panel-head"><h2>${esc(title)} (<code>${esc(path)}</code>)</h2></div>
    <form id="acl-form" class="field-row" style="margin-bottom:12px;align-items:end;">
      <input type="hidden" name="path" value="${esc(path)}" />
      <div class="field-group" style="margin:0;"><label for="obj-acl-user">User or @Group</label><input id="obj-acl-user" name="user" required placeholder="ops or @devops" /></div>
      <div class="field-group" style="margin:0;"><label for="obj-acl-role">Role</label><select id="obj-acl-role" name="role"><option value="PVEVMUser">PVEVMUser</option><option value="PVEAdmin">PVEAdmin</option><option value="PVEAuditor">PVEAuditor</option><option value="Administrator">Administrator</option></select></div>
      <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="propagate" value="1" checked /> Propagate</label>
      <button type="submit" class="btn-primary">Add Permission</button>
    </form>
    <div class="table-wrap"><table><thead><tr><th>Path</th><th>User / Group</th><th>Role</th><th>Propagate</th><th>Action</th></tr></thead>
    <tbody>${pathAcls.map((a) => `<tr><td><code>${esc(a.path)}</code></td><td><strong>${esc(a.user)}</strong></td><td><code>${esc(a.role)}</code></td><td>${a.propagate !== false ? "Yes" : "No"}</td><td><button type="button" class="btn-danger btn-xs" data-acl-del="${a.id}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No ACL entries on <code>${esc(path)}</code> (global or /pool rules may apply).</td></tr>`}</tbody></table></div></section>`;
}

export function peerFallbackRow(cols, emptyHtml) {
  if (state.peerDetailStatus === "loading" || state.peerDetail === null) {
    if (state.peerDetailStatus === "error") {
      return `<tr><td colspan="${cols}"><span class="error-inline" style="display:inline-flex;align-items:center;gap:8px;margin:0;">Failed to load peer data: ${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></span></td></tr>`;
    }
    return `<tr><td colspan="${cols}" class="muted">Loading peer data...</td></tr>`;
  }
  return `<tr><td colspan="${cols}">${emptyHtml}</td></tr>`;
}

export function ico(name, cls = "") {
  const path = ICONS[name] || ICONS.summary;
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

export function renderMarkdown(raw = "") {
  const txt = String(raw || "").trim();
  if (!txt) {
    return state.uiLang === "id"
      ? `<span class="helper-text" style="margin:0;">Belum ada catatan. Klik <strong>Ubah</strong> untuk menambah catatan Markdown.</span>`
      : `<span class="helper-text" style="margin:0;">No notes yet. Click <strong>Edit</strong> to add Markdown notes.</span>`;
  }
  let h = esc(txt);
  h = h.replace(/```([\s\S]*?)```/g, (_, code) => `<pre><code>${code.trim()}</code></pre>`);
  h = h.replace(/^### (.+)$/gm, "<h3>$1</h3>");
  h = h.replace(/^## (.+)$/gm, "<h2>$1</h2>");
  h = h.replace(/^# (.+)$/gm, "<h1>$1</h1>");
  h = h.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  h = h.replace(/(?:^|\n)((?:- .+(?:\n|$))+)/g, (_, block) => `<ul>${block.trim().split("\n").map((l) => `<li>${l.replace(/^- /, "")}</li>`).join("")}</ul>`);
  return h.replace(/\n/g, "<br/>");
}

export function getNotesKey() {
  return `cero-notes:${state.scopeType}:${state.scopeId}`;
}

export function renderNotesPanel() {
  const key = getNotesKey();
  const saved = state.notes[key] ?? localStorage.getItem(key) ?? "";
  return `<section class="panel">
    <div class="panel-head"><h2>Notes</h2>
      <div class="action-row">
        <button type="button" class="btn-secondary btn-xs" id="toggle-notes-preview-btn">${state.notesPreview ? "Edit" : "Preview"}</button>
        ${!state.notesPreview ? `<button type="button" class="btn-primary btn-xs" id="save-notes-btn">Save Notes</button>` : ""}
      </div>
    </div>
    ${state.notesPreview ? `<div class="notes-md">${renderMarkdown(saved)}</div>` : `<textarea id="scope-notes" class="notes-area" placeholder="Add Markdown notes (# Title, **bold**, \`cmd\`, - list, https://...)...">${esc(saved)}</textarea>`}
  </section>`;
}

export function getTagColorMap() {
  const raw = state.notes["cero-tag-colors"] ?? localStorage.getItem("cero-tag-colors") ?? "";
  const map = {};
  for (const part of String(raw).split(",")) {
    const [k, c] = part.split(":");
    const key = (k || "").trim().toLowerCase();
    const col = (c || "").trim();
    if (key && /^#[0-9a-fA-F]{3,8}$/.test(col)) map[key] = col;
  }
  return map;
}

export function renderTagPills(tags = []) {
  const cmap = getTagColorMap();
  return (tags || []).map((tg, i) => {
    const custom = cmap[String(tg).toLowerCase()];
    const style = custom ? ` style="background:${custom}22;color:${custom};border-color:${custom}66;"` : "";
    return `<span class="tag-pill t${i % 4}"${style}>${esc(tg)}</span>`;
  }).join("");
}

export function renderStorageBar(pool, fallbackPct = 0) {
  const uPct = pool?.total_bytes > 0
    ? Math.min(100, Math.round((pool.used_bytes / pool.total_bytes) * 100))
    : Math.min(100, Math.max(0, Math.round(fallbackPct || 0)));
  const cls = uPct >= 90 ? " crit" : (uPct >= 80 ? " warn" : "");
  return `<span class="tree-usage" title="${uPct}% used"><span class="tree-usage-fill${cls}" style="height:${uPct}%"></span></span>`;
}

export function sortRows(list, sortState, getters) {
  const get = getters[sortState?.col] || Object.values(getters)[0];
  const dir = sortState?.dir === -1 ? -1 : 1;
  return [...list].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va ?? "").localeCompare(String(vb ?? ""), undefined, { numeric: true }) * dir;
  });
}

export function sortArrow(sortState, col) {
  return sortState?.col === col ? (sortState.dir === -1 ? " ▼" : " ▲") : "";
}

export function saveUiPref(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

export function b64uToBytes(b64u) {
  const pad = "=".repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(String(b64u).replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function bytesToB64u(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function loadUiPrefs() {
  try {
    const dock = localStorage.getItem("cero-dock-collapsed");
    if (dock !== null) {
      state.dockCollapsed = JSON.parse(dock) === true;
      $("#app-shell")?.classList.toggle("dock-collapsed", state.dockCollapsed);
    }
    const tv = localStorage.getItem("cero-tree-view");
    if (tv && ["server", "storage", "tag", "folder", "pool"].includes(tv)) {
      state.treeView = tv;
      if ($("#tree-view-select")) $("#tree-view-select").value = tv;
    }
    const tc = JSON.parse(localStorage.getItem("cero-tree-collapsed") || "null");
    if (tc && typeof tc === "object" && !Array.isArray(tc)) state.collapsedNodes = tc;
    const cc = JSON.parse(localStorage.getItem("cero-ctx-expanded") || "null");
    if (cc && typeof cc === "object" && !Array.isArray(cc)) state.expandedCtxGroups = cc;
    const lang = localStorage.getItem("cero-lang");
    if (lang === "id" || lang === "en") applyUiLang(lang);
    const pcon = localStorage.getItem("cero-pref-console");
    if (pcon === "novnc" || pcon === "xtermjs") state.prefConsole = pcon;
    const hc = JSON.parse(localStorage.getItem("cero-hidden-cols") || "null");
    if (hc && typeof hc === "object" && !Array.isArray(hc)) state.hiddenCols = hc;
    const cw = JSON.parse(localStorage.getItem("cero-col-widths") || "null");
    if (cw && typeof cw === "object" && !Array.isArray(cw)) state.colWidths = cw;
  } catch {}
}

export function syncVmNetModeFields(form) {
  const sel = form?.querySelector('[name="net_mode"]');
  if (!sel) return;
  const mode = sel.value || "bridge";
  ["bridge", "vlan", "net0_rate_mbps"].forEach((n) => {
    const el = form.querySelector(`[name="${n}"]`);
    if (el) el.disabled = mode !== "bridge";
  });
  ["nic_model", "mac_addr"].forEach((n) => {
    const el = form.querySelector(`[name="${n}"]`);
    if (el) el.disabled = mode === "none";
  });
}

export function syncCtNetModeFields(form) {
  const sel = form?.querySelector('[name="net_mode"]');
  if (!sel) return;
  const mode = sel.value || "bridge";
  ["bridge", "vlan"].forEach((n) => {
    const el = form.querySelector(`[name="${n}"]`);
    if (el) el.disabled = mode !== "bridge";
  });
  ["mac_addr", "rate_mbps", "ipv6_cidr", "ipv6_gateway"].forEach((n) => {
    const el = form.querySelector(`[name="${n}"]`);
    if (el) el.disabled = mode === "none";
  });
  const modeRadios = form.querySelectorAll('input[name="ct_ip4_mode"]');
  modeRadios.forEach((r) => { r.disabled = mode === "none"; });
  const ipIn = form.querySelector('[name="ip_cidr"]');
  const gwIn = form.querySelector('[name="gateway"]');
  if (mode === "none") {
    if (ipIn) ipIn.disabled = true;
    if (gwIn) gwIn.disabled = true;
    if (form.getAttribute("id") === "create-ct-form" && $("#ct-ip4-row")) $("#ct-ip4-row").style.opacity = "0.55";
  } else if (form.getAttribute("id") === "create-ct-form") {
    const isStatic = form.querySelector('input[name="ct_ip4_mode"]:checked')?.value === "static";
    if ($("#ct-ip4-row")) $("#ct-ip4-row").style.opacity = isStatic ? "1" : "0.55";
    if (ipIn) ipIn.disabled = !isStatic;
    if (gwIn) gwIn.disabled = !isStatic;
  } else {
    if (ipIn) ipIn.disabled = false;
    if (gwIn) gwIn.disabled = false;
  }
}

