const state = {
  authed: false,
  // Proxmox 1:1 3-pane selection: scopeType = 'datacenter' | 'node' | 'vm' | 'ct' | 'storage'
  scopeType: "datacenter",
  scopeId: "datacenter",
  tab: "summary",
  search: "",
  treeView: "server",
  nodeCollapsed: false,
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
  historyRange: "hour",
  lxcTemplates: [],
  localTemplates: [],
  tplSearch: "",
  sdn: [],
  replications: [],
  pciDevices: [],
  lastCreatedToken: "",
  lastTotpSecret: "",
  snapshots: [],
  shellTarget: "host",
  shellOutput: "",
  notice: "",
  error: "",
  uploading: false,
};

let activeRfb = null;
let inlineRfb = null;
let shellWs = null;
let xtermTerm = null;
const $ = (sel) => document.querySelector(sel);

function formatBytes(b = 0) {
  if (!b || b <= 0) return "0 B";
  const u = ["B", "KiB", "MiB", "GiB", "TiB"];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
  const v = b / Math.pow(1024, i);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

function formatUptime(sec = 0) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTime(epoch) {
  if (!epoch) return "-";
  return new Date(epoch * 1000).toLocaleTimeString();
}

function pct(used = 0, total = 0) {
  return total ? Math.min(100, Math.round((used / total) * 100)) : 0;
}

function esc(s) {
  return String(s ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function flash(msg) {
  state.notice = msg;
  renderMain();
  setTimeout(() => {
    if (state.notice === msg) {
      state.notice = "";
      renderMain();
    }
  }, 4500);
}

function storageQS() {
  return state.scopeType === "storage" && state.scopeId
    ? `?storage=${encodeURIComponent(state.scopeId)}`
    : "";
}

async function api(path, method = "GET", body = null) {
  const opts = { method, credentials: "include", headers: {} };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api/v1${path}`, opts);
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) {
    if (path !== "/auth/login") {
      state.authed = false;
      renderAuth();
      throw new Error("AUTH_REQUIRED");
    }
    const err = new Error(json.error || "Invalid credentials");
    if (json.totp_required) err.totpRequired = true;
    throw err;
  }
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

async function refreshAll(silent = false) {
  try {
    // Fast core endpoints only (~10ms) so login and 2.5s polling stay instant & ultra-low CPU
    const node = await api("/node/telemetry");
    state.authed = true;
    if (node.version) {
      state.version = node.version;
      const vt = $(".version-tag");
      if (vt) vt.textContent = `v${node.version}`;
    }
    state.telemetry = node.telemetry;
    state.disks = node.disks || [];

    const [vms, cts, tasks, pools, hist] = await Promise.all([
      api("/vms"),
      api("/containers"),
      api("/tasks"),
      api("/storage/pools").catch(() => ({ data: [] })),
      api(`/node/history?range=${encodeURIComponent(state.historyRange || "hour")}`).catch(() => ({ data: [] })),
    ]);
    const nowMs = Date.now();
    state.vms = vms.data || [];
    for (const v of state.vms) {
      const h = (state.vmHistory[v.id] ||= { cpu: [], mem: [], io: [], lastCpu: null, lastIo: null, lastMs: 0, cpuPct: 0 });
      const running = v.status === "running";
      const dtMs = h.lastMs ? Math.max(200, nowMs - h.lastMs) : 0;
      const vcpus = Math.max(1, (v.sockets || 1) * (v.cores || 1));
      let cpuPct = 0;
      let ioKbps = 0;
      if (running && dtMs && h.lastCpu !== null && (v.cpu_usage_usec || 0) >= h.lastCpu) {
        cpuPct = Math.min(100, Number((((v.cpu_usage_usec - h.lastCpu) / (dtMs * 10 * vcpus))).toFixed(1)));
      }
      if (running && dtMs && h.lastIo !== null && (v.disk_io_bytes || 0) >= h.lastIo) {
        ioKbps = Number((((v.disk_io_bytes - h.lastIo) / (dtMs / 1000)) / 1024).toFixed(1));
      }
      h.lastCpu = running ? (v.cpu_usage_usec || 0) : null;
      h.lastIo = running ? (v.disk_io_bytes || 0) : null;
      h.lastMs = nowMs;
      h.cpuPct = cpuPct;
      const mMax = (v.memory_mb || 512) * 1024 * 1024;
      h.cpu.push(cpuPct);
      h.mem.push(running ? Math.min(100, pct(v.mem_used_bytes || 0, mMax)) : 0);
      h.io.push(ioKbps);
      if (h.cpu.length > 40) { h.cpu.shift(); h.mem.shift(); h.io.shift(); }
    }
    state.containers = cts.data || [];
    for (const c of state.containers) {
      const h = (state.ctHistory[c.name] ||= { cpu: [], mem: [], net: [], io: [], lastCpu: null, lastIo: null, lastNet: null, lastMs: 0, cpuPct: 0 });
      const running = c.state === "running";
      const dtMs = h.lastMs ? Math.max(200, nowMs - h.lastMs) : 0;
      const cores = Math.max(1, c.cores || 1);
      let cpuPct = 0;
      let ioKbps = 0;
      let netKbps = 0;
      if (running && dtMs && h.lastCpu !== null && (c.cpu_usage_usec || 0) >= h.lastCpu) {
        cpuPct = Math.min(100, Number((((c.cpu_usage_usec - h.lastCpu) / (dtMs * 10 * cores))).toFixed(1)));
      }
      if (running && dtMs && h.lastIo !== null && (c.disk_io_bytes || 0) >= h.lastIo) {
        ioKbps = Number((((c.disk_io_bytes - h.lastIo) / (dtMs / 1000)) / 1024).toFixed(1));
      }
      if (running && dtMs && h.lastNet !== null && (c.net_bytes || 0) >= h.lastNet) {
        netKbps = Number((((c.net_bytes - h.lastNet) / (dtMs / 1000)) / 1024).toFixed(1));
      }
      h.lastCpu = running ? (c.cpu_usage_usec || 0) : null;
      h.lastIo = running ? (c.disk_io_bytes || 0) : null;
      h.lastNet = running ? (c.net_bytes || 0) : null;
      h.lastMs = nowMs;
      h.cpuPct = cpuPct;
      const mMax = (c.memory_max_mb || 512) * 1024 * 1024;
      h.cpu.push(cpuPct);
      h.mem.push(running ? Math.min(100, pct(c.memory_used_bytes || 0, mMax)) : 0);
      h.net.push(netKbps);
      h.io.push(ioKbps);
      if (h.cpu.length > 40) { h.cpu.shift(); h.mem.shift(); h.net.shift(); h.io.shift(); }
    }
    state.tasks = tasks.data || [];
    state.pools = pools.data || [];
    state.history = hist.data || [];

    // Lazy-load tab-specific endpoints only when that tab is active (avoids 14x systemctl spawns every 2.5s)
    const sc = state.scopeType;
    const tb = state.tab;
    const lazy = [];
    if (tb === "summary") lazy.push(api("/notes").then((r) => { state.notes = r.data || {}; }).catch(() => {}));
    if (sc === "datacenter" && (tb === "summary" || tb === "cluster")) {
      lazy.push(api("/cluster").then((r) => { state.cluster = r.data || null; }).catch(() => {}));
      lazy.push(api("/cluster/peers").then((r) => { state.clusterPeers = r.data || []; }).catch(() => {}));
      if (tb === "cluster") lazy.push(api("/cluster/quorum").then((r) => { state.quorum = r.data || null; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "ha") lazy.push(api("/ha").then((r) => { state.ha = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "firewall") {
      lazy.push(api("/firewall").then((r) => { state.firewall = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/aliases").then((r) => { state.fwAliases = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/groups").then((r) => { state.fwGroups = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/log").then((r) => { state.fwLog = r.data || []; }).catch(() => {}));
    }
    if ((sc === "vm" || sc === "ct") && tb === "firewall") lazy.push(api("/firewall").then((r) => { state.firewall = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "backup") {
      lazy.push(api("/schedules").then((r) => { state.schedules = r.data || []; }).catch(() => {}));
      lazy.push(api("/backups/remote-config").then((r) => { state.remoteBackup = r.data || {}; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "replication") lazy.push(api("/replication").then((r) => { state.replications = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && (tb === "summary" || tb === "sdn")) lazy.push(api("/sdn").then((r) => { state.sdn = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "permissions") {
      lazy.push(api("/users").then((r) => { state.users = r.data || []; }).catch(() => {}));
      lazy.push(api("/tokens").then((r) => { state.tokens = r.data || []; }).catch(() => {}));
      lazy.push(api("/realms").then((r) => { state.realms = r.data || []; }).catch(() => {}));
      lazy.push(api("/acls").then((r) => { state.acls = r.data || []; }).catch(() => {}));
      lazy.push(api("/resource-pools").then((r) => { state.rpools = r.data || []; }).catch(() => {}));
      lazy.push(api("/security/policy").then((r) => { state.secPolicy = r.data || { enforce_2fa: false }; }).catch(() => {}));
      lazy.push(api("/audit").then((r) => { state.auditLog = r.data || []; }).catch(() => {}));
    }
    if (state.treeView === "pool") lazy.push(api("/resource-pools").then((r) => { state.rpools = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "storage") {
      lazy.push(api("/storage/zfs").then((r) => { state.zfsPools = r.data || []; state.zfsSnaps = r.snapshots || []; }).catch(() => {}));
      lazy.push(api("/storage/lvmthin").then((r) => { state.lvmThin = r.data || []; }).catch(() => {}));
      lazy.push(api("/storage/iscsi").then((r) => { state.iscsi = r.data || []; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "acme") lazy.push(api("/acme").then((r) => { state.acme = r.data || state.acme; }).catch(() => {}));
    if (sc === "datacenter" && tb === "notifications") lazy.push(api("/notifications").then((r) => { state.notifications = r.data || state.notifications; }).catch(() => {}));
    if (sc === "node" && tb === "services") {
      lazy.push(api("/node/services").then((r) => { state.services = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/system-info").then((r) => { state.sysInfo = r.data || state.sysInfo; }).catch(() => {}));
    }
    if (sc === "node" && tb === "network") lazy.push(api("/network").then((r) => { state.interfaces = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "syslog") lazy.push(api("/node/syslog").then((r) => { state.syslog = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "updates") lazy.push(api("/node/updates").then((r) => { state.updates = r.data || []; state.upgrading = Boolean(r.upgrading); state.upgradeLog = r.log || []; }).catch(() => {}));
    if (sc === "node" && tb === "pci") lazy.push(api("/node/pci").then((r) => { state.pciDevices = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "disks") {
      lazy.push(api("/disks/detailed").then((r) => { state.detailedDisks = r.data || []; }).catch(() => {}));
      lazy.push(api("/raid").then((r) => { state.raidArrays = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "smb") lazy.push(api("/smb").then((r) => { if (r.data) state.smb = r.data; }).catch(() => {}));
    if (sc === "node" && tb === "ceph") {
      lazy.push(api("/ceph/status").then((r) => { state.ceph = r.data || null; }).catch(() => {}));
      lazy.push(api("/ceph/pools").then((r) => { state.cephPools = r.data || []; }).catch(() => {}));
    }
    if (sc === "vm" && tb === "hardware") lazy.push(api("/storage/isos").then((r) => { state.isos = r.data || []; }).catch(() => {}));
    if (sc === "vm" && tb === "snapshots") lazy.push(api(`/vms/${state.scopeId}/snapshots`).then((r) => { state.snapshots = r.data || []; }).catch(() => {}));
    if (sc === "ct" && tb === "snapshots") lazy.push(api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots`).then((r) => { state.ctSnapshots = r.data || []; }).catch(() => {}));
    if ((sc === "vm" || sc === "ct") && tb === "backup") lazy.push(api("/backups").then((r) => { state.backups = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "isos") lazy.push(api(`/storage/isos${storageQS()}`).then((r) => { state.isos = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "backups") lazy.push(api(`/backups${storageQS()}`).then((r) => { state.backups = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "cttemplates") {
      lazy.push(api(`/storage/lxc-templates${storageQS()}`).then((r) => { state.lxcTemplates = r.data || []; state.localTemplates = r.local || []; }).catch(() => {}));
    }
    if (lazy.length) await Promise.all(lazy);

    if (!silent) state.error = "";
    renderAuth();
    renderAll(silent);
  } catch (err) {
    if (err.message !== "AUTH_REQUIRED" && !silent) {
      state.error = err.message;
      renderMain();
    }
  }
}

function renderAuth() {
  $("#login-screen").hidden = state.authed;
  $("#app-shell").hidden = !state.authed;
}

function renderAll(silent = false) {
  $("#user-pill").textContent = `root@${state.telemetry?.hostname || "cerove"}`;
  renderTree();
  renderContextNav();
  renderTasksDock();
  if (!(silent && (state.tab === "shell" || state.tab === "console" || state.openDrawer))) {
    renderMain();
  }
}

const ICONS = {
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
  smb: '<path d="M4 12h16M4 6h16M4 18h10"/><circle cx="18" cy="18" r="2.5"/>',
  resources: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  dns: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  vmdisks: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>',
  ctvolumes: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M12 12v9"/>',
  monitor: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 10 3 2-3 2M12 14h5"/>',
};

function ico(name, cls = "") {
  const path = ICONS[name] || ICONS.summary;
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

function renderRingGauge(title, pctVal, sub, strokeColor) {
  const p = Math.max(0, Math.min(100, Number(pctVal) || 0));
  const r = 22;
  const c = 2 * Math.PI * r;
  const dash = ((100 - p) / 100) * c;
  return `<div class="gauge-card">
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="6"/>
      <circle cx="28" cy="28" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="6"
        stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dash.toFixed(1)}"
        stroke-linecap="round" transform="rotate(-90 28 28)"/>
      <text x="28" y="31" text-anchor="middle" fill="var(--text)" font-family="var(--font-mono)" font-size="11" font-weight="600">${p}%</text>
    </svg>
    <div class="gauge-meta">
      <span class="gauge-title">${esc(title)}</span>
      <span class="gauge-val">${p}%</span>
      <span class="gauge-sub">${esc(sub)}</span>
    </div>
  </div>`;
}

function getNotesKey() {
  return `cero-notes:${state.scopeType}:${state.scopeId}`;
}

function renderNotesPanel() {
  const key = getNotesKey();
  const saved = state.notes[key] ?? localStorage.getItem(key) ?? "";
  return `<section class="panel">
    <div class="panel-head"><h2>Notes</h2><button type="button" class="btn-secondary btn-xs" id="save-notes-btn">Save Notes</button></div>
    <textarea id="scope-notes" class="notes-area" placeholder="Add operational notes, IPs, or runbook reminders (synced to server)...">${esc(saved)}</textarea>
  </section>`;
}

function renderTree() {
  const host = state.telemetry?.hostname || "cerove";
  const q = state.search.toLowerCase();
  const vms = state.vms.filter((v) => !q || String(v.name).toLowerCase().includes(q) || String(v.id).includes(q));
  const cts = state.containers.filter((c) => !q || String(c.name).toLowerCase().includes(q));

  const isActive = (t, id) => state.scopeType === t && String(state.scopeId) === String(id);
  const items = [
    `<div class="tree-item ${isActive("datacenter", "datacenter") ? "active" : ""}" data-scope="datacenter" data-id="datacenter" role="button" tabindex="0">
       <span class="tree-caret">▾</span>${ico("datacenter", "ico-indigo")}<span>Datacenter</span>
     </div>`,
  ];

  if (state.treeView === "storage") {
    for (const p of state.pools) {
      items.push(`<button type="button" class="tree-item tree-indent-1 ${isActive("storage", p.id) ? "active" : ""}" data-scope="storage" data-id="${esc(p.id)}">
        ${ico("storage", "ico-ok")}<span>${esc(p.id)} (${esc(p.kind)})</span>
      </button>`);
    }
  } else if (state.treeView === "pool") {
    for (const rp of state.rpools) {
      items.push(`<div class="tree-item tree-indent-1">${ico("storage", "ico-indigo")}<span>Pool: ${esc(rp.id)}</span></div>`);
      for (const vid of (rp.vms || [])) {
        const v = vms.find((x) => x.id === vid);
        if (v) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("vm", v.id) ? "active" : ""}" data-scope="vm" data-id="${v.id}">${ico("vm", v.status === "running" ? "ico-ok" : "ico-muted")}<span>${v.id} (${esc(v.name)})</span></button>`);
      }
      for (const cname of (rp.cts || [])) {
        const c = cts.find((x) => x.name === cname);
        if (c) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("ct", c.name) ? "active" : ""}" data-scope="ct" data-id="${esc(c.name)}">${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>ct (${esc(c.name)})</span></button>`);
      }
    }
    if (!state.rpools.length) items.push(`<div class="tree-item tree-indent-1 muted">No pools (create under Permissions)</div>`);
  } else {
    items.push(`<div class="tree-item tree-indent-1 ${isActive("node", host) ? "active" : ""}" data-scope="node" data-id="${esc(host)}" role="button" tabindex="0">
      <button type="button" class="tree-caret" id="toggle-node-tree" aria-label="Toggle node">${state.nodeCollapsed ? "▸" : "▾"}</button>
      ${ico("node", "ico-ok")}<span>${esc(host)}</span>
    </div>`);
    if (!state.nodeCollapsed) {
      for (const v of vms) {
        const iconName = v.is_template ? "template" : "vm";
        const iconCls = v.status === "running" ? "ico-ok" : "ico-muted";
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("vm", v.id) ? "active" : ""}" data-scope="vm" data-id="${v.id}">
          ${ico(iconName, iconCls)}<span>${v.id} (${esc(v.name)})</span>
        </button>`);
      }
      for (const c of cts) {
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("ct", c.name) ? "active" : ""}" data-scope="ct" data-id="${esc(c.name)}">
          ${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>ct (${esc(c.name)})</span>
        </button>`);
      }
      for (const p of state.pools) {
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("storage", p.id) ? "active" : ""}" data-scope="storage" data-id="${esc(p.id)}">
          ${ico("storage", "ico-indigo")}<span>${esc(p.id)} (${esc(host)})</span>
        </button>`);
      }
    }
    for (const peer of state.clusterPeers || []) {
      items.push(`<div class="tree-item tree-indent-1">${ico("node", peer.online ? "ico-ok" : "ico-muted")}<span>${esc(peer.name)} ${peer.online ? "(peer)" : "(offline)"}</span></div>`);
      for (const pv of peer.vms || []) {
        items.push(`<button type="button" class="tree-item tree-indent-2" data-peer-act="start" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/vms/${pv.id}/${pv.status === "running" ? "shutdown" : "start"}">${ico("vm", pv.status === "running" ? "ico-ok" : "ico-muted")}<span>${pv.id} (${esc(pv.name)})</span></button>`);
      }
      for (const pc of peer.containers || []) {
        items.push(`<button type="button" class="tree-item tree-indent-2" data-peer-act="toggle" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/containers/${encodeURIComponent(pc.name)}/${pc.state === "running" ? "stop" : "start"}">${ico("ct", pc.state === "running" ? "ico-ok" : "ico-muted")}<span>ct (${esc(pc.name)})</span></button>`);
      }
    }
  }
  $("#server-tree").innerHTML = items.join("");
}

function getContextTabs() {
  if (state.scopeType === "datacenter") {
    return [
      ["summary", "Summary"],
      ["cluster", "Cluster"],
      ["ha", "HA"],
      ["backup", "Backup"],
      ["replication", "Replication"],
      ["sdn", "SDN"],
      ["firewall", "Firewall"],
      ["permissions", "Permissions"],
      ["storage", "Storage"],
      ["acme", "ACME / TLS"],
      ["notifications", "Notifications"],
      ["metrics", "Metric Server"],
    ];
  }
  if (state.scopeType === "node") {
    return [
      ["summary", "Summary"],
      ["shell", "Shell"],
      ["services", "System / Services"],
      ["network", "Network"],
      ["syslog", "System Log"],
      ["updates", "Updates"],
      ["tasks", "Task History"],
      ["ceph", "Ceph"],
      ["pci", "PCIe / GPU"],
      ["disks", "Disks"],
      ["smb", "NAS / SMB Shares"],
    ];
  }
  if (state.scopeType === "vm") {
    return [
      ["summary", "Summary"],
      ["console", "Console"],
      ["monitor", "Monitor"],
      ["hardware", "Hardware"],
      ["cloudinit", "Cloud-Init"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["firewall", "Firewall"],
    ];
  }
  if (state.scopeType === "ct") {
    return [
      ["summary", "Summary"],
      ["shell", "Console"],
      ["resources", "Resources"],
      ["network", "Network"],
      ["dns", "DNS"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["firewall", "Firewall"],
    ];
  }
  return [
    ["summary", "Summary"],
    ["vmdisks", "VM Disks"],
    ["ctvolumes", "CT Volumes"],
    ["isos", "ISO Images"],
    ["cttemplates", "CT Templates"],
    ["backups", "Backups"],
  ];
}

function renderContextNav() {
  const tabs = getContextTabs();
  if (!tabs.some(([k]) => k === state.tab)) state.tab = tabs[0][0];

  const labels = {
    datacenter: "Datacenter",
    node: `Node '${state.scopeId}'`,
    vm: `VM ${state.scopeId}`,
    ct: `CT '${state.scopeId}'`,
    storage: `Storage '${state.scopeId}'`,
  };
  $("#context-header").textContent = labels[state.scopeType] || "Menu";
  $("#context-nav").innerHTML = tabs
    .map(
      ([k, label]) =>
        `<button type="button" class="ctx-item ${state.tab === k ? "active" : ""}" data-tab="${k}">${ico(k)}<span>${label}</span></button>`
    )
    .join("");
}

function renderTasksDock() {
  document.querySelectorAll("[data-dock-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.dockTab === state.dockTab);
  });
  if (state.dockTab === "log") {
    const logs = state.tasks.slice(0, 20).map(
      (t) => `<tr><td>${formatTime(t.started_at)}</td><td>${esc(state.telemetry?.hostname || "cerove")}</td><td>cero-daemon</td><td><code>${esc(t.action)}</code> on <code>${esc(t.target)}</code> → ${esc(t.status)} ${esc(t.output || "")}</td></tr>`
    );
    $("#dock-tasks-body").innerHTML = `
      <table>
        <thead><tr><th>Time</th><th>Node</th><th>Service</th><th>Log Message</th></tr></thead>
        <tbody>${logs.join("") || `<tr><td colspan="4" style="color:var(--text-muted);">Cluster log is empty.</td></tr>`}</tbody>
      </table>`;
    return;
  }
  const rows = state.tasks.slice(0, 12).map(
    (t) => `
    <tr>
      <td>${formatTime(t.started_at)}</td>
      <td><strong>${esc(t.action)}</strong></td>
      <td><code>${esc(t.target)}</code></td>
      <td><span class="status-tag status-${t.status === "ok" || t.status === "running" ? "running" : "stopped"}">${esc(t.status)}</span></td>
      <td>${esc(t.output || "-")}</td>
    </tr>`
  );
  $("#dock-tasks-body").innerHTML = `
    <table>
      <thead><tr><th>Time</th><th>Description</th><th>Target</th><th>Status</th><th>Message</th></tr></thead>
      <tbody>${rows.join("") || `<tr><td colspan="5" style="color:var(--text-muted);">No tasks recorded yet.</td></tr>`}</tbody>
    </table>`;
}

function renderMain() {
  const t = state.telemetry;
  const host = t?.hostname || "cerove";
  const toolbar = $("#main-toolbar-actions");
  toolbar.innerHTML = "";
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";

  if (state.scopeType === "datacenter") {
    heading = `Datacenter - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    if (state.tab === "summary") {
      const runVms = state.vms.filter((v) => v.status === "running").length;
      const runCts = state.containers.filter((c) => c.state === "running").length;
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Health &amp; Resources</h2><span class="status-tag status-running">${state.cluster ? `Cluster: ${esc(state.cluster.cluster_name)}` : "Standalone Node"}</span></div>
          <div class="gauge-grid">
            ${renderRingGauge("CPU", t?.cpu_usage_pct || 0, `${t?.cpu_cores || 0} Cores`, "#17e8c4")}
            ${renderRingGauge("Memory", memPct, `${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}`, "#5b6ef5")}
            ${renderRingGauge("Storage", diskPct, `${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}`, "#17e8c4")}
            <div class="gauge-card">
              <div class="gauge-meta">
                <span class="gauge-title">Guests Running</span>
                <span class="gauge-val">${runVms}/${state.vms.length} VM · ${runCts}/${state.containers.length} CT</span>
                <span class="gauge-sub">Pools: ${state.pools.length} · SDN: ${state.sdn.length}</span>
              </div>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Nodes</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Status</th><th>CPU</th><th>Memory</th><th>Uptime</th></tr></thead>
          <tbody><tr><td><strong>${esc(host)}</strong></td><td><span class="status-tag status-running">Online</span></td><td>${t?.cpu_usage_pct || 0}%</td><td>${memPct}%</td><td>${formatUptime(t?.uptime_secs)}</td></tr></tbody></table></div>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "cluster") {
      const c = state.cluster;
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Cluster Mesh</h2>
            ${
              !c
                ? `<form id="create-cluster-form" class="action-row">
                     <input name="cluster_name" required placeholder="Cluster name (e.g. cero-prod)" style="min-height:30px;padding:0 8px;border:1px solid var(--border);border-radius:4px;background:var(--bg);" />
                     <button type="submit" class="btn-primary btn-sm">Create Cluster</button>
                   </form>`
                : `<div class="action-row"><span class="helper-text" style="margin:0;">Join Token: <code>${esc(c.join_token)}</code></span><button type="button" class="btn-secondary btn-sm" id="sync-cluster-btn">Sync Configs</button><button type="button" class="btn-secondary btn-sm" id="corosync-init-btn">Init Corosync</button></div>`
            }
          </div>
          ${
            c
              ? `<form id="join-node-form" class="field-row" style="margin-bottom:12px;align-items:end;">
                   <div class="field-group" style="margin:0;"><label>Peer Node Name</label><input name="name" required placeholder="cerove-02" /></div>
                   <div class="field-group" style="margin:0;"><label>Peer Endpoint</label><input name="endpoint" required placeholder="http://192.168.1.51:8006" /></div>
                   <button type="submit" class="btn-primary">Add Peer Node</button>
                 </form>
                 <div class="table-wrap"><table><thead><tr><th>Node</th><th>Endpoint</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
                 <tbody>${c.nodes.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td><code>${esc(n.endpoint)}</code></td><td>${esc(n.role)}</td><td><span class="status-tag status-running">${esc(n.status)}</span></td><td>${n.role !== "primary" ? `<button type="button" class="btn-danger btn-xs" data-cluster-rm="${esc(n.name)}">Remove</button>` : "-"}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="helper-text">No cluster configured yet. Create a cluster to manage multiple Cero VE nodes together.</p>`
          }
        </section>`;
    } else if (state.tab === "ha") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>High Availability (Auto-Restart Watchdog)</h2></div>
          <form id="ha-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;">
              <label>VM</label>
              <select name="vmid">${state.vms.map((v) => `<option value="${v.id}">${v.id} (${esc(v.name)})</option>`).join("") || `<option value="">No VMs</option>`}</select>
            </div>
            <div class="field-group" style="margin:0;">
              <label>Desired State</label>
              <select name="desired_state"><option value="started">started (Auto-restart)</option><option value="stopped">stopped</option></select>
            </div>
            <button type="submit" class="btn-primary">Add HA Resource</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>VMID</th><th>Desired State</th><th>Max Restart</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${state.ha.map((h) => `<tr><td><strong>${h.vmid}</strong></td><td>${esc(h.desired_state)}</td><td>${h.max_restart}</td><td><span class="status-tag status-running">Active</span></td><td><button type="button" class="btn-danger btn-xs" data-ha-del="${h.vmid}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No HA resources configured.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "firewall") {
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Datacenter Firewall Rules (nftables)</h2>
            <button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button>
          </div>
          <p class="helper-text">Ports 22 (SSH) and 8006 (Cero VE UI) are always protected from lockout.</p>
          <form id="fw-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Direction</label><select name="direction"><option value="IN">IN</option><option value="OUT">OUT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Action</label><select name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Protocol</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option></select></div>
            <div class="field-group" style="margin:0;"><label>Port</label><input name="port" placeholder="e.g. 22, 80, 443" /></div>
            <button type="submit" class="btn-primary">Add Rule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>#</th><th>Dir</th><th>Action</th><th>Proto</th><th>Port</th><th>Remove</th></tr></thead>
          <tbody>${state.firewall.map((r) => `<tr><td>${r.id}</td><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td>${esc(r.protocol)}</td><td>${esc(r.port)}</td><td><button type="button" class="btn-danger btn-xs" data-fw-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No firewall rules configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel"><div class="panel-head"><h2>Firewall Aliases &amp; Security Groups</h2></div>
          <form id="fw-alias-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Alias Name</label><input name="name" required placeholder="lan_net" /></div>
            <div class="field-group" style="margin:0;"><label>IP / CIDR</label><input name="cidr" required placeholder="192.168.1.0/24" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Internal LAN" /></div>
            <button type="submit" class="btn-secondary">Add Alias</button>
          </form>
          <div class="table-wrap" style="margin-bottom:12px;"><table><thead><tr><th>Alias</th><th>CIDR</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.fwAliases.map((a) => `<tr><td><strong>${esc(a.name)}</strong></td><td><code>${esc(a.cidr)}</code></td><td>${esc(a.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-fwalias-del="${esc(a.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No aliases.</td></tr>`}</tbody></table></div>
          <form id="fw-group-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Security Group</label><input name="name" required placeholder="web-server" /></div>
            <div class="field-group" style="margin:0;"><label>Protocol</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option></select></div>
            <div class="field-group" style="margin:0;"><label>Ports</label><input name="ports" required placeholder="80,443" /></div>
            <button type="submit" class="btn-secondary">Add Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Protocol</th><th>Ports</th><th>Action</th></tr></thead>
          <tbody>${state.fwGroups.map((g) => `<tr><td><strong>${esc(g.name)}</strong></td><td><code>${esc(g.protocol)}</code></td><td><code>${esc(g.ports)}</code></td><td><button type="button" class="btn-danger btn-xs" data-fwgroup-del="${esc(g.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No security groups.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel"><div class="panel-head"><h2>Firewall Log (kernel / nftables)</h2></div>
          <div class="shell-box" style="height:140px;">${esc((state.fwLog || []).join("\n") || "No kernel firewall drop logs recorded.")}</div></section>`;
    } else if (state.tab === "backup") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Scheduled Backup Jobs (VM &amp; CT)</h2></div>
          <form id="sched-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Type</label><select name="target_type"><option value="all">All VMs &amp; CTs</option><option value="vm">VM</option><option value="ct">CT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Target VM (optional)</label><select name="vmid"><option value="">All</option>${state.vms.map((v) => `<option value="${v.id}">${v.id} (${esc(v.name)})</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Target Pool</label><select name="target_storage">${state.pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Compression</label><select name="compression"><option value="zstd">zstd</option><option value="gzip">gzip</option></select></div>
            <div class="field-group" style="margin:0;"><label>Interval</label><select name="interval_hours"><option value="1">Hourly (1h)</option><option value="6">Every 6h</option><option value="24" selected>Daily (24h)</option><option value="168">Weekly (7d)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Keep Last / Daily</label><input name="keep_last" type="number" min="1" max="100" value="5" /></div>
            <button type="submit" class="btn-primary">Add Schedule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Target</th><th>Pool / Comp</th><th>Interval</th><th>Retention</th><th>Last Run</th><th>Remove</th></tr></thead>
          <tbody>${state.schedules.map((s) => `<tr><td>${s.id}</td><td>${esc(s.target_type || "vm")}: ${s.vmid ? `VM ${s.vmid}` : (s.ct_name || "All")}</td><td><code>${esc(s.target_storage || "local")}</code> (${esc(s.compression || "zstd")})</td><td>Every ${s.interval_hours}h</td><td>Keep ${s.keep_last || 5}</td><td>${s.last_run ? formatTime(s.last_run) : "Pending"}</td><td><button type="button" class="btn-danger btn-xs" data-sched-del="${s.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="7">No backup schedules configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Remote Backup Target (S3 / rclone / SSH) &amp; AES-256 Encryption</h2></div>
          <form id="remote-bak-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Remote Kind</label><select name="kind"><option value="none" ${(state.remoteBackup?.kind || "none") === "none" ? "selected" : ""}>Disabled</option><option value="s3" ${state.remoteBackup?.kind === "s3" ? "selected" : ""}>S3 / MinIO / R2</option><option value="rclone" ${state.remoteBackup?.kind === "rclone" ? "selected" : ""}>rclone Remote</option><option value="ssh" ${state.remoteBackup?.kind === "ssh" ? "selected" : ""}>SSH / SFTP</option></select></div>
            <div class="field-group" style="margin:0;"><label>Endpoint URL (S3 opt.)</label><input name="endpoint" value="${esc(state.remoteBackup?.endpoint || "")}" placeholder="https://s3.example.com" /></div>
            <div class="field-group" style="margin:0;"><label>Bucket / Remote Path</label><input name="bucket_or_path" value="${esc(state.remoteBackup?.bucket_or_path || "")}" placeholder="my-bucket/cero or root@bak:/backups" /></div>
            <div class="field-group" style="margin:0;"><label>Access Key</label><input name="access_key" value="${esc(state.remoteBackup?.access_key || "")}" placeholder="Optional" /></div>
            <div class="field-group" style="margin:0;"><label>Secret Key</label><input name="secret_key" type="password" value="${esc(state.remoteBackup?.secret_key || "")}" placeholder="Optional" /></div>
            <div class="field-group" style="margin:0;"><label>AES-256 Encryption Passphrase</label><input name="encryption_key" type="password" value="${esc(state.remoteBackup?.encryption_key || "")}" placeholder="Required to encrypt/decrypt .enc" /></div>
            <button type="submit" class="btn-primary">Save Remote &amp; Encryption</button>
          </form>
        </section>`;
    } else if (state.tab === "replication") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>ZFS Storage Replication</h2></div>
          <form id="rep-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required placeholder="rpool/data" /></div>
            <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
            <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required placeholder="rpool/replica" /></div>
            <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
            <button type="submit" class="btn-primary">Add Job</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${state.replications.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs configured.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "sdn") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>SDN VXLAN Overlay VNets</h2><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN (VXLAN)</button></div>
          <form id="sdn-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>VNet Name</label><input name="name" required placeholder="vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>VNI (1-16777215)</label><input name="vni" type="number" min="1" max="16777215" value="100" required /></div>
            <div class="field-group" style="margin:0;"><label>Peer IPs (comma)</label><input name="peers" placeholder="192.168.1.51,192.168.1.52" /></div>
            <div class="field-group" style="margin:0;"><label>CIDR (optional)</label><input name="cidr" placeholder="10.100.0.1/24" /></div>
            <button type="submit" class="btn-secondary">Add VNet</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>VNet</th><th>Zone</th><th>VNI</th><th>Peers</th><th>CIDR</th><th>Action</th></tr></thead>
          <tbody>${state.sdn.map((v) => `<tr><td><strong>${esc(v.name)}</strong></td><td>${esc(v.zone)}</td><td><code>${v.vni}</code></td><td><code>${esc(v.peers || "-")}</code></td><td><code>${esc(v.cidr || "-")}</code></td><td><button type="button" class="btn-danger btn-xs" data-sdn-del="${esc(v.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No SDN VNets configured.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "permissions") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Users (RBAC + Argon2id + 2FA TOTP)</h2></div>
          ${state.lastTotpSecret ? `<div class="notice" style="margin-bottom:10px;">Save 2FA TOTP Base32 Secret now (Authenticator App): <code>${esc(state.lastTotpSecret)}</code></div>` : ""}
          <form id="user-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Username</label><input name="username" required placeholder="ops" /></div>
            <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" required minlength="4" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEAuditor">PVEAuditor (Read-Only)</option></select></div>
            <div class="field-group" style="margin:0;"><label>2FA TOTP</label><select name="enable_totp"><option value="0" selected>Disabled</option><option value="1">Enable TOTP</option></select></div>
            <button type="submit" class="btn-primary">Add User</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Username</th><th>Role</th><th>2FA</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td><code>${esc(u.role)}</code></td><td>${u.totp_enabled ? "TOTP" : "-"}</td><td>${esc(u.comment || "-")}</td><td>${u.username === "root" ? "-" : `<button type="button" class="btn-danger btn-xs" data-user-del="${esc(u.username)}">Remove</button>`}</td></tr>`).join("")}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>API Tokens</h2></div>
          ${state.lastCreatedToken ? `<div class="notice" style="margin-bottom:10px;">Save token secret now (shown once): <code>Authorization: ${esc(state.lastCreatedToken)}</code></div>` : ""}
          <form id="token-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Token Name</label><input name="token_name" required placeholder="terraform" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEAuditor">PVEAuditor</option></select></div>
            <button type="submit" class="btn-primary">Create API Token</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Token ID</th><th>Role</th><th>Created</th><th>Action</th></tr></thead>
          <tbody>${state.tokens.map((tk) => `<tr><td><code>${esc(tk.id)}</code></td><td>${esc(tk.role)}</td><td>${formatTime(tk.created_at)}</td><td><button type="button" class="btn-danger btn-xs" data-token-del="${esc(tk.id)}">Revoke</button></td></tr>`).join("") || `<tr><td colspan="4">No API tokens created.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>External Authentication Realms (LDAP / Active Directory / OIDC)</h2></div>
          <form id="realm-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Realm Name</label><input name="name" required placeholder="corp-ad" /></div>
            <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="ldap">LDAP</option><option value="ad">Active Directory</option><option value="oidc">OpenID Connect (OIDC)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Server / Issuer URL</label><input name="endpoint" required placeholder="ldaps://ad.corp.local or https://sso..." /></div>
            <div class="field-group" style="margin:0;"><label>Base DN / Client ID</label><input name="base_dn_or_client" required placeholder="dc=corp,dc=local" /></div>
            <div class="field-group" style="margin:0;"><label>OIDC Secret (opt.)</label><input name="client_secret" type="password" placeholder="Optional" /></div>
            <button type="submit" class="btn-primary">Add Realm</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Realm</th><th>Type</th><th>Endpoint</th><th>Base DN / Client</th><th>Action</th></tr></thead>
          <tbody>${state.realms.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.kind)}</code></td><td><code>${esc(r.endpoint)}</code></td><td><code>${esc(r.base_dn_or_client)}</code></td><td><button type="button" class="btn-danger btn-xs" data-realm-del="${esc(r.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">Built-in local Argon2 realm active. No external realms configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Object-Level ACLs (Path Permissions)</h2></div>
          <form id="acl-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Object Path</label><input name="path" required placeholder="/vms/100 or /cts/web or /storage/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>User</label><input name="user" required placeholder="ops" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="PVEVMUser">PVEVMUser</option><option value="PVEAdmin">PVEAdmin</option><option value="PVEAuditor">PVEAuditor</option><option value="Administrator">Administrator</option></select></div>
            <button type="submit" class="btn-primary">Add ACL</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Path</th><th>User</th><th>Role</th><th>Action</th></tr></thead>
          <tbody>${state.acls.map((a) => `<tr><td><code>${esc(a.path)}</code></td><td><strong>${esc(a.user)}</strong></td><td><code>${esc(a.role)}</code></td><td><button type="button" class="btn-danger btn-xs" data-acl-del="${a.id}">Remove</button></td></tr>`).join("") || `<tr><td colspan="4">No object-level ACLs configured (global user roles apply).</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Resource Pools (Visible in Pool View)</h2></div>
          <form id="rpool-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Pool Name</label><input name="id" required placeholder="Production" /></div>
            <div class="field-group" style="margin:0;"><label>VM IDs (comma)</label><input name="vms" placeholder="100,101" /></div>
            <div class="field-group" style="margin:0;"><label>CT Names (comma)</label><input name="cts" placeholder="Hermes-Agent" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Prod workloads" /></div>
            <button type="submit" class="btn-primary">Save Pool</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Pool</th><th>VMs</th><th>CTs</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.rpools.map((rp) => `<tr><td><strong>${esc(rp.id)}</strong></td><td><code>${esc((rp.vms || []).join(",") || "-")}</code></td><td><code>${esc((rp.cts || []).join(",") || "-")}</code></td><td>${esc(rp.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-rpool-del="${esc(rp.id)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No resource pools defined.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Global 2FA Policy &amp; Security Audit Trail</h2></div>
          <form id="sec-policy-form" class="field-row" style="margin-bottom:12px;align-items:center;">
            <label class="check-row"><input type="checkbox" name="enforce_2fa" value="1" ${state.secPolicy?.enforce_2fa ? "checked" : ""} /> Enforce 2FA (TOTP) for all non-root users</label>
            <button type="submit" class="btn-secondary btn-sm">Save Policy</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Result</th><th>Detail</th></tr></thead>
          <tbody>${(state.auditLog || []).slice(0, 40).map((ev) => `<tr><td>${formatTime(ev.ts)}</td><td><strong>${esc(ev.user)}</strong></td><td><code>${esc(ev.action)}</code></td><td><code>${esc(ev.target)}</code></td><td><span class="status-tag status-${ev.ok ? "running" : "stopped"}">${ev.ok ? "ok" : "denied"}</span></td><td>${esc(ev.detail || "-")}</td></tr>`).join("") || `<tr><td colspan="6">No audit events recorded yet.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "acme") {
      const a = state.acme || {};
      html = `<section class="panel"><div class="panel-head"><h2>ACME / Let's Encrypt Automatic TLS</h2><button type="button" class="btn-primary btn-sm" id="acme-renew-btn">Order / Renew Certificate</button></div>
        <form id="acme-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Domain (FQDN)</label><input name="domain" value="${esc(a.domain || "")}" placeholder="pve.example.com" required /></div>
          <div class="field-group" style="margin:0;"><label>Email</label><input name="email" type="email" value="${esc(a.email || "")}" placeholder="admin@example.com" required /></div>
          <button type="submit" class="btn-secondary">Save ACME Account</button>
        </form></section>`;
    } else if (state.tab === "notifications") {
      const n = state.notifications || {};
      html = `<section class="panel"><div class="panel-head"><h2>Notifications (Webhook / Alerting)</h2></div>
        <form id="notif-form">
          <div class="field-group"><label>Webhook URL (Slack / Discord / Gotify / ntfy)</label><input name="webhook_url" type="url" value="${esc(n.webhook_url || "")}" placeholder="https://hooks.example.com/cero" /></div>
          <label class="check-row"><input type="checkbox" name="notify_on_backup" value="1" ${n.notify_on_backup !== false ? "checked" : ""} /> Notify on scheduled backup events</label><br/>
          <label class="check-row" style="margin-bottom:12px;"><input type="checkbox" name="notify_on_ha" value="1" ${n.notify_on_ha !== false ? "checked" : ""} /> Notify on HA auto-recovery events</label><br/>
          <button type="submit" class="btn-primary">Save Notification Settings</button>
        </form></section>`;
    } else if (state.tab === "metrics") {
      html = `<section class="panel"><div class="panel-head"><h2>Metric Server (Prometheus Scrape Endpoint)</h2></div>
        <p class="helper-text">Cero VE exposes native Prometheus metrics directly from <code>cero-proxy</code> with zero extra agent overhead:</p>
        <p><code>${esc(window.location.origin)}/metrics</code></p>
        <a class="btn-secondary btn-sm" href="/metrics" target="_blank" rel="noopener">Open /metrics</a></section>`;
    } else {
      html = `<section class="panel"><div class="panel-head"><h2>Storage Pools (Dir / NFS / SMB / ZFS / LVM-Thin)</h2></div>
        <form id="pool-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Pool ID</label><input name="id" required placeholder="nas-nfs" /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="dir">Directory</option><option value="nfs">NFS</option><option value="cifs">SMB / CIFS</option><option value="zfs">ZFS Pool</option><option value="lvmthin">LVM-Thin</option></select></div>
          <div class="field-group" style="margin:0;"><label>Target / Export</label><input name="target" required placeholder="192.168.1.10:/export or //ip/share" /></div>
          <div class="field-group" style="margin:0;"><label>Username (SMB opt.)</label><input name="username" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Password (SMB opt.)</label><input name="password" type="password" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Content</label><input name="content" value="images, backups" /></div>
          <button type="submit" class="btn-primary">Add Storage</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Target</th><th>Mountpoint</th><th>Content</th><th>Action</th></tr></thead>
        <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.target)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td>${p.id === "local" ? "-" : `<button type="button" class="btn-danger btn-xs" data-pool-del="${esc(p.id)}">Remove</button>`}</td></tr>`).join("")}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Detected ZFS Pools (zpool list)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Alloc</th><th>Free</th><th>Health</th></tr></thead>
        <tbody>${state.zfsPools.map((z) => `<tr><td><strong>${esc(z.name)}</strong></td><td>${esc(z.size)}</td><td>${esc(z.alloc)}</td><td>${esc(z.free)}</td><td><span class="status-tag status-running">${esc(z.health)}</span> <button type="button" class="btn-secondary btn-xs" data-zfs-scrub="${esc(z.name)}">Scrub</button></td></tr>`).join("") || `<tr><td colspan="5">No ZFS pools detected on host.</td></tr>`}</tbody></table></div>
        <form id="zfs-snap-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>ZFS Dataset</label><input name="dataset" placeholder="rpool/data" required /></div>
          <div class="field-group" style="margin:0;"><label>Snapshot Name</label><input name="name" placeholder="pre-upgrade" required /></div>
          <button type="submit" class="btn-secondary">Take ZFS Snapshot</button>
        </form>
        ${state.zfsSnaps.length ? `<div class="table-wrap" style="margin-top:8px;"><table><thead><tr><th>ZFS Snapshots</th></tr></thead><tbody>${state.zfsSnaps.map((s) => `<tr><td><code>${esc(s)}</code></td></tr>`).join("")}</tbody></table></div>` : ""}
        <form id="zfs-create-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Create ZFS Pool Name</label><input name="name" placeholder="tank" required /></div>
          <div class="field-group" style="margin:0;"><label>RAID Level</label><select name="raid_level"><option value="single">Single</option><option value="mirror">Mirror (RAID1)</option><option value="raidz">RAIDZ1</option><option value="raidz2">RAIDZ2</option></select></div>
          <div class="field-group" style="margin:0;"><label>Devices (comma)</label><input name="devices" placeholder="/dev/sdb,/dev/sdc" required /></div>
          <button type="submit" class="btn-primary">Create ZFS Pool</button>
        </form></section>
        <section class="panel"><div class="panel-head"><h2>LVM-Thin Storage Pools</h2></div>
          <form id="lvmthin-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>VG / Pool Name</label><input name="name" placeholder="vg-data" required /></div>
            <div class="field-group" style="margin:0;"><label>Block Device</label><input name="device" placeholder="/dev/sdd" required /></div>
            <button type="submit" class="btn-secondary">Create LVM-Thin</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>VG</th><th>Thinpool LV</th><th>Size</th><th>Data %</th></tr></thead>
          <tbody>${state.lvmThin.map((l) => `<tr><td><strong>${esc(l.vg)}</strong></td><td><code>${esc(l.lv)}</code></td><td>${esc(l.size)}</td><td>${esc(l.data_pct)}%</td></tr>`).join("") || `<tr><td colspan="4">No LVM-Thin pools detected.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>iSCSI SAN Initiator (open-iscsi)</h2></div>
          <form id="iscsi-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Portal (IP:Port)</label><input name="portal" placeholder="192.168.1.50:3260" required /></div>
            <div class="field-group" style="margin:0;"><label>Target IQN (optional, auto-discovers)</label><input name="iqn" placeholder="iqn.2026-01.lan:target0" /></div>
            <button type="submit" class="btn-secondary">Discover &amp; Login</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Transport</th><th>Portal</th><th>Target IQN</th><th>Action</th></tr></thead>
          <tbody>${(state.iscsi || []).map((s) => `<tr><td><code>${esc(s.transport)}</code></td><td><code>${esc(s.portal)}</code></td><td><code>${esc(s.iqn)}</code></td><td><button type="button" class="btn-danger btn-xs" data-iscsi-logout="${esc(s.portal)}|${esc(s.iqn)}">Logout</button></td></tr>`).join("") || `<tr><td colspan="4">No active iSCSI sessions.</td></tr>`}</tbody></table></div></section>`;
    }
  } else if (state.scopeType === "node") {
    heading = `Node '${host}' - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    toolbar.innerHTML = `<button type="button" class="btn-secondary btn-sm" id="node-quick-shell">Shell</button>
      <button type="button" class="btn-secondary btn-sm" data-node-power="reboot">Reboot</button>
      <button type="button" class="btn-danger btn-sm" data-node-power="shutdown">Shutdown</button>`;
    if (state.tab === "summary") {
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      html = `
        <section class="panel">
          <div class="panel-head"><h2>${esc(host)}</h2><span class="status-tag status-running">${t?.kvm_available ? "KVM Enabled" : "QEMU Mode"}</span></div>
          <div class="gauge-grid" style="margin-bottom:12px;">
            ${renderRingGauge("CPU Usage", t?.cpu_usage_pct || 0, `${t?.cpu_cores || 0} Cores`, "#17e8c4")}
            ${renderRingGauge("RAM Usage", memPct, `${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}`, "#5b6ef5")}
            ${renderRingGauge("HD Space", diskPct, `${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}`, "#17e8c4")}
          </div>
          <div class="spec-grid">
            <table class="kv-table"><tbody>
              <tr><td>Kernel Version</td><td><code>${esc(t?.kernel || "-")}</code></td></tr>
              <tr><td>Cero VE Version</td><td><code>cero-ve ${esc(state.version || "1.0.2")} (100% Rust)</code></td></tr>
              <tr><td>Uptime</td><td>${formatUptime(t?.uptime_secs)}</td></tr>
            </tbody></table>
            <table class="kv-table"><tbody>
              <tr><td>Virtualization</td><td>${t?.kvm_available ? "KVM Hardware Assisted" : "QEMU TCG Software"}</td></tr>
              <tr><td>Linux Bridges</td><td><code>${esc((t?.bridges || ["vmbr0"]).join(", "))}</code></td></tr>
              <tr><td>Active Daemons</td><td><code>cero-proxy, cero-daemon, cero-statd, cero-ha</code></td></tr>
            </tbody></table>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Real-Time Performance (${esc((state.historyRange || "hour").toUpperCase())})</h2>
            <div class="action-row">
              <button type="button" class="${state.historyRange === "hour" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="hour">Live / Hour</button>
              <button type="button" class="${state.historyRange === "day" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="day">Day (24h)</button>
              <button type="button" class="${state.historyRange === "week" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="week">Week (7d)</button>
            </div></div>
          <div class="metric-grid">
            ${renderSvgChart("CPU Usage (%)", state.history.map((p) => p.cpu_pct), 100, "#17e8c4", "%")}
            ${renderSvgChart("Memory Usage (%)", state.history.map((p) => p.mem_pct), 100, "#5b6ef5", "%")}
            ${renderSvgChart("Network RX (KB/s)", state.history.map((p) => p.net_rx_kbs), null, "#17e8c4", " KB/s")}
          </div>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "network") {
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Network Interfaces &amp; Linux Bridges</h2>
            <button type="button" class="btn-primary btn-sm" id="apply-net-btn">Apply Configuration (ifreload)</button>
          </div>
          <form id="add-bridge-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Bridge Name</label><input name="name" required placeholder="vmbr1" /></div>
            <div class="field-group" style="margin:0;"><label>Bridge Ports</label><input name="ports" placeholder="none or enp0s8" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="cidr" placeholder="10.10.0.1/24" /></div>
            <div class="field-group" style="margin:0;"><label>Gateway</label><input name="gateway" placeholder="10.10.0.254" /></div>
            <label class="check-row" style="margin-bottom:6px;"><input type="checkbox" name="vlan_aware" value="1" /> VLAN aware</label>
            <button type="submit" class="btn-secondary">Create Bridge</button>
          </form>
          <form id="add-bond-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Linux Bond</label><input name="name" required placeholder="bond0" /></div>
            <div class="field-group" style="margin:0;"><label>Slaves</label><input name="slaves" required placeholder="enp0s3 enp0s8" /></div>
            <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode"><option value="802.3ad">LACP (802.3ad)</option><option value="active-backup">Active-Backup</option><option value="balance-rr">Balance-RR</option></select></div>
            <button type="submit" class="btn-secondary">Create Bond</button>
          </form>
          <form id="add-vlan-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Linux VLAN</label><input name="name" required placeholder="vmbr0.10" /></div>
            <div class="field-group" style="margin:0;"><label>Raw Device</label><input name="raw_device" placeholder="vmbr0" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="cidr" placeholder="10.10.10.1/24" /></div>
            <button type="submit" class="btn-secondary">Create VLAN</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>State</th><th>MAC</th><th>IPv4</th><th>Action</th></tr></thead>
          <tbody>${state.interfaces.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td>${esc(n.kind)}</td><td><span class="status-tag status-${n.state === "UP" ? "running" : "stopped"}">${esc(n.state)}</span></td><td><code>${esc(n.mac)}</code></td><td><code>${esc((n.ipv4 || []).join(", ") || "-")}</code></td><td>${n.name === "vmbr0" ? "-" : `<button type="button" class="btn-danger btn-xs" data-net-del="${esc(n.name)}">Remove</button>`}</td></tr>`).join("") || `<tr><td colspan="6">No interfaces detected.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "shell") {
      html = renderShellPane("host");
    } else if (state.tab === "services") {
      html = `<section class="panel"><div class="panel-head"><h2>System Services</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Service</th><th>Status</th><th>Boot</th><th>Description</th><th>Actions</th></tr></thead>
        <tbody>${state.services.map((s) => `<tr><td><code>${esc(s.name)}</code></td><td><span class="status-tag status-${s.active === "active" ? "running" : "stopped"}">${esc(s.active)}</span></td><td>${esc(s.enabled)}</td><td>${esc(s.description)}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-svc-act="restart" data-svc-name="${esc(s.name)}">Restart</button><button type="button" class="btn-secondary btn-xs" data-svc-act="start" data-svc-name="${esc(s.name)}">Start</button><button type="button" class="btn-danger btn-xs" data-svc-act="stop" data-svc-name="${esc(s.name)}">Stop</button></div></td></tr>`).join("") || `<tr><td colspan="5">No services reported.</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Host Time, DNS &amp; Hosts</h2><div class="action-row"><span class="helper-text" style="margin:0;"><code>${esc(state.sysInfo?.time || "")}</code></span><button type="button" class="btn-secondary btn-xs" data-toggle-drawer="host-sys-edit">Edit DNS / Hosts / Timezone</button></div></div>
        ${state.openDrawer === "host-sys-edit" ? `<form id="host-sys-form" class="drawer-form">
          <div class="field-group"><label>Timezone (e.g. Asia/Jakarta, UTC)</label><input name="timezone" placeholder="Asia/Jakarta" /></div>
          <div class="field-row">
            <div class="field-group"><label>DNS (/etc/resolv.conf)</label><textarea name="dns" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.dns || "")}</textarea></div>
            <div class="field-group"><label>Hosts (/etc/hosts)</label><textarea name="hosts" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.hosts || "")}</textarea></div>
          </div>
          <button type="submit" class="btn-primary">Save Host Settings</button>
        </form>` : ""}
        <div class="spec-grid">
          <div class="metric-block"><div class="metric-label"><span>DNS (/etc/resolv.conf)</span></div><pre style="margin:0;font-family:var(--font-mono);font-size:0.78rem;white-space:pre-wrap;">${esc(state.sysInfo?.dns || "-")}</pre></div>
          <div class="metric-block"><div class="metric-label"><span>Hosts (/etc/hosts)</span></div><pre style="margin:0;font-family:var(--font-mono);font-size:0.78rem;white-space:pre-wrap;">${esc(state.sysInfo?.hosts || "-")}</pre></div>
        </div></section>`;
    } else if (state.tab === "syslog") {
      html = `<section class="panel"><div class="panel-head"><h2>System Log (journalctl)</h2><button type="button" class="btn-secondary btn-sm" id="refresh-syslog-btn">Refresh</button></div>
        <div class="shell-box" style="height:420px;">${esc((state.syslog || []).join("\n") || "Click Refresh to load journalctl entries.")}</div></section>`;
    } else if (state.tab === "updates") {
      html = `<section class="panel"><div class="panel-head"><h2>APT Package Updates</h2>
        <div class="action-row">${state.upgrading ? `<span class="status-tag status-running">Upgrading in background...</span>` : ""}<button type="button" class="btn-secondary btn-sm" id="refresh-apt-btn">Refresh (apt-get update)</button><button type="button" class="btn-primary btn-sm" id="upgrade-apt-btn" ${state.upgrading ? "disabled" : ""}>${state.upgrading ? "Upgrading..." : "Upgrade All"}</button></div></div>
        <p class="helper-text">Cero VE Repository: <code>deb [trusted=yes] https://cerosphere.github.io/Cero-VE/apt ./</code> + Debian 13 <code>trixie-security</code> (No-Subscription, Free Forever)</p>
        <div class="table-wrap"><table><thead><tr><th>Upgradable Packages (${state.updates.length})</th></tr></thead>
        <tbody>${state.updates.map((u) => `<tr><td><code>${esc(u)}</code></td></tr>`).join("") || `<tr><td>System is up to date.</td></tr>`}</tbody></table></div>
        ${state.upgrading || state.upgradeLog.length ? `<div style="margin-top:12px;"><div class="metric-label"><span>Live Upgrade Log (systemd-run)</span><span>${state.upgrading ? "Running" : "Last Run"}</span></div><div class="shell-box" style="height:200px;">${esc(state.upgradeLog.join("\n") || "Starting apt-get upgrade...")}</div></div>` : ""}</section>`;
    } else if (state.tab === "tasks") {
      html = `<section class="panel"><div class="panel-head"><h2>Node Task History</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${state.tasks.map((tk) => `<tr><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.kind)}</code></td><td><code>${esc(tk.target || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" ? "running" : "stopped"}">${esc(tk.status)}</span></td><td>${esc(tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="5">No tasks recorded yet.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "ceph") {
      const c = state.ceph || { installed: false, health: "UNKNOWN", summary: "Loading Ceph status..." };
      html = `<section class="panel"><div class="panel-head"><h2>Ceph Distributed Storage (MON / MGR / OSD / RBD / CephFS)</h2>
        <div class="action-row"><span class="status-tag status-${c.health === "HEALTH_OK" ? "running" : "stopped"}">${esc(c.health)}</span>${c.installed ? `<button type="button" class="btn-secondary btn-sm" id="ceph-boot-btn">Bootstrap MON + MGR</button>` : `<button type="button" class="btn-primary btn-sm" id="ceph-install-btn">Install Ceph</button>`}</div></div>
        <div class="shell-box" style="height:180px;">${esc(c.summary)}</div>
        ${c.installed ? `<form id="ceph-osd-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create OSD on Block Device</label><input name="device" required placeholder="/dev/sdb" /></div><button type="submit" class="btn-primary">Create OSD</button></form>
        <form id="ceph-pool-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create RBD Pool</label><input name="name" required placeholder="ceph-vm" /></div><div class="field-group" style="margin:0;"><label>PG Num</label><input name="pg_num" type="number" min="8" max="512" value="32" /></div><button type="submit" class="btn-secondary">Create Pool</button></form>
        <form id="ceph-fs-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create CephFS (MDS + Shared Storage)</label><input name="name" required placeholder="cephfs" /></div><button type="submit" class="btn-secondary">Create CephFS</button></form>
        <div class="table-wrap" style="margin-top:10px;"><table><thead><tr><th>Pool ID</th><th>Pool Name</th></tr></thead><tbody>${(state.cephPools || []).map((p) => `<tr><td>${esc(p.id)}</td><td><strong>${esc(p.name)}</strong></td></tr>`).join("") || `<tr><td colspan="2">No Ceph pools yet.</td></tr>`}</tbody></table></div>` : ""}
        </section>`;
    } else if (state.tab === "pci") {
      html = `<section class="panel"><div class="panel-head"><h2>Host PCIe / GPU Devices (VFIO Passthrough)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>BDF Address</th><th>Device</th></tr></thead>
        <tbody>${state.pciDevices.map((d) => `<tr><td><code>${esc(d.bdf)}</code></td><td>${esc(d.description)}</td></tr>`).join("") || `<tr><td colspan="2">No PCI devices reported (lspci).</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "smb") {
      const s = state.smb || { installed: false, active: false, shares: [], users: [] };
      const hostIp = window.location.hostname || "cerove";
      html = `<section class="panel">
        <div class="panel-head">
          <h2>NAS / SMB Shares (Samba)</h2>
          <div class="action-row">
            <span class="status-tag status-${s.active ? "running" : "stopped"}">${s.installed ? (s.active ? "Samba Active" : "Samba Stopped") : "Not Installed"}</span>
            ${s.installed ? "" : `<button type="button" class="btn-primary btn-sm" id="smb-install-btn">Install Samba</button>`}
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="smb-add">+ Add Share</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="smb-user">+ SMB User</button>
          </div>
        </div>
        <p class="helper-text">Windows / Mac / Mobile Path: <code>\\\\${esc(hostIp)}\\&lt;share-name&gt;</code> &nbsp;|&nbsp; Workgroup: <code>WORKGROUP</code></p>
        ${state.openDrawer === "smb-add" ? `<form id="smb-share-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Share Name</label><input name="name" required placeholder="media" /></div>
          <div class="field-group" style="margin:0;"><label>Directory / Mounted Disk</label><input name="path" required placeholder="/mnt/cero-disks/media" list="mounted-paths-list" /><datalist id="mounted-paths-list">${state.pools.map((p) => `<option value="${esc(p.mountpoint)}"></option>`).join("")}</datalist></div>
          <div class="field-group" style="margin:0;"><label>Access</label><select name="guest_ok"><option value="1">Public (Guest)</option><option value="0">Private (SMB User)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Permission</label><select name="read_only"><option value="0">Read / Write</option><option value="1">Read Only</option></select></div>
          <div class="field-group" style="margin:0;"><label>Valid Users (if Private)</label><input name="valid_users" placeholder="nasadmin" /></div>
          <button type="submit" class="btn-primary">Create Share</button>
        </form>` : ""}
        ${state.openDrawer === "smb-user" ? `<form id="smb-user-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>SMB Username</label><input name="username" required placeholder="nasadmin" /></div>
          <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" required minlength="4" /></div>
          <button type="submit" class="btn-primary">Save SMB User</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Share Name</th><th>Path</th><th>Access</th><th>Permission</th><th>Action</th></tr></thead>
        <tbody>${(s.shares || []).map((sh) => `<tr><td><strong>${esc(sh.name)}</strong></td><td><code>${esc(sh.path)}</code></td><td>${sh.guest_ok ? "Public (Guest)" : `Private (${esc(sh.valid_users || "auth")})`}</td><td>${sh.read_only ? "Read Only" : "Read / Write"}</td><td><button type="button" class="btn-danger btn-xs" data-smb-del="${esc(sh.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No SMB shares yet. Click <strong>+ Add Share</strong> to turn any disk or folder into a NAS share.</td></tr>`}</tbody></table></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>SMB Users (Windows / Mac Authentication)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Username</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${(s.users || []).map((u) => `<tr><td><strong>${esc(u)}</strong></td><td><span class="status-tag status-running">Active</span></td><td><button type="button" class="btn-danger btn-xs" data-smb-user-del="${esc(u)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No private SMB users created.</td></tr>`}</tbody></table></div>
      </section>`;
    } else {
      const sub = state.diskSubTab || "physical";
      const unmounted = state.detailedDisks.filter((d) => d.mountpoint === "-" || !d.mountpoint);
      html = `<section class="panel">
        <div class="panel-head">
          <h2>Disks, S.M.A.R.T &amp; RAID Storage</h2>
          <div class="action-row">
            <button type="button" class="btn-secondary btn-sm" id="scan-raid-btn">Scan &amp; Import RAID</button>
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="raid-create">+ Create RAID</button>
          </div>
        </div>
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${sub === "physical" ? "active" : ""}" data-disk-sub="physical">Physical Disks &amp; Import</button>
          <button type="button" class="sub-tab ${sub === "raid" ? "active" : ""}" data-disk-sub="raid">RAID Arrays (mdadm / Btrfs / ZFS)</button>
          <button type="button" class="sub-tab ${sub === "mounted" ? "active" : ""}" data-disk-sub="mounted">Mounted Storage Pools</button>
        </div>
        ${state.openDrawer === "raid-create" ? `<form id="raid-create-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Array / Pool Name</label><input name="name" required placeholder="nas-raid1" /></div>
          <div class="field-group" style="margin:0;"><label>Engine</label><select name="engine"><option value="mdadm">mdadm (Linux RAID)</option><option value="btrfs">Btrfs Native RAID</option><option value="zfs">ZFS Pool</option></select></div>
          <div class="field-group" style="margin:0;"><label>RAID Level</label><select name="level"><option value="raid1">RAID 1 / Mirror</option><option value="raid0">RAID 0 (Stripe)</option><option value="raid5">RAID 5 / RAIDZ</option><option value="raid6">RAID 6 / RAIDZ2</option><option value="raid10">RAID 10</option><option value="mirror">ZFS Mirror</option><option value="raidz">ZFS RAIDZ1</option></select></div>
          <div class="field-group" style="margin:0;"><label>Devices (comma, min 2)</label><input name="devices" required placeholder="/dev/sdb,/dev/sdc" /></div>
          <button type="submit" class="btn-primary">Create RAID</button>
        </form>` : ""}
        ${
          sub === "raid"
            ? `<div class="table-wrap"><table><thead><tr><th>Array / Pool</th><th>Engine</th><th>Level</th><th>Devices</th><th>Capacity</th><th>Status</th></tr></thead>
               <tbody>${state.raidArrays.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.engine)}</code></td><td>${esc(r.level)}</td><td><code>${esc(r.devices)}</code></td><td>${esc(r.capacity)}</td><td><span class="status-tag status-running">${esc(r.status)}</span></td></tr>`).join("") || `<tr><td colspan="6">No RAID arrays detected. Click <strong>Scan &amp; Import RAID</strong> (TrueNAS / ZimaOS / FygoOS) or <strong>+ Create RAID</strong>.</td></tr>`}</tbody></table></div>`
            : sub === "mounted"
            ? `<div class="table-wrap"><table><thead><tr><th>Pool ID</th><th>Type</th><th>Mountpoint</th><th>Content</th><th>Action</th></tr></thead>
               <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td><button type="button" class="btn-secondary btn-xs" data-quick-smb="${esc(p.id)}|${esc(p.mountpoint)}">Share via SMB</button></td></tr>`).join("")}</tbody></table></div>`
            : `<div class="table-wrap"><table><thead><tr><th>Device</th><th>Size</th><th>Type</th><th>Format</th><th>Mountpoint</th><th>Model</th><th>Actions</th></tr></thead>
               <tbody>${state.detailedDisks.map((d) => `<tr>
                 <td><code>${esc(d.path)}</code></td><td>${esc(d.size)}</td><td>${esc(d.disk_type)}</td><td><code>${esc(d.fstype)}</code></td><td><code>${esc(d.mountpoint)}</code></td><td>${esc(d.model)}</td>
                 <td><div class="action-row">
                   ${d.kind === "disk" ? `<button type="button" class="btn-secondary btn-xs" data-disk-detail="${esc(d.path)}">Detail / SMART</button>` : ""}
                   ${d.mountpoint === "-" && d.fstype !== "-" ? `<button type="button" class="btn-primary btn-xs" data-disk-mount="${esc(d.path)}|${esc(d.name)}">Import &amp; Mount</button>` : ""}
                   ${d.mountpoint === "-" ? `<button type="button" class="btn-danger btn-xs" data-disk-fmt="${esc(d.path)}">Format</button>` : ""}
                 </div></td></tr>`).join("") || `<tr><td colspan="7">No block disks detected (${unmounted.length}).</td></tr>`}</tbody></table></div>`
        }
      </section>`;
    }
  } else if (state.scopeType === "vm") {
    const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
    if (!vm) {
      html = `<section class="panel"><p class="helper-text">VM not found.</p></section>`;
    } else {
      heading = `VM ${vm.id} (${vm.name}) - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
      toolbar.innerHTML = vm.status === "running"
        ? `<button type="button" class="btn-primary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="pause" data-vm-id="${vm.id}">Pause</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="resume" data-vm-id="${vm.id}">Resume</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="reset" data-vm-id="${vm.id}">Reset</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="hibernate" data-vm-id="${vm.id}">Hibernate</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
        : `${vm.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${vm.id}">Start</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-clone="${vm.id}">Clone</button>
           ${vm.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-vm-tpl="${vm.id}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-del="${vm.id}">Remove</button>`;

      if (state.tab === "summary") {
        const vmStore = vm.storage || "local";
        const running = vm.status === "running";
        const vh = state.vmHistory[vm.id] || { cpu: [0], mem: [0], io: [0], cpuPct: 0 };
        const hostNet = (state.history || []).map((p) => Number((p.net_rx_kbps || 0).toFixed(1)));
        const vcpuCount = (vm.sockets || 1) * vm.cores;
        const cpuPct = running ? (vh.cpuPct || 0) : 0;
        const memUsedB = running ? (vm.mem_used_bytes || 0) : 0;
        const memPct = running ? Math.min(100, pct(memUsedB, vm.memory_mb * 1024 * 1024)) : 0;
        const diskTotalB = (vm.disk_gb || 1) * 1073741824;
        const diskUsedB = vm.disk_used_bytes || 0;
        const diskPct = Math.min(100, pct(diskUsedB, diskTotalB));
        const haEntry = (state.ha || []).find((h) => Number(h.vmid) === Number(vm.id));
        const haLabel = haEntry ? `${haEntry.desired_state} (enabled)` : "none";
        html = `<div class="spec-grid" style="margin-bottom:12px;">
          <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${esc(vm.status)}">${running ? "Running" : "Stopped"}</span></div>
            <table class="kv-table"><tbody>
              <tr><td>Status</td><td><strong>${running ? "running" : "stopped"}</strong></td></tr>
              <tr><td>HA State</td><td>${esc(haLabel)}</td></tr>
              <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
              <tr><td>Uptime</td><td>${running ? formatUptime(vm.uptime_secs || 0) : "-"}</td></tr>
              <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${vcpuCount} CPU(s) (<code>${esc(vm.cpu_type)}</code>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
              <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of <strong>${vm.memory_mb} MiB</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
              <tr><td>Bootdisk size</td><td>${diskPct}% (${formatBytes(diskUsedB)} of <strong>${vm.disk_gb} GiB</strong>) · <code>${esc(vmStore)}:${esc(vm.disk_bus)}0</code><div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div></td></tr>
              <tr><td>Network</td><td><code>${esc(vm.bridge)}</code>${vm.vlan ? ` (VLAN ${vm.vlan})` : ""} · VNC <code>${vm.vnc_port}</code></td></tr>
              <tr><td>IPs (Guest Agent)</td><td><code>${esc((vm.guest_ips || []).join(", ") || (vm.agent ? "Waiting for qemu-guest-agent..." : "Agent disabled"))}</code></td></tr>
              <tr><td>Security / Features</td><td>${vm.tpm2 ? "TPM 2.0 Enabled" : "No TPM"} · ${vm.agent ? "QGA Active" : "QGA Off"}</td></tr>
            </tbody></table></section>
          ${renderNotesPanel()}
        </div>
        <section class="panel"><div class="panel-head"><h2>Performance Graphs</h2><span class="helper-text" style="margin:0;">Real-time per-VM telemetry (/proc/${vm.pid || "-"})</span></div>
          <div class="spec-grid">
            ${renderSvgChart("CPU usage (%)", vh.cpu.length > 1 ? vh.cpu : [cpuPct, cpuPct], 100, "#007368", "%")}
            ${renderSvgChart("Memory usage (%)", vh.mem.length > 1 ? vh.mem : [memPct, memPct], 100, "#2563eb", "%")}
            ${renderSvgChart("Disk IO (KB/s)", vh.io.length > 1 ? vh.io : [0, 0], 0, "#7c3aed", " KB/s")}
            ${renderSvgChart("Network traffic (KB/s)", running && hostNet.length ? hostNet : [0, 0], 0, "#d97706", " KB/s")}
          </div>
        </section>`;
      } else if (state.tab === "console") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Console (noVNC / Serial0 xterm.js)</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-inline-vnc="${vm.id}">Connect noVNC</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-serial="${vm.id}">Serial0 (xterm.js)</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-cad">Ctrl+Alt+Del</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Pop-out Modal</button>
          </div></div>
          ${state.shellTarget === `serial:${vm.id}` ? renderShellPane(`serial:${vm.id}`) : `<div id="inline-vnc-screen" class="vnc-screen" style="height:460px;"></div>`}
          <p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">${vm.status === "running" ? `Ready on VNC port ${vm.vnc_port} &amp; Serial0 socket. Click 'Connect noVNC' or 'Serial0 (xterm.js)'.` : `Start VM ${vm.id} first to open console.`}</p></section>`;
      } else if (state.tab === "monitor") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} QEMU Monitor (HMP / QMP)</h2></div>
          <div class="shell-box" style="height:260px;margin-bottom:10px;">${esc(state.monitorLog || "Type a QEMU monitor command below (e.g. info status, info block, info network, info balloon, sendkey ctrl-alt-delete)")}</div>
          <form id="vm-monitor-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>Monitor Command</label><input name="command" required placeholder="info status" /></div>
            <button type="submit" class="btn-primary">Execute</button>
          </form></section>`;
      } else if (state.tab === "options") {
        html = `<section class="panel"><div class="panel-head"><h2>VM Options</h2>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-opt">Edit</button></div>
          ${state.openDrawer === "vm-opt" ? `<form id="vm-options-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Name</label><input name="name" value="${esc(vm.name)}" required /></div>
            <div class="field-group" style="margin:0;"><label>CPU Type</label><select name="cpu_type"><option value="host" ${vm.cpu_type === "host" ? "selected" : ""}>host</option><option value="qemu64" ${vm.cpu_type === "qemu64" ? "selected" : ""}>qemu64</option></select></div>
            <div class="field-group" style="margin:0;"><label>Boot Order</label><select name="boot_order"><option value="dc" ${(vm.boot_order || "dc") === "dc" ? "selected" : ""}>CD-ROM, Disk (dc)</option><option value="cd" ${vm.boot_order === "cd" ? "selected" : ""}>Disk, CD-ROM (cd)</option><option value="c" ${vm.boot_order === "c" ? "selected" : ""}>Disk only (c)</option><option value="nc" ${vm.boot_order === "nc" ? "selected" : ""}>Network PXE, Disk (nc)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Display</label><select name="display"><option value="std" ${(vm.display || "std") === "std" ? "selected" : ""}>Standard VGA</option><option value="virtio" ${vm.display === "virtio" ? "selected" : ""}>VirtIO-GPU</option><option value="qxl" ${vm.display === "qxl" ? "selected" : ""}>QXL / SPICE</option><option value="serial0" ${vm.display === "serial0" ? "selected" : ""}>Serial Terminal</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${vm.onboot ? "selected" : ""}>Yes</option><option value="0" ${!vm.onboot ? "selected" : ""}>No</option></select></div>
            <button type="submit" class="btn-primary">Save</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr><td>Name</td><td><strong>${esc(vm.name)}</strong></td></tr>
            <tr><td>Start at boot</td><td>${vm.onboot ? "Yes" : "No"}</td></tr>
            <tr><td>Boot Order</td><td><code>${esc(vm.boot_order || "dc")}</code></td></tr>
            <tr><td>Display</td><td><code>${esc(vm.display || "std")}</code></td></tr>
            <tr><td>CPU Type</td><td><code>${esc(vm.cpu_type)}</code></td></tr>
            <tr><td>Machine / BIOS</td><td><code>${esc(vm.machine)} / ${esc(vm.bios)}</code></td></tr>
            <tr><td>QEMU Guest Agent / TPM 2.0</td><td>${vm.agent ? "QGA On" : "QGA Off"} · ${vm.tpm2 ? "TPM 2.0 On" : "TPM Off"}</td></tr>
            <tr><td>Template</td><td>${vm.is_template ? "Yes (Read-Only)" : "No"}</td></tr>
          </tbody></table></div></section>`;
      } else if (state.tab === "hardware") {
        const bridges = t?.bridges || ["vmbr0"];
        html = `<section class="panel"><div class="panel-head"><h2>Hardware</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="vm-hw">Edit</button>
            ${vm.status === "running" ? `<button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-hotplug">Live Hotplug</button>` : ""}
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-disk">Add Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-resize">Resize Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-move">Move Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-import">Import Disk</button>
          </div></div>
          ${state.openDrawer === "vm-hw" ? `<form id="edit-vm-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>BIOS</label><select name="bios"><option value="seabios" ${vm.bios === "seabios" ? "selected" : ""}>SeaBIOS</option><option value="ovmf" ${vm.bios === "ovmf" ? "selected" : ""}>OVMF (UEFI)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${vm.bridge === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>CD/DVD (ISO)</label><select name="iso"><option value="">None</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Extra NICs (comma)</label><input name="extra_nics" value="${esc((vm.extra_nics || []).join(","))}" placeholder="vmbr1,vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>PCIe BDF (comma)</label><input name="pci_devices" value="${esc((vm.pci_devices || []).join(","))}" placeholder="0000:01:00.0" /></div>
            <div class="field-group" style="margin:0;"><label>USB Passthrough (vid:pid)</label><input name="usb_devices" value="${esc((vm.usb_devices || []).join(","))}" placeholder="046d:c52b" /></div>
            <div class="field-group" style="margin:0;"><label>VirtIO-FS Host Paths</label><input name="virtiofs_shares" value="${esc((vm.virtiofs_shares || []).join(","))}" placeholder="/mnt/cero-disks/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>Disk TRIM/Discard</label><select name="discard"><option value="1" ${vm.discard !== false ? "selected" : ""}>Enabled (unmap)</option><option value="0" ${vm.discard === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="${vm.io_mbps || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>IOPS Limit (0=unlim)</label><input name="io_iops" type="number" min="0" value="${vm.io_iops || 0}" /></div>
            <button type="submit" class="btn-primary">Apply</button>
          </form>` : ""}
          ${state.openDrawer === "vm-hotplug" ? `<form id="vm-hotplug-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Live RAM Target (MiB via Balloon)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>Live vCPU Cores (Up-scale)</label><input name="cores" type="number" min="${vm.cores}" max="128" value="${vm.cores}" /></div>
            <button type="submit" class="btn-primary">Apply Live (No Reboot)</button>
          </form>` : ""}
          ${state.openDrawer === "vm-move" ? `<form id="move-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Target Storage Pool</label><select name="storage">${state.pools.map((p) => `<option value="${esc(p.id)}" ${(vm.storage || "local") === p.id ? "selected" : ""}>${esc(p.id)} (${esc(p.kind)})</option>`).join("")}</select></div>
            <button type="submit" class="btn-primary">Move Disk</button>
          </form>` : ""}
          ${state.openDrawer === "vm-disk" ? `<form id="add-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Extra Disk Size (GiB)</label><input name="size_gb" type="number" min="1" value="20" /></div>
            <button type="submit" class="btn-primary">Attach Disk</button>
          </form>` : ""}
          ${state.openDrawer === "vm-resize" ? `<form id="resize-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Increment Primary Disk (+GiB)</label><input name="size_gb" type="number" min="1" value="10" /></div>
            <button type="submit" class="btn-primary">Resize</button>
          </form>` : ""}
          ${state.openDrawer === "vm-import" ? `<form id="import-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source Disk Path (.vmdk / .vdi / .vhdx / .raw / .img)</label><input name="source_path" required placeholder="/mnt/cero-disks/nas/vm.vmdk" /></div>
            <button type="submit" class="btn-primary">Convert &amp; Attach</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr><td>Memory</td><td><strong>${vm.memory_mb} MiB</strong></td></tr>
            <tr><td>Processors</td><td>${(vm.sockets || 1) * vm.cores} (${vm.sockets || 1} sockets, ${vm.cores} cores) [<code>${esc(vm.cpu_type)}</code>]</td></tr>
            <tr><td>BIOS</td><td>${vm.bios === "ovmf" ? "OVMF (UEFI)" : "Default (SeaBIOS)"}</td></tr>
            <tr><td>Machine</td><td><code>${esc(vm.machine)}</code></td></tr>
            <tr><td>CD/DVD Drive (ide2)</td><td><code>${esc(vm.iso || "none")}</code></td></tr>
            <tr><td>Hard Disk (${esc(vm.disk_bus)}0)</td><td><code>${esc(vm.storage || "local")}:vm-${vm.id}.qcow2,size=${vm.disk_gb}G</code></td></tr>
            ${(vm.extra_disks || []).map((sz, i) => `<tr><td>Hard Disk (${esc(vm.disk_bus)}${i + 1})</td><td><code>${esc(vm.storage || "local")}:vm-${vm.id}-disk-${i + 1}.qcow2,size=${sz}G</code></td></tr>`).join("")}
            <tr><td>Network Device (net0)</td><td><code>virtio,bridge=${esc(vm.bridge)}${vm.vlan ? `,tag=${vm.vlan}` : ""}</code></td></tr>
            ${(vm.extra_nics || []).map((br, i) => `<tr><td>Network Device (net${i + 1})</td><td><code>virtio,bridge=${esc(br)}</code></td></tr>`).join("")}
            ${(vm.pci_devices || []).map((bdf, i) => `<tr><td>PCI Device (hostpci${i})</td><td><code>vfio-pci,host=${esc(bdf)}</code></td></tr>`).join("")}
          </tbody></table></div></section>`;
      } else if (state.tab === "cloudinit") {
        const ci = vm.cloudinit || {};
        html = `<section class="panel"><div class="panel-head"><h2>Cloud-Init Configuration (NoCloud ISO)</h2></div>
          <form id="cloudinit-form">
            <div class="field-row">
              <div class="field-group"><label>User</label><input name="user" value="${esc(ci.user || "ubuntu")}" placeholder="ubuntu" /></div>
              <div class="field-group"><label>Password</label><input name="password" type="password" value="${esc(ci.password || "")}" placeholder="Optional" /></div>
            </div>
            <div class="field-row">
              <div class="field-group"><label>IPv4 / CIDR</label><input name="ip_cidr" value="${esc(ci.ip_cidr || "")}" placeholder="192.168.1.50/24 (blank = DHCP)" /></div>
              <div class="field-group"><label>Gateway</label><input name="gateway" value="${esc(ci.gateway || "")}" placeholder="192.168.1.1" /></div>
              <div class="field-group"><label>DNS Server</label><input name="dns" value="${esc(ci.dns || "")}" placeholder="1.1.1.1" /></div>
            </div>
            <div class="field-group"><label>SSH Public Key</label><input name="ssh_key" value="${esc(ci.ssh_key || "")}" placeholder="ssh-ed25519 AAAA..." /></div>
            <button type="submit" class="btn-primary">Regenerate Cloud-Init Image</button>
          </form></section>`;
      } else if (state.tab === "tasks") {
        const vmTasks = state.tasks.filter((tk) => tk.target === `vm-${vm.id}` || tk.target === String(vm.id) || (tk.message || "").includes(`VM ${vm.id}`));
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Task History</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
            ${vmTasks.map((tk) => `<tr><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.kind)}</code></td><td><span class="status-tag status-${tk.status === "ok" ? "running" : "stopped"}">${esc(tk.status)}</span></td><td>${esc(tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for VM ${vm.id}.</td></tr>`}
          </tbody></table></div></section>`;
      } else if (state.tab === "firewall") {
        const fwScope = `vm:${vm.id}`;
        const vmRules = state.firewall.filter((r) => r.scope === fwScope);
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Firewall (nftables forward chain)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
          <form id="fw-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <input type="hidden" name="scope" value="${fwScope}" />
            <div class="field-group" style="margin:0;"><label>VM IP</label><input name="target_ip" value="${esc((vm.guest_ips || [])[0] || "")}" placeholder="10.0.2.50" /></div>
            <div class="field-group" style="margin:0;"><label>Dir</label><select name="direction"><option value="IN">IN</option><option value="OUT">OUT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Action</label><select name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Proto</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option></select></div>
            <div class="field-group" style="margin:0;"><label>Port</label><input name="port" placeholder="80,443" /></div>
            <button type="submit" class="btn-secondary">Add Rule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>#</th><th>IP</th><th>Dir</th><th>Action</th><th>Proto</th><th>Port</th><th>Remove</th></tr></thead>
          <tbody>${vmRules.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.target_ip || "any")}</code></td><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td>${esc(r.protocol)}</td><td>${esc(r.port)}</td><td><button type="button" class="btn-danger btn-xs" data-fw-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="7">No VM-specific firewall rules yet.</td></tr>`}</tbody></table></div></section>`;
      } else if (state.tab === "snapshots") {
        html = `<section class="panel"><div class="panel-head"><h2>Snapshots</h2>
          <form id="snap-form" class="action-row"><input name="name" required placeholder="Snapshot name" style="min-height:30px;padding:0 8px;border:1px solid var(--border);border-radius:4px;background:var(--bg);" /><button type="submit" class="btn-primary btn-sm">Take Snapshot</button></form></div>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Size</th><th>Date</th><th>Actions</th></tr></thead>
          <tbody>${state.snapshots.map((s) => `<tr><td>${esc(s.id)}</td><td><strong>${esc(s.tag)}</strong></td><td>${esc(s.size)}</td><td>${esc(s.date)}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-snap-rb="${esc(s.tag)}">Rollback</button><button type="button" class="btn-danger btn-xs" data-snap-del="${esc(s.tag)}">Remove</button></div></td></tr>`).join("") || `<tr><td colspan="5">No snapshots.</td></tr>`}</tbody></table></div></section>`;
      } else {
        html = `<section class="panel"><div class="panel-head"><h2>VM Backups</h2><button type="button" class="btn-primary btn-sm" data-vm-backup="${vm.id}">Backup Now (zstd)</button></div>
          <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Actions</th></tr></thead>
          <tbody>${state.backups.filter((b) => b.name.includes(`vm-${vm.id}-`)).map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button></td></tr>`).join("") || `<tr><td colspan="3">No backups for VM ${vm.id}.</td></tr>`}</tbody></table></div></section>`;
      }
    }
  } else if (state.scopeType === "ct") {
    const ct = state.containers.find((c) => c.name === state.scopeId);
    const ctLabels = { summary: "Summary", shell: "Console", resources: "Resources", network: "Network", dns: "DNS", options: "Options", tasks: "Task History", backup: "Backup", snapshots: "Snapshots", firewall: "Firewall" };
    heading = `CT '${state.scopeId}' - ${ctLabels[state.tab] || state.tab}`;
    if (ct) {
      toolbar.innerHTML = ct.state === "running"
        ? `<button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-act="reboot" data-ct-name="${esc(ct.name)}">Reboot</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="kill" data-ct-name="${esc(ct.name)}">Stop</button>`
        : `${ct.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>`}
           <button type="button" class="btn-secondary btn-sm" data-ct-clone="${esc(ct.name)}">Clone</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(ct.name)}">Migrate</button>
           ${ct.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-ct-tpl="${esc(ct.name)}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`;
    }
    if (state.tab === "shell") {
      html = renderShellPane(`lxc:${state.scopeId}`);
    } else if (state.tab === "resources") {
      const memMax = ct?.memory_max_mb || 512;
      const swapMax = ct?.swap_max_mb || 0;
      const cores = ct?.cores || 1;
      html = `<section class="panel"><div class="panel-head"><h2>Container Resources</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-res">Edit</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-mp">Add Mount Point / GPU</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-resize">Resize Disk</button>
        </div></div>
        ${state.openDrawer === "ct-res" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="128" step="128" value="${memMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Swap (MiB)</label><input name="swap_mb" type="number" min="0" step="128" value="${swapMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="64" value="${cores}" /></div>
          <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="0" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        ${state.openDrawer === "ct-mp" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Bind Mount (host:ct_path)</label><input name="add_mount" placeholder="/mnt/cero-disks/naspool:mnt/nas" /></div>
          <div class="field-group" style="margin:0;"><label>Device Passthrough</label><input name="add_device" placeholder="/dev/dri (iGPU)" /></div>
          <button type="submit" class="btn-primary">Attach</button>
        </form>` : ""}
        ${state.openDrawer === "ct-resize" ? `<form id="ct-resize-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Add Size (+GiB to .raw disk)</label><input name="size_gb" type="number" min="1" value="8" /></div>
          <button type="submit" class="btn-primary">Resize</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Resource</th><th>Value</th></tr></thead><tbody>
          <tr><td>Memory</td><td><strong>${memMax} MiB</strong></td></tr>
          <tr><td>Swap</td><td>${swapMax} MiB</td></tr>
          <tr><td>Cores</td><td><strong>${cores}</strong></td></tr>
          <tr><td>Root Disk</td><td><code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>${ct?.disk_gb ? ` (${ct.disk_gb} GiB)` : ""}</td></tr>
          ${(ct?.mounts || []).map((m, i) => `<tr><td>Mount Point (mp${i})</td><td><code>${esc(m)}</code></td></tr>`).join("")}
          ${(ct?.devices || []).map((d, i) => `<tr><td>Device Passthrough (dev${i})</td><td><code>${esc(d)}</code></td></tr>`).join("")}
        </tbody></table></div></section>`;
    } else if (state.tab === "network") {
      const bridges = t?.bridges || ["vmbr0"];
      html = `<section class="panel"><div class="panel-head"><h2>Container Network</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-net">Edit</button></div>
        ${state.openDrawer === "ct-net" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${(ct?.bridge || "vmbr0") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="ip_cidr" placeholder="192.168.1.50/24 (blank = DHCP)" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway</label><input name="gateway" placeholder="192.168.1.1" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Bridge</th><th>IPv4</th><th>Type</th><th>State</th></tr></thead><tbody>
          <tr><td><code>net0</code></td><td><code>eth0</code></td><td><code>${esc(ct?.bridge || "vmbr0")}</code></td><td><code>${esc(ct?.ipv4 || "DHCP / -")}</code></td><td><code>veth</code></td><td><span class="status-tag status-${ct?.state === "running" ? "running" : "stopped"}">${ct?.state === "running" ? "up" : "down"}</span></td></tr>
        </tbody></table></div></section>`;
    } else if (state.tab === "dns") {
      html = `<section class="panel"><div class="panel-head"><h2>DNS Settings</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-dns">Edit</button></div>
        ${state.openDrawer === "ct-dns" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>DNS Servers (comma-separated)</label><input name="dns" value="${esc(ct?.dns === "use host settings" ? "" : (ct?.dns || ""))}" placeholder="1.1.1.1, 8.8.8.8" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <table class="kv-table"><tbody>
          <tr><td>Hostname</td><td><strong>${esc(ct?.name || state.scopeId)}</strong></td></tr>
          <tr><td>DNS Servers</td><td><code>${esc(ct?.dns || "use host settings")}</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "options") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Options</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-opt">Edit</button></div>
        ${state.openDrawer === "ct-opt" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${ct?.autostart ? "selected" : ""}>Yes</option><option value="0" ${!ct?.autostart ? "selected" : ""}>No</option></select></div>
          <div class="field-group" style="margin:0;"><label>Nesting (Docker)</label><select name="nesting"><option value="1" ${ct?.nesting ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.nesting ? "selected" : ""}>Disabled</option></select></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <table class="kv-table"><tbody>
          <tr><td>Start at boot</td><td>${ct?.autostart ? "Yes" : "No"}</td></tr>
          <tr><td>Architecture</td><td><code>${esc(ct?.arch || "amd64")}</code></td></tr>
          <tr><td>Unprivileged container</td><td>${ct?.unprivileged ? "Yes" : "No"}</td></tr>
          <tr><td>Features (Nesting / Docker)</td><td>${ct?.nesting ? "Enabled" : "Disabled"}</td></tr>
          <tr><td>Console mode</td><td><code>/bin/login (TTY)</code></td></tr>
          <tr><td>Config Path</td><td><code>/var/lib/lxc/${esc(state.scopeId)}/config</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "tasks") {
      const ctTasks = state.tasks.filter((tk) => tk.target === state.scopeId || (tk.message || "").includes(state.scopeId));
      html = `<section class="panel"><div class="panel-head"><h2>Task History</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ctTasks.map((tk) => `<tr><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.kind)}</code></td><td><span class="status-tag status-${tk.status === "ok" ? "running" : "stopped"}">${esc(tk.status)}</span></td><td>${esc(tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for CT ${esc(state.scopeId)}.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "firewall") {
      const fwScope = `ct:${state.scopeId}`;
      const ctRules = state.firewall.filter((r) => r.scope === fwScope);
      html = `<section class="panel"><div class="panel-head"><h2>CT '${esc(state.scopeId)}' Firewall (nftables forward chain)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
        <form id="fw-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <input type="hidden" name="scope" value="${esc(fwScope)}" />
          <div class="field-group" style="margin:0;"><label>CT IP</label><input name="target_ip" value="${esc(ct?.ipv4 && ct.ipv4 !== "-" ? ct.ipv4 : "")}" placeholder="10.0.2.60" /></div>
          <div class="field-group" style="margin:0;"><label>Dir</label><select name="direction"><option value="IN">IN</option><option value="OUT">OUT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Action</label><select name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Proto</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option></select></div>
          <div class="field-group" style="margin:0;"><label>Port</label><input name="port" placeholder="80,443" /></div>
          <button type="submit" class="btn-secondary">Add Rule</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>#</th><th>IP</th><th>Dir</th><th>Action</th><th>Proto</th><th>Port</th><th>Remove</th></tr></thead>
        <tbody>${ctRules.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.target_ip || "any")}</code></td><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td>${esc(r.protocol)}</td><td>${esc(r.port)}</td><td><button type="button" class="btn-danger btn-xs" data-fw-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="7">No CT-specific firewall rules yet.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "snapshots") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Snapshots (lxc-snapshot)</h2><button type="button" class="btn-primary btn-sm" data-ct-snap-create="${esc(state.scopeId)}">Take Snapshot</button></div>
        <div class="table-wrap"><table><thead><tr><th>Snapshot Entry</th><th>Action</th></tr></thead>
        <tbody>${state.ctSnapshots.map((s) => { const sid = s.split(/\s+/)[0]; return `<tr><td><code>${esc(s)}</code></td><td><button type="button" class="btn-danger btn-xs" data-ct-snap-del="${esc(sid)}">Remove</button></td></tr>`; }).join("") || `<tr><td colspan="2">No container snapshots.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "backup") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Backups</h2><button type="button" class="btn-primary btn-sm" data-ct-backup="${esc(state.scopeId)}">Backup Now (zstd)</button></div>
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Actions</th></tr></thead>
        <tbody>${state.backups.filter((b) => b.name.includes(`ct-${state.scopeId}-`) || b.name.includes(`lxc-${state.scopeId}-`)).map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button></td></tr>`).join("") || `<tr><td colspan="3">No backups for CT ${esc(state.scopeId)}.</td></tr>`}</tbody></table></div></section>`;
    } else {
      const memMaxB = (ct?.memory_max_mb || 512) * 1024 * 1024;
      const memUsedB = ct?.memory_used_bytes || 0;
      const memPct = pct(memUsedB, memMaxB);
      const swapMaxB = (ct?.swap_max_mb || 0) * 1024 * 1024;
      const swapUsedB = ct?.swap_used_bytes || 0;
      const swapPct = swapMaxB > 0 ? pct(swapUsedB, swapMaxB) : 0;
      const running = ct?.state === "running";
      const ch = state.ctHistory[state.scopeId] || { cpu: [0], mem: [memPct], net: [0], io: [0], cpuPct: 0 };
      const cpuPct = running ? (ch.cpuPct || 0) : 0;
      const diskTotalB = ct?.disk_total_bytes || ((ct?.disk_gb || 0) * 1073741824);
      const diskUsedB = ct?.disk_used_bytes || 0;
      const diskPct = diskTotalB > 0 ? Math.min(100, pct(diskUsedB, diskTotalB)) : 0;
      const ipDisplay = (ct?.ipv4 && ct.ipv4 !== "-") ? ct.ipv4 : ((ct?.ipv6 && ct.ipv6 !== "-") ? ct.ipv6 : "-");
      html = `<div class="spec-grid" style="margin-bottom:12px;">
        <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${running ? "running" : "stopped"}">${esc(ct?.state || "stopped")}</span></div>
          <table class="kv-table"><tbody>
            <tr><td>Status</td><td><strong>${esc(ct?.state || "stopped")}</strong></td></tr>
            <tr><td>HA State</td><td>none</td></tr>
            <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
            <tr><td>Uptime</td><td>${running ? formatUptime(ct?.uptime_secs || 0) : "-"}</td></tr>
            <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${ct?.cores || 1} CPU(s)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
            <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of ${ct?.memory_max_mb || 512} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
            <tr><td>Swap usage</td><td>${swapPct}% (${formatBytes(swapUsedB)} of ${ct?.swap_max_mb || 0} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${swapPct}%"></div></div></td></tr>
            <tr><td>Bootdisk size</td><td>${diskTotalB > 0 ? `${diskPct}% (${formatBytes(diskUsedB)} of <strong>${formatBytes(diskTotalB)}</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div>` : `<code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>`}</td></tr>
            <tr><td>IPs</td><td><code>${esc(ipDisplay)}</code> (<code>${esc(ct?.bridge || "vmbr0")}</code>)</td></tr>
          </tbody></table></section>
        ${renderNotesPanel()}
      </div>
      <section class="panel"><div class="panel-head"><h2>Performance Graphs</h2><span class="helper-text" style="margin:0;">Real-time per-CT cgroup2 &amp; netns telemetry</span></div>
        <div class="spec-grid">
          ${renderSvgChart("CPU usage (%)", ch.cpu.length > 1 ? ch.cpu : [cpuPct, cpuPct], 100, "#007368", "%")}
          ${renderSvgChart("Memory usage (%)", ch.mem.length > 1 ? ch.mem : [memPct, memPct], 100, "#2563eb", "%")}
          ${renderSvgChart("Network traffic (KB/s)", ch.net.length > 1 ? ch.net : [0, 0], 0, "#7c3aed", " KB/s")}
          ${renderSvgChart("Disk IO (KB/s)", ch.io.length > 1 ? ch.io : [0, 0], 0, "#d97706", " KB/s")}
        </div>
      </section>`;
    }
  } else {
    const pool = state.pools.find((p) => p.id === state.scopeId) || { id: state.scopeId || "local", kind: "dir", target: "/var/lib/cero-ve", mountpoint: "/var/lib/cero-ve", content: "images, isos, backups, templates" };
    heading = `Storage '${pool.id}' - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    if (state.tab === "vmdisks") {
      const poolVms = state.vms.filter((v) => (v.storage || "local") === pool.id);
      html = `<section class="panel"><div class="panel-head"><h2>VM Disks on '${esc(pool.id)}'</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Volume</th><th>VM</th><th>Format</th><th>Size</th><th>Bus</th></tr></thead><tbody>
          ${poolVms.map((v) => `<tr><td><code>${esc(pool.id)}:vm-${v.id}.qcow2</code></td><td><strong>${v.id} (${esc(v.name)})</strong></td><td><code>qcow2</code></td><td>${v.disk_gb} GiB</td><td><code>${esc(v.disk_bus)}</code></td></tr>`).join("") || `<tr><td colspan="5">No VM disks stored on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "ctvolumes") {
      const poolCts = state.containers.filter((c) => (c.rootfs_path || "").startsWith(pool.mountpoint) || (pool.id === "local" && (c.rootfs_path || "").startsWith("/var/lib/")));
      html = `<section class="panel"><div class="panel-head"><h2>CT Volumes on '${esc(pool.id)}'</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Container</th><th>Rootfs / Volume</th><th>Format</th><th>Size / Used</th></tr></thead><tbody>
          ${poolCts.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td><code>${esc(c.rootfs_path)}</code></td><td><code>${(c.rootfs_path || "").endsWith(".raw") ? "raw (loop)" : "dir"}</code></td><td>${formatBytes(c.disk_used_bytes || 0)} / ${c.disk_total_bytes ? formatBytes(c.disk_total_bytes) : "-"}</td></tr>`).join("") || `<tr><td colspan="4">No CT volumes stored on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "isos") {
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images</h2></div>
        <form id="upload-iso-form" class="field-row" style="margin-bottom:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO</label><input id="iso-file" name="file" type="file" accept=".iso,.img" required /></div><button type="submit" class="btn-primary" id="upload-iso-btn">Upload</button></form>
        <div id="upload-bar-wrap" hidden style="margin-bottom:10px;"><div class="metric-label"><span>Uploading...</span><span id="upload-bar-pct">0%</span></div><div class="bar"><div class="bar-fill" id="upload-bar-fill" style="width:0%"></div></div></div>
        <form id="download-iso-form" class="field-row" style="margin-bottom:12px;align-items:end;"><div class="field-group" style="margin:0;"><label>Download from URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="ubuntu.iso" /></div><button type="submit" class="btn-secondary">Download</button></form>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Action</th></tr></thead><tbody>${state.isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-iso-del="${esc(i.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No ISOs.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cttemplates") {
      html = `<section class="panel"><div class="panel-head"><h2>CT Templates</h2>
        <div class="action-row">
          <button type="button" class="btn-primary btn-sm" id="open-ct-tpl-modal">Templates</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-upload">Upload</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-url">Download from URL</button>
        </div></div>
        ${state.openDrawer === "tpl-upload" ? `<form id="upload-tpl-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload CT Template (.tar.xz / .tar.gz / .tar.zst)</label><input id="tpl-file" name="file" type="file" accept=".xz,.gz,.zst,.tar,.tgz" required /></div><button type="submit" class="btn-primary">Upload</button></form>` : ""}
        ${state.openDrawer === "tpl-url" ? `<form id="download-tpl-url-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Template URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="debian-13-amd64.tar.xz" /></div><button type="submit" class="btn-primary">Download</button></form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
        <tbody>${state.localTemplates.map((lt) => `<tr><td><code>${esc(lt.name)}</code></td><td><code>${esc(lt.format)}</code></td><td>${formatBytes(lt.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-local-tpl-del="${esc(lt.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="4">No CT templates downloaded yet. Click <strong>Templates</strong> to browse &amp; download.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      html = `<section class="panel"><div class="panel-head"><h2>All Backups (Restore / File-Level Restore / Encrypt / Remote Sync)</h2><div class="action-row"><button type="button" class="btn-primary btn-xs" data-toggle-drawer="bak-upload">Upload Backup</button></div></div>
        ${state.openDrawer === "bak-upload" ? `<form id="upload-bak-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload Backup (.tar.zst / .vma.zst / .vma / .enc — Proxmox VM &amp; LXC + Cero VE)</label><input id="bak-file" name="file" type="file" accept=".zst,.gz,.xz,.tar,.tgz,.lzo,.vma,.enc" required /></div><button type="submit" id="upload-bak-btn" class="btn-primary">Upload</button></form><div id="bak-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="bak-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="bak-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Actions</th></tr></thead><tbody>${state.backups.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button>${b.name.endsWith(".tar.zst") || b.name.endsWith(".tar.gz") ? `<button type="button" class="btn-secondary btn-xs" data-bak-files="${esc(b.name)}">File Restore</button>` : ""}${b.name.endsWith(".enc") ? "" : `<button type="button" class="btn-secondary btn-xs" data-bak-enc="${esc(b.name)}">Encrypt</button>`}<button type="button" class="btn-secondary btn-xs" data-bak-sync="${esc(b.name)}">Sync Remote</button><button type="button" class="btn-danger btn-xs" data-bak-del="${esc(b.name)}">Remove</button></div></td></tr>`).join("") || `<tr><td colspan="3">No backups. Upload a <code>.tar.zst</code> / <code>vzdump-*.vma.zst</code> / <code>vzdump-lxc-*.tar.zst</code> archive or run a backup from a VM/CT.</td></tr>`}</tbody></table></div></section>
        ${state.backupFileArchive ? `<section class="panel"><div class="panel-head"><h2>File-Level Restore: <code>${esc(state.backupFileArchive)}</code></h2><button type="button" class="btn-secondary btn-xs" id="close-bak-files">Close</button></div>
          <div class="table-wrap" style="max-height:300px;overflow:auto;"><table><thead><tr><th>File Path inside Archive</th><th>Action</th></tr></thead><tbody>${(state.backupFiles || []).map((fp) => `<tr><td><code>${esc(fp)}</code></td><td><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(state.backupFileArchive)}/download-file?path=${encodeURIComponent(fp)}${storageQS() ? `&storage=${encodeURIComponent(state.scopeId)}` : ""}" download>Download</a></td></tr>`).join("") || `<tr><td colspan="2">No files listed.</td></tr>`}</tbody></table></div></section>` : ""}`;
    } else {
      const poolUsed = pool.total_bytes ? pool.used_bytes : (t?.disk_used_bytes || 0);
      const poolTotal = pool.total_bytes ? pool.total_bytes : (t?.disk_total_bytes || 0);
      const diskPct = pct(poolUsed, poolTotal);
      html = `<section class="panel"><div class="panel-head"><h2>Storage '${esc(pool.id)}' Summary</h2><span class="status-tag status-running">${esc(pool.kind)}</span></div>
        <div class="spec-grid" style="margin-bottom:12px;">
          <table class="kv-table"><tbody>
            <tr><td>Storage ID</td><td><strong>${esc(pool.id)}</strong></td></tr>
            <tr><td>Type</td><td><code>${esc(pool.kind)}</code></td></tr>
            <tr><td>Content</td><td>${esc(pool.content)}</td></tr>
          </tbody></table>
          <table class="kv-table"><tbody>
            <tr><td>Target / Export</td><td><code>${esc(pool.target)}</code></td></tr>
            <tr><td>Mountpoint</td><td><code>${esc(pool.mountpoint)}</code></td></tr>
            <tr><td>Usage</td><td>${formatBytes(poolUsed)} / ${formatBytes(poolTotal)} (${diskPct}%)</td></tr>
          </tbody></table>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></section>`;
    }
  }

  $("#main-heading").textContent = heading;
  const notice = state.notice ? `<div class="toast">${esc(state.notice)}</div>` : "";
  const err = state.error ? `<div class="error-inline">${esc(state.error)}</div>` : "";
  $("#main-content").innerHTML = `${notice}${err}${html}`;
}

function renderSvgChart(title, values, fixedMax, strokeColor, unit) {
  const w = 280;
  const h = 76;
  const latest = values.length ? values[values.length - 1] : 0;
  const peak = values.length ? Math.max(0, ...values) : 0;
  // Proxmox-style dynamic Y-axis auto-scale so low 1-5% waves remain clearly visible
  const scaledPeak = Math.max(5, Math.ceil(peak * 1.35));
  const maxVal = fixedMax ? Math.min(fixedMax, scaledPeak) : Math.max(10, scaledPeak);
  const pts = values.length > 1
    ? values
        .map((v, idx) => {
          const x = (idx / (values.length - 1)) * w;
          const y = h - Math.min(1, Math.max(0, v / maxVal)) * (h - 10) - 5;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ")
    : `0,${h - 5} ${w},${h - 5}`;

  return `
    <div class="metric-block">
      <div class="metric-label"><span>${esc(title)} <span class="muted" style="font-size:0.72rem;">(max ${maxVal}${unit})</span></span><strong>${latest}${unit}</strong></div>
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;">
        <line x1="0" y1="${(h * 0.25).toFixed(0)}" x2="${w}" y2="${(h * 0.25).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <line x1="0" y1="${(h * 0.5).toFixed(0)}" x2="${w}" y2="${(h * 0.5).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <line x1="0" y1="${(h * 0.75).toFixed(0)}" x2="${w}" y2="${(h * 0.75).toFixed(0)}" stroke="var(--border)" stroke-dasharray="2,3" stroke-width="1" />
        <polyline fill="none" stroke="${strokeColor}" stroke-width="2" points="${pts}" />
      </svg>
    </div>`;
}

function renderShellPane(target) {
  state.shellTarget = target;
  return `
    <section class="panel" style="padding:10px 12px;">
      <div class="panel-head" style="margin-bottom:8px;">
        <h2>Shell (${esc(target)})</h2>
        <button type="button" class="btn-secondary btn-sm" id="shell-connect-btn">Reconnect</button>
      </div>
      <div id="shell-output-box" class="shell-box">${esc(state.shellOutput || "Connecting to terminal...")}</div>
      <form id="shell-input-form" class="action-row" hidden>
        <input id="shell-cmd-input" type="text" placeholder="Offline fallback: type command and press Enter..." style="flex:1;min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:4px;background:var(--bg);font-family:var(--font-mono);" />
        <button type="submit" class="btn-primary btn-sm">Send</button>
      </form>
    </section>`;
}

async function connectShell(target) {
  if (shellWs) { try { shellWs.close(); } catch {} shellWs = null; }
  if (xtermTerm) { try { xtermTerm.dispose(); } catch {} xtermTerm = null; }
  state.shellTarget = target;
  state.shellOutput = "";
  const box = $("#shell-output-box");
  const fallbackForm = $("#shell-input-form");
  if (!box) return;

  const fitCols = Math.max(52, Math.floor(((box.clientWidth || 720) - 24) / 8.2));
  const fitRows = Math.max(18, Math.floor(((box.clientHeight || 420) - 16) / 17.5));
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  shellWs = new WebSocket(`${proto}://${window.location.host}/api/v1/shell/ws?target=${encodeURIComponent(target)}&cols=${fitCols}&rows=${fitRows}`);

  // Try loading full xterm.js ANSI terminal when online; fall back to built-in shell box when offline
  let usingXterm = false;
  try {
    if (!document.getElementById("xterm-css")) {
      const link = document.createElement("link");
      link.id = "xterm-css";
      link.rel = "stylesheet";
      link.href = "https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css";
      document.head.appendChild(link);
    }
    const mod = await import("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/+esm");
    if (mod.Terminal) {
      box.innerHTML = "";
      box.className = "xterm-host";
      if (fallbackForm) fallbackForm.hidden = true;
      xtermTerm = new mod.Terminal({
        cursorBlink: true,
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 13,
        cols: fitCols,
        rows: fitRows,
        theme: { background: "#060911", foreground: "#f5f7fa", cursor: "#17e8c4" },
      });
      xtermTerm.open(box);
      xtermTerm.focus();
      xtermTerm.onData((d) => { if (shellWs && shellWs.readyState === WebSocket.OPEN) shellWs.send(d); });
      usingXterm = true;
    }
  } catch {
    if (fallbackForm) fallbackForm.hidden = false;
  }
  if (!usingXterm && fallbackForm) fallbackForm.hidden = false;

  shellWs.onopen = () => {
    if (!usingXterm) appendShell(`[Connected to ${target}]\n`);
  };
  shellWs.onmessage = (ev) => usingXterm ? xtermTerm.write(ev.data) : appendShell(ev.data);
  shellWs.onclose = () => usingXterm ? xtermTerm.writeln("\r\n\x1b[33m[Session closed — click Reconnect]\x1b[0m") : appendShell("\n[Disconnected]\n");
}

async function connectInlineVnc(vmId) {
  const screen = $("#inline-vnc-screen");
  const status = $("#inline-vnc-status");
  if (!screen) return;
  if (inlineRfb) { try { inlineRfb.disconnect(); } catch {} inlineRfb = null; }
  screen.innerHTML = "";
  if (status) status.textContent = "Connecting to inline noVNC...";
  try {
    const mod = await import("https://cdn.jsdelivr.net/npm/@novnc/novnc@1.5.0/lib/rfb.js");
    const RFB = mod.default;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    inlineRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc`);
    inlineRfb.scaleViewport = true;
    inlineRfb.addEventListener("connect", () => { if (status) status.textContent = `Connected inline to VM ${vmId}`; });
    inlineRfb.addEventListener("disconnect", () => { if (status) status.textContent = "Disconnected."; });
  } catch (err) {
    if (status) status.textContent = `noVNC unavailable (${err.message}).`;
  }
}

function initSplitters() {
  const shell = $("#app-shell");
  if (!shell) return;
  const savedTree = localStorage.getItem("cero-w-tree");
  const savedCtx = localStorage.getItem("cero-w-ctx");
  const savedDock = localStorage.getItem("cero-h-dock");
  if (savedTree) shell.style.setProperty("--tree-w", savedTree);
  if (savedCtx) shell.style.setProperty("--ctx-w", savedCtx);
  if (savedDock) shell.style.setProperty("--dock-h", savedDock);

  const wireDrag = (el, axis, prop, storageKey, min, max, compute) => {
    if (!el) return;
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        const val = Math.max(min, Math.min(max, Math.round(compute(ev))));
        shell.style.setProperty(prop, `${val}px`);
        localStorage.setItem(storageKey, `${val}px`);
      };
      const onUp = () => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerup", onUp);
      };
      el.addEventListener("pointermove", onMove);
      el.addEventListener("pointerup", onUp);
    });
  };
  wireDrag($("#split-tree"), "x", "--tree-w", "cero-w-tree", 160, 420, (e) => e.clientX);
  wireDrag($("#split-ctx"), "x", "--ctx-w", "cero-w-ctx", 140, 320, (e) => e.clientX - parseInt(getComputedStyle(shell).getPropertyValue("--tree-w"), 10) - 4);
  wireDrag($("#split-dock"), "y", "--dock-h", "cero-h-dock", 70, 360, (e) => window.innerHeight - e.clientY);
}

function appendShell(txt) {
  state.shellOutput += txt;
  if (state.shellOutput.length > 24000) state.shellOutput = state.shellOutput.slice(-20000);
  const box = $("#shell-output-box");
  if (box) { box.textContent = state.shellOutput; box.scrollTop = box.scrollHeight; }
}

async function openVncConsole(vmId, vmName) {
  const modal = $("#vnc-modal");
  const screen = $("#vnc-screen");
  const status = $("#vnc-status");
  $("#vnc-modal-title").textContent = `Console: VM ${vmId} (${vmName})`;
  screen.innerHTML = "";
  status.textContent = "Connecting to WebSocket VNC...";
  modal.showModal();
  try {
    const mod = await import("https://cdn.jsdelivr.net/npm/@novnc/novnc@1.5.0/lib/rfb.js");
    const RFB = mod.default;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    activeRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc`);
    activeRfb.scaleViewport = true;
    activeRfb.addEventListener("connect", () => { status.textContent = `Connected to VM ${vmId}`; });
    activeRfb.addEventListener("disconnect", () => { status.textContent = "Disconnected."; });
  } catch (err) {
    status.textContent = `noVNC unavailable (${err.message}).`;
  }
}

function bindEvents() {
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    $("#login-error").hidden = true;
    try {
      await api("/auth/login", "POST", {
        username: String(fd.get("username")),
        password: String(fd.get("password")),
        totp_code: String(fd.get("totp_code") || ""),
      });
      $("#login-totp-group").hidden = true;
      e.target.reset();
      state.authed = true;
      renderAuth();
      await refreshAll();
    } catch (err) {
      if (err.totpRequired) {
        $("#login-totp-group").hidden = false;
        $("#login-totp")?.focus();
      }
      $("#login-error").textContent = err.message;
      $("#login-error").hidden = false;
    }
  });

  $("#logout-btn").addEventListener("click", async () => {
    await api("/auth/logout", "POST").catch(() => {});
    state.authed = false;
    renderAuth();
  });

  $("#toggle-dock-btn").addEventListener("click", () => {
    state.dockCollapsed = !state.dockCollapsed;
    $("#app-shell").classList.toggle("dock-collapsed", state.dockCollapsed);
  });

  $("#tree-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderTree();
  });

  function renderTplCatalog() {
    const q = (state.tplSearch || "").toLowerCase();
    const rows = state.lxcTemplates
      .filter((t) => !q || t.id.toLowerCase().includes(q) || t.dist.toLowerCase().includes(q) || t.release.toLowerCase().includes(q))
      .map((t) => `<tr><td><code>${esc(t.id)}</code></td><td>${esc(t.dist)}</td><td>${esc(t.release)}</td><td><span class="status-tag status-${t.cached ? "running" : "stopped"}">${t.cached ? formatBytes(t.size_bytes) : "Available"}</span></td><td><button type="button" class="btn-primary btn-xs" data-tpl-dl="${esc(t.dist)}|${esc(t.release)}">${t.cached ? "Re-download" : "Download"}</button></td></tr>`);
    const tbody = $("#ct-tpl-catalog-body");
    if (tbody) tbody.innerHTML = rows.join("") || `<tr><td colspan="5">No matching templates.</td></tr>`;
  }
  $("#ct-tpl-search")?.addEventListener("input", (e) => {
    state.tplSearch = e.target.value;
    renderTplCatalog();
  });

  $("#toggle-theme-btn").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("cero-native-theme", next);
    $("#toggle-theme-btn").textContent = next === "dark" ? "Light" : "Dark";
  });

  $("#open-tree-btn").addEventListener("click", () => { $("#pve-tree-pane").classList.add("open"); $("#tree-backdrop").hidden = false; });
  const closeTree = () => { $("#pve-tree-pane").classList.remove("open"); $("#tree-backdrop").hidden = true; };
  $("#close-tree-btn").addEventListener("click", closeTree);
  $("#tree-backdrop").addEventListener("click", closeTree);

  $("#vnc-close-btn").addEventListener("click", () => { if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; } $("#vnc-modal").close(); });
  $("#vnc-cad-btn").addEventListener("click", () => { if (activeRfb) activeRfb.sendCtrlAltDel(); });

  $("#open-vm-modal-btn").addEventListener("click", async () => {
    if (!state.isos.length) {
      const r = await api("/storage/isos").catch(() => ({ data: [] }));
      state.isos = r.data || [];
    }
    const bridges = state.telemetry?.bridges || ["vmbr0"];
    $("#vm-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    const poolOpts = (state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
    $("#vm-iso-storage").innerHTML = poolOpts;
    if ($("#vm-disk-storage")) $("#vm-disk-storage").innerHTML = poolOpts;
    $("#vm-iso").innerHTML = [`<option value="">-- Select ISO image --</option>`, ...state.isos.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${formatBytes(i.size_bytes)})</option>`)].join("");
    $("#vm-error").hidden = true;
    setWizStep(0);
    $("#vm-modal").showModal();
  });
  $("#open-ct-modal-btn").addEventListener("click", async () => {
    if (!state.lxcTemplates.length) {
      const r = await api("/storage/lxc-templates").catch(() => ({ data: [], local: [] }));
      state.lxcTemplates = r.data || [];
      state.localTemplates = r.local || [];
    }
    const bridges = state.telemetry?.bridges || ["vmbr0"];
    $("#ct-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    $("#ct-tpl-storage").innerHTML = (state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
    $("#ct-disk-storage").innerHTML = (state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
    const tpls = state.lxcTemplates.length
      ? state.lxcTemplates
      : [
          { id: "debian-trixie-amd64", dist: "debian", release: "trixie", cached: false },
          { id: "ubuntu-noble-amd64", dist: "ubuntu", release: "noble", cached: false },
          { id: "alpine-3.21-amd64", dist: "alpine", release: "3.21", cached: false },
        ];
    $("#ct-template").innerHTML = tpls
      .map((tpl) => `<option value="${esc(tpl.dist)}|${esc(tpl.release)}">${esc(tpl.id)} [${tpl.cached ? "Local Cache" : "Auto-Download"}]</option>`)
      .join("");
    $("#ct-error").hidden = true;
    setCtWizStep(0);
    $("#ct-modal").showModal();
  });

  function setCtWizStep(step) {
    state.ctWizStep = Math.max(0, Math.min(7, step));
    document.querySelectorAll("[data-ctwiz-step]").forEach((b) => b.classList.toggle("active", Number(b.dataset.ctwizStep) === state.ctWizStep));
    document.querySelectorAll("[data-ctwiz-panel]").forEach((p) => { p.hidden = Number(p.dataset.ctwizPanel) !== state.ctWizStep; });
    $("#ctwiz-back-btn").disabled = state.ctWizStep === 0;
    $("#ctwiz-next-btn").hidden = state.ctWizStep === 7;
    $("#ctwiz-finish-btn").hidden = state.ctWizStep !== 7;
    if (state.ctWizStep === 7) {
      const fd = new FormData($("#create-ct-form"));
      const tplLabel = String(fd.get("template") || "debian|trixie").replace("|", " / ");
      const rows = [
        ["Hostname", fd.get("name") || "-"],
        ["Template", `${fd.get("tpl_storage") || "local"}: ${tplLabel}`],
        ["Root Disk", `${fd.get("disk_storage") || "local"} (${fd.get("disk_gb") || 8} GiB)`],
        ["CPU", `${fd.get("cores")} core(s)`],
        ["Memory / Swap", `${fd.get("memory_mb")} MiB / ${fd.get("swap_mb")} MiB`],
        ["Network", `${fd.get("bridge")} (${fd.get("ip_cidr") || "DHCP"})`],
        ["DNS", fd.get("dns") || "Host default"],
        ["Start at Boot", fd.get("onboot") === "1" ? "Yes" : "No"],
      ];
      $("#ct-confirm-summary").innerHTML = `<table class="kv-table"><tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><strong>${esc(String(v))}</strong></td></tr>`).join("")}</tbody></table>`;
    }
  }
  $("#ctwiz-back-btn").addEventListener("click", () => setCtWizStep(state.ctWizStep - 1));
  $("#ctwiz-next-btn").addEventListener("click", () => setCtWizStep(state.ctWizStep + 1));
  $("#ct-wizard-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-ctwiz-step]");
    if (b) setCtWizStep(Number(b.dataset.ctwizStep));
  });

  function setWizStep(step) {
    state.wizStep = Math.max(0, Math.min(7, step));
    document.querySelectorAll("[data-wiz-step]").forEach((b) => b.classList.toggle("active", Number(b.dataset.wizStep) === state.wizStep));
    document.querySelectorAll("[data-wiz-panel]").forEach((p) => { p.hidden = Number(p.dataset.wizPanel) !== state.wizStep; });
    $("#wiz-back-btn").disabled = state.wizStep === 0;
    $("#wiz-next-btn").hidden = state.wizStep === 7;
    $("#wiz-finish-btn").hidden = state.wizStep !== 7;
    if (state.wizStep === 7) {
      const fd = new FormData($("#create-vm-form"));
      const rows = [
        ["VM ID", fd.get("id") || "Auto"],
        ["Name", fd.get("name") || "-"],
        ["ISO", fd.get("iso") || "None"],
        ["Machine / BIOS", `${fd.get("machine")} / ${fd.get("bios")}`],
        ["Disk", `${fd.get("disk_gb")} GiB (${fd.get("disk_bus")})`],
        ["CPU", `${fd.get("sockets")} socket x ${fd.get("cores")} cores (${fd.get("cpu_type")})`],
        ["Memory", `${fd.get("memory_mb")} MiB`],
        ["Network", `${fd.get("bridge")}${fd.get("vlan") ? ` (VLAN ${fd.get("vlan")})` : ""}`],
      ];
      $("#vm-confirm-summary").innerHTML = `<table class="kv-table"><tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><strong>${esc(String(v))}</strong></td></tr>`).join("")}</tbody></table>`;
    }
  }
  $("#wiz-back-btn").addEventListener("click", () => setWizStep(state.wizStep - 1));
  $("#wiz-next-btn").addEventListener("click", () => setWizStep(state.wizStep + 1));
  $("#vm-wizard-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-wiz-step]");
    if (b) setWizStep(Number(b.dataset.wizStep));
  });

  $("#tree-view-select").addEventListener("change", (e) => {
    state.treeView = e.target.value;
    renderTree();
  });

  document.addEventListener("change", (e) => {
    if (e.target.name === "os_media") {
      const noMedia = e.target.value === "none";
      const row = $("#vm-iso-row");
      if (row) row.style.opacity = noMedia ? "0.45" : "1";
      const isoSel = $("#vm-iso");
      const stSel = $("#vm-iso-storage");
      if (isoSel) isoSel.disabled = noMedia;
      if (stSel) stSel.disabled = noMedia;
    }
    if (e.target.id === "dd-spindown-sel" && state.activeDiskDevice) {
      api("/disks/spindown", "POST", { device: state.activeDiskDevice, timeout_mins: Number(e.target.value) })
        .then((r) => flash(r.message || "Spindown timeout updated."))
        .catch((err) => alert(err.message));
    }
    if (e.target.id === "vm-ostype") {
      const verSel = $("#vm-osver");
      if (!verSel) return;
      const map = {
        linux: [["l26", "6.x - 2.6 Kernel"], ["l24", "2.4 Kernel"]],
        windows: [["win11", "11 / 2022 / 2025"], ["win10", "10 / 2016 / 2019"], ["win8", "8.x / 2012"]],
        other: [["other", "Other OS"]],
      };
      const opts = map[e.target.value] || map.other;
      verSel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    }
  });

  document.addEventListener("contextmenu", (e) => {
    const item = e.target.closest(".tree-item[data-scope]");
    const menu = $("#tree-ctx-menu");
    if (!item || (item.dataset.scope !== "vm" && item.dataset.scope !== "ct")) {
      menu.hidden = true;
      return;
    }
    e.preventDefault();
    const sc = item.dataset.scope;
    const id = item.dataset.id;
    if (sc === "vm") {
      const vm = state.vms.find((v) => String(v.id) === String(id));
      if (!vm) return;
      menu.innerHTML = vm.status === "running"
        ? `<button type="button" class="ctx-menu-item" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
           <button type="button" class="ctx-menu-item" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>
           <div class="ctx-menu-sep"></div>
           <button type="button" class="ctx-menu-item danger" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
           <button type="button" class="ctx-menu-item danger" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
        : `${vm.is_template ? "" : `<button type="button" class="ctx-menu-item" data-vm-act="start" data-vm-id="${vm.id}">Start</button>`}
           <button type="button" class="ctx-menu-item" data-vm-clone="${vm.id}">Clone</button>
           ${vm.is_template ? "" : `<button type="button" class="ctx-menu-item" data-vm-tpl="${vm.id}">Convert to Template</button>`}
           <button type="button" class="ctx-menu-item" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
           <div class="ctx-menu-sep"></div>
           <button type="button" class="ctx-menu-item danger" data-vm-del="${vm.id}">Remove</button>`;
    } else {
      const ct = state.containers.find((c) => c.name === id);
      if (!ct) return;
      menu.innerHTML = ct.state === "running"
        ? `<button type="button" class="ctx-menu-item danger" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Stop</button>`
        : `<button type="button" class="ctx-menu-item" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>
           <button type="button" class="ctx-menu-item danger" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`;
    }
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 190)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 200)}px`;
    menu.hidden = false;
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "scope-notes") {
      localStorage.setItem(getNotesKey(), e.target.value);
    }
  });

  $("#create-vm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const idRaw = String(fd.get("id") || "").trim();
      const vlanRaw = String(fd.get("vlan") || "").trim();
      const res = await api("/vms", "POST", {
        id: idRaw ? Number(idRaw) : null,
        name: String(fd.get("name")), sockets: Number(fd.get("sockets")), cores: Number(fd.get("cores")),
        cpu_type: String(fd.get("cpu_type")), memory_mb: Number(fd.get("memory_mb")), disk_gb: Number(fd.get("disk_gb")),
        storage: String(fd.get("storage") || "local"),
        disk_bus: String(fd.get("disk_bus")), machine: String(fd.get("machine")), bios: String(fd.get("bios")),
        bridge: String(fd.get("bridge")), vlan: vlanRaw ? Number(vlanRaw) : null,
        iso: fd.get("os_media") === "none" ? null : (String(fd.get("iso")) || null),
        onboot: fd.get("onboot") === "1",
        agent: fd.get("agent") === "1",
        tpm2: fd.get("tpm2") === "1",
      });
      $("#vm-modal").close();
      e.target.reset();
      state.scopeType = "vm";
      state.scopeId = res.data.id;
      state.tab = "summary";
      flash(`Created VM ${res.data.id}`);
      await refreshAll();
    } catch (err) { $("#vm-error").textContent = err.message; $("#vm-error").hidden = false; }
  });

  $("#create-ct-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const name = String(fd.get("name"));
      const [dist, release] = String(fd.get("template") || "debian|trixie").split("|");
      await api("/containers", "POST", {
        name,
        dist: dist || "debian",
        release: release || "trixie",
        storage: String(fd.get("disk_storage") || fd.get("storage") || "local"),
        disk_gb: Number(fd.get("disk_gb") || 8),
        cores: Number(fd.get("cores") || 1),
        memory_mb: Number(fd.get("memory_mb") || 512),
        swap_mb: Number(fd.get("swap_mb") || 512),
        bridge: String(fd.get("bridge") || "vmbr0"),
        ip_cidr: String(fd.get("ip_cidr") || "") || null,
        gateway: String(fd.get("gateway") || "") || null,
        dns: String(fd.get("dns") || "") || null,
        password: String(fd.get("password") || "") || null,
        onboot: fd.get("onboot") === "1",
        unprivileged: fd.get("unprivileged") === "1",
        nesting: fd.get("nesting") === "1",
      });
      $("#ct-modal").close();
      e.target.reset();
      state.scopeType = "ct";
      state.scopeId = name;
      state.tab = "summary";
      flash(`Created CT ${name}`);
      await refreshAll();
    } catch (err) { $("#ct-error").textContent = err.message; $("#ct-error").hidden = false; }
  });

  document.addEventListener("click", async (e) => {
    const ctxMenu = $("#tree-ctx-menu");
    if (ctxMenu && !ctxMenu.hidden) ctxMenu.hidden = true;

    if (e.target.id === "toggle-node-tree") {
      e.stopPropagation();
      state.nodeCollapsed = !state.nodeCollapsed;
      renderTree();
      return;
    }
    const dockBtn = e.target.closest("[data-dock-tab]");
    if (dockBtn) {
      state.dockTab = dockBtn.dataset.dockTab;
      renderTasksDock();
      return;
    }
    const scopeBtn = e.target.closest("[data-scope]");
    if (scopeBtn) {
      state.scopeType = scopeBtn.dataset.scope;
      state.scopeId = scopeBtn.dataset.id;
      state.tab = "summary";
      state.openDrawer = "";
      closeTree();
      renderAll();
      await refreshAll(true);
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      state.tab = tabBtn.dataset.tab;
      state.openDrawer = "";
      renderAll();
      if (state.tab === "shell") {
        connectShell(state.scopeType === "ct" ? `lxc:${state.scopeId}` : "host");
      } else if (state.tab === "console" && state.scopeType === "vm") {
        const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
        if (vm && vm.status === "running") connectInlineVnc(vm.id);
      } else {
        await refreshAll(true);
      }
      return;
    }
    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) { document.getElementById(closeBtn.dataset.closeModal)?.close(); return; }
    if (e.target.id === "shell-connect-btn") { connectShell(state.shellTarget); return; }
    if (e.target.id === "node-quick-shell") {
      state.tab = "shell";
      renderAll();
      connectShell("host");
      return;
    }
    const nodePwr = e.target.closest("[data-node-power]");
    if (nodePwr && confirm(`Are you sure you want to ${nodePwr.dataset.nodePower} host '${state.telemetry?.hostname || "cerove"}'?`)) {
      try { await api(`/node/power/${nodePwr.dataset.nodePower}`, "POST"); flash(`Host ${nodePwr.dataset.nodePower} initiated.`); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vncBtn = e.target.closest("[data-vm-vnc]");
    if (vncBtn) { openVncConsole(Number(vncBtn.dataset.vmVnc), vncBtn.dataset.vmName || ""); return; }

    const inlineVncBtn = e.target.closest("[data-inline-vnc]");
    if (inlineVncBtn) { connectInlineVnc(Number(inlineVncBtn.dataset.inlineVnc)); return; }
    if (e.target.id === "open-ct-console-btn") {
      state.tab = "shell";
      renderContextNav();
      renderMain();
      return;
    }
    if (e.target.id === "inline-vnc-cad") { if (inlineRfb) inlineRfb.sendCtrlAltDel(); return; }

    const drawerBtn = e.target.closest("[data-toggle-drawer]");
    if (drawerBtn) {
      const name = drawerBtn.dataset.toggleDrawer;
      state.openDrawer = state.openDrawer === name ? "" : name;
      renderMain();
      return;
    }

    const dSub = e.target.closest("[data-disk-sub]");
    if (dSub) {
      state.diskSubTab = dSub.dataset.diskSub;
      renderMain();
      return;
    }

    const dDet = e.target.closest("[data-disk-detail]");
    if (dDet) {
      const dev = dDet.dataset.diskDetail;
      state.activeDiskDevice = dev;
      $("#dd-body").innerHTML = "Loading S.M.A.R.T &amp; HDD Standby telemetry...";
      $("#disk-detail-modal").showModal();
      try {
        const res = await api(`/disks/detail?device=${encodeURIComponent(dev)}`);
        const d = res.data;
        const tempColor = d.temperature_c == null ? "var(--text-muted)" : d.temperature_c >= 55 ? "var(--danger)" : d.temperature_c >= 45 ? "#d97706" : "var(--ok)";
        const healthCls = d.health === "Healthy" ? "running" : "stopped";
        const timeouts = [[0, "Disabled"], [5, "5 Minutes"], [10, "10 Minutes"], [15, "15 Minutes"], [30, "30 Minutes"], [60, "1 Hour"], [120, "2 Hours"]];
        $("#dd-body").innerHTML = `
          <div class="dd-head">
            <div><strong style="font-size:1.02rem;">${esc(d.model)}</strong><div class="helper-text" style="margin:0;"><code>${esc(d.device)}</code></div></div>
            <div class="action-row"><span class="helper-text" style="margin:0;">Disk state</span><span class="status-tag status-${healthCls}">${esc(d.health)}</span></div>
          </div>
          <div class="dd-metrics">
            <div><div class="dd-metric-lbl">Power-on hours (S.M.A.R.T)</div><div class="dd-metric-val">${d.power_on_hours != null ? `${d.power_on_hours} hours` : "N/A"}</div></div>
            <div><div class="dd-metric-lbl">Temperature</div><div class="dd-metric-val" style="color:${tempColor};">${d.temperature_c != null ? `${d.temperature_c}°C` : "N/A"}</div></div>
          </div>
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr><td>Disk capacity</td><td><strong>${esc(d.capacity)}</strong></td></tr>
            <tr><td>Disk type</td><td><strong>${esc(d.disk_type)}</strong></td></tr>
            <tr><td>Used by</td><td>${esc(d.used_by)}</td></tr>
            <tr><td>Disk brand / Model</td><td>${esc(d.model)}</td></tr>
            <tr><td>SN Number</td><td><code>${esc(d.serial)}</code></td></tr>
          </tbody></table></div>
          <div class="dd-standby">
            <div class="dd-head" style="margin-bottom:8px;">
              <div><strong>Drive Standby (HDD Spindown)</strong><div class="helper-text" style="margin:0;">Puts idle drive to sleep to save power and reduce wear.</div></div>
              <span class="status-tag status-${d.standby_state.includes("ACTIVE") ? "running" : "stopped"}">${esc(d.standby_state)}</span>
            </div>
            <div class="action-row">
              <label for="dd-spindown-sel" style="font-size:0.82rem;color:var(--text-muted);">Idle Timeout:</label>
              <select id="dd-spindown-sel" style="min-height:32px;padding:4px 10px;border:1px solid var(--border);border-radius:4px;background:var(--bg);">${timeouts.map(([v, l]) => `<option value="${v}" ${d.idle_timeout_mins === v ? "selected" : ""}>${l}</option>`).join("")}</select>
              <button type="button" class="btn-secondary btn-sm" id="dd-sleep-now-btn">Sleep Now</button>
            </div>
          </div>`;
      } catch (err) {
        $("#dd-body").innerHTML = `<div class="error-inline">${esc(err.message)}</div>`;
      }
      return;
    }

    if (e.target.id === "dd-sleep-now-btn" && state.activeDiskDevice) {
      try { const r = await api("/disks/sleep", "POST", { device: state.activeDiskDevice }); flash(r.message || "Drive put to sleep."); $("#disk-detail-modal").close(); }
      catch (err) { alert(err.message); }
      return;
    }

    const dMount = e.target.closest("[data-disk-mount]");
    if (dMount) {
      const [dev, defLabel] = dMount.dataset.diskMount.split("|");
      const label = prompt(`Mount ${dev} without erasing data. Enter Storage Pool label:`, defLabel || "nas-disk");
      if (!label) return;
      try { await api("/disks/mount", "POST", { device: dev, label, register_pool: true }); flash(`Mounted ${dev} as Storage Pool '${label}'.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const dFmt = e.target.closest("[data-disk-fmt]");
    if (dFmt) {
      const dev = dFmt.dataset.diskFmt;
      const fs = prompt(`WARNING: ERASES ALL DATA on ${dev}! Enter filesystem (btrfs, ext4, or xfs):`, "btrfs");
      if (!fs) return;
      try { const r = await api("/disks/format", "POST", { device: dev, fstype: fs }); flash(r.message || "Disk formatted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "scan-raid-btn") {
      try { const r = await api("/raid/scan", "POST"); flash(r.message || "RAID scan completed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "smb-install-btn" && confirm("Install Samba NAS Server via apt-get?")) {
      flash("Installing Samba...");
      try { await api("/smb/install", "POST"); flash("Samba installed and active."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const smbDel = e.target.closest("[data-smb-del]");
    if (smbDel && confirm(`Remove SMB share '${smbDel.dataset.smbDel}'?`)) {
      try { await api(`/smb/shares/${encodeURIComponent(smbDel.dataset.smbDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const smbUDel = e.target.closest("[data-smb-user-del]");
    if (smbUDel && confirm(`Remove SMB user '${smbUDel.dataset.smbUserDel}'?`)) {
      try { await api(`/smb/users/${encodeURIComponent(smbUDel.dataset.smbUserDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const qSmb = e.target.closest("[data-quick-smb]");
    if (qSmb) {
      const [name, path] = qSmb.dataset.quickSmb.split("|");
      try { await api("/smb/shares", "POST", { name, path, guest_ok: true, read_only: false }); flash(`Shared '${name}' via SMB (${path}).`); state.tab = "smb"; await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmAct = e.target.closest("[data-vm-act]");
    if (vmAct) { await api(`/vms/${vmAct.dataset.vmId}/${vmAct.dataset.vmAct}`, "POST"); flash(`VM ${vmAct.dataset.vmId}: ${vmAct.dataset.vmAct}`); await refreshAll(); return; }

    const vmDel = e.target.closest("[data-vm-del]");
    if (vmDel && confirm(`Delete VM ${vmDel.dataset.vmDel}?`)) {
      await api(`/vms/${vmDel.dataset.vmDel}`, "DELETE");
      state.scopeType = "datacenter"; state.scopeId = "datacenter"; state.tab = "summary";
      flash(`Deleted VM ${vmDel.dataset.vmDel}`); await refreshAll(); return;
    }

    const vmBak = e.target.closest("[data-vm-backup]");
    if (vmBak) { await api(`/vms/${vmBak.dataset.vmBackup}/backup`, "POST"); flash(`Backup started for VM ${vmBak.dataset.vmBackup}`); await refreshAll(); return; }

    const bakRes = e.target.closest("[data-bak-restore]");
    if (bakRes && confirm(`Restore ${bakRes.dataset.bakRestore}?`)) { await api(`/backups/${encodeURIComponent(bakRes.dataset.bakRestore)}/restore${storageQS()}`, "POST"); flash("Backup restored."); await refreshAll(); return; }

    const bakDel = e.target.closest("[data-bak-del]");
    if (bakDel && confirm(`Delete ${bakDel.dataset.bakDel}?`)) { await api(`/backups/${encodeURIComponent(bakDel.dataset.bakDel)}${storageQS()}`, "DELETE"); await refreshAll(); return; }

    const snapRb = e.target.closest("[data-snap-rb]");
    if (snapRb && confirm(`Rollback to ${snapRb.dataset.snapRb}?`)) { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapRb.dataset.snapRb)}/rollback`, "POST"); flash("Rollback complete."); return; }

    const snapDel = e.target.closest("[data-snap-del]");
    if (snapDel) { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapDel.dataset.snapDel)}`, "DELETE"); await refreshAll(); return; }

    const ctAct = e.target.closest("[data-ct-act]");
    if (ctAct) { await api(`/containers/${encodeURIComponent(ctAct.dataset.ctName)}/${ctAct.dataset.ctAct}`, "POST"); await refreshAll(); return; }

    const isoDel = e.target.closest("[data-iso-del]");
    if (isoDel && confirm(`Delete ${isoDel.dataset.isoDel}?`)) { await api(`/storage/isos/${encodeURIComponent(isoDel.dataset.isoDel)}${storageQS()}`, "DELETE"); await refreshAll(); return; }

    const cRm = e.target.closest("[data-cluster-rm]");
    if (cRm) { await api(`/cluster/nodes/${encodeURIComponent(cRm.dataset.clusterRm)}`, "DELETE"); await refreshAll(); return; }

    const haDel = e.target.closest("[data-ha-del]");
    if (haDel) { await api(`/ha/${haDel.dataset.haDel}`, "DELETE"); await refreshAll(); return; }

    const fwDel = e.target.closest("[data-fw-del]");
    if (fwDel) { await api(`/firewall/${fwDel.dataset.fwDel}`, "DELETE"); await refreshAll(); return; }

    const schedDel = e.target.closest("[data-sched-del]");
    if (schedDel) { await api(`/schedules/${schedDel.dataset.schedDel}`, "DELETE"); await refreshAll(); return; }

    const userDel = e.target.closest("[data-user-del]");
    if (userDel && confirm(`Delete user ${userDel.dataset.userDel}?`)) {
      try { await api(`/users/${encodeURIComponent(userDel.dataset.userDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const tokDel = e.target.closest("[data-token-del]");
    if (tokDel && confirm(`Revoke API token ${tokDel.dataset.tokenDel}?`)) {
      try { await api(`/tokens/${encodeURIComponent(tokDel.dataset.tokenDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "apply-fw-btn") {
      try { await api("/firewall/apply", "POST"); flash("Firewall rules applied to nftables."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "apply-net-btn") {
      try { await api("/network/apply", "POST"); flash("Network configuration applied (ifreload -a)."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "apply-sdn-btn") {
      try { await api("/sdn/apply", "POST"); flash("SDN VXLAN VNets applied."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "sync-cluster-btn") {
      try { const r = await api("/cluster/sync", "POST"); flash(`Cluster synced to ${r.synced || 0} peer(s).`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const svcAct = e.target.closest("[data-svc-act]");
    if (svcAct) {
      try { await api(`/node/services/${encodeURIComponent(svcAct.dataset.svcName)}/${svcAct.dataset.svcAct}`, "POST"); flash(`Service ${svcAct.dataset.svcName}: ${svcAct.dataset.svcAct}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "refresh-syslog-btn") {
      const r = await api("/node/syslog").catch(() => ({ data: [] }));
      state.syslog = r.data || [];
      renderMain();
      return;
    }

    if (e.target.id === "refresh-apt-btn") {
      flash("Running apt-get update...");
      try { const r = await api("/node/updates/refresh", "POST"); flash(`APT refreshed: ${r.upgradable || 0} upgradable.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "upgrade-apt-btn" && confirm("Upgrade all Debian packages now?")) {
      flash("Upgrading packages (apt-get upgrade -y)...");
      try { const r = await api("/node/updates/upgrade", "POST"); flash(r.message || "Packages upgraded."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "save-notes-btn") {
      const txt = $("#scope-notes")?.value || "";
      const key = getNotesKey();
      localStorage.setItem(key, txt);
      try { await api("/notes", "PUT", { key, text: txt }); state.notes[key] = txt; flash("Notes saved to server."); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "corosync-init-btn") {
      try { await api("/cluster/corosync-init", "POST"); flash("Corosync configuration written & service restarted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "ceph-install-btn" && confirm("Install Ceph packages via apt-get?")) {
      flash("Installing Ceph...");
      try { await api("/ceph/install", "POST"); flash("Ceph installed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "acme-renew-btn") {
      flash("Requesting Let's Encrypt certificate via certbot...");
      try { const r = await api("/acme/renew", "POST"); flash(r.message || "ACME certificate renewed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const realmDel = e.target.closest("[data-realm-del]");
    if (realmDel) { await api(`/realms/${encodeURIComponent(realmDel.dataset.realmDel)}`, "DELETE"); await refreshAll(); return; }

    const aclDel = e.target.closest("[data-acl-del]");
    if (aclDel) { await api(`/acls/${aclDel.dataset.aclDel}`, "DELETE"); await refreshAll(); return; }

    const zfsScrub = e.target.closest("[data-zfs-scrub]");
    if (zfsScrub) {
      const r = await api("/storage/zfs/scrub", "POST", { pool: zfsScrub.dataset.zfsScrub });
      flash(r.message || "ZFS scrub started."); await refreshAll(); return;
    }

    const histRange = e.target.closest("[data-hist-range]");
    if (histRange) {
      state.historyRange = histRange.dataset.histRange;
      await refreshAll(); return;
    }

    const ctBak = e.target.closest("[data-ct-backup]");
    if (ctBak) {
      flash(`Backing up CT ${ctBak.dataset.ctBackup}...`);
      try { await api(`/containers/${encodeURIComponent(ctBak.dataset.ctBackup)}/backup`, "POST"); flash("CT backup created."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctSnapNew = e.target.closest("[data-ct-snap-create]");
    if (ctSnapNew) {
      try { await api(`/containers/${encodeURIComponent(ctSnapNew.dataset.ctSnapCreate)}/snapshots`, "POST"); flash("CT snapshot created."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctSnapDel = e.target.closest("[data-ct-snap-del]");
    if (ctSnapDel) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots/${encodeURIComponent(ctSnapDel.dataset.ctSnapDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const poolDel = e.target.closest("[data-pool-del]");
    if (poolDel && confirm(`Remove storage pool ${poolDel.dataset.poolDel}?`)) {
      try { await api(`/storage/pools/${encodeURIComponent(poolDel.dataset.poolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const sdnDel = e.target.closest("[data-sdn-del]");
    if (sdnDel) { await api(`/sdn/${encodeURIComponent(sdnDel.dataset.sdnDel)}`, "DELETE"); await refreshAll(); return; }

    const repDel = e.target.closest("[data-rep-del]");
    if (repDel) { await api(`/replication/${repDel.dataset.repDel}`, "DELETE"); await refreshAll(); return; }

    const tplDl = e.target.closest("[data-tpl-dl]");
    if (tplDl) {
      const [dist, release] = tplDl.dataset.tplDl.split("|");
      $("#ct-tpl-modal")?.close();
      flash(`Downloading LXC template ${dist}/${release}...`);
      try { await api(`/storage/lxc-templates/download${storageQS()}`, "POST", { dist, release }); flash(`Downloaded ${dist}/${release}.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "open-ct-tpl-modal") {
      state.tplSearch = "";
      if ($("#ct-tpl-search")) $("#ct-tpl-search").value = "";
      renderTplCatalog();
      $("#ct-tpl-modal")?.showModal();
      return;
    }

    const localTplDel = e.target.closest("[data-local-tpl-del]");
    if (localTplDel && confirm(`Delete template ${localTplDel.dataset.localTplDel}?`)) {
      try { await api(`/storage/lxc-templates/${encodeURIComponent(localTplDel.dataset.localTplDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmClone = e.target.closest("[data-vm-clone]");
    if (vmClone) {
      const name = prompt("New cloned VM name:", `vm-${vmClone.dataset.vmClone}-clone`);
      if (!name) return;
      try { await api(`/vms/${vmClone.dataset.vmClone}/clone`, "POST", { name }); flash(`Cloned VM ${vmClone.dataset.vmClone}.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmTpl = e.target.closest("[data-vm-tpl]");
    if (vmTpl && confirm(`Convert VM ${vmTpl.dataset.vmTpl} to a read-only template?`)) {
      try { await api(`/vms/${vmTpl.dataset.vmTpl}/template`, "POST"); flash(`VM ${vmTpl.dataset.vmTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmMig = e.target.closest("[data-vm-migrate]");
    if (vmMig) {
      const target = prompt("Target cluster peer node name:");
      if (!target) return;
      try {
        const res = await api(`/vms/${vmMig.dataset.vmMigrate}/migrate`, "POST", { target_node: target, online: vmMig.dataset.vmOnline === "1" });
        flash(res.message || "Migration complete.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctClone = e.target.closest("[data-ct-clone]");
    if (ctClone) {
      const dst = prompt("New cloned CT name:", `${ctClone.dataset.ctClone}-clone`);
      if (!dst) return;
      try { await api(`/containers/${encodeURIComponent(ctClone.dataset.ctClone)}/clone`, "POST", { name: dst }); flash(`Cloned CT ${ctClone.dataset.ctClone} -> ${dst}.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctTpl = e.target.closest("[data-ct-tpl]");
    if (ctTpl && confirm(`Convert CT ${ctTpl.dataset.ctTpl} to a template?`)) {
      try { await api(`/containers/${encodeURIComponent(ctTpl.dataset.ctTpl)}/template`, "POST"); flash(`CT ${ctTpl.dataset.ctTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const netDel = e.target.closest("[data-net-del]");
    if (netDel && confirm(`Remove interface '${netDel.dataset.netDel}' from /etc/network/interfaces?`)) {
      try { await api(`/network/${encodeURIComponent(netDel.dataset.netDel)}`, "DELETE"); flash(`Removed ${netDel.dataset.netDel}. Click Apply Configuration to reload.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const fwAliasDel = e.target.closest("[data-fwalias-del]");
    if (fwAliasDel) {
      try { await api(`/firewall/aliases/${encodeURIComponent(fwAliasDel.dataset.fwaliasDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const fwGroupDel = e.target.closest("[data-fwgroup-del]");
    if (fwGroupDel) {
      try { await api(`/firewall/groups/${encodeURIComponent(fwGroupDel.dataset.fwgroupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const rpoolDel = e.target.closest("[data-rpool-del]");
    if (rpoolDel) {
      try { await api(`/resource-pools/${encodeURIComponent(rpoolDel.dataset.rpoolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const peerBtn = e.target.closest("[data-peer-node]");
    if (peerBtn && confirm(`Send action to peer node '${peerBtn.dataset.peerNode}' (${peerBtn.dataset.peerPath})?`)) {
      try {
        await api("/cluster/proxy", "POST", { node: peerBtn.dataset.peerNode, method: "POST", path: peerBtn.dataset.peerPath });
        flash(`Proxied action to peer '${peerBtn.dataset.peerNode}'.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctMig = e.target.closest("[data-ct-migrate]");
    if (ctMig) {
      const target = prompt("Target cluster peer node name for CT migration:");
      if (!target) return;
      flash(`Migrating CT ${ctMig.dataset.ctMigrate} to ${target}...`);
      try {
        const res = await api(`/containers/${encodeURIComponent(ctMig.dataset.ctMigrate)}/migrate`, "POST", { target_node: target, online: true });
        flash(res.message || "CT migrated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "ceph-boot-btn" && confirm("Bootstrap Ceph MON + MGR on this node?")) {
      const net = prompt("Ceph public network CIDR (leave blank to auto-detect):", "") || "";
      flash("Bootstrapping Ceph MON + MGR...");
      try { const r = await api("/ceph/bootstrap", "POST", { public_network: net }); flash(r.message || "Ceph bootstrapped."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const iscsiOut = e.target.closest("[data-iscsi-logout]");
    if (iscsiOut && confirm("Logout of this iSCSI session?")) {
      const [portal, iqn] = iscsiOut.dataset.iscsiLogout.split("|");
      try { await api("/storage/iscsi/logout", "POST", { portal, iqn }); flash("iSCSI session logged out."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const bakFiles = e.target.closest("[data-bak-files]");
    if (bakFiles) {
      const name = bakFiles.dataset.bakFiles;
      flash(`Listing files inside ${name}...`);
      try {
        const r = await api(`/backups/${encodeURIComponent(name)}/files${storageQS()}`);
        state.backupFileArchive = name;
        state.backupFiles = r.data || [];
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "close-bak-files") {
      state.backupFileArchive = "";
      state.backupFiles = [];
      renderMain();
      return;
    }

    const bakEnc = e.target.closest("[data-bak-enc]");
    if (bakEnc) {
      flash(`Encrypting ${bakEnc.dataset.bakEnc} (AES-256)...`);
      try { const r = await api(`/backups/${encodeURIComponent(bakEnc.dataset.bakEnc)}/encrypt${storageQS()}`, "POST"); flash(`Created encrypted archive ${r.file}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const bakSync = e.target.closest("[data-bak-sync]");
    if (bakSync) {
      flash(`Syncing ${bakSync.dataset.bakSync} to remote backup target...`);
      try { const r = await api(`/backups/${encodeURIComponent(bakSync.dataset.bakSync)}/sync${storageQS()}`, "POST"); flash(r.message || "Synced to remote."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmSer = e.target.closest("[data-vm-serial]");
    if (vmSer) {
      const target = `serial:${vmSer.dataset.vmSerial}`;
      state.shellTarget = target;
      renderMain();
      connectShell(target);
      return;
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "shell-input-form") {
      e.preventDefault();
      const inp = $("#shell-cmd-input");
      if (!shellWs || shellWs.readyState !== WebSocket.OPEN) { connectShell(state.shellTarget); return; }
      appendShell(`$ ${inp.value}\n`);
      shellWs.send(`${inp.value}\n`);
      inp.value = "";
      return;
    }
    if (e.target.id === "create-cluster-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/cluster/create", "POST", { cluster_name: String(fd.get("cluster_name")) });
      flash("Cluster created."); await refreshAll(); return;
    }
    if (e.target.id === "join-node-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/cluster/join", "POST", { name: String(fd.get("name")), endpoint: String(fd.get("endpoint")) });
      e.target.reset(); flash("Peer node added."); await refreshAll(); return;
    }
    if (e.target.id === "ha-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/ha", "POST", { vmid: Number(fd.get("vmid")), desired_state: String(fd.get("desired_state")) });
      flash("HA policy saved."); await refreshAll(); return;
    }
    if (e.target.id === "add-bridge-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/network/bridge", "POST", {
          name: String(fd.get("name")),
          ports: String(fd.get("ports") || ""),
          cidr: String(fd.get("cidr") || ""),
          gateway: String(fd.get("gateway") || ""),
          vlan_aware: fd.get("vlan_aware") === "1",
        });
        e.target.reset();
        flash("Bridge written to /etc/network/interfaces. Click 'Apply Configuration' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "add-bond-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/network/bond", "POST", {
          name: String(fd.get("name")),
          slaves: String(fd.get("slaves")),
          mode: String(fd.get("mode") || "802.3ad"),
        });
        e.target.reset();
        flash("Linux Bond written to /etc/network/interfaces. Click 'Apply Configuration' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "add-vlan-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/network/vlan", "POST", {
          name: String(fd.get("name")),
          raw_device: String(fd.get("raw_device") || "") || null,
          cidr: String(fd.get("cidr") || "") || null,
        });
        e.target.reset();
        flash("Linux VLAN written to /etc/network/interfaces. Click 'Apply Configuration' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "host-sys-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/node/system-info", "POST", {
          timezone: String(fd.get("timezone") || "") || null,
          dns: String(fd.get("dns") || ""),
          hosts: String(fd.get("hosts") || ""),
        });
        state.openDrawer = "";
        flash("Host DNS, Hosts, and Timezone updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "fw-alias-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall/aliases", "POST", { name: String(fd.get("name")), cidr: String(fd.get("cidr")), comment: String(fd.get("comment") || "") });
        e.target.reset(); flash("Firewall alias saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "fw-group-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall/groups", "POST", { name: String(fd.get("name")), protocol: String(fd.get("protocol")), ports: String(fd.get("ports")) });
        e.target.reset(); flash("Security group saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "rpool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vms = String(fd.get("vms") || "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
      const cts = String(fd.get("cts") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api("/resource-pools", "POST", { id: String(fd.get("id")), comment: String(fd.get("comment") || ""), vms, cts });
        e.target.reset(); flash("Resource pool saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "zfs-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devices = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!confirm(`WARNING: Creating ZFS pool will erase ${devices.join(", ")}. Continue?`)) return;
      try {
        const r = await api("/storage/zfs", "POST", { name: String(fd.get("name")), raid_level: String(fd.get("raid_level") || "single"), devices });
        e.target.reset(); flash(r.message || "ZFS pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "lvmthin-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dev = String(fd.get("device") || "");
      if (!confirm(`WARNING: Creating LVM-Thin pool will erase ${dev}. Continue?`)) return;
      try {
        const r = await api("/storage/lvmthin", "POST", { name: String(fd.get("name")), device: dev });
        e.target.reset(); flash(r.message || "LVM-Thin pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "fw-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/firewall", "POST", {
        scope: String(fd.get("scope") || "datacenter"),
        target_ip: String(fd.get("target_ip") || ""),
        direction: String(fd.get("direction")),
        action: String(fd.get("action")),
        protocol: String(fd.get("protocol")),
        port: String(fd.get("port") || "any"),
      });
      e.target.reset(); flash("Firewall rule added."); await refreshAll(); return;
    }
    if (e.target.id === "acl-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/acls", "POST", { path: String(fd.get("path")), user: String(fd.get("user")), role: String(fd.get("role")) });
      e.target.reset(); flash("Object ACL added."); await refreshAll(); return;
    }
    if (e.target.id === "zfs-snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/storage/zfs/snapshots", "POST", { dataset: String(fd.get("dataset")), name: String(fd.get("name")) });
      e.target.reset(); flash(r.message || "ZFS snapshot created."); await refreshAll(); return;
    }
    if (e.target.id === "sched-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vmidRaw = String(fd.get("vmid") || "");
      try {
        await api("/schedules", "POST", {
          target_type: String(fd.get("target_type") || "all"),
          vmid: vmidRaw ? Number(vmidRaw) : null,
          target_storage: String(fd.get("target_storage") || "local"),
          compression: String(fd.get("compression") || "zstd"),
          interval_hours: Number(fd.get("interval_hours") || 24),
          keep_last: Number(fd.get("keep_last") || 5),
          enabled: true,
        });
        flash("Backup schedule created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "notif-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/notifications", "PUT", {
          webhook_url: String(fd.get("webhook_url") || ""),
          notify_on_backup: fd.get("notify_on_backup") === "1",
          notify_on_ha: fd.get("notify_on_ha") === "1",
        });
        flash("Notification settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "realm-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/realms", "POST", {
          name: String(fd.get("name")),
          kind: String(fd.get("kind")),
          endpoint: String(fd.get("endpoint")),
          base_dn_or_client: String(fd.get("base_dn_or_client")),
          client_secret: String(fd.get("client_secret") || "") || null,
        });
        e.target.reset(); flash("External auth realm added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "sec-policy-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/security/policy", "PUT", { enforce_2fa: fd.get("enforce_2fa") === "1" });
        flash("Global 2FA security policy updated."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "remote-bak-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/backups/remote-config", "PUT", {
          kind: String(fd.get("kind") || "none"),
          endpoint: String(fd.get("endpoint") || ""),
          bucket_or_path: String(fd.get("bucket_or_path") || ""),
          access_key: String(fd.get("access_key") || ""),
          secret_key: String(fd.get("secret_key") || ""),
          encryption_key: String(fd.get("encryption_key") || ""),
          auto_encrypt: false,
          auto_sync: false,
        });
        flash("Remote backup & encryption settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "iscsi-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/storage/iscsi", "POST", { portal: String(fd.get("portal")), iqn: String(fd.get("iqn") || "") || null });
        e.target.reset(); flash(r.message || "iSCSI target connected."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "ceph-pool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/pools", "POST", { name: String(fd.get("name")), pg_num: Number(fd.get("pg_num") || 32), register_storage: true });
        e.target.reset(); flash(r.message || "Ceph pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "ceph-fs-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/fs", "POST", { name: String(fd.get("name")) });
        e.target.reset(); flash(r.message || "CephFS created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "acme-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/acme", "PUT", {
          domain: String(fd.get("domain")),
          email: String(fd.get("email")),
          enabled: true,
        });
        flash("ACME configuration saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "ceph-osd-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/ceph/osd", "POST", { device: String(fd.get("device")) });
        e.target.reset(); flash("Ceph OSD created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "user-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/users", "POST", {
          username: String(fd.get("username")),
          password: String(fd.get("password")),
          role: String(fd.get("role")),
          enable_totp: String(fd.get("enable_totp")) === "1",
        });
        state.lastTotpSecret = res.totp_secret || "";
        e.target.reset(); flash("User created (Argon2id hashed)."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "pool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/storage/pools", "POST", {
          id: String(fd.get("id")),
          kind: String(fd.get("kind")),
          target: String(fd.get("target")),
          username: String(fd.get("username") || "") || null,
          password: String(fd.get("password") || "") || null,
          content: String(fd.get("content") || "images, backups"),
        });
        e.target.reset(); flash("Storage pool added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "raid-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devs = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!confirm(`WARNING: Creating RAID will erase ${devs.join(", ")}. Continue?`)) return;
      try {
        const r = await api("/raid/create", "POST", { name: String(fd.get("name")), engine: String(fd.get("engine")), level: String(fd.get("level")), devices: devs });
        state.openDrawer = ""; flash(r.message || "RAID array created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "smb-share-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/smb/shares", "POST", {
          name: String(fd.get("name")),
          path: String(fd.get("path")),
          guest_ok: String(fd.get("guest_ok")) === "1",
          read_only: String(fd.get("read_only")) === "1",
          valid_users: String(fd.get("valid_users") || ""),
        });
        state.openDrawer = ""; flash("SMB share created & Samba reloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "smb-user-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/smb/users", "POST", { username: String(fd.get("username")), password: String(fd.get("password")) });
        state.openDrawer = ""; flash("SMB user saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "import-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Converting & importing virtual disk (qemu-img convert)...");
      try {
        await api(`/vms/${state.scopeId}/import-disk`, "POST", { source_path: String(fd.get("source_path")) });
        state.openDrawer = ""; flash("Virtual disk imported & attached to VM."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "sdn-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/sdn", "POST", {
          name: String(fd.get("name")),
          vni: Number(fd.get("vni")),
          peers: String(fd.get("peers") || ""),
          cidr: String(fd.get("cidr") || ""),
        });
        e.target.reset(); flash("SDN VNet saved. Click 'Apply SDN' to activate."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "rep-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/replication", "POST", {
          dataset: String(fd.get("dataset")),
          target_host: String(fd.get("target_host")),
          target_dataset: String(fd.get("target_dataset")),
          interval_mins: Number(fd.get("interval_mins") || 15),
        });
        e.target.reset(); flash("ZFS replication job added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "token-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/tokens", "POST", { token_name: String(fd.get("token_name")), role: String(fd.get("role")) });
        state.lastCreatedToken = res.data?.token_header || "";
        e.target.reset(); flash("API token created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "cloudinit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/cloudinit`, "POST", {
          user: String(fd.get("user") || "ubuntu"),
          password: String(fd.get("password") || ""),
          ssh_key: String(fd.get("ssh_key") || ""),
          ip_cidr: String(fd.get("ip_cidr") || ""),
          gateway: String(fd.get("gateway") || ""),
          dns: String(fd.get("dns") || ""),
        });
        flash("Cloud-Init ISO generated. Restart VM to apply.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "edit-vm-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const splitCsv = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api(`/vms/${state.scopeId}`, "PUT", {
          cores: Number(fd.get("cores")),
          memory_mb: Number(fd.get("memory_mb")),
          bios: String(fd.get("bios")),
          bridge: String(fd.get("bridge")),
          iso: String(fd.get("iso")),
          extra_nics: splitCsv(fd.get("extra_nics")),
          pci_devices: splitCsv(fd.get("pci_devices")),
          usb_devices: splitCsv(fd.get("usb_devices")),
          virtiofs_shares: splitCsv(fd.get("virtiofs_shares")),
          discard: String(fd.get("discard") || "1") === "1",
          io_mbps: Number(fd.get("io_mbps") || 0),
          io_iops: Number(fd.get("io_iops") || 0),
        });
        state.openDrawer = "";
        flash("Hardware updated."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "vm-hotplug-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api(`/vms/${state.scopeId}/hotplug`, "POST", {
          memory_mb: Number(fd.get("memory_mb")),
          cores: Number(fd.get("cores")),
        });
        state.openDrawer = "";
        flash(r.message || "Live hotplug applied.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "vm-monitor-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cmd = String(fd.get("command") || "").trim();
      if (!cmd) return;
      try {
        const res = await api(`/vms/${state.scopeId}/monitor`, "POST", { command: cmd });
        state.monitorLog = `${state.monitorLog ? `${state.monitorLog}\n` : ""}(qemu) ${cmd}\n${res.output || "(ok)"}`;
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "move-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Moving VM disk to target storage pool...");
      try {
        const res = await api(`/vms/${state.scopeId}/move-disk`, "POST", { storage: String(fd.get("storage")) });
        state.openDrawer = "";
        flash(res.message || "VM disk moved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "add-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/disks`, "POST", { size_gb: Number(fd.get("size_gb") || 20) });
        flash("Extra disk attached. Restart VM to see new disk.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "resize-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/resize`, "POST", { size_gb: Number(fd.get("size_gb") || 10) });
        flash("Primary disk resized.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "vm-options-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}`, "PUT", {
          name: String(fd.get("name")),
          cpu_type: String(fd.get("cpu_type")),
          boot_order: String(fd.get("boot_order") || "dc"),
          display: String(fd.get("display") || "std"),
          onboot: String(fd.get("onboot")) === "1",
        });
        state.openDrawer = "";
        flash("VM options saved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api(`/vms/${state.scopeId}/snapshots`, "POST", { name: String(fd.get("name")) });
      e.target.reset(); flash("Snapshot created."); await refreshAll(); return;
    }
    if (e.target.id === "ct-edit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {};
      if (fd.has("memory_mb")) body.memory_mb = Number(fd.get("memory_mb"));
      if (fd.has("swap_mb")) body.swap_mb = Number(fd.get("swap_mb"));
      if (fd.has("cores")) body.cores = Number(fd.get("cores"));
      if (fd.has("bridge")) body.bridge = String(fd.get("bridge"));
      if (fd.has("ip_cidr")) body.ip_cidr = String(fd.get("ip_cidr"));
      if (fd.has("gateway")) body.gateway = String(fd.get("gateway"));
      if (fd.has("dns")) body.dns = String(fd.get("dns"));
      if (fd.has("onboot")) body.onboot = fd.get("onboot") === "1";
      if (fd.has("nesting")) body.nesting = fd.get("nesting") === "1";
      if (fd.has("add_mount") && String(fd.get("add_mount")).trim()) body.add_mount = String(fd.get("add_mount")).trim();
      if (fd.has("add_device") && String(fd.get("add_device")).trim()) body.add_device = String(fd.get("add_device")).trim();
      if (fd.has("io_mbps")) body.io_mbps = Number(fd.get("io_mbps") || 0);
      try {
        await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", body);
        state.openDrawer = "";
        flash(`Updated CT ${state.scopeId} config (restart CT to apply changes).`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "ct-resize-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api(`/containers/${encodeURIComponent(state.scopeId)}/resize`, "POST", { size_gb: Number(fd.get("size_gb") || 8) });
        state.openDrawer = "";
        flash(res.message || "CT disk resized.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading ISO...");
      await api(`/storage/isos/download${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
      e.target.reset(); flash("ISO downloaded."); await refreshAll(); return;
    }
    if (e.target.id === "download-tpl-url-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading CT template from URL...");
      try {
        await api(`/storage/lxc-templates/download-url${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
        e.target.reset(); state.openDrawer = ""; flash("CT template downloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "upload-bak-form") {
      e.preventDefault();
      const file = e.target.querySelector("#bak-file")?.files?.[0];
      if (!file) return;
      state.uploading = true;
      const barWrap = $("#bak-upload-bar-wrap");
      const barFill = $("#bak-upload-bar-fill");
      const barPct = $("#bak-upload-bar-pct");
      const btn = $("#upload-bak-btn");
      if (barWrap) barWrap.hidden = false;
      if (btn) btn.disabled = true;
      const fd = new FormData();
      fd.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/v1/backups/upload${storageQS()}`, true);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          const p = Math.round((ev.loaded / ev.total) * 100);
          if (barFill) barFill.style.width = `${p}%`;
          if (barPct) barPct.textContent = `${p}%`;
        }
      };
      xhr.onload = async () => {
        state.uploading = false;
        if (btn) btn.disabled = false;
        if (xhr.status >= 200 && xhr.status < 300) {
          e.target.reset();
          state.openDrawer = "";
          if (barWrap) barWrap.hidden = true;
          flash(`Uploaded ${file.name}`);
          await refreshAll();
        } else {
          state.error = `Backup upload failed (HTTP ${xhr.status})`;
          renderMain();
        }
      };
      xhr.onerror = () => {
        state.uploading = false;
        if (btn) btn.disabled = false;
        state.error = "Backup upload network error";
        renderMain();
      };
      xhr.send(fd);
      return;
    }
    if (e.target.id === "upload-tpl-form") {
      e.preventDefault();
      const file = e.target.querySelector("#tpl-file")?.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append("file", file, file.name);
      flash(`Uploading ${file.name}...`);
      const res = await fetch(`/api/v1/storage/lxc-templates/upload${storageQS()}`, { method: "POST", credentials: "include", body: fd });
      if (res.ok) { e.target.reset(); state.openDrawer = ""; flash(`Uploaded ${file.name}`); await refreshAll(); }
      else { const j = await res.json().catch(() => ({})); state.error = j.error || "Upload failed"; renderMain(); }
      return;
    }
    if (e.target.id === "upload-iso-form") {
      e.preventDefault();
      const file = e.target.querySelector("#iso-file")?.files?.[0];
      if (!file) return;
      state.uploading = true;
      $("#upload-bar-wrap").hidden = false;
      $("#upload-iso-btn").disabled = true;
      const fd = new FormData();
      fd.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/v1/storage/isos/upload${storageQS()}`, true);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          const p = Math.round((ev.loaded / ev.total) * 100);
          $("#upload-bar-fill").style.width = `${p}%`;
          $("#upload-bar-pct").textContent = `${p}%`;
        }
      };
      xhr.onload = async () => {
        state.uploading = false;
        $("#upload-iso-btn").disabled = false;
        if (xhr.status >= 200 && xhr.status < 300) { e.target.reset(); $("#upload-bar-wrap").hidden = true; flash(`Uploaded ${file.name}`); await refreshAll(); }
      };
      xhr.send(fd);
    }
  });
}

async function boot() {
  const saved = localStorage.getItem("cero-native-theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  $("#toggle-theme-btn").textContent = saved === "dark" ? "Light" : "Dark";
  bindEvents();
  initSplitters();
  fetch("/api/v1/auth/realms-public").then((r) => r.json()).then((j) => {
    const wrap = $("#oidc-login-wrap");
    if (wrap && Array.isArray(j.data) && j.data.length) {
      wrap.innerHTML = j.data.map((r) => `<a class="btn-secondary" style="width:100%;text-align:center;" href="/api/v1/auth/oidc/start?realm=${encodeURIComponent(r.name)}">Sign in with SSO (${esc(r.name)})</a>`).join("");
    }
  }).catch(() => {});
  await refreshAll();
  setInterval(() => {
    if (!state.authed || document.hidden || state.uploading || state.openDrawer || document.querySelector("dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    refreshAll(true);
  }, 2500);
}

boot();
