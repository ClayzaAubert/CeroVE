const state = {
  authed: false,
  // Proxmox 1:1 3-pane selection: scopeType = 'datacenter' | 'node' | 'vm' | 'ct' | 'storage'
  scopeType: "datacenter",
  scopeId: "datacenter",
  tab: "summary",
  search: "",
  treeView: "server",
  dcCollapsed: false,
  collapsedNodes: {},
  collapsedCtxGroups: {},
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
  searchTag: "",
  vmBakStorage: "local",
  ctBakStorage: "local",
  editingCtMpIdx: null,
  editingCtNicIdx: null,
  pruneSim: { keep_last: 5, keep_daily: 0, keep_weekly: 0, keep_monthly: 0 },
};

const FW_MACROS = [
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

function hydrateGuestRrd(targetHist, rows, cores) {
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

function sendRfbCombo(rfb, combo) {
  if (!rfb || !combo) return;
  const combos = {
    "alt-tab": [[0xffe9, "AltLeft"], [0xff09, "Tab"]],
    "ctrl-alt-f1": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xffbe, "F1"]],
    "ctrl-alt-f2": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xffbf, "F2"]],
    "ctrl-alt-bs": [[0xffe3, "ControlLeft"], [0xffe9, "AltLeft"], [0xff08, "Backspace"]],
    "printscreen": [[0xff61, "PrintScreen"]],
  };
  const seq = combos[combo];
  if (!seq) return;
  for (const [ks, code] of seq) rfb.sendKey(ks, code, true);
  for (const [ks, code] of [...seq].reverse()) rfb.sendKey(ks, code, false);
}

function computePruneSim(sim) {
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

let activeRfb = null;
let inlineRfb = null;
let shellWs = null;
let xtermTerm = null;
let shellResizeObs = null;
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

function formatDateTime(epoch) {
  if (!epoch) return "-";
  return new Date(epoch * 1000).toLocaleString();
}

function closeActiveConsoles() {
  if (shellResizeObs) { try { shellResizeObs.disconnect(); } catch {} shellResizeObs = null; }
  if (shellWs) { try { shellWs.close(); } catch {} shellWs = null; }
  if (xtermTerm) { try { xtermTerm.dispose(); } catch {} xtermTerm = null; }
  if (inlineRfb) { try { inlineRfb.disconnect(); } catch {} inlineRfb = null; }
  if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; }
}

function pct(used = 0, total = 0) {
  return total ? Math.min(100, Math.round((used / total) * 100)) : 0;
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function openCeroDialog({ title = "Confirm", message = "", mode = "confirm", defaultValue = "", inputLabel = "Value", expectedId = "", actionLabel = "" }) {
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
    if (inpLbl) inpLbl.textContent = needId ? (inputLabel || `Type "${expectedId}" to confirm:`) : inputLabel;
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

function uiAlert(message, title = "Notice") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "alert" });
}
function uiConfirm(message, title = "Confirm Action") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "confirm" });
}
function uiConfirmId(message, expectedId, title = "Confirm Destruction", actionLabel = "Remove") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "confirm-id", expectedId: String(expectedId ?? ""), actionLabel });
}
function uiPrompt(message, defaultValue = "", title = "Input Required") {
  return openCeroDialog({ title, message: String(message ?? ""), mode: "prompt", defaultValue });
}

function flash(msg, isErr = false) {
  const slot = $("#toast-slot");
  if (!slot) {
    if (isErr) state.error = msg;
    else state.notice = msg;
    renderMain();
    return;
  }
  const el = document.createElement("div");
  el.className = isErr ? "toast err" : "toast";
  el.textContent = msg;
  slot.appendChild(el);
  setTimeout(() => { el.remove(); }, 4500);
}

function storageQS() {
  if (state.scopeType === "storage" && state.scopeId) return `?storage=${encodeURIComponent(state.scopeId)}`;
  if (state.scopeType === "vm" && state.tab === "backup" && state.vmBakStorage) return `?storage=${encodeURIComponent(state.vmBakStorage)}`;
  if (state.scopeType === "ct" && state.tab === "backup" && state.ctBakStorage) return `?storage=${encodeURIComponent(state.ctBakStorage)}`;
  return "";
}

let authEpoch = 0;

async function api(path, method = "GET", body = null) {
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
    if (path !== "/auth/login") {
      if (reqEpoch === authEpoch) {
        state.authChecked = true;
        state.authed = false;
        state.clusterPeers = [];
        try { sessionStorage.removeItem("cero-cluster-peers"); } catch {}
        renderAuth();
      }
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
  if (silent && state.refreshing) return;
  const reqEpoch = authEpoch;
  state.refreshing = true;
  try {
    // Fast core endpoints only (~10ms) so login and 2.5s polling stay instant & ultra-low CPU
    const node = await api("/node/telemetry");
    if (reqEpoch !== authEpoch) return;
    state.authChecked = true;
    state.authed = true;
    if (node.user) state.currentUser = node.user;
    if (node.role) state.currentRole = node.role;
    if (node.version) {
      state.version = node.version;
      const vt = $(".version-tag");
      if (vt) vt.textContent = `v${node.version}`;
    }
    state.telemetry = node.telemetry;
    state.disks = node.disks || [];

    const [vms, cts, tasks, pools, hist, cpeers] = await Promise.all([
      api("/vms"),
      api("/containers"),
      api("/tasks"),
      api("/storage/pools").catch(() => ({ data: [] })),
      api(`/node/history?range=${encodeURIComponent(state.historyRange || "hour")}`).catch(() => ({ data: [] })),
      api("/cluster/peers").catch(() => null),
    ]);
    if (reqEpoch !== authEpoch) return;
    if (cpeers) {
      state.clusterPeers = cpeers.data || [];
      try { sessionStorage.setItem("cero-cluster-peers", JSON.stringify(state.clusterPeers)); } catch {}
    }
    const nowMs = Date.now();
    state.vms = vms.data || [];
    for (const v of state.vms) {
      const h = (state.vmHistory[v.id] ||= { cpu: [], mem: [], net: [], io: [], lastCpu: null, lastIo: null, lastNet: null, lastMs: 0, cpuPct: 0 });
      const running = v.status === "running";
      const dtMs = h.lastMs ? Math.max(200, nowMs - h.lastMs) : 0;
      const vcpus = Math.max(1, (v.sockets || 1) * (v.cores || 1));
      let cpuPct = 0;
      let ioKbps = 0;
      let netKbps = 0;
      if (running && dtMs && h.lastCpu !== null && (v.cpu_usage_usec || 0) >= h.lastCpu) {
        cpuPct = Math.min(100, Number((((v.cpu_usage_usec - h.lastCpu) / (dtMs * 10 * vcpus))).toFixed(1)));
      }
      if (running && dtMs && h.lastIo !== null && (v.disk_io_bytes || 0) >= h.lastIo) {
        ioKbps = Number((((v.disk_io_bytes - h.lastIo) / (dtMs / 1000)) / 1024).toFixed(1));
      }
      if (running && dtMs && h.lastNet !== null && (v.net_bytes || 0) >= h.lastNet) {
        netKbps = Number((((v.net_bytes - h.lastNet) / (dtMs / 1000)) / 1024).toFixed(1));
      }
      h.lastCpu = running ? (v.cpu_usage_usec || 0) : null;
      h.lastIo = running ? (v.disk_io_bytes || 0) : null;
      h.lastNet = running ? (v.net_bytes || 0) : null;
      h.lastMs = nowMs;
      h.cpuPct = cpuPct;
      const mMax = (v.memory_mb || 512) * 1024 * 1024;
      h.cpu.push(cpuPct);
      h.mem.push(running ? Math.min(100, pct(v.mem_used_bytes || 0, mMax)) : 0);
      h.net.push(netKbps);
      h.io.push(ioKbps);
      if (h.cpu.length > 40) { h.cpu.shift(); h.mem.shift(); h.net.shift(); h.io.shift(); }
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
    if ((state.clusterPeers || []).length && (Date.now() - (state.lastClusterTasksMs || 0) > 10000 || !silent)) {
      state.lastClusterTasksMs = Date.now();
      api("/cluster/tasks").then((r) => {
        state.clusterTasks = r.data || [];
        renderTasksDock();
      }).catch(() => {});
    } else if (!(state.clusterPeers || []).length) {
      state.clusterTasks = [];
    }

    // Lazy-load tab-specific endpoints only when that tab is active (avoids 14x systemctl spawns every 2.5s)
    const sc = state.scopeType;
    const tb = state.tab;
    const lazy = [];
    if (tb === "summary") lazy.push(api("/notes").then((r) => { state.notes = r.data || {}; }).catch(() => {}));
    if ((sc === "vm" || sc === "ct") && tb === "summary") {
      lazy.push(api("/ha").then((r) => { state.ha = r.data || []; }).catch(() => {}));
      if (sc === "vm") {
        const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
        lazy.push(api(`/vms/${state.scopeId}/rrd`).then((r) => {
          const h = (state.vmHistory[state.scopeId] ||= { cpu: [], mem: [], net: [], io: [], lastCpu: null, lastIo: null, lastNet: null, lastMs: 0, cpuPct: 0 });
          hydrateGuestRrd(h, r.data || [], (vm?.sockets || 1) * (vm?.cores || 1));
        }).catch(() => {}));
      } else {
        const ct = state.containers.find((c) => c.name === state.scopeId);
        lazy.push(api(`/containers/${encodeURIComponent(state.scopeId)}/rrd`).then((r) => {
          const h = (state.ctHistory[state.scopeId] ||= { cpu: [], mem: [], net: [], io: [], lastCpu: null, lastIo: null, lastNet: null, lastMs: 0, cpuPct: 0 });
          hydrateGuestRrd(h, r.data || [], ct?.cores || 1);
        }).catch(() => {}));
      }
    }
    if (!state.dcOptions) lazy.push(api("/datacenter/options").then((r) => { state.dcOptions = r.data || state.dcOptions; }).catch(() => {}));
    if (sc === "datacenter" && tb === "options") lazy.push(api("/datacenter/options").then((r) => { state.dcOptions = r.data || state.dcOptions; }).catch(() => {}));
    if (sc === "node" && tb === "options") {
      lazy.push(api("/node/system-info").then((r) => { state.sysInfo = r.data || state.sysInfo; }).catch(() => {}));
      lazy.push(api("/node/ksm").then((r) => { state.ksm = r.data || null; }).catch(() => {}));
    }
    if ((sc === "vm" || sc === "ct" || sc === "storage") && tb === "permissions") {
      lazy.push(api("/acls").then((r) => { state.acls = r.data || []; }).catch(() => {}));
      lazy.push(api("/groups").then((r) => { state.groups = r.data || []; }).catch(() => {}));
      lazy.push(api("/users").then((r) => { state.users = r.data || []; }).catch(() => {}));
    }
    if (sc === "datacenter" && (tb === "summary" || tb === "cluster")) {
      lazy.push(api("/cluster").then((r) => { state.cluster = r.data || null; }).catch(() => {}));
      if (tb === "cluster") {
        lazy.push(api("/cluster/quorum").then((r) => { state.quorum = r.data || null; }).catch(() => {}));
        lazy.push(api("/node/certificates").then((r) => { state.tlsCert = r.data || null; }).catch(() => {}));
      }
    }
    if (sc === "datacenter" && tb === "ha") {
      lazy.push(api("/ha").then((r) => { state.ha = r.data || []; }).catch(() => {}));
      lazy.push(api("/ha/groups").then((r) => { state.haGroups = r.data || []; }).catch(() => {}));
      lazy.push(api("/ha/affinity").then((r) => { state.haAffinity = r.data || []; }).catch(() => {}));
      lazy.push(api("/ha/maintenance").then((r) => { state.haMaintenance = r.data || { maintenance_nodes: [] }; }).catch(() => {}));
      lazy.push(api("/ha/watchdog").then((r) => { state.haWatchdog = { ...(r.data || {}), device_present: Boolean(r.device_present) }; }).catch(() => {}));
    }
    if ((sc === "datacenter" || sc === "node") && tb === "firewall") {
      lazy.push(api("/firewall").then((r) => { state.firewall = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/aliases").then((r) => { state.fwAliases = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/groups").then((r) => { state.fwGroups = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/ipsets").then((r) => { state.fwIpsets = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/options").then((r) => { state.fwOptions = r.data || state.fwOptions; }).catch(() => {}));
      lazy.push(api("/firewall/log").then((r) => { state.fwLog = r.data || []; }).catch(() => {}));
    }
    if ((sc === "vm" || sc === "ct") && tb === "firewall") {
      const fwScope = sc === "vm" ? `vm:${state.scopeId}` : `ct:${state.scopeId}`;
      lazy.push(api("/firewall").then((r) => { state.firewall = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/groups").then((r) => { state.fwGroups = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/aliases").then((r) => { state.fwAliases = r.data || []; }).catch(() => {}));
      lazy.push(api("/firewall/ipsets").then((r) => { state.fwIpsets = r.data || []; }).catch(() => {}));
      lazy.push(api(`/firewall/guest-options?scope=${encodeURIComponent(fwScope)}`).then((r) => { if (r.data) state.guestFwOptions[fwScope] = r.data; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "backup") {
      lazy.push(api("/schedules").then((r) => { state.schedules = r.data || []; }).catch(() => {}));
      lazy.push(api("/backups/remote-config").then((r) => { state.remoteBackup = r.data || {}; }).catch(() => {}));
      lazy.push(api("/resource-pools").then((r) => { state.rpools = r.data || []; }).catch(() => {}));
    }
    if ((sc === "datacenter" || sc === "node" || sc === "vm" || sc === "ct") && tb === "replication") lazy.push(api("/replication").then((r) => { state.replications = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && (tb === "summary" || tb === "sdn")) {
      lazy.push(api("/sdn").then((r) => { state.sdn = r.data || []; }).catch(() => {}));
      if (tb === "sdn") lazy.push(api("/sdn/ipam").then((r) => { state.sdnIpam = r.data || []; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "permissions") {
      lazy.push(api("/users").then((r) => { state.users = r.data || []; }).catch(() => {}));
      lazy.push(api("/access/roles").then((r) => { state.roles = r.data || []; }).catch(() => {}));
      lazy.push(api("/groups").then((r) => { state.groups = r.data || []; }).catch(() => {}));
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
    if (sc === "datacenter" && tb === "acme") {
      lazy.push(api("/acme").then((r) => { state.acme = r.data || state.acme; }).catch(() => {}));
      lazy.push(api("/node/certificates").then((r) => { state.tlsCert = r.data || null; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "notifications") lazy.push(api("/notifications").then((r) => { state.notifications = r.data || state.notifications; }).catch(() => {}));
    if (sc === "datacenter" && tb === "metrics") lazy.push(api("/metrics/config").then((r) => { state.metricConfig = r.data || null; }).catch(() => {}));
    if (sc === "node" && tb === "services") {
      lazy.push(api("/node/services").then((r) => { state.services = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/system-info").then((r) => { state.sysInfo = r.data || state.sysInfo; }).catch(() => {}));
    }
    if (sc === "node" && tb === "network") lazy.push(api("/network").then((r) => { state.interfaces = r.data || []; state.netPendingDiff = r.pending_diff || ""; }).catch(() => {}));
    if (sc === "node" && tb === "syslog") lazy.push(api("/node/syslog").then((r) => { state.syslog = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "updates") {
      lazy.push(api("/node/updates").then((r) => { state.updates = r.data || []; state.upgrading = Boolean(r.upgrading); state.upgradeLog = r.log || []; }).catch(() => {}));
      lazy.push(api("/node/apt-repos").then((r) => { state.aptRepos = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "summary") lazy.push(api("/node/ksm").then((r) => { state.ksm = r.data || null; }).catch(() => {}));
    if (sc === "node" && tb === "pci") {
      lazy.push(api("/node/pci").then((r) => { state.pciDevices = r.data || []; }).catch(() => {}));
      lazy.push(api("/mappings").then((r) => { state.mappings = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "disks") {
      lazy.push(api("/disks/detailed").then((r) => { state.detailedDisks = r.data || []; }).catch(() => {}));
      lazy.push(api("/raid").then((r) => { state.raidArrays = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "smb") lazy.push(api("/smb").then((r) => { if (r.data) state.smb = r.data; }).catch(() => {}));
    if (sc === "node" && tb === "ceph") {
      lazy.push(api("/ceph/status").then((r) => { state.ceph = r.data || null; }).catch(() => {}));
      lazy.push(api("/ceph/pools").then((r) => { state.cephPools = r.data || []; }).catch(() => {}));
      lazy.push(api("/ceph/osds").then((r) => { state.cephOsds = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "certificates") lazy.push(api("/node/certificates").then((r) => { state.tlsCert = r.data || null; }).catch(() => {}));
    if (sc === "vm" && tb === "hardware") {
      lazy.push(api("/storage/isos").then((r) => { state.isos = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/usb").then((r) => { state.usbDevices = r.data || []; }).catch(() => {}));
      lazy.push(api("/mappings").then((r) => { state.mappings = r.data || []; }).catch(() => {}));
    }
    if (sc === "peernode" && tb !== "summary") {
      const peerMap = {
        services: "/api/v1/node/services",
        network: "/api/v1/network",
        updates: "/api/v1/node/updates",
        disks: "/api/v1/disks/detailed",
        tasks: "/api/v1/tasks",
        syslog: "/api/v1/node/syslog",
        certificates: "/api/v1/node/certificates",
        ceph: "/api/v1/ceph/status",
        firewall: "/api/v1/firewall",
        replication: "/api/v1/replication",
        pci: "/api/v1/node/pci",
      };
      if (peerMap[tb]) {
        state.peerDetailStatus = "loading";
        state.peerDetailError = "";
        lazy.push(api("/cluster/proxy", "POST", { node: state.scopeId, method: "GET", path: peerMap[tb] })
          .then((r) => {
            if (tb === "updates") state.peerDetail = r;
            else if (tb === "certificates" || tb === "ceph") state.peerDetail = r.data !== undefined ? r.data : r;
            else state.peerDetail = r.data || [];
            state.peerDetailStatus = "ready";
          }).catch((err) => { state.peerDetail = null; state.peerDetailStatus = "error"; state.peerDetailError = err?.message || "Peer request failed"; }));
      }
    }
    if (sc === "peerstorage") {
      const [pNode, poolId = "local"] = String(state.scopeId).split("::");
      const pSt = `?storage=${encodeURIComponent(poolId)}`;
      const psMap = {
        vmdisks: `/api/v1/storage/volumes${pSt}`,
        ctvolumes: `/api/v1/storage/volumes${pSt}`,
        isos: `/api/v1/storage/isos${pSt}`,
        cttemplates: `/api/v1/storage/lxc-templates${pSt}`,
        backups: `/api/v1/backups${pSt}`,
        snippets: `/api/v1/storage/snippets${pSt}`,
      };
      if (psMap[tb]) {
        state.peerDetailStatus = "loading";
        state.peerDetailError = "";
        lazy.push(api("/cluster/proxy", "POST", { node: pNode, method: "GET", path: psMap[tb] })
          .then((r) => {
            if (tb === "cttemplates") {
              state.lxcTemplates = r.data || state.lxcTemplates || [];
              state.peerDetail = r;
            } else {
              state.peerDetail = r.data || [];
            }
            state.peerDetailStatus = "ready";
          }).catch((err) => { state.peerDetail = null; state.peerDetailStatus = "error"; state.peerDetailError = err?.message || "Peer storage proxy failed"; }));
      }
    }
    if ((sc === "peervm" || sc === "peerct") && (tb === "snapshots" || tb === "backup" || tb === "tasks" || tb === "firewall")) {
      const [pNode, pId] = String(state.scopeId).split("::");
      const rPath = tb === "backup"
        ? "/api/v1/backups"
        : tb === "tasks"
          ? "/api/v1/tasks"
          : tb === "firewall"
            ? "/api/v1/firewall"
            : (sc === "peervm" ? `/api/v1/vms/${pId}/snapshots` : `/api/v1/containers/${encodeURIComponent(pId)}/snapshots`);
      state.peerDetailStatus = "loading";
      state.peerDetailError = "";
      lazy.push(api("/cluster/proxy", "POST", { node: pNode, method: "GET", path: rPath })
        .then((r) => { state.peerDetail = r.data || []; state.peerDetailStatus = "ready"; })
        .catch((err) => { state.peerDetail = null; state.peerDetailStatus = "error"; state.peerDetailError = err?.message || "Peer guest proxy failed"; }));
    }
    if (sc === "vm" && tb === "snapshots") lazy.push(api(`/vms/${state.scopeId}/snapshots`).then((r) => { state.snapshots = r.data || []; }).catch(() => {}));
    if (sc === "ct" && tb === "snapshots") lazy.push(api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots`).then((r) => { state.ctSnapshots = r.data || []; }).catch(() => {}));
    if ((sc === "vm" || sc === "ct") && tb === "backup") {
      const bst = sc === "vm" ? (state.vmBakStorage || "local") : (state.ctBakStorage || "local");
      lazy.push(api(`/backups?storage=${encodeURIComponent(bst)}`).then((r) => { state.backups = r.data || []; }).catch(() => {}));
    }
    if (sc === "storage" && (tb === "vmdisks" || tb === "ctvolumes")) lazy.push(api(`/storage/volumes${storageQS()}`).then((r) => { state.poolVolumes = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "snippets") lazy.push(api(`/storage/snippets${storageQS()}`).then((r) => { state.snippets = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "isos") lazy.push(api(`/storage/isos${storageQS()}`).then((r) => { state.isos = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "backups") lazy.push(api(`/backups${storageQS()}`).then((r) => { state.backups = r.data || []; }).catch(() => {}));
    if (sc === "storage" && tb === "cttemplates") {
      lazy.push(api(`/storage/lxc-templates${storageQS()}`).then((r) => { state.lxcTemplates = r.data || []; state.localTemplates = r.local || []; }).catch(() => {}));
    }
    if (lazy.length) await Promise.all(lazy);
    if (reqEpoch !== authEpoch) return;

    if (!silent) state.error = "";
    renderAuth();
    renderAll(silent);
  } catch (err) {
    if (reqEpoch === authEpoch && err.message !== "AUTH_REQUIRED" && !silent) {
      state.error = err.message;
      renderMain();
    }
  } finally {
    if (reqEpoch === authEpoch) state.refreshing = false;
  }
}

function renderAuth() {
  const showLogin = state.authChecked && !state.authed;
  $("#login-screen").hidden = !showLogin;
  const shell = $("#app-shell");
  if (shell) {
    shell.hidden = false;
    shell.inert = !state.authed;
  }
  document.body.classList.toggle("auth-locked", showLogin);
  if ($("#logout-btn")) $("#logout-btn").hidden = !state.authed;
  const pill = $("#user-pill");
  if (pill) {
    const host = state.telemetry?.hostname || "cerove";
    pill.textContent = state.authed
      ? `${state.currentUser || "root"}@${host} (${state.currentRole || "Administrator"})`
      : "Not logged in";
  }
  const role = state.currentRole || "Administrator";
  const canCreate = state.authed && role !== "PVEAuditor";
  document.body.classList.toggle("role-administrator", state.authed && role === "Administrator");
  document.body.classList.toggle("role-pveadmin", state.authed && role === "PVEAdmin");
  document.body.classList.toggle("role-vmuser", state.authed && role === "PVEVMUser");
  document.body.classList.toggle("role-auditor", state.authed && !canCreate);
  if ($("#open-vm-modal-btn")) $("#open-vm-modal-btn").hidden = !canCreate || role === "PVEVMUser";
  if ($("#open-ct-modal-btn")) $("#open-ct-modal-btn").hidden = !canCreate || role === "PVEVMUser";
}

function renderAll(silent = false) {
  renderTree();
  renderContextNav();
  renderTasksDock();
  const activeTag = document.activeElement?.tagName;
  const focusedInMain = $("#main-content")?.contains(document.activeElement)
    && (activeTag === "INPUT" || activeTag === "SELECT" || activeTag === "TEXTAREA");
  if (!(silent && (state.tab === "shell" || state.tab === "console" || state.openDrawer || state.uploading || focusedInMain || shellWs || inlineRfb))) {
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
};

const TAB_TITLES = {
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
};

function formatTabTitle(tab) {
  return TAB_TITLES[tab] || (tab ? tab[0].toUpperCase() + tab.slice(1) : "");
}

function renderFwRuleForm(scope, ipPlaceholder, submitCls = "btn-secondary") {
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

function renderFwRuleRows(rules, emptyMsg) {
  if (!rules.length) return `<tr><td colspan="12">${esc(emptyMsg)}</td></tr>`;
  return rules.map((r) => {
    const srcCell = `${r.src_ip || "any"}${r.src_port && r.src_port !== "any" ? `:${r.src_port}` : ""}`;
    const dstCell = r.target_ip || r.iface || "any";
    const protoCell = r.security_group
      ? `<span class="tag-pill">${esc(r.security_group)}</span>`
      : (r.macro_name ? `<span class="tag-pill t1">${esc(r.macro_name)}</span>` : esc(r.protocol));
    return `<tr><td><input type="checkbox" data-fw-toggle="${r.id}" ${r.enabled !== false ? "checked" : ""} aria-label="Toggle rule ${r.id}" /></td><td><button type="button" class="btn-secondary btn-xs" data-fw-move="${r.id}|up" title="Move Up">&uarr;</button> <button type="button" class="btn-secondary btn-xs" data-fw-move="${r.id}|down" title="Move Down">&darr;</button></td><td>${r.id}</td><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(srcCell)}</code></td><td><code>${esc(dstCell)}</code></td><td>${protoCell}</td><td>${r.macro_name ? "macro" : esc(r.port)}</td><td><code>${esc(r.log_level || "nolog")}</code></td><td>${esc(r.comment || "-")}</td><td><button type="button" class="btn-secondary btn-xs" data-fw-edit="${r.id}">Edit</button> <button type="button" class="btn-danger btn-xs" data-fw-del="${r.id}">Delete</button></td></tr>`;
  }).join("");
}

function renderObjectAclSection(path, title) {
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

function peerFallbackRow(cols, emptyHtml) {
  if (state.peerDetailStatus === "loading" || state.peerDetail === null) {
    if (state.peerDetailStatus === "error") {
      return `<tr><td colspan="${cols}"><span class="error-inline" style="display:inline-flex;align-items:center;gap:8px;margin:0;">Failed to load peer data: ${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></span></td></tr>`;
    }
    return `<tr><td colspan="${cols}" class="muted">Loading peer data...</td></tr>`;
  }
  return `<tr><td colspan="${cols}">${emptyHtml}</td></tr>`;
}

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
      <text x="28" y="31" text-anchor="middle" fill="var(--text)" font-family="var(--font-display)" font-size="11" font-weight="600">${p}%</text>
    </svg>
    <div class="gauge-meta">
      <span class="gauge-title">${esc(title)}</span>
      <span class="gauge-val">${p}%</span>
      <span class="gauge-sub">${esc(sub)}</span>
    </div>
  </div>`;
}

function renderPowerCard(tel, nodeKey) {
  const key = String(nodeKey || "local");
  const prev = state.lastPower[key] || {};
  const hasW = tel?.power_watts != null;
  const hasKwh = tel?.energy_kwh != null;
  const watts = hasW ? Number(tel.power_watts) : (prev.watts ?? null);
  const kwh = hasKwh ? Number(tel.energy_kwh) : (prev.kwh ?? null);
  const source = tel?.power_source || prev.source || null;
  if (hasW || hasKwh || tel?.power_source) {
    state.lastPower[key] = { watts, kwh, source };
  }
  const valText = watts != null ? `${watts.toFixed(1)} W` : (source ? "Measuring..." : "N/A");
  const subText = kwh != null
    ? `${kwh.toFixed(2)} kWh lifetime`
    : (watts != null ? "Realtime draw" : (source ? "Sampling delta" : "No power sensor"));
  const stroke = watts != null ? "var(--warn)" : "var(--border-control)";
  return `<div class="gauge-card">
    <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
      <circle cx="28" cy="28" r="22" fill="none" stroke="var(--surface-alt)" stroke-width="6"/>
      <circle cx="28" cy="28" r="22" fill="none" stroke="${stroke}" stroke-width="3" opacity="0.75"/>
      <svg x="18" y="18" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS.power}</svg>
    </svg>
    <div class="gauge-meta">
      <span class="gauge-title">Power Usage</span>
      <span class="gauge-val">${esc(valText)}</span>
      <span class="gauge-sub">${esc(subText)}</span>
    </div>
  </div>`;
}

function renderMarkdown(raw = "") {
  const txt = String(raw || "").trim();
  if (!txt) return `<span class="helper-text" style="margin:0;">No notes yet. Click <strong>Edit</strong> to add Markdown notes.</span>`;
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

function getNotesKey() {
  return `cero-notes:${state.scopeType}:${state.scopeId}`;
}

function renderNotesPanel() {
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

function getTagColorMap() {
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

function renderTagPills(tags = []) {
  const cmap = getTagColorMap();
  return (tags || []).map((tg, i) => {
    const custom = cmap[String(tg).toLowerCase()];
    const style = custom ? ` style="background:${custom}22;color:${custom};border-color:${custom}66;"` : "";
    return `<span class="tag-pill t${i % 4}"${style}>${esc(tg)}</span>`;
  }).join("");
}

function renderStorageBar(pool, fallbackPct = 0) {
  const uPct = pool?.total_bytes > 0
    ? Math.min(100, Math.round((pool.used_bytes / pool.total_bytes) * 100))
    : Math.min(100, Math.max(0, Math.round(fallbackPct || 0)));
  const cls = uPct >= 90 ? " crit" : (uPct >= 80 ? " warn" : "");
  return `<span class="tree-usage" title="${uPct}% used"><span class="tree-usage-fill${cls}" style="height:${uPct}%"></span></span>`;
}

function sortRows(list, sortState, getters) {
  const get = getters[sortState?.col] || Object.values(getters)[0];
  const dir = sortState?.dir === -1 ? -1 : 1;
  return [...list].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va ?? "").localeCompare(String(vb ?? ""), undefined, { numeric: true }) * dir;
  });
}

function sortArrow(sortState, col) {
  return sortState?.col === col ? (sortState.dir === -1 ? " ▼" : " ▲") : "";
}

function renderTree() {
  const host = state.telemetry?.hostname || "cerove";
  const q = state.search.toLowerCase();
  const matchGuest = (id, name, tags) => !q || String(name).toLowerCase().includes(q) || String(id).includes(q) || (tags || []).some((tg) => tg.toLowerCase().includes(q));
  const vms = state.vms.filter((v) => matchGuest(v.id, v.name, v.tags));
  const cts = state.containers.filter((c) => matchGuest(c.ctid || "", c.name, c.tags));

  const allNodes = [
    {
      name: host,
      online: true,
      isLocal: true,
      vms: state.vms,
      containers: state.containers,
      pools: state.pools.length ? state.pools : [{ id: "local", kind: "dir" }],
    },
    ...(state.clusterPeers || []).map((p) => ({
      ...p,
      isLocal: false,
      pools: p.pools?.length ? p.pools : (p.online ? [{ id: "local", kind: "dir" }] : []),
    })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const isActive = (t, id) => state.scopeType === t && String(state.scopeId) === String(id);
  const poolBar = (nd, p) => renderStorageBar(
    p,
    p.id === "local"
      ? pct(nd.isLocal ? state.telemetry?.disk_used_bytes : nd.telemetry?.disk_used_bytes, nd.isLocal ? state.telemetry?.disk_total_bytes : nd.telemetry?.disk_total_bytes)
      : 0,
  );
  const items = [
    `<div class="tree-row ${isActive("datacenter", "datacenter") ? "active" : ""}">
       <button type="button" class="tree-caret" data-toggle-dc="1" aria-expanded="${!state.dcCollapsed}" aria-label="Toggle Datacenter">${ico(state.dcCollapsed ? "chevRight" : "chevDown", "ico-caret")}</button>
       <button type="button" class="tree-item-btn" data-scope="datacenter" data-id="datacenter">${ico("datacenter", "ico-indigo")}<span>Datacenter</span></button>
     </div>`,
  ];

  if (state.dcCollapsed) {
    $("#server-tree").innerHTML = items.join("");
    return;
  }

  if (state.treeView === "storage") {
    for (const nd of allNodes) {
      for (const p of nd.pools || []) {
        if (q && !`${p.id} ${nd.name} ${p.kind || ""}`.toLowerCase().includes(q)) continue;
        const sc = nd.isLocal ? "storage" : "peerstorage";
        const id = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
        items.push(`<button type="button" class="tree-item tree-indent-1 ${isActive(sc, id) ? "active" : ""}" data-scope="${sc}" data-id="${esc(id)}">
          ${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span>
        </button>`);
      }
    }
  } else if (state.treeView === "tag") {
    const allGuests = [
      ...vms.map((v) => ({ kind: "vm", numId: v.id, scopeId: v.id, name: v.name, status: v.status, tpl: v.is_template, tags: v.tags || [], node: host })),
      ...cts.map((c) => ({ kind: "ct", numId: c.ctid || 100, scopeId: c.name, name: c.name, status: c.state, tpl: c.is_template, tags: c.tags || [], node: host })),
      ...(state.clusterPeers || []).flatMap((p) => [
        ...(p.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags)).map((v) => ({ kind: "peervm", numId: v.id, scopeId: `${p.name}::${v.id}`, name: v.name, status: v.status || "stopped", tpl: v.is_template, tags: v.tags || [], node: p.name })),
        ...(p.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags)).map((c) => ({ kind: "peerct", numId: c.ctid || 100, scopeId: `${p.name}::${c.name}`, name: c.name, status: c.state || "stopped", tpl: c.is_template, tags: c.tags || [], node: p.name })),
      ]),
    ];
    const tagMap = new Map();
    const untagged = [];
    for (const g of allGuests) {
      if (!g.tags.length) untagged.push(g);
      for (const tg of g.tags) {
        if (!tagMap.has(tg)) tagMap.set(tg, []);
        tagMap.get(tg).push(g);
      }
    }
    for (const tg of [...tagMap.keys()].sort()) {
      items.push(`<div class="tree-item tree-indent-1">${ico("options", "ico-indigo")}<span>${esc(tg)} (${tagMap.get(tg).length})</span></div>`);
      for (const g of tagMap.get(tg).sort((a, b) => a.numId - b.numId)) {
        const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
        const iconCls = g.status === "running" ? "ico-ok" : "ico-muted";
        const stateTag = (g.status === "paused" || g.status === "hibernated") ? ` <span class="badge warn">${esc(g.status)}</span>` : "";
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">${ico(iconName, iconCls)}<span>${g.numId} (${esc(g.name)})${stateTag}</span></button>`);
      }
    }
    if (untagged.length) {
      items.push(`<div class="tree-item tree-indent-1">${ico("options", "ico-muted")}<span>No Tag (${untagged.length})</span></div>`);
      for (const g of untagged.sort((a, b) => a.numId - b.numId)) {
        const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">${ico(iconName, g.status === "running" ? "ico-ok" : "ico-muted")}<span>${g.numId} (${esc(g.name)})</span></button>`);
      }
    }
  } else if (state.treeView === "folder") {
    const allVms = [
      ...vms.map((v) => ({ ...v, scope: "vm", scopeId: v.id, node: host })),
      ...(state.clusterPeers || []).flatMap((p) => (p.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags)).map((v) => ({ ...v, scope: "peervm", scopeId: `${p.name}::${v.id}`, node: p.name }))),
    ];
    const allCts = [
      ...cts.map((c) => ({ ...c, scope: "ct", scopeId: c.name, node: host })),
      ...(state.clusterPeers || []).flatMap((p) => (p.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags)).map((c) => ({ ...c, scope: "peerct", scopeId: `${p.name}::${c.name}`, node: p.name }))),
    ];
    items.push(`<div class="tree-item tree-indent-1">${ico("vm", "ico-indigo")}<span>Virtual Machine (${allVms.filter((v) => !v.is_template).length})</span></div>`);
    for (const v of allVms.filter((x) => !x.is_template).sort((a, b) => a.id - b.id)) {
      const sb = (v.status === "paused" || v.status === "hibernated") ? ` <span class="badge warn">${esc(v.status)}</span>` : "";
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(v.scope, v.scopeId) ? "active" : ""}" data-scope="${v.scope}" data-id="${esc(v.scopeId)}">${ico("vm", v.status === "running" ? "ico-ok" : "ico-muted")}<span>${v.id} (${esc(v.name)})${sb}${renderTagPills(v.tags)}</span></button>`);
    }
    items.push(`<div class="tree-item tree-indent-1">${ico("ct", "ico-indigo")}<span>LXC Container (${allCts.filter((c) => !c.is_template).length})</span></div>`);
    for (const c of allCts.filter((x) => !x.is_template).sort((a, b) => (a.ctid || 100) - (b.ctid || 100))) {
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(c.scope, c.scopeId) ? "active" : ""}" data-scope="${c.scope}" data-id="${esc(c.scopeId)}">${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>${c.ctid || 100} (${esc(c.name)})${renderTagPills(c.tags)}</span></button>`);
    }
    const tpls = [
      ...allVms.filter((x) => x.is_template).map((v) => ({ t: v.scope, id: v.scopeId, label: `${v.id} (${v.name})` })),
      ...allCts.filter((x) => x.is_template).map((c) => ({ t: c.scope, id: c.scopeId, label: `${c.ctid || 100} (${c.name})` })),
    ];
    items.push(`<div class="tree-item tree-indent-1">${ico("template", "ico-indigo")}<span>Templates (${tpls.length})</span></div>`);
    for (const tp of tpls) {
      items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(tp.t, tp.id) ? "active" : ""}" data-scope="${tp.t}" data-id="${esc(tp.id)}">${ico("template", "ico-muted")}<span>${esc(tp.label)}</span></button>`);
    }
    const totalPools = allNodes.reduce((n, nd) => n + (nd.pools || []).length, 0);
    items.push(`<div class="tree-item tree-indent-1">${ico("storage", "ico-indigo")}<span>Storage (${totalPools})</span></div>`);
    for (const nd of allNodes) {
      for (const p of nd.pools || []) {
        const sc = nd.isLocal ? "storage" : "peerstorage";
        const id = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
        items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(sc, id) ? "active" : ""}" data-scope="${sc}" data-id="${esc(id)}">${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span></button>`);
      }
    }
  } else if (state.treeView === "pool") {
    const peerVms = (state.clusterPeers || []).flatMap((p) => (p.vms || []).map((v) => ({ ...v, peerNode: p.name })));
    const peerCts = (state.clusterPeers || []).flatMap((p) => (p.containers || []).map((c) => ({ ...c, peerNode: p.name })));
    for (const rp of state.rpools) {
      items.push(`<div class="tree-item tree-indent-1">${ico("storage", "ico-indigo")}<span>Pool: ${esc(rp.id)}</span></div>`);
      for (const vid of (rp.vms || [])) {
        const v = vms.find((x) => x.id === vid);
        if (v) {
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("vm", v.id) ? "active" : ""}" data-scope="vm" data-id="${v.id}">${ico("vm", v.status === "running" ? "ico-ok" : "ico-muted")}<span>${v.id} (${esc(v.name)})${renderTagPills(v.tags)}</span></button>`);
        } else {
          const pv = peerVms.find((x) => x.id === vid && matchGuest(x.id, x.name, x.tags));
          if (pv) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("peervm", `${pv.peerNode}::${pv.id}`) ? "active" : ""}" data-scope="peervm" data-id="${esc(`${pv.peerNode}::${pv.id}`)}">${ico("vm", pv.status === "running" ? "ico-ok" : "ico-muted")}<span>${pv.id} (${esc(pv.name)} @ ${esc(pv.peerNode)})${renderTagPills(pv.tags)}</span></button>`);
        }
      }
      for (const cname of (rp.cts || [])) {
        const c = cts.find((x) => x.name === cname);
        if (c) {
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("ct", c.name) ? "active" : ""}" data-scope="ct" data-id="${esc(c.name)}">${ico("ct", c.state === "running" ? "ico-ok" : "ico-muted")}<span>${c.ctid || 100} (${esc(c.name)})${renderTagPills(c.tags)}</span></button>`);
        } else {
          const pc = peerCts.find((x) => x.name === cname && matchGuest(x.ctid || "", x.name, x.tags));
          if (pc) items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive("peerct", `${pc.peerNode}::${pc.name}`) ? "active" : ""}" data-scope="peerct" data-id="${esc(`${pc.peerNode}::${pc.name}`)}">${ico("ct", pc.state === "running" ? "ico-ok" : "ico-muted")}<span>${pc.ctid || 100} (${esc(pc.name)} @ ${esc(pc.peerNode)})${renderTagPills(pc.tags)}</span></button>`);
        }
      }
    }
    if (!state.rpools.length) items.push(`<div class="tree-item tree-indent-1 muted">No pools (create under Permissions)</div>`);
  } else {
    for (const nd of allNodes) {
      const nodeSc = nd.isLocal ? "node" : "peernode";
      const collapsed = Boolean(state.collapsedNodes?.[nd.name]);
      items.push(`<div class="tree-row tree-indent-1 ${isActive(nodeSc, nd.name) && state.tab !== "network" ? "active" : ""}">
        <button type="button" class="tree-caret" data-toggle-node="${esc(nd.name)}" aria-expanded="${!collapsed}" aria-label="Toggle ${esc(nd.name)}">${ico(collapsed ? "chevRight" : "chevDown", "ico-caret")}</button>
        <button type="button" class="tree-item-btn" data-scope="${nodeSc}" data-id="${esc(nd.name)}">${ico("node", nd.online ? "ico-ok" : "ico-muted")}<span>${esc(nd.name)}${nd.online ? "" : " (offline)"}</span></button>
      </div>`);
      if (!collapsed) {
        const nVms = (nd.vms || []).filter((v) => matchGuest(v.id, v.name, v.tags));
        const nCts = (nd.containers || []).filter((c) => matchGuest(c.ctid || "", c.name, c.tags));
        const guests = [
          ...nVms.map((v) => ({ kind: nd.isLocal ? "vm" : "peervm", numId: v.id, scopeId: nd.isLocal ? v.id : `${nd.name}::${v.id}`, name: v.name, status: v.status, tpl: v.is_template, tags: v.tags })),
          ...nCts.map((c) => ({ kind: nd.isLocal ? "ct" : "peerct", numId: c.ctid || 100, scopeId: nd.isLocal ? c.name : `${nd.name}::${c.name}`, name: c.name, status: c.state, tpl: c.is_template, tags: c.tags })),
        ].sort((a, b) => a.numId - b.numId);
        for (const g of guests) {
          const iconName = g.tpl ? "template" : (g.kind.endsWith("vm") ? "vm" : "ct");
          const iconCls = g.status === "running" ? "ico-ok" : "ico-muted";
          const stBadge = (g.status === "paused" || g.status === "hibernated") ? ` <span class="badge warn">${esc(g.status)}</span>` : "";
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(g.kind, g.scopeId) ? "active" : ""}" data-scope="${g.kind}" data-id="${esc(g.scopeId)}">
            ${ico(iconName, iconCls)}<span>${g.numId} (${esc(g.name)})${stBadge}${renderTagPills(g.tags)}</span>
          </button>`);
        }
        if (nd.online && (!q || `localnetwork ${nd.name}`.toLowerCase().includes(q))) {
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(nodeSc, nd.name) && state.tab === "network" ? "active" : ""}" data-scope="${nodeSc}" data-id="${esc(nd.name)}" data-target-tab="network">
            ${ico("localnetwork", "ico-muted")}<span>localnetwork (${esc(nd.name)})</span>
          </button>`);
        }
        for (const p of nd.pools || []) {
          const stSc = nd.isLocal ? "storage" : "peerstorage";
          const stId = nd.isLocal ? p.id : `${nd.name}::${p.id}`;
          items.push(`<button type="button" class="tree-item tree-indent-2 ${isActive(stSc, stId) ? "active" : ""}" data-scope="${stSc}" data-id="${esc(stId)}">
            ${ico("storage", "ico-muted")}${poolBar(nd, p)}<span>${esc(p.id)} (${esc(nd.name)})</span>
          </button>`);
        }
      }
    }
  }
  $("#server-tree").innerHTML = items.join("");
}

function saveUiPref(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

function loadUiPrefs() {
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
    const cc = JSON.parse(localStorage.getItem("cero-ctx-collapsed") || "null");
    if (cc && typeof cc === "object" && !Array.isArray(cc)) state.collapsedCtxGroups = cc;
  } catch {}
}

function getContextTabs() {
  const leaf = (pairs) => pairs.map(([key, label]) => ({ key, label }));
  if (state.scopeType === "datacenter") {
    return [
      { key: "search", label: "Search" },
      { key: "summary", label: "Summary" },
      { key: "cluster", label: "Cluster" },
      { key: "options", label: "Options" },
      { key: "storage", label: "Storage" },
      { key: "backup", label: "Backup" },
      { key: "replication", label: "Replication" },
      {
        key: "permissions", label: "Permissions", subKey: "permSubTab", subVal: "acls",
        children: [
          { key: "permissions", label: "Users", subKey: "permSubTab", subVal: "users" },
          { key: "permissions", label: "Groups", subKey: "permSubTab", subVal: "groups" },
          { key: "permissions", label: "Pools", subKey: "permSubTab", subVal: "pools" },
          { key: "permissions", label: "Roles", subKey: "permSubTab", subVal: "roles" },
          { key: "permissions", label: "API Tokens", subKey: "permSubTab", subVal: "tokens" },
          { key: "permissions", label: "Realms", subKey: "permSubTab", subVal: "realms" },
          { key: "permissions", label: "Two Factor", subKey: "permSubTab", subVal: "tfa" },
          { key: "permissions", label: "Audit", subKey: "permSubTab", subVal: "audit" },
        ],
      },
      { key: "ha", label: "HA" },
      { key: "acme", label: "ACME / TLS" },
      {
        key: "firewall", label: "Firewall", subKey: "fwSubTab", subVal: "rules",
        children: [
          { key: "firewall", label: "Options", subKey: "fwSubTab", subVal: "options" },
          { key: "firewall", label: "Security Group", subKey: "fwSubTab", subVal: "groups" },
          { key: "firewall", label: "Alias", subKey: "fwSubTab", subVal: "aliases" },
          { key: "firewall", label: "IPSet", subKey: "fwSubTab", subVal: "ipsets" },
          { key: "firewall", label: "Log", subKey: "fwSubTab", subVal: "log" },
        ],
      },
      { key: "metrics", label: "Metric Server" },
      {
        key: "sdn", label: "SDN", subKey: "sdnSubTab", subVal: "zones",
        children: [
          { key: "sdn", label: "Zones", subKey: "sdnSubTab", subVal: "zones" },
          { key: "sdn", label: "VNets & Subnets", subKey: "sdnSubTab", subVal: "vnets" },
          { key: "sdn", label: "IPAM / Apply", subKey: "sdnSubTab", subVal: "ipam" },
        ],
      },
      { key: "notifications", label: "Notifications" },
    ];
  }
  if (state.scopeType === "node") {
    return [
      { key: "summary", label: "Summary" },
      { key: "shell", label: "Shell" },
      {
        key: "services", label: "System",
        children: [
          { key: "network", label: "Network" },
          { key: "certificates", label: "Certificates" },
          { key: "options", label: "DNS / Hosts / Time" },
          { key: "syslog", label: "System Log" },
        ],
      },
      { key: "updates", label: "Updates" },
      { key: "firewall", label: "Firewall" },
      {
        key: "disks", label: "Disks", subKey: "diskSubTab", subVal: "physical",
        children: [
          { key: "disks", label: "RAID Arrays", subKey: "diskSubTab", subVal: "raid" },
          { key: "disks", label: "Mounted Pools", subKey: "diskSubTab", subVal: "mounted" },
        ],
      },
      { key: "smb", label: "NAS / SMB Shares" },
      { key: "pci", label: "PCIe / GPU" },
      { key: "ceph", label: "Ceph" },
      { key: "replication", label: "Replication" },
      { key: "tasks", label: "Task History" },
    ];
  }
  if (state.scopeType === "vm") {
    return leaf([
      ["summary", "Summary"],
      ["console", "Console"],
      ["monitor", "Monitor"],
      ["hardware", "Hardware"],
      ["cloudinit", "Cloud-Init"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["replication", "Replication"],
      ["firewall", "Firewall"],
      ["permissions", "Permissions"],
    ]);
  }
  if (state.scopeType === "ct") {
    return leaf([
      ["summary", "Summary"],
      ["shell", "Console"],
      ["resources", "Resources"],
      ["network", "Network"],
      ["dns", "DNS"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["backup", "Backup"],
      ["snapshots", "Snapshots"],
      ["replication", "Replication"],
      ["firewall", "Firewall"],
      ["permissions", "Permissions"],
    ]);
  }
  if (state.scopeType === "peernode") {
    return [
      { key: "summary", label: "Summary" },
      { key: "shell", label: "Shell" },
      {
        key: "services", label: "System",
        children: [
          { key: "network", label: "Network" },
          { key: "certificates", label: "Certificates" },
          { key: "syslog", label: "System Log" },
        ],
      },
      { key: "updates", label: "Updates" },
      { key: "firewall", label: "Firewall" },
      { key: "disks", label: "Disks" },
      { key: "pci", label: "PCIe / GPU" },
      { key: "ceph", label: "Ceph" },
      { key: "replication", label: "Replication" },
      { key: "tasks", label: "Task History" },
    ];
  }
  if (state.scopeType === "peervm") {
    return leaf([
      ["summary", "Summary"],
      ["console", "Console"],
      ["hardware", "Hardware"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["snapshots", "Snapshots"],
      ["backup", "Backup"],
      ["firewall", "Firewall"],
    ]);
  }
  if (state.scopeType === "peerct") {
    return leaf([
      ["summary", "Summary"],
      ["shell", "Console"],
      ["resources", "Resources"],
      ["options", "Options"],
      ["tasks", "Task History"],
      ["snapshots", "Snapshots"],
      ["backup", "Backup"],
      ["firewall", "Firewall"],
    ]);
  }
  return leaf([
    ["summary", "Summary"],
    ["vmdisks", "VM Disks"],
    ["ctvolumes", "CT Volumes"],
    ["isos", "ISO Images"],
    ["cttemplates", "CT Templates"],
    ["backups", "Backups"],
    ["snippets", "Snippets"],
    ...(state.scopeType === "storage" ? [["permissions", "Permissions"]] : []),
  ]);
}

function renderContextNav() {
  const tree = getContextTabs();
  const flatKeys = new Set();
  tree.forEach((n) => {
    flatKeys.add(n.key);
    (n.children || []).forEach((c) => flatKeys.add(c.key));
  });
  if (!flatKeys.has(state.tab)) state.tab = tree[0]?.key || "summary";

  const [pPeer, pPool] = String(state.scopeId || "").split("::");
  const labels = {
    datacenter: "Datacenter",
    node: `Node '${state.scopeId}'`,
    peernode: `Node '${state.scopeId}'`,
    vm: `VM ${state.scopeId}`,
    peervm: `VM ${pPool || state.scopeId}`,
    ct: `CT '${state.scopeId}'`,
    peerct: `CT '${pPool || state.scopeId}'`,
    storage: `Storage '${state.scopeId}'`,
    peerstorage: `Storage '${pPool || "local"}' (${pPeer})`,
  };
  const isItemActive = (item) => (item.subKey
    ? state.tab === item.key && state[item.subKey] === item.subVal
    : state.tab === item.key);
  const dataSub = (item) => (item.subKey ? ` data-sub-key="${item.subKey}" data-sub-val="${esc(item.subVal)}"` : "");
  $("#context-header").textContent = labels[state.scopeType] || "Menu";
  $("#context-nav").innerHTML = tree
    .map((item) => {
      if (!item.children || !item.children.length) {
        return `<button type="button" class="ctx-item ${isItemActive(item) ? "active" : ""}" data-tab="${item.key}"${dataSub(item)}>${ico(item.icon || item.key)}<span>${item.label}</span></button>`;
      }
      const gKey = `${state.scopeType}:${item.key}`;
      const collapsed = Boolean(state.collapsedCtxGroups?.[gKey]);
      const childHtml = collapsed
        ? ""
        : item.children
            .map((ch) => `<button type="button" class="ctx-item ctx-child ${isItemActive(ch) ? "active" : ""}" data-tab="${ch.key}"${dataSub(ch)}>${ico(ch.icon || ch.key)}<span>${ch.label}</span></button>`)
            .join("");
      return `<div class="ctx-row ${isItemActive(item) ? "active" : ""}">
        <button type="button" class="tree-caret" data-ctx-toggle="${esc(gKey)}" aria-expanded="${!collapsed}" aria-label="Toggle ${esc(item.label)}">${ico(collapsed ? "chevRight" : "chevDown", "ico-caret")}</button>
        <button type="button" class="ctx-item" data-tab="${item.key}"${dataSub(item)}>${ico(item.icon || item.key)}<span>${item.label}</span></button>
      </div>${childHtml}`;
    })
    .join("");
}

function renderTasksDock() {
  document.querySelectorAll("[data-dock-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.dockTab === state.dockTab);
  });
  const localHost = state.telemetry?.hostname || "cerove";
  const list = (state.clusterTasks && state.clusterTasks.length) ? state.clusterTasks : state.tasks;
  if (state.dockTab === "log") {
    const logs = list.slice(0, 20).map(
      (t) => `<tr><td>${formatTime(t.started_at)}</td><td>${esc(t.node || localHost)}</td><td>cero-daemon</td><td><code>${esc(t.action)}</code> on <code>${esc(t.target)}</code> -> ${esc(t.status)} ${esc(t.output || "")}</td></tr>`
    );
    $("#dock-tasks-body").innerHTML = `
      <table>
        <thead><tr><th>Time</th><th>Node</th><th>Service</th><th>Log Message</th></tr></thead>
        <tbody>${logs.join("") || `<tr><td colspan="4" style="color:var(--text-muted);">Cluster log is empty.</td></tr>`}</tbody>
      </table>`;
    return;
  }
  const rows = list.slice(0, 15).map(
    (t) => `
    <tr data-task-view="${esc(t.id)}" data-task-node="${esc(t.node || localHost)}" tabindex="0" style="cursor:pointer;" title="Click to open Task Viewer / Output Log">
      <td>${formatTime(t.started_at)}</td>
      <td><code>${esc(t.node || localHost)}</code></td>
      <td><strong>${esc(t.action)}</strong></td>
      <td><code>${esc(t.target)}</code></td>
      <td><span class="status-tag status-${t.status === "ok" || t.status === "running" ? "running" : (t.status === "error" ? "error" : "stopped")}">${esc(t.status)}</span></td>
      <td>${esc(t.output || "-")}</td>
    </tr>`
  );
  $("#dock-tasks-body").innerHTML = `
    <table>
      <thead><tr><th>Time</th><th>Node</th><th>Description</th><th>Target</th><th>Status</th><th>Message</th></tr></thead>
      <tbody>${rows.join("") || `<tr><td colspan="6" style="color:var(--text-muted);">No tasks recorded yet.</td></tr>`}</tbody>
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
    heading = `Datacenter - ${formatTabTitle(state.tab)}`;
    if (state.tab === "options") {
      const o = state.dcOptions || { keyboard: "en-us", language: "en", console: "novnc", migration_type: "secure", migration_network: "", mac_prefix: "52:54:00", max_workers: 4, next_id_min: 100, next_id_max: 999999 };
      html = `<section class="panel"><div class="panel-head"><h2>Datacenter Options</h2></div>
        <form id="dc-options-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Keyboard Layout</label><select name="keyboard">${["en-us","de","fr","es","it","ja","pt-br"].map((k) => `<option value="${k}" ${o.keyboard === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Language</label><select name="language">${[["en","English"],["id","Bahasa Indonesia"],["de","Deutsch"],["fr","French"],["ja","Japanese"]].map(([k, l]) => `<option value="${k}" ${o.language === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Console Viewer</label><select name="console"><option value="novnc" ${o.console !== "xtermjs" ? "selected" : ""}>noVNC</option><option value="xtermjs" ${o.console === "xtermjs" ? "selected" : ""}>xterm.js</option></select></div>
          <div class="field-group" style="margin:0;"><label>Migration Mode</label><select name="migration_type"><option value="secure" ${o.migration_type !== "insecure" ? "selected" : ""}>secure (SSH/TLS)</option><option value="insecure" ${o.migration_type === "insecure" ? "selected" : ""}>insecure (fast LAN)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Migration Network (CIDR)</label><input name="migration_network" value="${esc(o.migration_network || "")}" placeholder="10.10.0.0/24" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Prefix (3 octets)</label><input name="mac_prefix" value="${esc(o.mac_prefix || "52:54:00")}" placeholder="52:54:00" /></div>
          <div class="field-group" style="margin:0;"><label>Max Workers</label><input name="max_workers" type="number" min="1" max="32" value="${o.max_workers || 4}" style="width:82px;" /></div>
          <div class="field-group" style="margin:0;"><label>Next-ID Min</label><input name="next_id_min" type="number" min="100" max="999999" value="${o.next_id_min || 100}" style="width:94px;" /></div>
          <div class="field-group" style="margin:0;"><label>Next-ID Max</label><input name="next_id_max" type="number" min="100" max="999999" value="${o.next_id_max || 999999}" style="width:104px;" /></div>
          <button type="submit" class="btn-primary">Save Options</button>
        </form>
        <div class="table-wrap" style="margin-top:12px;"><table class="kv-table"><tbody>
          <tr><td>Console / Keyboard / Language</td><td><code>${esc(o.console)}</code> · <code>${esc(o.keyboard)}</code> · <code>${esc(o.language)}</code></td></tr>
          <tr><td>Migration</td><td><code>${esc(o.migration_type)}</code>${o.migration_network ? ` via <code>${esc(o.migration_network)}</code>` : " (default cluster network)"}</td></tr>
          <tr><td>Generated MAC Prefix</td><td><code>${esc(o.mac_prefix)}:XX:XX:XX</code></td></tr>
          <tr><td>Next Guest ID Range</td><td><code>${o.next_id_min} .. ${o.next_id_max}</code> · Max Workers: <code>${o.max_workers}</code></td></tr>
        </tbody></table></div></section>`;
    } else if (state.tab === "summary") {
      const onlinePeers = (state.clusterPeers || []).filter((p) => p.online && p.telemetry);
      const totalCores = (t?.cpu_cores || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.cpu_cores || 0), 0);
      const weightedCpu = totalCores > 0
        ? (((t?.cpu_usage_pct || 0) * (t?.cpu_cores || 0)) + onlinePeers.reduce((a, p) => a + ((p.telemetry?.cpu_usage_pct || 0) * (p.telemetry?.cpu_cores || 0)), 0)) / totalCores
        : (t?.cpu_usage_pct || 0);
      const memUsedAll = (t?.mem_used_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.mem_used_bytes || 0), 0);
      const memTotAll = (t?.mem_total_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.mem_total_bytes || 0), 0);
      const diskUsedAll = (t?.disk_used_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.disk_used_bytes || 0), 0);
      const diskTotAll = (t?.disk_total_bytes || 0) + onlinePeers.reduce((a, p) => a + (p.telemetry?.disk_total_bytes || 0), 0);
      const runVms = state.vms.filter((v) => v.status === "running").length + onlinePeers.reduce((a, p) => a + (p.vms || []).filter((v) => v.status === "running").length, 0);
      const totVms = state.vms.length + onlinePeers.reduce((a, p) => a + (p.vms || []).length, 0);
      const runCts = state.containers.filter((c) => c.state === "running").length + onlinePeers.reduce((a, p) => a + (p.containers || []).filter((c) => c.state === "running").length, 0);
      const totCts = state.containers.length + onlinePeers.reduce((a, p) => a + (p.containers || []).length, 0);
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const memPctAll = pct(memUsedAll, memTotAll);
      const diskPctAll = pct(diskUsedAll, diskTotAll);
      const dcNodeRows = sortRows([
        {
          name: host,
          scope: "node",
          online: true,
          cpuPct: Number(t?.cpu_usage_pct || 0),
          cpuText: `${t?.cpu_usage_pct || 0}% (${t?.cpu_cores || 0}C)`,
          memPct,
          uptimeSecs: Number(t?.uptime_secs || 0),
        },
        ...(state.clusterPeers || []).map((p) => {
          const pt = p.telemetry || {};
          const pMemPct = pt.mem_total_bytes ? pct(pt.mem_used_bytes, pt.mem_total_bytes) : 0;
          return {
            name: p.name,
            scope: "peernode",
            online: Boolean(p.online),
            cpuPct: p.online ? Number(pt.cpu_usage_pct || 0) : -1,
            cpuText: p.online ? `${(pt.cpu_usage_pct || 0).toFixed(1)}% (${pt.cpu_cores || 0}C)` : "-",
            memPct: p.online ? pMemPct : -1,
            uptimeSecs: p.online ? Number(pt.uptime_secs || 0) : -1,
          };
        }),
      ], state.dcNodesSort, {
        name: (r) => r.name,
        status: (r) => (r.online ? 1 : 0),
        cpu: (r) => r.cpuPct,
        mem: (r) => r.memPct,
        uptime: (r) => r.uptimeSecs,
      }).map((r) => `<tr data-scope="${r.scope}" data-id="${esc(r.name)}" tabindex="0" style="cursor:pointer;"><td><strong>${esc(r.name)}</strong></td><td><span class="status-tag status-${r.online ? "running" : "stopped"}">${r.online ? "Online" : "Offline"}</span></td><td>${r.cpuText}</td><td>${r.online ? `${r.memPct}%` : "-"}</td><td>${r.online ? formatUptime(r.uptimeSecs) : "-"}</td></tr>`).join("");
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Health &amp; Resources</h2><span class="status-tag status-running">${state.cluster ? `Cluster: ${esc(state.cluster.cluster_name)} (${1 + onlinePeers.length} online)` : "Standalone Node"}</span></div>
          <div class="gauge-grid">
            ${renderRingGauge("CPU", Number(weightedCpu.toFixed(1)), `${totalCores} Cores`, "var(--accent)")}
            ${renderRingGauge("Memory", memPctAll, `${formatBytes(memUsedAll)} / ${formatBytes(memTotAll)}`, "var(--indigo)")}
            ${renderRingGauge("Storage", diskPctAll, `${formatBytes(diskUsedAll)} / ${formatBytes(diskTotAll)}`, "var(--accent)")}
            <div class="gauge-card">
              <div class="gauge-meta">
                <span class="gauge-title">Guests Running</span>
                <span class="gauge-val">${runVms}/${totVms} VM · ${runCts}/${totCts} CT</span>
                <span class="gauge-sub">Pools: ${state.pools.length} · SDN: ${state.sdn.length}</span>
              </div>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Nodes &amp; Operations</h2>
            <div class="action-row">
              <button type="button" class="btn-secondary btn-sm" data-open-bulk="1">Bulk Actions</button>
            </div>
          </div>
          <div class="table-wrap" style="margin-bottom:10px;"><table><thead><tr><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="name">Name${sortArrow(state.dcNodesSort, "name")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="status">Status${sortArrow(state.dcNodesSort, "status")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="cpu">CPU${sortArrow(state.dcNodesSort, "cpu")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="mem">Memory${sortArrow(state.dcNodesSort, "mem")}</th><th class="sortable-th" data-sort-table="dcNodes" data-sort-col="uptime">Uptime${sortArrow(state.dcNodesSort, "uptime")}</th></tr></thead>
          <tbody>${dcNodeRows}</tbody></table></div>
          <form id="tag-color-form" class="field-row" style="align-items:end;border-top:1px solid var(--border);padding-top:10px;">
            <div class="field-group" style="margin:0;flex:1;"><label>Tag Colors (tag:#hex, comma-separated)</label><input name="tag_colors" value="${esc(state.notes["cero-tag-colors"] ?? localStorage.getItem("cero-tag-colors") ?? "")}" placeholder="prod:#dc2626,dev:#2563eb,db:#16a34a" /></div>
            <button type="submit" class="btn-secondary btn-sm">Save Tag Styles</button>
          </form>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "search") {
      const sq = (state.dcSearch || "").toLowerCase();
      const sk = state.dcSearchKind || "";
      const stg = state.searchTag || "";
      const peers = state.clusterPeers || [];
      const allTags = [...new Set([
        ...state.vms.flatMap((v) => v.tags || []),
        ...state.containers.flatMap((c) => c.tags || []),
        ...peers.flatMap((p) => [
          ...(p.vms || []).flatMap((v) => v.tags || []),
          ...(p.containers || []).flatMap((c) => c.tags || []),
        ]),
      ])].sort();
      const items = [
        { type: "node", id: host, name: host, status: "online", node: host, info: `${t?.cpu_cores || 0} cores, ${formatBytes(t?.mem_total_bytes)} RAM`, scope: "node", scopeId: host, tags: [] },
        ...state.vms.map((v) => ({ type: "qemu", id: String(v.id), name: v.name, status: v.status, node: host, info: `${v.cores}C / ${v.memory_mb}MiB / ${v.disk_gb}G`, scope: "vm", scopeId: String(v.id), tags: v.tags || [] })),
        ...state.containers.map((c) => ({ type: "lxc", id: String(c.ctid || 100), name: c.name, status: c.state, node: host, info: `${c.cores}C / ${c.memory_max_mb}MiB / ${c.ipv4 || "DHCP"}`, scope: "ct", scopeId: c.name, tags: c.tags || [] })),
        ...state.pools.map((p) => ({ type: "storage", id: p.id, name: p.id, status: p.enabled === false ? "disabled" : "available", node: host, info: `${p.kind}: ${p.mountpoint}`, scope: "storage", scopeId: p.id, tags: [] })),
        ...peers.flatMap((p) => {
          const pt = p.telemetry || {};
          return [
            { type: "node", id: p.name, name: p.name, status: p.online ? "online" : "offline", node: p.name, info: p.online ? `${pt.cpu_cores || 0} cores, ${formatBytes(pt.mem_total_bytes)} RAM` : "unreachable", scope: "peernode", scopeId: p.name, tags: [] },
            ...(p.vms || []).map((v) => ({ type: "qemu", id: String(v.id), name: v.name, status: v.status || "stopped", node: p.name, info: `${v.cores || 1}C / ${v.memory_mb || 0}MiB`, scope: "peervm", scopeId: `${p.name}::${v.id}`, tags: v.tags || [] })),
            ...(p.containers || []).map((c) => ({ type: "lxc", id: String(c.ctid || 100), name: c.name, status: c.state || "stopped", node: p.name, info: `${c.cores || 1}C / ${c.memory_max_mb || 0}MiB`, scope: "peerct", scopeId: `${p.name}::${c.name}`, tags: c.tags || [] })),
            ...(p.pools || []).map((sp) => ({ type: "storage", id: `${p.name}:${sp.id}`, name: sp.id, status: sp.enabled === false ? "disabled" : "available", node: p.name, info: `${sp.kind}: ${sp.mountpoint || "-"}`, scope: "peerstorage", scopeId: `${p.name}::${sp.id}`, tags: [] })),
          ];
        }),
      ].filter((it) => (!sk || it.type === sk) && (!stg || it.tags.includes(stg)) && (!sq || it.name.toLowerCase().includes(sq) || it.id.toLowerCase().includes(sq) || it.node.toLowerCase().includes(sq) || it.tags.join(",").toLowerCase().includes(sq)));
      const sortedItems = sortRows(items, state.dcSearchSort, {
        type: (x) => x.type,
        id: (x) => (/^\d+$/.test(x.id) ? Number(x.id) : x.id),
        name: (x) => x.name,
        node: (x) => x.node,
        status: (x) => x.status,
      });
      html = `<section class="panel"><div class="panel-head"><h2>Datacenter Search (${sortedItems.length} resources)</h2></div>
        <div class="field-row" style="margin-bottom:8px;align-items:end;">
          <div class="field-group" style="margin:0;flex:1;"><label>Filter by Name, ID, or Tag</label><input id="dc-search-input" value="${esc(state.dcSearch || "")}" placeholder="Search VM, CT, storage, node, or tag..." /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select id="dc-search-kind"><option value="">All Types</option><option value="qemu" ${sk === "qemu" ? "selected" : ""}>VM (qemu)</option><option value="lxc" ${sk === "lxc" ? "selected" : ""}>CT (lxc)</option><option value="node" ${sk === "node" ? "selected" : ""}>Node</option><option value="storage" ${sk === "storage" ? "selected" : ""}>Storage</option></select></div>
        </div>
        ${allTags.length ? `<div class="action-row" style="margin-bottom:10px;flex-wrap:wrap;"><span class="helper-text" style="margin:0;">Tag Filter:</span><button type="button" class="${!stg ? "btn-primary" : "btn-secondary"} btn-xs" data-search-tag="">All</button>${allTags.map((tg) => `<button type="button" class="${stg === tg ? "btn-primary" : "btn-secondary"} btn-xs" data-search-tag="${esc(tg)}">${esc(tg)}</button>`).join("")}</div>` : ""}
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="type">Type${sortArrow(state.dcSearchSort, "type")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="id">ID${sortArrow(state.dcSearchSort, "id")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="name">Name${sortArrow(state.dcSearchSort, "name")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="node">Node${sortArrow(state.dcSearchSort, "node")}</th><th class="sortable-th" data-sort-table="dcSearch" data-sort-col="status">Status${sortArrow(state.dcSearchSort, "status")}</th><th>Tags</th><th>Details</th></tr></thead>
        <tbody>${sortedItems.map((it) => `<tr data-scope="${esc(it.scope)}" data-id="${esc(it.scopeId)}" tabindex="0" style="cursor:pointer;"><td><code>${esc(it.type)}</code></td><td><code>${esc(it.id)}</code></td><td><strong>${esc(it.name)}</strong></td><td>${esc(it.node)}</td><td><span class="status-tag status-${it.status === "running" || it.status === "online" || it.status === "available" ? "running" : (it.status === "paused" ? "paused" : "stopped")}">${esc(it.status)}</span></td><td>${renderTagPills(it.tags)}</td><td><code>${esc(it.info)}</code></td></tr>`).join("") || `<tr><td colspan="7">No matching resources.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cluster") {
      const c = state.cluster;
      const fp = state.tlsCert?.sha256 || state.tlsCert?.fingerprint || "-";
      const quorumLabel = state.quorum
        ? (state.quorum.corosync_installed
          ? (state.quorum.quorate ? "Corosync Quorate" : "Corosync No Quorum")
          : `${c?.nodes?.length || 1} node(s) (Built-in Quorum)`)
        : `${c?.nodes?.length || 1} node(s)`;
      const joinEndpoint = `${window.location.protocol}//${window.location.hostname}:${window.location.port || "8006"}`;
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Cluster Mesh</h2>
            ${
                !c
                ? `<form id="create-cluster-form" class="action-row">
                     <input name="cluster_name" required placeholder="Cluster name (e.g. cero-prod)" />
                     <button type="submit" class="btn-primary btn-sm">Create Cluster</button>
                   </form>`
                : `<div class="action-row"><span class="helper-text" style="margin:0;">Quorum: ${esc(quorumLabel)}</span><button type="button" class="btn-secondary btn-sm" id="sync-cluster-btn">Sync Configs</button><button type="button" class="btn-secondary btn-sm" id="corosync-init-btn">Init Corosync</button></div>`
            }
          </div>
          ${
            c
              ? `<div class="notice" style="margin-bottom:12px;">
                   <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                     <strong>Join Information (${esc(c.cluster_name)})</strong>
                     <button type="button" class="btn-secondary btn-xs" id="copy-join-info-btn">Copy Join Info</button>
                   </div>
                   <div style="margin-top:6px;font-family:var(--font-mono);font-size:0.78rem;">
                     Endpoint: <code>${esc(joinEndpoint)}</code> · TLS Fingerprint: <code>${esc(fp)}</code>${(c.join_token && c.join_token !== "********") ? ` · Token: <code>${esc(c.join_token)}</code>` : " · Token: <em>(Administrator only)</em>"}
                   </div>
                 </div>
                 <form id="join-node-form" class="field-row" style="margin-bottom:12px;align-items:end;">
                   <div class="field-group" style="margin:0;"><label for="jn-name">Peer Node Name</label><input id="jn-name" name="name" required placeholder="cerove-02" /></div>
                   <div class="field-group" style="margin:0;"><label for="jn-ep">Peer Endpoint</label><input id="jn-ep" name="endpoint" required placeholder="https://192.168.1.51:8006" /></div>
                   <div class="field-group" style="margin:0;"><label for="jn-tok">Join Token (opt.)</label><input id="jn-tok" name="token" placeholder="Paste join token" /></div>
                   <button type="submit" class="btn-primary">Add Peer Node</button>
                 </form>
                 <div class="table-wrap"><table><thead><tr><th>Node</th><th>Endpoint</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
                 <tbody>${c.nodes.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td><code>${esc(n.endpoint)}</code></td><td>${esc(n.role)}</td><td><span class="status-tag status-running">${esc(n.status)}</span></td><td>${n.role !== "primary" ? `<button type="button" class="btn-danger btn-xs" data-cluster-rm="${esc(n.name)}">Remove</button>` : "-"}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="helper-text">No cluster configured yet. Create a cluster above, or register/join a primary peer node below.</p>
                 <form id="join-cluster-self-form" class="field-row" style="align-items:end;">
                   <div class="field-group" style="margin:0;"><label for="jcs-name">Peer / Primary Name</label><input id="jcs-name" name="name" required placeholder="cerove-01" /></div>
                   <div class="field-group" style="margin:0;"><label for="jcs-ep">Peer / Primary Endpoint</label><input id="jcs-ep" name="endpoint" required placeholder="https://192.168.1.50:8006" /></div>
                   <div class="field-group" style="margin:0;"><label for="jcs-tok">Cluster Join Token</label><input id="jcs-tok" name="token" required placeholder="Paste join token from primary" /></div>
                   <button type="submit" class="btn-primary">Join Cluster</button>
                 </form>`
          }
        </section>`;
    } else if (state.tab === "ha") {
      const maintSet = new Set(state.haMaintenance?.maintenance_nodes || []);
      const allHaNodes = [...new Set([host, ...(state.clusterPeers || []).map((p) => p.name)])];
      html = `
        <section class="panel">
          <div class="panel-head"><h2>High Availability Resources (VM &amp; LXC CT + Cross-Node Failover)</h2></div>
          <form id="ha-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Resource</label>
              <select name="ha_target">
                ${state.vms.map((v) => `<option value="vm|${v.id}|">VM ${v.id} (${esc(v.name)})</option>`).join("")}
                ${state.containers.map((c) => `<option value="ct|${c.ctid || 100}|${esc(c.name)}">CT ${c.ctid || 100} (${esc(c.name)})</option>`).join("")}
              </select>
            </div>
            <div class="field-group" style="margin:0;"><label>HA Group</label>
              <select name="group"><option value="">Any Node</option>${(state.haGroups || []).map((g) => `<option value="${esc(g.name)}">${esc(g.name)}</option>`).join("")}</select>
            </div>
            <div class="field-group" style="margin:0;"><label>Desired State</label>
              <select name="desired_state"><option value="started">started (Auto-failover)</option><option value="stopped">stopped</option><option value="disabled">disabled</option><option value="ignored">ignored</option></select>
            </div>
            <div class="field-group" style="margin:0;"><label>Max Relocate</label><input name="max_relocate" type="number" min="0" max="10" value="1" style="width:76px;" /></div>
            <button type="submit" class="btn-primary">Add HA Resource</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Resource</th><th>Owner Node</th><th>Group</th><th>Desired State</th><th>Max Restart / Relocate</th><th>Action</th></tr></thead>
          <tbody>${state.ha.map((h) => `<tr><td><strong>${esc((h.resource_type || "vm").toUpperCase())} ${h.vmid}${h.ct_name ? ` (${esc(h.ct_name)})` : ""}</strong></td><td><code>${esc(h.owner_node || host)}</code></td><td><code>${esc(h.group || "-")}</code></td><td>${esc(h.desired_state)}</td><td>${h.max_restart} / ${h.max_relocate ?? 1}</td><td><button type="button" class="btn-danger btn-xs" data-ha-del="${h.vmid}">Remove</button></td></tr>`).join("") || `<tr><td colspan="6">No HA resources configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Node Maintenance Mode</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Node</th><th>Maintenance Status</th><th>Action</th></tr></thead>
          <tbody>${allHaNodes.map((n) => { const inMaint = maintSet.has(n); return `<tr><td><strong>${esc(n)}</strong></td><td><span class="status-tag status-${inMaint ? "stopped" : "running"}">${inMaint ? "Maintenance" : "Active"}</span></td><td><button type="button" class="btn-secondary btn-xs" data-ha-maint="${esc(n)}|${inMaint ? "0" : "1"}">${inMaint ? "Exit Maintenance" : "Enter Maintenance"}</button></td></tr>`; }).join("")}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Groups (Node Priority, NoFailback &amp; Affinity)</h2></div>
          <form id="ha-group-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Group Name</label><input name="name" required placeholder="prefer-node1" /></div>
            <div class="field-group" style="margin:0;"><label>Nodes (node[:prio], comma)</label><input name="nodes" required placeholder="${esc(host)}:2,cero2:1" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="restricted" value="1" /> Restricted</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="nofailback" value="1" /> No Failback</label>
            <button type="submit" class="btn-secondary">Save Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Nodes / Priorities</th><th>Restricted</th><th>NoFailback</th><th>Action</th></tr></thead>
          <tbody>${(state.haGroups || []).map((g) => { const prioStr = Object.entries(g.priorities || {}).map(([k, v]) => `${k}:${v}`).join(", "); return `<tr><td><strong>${esc(g.name)}</strong></td><td><code>${esc((g.nodes || []).join(","))}</code>${prioStr ? ` (${esc(prioStr)})` : ""}</td><td>${g.restricted ? "Yes" : "No"}</td><td>${g.nofailback ? "Yes" : "No"}</td><td><button type="button" class="btn-danger btn-xs" data-hagroup-del="${esc(g.name)}">Delete</button></td></tr>`; }).join("") || `<tr><td colspan="5">No HA groups defined.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>PVE 9 HA Affinity Rules (CRS Load-Aware Failover)</h2></div>
          <form id="ha-affinity-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Rule Name</label><input name="name" required placeholder="split-db" /></div>
            <div class="field-group" style="margin:0;"><label>Affinity Kind</label><select name="kind"><option value="negative">Negative (Keep Apart)</option><option value="positive">Positive (Keep Together)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Resources (comma, min 2)</label><input name="resources" required placeholder="vm:100,ct:101" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="HA DB pair" /></div>
            <button type="submit" class="btn-secondary">Save Rule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Rule</th><th>Kind</th><th>Resources</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.haAffinity || []).map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><span class="tag-pill">${esc(r.kind)}</span></td><td><code>${esc((r.resources || []).join(", "))}</code></td><td>${esc(r.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-haaff-del="${esc(r.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="5">No HA affinity rules defined.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>HA Hardware / Softdog Watchdog</h2><span class="status-tag status-${state.haWatchdog?.softdog_enabled ? "running" : "stopped"}">${state.haWatchdog?.device_present ? "/dev/watchdog present" : "Not loaded"}</span></div>
          <form id="ha-watchdog-form" class="action-row" style="justify-content:space-between;">
            <label class="check-row" style="margin:0;"><input type="checkbox" name="softdog_enabled" value="1" ${state.haWatchdog?.softdog_enabled ? "checked" : ""} /> Enable Linux softdog fencing on quorum loss (30s timeout)</label>
            <button type="submit" class="btn-secondary btn-sm">Save Watchdog</button>
          </form>
        </section>`;
    } else if (state.tab === "firewall") {
      const fsub = state.fwSubTab || "rules";
      const fopt = state.fwOptions || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", log_level: "nolog" };
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${fsub === "rules" ? "active" : ""}" data-fw-sub="rules">Rules</button>
          <button type="button" class="sub-tab ${fsub === "ipsets" ? "active" : ""}" data-fw-sub="ipsets">IPSet (${(state.fwIpsets || []).length})</button>
          <button type="button" class="sub-tab ${fsub === "groups" ? "active" : ""}" data-fw-sub="groups">Security Groups (${state.fwGroups.length})</button>
          <button type="button" class="sub-tab ${fsub === "aliases" ? "active" : ""}" data-fw-sub="aliases">Aliases (${state.fwAliases.length})</button>
          <button type="button" class="sub-tab ${fsub === "options" ? "active" : ""}" data-fw-sub="options">Options</button>
          <button type="button" class="sub-tab ${fsub === "log" ? "active" : ""}" data-fw-sub="log">Firewall Log</button>
        </div>
        ${fsub === "rules" ? `<section class="panel">
          <div class="panel-head"><h2>Datacenter Firewall Rules (Compiled nftables IPv4/IPv6 + Macros + IPSet + Aliases + Groups)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div>
          <p class="helper-text">Ports 22 (SSH) and 8006 (Cero VE UI) are protected. Dest/Source IP accepts CIDR, Alias, or <code>+ipset_name</code>.</p>
          ${renderFwRuleForm("datacenter", "any, lan_net, or +mgmt", "btn-primary")}
          <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody>${renderFwRuleRows(state.firewall.filter((r) => !r.scope || r.scope === "datacenter"), "No firewall rules configured.")}</tbody></table></div>
        </section>` : ""}
        ${fsub === "ipsets" ? `<section class="panel"><div class="panel-head"><h2>Firewall IPSets (Reference in rules as <code>+name</code>)</h2></div>
          <form id="fw-ipset-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>IPSet Name</label><input name="name" required placeholder="mgmt" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>CIDRs / IPs (comma, IPv4 &amp; IPv6)</label><input name="cidrs" required placeholder="192.168.100.0/24, 10.0.0.5, fd00::/64" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Admin networks" /></div>
            <button type="submit" class="btn-primary">Save IPSet</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>IPSet</th><th>CIDRs / IPs</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.fwIpsets || []).map((s) => `<tr><td><code>+${esc(s.name)}</code></td><td><code>${esc((s.cidrs || []).join(", "))}</code></td><td>${esc(s.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-fwipset-del="${esc(s.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No IPSets defined.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "options" ? `<section class="panel"><div class="panel-head"><h2>Datacenter Firewall Options</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div>
          <p class="helper-text">When Input Policy is DROP/REJECT, ports 22 (SSH) and 8006 (Web UI) stay allowed to prevent management lockout.</p>
          <form id="fw-options-form" class="field-row" style="align-items:end;">
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${fopt.enabled !== false ? "checked" : ""} /> Firewall Enabled</label>
            <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${fopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${fopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Log Level</label><select name="log_level">${["nolog","info","warning","err","debug"].map((lv) => `<option value="${lv}" ${(fopt.log_level || "nolog") === lv ? "selected" : ""}>${lv}</option>`).join("")}</select></div>
            <button type="submit" class="btn-primary">Save Options</button>
          </form></section>` : ""}
        ${fsub === "aliases" ? `<section class="panel"><div class="panel-head"><h2>Firewall Aliases (IP / CIDR / IPv6)</h2></div>
          <form id="fw-alias-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Alias Name</label><input name="name" required placeholder="lan_net" /></div>
            <div class="field-group" style="margin:0;"><label>IP / CIDR (IPv4 or IPv6)</label><input name="cidr" required placeholder="192.168.1.0/24" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Internal LAN" /></div>
            <button type="submit" class="btn-primary">Add Alias</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Alias</th><th>CIDR</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${state.fwAliases.map((a) => `<tr><td><strong>${esc(a.name)}</strong></td><td><code>${esc(a.cidr)}</code></td><td>${esc(a.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-fwalias-del="${esc(a.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="4">No aliases.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "groups" ? `<section class="panel"><div class="panel-head"><h2>Security Groups (Multi-Rule Profiles)</h2></div>
          <form id="fw-group-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Security Group</label><input name="name" required placeholder="web-server" /></div>
            <div class="field-group" style="margin:0;"><label>Protocol</label><select name="protocol"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option><option value="icmpv6">ICMPv6</option></select></div>
            <div class="field-group" style="margin:0;"><label>Ports</label><input name="ports" placeholder="80,443" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Multi-Rule Specs (opt., e.g. tcp:80,443; udp:443)</label><input name="multi_rules" placeholder="tcp:80,443; udp:443" /></div>
            <button type="submit" class="btn-primary">Add Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Rules</th><th>Action</th></tr></thead>
          <tbody>${state.fwGroups.map((g) => `<tr><td><strong>${esc(g.name)}</strong></td><td><code>${(g.rules && g.rules.length) ? esc(g.rules.map((gr) => `${gr.action} ${gr.protocol}:${gr.ports}`).join(", ")) : `${esc(g.protocol)}:${esc(g.ports)}`}</code></td><td><button type="button" class="btn-danger btn-xs" data-fwgroup-del="${esc(g.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="3">No security groups.</td></tr>`}</tbody></table></div></section>` : ""}
        ${fsub === "log" ? `<section class="panel"><div class="panel-head"><h2>Firewall Log (kernel / nftables)</h2></div>
          <div class="shell-box" data-scroll-key="dc-fwlog" style="height:240px;">${esc((state.fwLog || []).join("\n") || "No kernel firewall drop logs recorded.")}</div></section>` : ""}`;
    } else if (state.tab === "backup") {
      const simRows = computePruneSim(state.pruneSim || {});
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Scheduled Backup Jobs (VM &amp; CT)</h2></div>
          <form id="sched-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Node</label><select name="node"><option value="">All Nodes</option><option value="${esc(host)}">${esc(host)}</option>${(state.clusterPeers || []).map((p) => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Selection Mode</label><select name="selection_mode"><option value="include">Include Guest</option><option value="all">All Local Guests</option><option value="pool">Resource Pool</option></select></div>
            <div class="field-group" style="margin:0;"><label>Resource Pool (opt.)</label><select name="pool"><option value="">None</option>${(state.rpools || []).map((rp) => `<option value="${esc(rp.id)}">${esc(rp.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Type</label><select id="sched-type-sel" name="target_type"><option value="all">All VMs &amp; CTs</option><option value="vm">VM</option><option value="ct">CT</option></select></div>
            <div class="field-group" id="sched-vm-wrap" style="margin:0;"><label>Target VM (opt.)</label><select name="vmid"><option value="">All VMs</option>${state.vms.map((v) => `<option value="${v.id}">${v.id} (${esc(v.name)})</option>`).join("")}</select></div>
            <div class="field-group" id="sched-ct-wrap" style="margin:0;" hidden><label>Target CT (opt.)</label><select name="ct_name"><option value="">All CTs</option>${state.containers.map((c) => `<option value="${esc(c.name)}">${c.ctid || 100} (${esc(c.name)})</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Target Pool</label><select name="target_storage">${state.pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Compression</label><select name="compression"><option value="zstd">zstd</option><option value="gzip">gzip</option></select></div>
            <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode"><option value="snapshot">Snapshot</option><option value="suspend">Suspend</option><option value="stop">Stop</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start Time</label><input name="start_time" placeholder="02:00" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Interval</label><select name="interval_hours"><option value="1">Hourly (1h)</option><option value="6">Every 6h</option><option value="24" selected>Daily (24h)</option><option value="168">Weekly (7d)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="1" max="100" value="5" style="width:72px;" /></div>
            <div class="field-group" style="margin:0;"><label>Daily</label><input name="keep_daily" type="number" min="0" max="365" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Weekly</label><input name="keep_weekly" type="number" min="0" max="52" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Monthly</label><input name="keep_monthly" type="number" min="0" max="24" value="0" style="width:68px;" /></div>
            <div class="field-group" style="margin:0;"><label>Yearly</label><input name="keep_yearly" type="number" min="0" max="10" value="0" style="width:68px;" /></div>
            <button type="submit" class="btn-primary">Add Schedule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Node / Target</th><th>Pool / Comp / Mode</th><th>Schedule</th><th>Retention (GFS)</th><th>Last Run</th><th>Actions</th></tr></thead>
          <tbody>${state.schedules.map((s) => `<tr><td>${s.id}</td><td><code>${esc(s.node || "all")}</code> · ${esc(s.selection_mode || "include")}: ${s.pool ? `pool ${esc(s.pool)}` : (s.vmid ? `VM ${s.vmid}` : (s.ct_name ? `CT ${esc(s.ct_name)}` : esc(s.target_type || "all")))}</td><td><code>${esc(s.target_storage || "local")}</code> (${esc(s.compression || "zstd")}, ${esc(s.mode || "snapshot")})</td><td>Every ${s.interval_hours}h${s.start_time ? ` @ ${esc(s.start_time)}` : ""}</td><td>last=${s.keep_last || 5}${s.keep_daily ? ` d=${s.keep_daily}` : ""}${s.keep_weekly ? ` w=${s.keep_weekly}` : ""}${s.keep_monthly ? ` m=${s.keep_monthly}` : ""}${s.keep_yearly ? ` y=${s.keep_yearly}` : ""}</td><td>${s.last_run ? formatTime(s.last_run) : "Pending"}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-sched-run="${s.id}">Run Now</button><button type="button" class="btn-danger btn-xs" data-sched-del="${s.id}">Delete</button></div></td></tr>`).join("") || `<tr><td colspan="7">No backup schedules configured.</td></tr>`}</tbody></table></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>GFS Prune Simulator</h2><span class="helper-text" style="margin:0;">Preview which backups are kept vs pruned</span></div>
          <form id="prune-sim-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Keep Last</label><input name="keep_last" type="number" min="0" max="100" value="${state.pruneSim?.keep_last ?? 5}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Daily</label><input name="keep_daily" type="number" min="0" max="365" value="${state.pruneSim?.keep_daily ?? 0}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Weekly</label><input name="keep_weekly" type="number" min="0" max="52" value="${state.pruneSim?.keep_weekly ?? 0}" style="width:76px;" /></div>
            <div class="field-group" style="margin:0;"><label>Keep Monthly</label><input name="keep_monthly" type="number" min="0" max="24" value="${state.pruneSim?.keep_monthly ?? 0}" style="width:76px;" /></div>
            <button type="submit" class="btn-secondary">Simulate</button>
          </form>
          <div class="table-wrap" style="max-height:190px;overflow-y:auto;"><table><thead><tr><th>Archive</th><th>Date</th><th>GFS Decision</th></tr></thead>
          <tbody>${simRows.slice(0, 20).map((r) => `<tr><td><code>${esc(r.name)}</code></td><td>${formatDateTime(r.ts)}</td><td><span class="status-tag status-${r.action === "keep" ? "running" : "stopped"}">${esc(r.action)}</span></td></tr>`).join("")}</tbody></table></div>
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
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="auto_encrypt" value="1" ${state.remoteBackup?.auto_encrypt ? "checked" : ""} /> Auto-encrypt backups</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="auto_sync" value="1" ${state.remoteBackup?.auto_sync ? "checked" : ""} /> Auto-sync remote</label>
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
      const ssub = state.sdnSubTab || "zones";
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${ssub === "zones" ? "active" : ""}" data-sdn-sub="zones">Zones</button>
          <button type="button" class="sub-tab ${ssub === "vnets" ? "active" : ""}" data-sdn-sub="vnets">VNets &amp; Subnets (${state.sdn.length})</button>
          <button type="button" class="sub-tab ${ssub === "ipam" ? "active" : ""}" data-sdn-sub="ipam">IPAM / Apply (${(state.sdnIpam || []).length})</button>
        </div>
        ${ssub === "zones" ? `<section class="panel"><div class="panel-head"><h2>SDN Zone Drivers (Persistent Network Fabrics)</h2><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div>
          <div class="table-wrap"><table><thead><tr><th>Zone Type</th><th>Isolation / Encap</th><th>SNAT / DHCP</th><th>Configured VNets</th></tr></thead><tbody>
            <tr><td><code>vxlan</code></td><td>UDP VXLAN Mesh (VNI 1-16M)</td><td>Optional Subnet GW</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "vxlan").length}</td></tr>
            <tr><td><code>simple</code></td><td>Host NAT Bridge + dnsmasq</td><td>Built-in DHCP + SNAT</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "simple").length}</td></tr>
            <tr><td><code>vlan</code></td><td>802.1Q Trunked Bridge</td><td>Parent Bridge Tag</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "vlan").length}</td></tr>
            <tr><td><code>qinq</code></td><td>802.1ad S-VLAN + 802.1Q C-VLAN</td><td>Double-Tagged Service</td><td>${state.sdn.filter((v) => (v.zone_kind || v.zone) === "qinq").length}</td></tr>
          </tbody></table></div></section>` : ""}
        ${ssub === "vnets" ? `<section class="panel">
          <div class="panel-head"><h2>SDN VNets &amp; Subnets</h2><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div>
          <form id="sdn-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>VNet Name</label><input name="name" required placeholder="vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>Zone Type</label><select name="zone_kind"><option value="vxlan">VXLAN Overlay</option><option value="simple">Simple (Isolated NAT + DHCP)</option><option value="vlan">802.1Q VLAN</option><option value="qinq">QinQ (802.1ad + 802.1Q)</option></select></div>
            <div class="field-group" style="margin:0;"><label>VNI / C-VLAN</label><input name="vni" type="number" min="1" max="16777215" value="100" /></div>
            <div class="field-group" style="margin:0;"><label>S-VLAN (QinQ)</label><input name="s_vlan" type="number" min="0" max="4094" placeholder="opt." /></div>
            <div class="field-group" style="margin:0;"><label>Peers / Parent Bridge</label><input name="peers" placeholder="192.168.1.51 or vmbr0" /></div>
            <div class="field-group" style="margin:0;"><label>Subnet Gateway CIDR</label><input name="cidr" placeholder="10.99.0.1/24" /></div>
            <div class="field-group" style="margin:0;"><label>DHCP Range (Simple)</label><input name="dhcp_range" placeholder="10.99.0.50,10.99.0.200" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="snat" value="1" checked /> SNAT</label>
            <button type="submit" class="btn-primary">Add VNet</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>VNet</th><th>Zone Type</th><th>VNI / Tag</th><th>Peers / Dev</th><th>CIDR / DHCP</th><th>Action</th></tr></thead>
          <tbody>${state.sdn.map((v) => `<tr><td><strong>${esc(v.name)}</strong></td><td><code>${esc(v.zone_kind || v.zone)}</code></td><td><code>${v.zone_kind === "qinq" ? `S:${v.s_vlan}/C:${v.vni}` : v.vni}</code></td><td><code>${esc(v.peers || "-")}</code></td><td><code>${esc(v.cidr || "-")}${v.dhcp_range ? ` (DHCP ${esc(v.dhcp_range)})` : ""}${v.snat ? " [SNAT]" : ""}</code></td><td><button type="button" class="btn-danger btn-xs" data-sdn-del="${esc(v.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No SDN VNets configured.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${ssub === "ipam" ? `<section class="panel">
          <div class="panel-head"><h2>SDN IPAM (Live DHCP Leases &amp; Guest IP Allocations)</h2><button type="button" class="btn-primary btn-sm" id="apply-sdn-btn">Apply SDN</button></div>
          <div class="table-wrap"><table><thead><tr><th>VNet / Bridge</th><th>IP Address</th><th>MAC Address</th><th>Guest</th><th>Source</th></tr></thead>
          <tbody>${(state.sdnIpam || []).map((ip) => `<tr><td><code>${esc(ip.vnet)}</code></td><td><strong><code>${esc(ip.ip)}</code></strong></td><td><code>${esc(ip.mac || "-")}</code></td><td>${esc(ip.guest)}</td><td><span class="tag-pill">${esc(ip.source)}</span></td></tr>`).join("") || `<tr><td colspan="5">No IPAM allocations recorded.</td></tr>`}</tbody></table></div>
        </section>` : ""}`;
    } else if (state.tab === "permissions") {
      const psub = state.permSubTab || "users";
      html = `
        <div class="sub-tabs">
          <button type="button" class="sub-tab ${psub === "users" ? "active" : ""}" data-perm-sub="users">Users (${state.users.length})</button>
          <button type="button" class="sub-tab ${psub === "groups" ? "active" : ""}" data-perm-sub="groups">Groups (${(state.groups || []).length})</button>
          <button type="button" class="sub-tab ${psub === "tokens" ? "active" : ""}" data-perm-sub="tokens">API Tokens (${state.tokens.length})</button>
          <button type="button" class="sub-tab ${psub === "realms" ? "active" : ""}" data-perm-sub="realms">Realms (${state.realms.length + 1})</button>
          <button type="button" class="sub-tab ${psub === "roles" ? "active" : ""}" data-perm-sub="roles">Roles (${(state.roles || []).length})</button>
          <button type="button" class="sub-tab ${psub === "tfa" ? "active" : ""}" data-perm-sub="tfa">Two-Factor (TFA)</button>
          <button type="button" class="sub-tab ${psub === "acls" ? "active" : ""}" data-perm-sub="acls">Permissions / ACLs (${state.acls.length})</button>
          <button type="button" class="sub-tab ${psub === "pools" ? "active" : ""}" data-perm-sub="pools">Pools (${state.rpools.length})</button>
          <button type="button" class="sub-tab ${psub === "audit" ? "active" : ""}" data-perm-sub="audit">2FA &amp; Audit</button>
        </div>
        ${psub === "roles" ? `<section class="panel"><div class="panel-head"><h2>RBAC Roles &amp; Privileges (Proxmox VE Compatible)</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Role</th><th>Privileges</th><th>Description</th></tr></thead>
          <tbody>${(state.roles || []).map((rl) => `<tr><td><strong>${esc(rl.name)}</strong></td><td><code>${esc((rl.privileges || []).join(", "))}</code></td><td>${esc(rl.description || "-")}</td></tr>`).join("") || `<tr><td colspan="3">Loading roles...</td></tr>`}</tbody></table></div></section>` : ""}
        ${psub === "tfa" ? `<section class="panel"><div class="panel-head"><h2>Two-Factor Authentication (TOTP / Authenticator App)</h2></div>
          ${state.lastTotpSecret ? `<div class="notice" style="margin-bottom:10px;">Save 2FA TOTP Base32 Secret now: <code>${esc(state.lastTotpSecret)}</code><br/><span style="font-size:0.75rem;">URI: <code>otpauth://totp/CeroVE:${encodeURIComponent(state.lastTotpUser || "user")}?secret=${encodeURIComponent(state.lastTotpSecret)}&amp;issuer=CeroVE</code></span></div>` : ""}
          <div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th>2FA Status</th><th>Action</th></tr></thead>
          <tbody>${state.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td><code>${esc(u.role)}</code></td><td><span class="status-tag status-${u.totp_enabled ? "running" : "stopped"}">${u.totp_enabled ? "TOTP Enabled" : "Disabled"}</span></td><td><button type="button" class="btn-${u.totp_enabled ? "danger" : "primary"} btn-xs" data-user-tfa="${esc(u.username)}|${u.totp_enabled ? "0" : "1"}">${u.totp_enabled ? "Disable TOTP" : "Enable TOTP"}</button></td></tr>`).join("")}</tbody></table></div></section>` : ""}
        ${psub === "groups" ? `<section class="panel">
          <div class="panel-head"><h2>User Groups (Use <code>@groupname</code> in Object ACLs)</h2></div>
          <form id="group-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Group Name</label><input name="name" required placeholder="devops" /></div>
            <div class="field-group" style="margin:0;flex:1;"><label>Member Usernames (comma)</label><input name="members" required placeholder="ops,alice" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="Operations team" /></div>
            <button type="submit" class="btn-primary">Save Group</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Group</th><th>Members</th><th>Comment</th><th>Action</th></tr></thead>
          <tbody>${(state.groups || []).map((g) => `<tr><td><strong>@${esc(g.name)}</strong></td><td><code>${esc((g.members || []).join(", ") || "-")}</code></td><td>${esc(g.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-group-del="${esc(g.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="4">No user groups created.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "users" ? `<section class="panel">
          <div class="panel-head"><h2>Users (RBAC + Argon2id + 2FA TOTP)</h2></div>
          ${state.lastTotpSecret ? `<div class="pending-box" style="margin-bottom:10px;">Save 2FA TOTP Base32 Secret now (Authenticator App): <code>${esc(state.lastTotpSecret)}</code>${(state.lastRecoveryCodes || []).length ? `<br/>Single-use Recovery Codes: <code>${esc(state.lastRecoveryCodes.join("  "))}</code>` : ""}</div>` : ""}
          <form id="user-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Username</label><input name="username" required placeholder="ops" /></div>
            <div class="field-group" style="margin:0;"><label>Password</label><input name="password" type="password" required minlength="4" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEVMUser">PVEVMUser (Guest Operator)</option><option value="PVEAuditor">PVEAuditor (Read-Only)</option></select></div>
            <div class="field-group" style="margin:0;"><label>2FA TOTP</label><select name="enable_totp"><option value="0" selected>Disabled</option><option value="1">Enable TOTP</option></select></div>
            <button type="submit" class="btn-primary">Add User</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Username</th><th>Role</th><th>Enabled</th><th>2FA</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody>${state.users.map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td><code>${esc(u.role)}</code></td><td>${u.enabled !== false ? "Yes" : "No"}</td><td>${u.totp_enabled ? "TOTP" : "-"}</td><td>${esc(u.comment || "-")}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-user-edit="${esc(u.username)}">Edit / Password</button>${u.username === "root" ? "" : `<button type="button" class="btn-danger btn-xs" data-user-del="${esc(u.username)}">Remove</button>`}</div></td></tr>`).join("")}</tbody></table></div>
        </section>` : ""}
        ${psub === "tokens" ? `<section class="panel">
          <div class="panel-head"><h2>API Tokens</h2></div>
          ${state.lastCreatedToken ? `<div class="pending-box" style="margin-bottom:10px;">Save token secret now (shown once): <code>Authorization: ${esc(state.lastCreatedToken)}</code></div>` : ""}
          <form id="token-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>User</label><select name="user"><option value="root">root</option>${state.users.filter((u) => u.username !== "root").map((u) => `<option value="${esc(u.username)}">${esc(u.username)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Token ID</label><input name="token_name" required placeholder="terraform" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="Administrator">Administrator</option><option value="PVEAdmin" selected>PVEAdmin</option><option value="PVEVMUser">PVEVMUser</option><option value="PVEAuditor">PVEAuditor</option></select></div>
            <div class="field-group" style="margin:0;"><label>Expire Date (opt.)</label><input name="expire_date" type="date" /></div>
            <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="CI/CD or Terraform" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="privsep" value="1" checked /> PrivSep</label>
            <button type="submit" class="btn-primary">Create API Token</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Token ID</th><th>Role</th><th>PrivSep</th><th>Expires</th><th>Comment</th><th>Created</th><th>Action</th></tr></thead>
          <tbody>${state.tokens.map((tk) => `<tr><td><code>${esc(tk.id)}</code></td><td>${esc(tk.role)}</td><td>${tk.privsep !== false ? "Yes" : "Inherit"}</td><td>${tk.expires_at ? formatDateTime(tk.expires_at) : "Never"}</td><td>${esc(tk.comment || "-")}</td><td>${formatDateTime(tk.created_at)}</td><td><button type="button" class="btn-danger btn-xs" data-token-del="${esc(tk.id)}">Revoke</button></td></tr>`).join("") || `<tr><td colspan="7">No API tokens created.</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "realms" ? `<section class="panel">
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
          <tbody><tr><td><strong>pam</strong></td><td><code>local</code></td><td><code>/etc/cero-ve/users.json</code></td><td><code>Argon2id + Linux PAM</code></td><td>Built-in</td></tr>${state.realms.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td><code>${esc(r.kind)}</code></td><td><code>${esc(r.endpoint)}</code></td><td><code>${esc(r.base_dn_or_client)}</code></td><td><button type="button" class="btn-danger btn-xs" data-realm-del="${esc(r.name)}">Remove</button></td></tr>`).join("")}</tbody></table></div>
        </section>` : ""}
        ${psub === "acls" ? `<section class="panel">
          <div class="panel-head"><h2>Object-Level ACLs (Path Permissions)</h2></div>
          <form id="acl-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Object Path</label><input name="path" required placeholder="/vms/100 or /cts/web or /storage/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>User or @Group</label><input name="user" required placeholder="ops or @devops" /></div>
            <div class="field-group" style="margin:0;"><label>Role</label><select name="role"><option value="PVEVMUser">PVEVMUser</option><option value="PVEAdmin">PVEAdmin</option><option value="PVEAuditor">PVEAuditor</option><option value="Administrator">Administrator</option></select></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="propagate" value="1" checked /> Propagate</label>
            <button type="submit" class="btn-primary">Add ACL</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Path</th><th>User</th><th>Role</th><th>Propagate</th><th>Action</th></tr></thead>
          <tbody>${state.acls.map((a) => `<tr><td><code>${esc(a.path)}</code></td><td><strong>${esc(a.user)}</strong></td><td><code>${esc(a.role)}</code></td><td>${a.propagate !== false ? "Yes" : "No"}</td><td><button type="button" class="btn-danger btn-xs" data-acl-del="${a.id}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">No object-level ACLs configured (global user roles apply).</td></tr>`}</tbody></table></div>
        </section>` : ""}
        ${psub === "pools" ? `<section class="panel">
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
        </section>` : ""}
        ${psub === "audit" ? `<section class="panel">
          <div class="panel-head"><h2>Global 2FA Policy &amp; Security Audit Trail</h2></div>
          <form id="sec-policy-form" class="field-row" style="margin-bottom:12px;align-items:center;">
            <label class="check-row"><input type="checkbox" name="enforce_2fa" value="1" ${state.secPolicy?.enforce_2fa ? "checked" : ""} /> Enforce 2FA (TOTP) for all non-root users</label>
            <button type="submit" class="btn-secondary btn-sm">Save Policy</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Result</th><th>Detail</th></tr></thead>
          <tbody>${(state.auditLog || []).slice(0, 40).map((ev) => `<tr><td>${formatTime(ev.ts)}</td><td><strong>${esc(ev.user)}</strong></td><td><code>${esc(ev.action)}</code></td><td><code>${esc(ev.target)}</code></td><td><span class="status-tag status-${ev.ok ? "running" : "stopped"}">${ev.ok ? "ok" : "denied"}</span></td><td>${esc(ev.detail || "-")}</td></tr>`).join("") || `<tr><td colspan="6">No audit events recorded yet.</td></tr>`}</tbody></table></div>
        </section>` : ""}`;
    } else if (state.tab === "acme") {
      const a = state.acme || {};
      const tc = state.tlsCert || {};
      html = `<section class="panel"><div class="panel-head"><h2>ACME / Let's Encrypt Automatic TLS (HTTP-01 &amp; DNS-01 Wildcard)</h2><button type="button" class="btn-primary btn-sm" id="acme-renew-btn">Order / Renew Certificate</button></div>
        <form id="acme-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Domain (FQDN / *.domain)</label><input name="domain" value="${esc(a.domain || "")}" placeholder="pve.example.com" required /></div>
          <div class="field-group" style="margin:0;"><label>Email</label><input name="email" type="email" value="${esc(a.email || "")}" placeholder="admin@example.com" required /></div>
          <div class="field-group" style="margin:0;"><label>Challenge</label><select name="challenge_type"><option value="http-01" ${(a.challenge_type || "http-01") === "http-01" ? "selected" : ""}>HTTP-01 (Standalone)</option><option value="dns-01" ${a.challenge_type === "dns-01" ? "selected" : ""}>DNS-01 (Wildcard / LAN)</option></select></div>
          <div class="field-group" style="margin:0;"><label>DNS Provider (DNS-01)</label><select name="dns_provider"><option value="">None</option><option value="cloudflare" ${a.dns_provider === "cloudflare" ? "selected" : ""}>Cloudflare</option><option value="digitalocean" ${a.dns_provider === "digitalocean" ? "selected" : ""}>DigitalOcean</option><option value="route53" ${a.dns_provider === "route53" ? "selected" : ""}>AWS Route53</option><option value="rfc2136" ${a.dns_provider === "rfc2136" ? "selected" : ""}>RFC2136 (BIND/TSIG)</option></select></div>
          <div class="field-group" style="margin:0;"><label>DNS API Token / Creds</label><input name="dns_api_token" type="password" value="${esc(a.dns_api_token || "")}" placeholder="Optional for HTTP-01" /></div>
          <button type="submit" class="btn-secondary">Save ACME Account</button>
        </form></section>
        <section class="panel"><div class="panel-head"><h2>Active Node TLS Certificate (<code>/etc/cero-ve/tls/cert.pem</code>)</h2><span class="status-tag status-${tc.present ? "running" : "stopped"}">${tc.present ? "Installed" : "Missing"}</span></div>
        <table class="kv-table" style="margin-bottom:12px;"><tbody>
          <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
          <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
          <tr><td>Validity</td><td><code>${esc(tc.not_before || "-")}</code> &rarr; <code>${esc(tc.not_after || "-")}</code></td></tr>
          <tr><td>Subject Alt Names</td><td><code>${esc((tc.san || []).join(", ") || "-")}</code></td></tr>
          <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || "-")}</code></td></tr>
        </tbody></table>
        <form id="cert-upload-form">
          <div class="field-row">
            <div class="field-group"><label>Upload Custom Certificate (PEM)</label><textarea name="cert_pem" rows="4" required placeholder="-----BEGIN CERTIFICATE-----&#10;..."></textarea></div>
            <div class="field-group"><label>Private Key (PEM)</label><textarea name="key_pem" rows="4" required placeholder="-----BEGIN PRIVATE KEY-----&#10;..."></textarea></div>
          </div>
          <button type="submit" class="btn-primary btn-sm">Upload Custom Certificate</button>
        </form></section>`;
    } else if (state.tab === "notifications") {
      const n = state.notifications || {};
      html = `<section class="panel"><div class="panel-head"><h2>Notifications (Webhook / Gotify / SMTP Email)</h2><button type="button" class="btn-secondary btn-sm" id="notif-test-btn">Send Test Alert</button></div>
        <form id="notif-form">
          <div class="field-group"><label>Webhook URL (Slack / Discord / ntfy / Generic JSON)</label><input name="webhook_url" type="url" value="${esc(n.webhook_url || "")}" placeholder="https://hooks.example.com/cero" /></div>
          <div class="field-row">
            <div class="field-group"><label>Gotify Server URL</label><input name="gotify_url" type="url" value="${esc(n.gotify_url || "")}" placeholder="https://gotify.example.com" /></div>
            <div class="field-group"><label>Gotify App Token</label><input name="gotify_token" type="password" value="${esc(n.gotify_token || "")}" placeholder="Gotify token" /></div>
          </div>
          <div class="field-row">
            <div class="field-group"><label>SMTP Host</label><input name="smtp_host" value="${esc(n.smtp_host || "")}" placeholder="smtp.gmail.com" /></div>
            <div class="field-group"><label>SMTP Port</label><input name="smtp_port" type="number" min="1" max="65535" value="${n.smtp_port || 587}" /></div>
            <div class="field-group"><label>SMTP User</label><input name="smtp_user" value="${esc(n.smtp_user || "")}" placeholder="alerts@example.com" /></div>
            <div class="field-group"><label>SMTP Password</label><input name="smtp_pass" type="password" value="${esc(n.smtp_pass || "")}" /></div>
          </div>
          <div class="field-row">
            <div class="field-group"><label>Mail From</label><input name="smtp_from" value="${esc(n.smtp_from || "")}" placeholder="cerove@example.com" /></div>
            <div class="field-group"><label>Mail To (Recipient)</label><input name="smtp_to" value="${esc(n.smtp_to || "")}" placeholder="admin@example.com" /></div>
          </div>
          <label class="check-row"><input type="checkbox" name="notify_on_backup" value="1" ${n.notify_on_backup !== false ? "checked" : ""} /> Notify on scheduled backup events</label><br/>
          <label class="check-row" style="margin-bottom:12px;"><input type="checkbox" name="notify_on_ha" value="1" ${n.notify_on_ha !== false ? "checked" : ""} /> Notify on HA auto-recovery events</label><br/>
          <button type="submit" class="btn-primary">Save Notification Settings</button>
        </form></section>`;
    } else if (state.tab === "metrics") {
      const mc = state.metricConfig || { kind: "disabled", url: "", org: "", bucket: "", token: "", prefix: "cero" };
      html = `<section class="panel"><div class="panel-head"><h2>Metric Server (Prometheus + InfluxDB v2 / Graphite Export)</h2></div>
        <p class="helper-text">Prometheus scrape endpoint on <code>cero-proxy</code>: <code>${esc(window.location.origin)}/metrics</code> <a class="btn-secondary btn-xs" href="/metrics" target="_blank" rel="noopener">Open /metrics</a></p>
        <form id="metric-cfg-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Export Server</label><select name="kind"><option value="disabled" ${mc.kind === "disabled" ? "selected" : ""}>Disabled</option><option value="influxdb" ${mc.kind === "influxdb" ? "selected" : ""}>InfluxDB v2 (HTTP Line Protocol)</option><option value="graphite" ${mc.kind === "graphite" ? "selected" : ""}>Graphite (TCP Plaintext :2003)</option></select></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Endpoint URL / Host:Port</label><input name="url" value="${esc(mc.url || "")}" placeholder="http://192.168.1.50:8086 or metrics.lan:2003" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Org</label><input name="org" value="${esc(mc.org || "")}" placeholder="homelab" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Bucket</label><input name="bucket" value="${esc(mc.bucket || "")}" placeholder="cerove" /></div>
          <div class="field-group" style="margin:0;"><label>Influx Token</label><input name="token" type="password" value="${esc(mc.token || "")}" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Metric Prefix</label><input name="prefix" value="${esc(mc.prefix || "cero")}" placeholder="cero" /></div>
          <button type="submit" class="btn-primary">Save Metric Server</button>
        </form></section>`;
    } else {
      html = `<section class="panel"><div class="panel-head"><h2>Storage Pools (Dir / NFS / SMB / ZFS / LVM-Thin / Ceph RBD / CephFS)</h2></div>
        <form id="pool-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Pool ID</label><input name="id" required placeholder="nas-nfs" /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="dir">Directory</option><option value="nfs">NFS</option><option value="cifs">SMB / CIFS</option><option value="zfs">ZFS Pool (ZVOL)</option><option value="lvmthin">LVM-Thin</option><option value="rbd">Ceph RBD</option><option value="cephfs">CephFS</option></select></div>
          <div class="field-group" style="margin:0;"><label>Target / Export</label><input name="target" required placeholder="192.168.1.10:/export or //ip/share" /></div>
          <div class="field-group" style="margin:0;"><label>Username (SMB opt.)</label><input name="username" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Password (SMB opt.)</label><input name="password" type="password" placeholder="Optional" /></div>
          <div class="field-group" style="margin:0;"><label>Content</label><input name="content" value="images, backups" /></div>
          <button type="submit" class="btn-primary">Add Storage</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Target</th><th>Mountpoint</th><th>Content</th><th>Enabled</th><th>Action</th></tr></thead>
        <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.target)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td><span class="status-tag status-${p.enabled !== false ? "running" : "stopped"}">${p.enabled !== false ? "Yes" : "No"}</span></td><td>${p.id === "local" ? "-" : `<div class="action-row"><button type="button" class="btn-secondary btn-xs" data-pool-edit="${esc(p.id)}">Edit</button><button type="button" class="btn-danger btn-xs" data-pool-del="${esc(p.id)}">Remove</button></div>`}</td></tr>`).join("")}</tbody></table></div>
        ${state.openDrawer === "edit-pool" && state.editingPool ? `<form id="edit-pool-form" class="drawer-form field-row" style="margin-top:10px;align-items:end;"><input type="hidden" name="id" value="${esc(state.editingPool.id)}" /><div class="field-group" style="margin:0;flex:1;"><label>Edit Pool '${esc(state.editingPool.id)}' Content</label><input name="content" value="${esc(state.editingPool.content || "images, backups")}" /></div><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${state.editingPool.enabled !== false ? "checked" : ""} /> Enabled</label><button type="submit" class="btn-primary">Save Pool</button></form>` : ""}</section>
        <section class="panel"><div class="panel-head"><h2>Detected ZFS Pools (zpool list)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Alloc</th><th>Free</th><th>Health</th></tr></thead>
        <tbody>${state.zfsPools.map((z) => `<tr><td><strong>${esc(z.name)}</strong></td><td>${esc(z.size)}</td><td>${esc(z.alloc)}</td><td>${esc(z.free)}</td><td><span class="status-tag status-running">${esc(z.health)}</span> <button type="button" class="btn-secondary btn-xs" data-zfs-scrub="${esc(z.name)}">Scrub</button></td></tr>`).join("") || `<tr><td colspan="5">No ZFS pools detected on host.</td></tr>`}</tbody></table></div>
        <form id="zfs-snap-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>ZFS Dataset</label><input name="dataset" placeholder="rpool/data" required /></div>
          <div class="field-group" style="margin:0;"><label>Snapshot Name</label><input name="name" placeholder="pre-upgrade" required /></div>
          <button type="submit" class="btn-secondary">Take ZFS Snapshot</button>
        </form>
        ${state.zfsSnaps.length ? `<div class="table-wrap" style="margin-top:8px;"><table><thead><tr><th>ZFS Snapshots</th><th>Actions</th></tr></thead><tbody>${state.zfsSnaps.map((s) => `<tr><td><code>${esc(s)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-zfs-snap-act="${esc(s)}|rollback">Rollback</button><button type="button" class="btn-danger btn-xs" data-zfs-snap-act="${esc(s)}|destroy">Destroy</button></div></td></tr>`).join("")}</tbody></table></div>` : ""}
        <form id="zfs-create-form" class="field-row" style="margin-top:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Create ZFS Pool Name</label><input name="name" placeholder="tank" required /></div>
          <div class="field-group" style="margin:0;"><label>RAID Level</label><select name="raid_level"><option value="single">Single</option><option value="mirror">Mirror (RAID1)</option><option value="raidz">RAIDZ1</option><option value="raidz2">RAIDZ2</option><option value="raidz3">RAIDZ3</option></select></div>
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
    heading = `Node '${host}' - ${formatTabTitle(state.tab)}`;
    toolbar.innerHTML = `<button type="button" class="btn-secondary btn-sm" data-open-bulk="1">Bulk Actions</button>
      <button type="button" class="btn-secondary btn-sm" data-node-shell="1">Shell</button>
      <button type="button" class="btn-secondary btn-sm" data-node-power="reboot">Reboot</button>
      <button type="button" class="btn-danger btn-sm" data-node-power="shutdown">Shutdown</button>`;
    if (state.tab === "summary") {
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      const swapPct = t?.swap_total_bytes ? pct(t?.swap_used_bytes, t?.swap_total_bytes) : 0;
      const loads = (t?.load_avg || [0, 0, 0]).map((n) => Number(n || 0).toFixed(2)).join(", ");
      html = `
        <section class="panel">
          <div class="panel-head"><h2>${esc(host)}</h2><span class="status-tag status-running">${t?.kvm_available ? "KVM Enabled" : "QEMU Mode"}</span></div>
          <div class="gauge-grid" style="margin-bottom:12px;">
            ${renderRingGauge("CPU Usage", t?.cpu_usage_pct || 0, `${t?.cpu_cores || 0} Cores · IOwait ${(t?.cpu_iowait_pct || 0).toFixed(1)}%`, "var(--accent)")}
            ${renderRingGauge("RAM Usage", memPct, `${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}`, "var(--indigo)")}
            ${renderRingGauge("HD Space", diskPct, `${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}`, "var(--accent)")}
            ${renderPowerCard(t, host)}
          </div>
          <div class="spec-grid">
            <table class="kv-table"><tbody>
              <tr><td>CPU(s)</td><td>${t?.cpu_cores || 0} x <code>${esc(t?.cpu_model || "x86_64")}</code> (${t?.cpu_sockets || 1} Socket)</td></tr>
              <tr><td>Kernel Version</td><td><code>${esc(t?.kernel || "-")}</code></td></tr>
              <tr><td>Boot Mode</td><td><code>${esc(t?.boot_mode || "BIOS/UEFI")}</code></td></tr>
              <tr><td>Cero VE Version</td><td><code>cero-ve ${esc(state.version || "1.0.0")} (100% Rust)</code></td></tr>
              <tr><td>Uptime &amp; Load</td><td>${formatUptime(t?.uptime_secs)} · Load: <code>${esc(loads)}</code></td></tr>
            </tbody></table>
            <table class="kv-table"><tbody>
              <tr><td>Virtualization</td><td>${t?.kvm_available ? "KVM Hardware Assisted" : "QEMU TCG Software"}</td></tr>
              <tr><td>SWAP Usage</td><td>${t?.swap_total_bytes ? `${swapPct}% (${formatBytes(t?.swap_used_bytes)} / ${formatBytes(t?.swap_total_bytes)})` : "None configured"}</td></tr>
              <tr><td>IO Delay</td><td><code>${(t?.cpu_iowait_pct || 0).toFixed(1)}%</code></td></tr>
              <tr><td>Linux Bridges</td><td><code>${esc((t?.bridges || ["vmbr0"]).join(", "))}</code></td></tr>
              <tr><td>KSM Sharing</td><td>${state.ksm?.available ? `${state.ksm.run ? `<strong>Active</strong> (saved ${formatBytes(state.ksm.saved_bytes)})` : "Disabled"} <button type="button" class="btn-secondary btn-xs" id="toggle-ksm-btn" style="margin-left:6px;">${state.ksm.run ? "Disable KSM" : "Enable KSM"}</button>` : "Unavailable"}</td></tr>
            </tbody></table>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Real-Time Performance (${esc((state.historyRange || "hour").toUpperCase())})</h2>
            <div class="action-row">
              <button type="button" class="${state.historyRange === "hour" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="hour">Live / Hour</button>
              <button type="button" class="${state.historyRange === "day" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="day">Day (24h)</button>
              <button type="button" class="${state.historyRange === "week" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="week">Week (7d)</button>
              <button type="button" class="${state.historyRange === "month" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="month">Month (30d)</button>
              <button type="button" class="${state.historyRange === "year" ? "btn-primary" : "btn-secondary"} btn-xs" data-hist-range="year">Year (365d)</button>
            </div></div>
          <div class="metric-grid">
            ${renderSvgChart("CPU Usage (%)", state.history.map((p) => p.cpu_pct), 100, "var(--accent)", "%")}
            ${renderSvgChart("Server Load (1m)", state.history.map((p) => p.load1 || 0), null, "var(--warn)", "")}
            ${renderSvgChart("IO Delay (%)", state.history.map((p) => p.iowait_pct || 0), 100, "var(--danger)", "%")}
            ${renderSvgChart("Memory Usage (%)", state.history.map((p) => p.mem_pct), 100, "var(--indigo)", "%")}
            ${renderSvgChart("Network RX (KB/s)", state.history.map((p) => p.net_rx_kbs), null, "var(--accent)", " KB/s")}
            ${renderSvgChart("Network TX (KB/s)", state.history.map((p) => p.net_tx_kbs || 0), null, "#8b5cf6", " KB/s")}
            ${state.history.some((p) => p.power_watts != null) ? renderSvgChart("Power Usage (W)", state.history.map((p) => Number(p.power_watts || 0)), null, "var(--warn)", " W") : ""}
          </div>
        </section>
        ${renderNotesPanel()}`;
    } else if (state.tab === "network") {
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Network Interfaces &amp; Linux Bridges</h2>
            <div class="action-row">
              ${state.netPendingDiff ? `<button type="button" class="btn-secondary btn-sm" id="revert-net-btn">Revert Pending</button>` : ""}
              <button type="button" class="btn-primary btn-sm" id="apply-net-btn">Apply Configuration (ifreload)</button>
            </div>
          </div>
          ${state.netPendingDiff ? `<div class="pending-box" style="margin-bottom:12px;"><strong>Pending Network Changes (/etc/network/interfaces.new):</strong><pre style="margin:6px 0 0;font-family:var(--font-mono);font-size:0.75rem;white-space:pre-wrap;max-height:140px;overflow:auto;">${esc(state.netPendingDiff)}</pre></div>` : ""}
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
            <div class="field-group" style="margin:0;"><label>Hash Policy</label><select name="xmit_hash_policy"><option value="layer2+3">layer2+3</option><option value="layer3+4">layer3+4</option><option value="layer2">layer2</option></select></div>
            <div class="field-group" style="margin:0;"><label>LACP Rate</label><select name="lacp_rate"><option value="fast">fast (1s)</option><option value="slow">slow (30s)</option></select></div>
            <button type="submit" class="btn-secondary">Create Bond</button>
          </form>
          <form id="add-vlan-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Linux VLAN</label><input name="name" required placeholder="vmbr0.10" /></div>
            <div class="field-group" style="margin:0;"><label>Raw Device</label><input name="raw_device" placeholder="vmbr0" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="cidr" placeholder="10.10.10.1/24" /></div>
            <button type="submit" class="btn-secondary">Create VLAN</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Active</th><th>Autostart</th><th>Ports / Slaves</th><th>CIDR (IPv4 / IPv6)</th><th>Gateway</th><th>MTU / Comment</th><th>Action</th></tr></thead>
          <tbody>${state.interfaces.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td>${esc(n.kind)}</td><td><span class="status-tag status-${n.state === "UP" ? "running" : "stopped"}">${esc(n.state)}</span></td><td>${n.autostart ? "Yes" : "No"}${n.vlan_aware ? " · VLAN" : ""}</td><td><code>${esc(n.ports || "-")}</code></td><td><code>${esc([...(n.ipv4 || []), ...(n.ipv6 || [])].join(", ") || "-")}</code></td><td><code>${esc(n.gateway || "-")}</code></td><td>${n.mtu || "-"}${n.comment ? ` · ${esc(n.comment)}` : ""}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-net-edit="${esc(n.name)}">Edit</button>${n.name === "vmbr0" ? "" : `<button type="button" class="btn-danger btn-xs" data-net-del="${esc(n.name)}">Remove</button>`}</div></td></tr>`).join("") || `<tr><td colspan="9">No interfaces detected.</td></tr>`}</tbody></table></div>
          ${state.openDrawer === "edit-net" && state.editingNet ? `<form id="edit-net-form" class="drawer-form field-row" style="margin-top:10px;align-items:end;"><input type="hidden" name="name" value="${esc(state.editingNet.name)}" /><div class="field-group" style="margin:0;"><label>Edit ${esc(state.editingNet.name)} IPv4/CIDR</label><input name="cidr" value="${esc((state.editingNet.ipv4 || [])[0] || "")}" placeholder="192.168.100.10/24" /></div><div class="field-group" style="margin:0;"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(state.editingNet.gateway || "")}" /></div><div class="field-group" style="margin:0;"><label>IPv6/CIDR</label><input name="ipv6_cidr" value="${esc((state.editingNet.ipv6 || [])[0] || "")}" placeholder="fd00::10/64" /></div><div class="field-group" style="margin:0;"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(state.editingNet.ipv6_gateway || "")}" placeholder="fd00::1" /></div><div class="field-group" style="margin:0;"><label>Bridge Ports</label><input name="ports" value="${esc(state.editingNet.ports || "")}" /></div><div class="field-group" style="margin:0;"><label>MTU</label><input name="mtu" type="number" min="576" max="65536" value="${state.editingNet.mtu || 1500}" style="width:86px;" /></div><div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" value="${esc(state.editingNet.comment || "")}" /></div><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${state.editingNet.dhcp ? "checked" : ""} /> DHCP</label><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="autostart" value="1" ${state.editingNet.autostart !== false ? "checked" : ""} /> Autostart</label><label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="vlan_aware" value="1" ${state.editingNet.vlan_aware ? "checked" : ""} /> VLAN Aware</label><button type="submit" class="btn-primary">Stage Changes</button></form>` : ""}
        </section>`;
    } else if (state.tab === "shell") {
      html = renderShellPane("host");
    } else if (state.tab === "options") {
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' Options</h2><button type="button" class="btn-secondary btn-xs" data-toggle-drawer="host-sys-edit">Edit DNS / Hosts / Timezone</button></div>
        ${state.openDrawer === "host-sys-edit" ? `<form id="host-sys-form" class="drawer-form">
          <div class="field-group"><label>Timezone (e.g. Asia/Jakarta, UTC)</label><input name="timezone" placeholder="Asia/Jakarta" /></div>
          <div class="field-row">
            <div class="field-group"><label>DNS (/etc/resolv.conf)</label><textarea name="dns" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.dns || "")}</textarea></div>
            <div class="field-group"><label>Hosts (/etc/hosts)</label><textarea name="hosts" rows="4" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;">${esc(state.sysInfo?.hosts || "")}</textarea></div>
          </div>
          <button type="submit" class="btn-primary">Save Host Settings</button>
        </form>` : ""}
        <div class="table-wrap"><table class="kv-table"><tbody>
          <tr><td>System Time / Timezone</td><td><code>${esc(state.sysInfo?.time || "-")}</code></td></tr>
          <tr><td>Kernel Samepage Merging (KSM)</td><td>${state.ksm?.available ? `${state.ksm.run ? `<strong>Active</strong> (saved ${formatBytes(state.ksm.saved_bytes)})` : "Disabled"} <button type="button" class="btn-secondary btn-xs" id="toggle-ksm-btn" style="margin-left:6px;">${state.ksm.run ? "Disable KSM" : "Enable KSM"}</button>` : "Unavailable"}</td></tr>
          <tr><td>Datacenter Default Console</td><td><code>${esc(state.dcOptions?.console || "novnc")}</code> (configure in Datacenter &rarr; Options)</td></tr>
          <tr><td>DNS Resolvers</td><td><code>${esc((state.sysInfo?.dns || "-").replace(/\s+/g, " ").trim())}</code></td></tr>
        </tbody></table></div></section>`;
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
    } else if (state.tab === "certificates") {
      const tc = state.tlsCert || {};
      html = `<section class="panel"><div class="panel-head"><h2>Node TLS Certificates</h2></div>
        <table class="kv-table" style="margin-bottom:12px;"><tbody>
          <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
          <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
          <tr><td>Valid Until</td><td><code>${esc(tc.not_after || "-")}</code></td></tr>
          <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || tc.fingerprint || "-")}</code></td></tr>
        </tbody></table>
        <form id="node-cert-upload-form">
          <div class="field-row">
            <div class="field-group"><label>Certificate Chain (PEM)</label><textarea name="cert_pem" rows="4" required style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="-----BEGIN CERTIFICATE-----"></textarea></div>
            <div class="field-group"><label>Private Key (PEM)</label><textarea name="key_pem" rows="4" required style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="-----BEGIN PRIVATE KEY-----"></textarea></div>
          </div>
          <button type="submit" class="btn-primary">Upload Custom Certificate</button>
        </form></section>`;
    } else if (state.tab === "firewall") {
      const fopt = state.fwOptions || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", log_level: "nolog" };
      const nodeRules = state.firewall.filter((r) => r.scope === "node");
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' Firewall (nftables)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply to nftables</button></div>
        <form id="fw-options-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${fopt.enabled !== false ? "checked" : ""} /> Firewall Enabled</label>
          <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${fopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${fopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${fopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${fopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Log Level</label><select name="log_level">${["nolog","info","warning","err","debug"].map((lv) => `<option value="${lv}" ${(fopt.log_level || "nolog") === lv ? "selected" : ""}>${lv}</option>`).join("")}</select></div>
          <button type="submit" class="btn-secondary btn-sm">Save Host Policy</button>
        </form>
        ${renderFwRuleForm("node", "any, lan_net, +mgmt", "btn-primary")}
        <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
        <tbody>${renderFwRuleRows(nodeRules, "No node-specific firewall rules yet.")}</tbody></table></div>
        <div style="margin-top:12px;"><div class="metric-label"><span>Firewall Log (journalctl)</span></div><div class="shell-box" data-scroll-key="node-fwlog" style="height:160px;">${esc((state.fwLog || []).slice(0, 20).join("\n") || "No kernel firewall drop logs recorded.")}</div></div></section>`;
    } else if (state.tab === "replication") {
      html = `<section class="panel"><div class="panel-head"><h2>Node '${esc(host)}' ZFS Replication Jobs</h2></div>
        <form id="rep-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required placeholder="rpool/data" /></div>
          <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
          <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required placeholder="rpool/replica" /></div>
          <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
          <button type="submit" class="btn-primary">Add Job</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${state.replications.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs configured.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "syslog") {
      html = `<section class="panel"><div class="panel-head"><h2>System Log (journalctl)</h2><button type="button" class="btn-secondary btn-sm" id="refresh-syslog-btn">Refresh</button></div>
        <div class="shell-box" data-scroll-key="node-syslog" style="height:420px;">${esc((state.syslog || []).join("\n") || "Click Refresh to load journalctl entries.")}</div></section>`;
    } else if (state.tab === "updates") {
      html = `<section class="panel"><div class="panel-head"><h2>APT Package Updates</h2>
        <div class="action-row">${state.upgrading ? `<span class="status-tag status-running">Upgrading in background...</span>` : ""}<button type="button" class="btn-secondary btn-sm" id="refresh-apt-btn">Refresh (apt-get update)</button><button type="button" class="btn-primary btn-sm" id="upgrade-apt-btn" ${state.upgrading ? "disabled" : ""}>${state.upgrading ? "Upgrading..." : "Upgrade All"}</button></div></div>
        <p class="helper-text">Cero VE Repository: <code>deb [trusted=yes] https://cerosphere.github.io/CeroVE/apt ./</code> + Debian 13 <code>trixie-security</code> (No-Subscription, Free Forever)</p>
        <div class="table-wrap"><table><thead><tr><th>Upgradable Packages (${state.updates.length})</th></tr></thead>
        <tbody>${state.updates.map((u) => `<tr><td><code>${esc(u)}</code></td></tr>`).join("") || `<tr><td>System is up to date.</td></tr>`}</tbody></table></div>
        ${state.upgrading || state.upgradeLog.length ? `<div style="margin-top:12px;"><div class="metric-label"><span>Live Upgrade Log (systemd-run)</span><span>${state.upgrading ? "Running" : "Last Run"}</span></div><div class="shell-box" data-scroll-key="node-upgrade-log" data-auto-follow="1" style="height:200px;">${esc(state.upgradeLog.join("\n") || "Starting apt-get upgrade...")}</div></div>` : ""}</section>
        <section class="panel"><div class="panel-head"><h2>APT Repositories (<code>/etc/apt/sources.list*</code>)</h2>
          <div class="action-row">
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-security">+ Security (DEB822)</button>
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-updates">+ Updates (DEB822)</button>
            <button type="button" class="btn-secondary btn-xs" data-apt-preset="debian-backports">+ Backports (DEB822)</button>
          </div></div>
          <form id="apt-repo-form" class="field-row" style="margin-bottom:10px;align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>APT Line (deb ...)</label><input name="line" required placeholder="deb http://deb.debian.org/debian trixie main contrib non-free-firmware" /></div>
            <div class="field-group" style="margin:0;"><label>List File Name</label><input name="filename" placeholder="cero-custom" /></div>
            <button type="submit" class="btn-secondary">Add Repository</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Enabled</th><th>Type</th><th>URI</th><th>Suites</th><th>Components</th><th>File</th><th>Toggle</th></tr></thead>
          <tbody>${(state.aptRepos || []).map((r) => `<tr><td><span class="status-tag status-${r.enabled ? "running" : "stopped"}">${r.enabled ? "Enabled" : "Disabled"}</span></td><td><code>${esc(r.kind)}</code>${String(r.file || "").endsWith(".sources") ? ` <span class="tag-pill">DEB822</span>` : ""}</td><td><code>${esc(r.uri)}</code></td><td><code>${esc(r.suites)}</code></td><td><code>${esc(r.components)}</code></td><td><code>${esc(r.file)}</code></td><td><button type="button" class="btn-secondary btn-xs" data-repo-toggle="${r.index}|${esc(r.file)}|${r.enabled ? "0" : "1"}">${r.enabled ? "Disable" : "Enable"}</button></td></tr>`).join("") || `<tr><td colspan="7">No APT repositories found.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "tasks") {
      html = `<section class="panel"><div class="panel-head"><h2>Node Task History (Click row to inspect UPID log)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>UPID / Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${state.tasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><code>${esc(tk.target || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="5">No tasks recorded yet.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "ceph") {
      const c = state.ceph || { installed: false, health: "UNKNOWN", summary: "Loading Ceph status..." };
      html = `<section class="panel"><div class="panel-head"><h2>Ceph Distributed Storage (MON / MGR / OSD / RBD / CephFS)</h2>
        <div class="action-row"><span class="status-tag status-${c.health === "HEALTH_OK" ? "running" : "stopped"}">${esc(c.health)}</span>${c.installed ? `<button type="button" class="btn-secondary btn-sm" id="ceph-boot-btn">Bootstrap MON + MGR</button><button type="button" class="btn-secondary btn-sm" id="ceph-join-btn">Join / Sync Cluster</button>` : `<button type="button" class="btn-primary btn-sm" id="ceph-install-btn">Install Ceph</button>`}</div></div>
        <div class="shell-box" data-scroll-key="node-ceph" style="height:180px;">${esc(c.summary)}</div>
        ${c.installed ? `<form id="ceph-osd-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create OSD on Block Device</label><input name="device" required placeholder="/dev/sdb" /></div><button type="submit" class="btn-primary">Create OSD</button></form>
        <form id="ceph-pool-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create RBD Pool</label><input name="name" required placeholder="ceph-vm" /></div><div class="field-group" style="margin:0;"><label>PG Num</label><input name="pg_num" type="number" min="8" max="512" value="32" /></div><button type="submit" class="btn-secondary">Create Pool</button></form>
        <form id="ceph-fs-form" class="field-row" style="margin-top:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Create CephFS (MDS + Shared Storage)</label><input name="name" required placeholder="cephfs" /></div><button type="submit" class="btn-secondary">Create CephFS</button></form>
        <div class="table-wrap" style="margin-top:10px;"><table><thead><tr><th>Pool ID</th><th>Pool Name</th><th>Action</th></tr></thead><tbody>${(state.cephPools || []).map((p) => `<tr><td>${esc(p.id)}</td><td><strong>${esc(p.name)}</strong></td><td><button type="button" class="btn-danger btn-xs" data-ceph-pool-del="${esc(p.name)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="3">No Ceph pools yet.</td></tr>`}</tbody></table></div>
        <div class="table-wrap" style="margin-top:10px;"><table><thead><tr><th>OSD</th><th>Name</th><th>Status</th><th>Device Class</th><th>Weight</th></tr></thead><tbody>${(state.cephOsds || []).map((o) => `<tr><td>${esc(o.id ?? "-")}</td><td><strong>${esc(o.name || "-")}</strong></td><td><span class="status-tag status-${o.status === "up" ? "running" : "stopped"}">${esc(o.status || "-")}</span></td><td><code>${esc(o.device_class || "-")}</code></td><td>${esc(o.crush_weight ?? "-")}</td></tr>`).join("") || `<tr><td colspan="5">No Ceph OSDs reported.</td></tr>`}</tbody></table></div>` : ""}
        </section>`;
    } else if (state.tab === "pci") {
      html = `<section class="panel"><div class="panel-head"><h2>Host PCIe / GPU Devices (VFIO Passthrough)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>BDF Address</th><th>Device</th></tr></thead>
        <tbody>${state.pciDevices.map((d) => `<tr><td><code>${esc(d.bdf)}</code></td><td>${esc(d.description)}</td></tr>`).join("") || `<tr><td colspan="2">No PCI devices reported (lspci).</td></tr>`}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>PVE 9 Hardware Resource Mappings (PCI / USB)</h2></div>
        <form id="mapping-form" class="field-row" style="margin-bottom:10px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Mapping ID</label><input name="id" required placeholder="gpu-rtx" /></div>
          <div class="field-group" style="margin:0;"><label>Kind</label><select name="kind"><option value="pci">PCI / GPU</option><option value="usb">USB Device</option></select></div>
          <div class="field-group" style="margin:0;"><label>Device ID (BDF or vid:pid)</label><input name="device_id" required placeholder="0000:01:00.0 or 046d:c52b" /></div>
          <div class="field-group" style="margin:0;"><label>Comment</label><input name="comment" placeholder="GPU passthrough" /></div>
          <button type="submit" class="btn-primary">Save Mapping</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Kind</th><th>Device</th><th>Node</th><th>Comment</th><th>Action</th></tr></thead>
        <tbody>${(state.mappings || []).map((m) => `<tr><td><strong>${esc(m.id)}</strong></td><td><code>${esc(m.kind)}</code></td><td><code>${esc(m.device_id)}</code></td><td><code>${esc(m.node || host)}</code></td><td>${esc(m.comment || "-")}</td><td><button type="button" class="btn-danger btn-xs" data-mapping-del="${esc(m.id)}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No resource mappings defined.</td></tr>`}</tbody></table></div></section>`;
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
                   ${d.mountpoint === "-" && d.kind === "disk" ? `<button type="button" class="btn-secondary btn-xs" data-disk-gpt="${esc(d.path)}">Init GPT</button><button type="button" class="btn-danger btn-xs" data-disk-wipe="${esc(d.path)}">Wipe</button>` : ""}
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
      heading = `VM ${vm.id} (${vm.name}) - ${formatTabTitle(state.tab)}`;
      const isRunning = vm.status === "running";
      const isPaused = vm.status === "paused";
      const isHibernated = vm.status === "hibernated";
      toolbar.innerHTML = (isRunning || isPaused)
        ? `<span class="btn-split">
             <button type="button" class="btn-primary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
             <details class="btn-menu">
               <summary class="btn-primary btn-sm btn-menu-caret" aria-label="Console options">▾</summary>
               <div class="btn-menu-pop">
                 <button type="button" class="ctx-menu-item" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">noVNC</button>
                 <button type="button" class="ctx-menu-item" data-vm-serial="${vm.id}">xterm.js (Serial0)</button>
                 <button type="button" class="ctx-menu-item" data-popout-vnc="${vm.id}">Pop-out noVNC</button>
               </div>
             </details>
           </span>
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="vm|${vm.id}">Tags</button>
           ${isPaused ? `<button type="button" class="btn-primary btn-sm" data-vm-act="resume" data-vm-id="${vm.id}">Resume</button>` : `<button type="button" class="btn-secondary btn-sm" data-vm-act="pause" data-vm-id="${vm.id}">Pause</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-act="reset" data-vm-id="${vm.id}">Reset</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-act="hibernate" data-vm-id="${vm.id}">Hibernate</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
        : `${vm.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${vm.id}">${isHibernated ? "Resume" : "Start"}</button>`}
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="vm|${vm.id}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-clone="${vm.id}">Clone</button>
           ${vm.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-vm-tpl="${vm.id}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
           ${vm.protection ? `<span class="tag-pill" title="Protected against removal">${ico("lock", "ico-sm")} Protected</span>` : `<button type="button" class="btn-danger btn-sm" data-vm-del="${vm.id}">Remove</button>`}`;

      if (state.tab === "summary") {
        const vmStore = vm.storage || "local";
        const running = vm.status === "running" || vm.status === "paused";
        const vh = state.vmHistory[vm.id] || { cpu: [0], mem: [0], net: [0], io: [0], cpuPct: 0 };
        const vcpuCount = (vm.sockets || 1) * vm.cores;
        const cpuPct = vm.status === "running" ? (vh.cpuPct || 0) : 0;
        const memUsedB = running ? (vm.mem_used_bytes || 0) : 0;
        const memPct = running ? Math.min(100, pct(memUsedB, vm.memory_mb * 1024 * 1024)) : 0;
        const diskTotalB = (vm.disk_gb || 1) * 1073741824;
        const diskUsedB = vm.disk_used_bytes || 0;
        const diskPct = Math.min(100, pct(diskUsedB, diskTotalB));
        const haEntry = (state.ha || []).find((h) => Number(h.vmid) === Number(vm.id));
        const haLabel = haEntry ? `${haEntry.desired_state} (enabled)` : "none";
        html = `<div class="spec-grid" style="margin-bottom:12px;">
          <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${esc(vm.status)}">${esc(vm.status[0].toUpperCase() + vm.status.slice(1))}</span></div>
            <table class="kv-table"><tbody>
              <tr><td>Status</td><td><strong>${esc(vm.status)}</strong></td></tr>
              <tr><td>HA State</td><td>${esc(haLabel)}</td></tr>
              <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
              <tr><td>Uptime</td><td>${running ? formatUptime(vm.uptime_secs || 0) : "-"}</td></tr>
              <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${vcpuCount} CPU(s) (<code>${esc(vm.cpu_type)}</code>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
              <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of <strong>${vm.memory_mb} MiB</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
              <tr><td>Bootdisk size</td><td>${diskPct}% (${formatBytes(diskUsedB)} of <strong>${vm.disk_gb} GiB</strong>) · <code>${esc(vmStore)}:${esc(vm.disk_bus)}0</code><div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div></td></tr>
              <tr><td>Network</td><td>${vm.net_mode === "none" ? `<span class="muted">None (No NIC)</span>` : vm.net_mode === "nat" ? `<code>NAT (User-mode)</code> · <code>${esc(vm.nic_model || "virtio")}</code>` : `<code>${esc(vm.bridge)}</code>${vm.vlan ? ` (VLAN ${vm.vlan})` : ""}`} · VNC <code>${vm.vnc_port}</code></td></tr>
              <tr><td>IPs (Guest Agent)</td><td><code>${esc((vm.guest_ips || []).join(", ") || (vm.agent ? "Waiting for qemu-guest-agent..." : "Agent disabled"))}</code></td></tr>
              <tr><td>Security / Features</td><td>${vm.tpm2 ? "TPM 2.0" : "No TPM"} · ${vm.secure_boot ? "Secure Boot" : "Standard EFI/BIOS"} · ${vm.agent ? "QGA On" : "QGA Off"}${vm.protection ? " · Protected" : ""}</td></tr>
            </tbody></table>
            ${running && vm.agent !== false ? `<div class="action-row" style="margin-top:8px;"><span class="muted" style="font-size:0.76rem;">QGA:</span><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|ping">Ping</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fsfreeze">FS-Freeze</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fsthaw">FS-Thaw</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|fstrim">FS-Trim</button><button type="button" class="btn-secondary btn-xs" data-vm-qga="${vm.id}|reboot">QGA Reboot</button></div>` : ""}
          </section>
          ${renderNotesPanel()}
        </div>
        <section class="panel"><div class="panel-head"><h2>Performance Graphs</h2><span class="helper-text" style="margin:0;">Real-time per-VM telemetry (/proc/${vm.pid || "-"} &amp; tap${vm.id}i*)</span></div>
          <div class="spec-grid">
            ${renderSvgChart("CPU usage (%)", vh.cpu.length > 1 ? vh.cpu : [cpuPct, cpuPct], 100, "#007368", "%")}
            ${renderSvgChart("Memory usage (%)", vh.mem.length > 1 ? vh.mem : [memPct, memPct], 100, "#2563eb", "%")}
            ${renderSvgChart("Disk IO (KB/s)", vh.io.length > 1 ? vh.io : [0, 0], 0, "#7c3aed", " KB/s")}
            ${renderSvgChart("Network traffic (KB/s)", running && vh.net.length > 1 ? vh.net : [0, 0], 0, "#d97706", " KB/s")}
          </div>
        </section>`;
      } else if (state.tab === "console") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Console (noVNC / Serial0 xterm.js)</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-inline-vnc="${vm.id}">Connect noVNC</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-serial="${vm.id}">Serial0 (xterm.js)</button>
            <select id="inline-vnc-keys" aria-label="Send Keys" style="min-height:28px;padding:0 6px;width:auto;">
              <option value="">Send Keys...</option>
              <option value="alt-tab">Alt+Tab</option>
              <option value="ctrl-alt-f1">Ctrl+Alt+F1</option>
              <option value="ctrl-alt-f2">Ctrl+Alt+F2</option>
              <option value="ctrl-alt-bs">Ctrl+Alt+Backspace</option>
              <option value="printscreen">PrintScreen</option>
            </select>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-cad">Ctrl+Alt+Del</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-clip">Clipboard</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-scale">Scale</button>
            <button type="button" class="btn-secondary btn-sm" id="inline-vnc-fs">Fullscreen</button>
            <button type="button" class="btn-secondary btn-sm" data-popout-vnc="${vm.id}">Pop-out Window</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Pop-out Modal</button>
          </div></div>
          ${state.shellTarget === `serial:${vm.id}` ? renderShellPane(`serial:${vm.id}`) : `<div id="inline-vnc-screen" class="vnc-screen" style="height:460px;"></div>`}
          <p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">${vm.status === "running" ? `Ready on VNC port ${vm.vnc_port} &amp; Serial0 socket. Click 'Connect noVNC' or 'Serial0 (xterm.js)'.` : `Start VM ${vm.id} first to open console.`}</p></section>`;
      } else if (state.tab === "monitor") {
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} QEMU Monitor (HMP / QMP)</h2></div>
          <div class="shell-box" data-scroll-key="vm-monitor" style="height:260px;margin-bottom:10px;">${esc(state.monitorLog || "Type a QEMU monitor command below (e.g. info status, info block, info network, info balloon, sendkey ctrl-alt-delete)")}</div>
          <form id="vm-monitor-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>Monitor Command</label><input name="command" required placeholder="info status" /></div>
            <button type="submit" class="btn-primary">Execute</button>
          </form></section>`;
      } else if (state.tab === "options") {
        const cpuOpts = ["host","x86-64-v2-AES","x86-64-v2","x86-64-v3","x86-64-v4","kvm64","qemu64","max","EPYC","EPYC-Rome","EPYC-Milan","Skylake-Client","Cascadelake-Server","SapphireRapids"];
        if (vm.cpu_type && !cpuOpts.includes(vm.cpu_type)) cpuOpts.unshift(vm.cpu_type);
        html = `<section class="panel"><div class="panel-head"><h2>VM Options</h2>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-opt">Edit</button></div>
          ${state.openDrawer === "vm-opt" ? `<form id="vm-options-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Name</label><input name="name" value="${esc(vm.name)}" required /></div>
            <div class="field-group" style="margin:0;"><label>OS Type</label><select name="os_type"><option value="linux" ${(vm.os_type || "linux") === "linux" ? "selected" : ""}>Linux</option><option value="windows" ${vm.os_type === "windows" ? "selected" : ""}>Windows (Hyper-V)</option><option value="other" ${vm.os_type === "other" ? "selected" : ""}>Other</option></select></div>
            <div class="field-group" style="margin:0;"><label>CPU Type</label><select name="cpu_type">${cpuOpts.map((c) => `<option value="${esc(c)}" ${vm.cpu_type === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Boot Order</label><select name="boot_order"><option value="dc" ${(vm.boot_order || "dc") === "dc" ? "selected" : ""}>CD-ROM, Disk (dc)</option><option value="cd" ${vm.boot_order === "cd" ? "selected" : ""}>Disk, CD-ROM (cd)</option><option value="c" ${vm.boot_order === "c" ? "selected" : ""}>Disk only (c)</option><option value="nc" ${vm.boot_order === "nc" ? "selected" : ""}>Network PXE, Disk (nc)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Display</label><select name="display"><option value="std" ${(vm.display || "std") === "std" ? "selected" : ""}>Standard VGA</option><option value="virtio" ${vm.display === "virtio" ? "selected" : ""}>VirtIO-GPU</option><option value="qxl" ${vm.display === "qxl" ? "selected" : ""}>QXL / SPICE</option><option value="serial0" ${vm.display === "serial0" ? "selected" : ""}>Serial Terminal</option></select></div>
            <div class="field-group" style="margin:0;"><label>Use tablet</label><select name="tablet"><option value="1" ${vm.tablet !== false ? "selected" : ""}>Yes</option><option value="0" ${vm.tablet === false ? "selected" : ""}>No</option></select></div>
            <div class="field-group" style="margin:0;"><label>RTC localtime</label><select name="localtime"><option value="0" ${!vm.localtime ? "selected" : ""}>No (UTC)</option><option value="1" ${vm.localtime ? "selected" : ""}>Yes (Local)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Guest Agent</label><select name="agent"><option value="1" ${vm.agent !== false ? "selected" : ""}>Enabled</option><option value="0" ${vm.agent === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>VirtIO RNG</label><select name="rng"><option value="1" ${vm.rng !== false ? "selected" : ""}>Enabled (/dev/urandom)</option><option value="0" ${vm.rng === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>Secure Boot</label><select name="secure_boot"><option value="0" ${!vm.secure_boot ? "selected" : ""}>No</option><option value="1" ${vm.secure_boot ? "selected" : ""}>Yes (Pre-Enroll Keys)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Protection</label><select name="protection"><option value="0" ${!vm.protection ? "selected" : ""}>No</option><option value="1" ${vm.protection ? "selected" : ""}>Yes (Prevent Remove)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${vm.onboot ? "selected" : ""}>Yes</option><option value="0" ${!vm.onboot ? "selected" : ""}>No</option></select></div>
            <div class="field-group" style="margin:0;"><label>Start Order</label><input name="startup_order" type="number" min="0" value="${vm.startup_order || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>Delay (s)</label><input name="startup_delay" type="number" min="0" value="${vm.startup_delay || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>Hookscript (snippet)</label><input name="hookscript" value="${esc(vm.hookscript || "")}" placeholder="local:vm-hook.sh" /></div>
            <div class="field-group" style="margin:0;"><label>Tags (comma)</label><input name="tags" value="${esc((vm.tags || []).join(","))}" placeholder="prod,linux" /></div>
            <button type="submit" class="btn-primary">Save</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr><td>Name</td><td><strong>${esc(vm.name)}</strong></td></tr>
            <tr><td>OS Type</td><td><code>${esc(vm.os_type || "linux")}</code></td></tr>
            <tr><td>Protection</td><td>${vm.protection ? "Yes (Locked)" : "No"}</td></tr>
            <tr><td>Start at boot</td><td>${vm.onboot ? "Yes" : "No"}</td></tr>
            <tr><td>Start/Shutdown order</td><td><code>order=${vm.startup_order || "any"},up=${vm.startup_delay || 0}s</code></td></tr>
            <tr><td>Hookscript</td><td><code>${esc(vm.hookscript || "-")}</code></td></tr>
            <tr><td>Tags</td><td>${(vm.tags && vm.tags.length) ? renderTagPills(vm.tags) : "-"}</td></tr>
            <tr><td>Boot Order</td><td><code>${esc(vm.boot_order || "dc")}</code></td></tr>
            <tr><td>Use tablet / RTC localtime</td><td>Tablet: ${vm.tablet !== false ? "Yes" : "No"} · RTC: ${vm.localtime || vm.os_type === "windows" ? "Localtime" : "UTC"}</td></tr>
            <tr><td>Display</td><td><code>${esc(vm.display || "std")}</code></td></tr>
            <tr><td>CPU Type</td><td><code>${esc(vm.cpu_type)}</code></td></tr>
            <tr><td>Machine / BIOS</td><td><code>${esc(vm.machine)} / ${esc(vm.bios)}${vm.secure_boot ? " (Secure Boot)" : ""}</code></td></tr>
            <tr><td>QEMU Guest Agent / TPM / RNG</td><td>${vm.agent !== false ? "QGA On" : "QGA Off"} · ${vm.tpm2 ? "TPM 2.0 On" : "TPM Off"} · ${vm.rng !== false ? "VirtIO RNG (/dev/urandom)" : "RNG Off"}</td></tr>
            <tr><td>Template</td><td>${vm.is_template ? "Yes (Read-Only)" : "No"}</td></tr>
          </tbody></table></div></section>`;
      } else if (state.tab === "hardware") {
        const bridges = t?.bridges || ["vmbr0"];
        const poolsList = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
        html = `<section class="panel"><div class="panel-head"><h2>Hardware</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-toggle-drawer="vm-hw">Edit</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-cdrom">CD/DVD ISO (Live)</button>
            ${vm.status === "running" ? `<button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-hotplug">Live Hotplug</button>` : ""}
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-disk">Add Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-nic">Add NIC</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-resize">Resize Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-move">Move Disk</button>
            <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="vm-import">Import Disk</button>
          </div></div>
          ${state.openDrawer === "vm-nic" ? `<form id="add-vm-nic-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Model</label><select name="model"><option value="virtio">VirtIO</option><option value="e1000">Intel E1000</option><option value="vmxnet3">vmxnet3</option><option value="rtl8139">RTL8139</option></select></div>
            <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="1" max="4094" placeholder="none" /></div>
            <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac" placeholder="auto" /></div>
            <div class="field-group" style="margin:0;"><label>Rate (MB/s)</label><input name="rate" type="number" min="0" value="0" /></div>
            <button type="submit" class="btn-primary">Attach NIC</button>
          </form>` : ""}
          ${state.openDrawer === "vm-cdrom" ? `<form id="vm-cdrom-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;flex:1;"><label>CD/DVD ISO Image (${vm.status === "running" ? "live QMP swap/eject" : "offline"})</label><select name="iso"><option value="">(Eject / Empty Drive)</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)} (${formatBytes(i.size_bytes)})</option>`).join("")}</select></div>
            <button type="submit" class="btn-primary">Apply CD/DVD</button>
          </form>` : ""}
          ${state.openDrawer === "vm-hw" ? `<form id="edit-vm-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Sockets</label><input name="sockets" type="number" min="1" max="4" value="${vm.sockets || 1}" /></div>
            <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>CPU Type</label><select name="cpu_type">${["host","x86-64-v2-AES","x86-64-v2","x86-64-v3","x86-64-v4","kvm64","qemu64","max","EPYC","EPYC-Rome","EPYC-Milan","Skylake-Client","Cascadelake-Server","SapphireRapids"].map((c) => `<option value="${c}" ${vm.cpu_type === c ? "selected" : ""}>${c}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>CPU Limit (0=unlim)</label><input name="cpu_limit" type="number" min="0" max="128" step="0.5" value="${vm.cpu_limit || 0}" style="width:90px;" /></div>
            <div class="field-group" style="margin:0;"><label>CPU Units</label><input name="cpu_units" type="number" min="8" max="10000" value="${vm.cpu_units || 1024}" style="width:90px;" /></div>
            <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>Balloon Min (MiB)</label><input name="balloon_min_mb" type="number" min="0" step="128" value="${vm.balloon_min_mb || 0}" /></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="numa" value="1" ${vm.numa ? "checked" : ""} /> NUMA</label>
            <div class="field-group" style="margin:0;"><label>BIOS</label><select name="bios"><option value="seabios" ${vm.bios === "seabios" ? "selected" : ""}>SeaBIOS</option><option value="ovmf" ${vm.bios === "ovmf" ? "selected" : ""}>OVMF (UEFI)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Network Mode (net0)</label><select name="net_mode"><option value="bridge" ${(vm.net_mode || "bridge") === "bridge" ? "selected" : ""}>Bridge (LAN)</option><option value="nat" ${vm.net_mode === "nat" ? "selected" : ""}>NAT (User-mode)</option><option value="none" ${vm.net_mode === "none" ? "selected" : ""}>None (No NIC)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Bridge (net0)</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${vm.bridge === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>net0 NIC Model</label><select name="nic_model">${["virtio","e1000","vmxnet3","rtl8139"].map((m) => `<option value="${m}" ${(vm.nic_model || "virtio") === m ? "selected" : ""}>${m}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>net0 VLAN (0=none)</label><input name="vlan" type="number" min="0" max="4094" value="${vm.vlan || 0}" style="width:86px;" /></div>
            <div class="field-group" style="margin:0;"><label>net0 Rate (MB/s)</label><input name="net0_rate_mbps" type="number" min="0" value="${vm.net0_rate_mbps || 0}" style="width:86px;" /></div>
            <div class="field-group" style="margin:0;"><label>net0 MAC</label><input name="mac_addr" value="${esc(vm.mac_addr || "")}" placeholder="auto" /></div>
            <div class="field-group" style="margin:0;"><label>CD/DVD (ISO)</label><select name="iso"><option value="">None</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Extra NICs (comma)</label><input name="extra_nics" value="${esc((vm.extra_nics || []).join(","))}" placeholder="vmbr1,vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>PCIe BDF (comma)</label><input id="vm-pci-input" name="pci_devices" value="${esc((vm.pci_devices || []).join(","))}" placeholder="0000:01:00.0" /></div>
            ${(state.mappings || []).some((m) => m.kind === "pci") ? `<div class="field-group" style="margin:0;"><label>PCI Mapping Add</label><select id="vm-pci-map-pick"><option value="">+ Add Mapped PCI...</option>${(state.mappings || []).filter((m) => m.kind === "pci").map((m) => `<option value="${esc(m.device_id)}">${esc(m.id)} (${esc(m.device_id)})</option>`).join("")}</select></div>` : ""}
            <div class="field-group" style="margin:0;"><label>USB Passthrough (vid:pid)</label><input id="vm-usb-input" name="usb_devices" value="${esc((vm.usb_devices || []).join(","))}" placeholder="046d:c52b" /></div>
            ${(state.mappings || []).some((m) => m.kind === "usb") ? `<div class="field-group" style="margin:0;"><label>USB Mapping Add</label><select id="vm-usb-map-pick"><option value="">+ Add Mapped USB...</option>${(state.mappings || []).filter((m) => m.kind === "usb").map((m) => `<option value="${esc(m.device_id)}">${esc(m.id)} (${esc(m.device_id)})</option>`).join("")}</select></div>` : ""}
            ${state.usbDevices.length ? `<div class="field-group" style="margin:0;"><label>Host USB Add</label><select id="vm-usb-pick"><option value="">+ Add Host USB...</option>${state.usbDevices.map((u) => `<option value="${esc(u.vid_pid)}">${esc(u.vid_pid)} ${esc(u.description)}</option>`).join("")}</select></div>` : ""}
            <div class="field-group" style="margin:0;"><label>VirtIO-FS Host Paths</label><input name="virtiofs_shares" value="${esc((vm.virtiofs_shares || []).join(","))}" placeholder="/mnt/cero-disks/naspool" /></div>
            <div class="field-group" style="margin:0;"><label>Disk TRIM/Discard</label><select name="discard"><option value="1" ${vm.discard !== false ? "selected" : ""}>Enabled (unmap)</option><option value="0" ${vm.discard === false ? "selected" : ""}>Disabled</option></select></div>
            <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="${vm.io_mbps || 0}" /></div>
            <div class="field-group" style="margin:0;"><label>IOPS Limit (0=unlim)</label><input name="io_iops" type="number" min="0" value="${vm.io_iops || 0}" /></div>
            <button type="submit" class="btn-primary">Apply</button>
          </form>` : ""}
          ${state.openDrawer === "vm-hotplug" ? `<form id="vm-hotplug-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Live RAM (MiB Balloon)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>Live vCPU Cores</label><input name="cores" type="number" min="${vm.cores}" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>Hotplug Disk (+GiB, opt.)</label><input name="disk_gb" type="number" min="1" placeholder="leave blank" /></div>
            <div class="field-group" style="margin:0;"><label>Hotplug NIC Bridge (opt.)</label><select name="nic_bridge"><option value="">None</option>${bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>NIC VLAN (opt.)</label><input name="nic_vlan" type="number" min="1" max="4094" placeholder="none" /></div>
            <button type="submit" class="btn-primary">Apply Live (No Reboot)</button>
          </form>` : ""}
          ${state.openDrawer === "vm-move" ? `<form id="move-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Disk</label><select name="disk_idx"><option value="0">0: Boot Disk (${vm.disk_gb}G on ${esc(vm.storage || "local")})</option>${(vm.extra_disks || []).map((sz, i) => { const em = (vm.extra_disk_meta || [])[i] || {}; return `<option value="${i + 1}">${i + 1}: Extra Disk (${sz}G on ${esc(em.storage || vm.storage || "local")})</option>`; }).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Target Storage Pool</label><select name="storage">${state.pools.map((p) => `<option value="${esc(p.id)}" ${(vm.storage || "local") === p.id ? "selected" : ""}>${esc(p.id)} (${esc(p.kind)})</option>`).join("")}</select></div>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="delete_source" value="1" checked /> Delete source</label>
            <button type="submit" class="btn-primary">${vm.status === "running" ? "Live Move Disk (QMP)" : "Move Disk"}</button>
          </form>` : ""}
          ${state.openDrawer === "vm-disk" ? `<form id="add-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Storage Pool</label><select name="storage">${poolsList.map((p) => `<option value="${esc(p.id)}" ${(vm.storage || "local") === p.id ? "selected" : ""}>${esc(p.id)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Bus / Device</label><select name="bus"><option value="scsi">VirtIO SCSI</option><option value="virtio" selected>VirtIO Block</option><option value="sata">SATA / IDE</option></select></div>
            <div class="field-group" style="margin:0;"><label>Extra Disk Size (GiB)</label><input name="size_gb" type="number" min="1" value="20" /></div>
            <button type="submit" class="btn-primary">Attach Disk</button>
          </form>` : ""}
          ${state.openDrawer === "vm-resize" ? `<form id="resize-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Target Disk</label><select name="disk_idx"><option value="0">0: Boot Disk (${vm.disk_gb}G)</option>${(vm.extra_disks || []).map((sz, i) => `<option value="${i + 1}">${i + 1}: Extra Disk (${sz}G)</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Increment (+GiB)</label><input name="size_gb" type="number" min="1" value="10" /></div>
            <button type="submit" class="btn-primary">Resize</button>
          </form>` : ""}
          ${state.openDrawer === "vm-import" ? `<form id="import-disk-form" class="drawer-form field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source Disk Path (.vmdk / .vdi / .vhdx / .raw / .img)</label><input name="source_path" required placeholder="/mnt/cero-disks/nas/vm.vmdk" /></div>
            <button type="submit" class="btn-primary">Convert &amp; Attach</button>
          </form>` : ""}
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr data-hw-row="mem" class="${state.selectedHwRow === "mem" ? "hw-row-selected" : ""}"><td>Memory</td><td><strong>${vm.memory_mb} MiB</strong>${vm.balloon_min_mb ? ` (balloon min ${vm.balloon_min_mb} MiB)` : ""}${vm.numa ? " · NUMA" : ""}</td></tr>
            <tr data-hw-row="cpu" class="${state.selectedHwRow === "cpu" ? "hw-row-selected" : ""}"><td>Processors</td><td>${(vm.sockets || 1) * vm.cores} (${vm.sockets || 1} sockets, ${vm.cores} cores) [<code>${esc(vm.cpu_type)}</code>]${vm.cpu_limit ? ` · limit=${vm.cpu_limit}` : ""}</td></tr>
            <tr data-hw-row="bios" class="${state.selectedHwRow === "bios" ? "hw-row-selected" : ""}"><td>BIOS / Machine</td><td>${vm.bios === "ovmf" ? `OVMF (UEFI${vm.secure_boot ? " + Secure Boot" : ""})` : "Default (SeaBIOS)"} · <code>${esc(vm.machine)}</code></td></tr>
            <tr data-hw-row="iso" class="${state.selectedHwRow === "iso" ? "hw-row-selected" : ""}"><td>CD/DVD Drive (ide2)</td><td><code>${esc(vm.iso || "none")}</code></td></tr>
            ${vm.cloudinit ? `<tr data-hw-row="ci"><td>Cloud-Init Drive (ide0)</td><td><code>${esc(vm.storage || "local")}:vm-${vm.id}-cloudinit.iso</code> (user=${esc(vm.cloudinit.user || "ubuntu")}) <button type="button" class="btn-danger btn-xs" data-vm-rm-ci="${vm.id}">Remove</button></td></tr>` : ""}
            <tr data-hw-row="disk0" class="${state.selectedHwRow === "disk0" ? "hw-row-selected" : ""}"><td>Hard Disk (${esc(vm.disk_bus)}0)</td><td><code>${esc(vm.volume_uri || `${vm.storage || "local"}:vm-${vm.id}.qcow2`)},size=${vm.disk_gb}G${vm.disk_cache ? `,cache=${esc(vm.disk_cache)}` : ""}${vm.iothread ? ",iothread=1" : ""}${vm.discard !== false ? ",discard=on" : ""}${vm.io_mbps ? `,mbps=${vm.io_mbps}` : ""}</code></td></tr>
            ${(vm.extra_disks || []).map((sz, i) => { const em = (vm.extra_disk_meta || [])[i] || {}; const est = em.storage || vm.storage || "local"; const ebus = em.bus || "virtio"; return `<tr data-hw-row="disk${i + 1}" class="${state.selectedHwRow === `disk${i + 1}` ? "hw-row-selected" : ""}"><td>Hard Disk (${esc(ebus)}${i + 1})</td><td><code>${esc(est)}:vm-${vm.id}-disk-${i + 1}.qcow2,size=${sz}G</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-disk="${i}">Detach</button></td></tr>`; }).join("")}
            <tr data-hw-row="net0" class="${state.selectedHwRow === "net0" ? "hw-row-selected" : ""}"><td>Network Device (net0)</td><td><code>${vm.net_mode === "none" ? "none (No NIC)" : vm.net_mode === "nat" ? `${esc(vm.nic_model || "virtio")}=${esc(vm.mac_addr || "auto")},mode=nat (user)` : `${esc(vm.nic_model || "virtio")}=${esc(vm.mac_addr || "auto")},bridge=${esc(vm.bridge)}${vm.vlan ? `,tag=${vm.vlan}` : ""}${vm.net0_rate_mbps ? `,rate=${vm.net0_rate_mbps}` : ""}`}</code></td></tr>
            ${(vm.extra_nics || []).map((spec, i) => `<tr data-hw-row="net${i + 1}"><td>Network Device (net${i + 1})</td><td><code>${esc(spec.includes("=") ? spec : `${vm.nic_model || "virtio"},bridge=${spec}`)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-nic="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.pci_devices || []).map((bdf, i) => `<tr data-hw-row="pci${i}"><td>PCI Device (hostpci${i})</td><td><code>vfio-pci,host=${esc(bdf)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-pci="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.usb_devices || []).map((usb, i) => `<tr data-hw-row="usb${i}"><td>USB Device (usb${i})</td><td><code>usb-host,${esc(usb)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-usb="${i}">Detach</button></td></tr>`).join("")}
            ${(vm.virtiofs_shares || []).map((fs, i) => `<tr data-hw-row="fs${i}"><td>VirtIO-FS (share${i})</td><td><code>${esc(fs)}</code> <button type="button" class="btn-danger btn-xs" data-vm-rm-fs="${i}">Detach</button></td></tr>`).join("")}
            <tr data-hw-row="rng0"><td>VirtIO RNG (rng0)</td><td><code>${vm.rng !== false ? "/dev/urandom,max_bytes=1024,period=1000" : "Disabled"}</code></td></tr>
          </tbody></table></div>
          ${vm.pending && Object.keys(vm.pending).length ? `<div class="pending-box"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;"><strong>Pending Hardware Changes (applied on next Cold Stop -> Start):</strong><div class="action-row"><button type="button" class="btn-secondary btn-xs" id="revert-vm-pending-btn">Revert Pending</button><button type="button" class="btn-secondary btn-xs" id="clear-vm-pending-btn">Acknowledge / Clear</button></div></div><div style="margin-top:4px;font-family:var(--font-mono);">${Object.entries(vm.pending).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(" | ")}</div></div>` : ""}
          </section>`;
      } else if (state.tab === "cloudinit") {
        const ci = vm.cloudinit || {};
        html = `<section class="panel"><div class="panel-head"><h2>Cloud-Init Configuration (NoCloud ISO)</h2><button type="button" class="btn-secondary btn-sm" id="dump-ci-btn">Dump Config</button></div>
          <form id="cloudinit-form">
            <div class="field-row">
              <div class="field-group"><label>User</label><input name="user" value="${esc(ci.user || "ubuntu")}" placeholder="ubuntu" /></div>
              <div class="field-group"><label>Password</label><input name="password" type="password" value="${esc(ci.password || "")}" placeholder="Optional" /></div>
            </div>
            <div class="field-row">
              <div class="field-group"><label>IPv4 / CIDR</label><input name="ip_cidr" value="${esc(ci.ip_cidr || "")}" placeholder="192.168.1.50/24 (blank = DHCP)" /></div>
              <div class="field-group"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(ci.gateway || "")}" placeholder="192.168.1.1" /></div>
              <div class="field-group"><label>DNS Servers</label><input name="dns" value="${esc(ci.dns || "")}" placeholder="1.1.1.1, 8.8.8.8" /></div>
            </div>
            <div class="field-row">
              <div class="field-group"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ci.ipv6_cidr || "")}" placeholder="fd00::50/64" /></div>
              <div class="field-group"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(ci.ipv6_gateway || "")}" placeholder="fd00::1" /></div>
              <div class="field-group"><label>DNS Search Domain</label><input name="searchdomain" value="${esc(ci.searchdomain || "")}" placeholder="corp.local" /></div>
            </div>
            <div class="field-row">
              <div class="field-group" style="flex:1;"><label>SSH Public Key</label><input name="ssh_key" value="${esc(ci.ssh_key || "")}" placeholder="ssh-ed25519 AAAA..." /></div>
              <div class="field-group"><label>Custom Snippet (cicustom)</label><input name="cicustom" value="${esc(ci.cicustom || "")}" placeholder="local:snippets/user-data.yml" /></div>
              <label class="check-row" style="align-self:end;margin-bottom:10px;"><input type="checkbox" name="ciupgrade" value="1" ${ci.ciupgrade ? "checked" : ""} /> Upgrade Packages</label>
            </div>
            <div class="field-group"><label>Custom User-Data YAML Snippet (opt.)</label><textarea name="custom_user_data" rows="3" style="width:100%;font-family:var(--font-mono);font-size:0.78rem;" placeholder="packages:&#10;  - qemu-guest-agent">${esc(ci.custom_user_data || "")}</textarea></div>
            <button type="submit" class="btn-primary">Regenerate &amp; Reload Cloud-Init</button>
          </form></section>`;
      } else if (state.tab === "tasks") {
        const vmTasks = state.tasks.filter((tk) => tk.target === `vm-${vm.id}` || tk.target === String(vm.id) || (tk.output || tk.message || "").includes(`VM ${vm.id}`));
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Task History (Click row to inspect UPID log)</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
            ${vmTasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for VM ${vm.id}.</td></tr>`}
          </tbody></table></div></section>`;
      } else if (state.tab === "firewall") {
        const fwScope = `vm:${vm.id}`;
        const tapIf = `tap${vm.id}i*`;
        const vmRules = state.firewall.filter((r) => r.scope === fwScope);
        const gopt = state.guestFwOptions[fwScope] || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", dhcp: true, macfilter: true };
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} Firewall (nftables · <code>${esc(tapIf)}</code>)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
          <form id="guest-fw-opts-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
            <input type="hidden" name="scope" value="${fwScope}" />
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${gopt.enabled !== false ? "checked" : ""} /> Firewall</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${gopt.dhcp !== false ? "checked" : ""} /> DHCP</label>
            <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="macfilter" value="1" ${gopt.macfilter !== false ? "checked" : ""} /> MAC Filter</label>
            <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${gopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${gopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
            <button type="submit" class="btn-secondary btn-sm">Save VM Options</button>
          </form>
          ${renderFwRuleForm(fwScope, "10.0.2.50, alias, or +ipset", "btn-secondary")}
          <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
          <tbody>${renderFwRuleRows(vmRules, "No VM-specific firewall rules yet.")}</tbody></table></div></section>`;
      } else if (state.tab === "snapshots") {
        html = `<section class="panel"><div class="panel-head"><h2>Snapshot Hierarchy Tree</h2>
          <form id="snap-form" class="action-row">
            <input name="name" required placeholder="Snapshot name" style="min-height:30px;padding:0 8px;width:auto;" />
            <input name="description" placeholder="Description (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
            <label class="check-row"><input type="checkbox" name="include_ram" value="1" checked /> Include RAM</label>
            <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
          </form></div>
          <div class="table-wrap"><table><thead><tr><th>Snapshot Tree</th><th>RAM</th><th>Date</th><th>Description</th><th>Actions</th></tr></thead>
          <tbody>
            ${state.snapshots.map((s, idx) => `<tr><td style="padding-left:${12 + idx * 18}px;">${idx > 0 ? "|- " : ""}<strong>${esc(s.tag)}</strong></td><td>${s.include_ram ? "Yes" : "Disk only"}</td><td>${esc(s.date)}</td><td>${esc(s.description || "-")}</td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-snap-rb="${esc(s.tag)}">Rollback</button><button type="button" class="btn-danger btn-xs" data-snap-del="${esc(s.tag)}">Remove</button></div></td></tr>`).join("")}
            <tr><td style="padding-left:${12 + state.snapshots.length * 18}px;">${state.snapshots.length ? "|- " : ""}<span class="status-tag status-running">NOW (You are here!)</span></td><td>-</td><td>current</td><td>Running/current state</td><td>-</td></tr>
          </tbody></table></div></section>`;
      } else if (state.tab === "replication") {
        const guestReps = (state.replications || []).filter((r) => String(r.dataset || "").includes(String(vm.id)));
        html = `<section class="panel"><div class="panel-head"><h2>VM ${vm.id} ZFS Replication Jobs</h2></div>
          <form id="rep-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required value="rpool/data/vm-${vm.id}-disk-0" /></div>
            <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
            <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required value="rpool/replica/vm-${vm.id}-disk-0" /></div>
            <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
            <button type="submit" class="btn-primary">Add Job</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${guestReps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs for VM ${vm.id}.</td></tr>`}</tbody></table></div></section>`;
      } else if (state.tab === "permissions") {
        html = renderObjectAclSection(`/vms/${vm.id}`, `VM ${vm.id} Permissions`);
      } else {
        const bakPools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
        const curSt = state.vmBakStorage || "local";
        const vmBakList = state.backups.filter((b) => b.name.startsWith(`vzdump-qemu-${vm.id}-`) || b.name.includes(`vm-${vm.id}-`));
        html = `<section class="panel"><div class="panel-head"><h2>VM Backups (Live QMP Fleecing / Suspend / Stop)</h2>
          <div class="action-row">
            <select id="vm-bak-storage" style="min-height:30px;padding:0 8px;width:auto;">${bakPools.map((p) => `<option value="${esc(p.id)}" ${p.id === curSt ? "selected" : ""}>Storage: ${esc(p.id)}</option>`).join("")}</select>
            <select id="vm-bak-mode" style="min-height:30px;padding:0 8px;width:auto;"><option value="snapshot">Mode: Snapshot (Live QMP drive-backup)</option><option value="suspend">Mode: Suspend</option><option value="stop">Mode: Stop</option></select>
            <button type="button" class="btn-primary btn-sm" data-vm-backup="${vm.id}">Backup Now</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Actions</th></tr></thead>
          <tbody>${vmBakList.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download?storage=${encodeURIComponent(curSt)}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button></div></td></tr>`).join("") || `<tr><td colspan="4">No backups for VM ${vm.id} on '${esc(curSt)}'.</td></tr>`}</tbody></table></div></section>`;
      }
    }
  } else if (state.scopeType === "ct") {
    const ct = state.containers.find((c) => c.name === state.scopeId);
    heading = `CT ${ct?.ctid || 100} (${state.scopeId}) - ${formatTabTitle(state.tab)}`;
    if (ct) {
      toolbar.innerHTML = ct.state === "running"
        ? `<button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           <button type="button" class="btn-secondary btn-sm" data-popout-shell="lxc:${esc(ct.name)}">Pop-out Console</button>
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="ct|${esc(ct.name)}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-act="reboot" data-ct-name="${esc(ct.name)}">Reboot</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(ct.name)}">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="kill" data-ct-name="${esc(ct.name)}">Stop</button>`
        : `${ct.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>`}
           <button type="button" class="btn-secondary btn-sm" data-edit-tags="ct|${esc(ct.name)}">Tags</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-clone="${esc(ct.name)}">Clone</button>
           <button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(ct.name)}">Migrate</button>
           ${ct.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-ct-tpl="${esc(ct.name)}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" id="open-ct-console-btn">Console</button>
           ${ct.protection ? `<span class="tag-pill" title="Protected against removal">${ico("lock", "ico-sm")} Protected</span>` : `<button type="button" class="btn-danger btn-sm" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`}`;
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
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-move-vol">Move Volume</button>
        </div></div>
        ${state.openDrawer === "ct-res" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="128" step="128" value="${memMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Swap (MiB)</label><input name="swap_mb" type="number" min="0" step="128" value="${swapMax}" /></div>
          <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="64" value="${cores}" /></div>
          <div class="field-group" style="margin:0;"><label>CPU Limit (0=unlim)</label><input name="cpu_limit" type="number" min="0" max="64" step="0.5" value="${ct?.cpu_limit || 0}" style="width:90px;" /></div>
          <div class="field-group" style="margin:0;"><label>CPU Units</label><input name="cpu_units" type="number" min="8" max="10000" value="${ct?.cpu_units || 1024}" style="width:90px;" /></div>
          <div class="field-group" style="margin:0;"><label>IO Limit (MB/s, 0=unlim)</label><input name="io_mbps" type="number" min="0" value="${ct?.io_mbps || 0}" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        ${state.openDrawer === "ct-mp" ? `<form id="ct-vol-mp-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Allocated Volume Pool</label><select name="storage">${(state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Size (GiB)</label><input name="size_gb" type="number" min="1" max="4096" value="10" required /></div>
          <div class="field-group" style="margin:0;"><label>CT Path</label><input name="mp_path" value="mnt/data" required placeholder="mnt/data" /></div>
          <button type="submit" class="btn-primary">Create Volume MP</button>
        </form>
        <form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          ${state.editingCtMpIdx !== null ? `<input type="hidden" name="replace_mount_idx" value="${state.editingCtMpIdx}" />` : ""}
          <div class="field-group" style="margin:0;"><label>${state.editingCtMpIdx !== null ? `Replace Bind Mount mp${state.editingCtMpIdx}` : "Bind Mount"} (host:ct_path)</label><input id="ct-mp-input" name="add_mount" placeholder="/mnt/cero-disks/naspool:mnt/nas" /></div>
          <div class="field-group" style="margin:0;"><label>Device Passthrough</label><input name="add_device" placeholder="/dev/dri (iGPU)" /></div>
          <button type="submit" class="btn-secondary">${state.editingCtMpIdx !== null ? "Update Mount" : "Attach Bind/Dev"}</button>
        </form>` : ""}
        ${state.openDrawer === "ct-move-vol" ? `<form id="ct-move-vol-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Volume</label><select name="volume"><option value="rootfs">rootfs (${ct?.disk_gb || "?"} GiB)</option>${(ct?.mp_volumes || []).map((r) => { const [id, , mp, gb] = r.split("|"); return `<option value="${esc(id)}">${esc(id)}: /${esc(mp)} (${gb} GiB)</option>`; }).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Target Storage Pool (stop CT first)</label><select name="storage">${(state.pools.length ? state.pools : [{ id: "local" }]).map((p) => `<option value="${esc(p.id)}">${esc(p.id)}${p.kind ? ` (${esc(p.kind)})` : ""}</option>`).join("")}</select></div>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="delete_source" value="1" checked /> Delete source</label>
          <button type="submit" class="btn-primary">Move Volume</button>
        </form>` : ""}
        ${state.openDrawer === "ct-resize" ? `<form id="ct-resize-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Volume</label><select name="volume"><option value="rootfs">rootfs (${ct?.disk_gb || "?"} GiB)</option>${(ct?.mp_volumes || []).map((r) => { const [id, , mp, gb] = r.split("|"); return `<option value="${esc(id)}">${esc(id)}: /${esc(mp)} (${gb} GiB)</option>`; }).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>Mode</label><select name="mode" ${state.ctResizing ? "disabled" : ""}><option value="set">Set Exact Size (GiB)</option><option value="add">Add Increment (+GiB)</option></select></div>
          <div class="field-group" style="margin:0;"><label>${(ct?.rootfs_path || "").endsWith(".raw") ? `Size (GiB; grow online, shrink requires CT stopped · current ${ct?.disk_gb || "?"} GiB)` : "Target Disk Size (GiB; stop CT to auto-convert dir -> .raw)"}</label><input name="size_gb" type="number" min="1" max="4096" value="${(ct?.rootfs_path || "").endsWith(".raw") ? (ct?.disk_gb || 20) : 20}" ${state.ctResizing ? "disabled" : ""} /></div>
          <button type="submit" class="btn-primary" id="ct-resize-submit-btn" ${state.ctResizing ? "disabled" : ""}>${state.ctResizing ? "Resizing..." : "Resize"}</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Resource</th><th>Value</th></tr></thead><tbody>
          <tr data-hw-row="ct-mem" class="${state.selectedHwRow === "ct-mem" ? "hw-row-selected" : ""}"><td>Memory</td><td><strong>${memMax} MiB</strong></td></tr>
          <tr data-hw-row="ct-swap" class="${state.selectedHwRow === "ct-swap" ? "hw-row-selected" : ""}"><td>Swap</td><td>${swapMax} MiB</td></tr>
          <tr data-hw-row="ct-cores" class="${state.selectedHwRow === "ct-cores" ? "hw-row-selected" : ""}"><td>Cores</td><td><strong>${cores}</strong>${ct?.cpu_limit ? ` (limit=${ct.cpu_limit})` : ""} · units=${ct?.cpu_units || 1024}</td></tr>
          <tr data-hw-row="ct-rootfs" class="${state.selectedHwRow === "ct-rootfs" ? "hw-row-selected" : ""}"><td>Root Disk</td><td><code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>${ct?.disk_gb ? ` (${ct.disk_gb} GiB)` : ""}</td></tr>
          ${(ct?.mp_volumes || []).map((r) => { const [id, volPath, mp, gb, st] = r.split("|"); return `<tr data-hw-row="ct-mpvol-${esc(id)}" class="${state.selectedHwRow === `ct-mpvol-${id}` ? "hw-row-selected" : ""}"><td>Volume (${esc(id)})</td><td><code>/${esc(mp || "")}</code> &larr; <code>${esc(volPath || "")}</code> (${esc(gb || "?")} GiB${st ? ` on ${esc(st)}` : ""})</td></tr>`; }).join("")}
          ${(ct?.mounts || []).map((m, i) => `<tr data-hw-row="ct-mp${i}" class="${state.selectedHwRow === `ct-mp${i}` ? "hw-row-selected" : ""}"><td>Bind Mount (mp${i})</td><td><code>${esc(m)}</code> <button type="button" class="btn-secondary btn-xs" data-ct-edit-mp="${i}">Edit</button> <button type="button" class="btn-danger btn-xs" data-ct-rm-mp="${i}">Detach</button></td></tr>`).join("")}
          ${(ct?.devices || []).map((d, i) => `<tr data-hw-row="ct-dev${i}" class="${state.selectedHwRow === `ct-dev${i}` ? "hw-row-selected" : ""}"><td>Device Passthrough (dev${i})</td><td><code>${esc(d)}</code> <button type="button" class="btn-danger btn-xs" data-ct-rm-dev="${i}">Detach</button></td></tr>`).join("")}
        </tbody></table></div></section>`;
    } else if (state.tab === "network") {
      const bridges = t?.bridges || ["vmbr0"];
      const extraRows = (ct?.extra_nics || []).map((spec) => {
        const [nid, iface, br, ip4, gw4, vl, mac, ip6, gw6, rate] = spec.split("|");
        const idxNum = Number(String(nid || "").replace("net", ""));
        const ipTxt = `${ip4 || "DHCP"}${gw4 ? ` gw ${gw4}` : ""}${ip6 ? ` · ${ip6}` : ""}${gw6 ? ` gw6 ${gw6}` : ""}`;
        const rateTxt = Number(rate || 0) > 0 ? `${rate} MB/s` : "unlimited";
        return `<tr data-hw-row="ct-net${idxNum}" class="${state.selectedHwRow === `ct-net${idxNum}` ? "hw-row-selected" : ""}"><td><code>${esc(nid)}</code></td><td><code>${esc(iface)}</code></td><td><code>${esc(br)}${vl ? ` (VLAN ${esc(vl)})` : ""}</code></td><td><code>${esc(mac || "auto")}</code></td><td><code>${esc(ipTxt)}</code></td><td><code>${esc(rateTxt)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ct-edit-nic="${idxNum}">Edit</button><button type="button" class="btn-danger btn-xs" data-ct-rm-nic="${idxNum}">Remove</button></div></td></tr>`;
      }).join("");
      html = `<section class="panel"><div class="panel-head"><h2>Container Network</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-net">Edit net0</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-add-nic">Add Network (netN)</button>
        </div></div>
        ${state.openDrawer === "ct-add-nic" ? (() => {
          const editRow = state.editingCtNicIdx !== null ? (ct?.extra_nics || []).find((s) => Number(String(s.split("|")[0] || "").replace("net", "")) === state.editingCtNicIdx) : null;
          const ec = editRow ? editRow.split("|") : [];
          return `<form id="ct-add-nic-form" class="drawer-form field-row" style="align-items:end;">
          ${state.editingCtNicIdx !== null ? `<input type="hidden" name="replace_nic_idx" value="${state.editingCtNicIdx}" />` : ""}
          <div class="field-group" style="margin:0;"><label>${state.editingCtNicIdx !== null ? `Edit net${state.editingCtNicIdx} Bridge` : "Bridge"}</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${(ec[2] || "vmbr0") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>IPv4 / CIDR</label><input name="ip_cidr" value="${esc(ec[3] || "")}" placeholder="10.10.0.10/24 (opt.)" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway</label><input name="gateway" value="${esc(ec[4] || "")}" placeholder="10.10.0.1" /></div>
          <div class="field-group" style="margin:0;"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ec[7] || "")}" placeholder="fd00::10/64" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway IPv6</label><input name="ipv6_gateway" value="${esc(ec[8] || "")}" placeholder="fd00::1" /></div>
          <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="1" max="4094" value="${esc(ec[5] || "")}" placeholder="none" /></div>
          <div class="field-group" style="margin:0;"><label>Rate (MB/s)</label><input name="rate_mbps" type="number" min="0" value="${Number(ec[9] || 0)}" style="width:82px;" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac_addr" value="${esc(ec[6] || "")}" placeholder="auto" /></div>
          <button type="submit" class="btn-primary">${state.editingCtNicIdx !== null ? "Save NIC" : "Add NIC"}</button>
        </form>`;
        })() : ""}
        ${state.openDrawer === "ct-net" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Network Mode</label><select name="net_mode"><option value="bridge" ${(ct?.net_mode || "bridge") === "bridge" ? "selected" : ""}>Bridge (LAN)</option><option value="nat" ${ct?.net_mode === "nat" ? "selected" : ""}>NAT (ceronat0)</option><option value="none" ${ct?.net_mode === "none" ? "selected" : ""}>None (No NIC)</option></select></div>
          <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${(ct?.bridge || "vmbr0") === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
          <div class="field-group" style="margin:0;"><label>IPv4 / CIDR (blank = DHCP)</label><input name="ip_cidr" value="${esc(ct?.config_ipv4 || (ct?.ipv4 && ct.ipv4 !== "-" ? ct.ipv4 : ""))}" placeholder="192.168.100.50/24" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway (IPv4)</label><input name="gateway" value="${esc(ct?.gw4 || "")}" placeholder="192.168.100.1" /></div>
          <div class="field-group" style="margin:0;"><label>IPv6 / CIDR (opt.)</label><input name="ipv6_cidr" value="${esc(ct?.config_ipv6 || (ct?.ipv6 && ct.ipv6 !== "-" ? ct.ipv6 : ""))}" placeholder="fd00::50/64" /></div>
          <div class="field-group" style="margin:0;"><label>Gateway (IPv6)</label><input name="ipv6_gateway" value="${esc(ct?.gw6 || "")}" placeholder="fd00::1" /></div>
          <div class="field-group" style="margin:0;"><label>VLAN Tag</label><input name="vlan" type="number" min="0" max="4094" value="${ct?.vlan || ""}" placeholder="none" /></div>
          <div class="field-group" style="margin:0;"><label>MAC Address</label><input name="mac_addr" value="${esc(ct?.mac_addr || "")}" placeholder="auto" /></div>
          <div class="field-group" style="margin:0;"><label>Rate Limit (MB/s)</label><input name="rate_mbps" type="number" min="0" value="${ct?.rate_mbps || 0}" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Bridge / VLAN</th><th>MAC</th><th>IPv4 / IPv6</th><th>Rate</th><th>State / Action</th></tr></thead><tbody>
          <tr data-hw-row="ct-net0" class="${state.selectedHwRow === "ct-net0" ? "hw-row-selected" : ""}"><td><code>net0</code></td><td><code>${ct?.net_mode === "none" ? "-" : "eth0"}</code></td><td><code>${ct?.net_mode === "none" ? "none (No NIC)" : ct?.net_mode === "nat" ? "NAT (ceronat0)" : `${esc(ct?.bridge || "vmbr0")}${ct?.vlan ? ` (VLAN ${ct.vlan})` : ""}`}</code></td><td><code>${ct?.net_mode === "none" ? "-" : esc(ct?.mac_addr || "auto")}</code></td><td><code>${ct?.net_mode === "none" ? "-" : `${esc(ct?.ipv4 || "DHCP")}${ct?.gw4 ? ` gw ${esc(ct.gw4)}` : ""}${ct?.ipv6 && ct.ipv6 !== "-" ? ` · ${esc(ct.ipv6)}` : ""}${ct?.gw6 ? ` gw6 ${esc(ct.gw6)}` : ""}`}</code></td><td><code>${ct?.net_mode === "none" ? "-" : (ct?.rate_mbps ? `${ct.rate_mbps} MB/s` : "unlimited")}</code></td><td><span class="status-tag status-${ct?.state === "running" && ct?.net_mode !== "none" ? "running" : "stopped"}">${ct?.net_mode === "none" ? "disabled" : (ct?.state === "running" ? "up" : "down")}</span></td></tr>
          ${extraRows}
        </tbody></table></div></section>`;
    } else if (state.tab === "dns") {
      html = `<section class="panel"><div class="panel-head"><h2>DNS &amp; Hostname Settings</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-dns">Edit</button></div>
        ${state.openDrawer === "ct-dns" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Hostname</label><input name="hostname" value="${esc(ct?.hostname || ct?.name || state.scopeId)}" required /></div>
          <div class="field-group" style="margin:0;"><label>DNS Search Domain</label><input name="searchdomain" value="${esc(ct?.searchdomain || "")}" placeholder="home.arpa" /></div>
          <div class="field-group" style="margin:0;"><label>DNS Servers (comma-separated)</label><input name="dns" value="${esc(ct?.dns === "use host settings" ? "" : (ct?.dns || ""))}" placeholder="1.1.1.1, 8.8.8.8" /></div>
          <button type="submit" class="btn-primary">Save</button>
        </form>` : ""}
        <table class="kv-table"><tbody>
          <tr><td>Hostname</td><td><strong>${esc(ct?.hostname || ct?.name || state.scopeId)}</strong></td></tr>
          <tr><td>DNS Domain</td><td><code>${esc(ct?.searchdomain || "use host settings")}</code></td></tr>
          <tr><td>DNS Servers</td><td><code>${esc(ct?.dns || "use host settings")}</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "options") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Options</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="ct-opt">Edit</button></div>
        ${state.openDrawer === "ct-opt" ? `<form id="ct-edit-form" class="drawer-form field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Start at Boot</label><select name="onboot"><option value="1" ${ct?.autostart ? "selected" : ""}>Yes</option><option value="0" ${!ct?.autostart ? "selected" : ""}>No</option></select></div>
          <div class="field-group" style="margin:0;"><label>Start Order</label><input name="startup_order" type="number" min="0" value="${ct?.startup_order || 0}" /></div>
          <div class="field-group" style="margin:0;"><label>Nesting (Docker)</label><select name="nesting"><option value="1" ${ct?.nesting ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.nesting ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>Keyctl</label><select name="features_keyctl"><option value="1" ${ct?.features_keyctl ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_keyctl ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>FUSE</label><select name="features_fuse"><option value="1" ${ct?.features_fuse ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_fuse ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>mknod</label><select name="features_mknod"><option value="1" ${ct?.features_mknod ? "selected" : ""}>Enabled</option><option value="0" ${!ct?.features_mknod ? "selected" : ""}>Disabled</option></select></div>
          <div class="field-group" style="margin:0;"><label>Mount FS</label><input name="features_mount" value="${esc(ct?.features_mount || "")}" placeholder="nfs;cifs" style="width:110px;" /></div>
          <div class="field-group" style="margin:0;"><label>Console Mode</label><select name="console_mode"><option value="tty" ${(ct?.console_mode || "tty") === "tty" ? "selected" : ""}>/bin/login (TTY)</option><option value="shell" ${ct?.console_mode === "shell" ? "selected" : ""}>/bin/bash (Shell)</option></select></div>
          <div class="field-group" style="margin:0;"><label>TTY Count</label><input name="tty" type="number" min="0" max="6" value="${ct?.tty ?? 2}" style="width:72px;" /></div>
          <div class="field-group" style="margin:0;"><label>Entrypoint</label><input name="entrypoint" value="${esc(ct?.entrypoint || "/sbin/init")}" placeholder="/sbin/init" /></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Environment (KEY=VAL, comma)</label><input name="env_vars" value="${esc((ct?.env_vars || []).join(", "))}" placeholder="TZ=UTC,APP_ENV=prod" /></div>
            <div class="field-group" style="margin:0;"><label>Protection</label><select name="protection"><option value="0" ${!ct?.protection ? "selected" : ""}>No</option><option value="1" ${ct?.protection ? "selected" : ""}>Yes (Prevent Remove)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Hookscript (snippet)</label><input name="hookscript" value="${esc(ct?.hookscript || "")}" placeholder="local:ct-hook.sh" /></div>
            <div class="field-group" style="margin:0;"><label>Tags (comma)</label><input name="tags" value="${esc((ct?.tags || []).join(","))}" placeholder="prod,docker" /></div>
            <button type="submit" class="btn-primary">Save</button>
          </form>` : ""}
          <table class="kv-table"><tbody>
            <tr><td>CT ID</td><td><code>${ct?.ctid || 100}</code> (veth: <code>veth${ct?.ctid || 100}i0</code>)</td></tr>
            <tr><td>Protection</td><td>${ct?.protection ? "Yes (Locked)" : "No"}</td></tr>
            <tr><td>Start at boot</td><td>${ct?.autostart ? "Yes" : "No"} (order: <code>${ct?.startup_order || "any"}</code>)</td></tr>
            <tr><td>Hookscript</td><td><code>${esc(ct?.hookscript || "-")}</code></td></tr>
          <tr><td>Tags</td><td>${(ct?.tags && ct.tags.length) ? renderTagPills(ct.tags) : "-"}</td></tr>
          <tr><td>Architecture</td><td><code>${esc(ct?.arch || "amd64")}</code></td></tr>
          <tr><td>Unprivileged container</td><td>${ct?.unprivileged ? "Yes" : "No"}</td></tr>
          <tr><td>Features</td><td>Nesting=${ct?.nesting ? "1" : "0"}, Keyctl=${ct?.features_keyctl ? "1" : "0"}, FUSE=${ct?.features_fuse ? "1" : "0"}, Mknod=${ct?.features_mknod ? "1" : "0"}${ct?.features_mount ? `, Mount=${esc(ct.features_mount)}` : ""}</td></tr>
          <tr><td>Console / TTYs</td><td><code>${ct?.console_mode === "shell" ? "/bin/bash (Direct Shell)" : "/bin/login (TTY)"}</code> · ${ct?.tty ?? 2} TTY(s)</td></tr>
          <tr><td>Entrypoint / Env</td><td><code>${esc(ct?.entrypoint || "/sbin/init")}</code>${(ct?.env_vars || []).length ? ` · <code>${esc(ct.env_vars.join(" "))}</code>` : ""}</td></tr>
          <tr><td>Config Path</td><td><code>/var/lib/lxc/${esc(state.scopeId)}/config</code></td></tr>
        </tbody></table></section>`;
    } else if (state.tab === "tasks") {
      const ctTasks = state.tasks.filter((tk) => tk.target === state.scopeId || (tk.output || tk.message || "").includes(state.scopeId));
      html = `<section class="panel"><div class="panel-head"><h2>Task History (Click row to inspect UPID log)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ctTasks.map((tk) => `<tr data-task-view="${esc(tk.id)}" tabindex="0" style="cursor:pointer;"><td>${new Date((tk.started_at || 0) * 1000).toLocaleTimeString()}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || tk.message || "")}</td></tr>`).join("") || `<tr><td colspan="4">No task history for CT ${esc(state.scopeId)}.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "firewall") {
      const fwScope = `ct:${state.scopeId}`;
      const ctRules = state.firewall.filter((r) => r.scope === fwScope);
      const veth = `veth${ct?.ctid || 100}i*`;
      const gopt = state.guestFwOptions[fwScope] || { enabled: true, policy_in: "ACCEPT", policy_out: "ACCEPT", dhcp: true, macfilter: true };
      html = `<section class="panel"><div class="panel-head"><h2>CT '${esc(state.scopeId)}' Firewall (nftables · <code>${esc(veth)}</code>)</h2><button type="button" class="btn-primary btn-sm" id="apply-fw-btn">Apply nftables</button></div>
        <form id="guest-fw-opts-form" class="field-row" style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);align-items:end;">
          <input type="hidden" name="scope" value="${esc(fwScope)}" />
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="enabled" value="1" ${gopt.enabled !== false ? "checked" : ""} /> Firewall</label>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="dhcp" value="1" ${gopt.dhcp !== false ? "checked" : ""} /> DHCP</label>
          <label class="check-row" style="margin-bottom:8px;"><input type="checkbox" name="macfilter" value="1" ${gopt.macfilter !== false ? "checked" : ""} /> MAC Filter</label>
          <div class="field-group" style="margin:0;"><label>Input Policy</label><select name="policy_in"><option value="ACCEPT" ${gopt.policy_in === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_in === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_in === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <div class="field-group" style="margin:0;"><label>Output Policy</label><select name="policy_out"><option value="ACCEPT" ${gopt.policy_out === "ACCEPT" ? "selected" : ""}>ACCEPT</option><option value="DROP" ${gopt.policy_out === "DROP" ? "selected" : ""}>DROP</option><option value="REJECT" ${gopt.policy_out === "REJECT" ? "selected" : ""}>REJECT</option></select></div>
          <button type="submit" class="btn-secondary btn-sm">Save CT Options</button>
        </form>
        ${renderFwRuleForm(fwScope, "10.0.2.60, alias, or +ipset", "btn-secondary")}
        <div class="table-wrap"><table><thead><tr><th>On</th><th>Order</th><th>#</th><th>Dir</th><th>Action</th><th>Source / Port</th><th>Dest / Alias / IPSet</th><th>Macro / Group / Proto</th><th>Dest Port</th><th>Log</th><th>Comment</th><th>Actions</th></tr></thead>
        <tbody>${renderFwRuleRows(ctRules, "No CT-specific firewall rules yet.")}</tbody></table></div></section>`;
    } else if (state.tab === "snapshots") {
      html = `<section class="panel"><div class="panel-head"><h2>Container Snapshots</h2>
        <form id="ct-snap-form" class="action-row">
          <input name="name" placeholder="Snapshot name (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
          <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
        </form></div>
        <div class="table-wrap"><table><thead><tr><th>Snapshot Entry</th><th>Actions</th></tr></thead>
        <tbody>${state.ctSnapshots.map((s) => { const sid = s.split(/\s+/)[0]; return `<tr><td><code>${esc(s)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-ct-snap-rb="${esc(sid)}">Rollback</button><button type="button" class="btn-danger btn-xs" data-ct-snap-del="${esc(sid)}">Remove</button></div></td></tr>`; }).join("") || `<tr><td colspan="2">No container snapshots.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "replication") {
      const ctReps = (state.replications || []).filter((r) => String(r.dataset || "").includes(state.scopeId));
      html = `<section class="panel"><div class="panel-head"><h2>CT '${esc(state.scopeId)}' ZFS Replication Jobs</h2></div>
        <form id="rep-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Source ZFS Dataset</label><input name="dataset" required value="rpool/data/subvol-${ct?.ctid || 100}-disk-0" /></div>
          <div class="field-group" style="margin:0;"><label>Target Host</label><input name="target_host" required placeholder="root@192.168.1.51" /></div>
          <div class="field-group" style="margin:0;"><label>Target Dataset</label><input name="target_dataset" required value="rpool/replica/subvol-${ct?.ctid || 100}-disk-0" /></div>
          <div class="field-group" style="margin:0;"><label>Interval (min)</label><input name="interval_mins" type="number" min="5" value="15" /></div>
          <button type="submit" class="btn-primary">Add Job</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${ctReps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td><td><button type="button" class="btn-danger btn-xs" data-rep-del="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="6">No ZFS replication jobs for CT '${esc(state.scopeId)}'.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "permissions") {
      html = renderObjectAclSection(`/cts/${state.scopeId}`, `CT '${state.scopeId}' Permissions`);
    } else if (state.tab === "backup") {
      const bakPools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
      const curSt = state.ctBakStorage || "local";
      const ctBakList = state.backups.filter((b) => b.name.startsWith(`vzdump-lxc-${ct?.ctid || 0}-`) || b.name.includes(`ct-${state.scopeId}-`) || b.name.includes(`lxc-${state.scopeId}-`));
      html = `<section class="panel"><div class="panel-head"><h2>Container Backups</h2>
        <div class="action-row">
          <select id="ct-bak-storage" style="min-height:30px;padding:0 8px;width:auto;">${bakPools.map((p) => `<option value="${esc(p.id)}" ${p.id === curSt ? "selected" : ""}>Storage: ${esc(p.id)}</option>`).join("")}</select>
          <select id="ct-bak-mode" style="min-height:30px;padding:0 8px;width:auto;"><option value="snapshot">Mode: Snapshot (zstd)</option><option value="suspend">Mode: Suspend</option><option value="stop">Mode: Stop</option></select>
          <button type="button" class="btn-primary btn-sm" data-ct-backup="${esc(state.scopeId)}">Backup Now</button>
        </div></div>
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Actions</th></tr></thead>
        <tbody>${ctBakList.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download?storage=${encodeURIComponent(curSt)}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button></div></td></tr>`).join("") || `<tr><td colspan="4">No backups for CT ${esc(state.scopeId)} on '${esc(curSt)}'.</td></tr>`}</tbody></table></div></section>`;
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
      const ctHa = (state.ha || []).find((h) => (h.resource_type === "ct" && h.ct_name === state.scopeId) || Number(h.vmid) === Number(ct?.ctid));
      const ctHaLabel = ctHa ? `${ctHa.desired_state} (enabled)` : "none";
      html = `<div class="spec-grid" style="margin-bottom:12px;">
        <section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${running ? "running" : "stopped"}">${esc(ct?.state || "stopped")}</span></div>
          <table class="kv-table"><tbody>
            <tr><td>Status</td><td><strong>${esc(ct?.state || "stopped")}</strong></td></tr>
            <tr><td>HA State</td><td>${esc(ctHaLabel)}</td></tr>
            <tr><td>Node</td><td><code>${esc(t?.hostname || "cerove")}</code></td></tr>
            <tr><td>Uptime</td><td>${running ? formatUptime(ct?.uptime_secs || 0) : "-"}</td></tr>
            <tr><td>CPU usage</td><td>${cpuPct.toFixed(1)}% of ${ct?.cores || 1} CPU(s)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${Math.round(cpuPct)}%"></div></div></td></tr>
            <tr><td>Memory usage</td><td>${memPct}% (${formatBytes(memUsedB)} of ${ct?.memory_max_mb || 512} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${memPct}%"></div></div></td></tr>
            <tr><td>Swap usage</td><td>${swapPct}% (${formatBytes(swapUsedB)} of ${ct?.swap_max_mb || 0} MiB)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${swapPct}%"></div></div></td></tr>
            <tr><td>Bootdisk size</td><td>${diskTotalB > 0 ? `${diskPct}% (${formatBytes(diskUsedB)} of <strong>${formatBytes(diskTotalB)}</strong>)<div class="bar" style="margin-top:4px;"><div class="bar-fill" style="width:${diskPct}%"></div></div>` : `<code>${esc(ct?.rootfs_path || `/var/lib/lxc/${state.scopeId}/rootfs`)}</code>`}</td></tr>
            <tr><td>IPs</td><td><code>${ct?.net_mode === "none" ? "-" : esc(ipDisplay)}</code> (<code>${ct?.net_mode === "none" ? "No NIC" : ct?.net_mode === "nat" ? "NAT (ceronat0)" : esc(ct?.bridge || "vmbr0")}</code>)</td></tr>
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
  } else if (state.scopeType === "peernode" || state.scopeType === "peervm" || state.scopeType === "peerct") {
    if (state.scopeType === "peernode") {
      const peer = (state.clusterPeers || []).find((p) => p.name === state.scopeId) || { name: state.scopeId, online: false, vms: [], containers: [] };
      const pt = peer.telemetry || {};
      const pd = state.peerDetail;
      toolbar.innerHTML = `<button type="button" class="btn-secondary btn-sm" data-peer-shell="${esc(peer.name)}:host">Shell</button>`;
      heading = `Peer Node '${peer.name}' - ${formatTabTitle(state.tab)}`;
      if (state.tab === "shell") {
        html = renderShellPane(`peer:${peer.name}:host`);
      } else if (state.tab === "services") {
        const svcs = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' System Services</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Unit</th><th>Load / State</th><th>Action</th></tr></thead><tbody>
          ${svcs.map((s) => `<tr><td><code>${esc(s.unit || s.name || "")}</code></td><td><span class="status-tag status-${s.active === "active" || s.sub === "running" ? "running" : "stopped"}">${esc(s.active || s.state || "-")}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/services/${encodeURIComponent(s.unit || s.name)}/restart">Restart</button></td></tr>`).join("") || peerFallbackRow(3, "No peer services reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "network") {
        const ifaces = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Network Interfaces</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Interface</th><th>Type / State</th><th>Address</th></tr></thead><tbody>
          ${ifaces.map((n) => {
            const v4 = Array.isArray(n.ipv4) ? n.ipv4 : [n.ipv4 || n.cidr || n.address];
            const v6 = Array.isArray(n.ipv6) ? n.ipv6 : [n.ipv6];
            const addrs = [...v4, ...v6].filter(Boolean).join(" · ") || "-";
            return `<tr><td><code>${esc(n.name || n.iface || "")}</code></td><td>${esc(n.kind || n.state || "-")}</td><td><code>${esc(addrs)}</code></td></tr>`;
          }).join("") || peerFallbackRow(3, "No peer interfaces reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "updates") {
        const upd = Array.isArray(pd?.data) ? pd.data : (Array.isArray(pd) ? pd : []);
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Updates</h2>
          <div class="action-row">
            ${pd?.upgrading ? `<span class="status-tag status-running">Upgrading...</span>` : ""}
            <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/updates/refresh">Refresh</button>
            <button type="button" class="btn-primary btn-sm" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/node/updates/upgrade">Upgrade</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Package</th><th>Version</th></tr></thead><tbody>
          ${upd.map((u) => {
            if (typeof u === "string") return `<tr><td><code>${esc(u)}</code></td><td><code>-</code></td></tr>`;
            return `<tr><td><code>${esc(u.package || u.name || "")}</code></td><td><code>${esc(u.candidate || u.new_version || u.version || "")}</code></td></tr>`;
          }).join("") || peerFallbackRow(2, "System up to date.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "disks") {
        const disks = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Physical Disks</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Device</th><th>Model</th><th>Size</th><th>Mount / Usage</th></tr></thead><tbody>
          ${disks.map((d) => `<tr><td><code>${esc(d.path || d.device || d.name || "")}</code></td><td>${esc(d.model || "-")}</td><td>${esc(d.capacity || d.size || formatBytes(d.size_bytes || 0))}</td><td><code>${esc(d.used_by || d.mountpoint || d.fstype || "-")}</code></td></tr>`).join("") || peerFallbackRow(4, "No peer disks reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "syslog") {
        const lines = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' System Log</h2></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<div class="shell-box" data-scroll-key="peer-syslog" style="height:420px;">${esc(lines.join("\n") || (state.peerDetailStatus === "loading" ? "Loading peer syslog..." : "No journalctl entries reported."))}</div>`}</section>`;
      } else if (state.tab === "certificates") {
        const tc = (pd && !Array.isArray(pd)) ? pd : {};
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' TLS Certificate</h2></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<table class="kv-table"><tbody>
            <tr><td>Subject</td><td><code>${esc(tc.subject || "-")}</code></td></tr>
            <tr><td>Issuer</td><td><code>${esc(tc.issuer || "-")}</code></td></tr>
            <tr><td>Valid Until</td><td><code>${esc(tc.not_after || "-")}</code></td></tr>
            <tr><td>SHA-256 Fingerprint</td><td><code>${esc(tc.sha256 || tc.fingerprint || "-")}</code></td></tr>
          </tbody></table>`}</section>`;
      } else if (state.tab === "ceph") {
        const cp = (pd && !Array.isArray(pd)) ? pd : {};
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Ceph</h2><span class="status-tag status-${cp.health === "HEALTH_OK" ? "running" : "stopped"}">${esc(cp.health || "UNCONFIGURED")}</span></div>
          ${state.peerDetailStatus === "error" ? `<div class="error-inline">${esc(state.peerDetailError || "Peer unreachable")} <button type="button" class="btn-secondary btn-xs" data-peer-retry="1">Retry</button></div>` : `<div class="shell-box" data-scroll-key="peer-ceph" style="height:260px;">${esc(cp.summary || (state.peerDetailStatus === "loading" ? "Loading Ceph status..." : "No Ceph cluster configured on peer."))}</div>`}</section>`;
      } else if (state.tab === "firewall") {
        const fw = Array.isArray(pd) ? pd.filter((r) => r.scope === "node") : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Node Firewall Rules</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Dir</th><th>Action</th><th>Source</th><th>Proto / Port</th><th>Comment</th></tr></thead><tbody>
          ${fw.map((r) => `<tr><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(r.target_ip || "any")}</code></td><td>${esc(r.macro_name || `${r.protocol}:${r.port || "any"}`)}</td><td>${esc(r.comment || "-")}</td></tr>`).join("") || peerFallbackRow(5, `No node firewall rules on '${esc(peer.name)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "replication") {
        const reps = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Replication Jobs</h2></div>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Source</th><th>Target</th><th>Interval</th><th>Status</th></tr></thead><tbody>
          ${reps.map((r) => `<tr><td>${r.id}</td><td><code>${esc(r.dataset)}</code></td><td><code>${esc(r.target_host)}:${esc(r.target_dataset)}</code></td><td>${r.interval_mins}m</td><td>${esc(r.last_status || "pending")}</td></tr>`).join("") || peerFallbackRow(5, `No ZFS replication jobs on '${esc(peer.name)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "pci") {
        const pci = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' PCIe Devices</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Slot</th><th>Device</th><th>Class</th></tr></thead><tbody>
          ${pci.map((d) => `<tr><td><code>${esc(d.bdf || d.slot || d.id || "")}</code></td><td>${esc(d.description || d.device || "-")}</td><td>${esc(d.class || "-")}</td></tr>`).join("") || peerFallbackRow(3, "No PCIe devices reported.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "tasks") {
        const ptasks = Array.isArray(pd) ? pd : [];
        html = `<section class="panel"><div class="panel-head"><h2>Peer '${esc(peer.name)}' Tasks</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ptasks.slice(0, 30).map((tk) => `<tr data-task-view="${esc(tk.id)}" data-task-node="${esc(peer.name)}" tabindex="0" style="cursor:pointer;"><td>${formatTime(tk.started_at)}</td><td><code>${esc(tk.action)}</code></td><td><code>${esc(tk.target)}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : "stopped"}">${esc(tk.status)}</span></td><td>${esc(tk.output || "-")}</td></tr>`).join("") || peerFallbackRow(5, "No remote tasks found.")}
          </tbody></table></div></section>`;
      } else {
        html = `<section class="panel"><div class="panel-head"><h2>Peer Node '${esc(peer.name)}' (${esc(peer.endpoint || "")})</h2><span class="status-tag status-${peer.online ? "running" : "stopped"}">${peer.online ? "Online" : "Offline"}</span></div>
          <div class="gauge-grid" style="margin-bottom:12px;">
            ${renderRingGauge("CPU", pt.cpu_usage_pct || 0, `${pt.cpu_cores || 0} Cores`, "var(--accent)")}
            ${renderRingGauge("Memory", pct(pt.mem_used_bytes, pt.mem_total_bytes), `${formatBytes(pt.mem_used_bytes)} / ${formatBytes(pt.mem_total_bytes)}`, "var(--indigo)")}
            ${renderRingGauge("Disk", pct(pt.disk_used_bytes, pt.disk_total_bytes), `${formatBytes(pt.disk_used_bytes)} / ${formatBytes(pt.disk_total_bytes)}`, "var(--accent)")}
            ${renderPowerCard(pt, peer.name)}
          </div>
          <div class="table-wrap"><table><thead><tr><th>Type</th><th>ID</th><th>Name</th><th>Status</th><th>Remote Action</th></tr></thead><tbody>
            ${(peer.vms || []).map((v) => `<tr><td>VM</td><td>${v.id}</td><td><strong>${esc(v.name)}</strong></td><td><span class="status-tag status-${v.status === "running" ? "running" : "stopped"}">${esc(v.status)}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/vms/${v.id}/${v.status === "running" ? "shutdown" : "start"}">${v.status === "running" ? "Shutdown" : "Start"}</button></td></tr>`).join("")}
            ${(peer.containers || []).map((c) => `<tr><td>CT</td><td>${c.ctid || 100}</td><td><strong>${esc(c.name)}</strong></td><td><span class="status-tag status-${c.state === "running" ? "running" : "stopped"}">${esc(c.state)}</span></td><td><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(peer.name)}" data-peer-path="/api/v1/containers/${encodeURIComponent(c.name)}/${c.state === "running" ? "stop" : "start"}">${c.state === "running" ? "Shutdown" : "Start"}</button></td></tr>`).join("")}
          </tbody></table></div></section>`;
      }
    } else {
      const [pNode, pId] = String(state.scopeId).split("::");
      const peer = (state.clusterPeers || []).find((p) => p.name === pNode);
      const isVm = state.scopeType === "peervm";
      const obj = isVm ? (peer?.vms || []).find((v) => String(v.id) === pId) : (peer?.containers || []).find((c) => c.name === pId);
      const running = (obj?.status || obj?.state) === "running";
      const base = isVm ? `/api/v1/vms/${pId}` : `/api/v1/containers/${encodeURIComponent(pId)}`;
      heading = `${isVm ? `VM ${pId}` : `CT ${obj?.ctid || 100} (${pId})`} on '${pNode}' - ${formatTabTitle(state.tab)}`;
      toolbar.innerHTML = running
        ? `${isVm ? `<button type="button" class="btn-primary btn-sm" data-vm-vnc="${pId}" data-vm-name="${esc(obj?.name || pId)}" data-vm-node="${esc(pNode)}">Console</button>` : `<button type="button" class="btn-primary btn-sm" data-peer-shell="${esc(pNode)}:lxc:${esc(pId)}">Console</button>`}
           <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "reset" : "reboot"}">${isVm ? "Reset" : "Reboot"}</button>
           ${isVm ? `<button type="button" class="btn-secondary btn-sm" data-vm-migrate="${pId}" data-vm-online="1" data-source-node="${esc(pNode)}">Migrate</button>` : `<button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(pId)}" data-source-node="${esc(pNode)}">Migrate</button>`}
           <button type="button" class="btn-danger btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "shutdown" : "stop"}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "stop" : "kill"}">Stop</button>`
        : `<button type="button" class="btn-primary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/start">Start</button>
           ${isVm ? `<button type="button" class="btn-secondary btn-sm" data-vm-migrate="${pId}" data-vm-online="0" data-source-node="${esc(pNode)}">Migrate</button>` : `<button type="button" class="btn-secondary btn-sm" data-ct-migrate="${esc(pId)}" data-source-node="${esc(pNode)}">Migrate</button>`}
           <button type="button" class="btn-secondary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/backup">Backup</button>`;
      if (state.tab === "shell" && !isVm) {
        html = renderShellPane(`peer:${pNode}:lxc:${pId}`);
      } else if (state.tab === "console" && isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote VM ${esc(pId)} Console on '${esc(pNode)}'</h2>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-inline-vnc="${pId}" data-inline-vnc-node="${esc(pNode)}">Connect noVNC</button>
            <button type="button" class="btn-secondary btn-sm" data-popout-vnc="${pId}" data-popout-node="${esc(pNode)}">Pop-out Window</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-vnc="${pId}" data-vm-name="${esc(obj?.name || pId)}" data-vm-node="${esc(pNode)}">Pop-out Modal</button>
          </div></div>
          <div id="inline-vnc-screen" class="vnc-screen" style="height:460px;"></div>
          <p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">${running ? `Click 'Connect noVNC' to stream VM ${esc(pId)} from peer '${esc(pNode)}'.` : `Start VM ${esc(pId)} on peer '${esc(pNode)}' first.`}</p></section>`;
      } else if (state.tab === "hardware" && isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote VM Hardware on '${esc(pNode)}'</h2></div>
          <table class="kv-table"><tbody>
            <tr><td>Processors</td><td>${obj?.cores || 1} core(s) [<code>${esc(obj?.cpu_type || "host")}</code>]</td></tr>
            <tr><td>Memory</td><td>${obj?.memory_mb || "-"} MiB</td></tr>
            <tr><td>Boot Disk</td><td><code>${esc(obj?.storage || "local")}:vm-${pId}.qcow2</code> (${obj?.disk_gb || "-"} GiB, ${esc(obj?.disk_bus || "virtio")})</td></tr>
            <tr><td>Network (net0)</td><td><code>${esc(obj?.bridge || "vmbr0")}</code> (${esc(obj?.nic_model || "virtio")})</td></tr>
            <tr><td>BIOS / ISO</td><td>${esc(obj?.bios || "seabios")} · <code>${esc(obj?.iso || "none")}</code></td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "resources" && !isVm) {
        html = `<section class="panel"><div class="panel-head"><h2>Remote CT Resources on '${esc(pNode)}'</h2></div>
          <table class="kv-table"><tbody>
            <tr><td>Memory / Swap</td><td>${obj?.memory_max_mb || "-"} MiB / ${obj?.swap_max_mb || 0} MiB</td></tr>
            <tr><td>Cores</td><td>${obj?.cores || 1}</td></tr>
            <tr><td>Rootfs</td><td><code>${esc(obj?.rootfs_path || "-")}</code> (${obj?.disk_gb || "-"} GiB)</td></tr>
            <tr><td>Network</td><td><code>${esc(obj?.bridge || "vmbr0")}</code> · <code>${esc(obj?.ipv4 || "DHCP")}</code></td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "options") {
        html = `<section class="panel"><div class="panel-head"><h2>Remote Guest Options on '${esc(pNode)}'</h2></div>
          <table class="kv-table"><tbody>
            <tr><td>Start at boot</td><td>${obj?.onboot ? "Yes" : "No"}</td></tr>
            <tr><td>Protection</td><td>${obj?.protection ? "Protected" : "No"}</td></tr>
            <tr><td>Startup order</td><td>${esc(obj?.startup_order || 0)}</td></tr>
            <tr><td>Tags</td><td>${(obj?.tags && obj.tags.length) ? renderTagPills(obj.tags) : "-"}</td></tr>
            <tr><td>Cores / Memory</td><td>${obj?.cores || "-"} Cores · ${obj?.memory_mb || obj?.memory_max_mb || "-"} MiB</td></tr>
          </tbody></table></section>`;
      } else if (state.tab === "tasks") {
        const ptasks = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((tk) => String(tk.target || "").includes(pId) || String(tk.output || "").includes(pId));
        html = `<section class="panel"><div class="panel-head"><h2>Remote Task History on '${esc(pNode)}'</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Time</th><th>Action</th><th>Target</th><th>Status</th><th>Message</th></tr></thead><tbody>
          ${ptasks.slice(0, 30).map((tk) => `<tr data-task-view="${esc(tk.id)}" data-task-node="${esc(pNode)}" tabindex="0" style="cursor:pointer;"><td>${formatTime(tk.started_at)}</td><td><code>${esc(tk.action || tk.kind || "")}</code></td><td><code>${esc(tk.target || "")}</code></td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : (tk.status === "error" || tk.status === "failed" ? "error" : "stopped")}">${esc(tk.status)}</span></td><td>${esc(tk.output || "-")}</td></tr>`).join("") || peerFallbackRow(5, `No remote tasks found for ${esc(pId)}.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "firewall") {
        const fwScope = isVm ? `vm:${pId}` : `ct:${pId}`;
        const pfws = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((r) => r.scope === fwScope);
        html = `<section class="panel"><div class="panel-head"><h2>Remote Firewall (${esc(fwScope)}) on '${esc(pNode)}'</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Dir</th><th>Action</th><th>Source</th><th>Dest</th><th>Proto / Port</th><th>Comment</th></tr></thead><tbody>
          ${pfws.map((r) => `<tr><td>${esc(r.direction)}</td><td><strong>${esc(r.action)}</strong></td><td><code>${esc(r.src_ip || "any")}</code></td><td><code>${esc(r.target_ip || r.iface || "any")}</code></td><td>${esc(r.macro_name || `${r.protocol}:${r.port || "any"}`)}</td><td>${esc(r.comment || "-")}</td></tr>`).join("") || peerFallbackRow(6, `No firewall rules on '${esc(fwScope)}'.`)}
          </tbody></table></div></section>`;
      } else if (state.tab === "snapshots") {
        const snaps = Array.isArray(state.peerDetail) ? state.peerDetail : [];
        html = `<section class="panel"><div class="panel-head"><h2>Remote Snapshots on '${esc(pNode)}'</h2>
          <div class="action-row">
            <input id="peer-snap-name" placeholder="Snapshot name (opt.)" style="min-height:30px;padding:0 8px;width:auto;" />
            <button type="button" class="btn-primary btn-sm" data-peer-snap-create="${esc(pNode)}|${esc(base)}">Take Snapshot</button>
          </div></div>
          <div class="table-wrap"><table><thead><tr><th>Snapshot</th><th>Action</th></tr></thead><tbody>
          ${snaps.map((s) => { const stag = typeof s === "string" ? s.split(/\s+/)[0] : (s.tag || s.id); return `<tr><td><code>${esc(typeof s === "string" ? s : `${s.tag} (${s.date || ""})`)}</code></td><td><div class="action-row"><button type="button" class="btn-secondary btn-xs" data-peer-node="${esc(pNode)}" data-peer-path="${base}/snapshots/${encodeURIComponent(stag)}/rollback">Rollback</button><button type="button" class="btn-danger btn-xs" data-peer-node="${esc(pNode)}" data-peer-method="DELETE" data-peer-path="${base}/snapshots/${encodeURIComponent(stag)}">Delete</button></div></td></tr>`; }).join("") || peerFallbackRow(2, "No remote snapshots.")}
          </tbody></table></div></section>`;
      } else if (state.tab === "backup") {
        const ctPrefix = isVm ? `vzdump-qemu-${pId}-` : `vzdump-lxc-${obj?.ctid || 0}-`;
        const baks = (Array.isArray(state.peerDetail) ? state.peerDetail : []).filter((b) => isVm ? (b.name?.startsWith(ctPrefix) || b.name?.includes(`vm-${pId}-`)) : (b.name?.startsWith(ctPrefix) || b.name?.includes(`ct-${pId}-`) || b.name?.includes(`lxc-${pId}-`)));
        html = `<section class="panel"><div class="panel-head"><h2>Remote Backups on '${esc(pNode)}'</h2>
          <button type="button" class="btn-primary btn-sm" data-peer-node="${esc(pNode)}" data-peer-path="${base}/backup">Backup Now</button></div>
          <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th></tr></thead><tbody>
          ${baks.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td></tr>`).join("") || peerFallbackRow(2, `No backups found for this guest on '${esc(pNode)}'.`)}
          </tbody></table></div></section>`;
      } else {
        html = `<section class="panel"><div class="panel-head"><h2>Remote Guest on Peer '${esc(pNode)}'</h2><span class="status-tag status-${running ? "running" : "stopped"}">${running ? "running" : "stopped"}</span></div>
          <table class="kv-table"><tbody>
            <tr><td>Peer Node</td><td><strong>${esc(pNode)}</strong></td></tr>
            <tr><td>Name</td><td><strong>${esc(obj?.name || pId)}</strong></td></tr>
            <tr><td>Cores</td><td>${obj?.cores || "-"}</td></tr>
            <tr><td>Memory</td><td>${obj?.memory_mb || obj?.memory_max_mb || "-"} MiB</td></tr>
            <tr><td>Disk</td><td>${obj?.disk_gb || "-"} GiB</td></tr>
          </tbody></table></section>`;
      }
    }
  } else if (state.scopeType === "peerstorage") {
    const [pNode, poolId = "local"] = String(state.scopeId).split("::");
    const peer = (state.clusterPeers || []).find((p) => p.name === pNode);
    const pool = (peer?.pools || []).find((p) => p.id === poolId) || { id: poolId, kind: "dir", target: "/var/lib/cero-ve", mountpoint: "/var/lib/cero-ve", content: "images, isos, backups, templates", used_bytes: 0, total_bytes: 0 };
    const pd = state.peerDetail;
    const pSt = `?storage=${encodeURIComponent(pool.id)}`;
    heading = `Storage '${pool.id}' (${pNode}) - ${formatTabTitle(state.tab)}`;
    if (state.tab === "cttemplates") {
      const locals = (pd?.local || []).filter((lt) => {
        const lq = (state.tplLocalSearch || "").toLowerCase();
        return !lq || (lt.name || "").toLowerCase().includes(lq) || (lt.volid || "").toLowerCase().includes(lq);
      });
      html = `<section class="panel"><div class="panel-head"><h2>CT Templates on '${esc(pool.id)}' (${esc(pNode)})</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button>
          <button type="button" class="btn-primary btn-sm" id="open-ct-tpl-modal" data-tpl-peer="${esc(pNode)}" data-tpl-storage="${esc(pool.id)}">Templates</button>
          <input id="ct-local-tpl-search" type="search" value="${esc(state.tplLocalSearch || "")}" placeholder="Search" aria-label="Filter local CT templates" style="min-height:28px;padding:0 8px;width:170px;" />
        </div></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/storage/lxc-templates/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload CT Template to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".xz,.gz,.zst,.tar,.tgz" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Date</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
        <tbody>${locals.map((lt) => `<tr><td><code>${esc(lt.volid || `${pool.id}:vztmpl/${lt.name}`)}</code></td><td>${lt.modified ? formatDateTime(lt.modified) : "-"}</td><td><code>${esc(lt.format)}</code></td><td>${formatBytes(lt.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-peer-node="${esc(pNode)}" data-peer-method="DELETE" data-peer-path="/api/v1/storage/lxc-templates/${encodeURIComponent(lt.name)}${pSt}">Remove</button></td></tr>`).join("") || peerFallbackRow(5, `No CT templates on '${esc(pNode)}:${esc(pool.id)}'. Click <strong>Templates</strong> to download.`)}</tbody></table></div></section>`;
    } else if (state.tab === "vmdisks" || state.tab === "ctvolumes") {
      const vols = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>${state.tab === "vmdisks" ? "VM Disks" : "CT Volumes"} on '${esc(pool.id)}' (${esc(pNode)})</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th></tr></thead><tbody>
        ${vols.map((v) => `<tr><td><code>${esc(v.filename)}</code></td><td>${v.owner ? `<strong>${esc(v.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td><td><code>${esc(v.format || "-")}</code></td><td>${formatBytes(v.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(4, `No volume files reported on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "isos") {
      const isos = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images on '${esc(pool.id)}' (${esc(pNode)})</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/storage/isos/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".iso,.img" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody>
        ${isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(2, `No ISOs on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      const baks = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>Backups on '${esc(pool.id)}' (${esc(pNode)})</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/backups/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload Backup to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".zst,.gz,.xz,.tar,.tgz,.lzo,.vma,.enc" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Action</th></tr></thead><tbody>
        ${baks.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes || 0)}</td><td>${esc(b.notes || "-")}</td><td><a class="btn-secondary btn-xs" href="/api/v1/cluster/proxy-download?node=${encodeURIComponent(pNode)}&path=${encodeURIComponent(`/api/v1/backups/${encodeURIComponent(b.name)}/download${pSt}`)}" download>Download</a></td></tr>`).join("") || peerFallbackRow(4, `No backups on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "snippets") {
      const snips = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>Snippets on '${esc(pool.id)}' (${esc(pNode)})</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Size</th></tr></thead><tbody>
        ${snips.map((s) => `<tr><td><code>${esc(s.name)}</code></td><td>${formatBytes(s.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(2, `No snippets on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else {
      const poolUsed = pool.used_bytes || 0;
      const poolTotal = pool.total_bytes || 0;
      const diskPct = pct(poolUsed, poolTotal);
      html = `<section class="panel"><div class="panel-head"><h2>Storage '${esc(pool.id)}' on '${esc(pNode)}' Summary</h2><span class="status-tag status-running">${esc(pool.kind)}</span></div>
        <div class="spec-grid" style="margin-bottom:12px;">
          <table class="kv-table"><tbody>
            <tr><td>Storage ID</td><td><strong>${esc(pool.id)}</strong></td></tr>
            <tr><td>Node</td><td><strong>${esc(pNode)}</strong></td></tr>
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
  } else {
    const pool = state.pools.find((p) => p.id === state.scopeId) || { id: state.scopeId || "local", kind: "dir", target: "/var/lib/cero-ve", mountpoint: "/var/lib/cero-ve", content: "images, isos, backups, templates" };
    heading = `Storage '${pool.id}' - ${formatTabTitle(state.tab)}`;
    if (state.tab === "vmdisks") {
      const diskRows = [];
      for (const v of state.vms) {
        if ((v.storage || "local") === pool.id) {
          diskRows.push(`<tr><td><code>${esc(v.volume_uri || `${pool.id}:vm-${v.id}.qcow2`)}</code></td><td><strong>${v.id} (${esc(v.name)})</strong></td><td><code>${v.volume_uri ? (v.volume_uri.startsWith("rbd:") ? "rbd" : "raw/block") : "qcow2"}</code></td><td>${v.disk_gb} GiB</td><td><code>${esc(v.disk_bus)}0</code></td></tr>`);
        }
        (v.extra_disks || []).forEach((sz, idx) => {
          const em = (v.extra_disk_meta || [])[idx] || {};
          const est = em.storage || v.storage || "local";
          const ebus = em.bus || "virtio";
          if (est === pool.id) {
            diskRows.push(`<tr><td><code>${esc(est)}:vm-${v.id}-disk-${idx + 1}.qcow2</code></td><td><strong>${v.id} (${esc(v.name)})</strong></td><td><code>qcow2</code></td><td>${sz} GiB</td><td><code>${esc(ebus)}${idx + 1}</code></td></tr>`);
          }
        });
      }
      const volRows = (state.poolVolumes || [])
        .filter((vol) => vol.format === "qcow2" || /\.(qcow2|vmdk|img)$/i.test(vol.filename || ""))
        .map((vol) => `<tr>
          <td><code>${esc(vol.filename)}</code></td>
          <td>${vol.owner ? `<strong>${esc(vol.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td>
          <td><code>${esc(vol.format || "qcow2")}</code></td>
          <td>${formatBytes(vol.size_bytes || 0)}</td>
          <td>${vol.owner ? `<span class="muted-text">In use</span>` : `<button type="button" class="btn-danger btn-xs" data-vol-del="${esc(vol.filename)}" data-storage="${esc(pool.id)}">Remove</button>`}</td>
        </tr>`).join("");
      html = `<section class="panel"><div class="panel-head"><h2>VM Disks on '${esc(pool.id)}'</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Volume</th><th>VM</th><th>Format</th><th>Size</th><th>Bus</th></tr></thead><tbody>
          ${diskRows.join("") || `<tr><td colspan="5">No attached VM disks stored on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div>
        <div class="panel-head" style="margin-top:12px"><h3>Volume Files on '${esc(pool.id)}'</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th><th>Action</th></tr></thead><tbody>
          ${volRows || `<tr><td colspan="5">No VM disk files found in pool directory.</td></tr>`}
        </tbody></table></div></section>`;
      void stQs;
    } else if (state.tab === "ctvolumes") {
      const poolCts = state.containers.filter((c) => (c.rootfs_path || "").startsWith(pool.mountpoint) || (pool.id === "local" && (c.rootfs_path || "").startsWith("/var/lib/")));
      const ctMpRows = [];
      for (const c of state.containers) {
        (c.mounts || []).forEach((mp, idx) => {
          const line = String(mp || "");
          if (line.includes(pool.mountpoint) || (pool.id === "local" && !line.includes("/mnt/"))) {
            ctMpRows.push(`<tr><td><strong>${esc(c.name)}</strong> (mp${idx})</td><td><code>${esc(line)}</code></td><td><code>mountpoint</code></td><td>-</td></tr>`);
          }
        });
        (c.mp_volumes || []).forEach((row) => {
          const [mpId, rawPath, mpDst, gb] = String(row || "").split("|");
          if (rawPath && (rawPath.startsWith(pool.mountpoint) || (pool.id === "local" && rawPath.startsWith("/var/lib/")))) {
            ctMpRows.push(`<tr><td><strong>${esc(c.name)}</strong> (${esc(mpId)})</td><td><code>${esc(rawPath)} -> /${esc(mpDst)}</code></td><td><code>raw</code></td><td>${gb || 0} GiB</td></tr>`);
          }
        });
      }
      const rawVolRows = (state.poolVolumes || [])
        .filter((vol) => vol.format === "raw" || /\.raw$/i.test(vol.filename || ""))
        .map((vol) => `<tr>
          <td><code>${esc(vol.filename)}</code></td>
          <td>${vol.owner ? `<strong>${esc(vol.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td>
          <td><code>${esc(vol.format || "raw")}</code></td>
          <td>${formatBytes(vol.size_bytes || 0)}</td>
          <td>${vol.owner ? `<span class="muted-text">In use</span>` : `<button type="button" class="btn-danger btn-xs" data-vol-del="${esc(vol.filename)}" data-storage="${esc(pool.id)}">Remove</button>`}</td>
        </tr>`).join("");
      html = `<section class="panel"><div class="panel-head"><h2>CT Volumes on '${esc(pool.id)}'</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Container</th><th>Rootfs / Volume</th><th>Format</th><th>Size / Used</th></tr></thead><tbody>
          ${poolCts.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td><code>${esc(c.rootfs_path)}</code></td><td><code>${(c.rootfs_path || "").endsWith(".raw") ? "raw (loop)" : "dir"}</code></td><td>${formatBytes(c.disk_used_bytes || 0)} / ${c.disk_total_bytes ? formatBytes(c.disk_total_bytes) : "-"}</td></tr>`).join("")}${ctMpRows.join("")}${!poolCts.length && !ctMpRows.length ? `<tr><td colspan="4">No CT volumes stored on '${esc(pool.id)}'.</td></tr>` : ""}
        </tbody></table></div>
        <div class="panel-head" style="margin-top:12px"><h3>Raw Volume Files on '${esc(pool.id)}'</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th><th>Action</th></tr></thead><tbody>
          ${rawVolRows || `<tr><td colspan="5">No raw CT volume files found in pool directory.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "snippets") {
      html = `<section class="panel"><div class="panel-head"><h2>Snippets on '${esc(pool.id)}'</h2></div>
        <form id="snippet-form" data-storage="${esc(pool.id)}" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Filename</label><input name="name" placeholder="hookscript.sh or cloud-init.yml" required /></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Content</label><textarea name="content" rows="3" placeholder="#!/bin/bash&#10;# hookscript or cloud-init user-data snippet" required style="font-family:monospace;"></textarea></div>
          <button class="btn-primary" type="submit">Save Snippet</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Size</th><th>Actions</th></tr></thead><tbody>
          ${(state.snippets || []).map((s) => `<tr>
            <td><code>${esc(s.name)}</code></td>
            <td>${formatBytes(s.size_bytes || 0)}</td>
            <td style="white-space:nowrap;">
              <button type="button" class="btn-secondary btn-xs" data-snippet-view="${esc(s.name)}" data-storage="${esc(pool.id)}">View</button>
              <button type="button" class="btn-danger btn-xs" data-snippet-del="${esc(s.name)}" data-storage="${esc(pool.id)}">Remove</button>
            </td>
          </tr>`).join("") || `<tr><td colspan="3">No snippets on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "isos") {
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images</h2></div>
        <form id="upload-iso-form" class="field-row" style="margin-bottom:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO</label><input id="iso-file" name="file" type="file" accept=".iso,.img" required /></div><button type="submit" class="btn-primary" id="upload-iso-btn">Upload</button></form>
        <div id="upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div class="progress-fill" id="upload-bar-fill" style="width:0%"></div></div><span id="upload-bar-pct" class="muted">0%</span></div>
        <form id="download-iso-form" class="field-row" style="margin-bottom:12px;align-items:end;"><div class="field-group" style="margin:0;"><label>Download from URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="ubuntu.iso" /></div><button type="submit" class="btn-secondary">Download</button></form>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Action</th></tr></thead><tbody>${state.isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-iso-del="${esc(i.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No ISOs.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cttemplates") {
      const lq = (state.tplLocalSearch || "").toLowerCase();
      const filteredLocal = (state.localTemplates || []).filter((lt) => !lq || (lt.name || "").toLowerCase().includes(lq) || (lt.volid || "").toLowerCase().includes(lq));
      html = `<section class="panel"><div class="panel-head"><h2>CT Templates</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-upload">Upload</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-url">Download from URL</button>
          <button type="button" class="btn-primary btn-sm" id="open-ct-tpl-modal">Templates</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-oci">Pull OCI Image</button>
          <input id="ct-local-tpl-search" type="search" value="${esc(state.tplLocalSearch || "")}" placeholder="Search" aria-label="Filter local CT templates" style="min-height:28px;padding:0 8px;width:170px;" />
        </div></div>
        ${state.openDrawer === "tpl-upload" ? `<form id="upload-tpl-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload CT Template (.tar.xz / .tar.gz / .tar.zst)</label><input id="tpl-file" name="file" type="file" accept=".xz,.gz,.zst,.tar,.tgz" required /></div><button type="submit" id="upload-tpl-btn" class="btn-primary">Upload</button></form><div id="tpl-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="tpl-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="tpl-upload-bar-pct" class="muted">0%</span></div>` : ""}
        ${state.openDrawer === "tpl-url" ? `<form id="download-tpl-url-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Template URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="debian-13-amd64.tar.xz" /></div><button type="submit" class="btn-primary">Download</button></form>` : ""}
        ${state.openDrawer === "tpl-oci" ? `<form id="pull-oci-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;flex:1;"><label>OCI Image Reference (docker.io / ghcr.io)</label><input name="image_ref" required placeholder="docker.io/library/alpine:latest" /></div><div class="field-group" style="margin:0;"><label>Filename (opt.)</label><input name="filename" placeholder="oci-alpine-latest.tar.gz" /></div><button type="submit" class="btn-primary">Pull OCI Image</button></form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Date</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
        <tbody>${filteredLocal.map((lt) => `<tr><td><code>${esc(lt.volid || `${pool.id}:vztmpl/${lt.name}`)}</code></td><td>${lt.modified ? formatDateTime(lt.modified) : "-"}</td><td><code>${esc(lt.format)}</code></td><td>${formatBytes(lt.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-local-tpl-del="${esc(lt.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">${lq ? "No matching CT templates." : `No CT templates downloaded yet. Click <strong>Templates</strong> to browse 130+ OS &amp; TurnKey images.`}</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      html = `<section class="panel"><div class="panel-head"><h2>All Backups (Restore / File-Level Restore / Encrypt / Remote Sync)</h2><div class="action-row"><button type="button" class="btn-primary btn-xs" data-toggle-drawer="bak-upload">Upload Backup</button></div></div>
        ${state.openDrawer === "bak-upload" ? `<form id="upload-bak-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload Backup (.tar.zst / .vma.zst / .vma / .enc - Proxmox VM &amp; LXC + Cero VE)</label><input id="bak-file" name="file" type="file" accept=".zst,.gz,.xz,.tar,.tgz,.lzo,.vma,.enc" required /></div><button type="submit" id="upload-bak-btn" class="btn-primary">Upload</button></form><div id="bak-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="bak-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="bak-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Actions</th></tr></thead><tbody>${state.backups.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download${storageQS()}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button>${b.name.endsWith(".tar.zst") || b.name.endsWith(".tar.gz") ? `<button type="button" class="btn-secondary btn-xs" data-bak-files="${esc(b.name)}">File Restore</button>` : ""}${b.name.endsWith(".enc") ? "" : `<button type="button" class="btn-secondary btn-xs" data-bak-enc="${esc(b.name)}">Encrypt</button>`}<button type="button" class="btn-secondary btn-xs" data-bak-sync="${esc(b.name)}">Sync Remote</button>${b.protected ? "" : `<button type="button" class="btn-danger btn-xs" data-bak-del="${esc(b.name)}">Remove</button>`}</div></td></tr>`).join("") || `<tr><td colspan="4">No backups. Upload a <code>.tar.zst</code> / <code>vzdump-*.vma.zst</code> / <code>vzdump-lxc-*.tar.zst</code> archive or run a backup from a VM/CT.</td></tr>`}</tbody></table></div></section>
        ${state.backupFileArchive ? `<section class="panel"><div class="panel-head"><h2>File-Level Restore: <code>${esc(state.backupFileArchive)}</code></h2><button type="button" class="btn-secondary btn-xs" id="close-bak-files">Close</button></div>
          <div class="table-wrap" style="max-height:300px;overflow:auto;"><table><thead><tr><th>File Path inside Archive</th><th>Action</th></tr></thead><tbody>${(state.backupFiles || []).map((fp) => `<tr><td><code>${esc(fp)}</code></td><td><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(state.backupFileArchive)}/download-file?path=${encodeURIComponent(fp)}${storageQS() ? `&storage=${encodeURIComponent(state.scopeId)}` : ""}" download>Download</a></td></tr>`).join("") || `<tr><td colspan="2">No files listed.</td></tr>`}</tbody></table></div></section>` : ""}`;
    } else if (state.tab === "permissions") {
      html = renderObjectAclSection(`/storage/${pool.id}`, `Storage '${pool.id}' Permissions`);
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

  const mainEl = $("#main-content");
  const viewKey = `${state.scopeType}:${state.scopeId}:${state.tab}`;
  const sameView = state._lastViewKey === viewKey;
  const savedMainTop = sameView ? mainEl.scrollTop : 0;
  const savedBoxes = {};
  if (sameView) {
    mainEl.querySelectorAll("[data-scroll-key]").forEach((el) => {
      savedBoxes[el.dataset.scrollKey] = {
        top: el.scrollTop,
        left: el.scrollLeft,
        atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 24,
      };
    });
  }
  state._lastViewKey = viewKey;
  $("#main-heading").textContent = heading;
  const err = state.error ? `<div class="error-inline">${esc(state.error)}</div>` : "";
  mainEl.innerHTML = `${err}${html}`;
  if (sameView) {
    mainEl.scrollTop = savedMainTop;
    mainEl.querySelectorAll("[data-scroll-key]").forEach((el) => {
      const s = savedBoxes[el.dataset.scrollKey];
      if (!s) return;
      el.scrollTop = el.dataset.autoFollow === "1" && s.atBottom ? el.scrollHeight : s.top;
      el.scrollLeft = s.left;
    });
  } else {
    mainEl.scrollTop = 0;
  }
  syncVmNetModeFields($("#edit-vm-form"));
  syncCtNetModeFields($("#ct-edit-form"));
}

function syncVmNetModeFields(form) {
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

function syncCtNetModeFields(form) {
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
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-popout-shell="${esc(target)}">Pop-out</button>
          <button type="button" class="btn-secondary btn-sm" id="shell-connect-btn">Reconnect</button>
        </div>
      </div>
      <div id="shell-output-box" class="shell-box">${esc(state.shellOutput || "Connecting to terminal...")}</div>
      <form id="shell-input-form" class="action-row" hidden>
        <input id="shell-cmd-input" type="text" placeholder="Offline fallback: type command and press Enter..." style="flex:1;min-height:34px;padding:4px 10px;font-family:var(--font-mono);" />
        <button type="submit" class="btn-primary btn-sm">Send</button>
      </form>
    </section>`;
}

async function connectShell(target) {
  closeActiveConsoles();
  state.shellTarget = target;
  state.shellOutput = "";
  const box = $("#shell-output-box");
  const fallbackForm = $("#shell-input-form");
  if (!box) return;

  const fitCols = Math.max(52, Math.floor(((box.clientWidth || 720) - 24) / 8.2));
  const fitRows = Math.max(18, Math.floor(((box.clientHeight || 420) - 16) / 17.5));

  // Load offline Debian libjs-xterm (/xterm/*) or CDN before connecting WebSocket so early output renders cleanly
  let usingXterm = false;
  let term = null;
  const loadScript = (src) => new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
  const ensureXtermCss = (href) => {
    let link = document.getElementById("xterm-css");
    if (!link) {
      link = document.createElement("link");
      link.id = "xterm-css";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    if (link.href !== href) link.href = href;
  };
  try {
    let TermCtor = window.Terminal;
    if (!TermCtor) {
      try {
        ensureXtermCss("/xterm/xterm.css");
        await loadScript("/xterm/xterm.js");
        TermCtor = window.Terminal;
      } catch {}
    }
    if (!TermCtor) {
      ensureXtermCss("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.css");
      const mod = await import("https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/+esm");
      TermCtor = mod.Terminal;
    }
    if (TermCtor) {
      box.innerHTML = "";
      box.className = "xterm-host";
      if (fallbackForm) fallbackForm.hidden = true;
      term = new TermCtor({
        cursorBlink: true,
        fontFamily: "IBM Plex Mono, monospace",
        fontSize: 13,
        cols: fitCols,
        rows: fitRows,
        theme: { background: "#060911", foreground: "#f5f7fa", cursor: "#17e8c4" },
      });
      xtermTerm = term;
      term.open(box);
      term.focus();
      usingXterm = true;
    }
  } catch {
    if (fallbackForm) fallbackForm.hidden = false;
  }
  if (!usingXterm && fallbackForm) fallbackForm.hidden = false;

  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${window.location.host}/api/v1/shell/ws?target=${encodeURIComponent(target)}&cols=${fitCols}&rows=${fitRows}`);
  shellWs = ws;
  if (usingXterm && term) {
    term.onData((d) => { if (ws === shellWs && ws.readyState === WebSocket.OPEN) ws.send(d); });
    if (typeof ResizeObserver !== "undefined") {
      let rTimer = null;
      shellResizeObs = new ResizeObserver(() => {
        if (ws !== shellWs || term !== xtermTerm) return;
        clearTimeout(rTimer);
        rTimer = setTimeout(() => {
          const c = Math.max(52, Math.floor(((box.clientWidth || 720) - 24) / 8.2));
          const r = Math.max(18, Math.floor(((box.clientHeight || 420) - 16) / 17.5));
          try { term.resize(c, r); } catch {}
          if (ws === shellWs && ws.readyState === WebSocket.OPEN) {
            ws.send(`\x1bcero-resize:${c}x${r}`);
          }
        }, 120);
      });
      shellResizeObs.observe(box);
    }
  }

  ws.onopen = () => {
    if (ws !== shellWs) return;
    if (!usingXterm) appendShell(`[Connected to ${target}]\n`);
  };
  ws.onmessage = (ev) => {
    if (ws !== shellWs) return;
    if (usingXterm && term && term === xtermTerm) term.write(ev.data);
    else appendShell(ev.data);
  };
  ws.onclose = () => {
    if (ws !== shellWs) return;
    if (usingXterm && term && term === xtermTerm) term.writeln("\r\n\x1b[33m[Session closed - click Reconnect]\x1b[0m");
    else appendShell("\n[Disconnected]\n");
  };
}

async function loadRfbClass() {
  try {
    const localMod = await import("/novnc/core/rfb.js");
    if (localMod?.default) return localMod.default;
  } catch {}
  const cdnMod = await import("https://cdn.jsdelivr.net/npm/@novnc/novnc@1.5.0/core/rfb.js");
  return cdnMod.default;
}

async function connectInlineVnc(vmId, peerNode = "") {
  closeActiveConsoles();
  if (state.shellTarget) {
    state.shellTarget = "";
    renderMain();
  }
  const screen = $("#inline-vnc-screen");
  const status = $("#inline-vnc-status");
  if (!screen) return;
  screen.innerHTML = "";
  if (status) status.textContent = "Connecting to noVNC...";
  try {
    const RFB = await loadRfbClass();
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = peerNode ? `?node=${encodeURIComponent(peerNode)}` : "";
    inlineRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc${qs}`);
    inlineRfb.scaleViewport = true;
    inlineRfb.resizeSession = true;
    inlineRfb.addEventListener("connect", () => { if (status) status.textContent = `Connected inline to VM ${vmId}${peerNode ? ` (${peerNode})` : ""}`; });
    inlineRfb.addEventListener("disconnect", () => { if (status) status.textContent = "Disconnected."; });
  } catch (err) {
    if (status) status.textContent = `noVNC unavailable (${err.message}). Install Debian 'novnc' package for offline console.`;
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

async function openVncConsole(vmId, vmName, peerNode = "") {
  const modal = $("#vnc-modal");
  const screen = $("#vnc-screen");
  const status = $("#vnc-status");
  state.activeVnc = { id: vmId, name: vmName, node: peerNode };
  $("#vnc-modal-title").textContent = `Console: VM ${vmId} (${vmName})${peerNode ? ` @ ${peerNode}` : ""}`;
  screen.innerHTML = "";
  status.textContent = "Connecting to WebSocket VNC...";
  modal.showModal();
  try {
    const RFB = await loadRfbClass();
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const qs = peerNode ? `?node=${encodeURIComponent(peerNode)}` : "";
    activeRfb = new RFB(screen, `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc${qs}`);
    activeRfb.scaleViewport = true;
    activeRfb.resizeSession = true;
    activeRfb.addEventListener("connect", () => { status.textContent = `Connected to VM ${vmId}${peerNode ? ` (${peerNode})` : ""}`; });
    activeRfb.addEventListener("disconnect", () => { status.textContent = "Disconnected."; });
  } catch (err) {
    status.textContent = `noVNC unavailable (${err.message}). Install Debian 'novnc' package for offline console.`;
  }
}

function renderSearchPopover(query) {
  const pop = $("#global-search-popover");
  if (!pop) return;
  const q = String(query || "").trim().toLowerCase();
  if (!q) {
    pop.hidden = true;
    pop.innerHTML = "";
    return;
  }
  const host = state.telemetry?.hostname || "cerove";
  const results = [];
  if (host.toLowerCase().includes(q) || "node".includes(q)) {
    results.push({ scope: "node", id: host, badge: "Node", label: host, sub: "Local Hypervisor Node" });
  }
  for (const v of state.vms) {
    const tagStr = (v.tags || []).join(",");
    if (String(v.id).includes(q) || (v.name || "").toLowerCase().includes(q) || tagStr.toLowerCase().includes(q)) {
      results.push({ scope: "vm", id: String(v.id), badge: `VM ${v.id}`, label: v.name, sub: `${v.status}${tagStr ? ` · ${tagStr}` : ""}` });
    }
  }
  for (const c of state.containers) {
    const cid = c.ctid || 100;
    const tagStr = (c.tags || []).join(",");
    if (String(cid).includes(q) || (c.name || "").toLowerCase().includes(q) || tagStr.toLowerCase().includes(q)) {
      results.push({ scope: "ct", id: c.name, badge: `CT ${cid}`, label: c.name, sub: `${c.state}${tagStr ? ` · ${tagStr}` : ""}` });
    }
  }
  for (const p of state.pools) {
    if ((p.id || "").toLowerCase().includes(q) || (p.kind || "").toLowerCase().includes(q)) {
      results.push({ scope: "storage", id: p.id, badge: `Storage (${p.kind})`, label: p.id, sub: p.mountpoint || p.target });
    }
  }
  for (const peer of state.clusterPeers || []) {
    if ((peer.name || "").toLowerCase().includes(q)) {
      results.push({ scope: "peernode", id: peer.name, badge: "Peer Node", label: peer.name, sub: peer.online ? "Online" : "Offline" });
    }
    for (const pv of peer.vms || []) {
      if (String(pv.id).includes(q) || (pv.name || "").toLowerCase().includes(q)) {
        results.push({ scope: "peervm", id: `${peer.name}::${pv.id}`, badge: `Peer VM ${pv.id}`, label: pv.name, sub: `@${peer.name} (${pv.status})` });
      }
    }
    for (const pc of peer.containers || []) {
      if (String(pc.ctid || 100).includes(q) || (pc.name || "").toLowerCase().includes(q)) {
        results.push({ scope: "peerct", id: `${peer.name}::${pc.name}`, badge: `Peer CT ${pc.ctid || 100}`, label: pc.name, sub: `@${peer.name} (${pc.state})` });
      }
    }
    for (const pp of peer.pools || []) {
      if ((pp.id || "").toLowerCase().includes(q) || (pp.kind || "").toLowerCase().includes(q)) {
        results.push({ scope: "peerstorage", id: `${peer.name}::${pp.id}`, badge: `Storage (${pp.kind})`, label: `${pp.id} (${peer.name})`, sub: pp.mountpoint || pp.target });
      }
    }
  }
  if (!results.length) {
    pop.innerHTML = `<div class="muted" style="padding:8px 10px;font-size:0.78rem;">No matching VM, CT, ID, tag, storage, or node.</div>`;
    pop.hidden = false;
    return;
  }
  pop.innerHTML = results
    .slice(0, 12)
    .map(
      (r) => `<button type="button" class="search-hit" data-scope="${esc(r.scope)}" data-id="${esc(r.id)}" style="display:flex;justify-content:space-between;align-items:center;width:100%;padding:6px 10px;border:none;background:transparent;text-align:left;cursor:pointer;border-bottom:1px solid var(--border);">
        <span><strong>${esc(r.badge)}</strong> &middot; ${esc(r.label)}</span>
        <span class="muted" style="font-size:0.74rem;">${esc(r.sub)}</span>
      </button>`
    )
    .join("");
  pop.hidden = false;
}

async function openTaskViewer(taskId, taskNode = "") {
  if (state.taskPollTimer) { clearTimeout(state.taskPollTimer); state.taskPollTimer = null; }
  const localHost = state.telemetry?.hostname || "cerove";
  const effectiveNode = taskNode || state.activeTaskNode || "";
  const isPeerTask = effectiveNode && effectiveNode !== localHost;
  state.activeTaskId = taskId;
  state.activeTaskNode = isPeerTask ? effectiveNode : "";
  const modal = $("#task-viewer-modal");
  const body = $("#tv-body");
  const stopBtn = $("#tv-stop-btn");
  if (!modal || !body) return;
  if (!modal.open) {
    body.innerHTML = "Loading UPID task metadata &amp; output log...";
    if (stopBtn) stopBtn.hidden = true;
    modal.showModal();
  }
  const renderTaskBody = async () => {
    try {
      const res = isPeerTask
        ? await api("/cluster/proxy", "POST", { node: effectiveNode, method: "GET", path: `/api/v1/tasks/${encodeURIComponent(taskId)}` })
        : await api(`/tasks/${encodeURIComponent(taskId)}`);
      const tk = res.data || {};
      const lines = res.log || [];
      if (stopBtn) stopBtn.hidden = tk.status !== "running";
      const dur = tk.finished_at && tk.started_at ? `${Math.max(0, tk.finished_at - tk.started_at)}s` : (tk.status === "running" ? "running..." : "-");
      body.innerHTML = `
        <div class="table-wrap" style="margin-bottom:10px;"><table class="kv-table"><tbody>
          <tr><td>UPID</td><td><code>${esc(tk.id || taskId)}</code></td></tr>
          <tr><td>Node / User</td><td><strong>${esc(tk.node || effectiveNode || localHost)}</strong> &middot; <code>${esc(tk.user || "root")}</code></td></tr>
          <tr><td>Action / Target</td><td><code>${esc(tk.action || "-")}</code> on <code>${esc(tk.target || "-")}</code></td></tr>
          <tr><td>Status / Duration</td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : "stopped"}">${esc(tk.status || "-")}</span> (${dur})</td></tr>
          <tr><td>Start Time</td><td>${tk.started_at ? new Date(tk.started_at * 1000).toLocaleString() : "-"}</td></tr>
        </tbody></table></div>
        <div class="metric-label"><span>Task Output Log</span></div>
        <div class="shell-box" style="height:260px;">${esc(lines.join("\n") || tk.output || "No output lines recorded.")}</div>`;
      if (tk.status === "running" && modal.open && state.activeTaskId === taskId) {
        state.taskPollTimer = setTimeout(renderTaskBody, 1500);
      } else {
        state.taskPollTimer = null;
      }
    } catch (err) {
      body.innerHTML = `<div class="error-inline">${esc(err.message)}</div>`;
      state.taskPollTimer = null;
    }
  };
  await renderTaskBody();
}

function bindEvents() {
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const realmVal = String(fd.get("realm") || "pam");
    if (realmVal.startsWith("oidc:")) {
      const oidcRealm = realmVal.slice(5);
      window.location.href = `/api/v1/auth/oidc/start?realm=${encodeURIComponent(oidcRealm)}`;
      return;
    }
    $("#login-error").hidden = true;
    const uname = String(fd.get("username") || "root").trim();
    try {
      const loginRes = await api("/auth/login", "POST", {
        username: uname,
        password: String(fd.get("password")),
        totp_code: String(fd.get("totp_code") || ""),
        realm: realmVal,
      });
      if ($("#login-save-user")?.checked) localStorage.setItem("cero-saved-user", uname);
      else localStorage.removeItem("cero-saved-user");
      $("#login-totp-group").hidden = true;
      $("#login-pass").value = "";
      if ($("#login-totp")) $("#login-totp").value = "";
      authEpoch += 1;
      state.refreshing = false;
      state.authChecked = true;
      if (loginRes.username) state.currentUser = loginRes.username;
      if (loginRes.role) state.currentRole = loginRes.role;
      state.authed = true;
      renderAuth();
      await refreshAll();
      maybeEnterPopoutMode();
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
    authEpoch += 1;
    state.refreshing = false;
    state.authChecked = true;
    state.authed = false;
    state.scopeType = "datacenter";
    state.scopeId = "datacenter";
    state.tab = "summary";
    state.lastCreatedToken = "";
    state.lastTotpSecret = "";
    state.lastRecoveryCodes = [];
    state.clusterPeers = [];
    try { sessionStorage.removeItem("cero-cluster-peers"); } catch {}
    closeActiveConsoles();
    renderAuth();
    await api("/auth/logout", "POST").catch(() => {});
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($("#vnc-modal")?.open && activeRfb) return;
      if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; }
      const pop = $("#global-search-popover");
      if (pop) pop.hidden = true;
      const menu = $("#tree-ctx-menu");
      if (menu) menu.hidden = true;
    }
    if ((e.key === "Enter" || e.key === " ") && e.target.closest) {
      const row = e.target.closest("tr[data-task-view]");
      if (row && row.dataset.taskView) {
        e.preventDefault();
        openTaskViewer(row.dataset.taskView, row.dataset.taskNode || "");
        return;
      }
      const scRow = e.target.closest("tr[data-scope]");
      if (scRow && scRow.dataset.scope) {
        e.preventDefault();
        state.scopeType = scRow.dataset.scope;
        state.scopeId = scRow.dataset.id || "";
        state.tab = "summary";
        renderAll();
        refreshLazyTabs();
        return;
      }
    }
    const ctxMenu = $("#tree-ctx-menu");
    if (ctxMenu && !ctxMenu.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const items = [...ctxMenu.querySelectorAll("button.ctx-menu-item")].filter((b) => !b.hidden);
      if (items.length) {
        e.preventDefault();
        const curIdx = items.indexOf(document.activeElement);
        const nextIdx = e.key === "ArrowDown"
          ? (curIdx + 1) % items.length
          : (curIdx <= 0 ? items.length - 1 : curIdx - 1);
        items[nextIdx].focus();
      }
    }
  });

  $("#toggle-dock-btn").addEventListener("click", () => {
    state.dockCollapsed = !state.dockCollapsed;
    $("#app-shell").classList.toggle("dock-collapsed", state.dockCollapsed);
    saveUiPref("cero-dock-collapsed", state.dockCollapsed);
  });

  $("#tree-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderTree();
    renderSearchPopover(e.target.value);
  });
  $("#tree-search").addEventListener("focus", (e) => {
    if (e.target.value.trim()) renderSearchPopover(e.target.value);
  });

  function getSelectedTpl() {
    return (state.lxcTemplates || []).find((t) => t.id === state.selectedTplId) || null;
  }

  function renderTplDetail() {
    const sel = getSelectedTpl();
    const box = $("#ct-tpl-detail");
    const dlBtn = $("#ct-tpl-download-btn");
    if (dlBtn) dlBtn.disabled = !sel;
    if (!box) return;
    if (!sel) {
      box.innerHTML = `<span class="muted">Select a template row above to inspect package details and description.</span>`;
      return;
    }
    const metaParts = [
      sel.section ? `Section: ${sel.section}` : "",
      sel.source ? `Source: ${sel.source}` : "",
      sel.arch ? `Arch: ${sel.arch}` : "",
      sel.cached ? `Cached (${formatBytes(sel.size_bytes)})` : "Not cached locally",
    ].filter(Boolean).join(" · ");
    box.innerHTML = `<strong>${esc(sel.package || sel.id)}</strong> <span class="muted">${esc(sel.version || sel.release)}</span><br><span class="muted" style="font-size:0.76rem;">${esc(metaParts)}</span><br>${esc(sel.description || sel.headline || sel.id)}`;
  }

  function renderTplCatalog() {
    const q = (state.tplSearch || "").toLowerCase();
    const secSel = $("#ct-tpl-section");
    if (secSel) {
      const secs = ["all", ...Array.from(new Set((state.lxcTemplates || []).map((t) => t.section || "system").filter(Boolean))).sort()];
      const cur = state.tplSection || "all";
      secSel.innerHTML = secs.map((s) => `<option value="${esc(s)}" ${cur === s ? "selected" : ""}>${s === "all" ? "All" : esc(s)}</option>`).join("");
    }
    const secFilter = state.tplSection || "all";
    const filtered = (state.lxcTemplates || []).filter((t) => {
      if (secFilter !== "all" && (t.section || "system") !== secFilter) return false;
      if (!q) return true;
      return [t.id, t.package, t.dist, t.release, t.version, t.headline, t.description].some((f) => String(f || "").toLowerCase().includes(q));
    });
    if (state.selectedTplId && !filtered.some((t) => t.id === state.selectedTplId)) {
      state.selectedTplId = "";
    }
    const rows = filtered.map((t) => {
      const selCls = t.id === state.selectedTplId ? "hw-row-selected" : "";
      return `<tr class="${selCls}" data-tpl-select="${esc(t.id)}" tabindex="0" role="button" aria-pressed="${t.id === state.selectedTplId ? "true" : "false"}">
        <td>lxc</td>
        <td><code>${esc(t.package || t.id)}</code></td>
        <td><code>${esc(t.version || t.release)}</code></td>
        <td>${esc(t.headline || t.id)}</td>
        <td>${t.cached ? `<span class="status-tag status-running">${formatBytes(t.size_bytes)}</span>` : `<span class="muted">Available</span>`}</td>
      </tr>`;
    });
    const tbody = $("#ct-tpl-catalog-body");
    if (tbody) tbody.innerHTML = rows.join("") || `<tr><td colspan="5">No matching templates.</td></tr>`;
    if ($("#ct-tpl-count")) $("#ct-tpl-count").textContent = `${filtered.length} / ${(state.lxcTemplates || []).length} templates`;
    const tgt = state.tplModalTarget;
    if ($("#ct-tpl-target-badge")) $("#ct-tpl-target-badge").textContent = tgt?.peerNode ? `${tgt.peerNode}:${tgt.storageId}` : (tgt?.storageId || state.scopeId || "local");
    renderTplDetail();
  }

  async function downloadSelectedTemplate(tpl) {
    if (!tpl) return;
    const tgt = state.tplModalTarget;
    const stId = tgt?.storageId || (state.scopeType === "storage" ? state.scopeId : "local");
    const stQs = stId ? `?storage=${encodeURIComponent(stId)}` : "";
    const payload = {
      dist: tpl.dist || "",
      release: tpl.release || "",
      url: tpl.download_url || "",
      filename: tpl.download_url ? (tpl.id || "") : "",
    };
    $("#ct-tpl-modal")?.close();
    flash(`Downloading CT template ${tpl.package || tpl.id}...`);
    try {
      if (tgt?.peerNode) {
        await api("/cluster/proxy", "POST", {
          node: tgt.peerNode,
          method: "POST",
          path: `/api/v1/storage/lxc-templates/download${stQs}`,
          body: payload,
        });
      } else {
        await api(`/storage/lxc-templates/download${stQs}`, "POST", payload);
      }
      flash(`Downloaded ${tpl.package || tpl.id}.`);
      await refreshAll();
    } catch (err) {
      state.error = err.message;
      renderMain();
    }
  }

  $("#ct-tpl-search")?.addEventListener("input", (e) => {
    state.tplSearch = e.target.value;
    renderTplCatalog();
  });
  $("#ct-tpl-section")?.addEventListener("change", (e) => {
    state.tplSection = e.target.value || "all";
    renderTplCatalog();
  });
  $("#ct-tpl-download-btn")?.addEventListener("click", () => {
    downloadSelectedTemplate(getSelectedTpl());
  });
  $("#ct-tpl-catalog-body")?.addEventListener("dblclick", (e) => {
    const tr = e.target.closest("[data-tpl-select]");
    if (!tr) return;
    state.selectedTplId = tr.dataset.tplSelect;
    downloadSelectedTemplate(getSelectedTpl());
  });
  $("#ct-tpl-catalog-body")?.addEventListener("keydown", (e) => {
    const tr = e.target.closest("[data-tpl-select]");
    if (!tr) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      const id = tr.dataset.tplSelect;
      if (e.key === "Enter" && state.selectedTplId === id) {
        downloadSelectedTemplate(getSelectedTpl());
        return;
      }
      state.selectedTplId = id;
      renderTplCatalog();
      document.querySelector(`#ct-tpl-catalog-body tr[data-tpl-select="${CSS.escape(id)}"]`)?.focus();
    }
  });
  $("#ct-tpl-update-btn")?.addEventListener("click", async () => {
    const btn = $("#ct-tpl-update-btn");
    const statusEl = $("#ct-tpl-modal-status");
    const tgt = state.tplModalTarget;
    const stId = tgt?.storageId || (state.scopeType === "storage" ? state.scopeId : "local");
    const stQs = stId ? `?storage=${encodeURIComponent(stId)}` : "";
    if (btn) { btn.disabled = true; btn.textContent = "Updating..."; }
    if (statusEl) statusEl.textContent = "Fetching Proxmox, TurnKey & LXC indexes...";
    try {
      const r = tgt?.peerNode
        ? await api("/cluster/proxy", "POST", { node: tgt.peerNode, method: "POST", path: `/api/v1/storage/lxc-templates/update${stQs}` })
        : await api(`/storage/lxc-templates/update${stQs}`, "POST");
      state.lxcTemplates = r.data || state.lxcTemplates || [];
      if (r.local) state.localTemplates = r.local;
      if (statusEl) statusEl.textContent = `Updated catalog (${r.count || state.lxcTemplates.length} templates).`;
      renderTplCatalog();
    } catch (err) {
      if (statusEl) statusEl.textContent = `Update failed: ${err.message}`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Update"; }
    }
  });
  $("#main-content")?.addEventListener("input", (e) => {
    if (e.target.id === "ct-local-tpl-search") {
      state.tplLocalSearch = e.target.value;
      renderMain();
      const inp = $("#ct-local-tpl-search");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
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
  $("#vnc-modal")?.addEventListener("cancel", (ev) => { if (activeRfb) ev.preventDefault(); });
  $("#vnc-modal")?.addEventListener("close", () => { if (activeRfb) { try { activeRfb.disconnect(); } catch {} activeRfb = null; } });
  $("#task-viewer-modal")?.addEventListener("close", () => {
    if (state.taskPollTimer) { clearTimeout(state.taskPollTimer); state.taskPollTimer = null; }
    state.activeTaskId = null;
    state.activeTaskNode = "";
  });
  $("#vnc-cad-btn").addEventListener("click", () => { if (activeRfb) activeRfb.sendCtrlAltDel(); });
  $("#vnc-keys-sel")?.addEventListener("change", (ev) => {
    if (ev.target.value && activeRfb) sendRfbCombo(activeRfb, ev.target.value);
    ev.target.value = "";
  });
  $("#vnc-clip-btn")?.addEventListener("click", async () => {
    if (!activeRfb) return;
    const txt = await uiPrompt("Clipboard", "Send clipboard text to VM:", "");
    if (txt !== null) activeRfb.clipboardPasteFrom(txt);
  });
  $("#vnc-popout-btn")?.addEventListener("click", () => {
    const v = state.activeVnc;
    if (!v) return;
    const qs = v.node ? `&node=${encodeURIComponent(v.node)}` : "";
    window.open(`/?vnc=${encodeURIComponent(v.id)}${qs}`, "_blank", "width=1024,height=720");
  });
  $("#vnc-scale-btn")?.addEventListener("click", () => {
    if (!activeRfb) return;
    activeRfb.scaleViewport = !activeRfb.scaleViewport;
    flash(`VNC scaling: ${activeRfb.scaleViewport ? "On" : "Off"}`);
  });
  $("#vnc-fs-btn")?.addEventListener("click", () => {
    $("#vnc-screen")?.requestFullscreen?.().catch(() => {});
  });

  function clusterNodeOptions(selectedNode = "") {
    const localHost = state.telemetry?.hostname || "cerove";
    const defNode = selectedNode || (state.scopeType === "peernode" ? state.scopeId : localHost);
    const nodes = [localHost, ...(state.clusterPeers || []).filter((p) => p.online).map((p) => p.name)];
    return [...new Set(nodes)].map((n) => `<option value="${esc(n)}" ${n === defNode ? "selected" : ""}>${esc(n)}</option>`).join("");
  }

  function validateWizardStep(panelSelector) {
    const panel = document.querySelector(panelSelector);
    if (!panel) return true;
    for (const el of panel.querySelectorAll("input, select, textarea")) {
      if (!el.disabled && !el.checkValidity()) {
        el.reportValidity();
        return false;
      }
    }
    return true;
  }

  async function loadVmWizardNodeResources(targetNode) {
    const localHost = state.telemetry?.hostname || "cerove";
    const isPeer = Boolean(targetNode && targetNode !== localHost);
    const peer = isPeer ? (state.clusterPeers || []).find((p) => p.name === targetNode) : null;
    const bridges = peer?.telemetry?.bridges?.length ? peer.telemetry.bridges : (state.telemetry?.bridges || ["vmbr0"]);
    const pools = peer?.pools?.length ? peer.pools : (state.pools.length ? state.pools : [{ id: "local" }]);
    if ($("#vm-bridge")) $("#vm-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    const poolOpts = pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}${p.kind ? ` (${esc(p.kind)})` : ""}</option>`).join("");
    if ($("#vm-iso-storage")) $("#vm-iso-storage").innerHTML = poolOpts;
    if ($("#vm-disk-storage")) $("#vm-disk-storage").innerHTML = poolOpts;
    const r = isPeer
      ? await api("/cluster/proxy", "POST", { node: targetNode, method: "GET", path: "/api/v1/storage/isos" }).catch(() => ({ data: [] }))
      : await api("/storage/isos").catch(() => ({ data: [] }));
    state.isos = r.data || [];
    if ($("#vm-iso")) {
      $("#vm-iso").innerHTML = [`<option value="">-- Select ISO image --</option>`, ...state.isos.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${formatBytes(i.size_bytes)})</option>`)].join("");
    }
  }

  async function loadCtWizardNodeResources(targetNode) {
    const localHost = state.telemetry?.hostname || "cerove";
    const isPeer = Boolean(targetNode && targetNode !== localHost);
    const peer = isPeer ? (state.clusterPeers || []).find((p) => p.name === targetNode) : null;
    const bridges = peer?.telemetry?.bridges?.length ? peer.telemetry.bridges : (state.telemetry?.bridges || ["vmbr0"]);
    const pools = peer?.pools?.length ? peer.pools : (state.pools.length ? state.pools : [{ id: "local" }]);
    if ($("#ct-bridge")) $("#ct-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    const poolOpts = pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join("");
    if ($("#ct-tpl-storage")) $("#ct-tpl-storage").innerHTML = poolOpts;
    if ($("#ct-disk-storage")) $("#ct-disk-storage").innerHTML = poolOpts;
    const r = isPeer
      ? await api("/cluster/proxy", "POST", { node: targetNode, method: "GET", path: "/api/v1/storage/lxc-templates" }).catch(() => ({ data: [], local: [] }))
      : await api("/storage/lxc-templates").catch(() => ({ data: [], local: [] }));
    state.lxcTemplates = r.data || state.lxcTemplates || [];
    state.localTemplates = r.local || [];
    renderCtTemplateSelect();
  }

  $("#open-vm-modal-btn").addEventListener("click", openCreateVmModal);
  async function openCreateVmModal(overrideNode = "") {
    if (!state.rpools.length) {
      const rp = await api("/resource-pools").catch(() => ({ data: [] }));
      state.rpools = rp.data || [];
    }
    if ($("#vm-node")) $("#vm-node").innerHTML = clusterNodeOptions(overrideNode);
    const selNode = $("#vm-node")?.value || state.telemetry?.hostname || "cerove";
    await loadVmWizardNodeResources(selNode);
    if ($("#vm-rpool")) $("#vm-rpool").innerHTML = [`<option value="">None</option>`, ...state.rpools.map((r) => `<option value="${esc(r.id)}">${esc(r.id)}</option>`)].join("");
    const isoRadio = $("#create-vm-form")?.querySelector('input[name="os_media"][value="iso"]');
    if (isoRadio) isoRadio.checked = true;
    if ($("#vm-iso-row")) $("#vm-iso-row").style.opacity = "1";
    $("#vm-iso").disabled = false;
    $("#vm-iso-storage").disabled = false;
    if ($("#vm-net-mode")) $("#vm-net-mode").value = "bridge";
    syncVmNetModeFields($("#create-vm-form"));
    $("#vm-error").hidden = true;
    setWizStep(0);
    $("#vm-modal").showModal();
  }
  function renderCtTemplateSelect() {
    const localOpts = (state.localTemplates || [])
      .map((lt) => `<option value="local:${esc(lt.name)}">${esc(lt.volid || lt.name)} (${formatBytes(lt.size_bytes)})</option>`)
      .join("");
    const tpls = (state.lxcTemplates || []).length
      ? state.lxcTemplates
      : [
          { id: "debian-trixie-amd64", dist: "debian", release: "trixie", package: "debian-trixie", cached: false, source: "builtin" },
          { id: "ubuntu-noble-amd64", dist: "ubuntu", release: "noble", package: "ubuntu-noble", cached: false, source: "builtin" },
          { id: "alpine-3.21-amd64", dist: "alpine", release: "3.21", package: "alpine-3.21", cached: false, source: "builtin" },
        ];
    const catalogOpts = tpls
      .filter((tpl) => !tpl.cached && (!tpl.download_url || tpl.source === "linuxcontainers" || tpl.source === "builtin"))
      .map((tpl) => `<option value="${esc(tpl.dist)}|${esc(tpl.release)}">${esc(tpl.package || tpl.id)} [Auto-Download]</option>`)
      .join("");
    $("#ct-template").innerHTML = `${localOpts ? `<optgroup label="Local Uploaded / Downloaded Templates (vztmpl)">${localOpts}</optgroup>` : ""}<optgroup label="Online Catalog (images.linuxcontainers.org)">${catalogOpts}</optgroup>`;
  }

  $("#open-ct-modal-btn").addEventListener("click", openCreateCtModal);
  async function openCreateCtModal(overrideNode = "") {
    if (!state.rpools.length) {
      const rp = await api("/resource-pools").catch(() => ({ data: [] }));
      state.rpools = rp.data || [];
    }
    if ($("#ct-node")) $("#ct-node").innerHTML = clusterNodeOptions(overrideNode);
    const selNode = $("#ct-node")?.value || state.telemetry?.hostname || "cerove";
    await loadCtWizardNodeResources(selNode);
    if ($("#ct-rpool")) $("#ct-rpool").innerHTML = [`<option value="">None</option>`, ...state.rpools.map((r) => `<option value="${esc(r.id)}">${esc(r.id)}</option>`)].join("");
    $("#ct-error").hidden = true;
    const isStatic4 = $("#create-ct-form")?.querySelector('input[name="ct_ip4_mode"]:checked')?.value === "static";
    if ($("#ct-ip4-row")) $("#ct-ip4-row").style.opacity = isStatic4 ? "1" : "0.55";
    if ($("#ct-ip")) $("#ct-ip").disabled = !isStatic4;
    if ($("#ct-gw")) $("#ct-gw").disabled = !isStatic4;
    if ($("#ct-net-mode")) $("#ct-net-mode").value = "bridge";
    syncCtNetModeFields($("#create-ct-form"));
    setCtWizStep(0);
    $("#ct-modal").showModal();
  }

  function setCtWizStep(step) {
    const nextStep = Math.max(0, Math.min(7, step));
    if (nextStep > (state.ctWizStep || 0) && !validateWizardStep(`[data-ctwiz-panel="${state.ctWizStep || 0}"]`)) return;
    state.ctWizStep = nextStep;
    document.querySelectorAll("[data-ctwiz-step]").forEach((b) => b.classList.toggle("active", Number(b.dataset.ctwizStep) === state.ctWizStep));
    document.querySelectorAll("[data-ctwiz-panel]").forEach((p) => { p.hidden = Number(p.dataset.ctwizPanel) !== state.ctWizStep; });
    $("#ctwiz-back-btn").disabled = state.ctWizStep === 0;
    $("#ctwiz-next-btn").hidden = state.ctWizStep === 7;
    $("#ctwiz-finish-btn").hidden = state.ctWizStep !== 7;
    if (state.ctWizStep === 7) {
      const fd = new FormData($("#create-ct-form"));
      const tplRaw = String(fd.get("template") || "debian|trixie");
      const tplLabel = tplRaw.startsWith("local:") ? tplRaw.slice(6) : tplRaw.replace("|", " / ");
      const rows = [
        ["Node", fd.get("node") || state.telemetry?.hostname || "local"],
        ["CT ID", fd.get("ctid") || "Auto"],
        ["Hostname", fd.get("name") || "-"],
        ["Resource Pool", fd.get("resource_pool") || "None"],
        ["Tags", fd.get("tags") || "-"],
        ["Template", `${fd.get("tpl_storage") || "local"}: ${tplLabel}`],
        ["Root Disk", `${fd.get("disk_storage") || "local"} (${fd.get("disk_gb") || 8} GiB)`],
        ["CPU", `${fd.get("cores")} core(s)${Number(fd.get("cpu_limit") || 0) ? ` (limit ${fd.get("cpu_limit")})` : ""}`],
        ["Memory / Swap", `${fd.get("memory_mb")} MiB / ${fd.get("swap_mb")} MiB`],
        ["Network", (() => {
          const nm = String(fd.get("net_mode") || "bridge");
          if (nm === "none") return "None (No NIC)";
          const brLabel = nm === "nat" ? "NAT (ceronat0)" : `${fd.get("bridge")}${fd.get("vlan") ? ` (VLAN ${fd.get("vlan")})` : ""}`;
          return `${brLabel} · ${fd.get("ct_ip4_mode") === "static" && fd.get("ip_cidr") ? `${fd.get("ip_cidr")} gw ${fd.get("gateway") || "-"}` : "DHCP"}${fd.get("ipv6_cidr") ? ` · IPv6 ${fd.get("ipv6_cidr")}` : ""}${fd.get("rate_mbps") ? ` · ${fd.get("rate_mbps")} MB/s` : ""}`;
        })()],
        ["DNS", `${fd.get("searchdomain") ? `domain=${fd.get("searchdomain")} ` : ""}${fd.get("dns") || "Host default"}`],
        ["SSH Key", String(fd.get("ssh_key") || "").trim() ? "Configured" : "None"],
        ["Start at Boot", `${fd.get("onboot") === "1" ? "Yes" : "No"} (order ${fd.get("startup_order") || 0})`],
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
    const nextStep = Math.max(0, Math.min(7, step));
    if (nextStep > (state.wizStep || 0) && !validateWizardStep(`[data-wiz-panel="${state.wizStep || 0}"]`)) return;
    state.wizStep = nextStep;
    document.querySelectorAll("[data-wiz-step]").forEach((b) => b.classList.toggle("active", Number(b.dataset.wizStep) === state.wizStep));
    document.querySelectorAll("[data-wiz-panel]").forEach((p) => { p.hidden = Number(p.dataset.wizPanel) !== state.wizStep; });
    $("#wiz-back-btn").disabled = state.wizStep === 0;
    $("#wiz-next-btn").hidden = state.wizStep === 7;
    $("#wiz-finish-btn").hidden = state.wizStep !== 7;
    if (state.wizStep === 7) {
      const fd = new FormData($("#create-vm-form"));
      const rows = [
        ["Node", fd.get("node") || state.telemetry?.hostname || "local"],
        ["VM ID", fd.get("id") || "Auto"],
        ["Name", fd.get("name") || "-"],
        ["Resource Pool", fd.get("resource_pool") || "None"],
        ["Tags / Order", `${fd.get("tags") || "-"} (order ${fd.get("startup_order") || 0}, delay ${fd.get("startup_delay") || 0}s)`],
        ["ISO", fd.get("os_media") === "none" ? "Do not use any media" : (fd.get("iso") || "None")],
        ["OS / BIOS", `${fd.get("os_type") || "linux"} · ${fd.get("machine")} / ${fd.get("bios")}${fd.get("secure_boot") === "1" ? " (Secure Boot)" : ""}`],
        ["Disk", `${fd.get("storage") || "local"}: ${fd.get("disk_gb")} GiB (${fd.get("disk_bus")}, cache=${fd.get("disk_cache") || "default"}${fd.get("iothread") === "1" ? ", iothread" : ""})`],
        ["CPU", `${fd.get("sockets")} socket x ${fd.get("cores")} cores (${fd.get("cpu_type")})${Number(fd.get("cpu_limit") || 0) ? ` limit=${fd.get("cpu_limit")}` : ""}`],
        ["Memory", `${fd.get("memory_mb")} MiB${Number(fd.get("balloon_min_mb") || 0) ? ` (min ${fd.get("balloon_min_mb")} MiB)` : ""}${fd.get("numa") === "1" ? " · NUMA" : ""}`],
        ["Network", (() => {
          const nm = String(fd.get("net_mode") || "bridge");
          if (nm === "none") return "None (No NIC)";
          if (nm === "nat") return `NAT (User-mode) · ${fd.get("nic_model") || "virtio"} [${fd.get("mac_addr") || "auto MAC"}]`;
          return `${fd.get("nic_model") || "virtio"} on ${fd.get("bridge")}${fd.get("vlan") ? ` (VLAN ${fd.get("vlan")})` : ""}${Number(fd.get("net0_rate_mbps") || 0) ? ` · ${fd.get("net0_rate_mbps")} MB/s` : ""} [${fd.get("mac_addr") || "auto MAC"}]`;
        })()],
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
    try { localStorage.setItem("cero-tree-view", state.treeView); } catch {}
    renderTree();
    if (state.treeView === "pool" && !state.rpools.length) {
      api("/resource-pools").then((r) => { state.rpools = r.data || []; renderTree(); }).catch(() => {});
    }
  });

  document.addEventListener("change", (e) => {
    if (e.target.name === "net_mode") {
      const f = e.target.closest("form");
      const fid = f?.getAttribute("id");
      if (fid === "create-vm-form" || fid === "edit-vm-form") syncVmNetModeFields(f);
      if (fid === "create-ct-form" || fid === "ct-edit-form") syncCtNetModeFields(f);
      return;
    }
    if (e.target.name === "ct_ip4_mode") {
      const isStatic = e.target.value === "static";
      const row = $("#ct-ip4-row");
      const ipIn = $("#ct-ip");
      const gwIn = $("#ct-gw");
      if (row) row.style.opacity = isStatic ? "1" : "0.55";
      if (ipIn) { ipIn.disabled = !isStatic; if (!isStatic) ipIn.value = ""; }
      if (gwIn) { gwIn.disabled = !isStatic; if (!isStatic) gwIn.value = ""; }
    }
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
        .catch((err) => uiAlert("Spindown Error", err.message));
    }
    if (e.target.id === "vm-node") {
      loadVmWizardNodeResources(e.target.value).catch(() => {});
    }
    if (e.target.id === "ct-node") {
      loadCtWizardNodeResources(e.target.value).catch(() => {});
    }
    if (e.target.id === "vm-iso-storage") {
      const st = encodeURIComponent(e.target.value || "local");
      const targetNode = $("#vm-node")?.value || "";
      const localHost = state.telemetry?.hostname || "cerove";
      const req = (targetNode && targetNode !== localHost)
        ? api("/cluster/proxy", "POST", { node: targetNode, method: "GET", path: `/api/v1/storage/isos?storage=${st}` })
        : api(`/storage/isos?storage=${st}`);
      req.then((r) => {
        state.isos = r.data || [];
        if ($("#vm-iso")) {
          $("#vm-iso").innerHTML = [`<option value="">-- Select ISO image --</option>`, ...state.isos.map((i) => `<option value="${esc(i.name)}">${esc(i.name)} (${formatBytes(i.size_bytes)})</option>`)].join("");
        }
      }).catch(() => {});
    }
    if (e.target.id === "ct-tpl-storage") {
      const st = encodeURIComponent(e.target.value || "local");
      const targetNode = $("#ct-node")?.value || "";
      const localHost = state.telemetry?.hostname || "cerove";
      const req = (targetNode && targetNode !== localHost)
        ? api("/cluster/proxy", "POST", { node: targetNode, method: "GET", path: `/api/v1/storage/lxc-templates?storage=${st}` })
        : api(`/storage/lxc-templates?storage=${st}`);
      req.then((r) => {
        state.lxcTemplates = r.data || state.lxcTemplates || [];
        state.localTemplates = r.local || [];
        renderCtTemplateSelect();
      }).catch(() => {});
    }
    if (e.target.id === "sched-type-sel") {
      const val = e.target.value;
      if ($("#sched-vm-wrap")) $("#sched-vm-wrap").hidden = val === "ct";
      if ($("#sched-ct-wrap")) $("#sched-ct-wrap").hidden = val !== "ct";
    }
    if (e.target.id === "bm-action") {
      const wrap = $("#bm-target-wrap");
      if (wrap) wrap.hidden = e.target.value !== "migrate";
    }
    if (e.target.id === "vm-usb-pick" && e.target.value) {
      const inp = $("#vm-usb-input");
      if (inp) {
        const cur = inp.value.split(",").map((s) => s.trim()).filter(Boolean);
        if (!cur.includes(e.target.value)) cur.push(e.target.value);
        inp.value = cur.join(",");
      }
      e.target.value = "";
    }
    if (e.target.id === "vm-pci-map-pick" && e.target.value) {
      const inp = $("#vm-pci-input");
      if (inp) {
        const cur = inp.value.split(",").map((s) => s.trim()).filter(Boolean);
        if (!cur.includes(e.target.value)) cur.push(e.target.value);
        inp.value = cur.join(",");
      }
      e.target.value = "";
    }
    if (e.target.id === "vm-usb-map-pick" && e.target.value) {
      const inp = $("#vm-usb-input");
      if (inp) {
        const cur = inp.value.split(",").map((s) => s.trim()).filter(Boolean);
        if (!cur.includes(e.target.value)) cur.push(e.target.value);
        inp.value = cur.join(",");
      }
      e.target.value = "";
    }
    if (e.target.id === "inline-vnc-keys") {
      if (e.target.value && inlineRfb) sendRfbCombo(inlineRfb, e.target.value);
      e.target.value = "";
    }
    if (e.target.id === "vm-bak-storage") {
      state.vmBakStorage = e.target.value || "local";
      api(`/backups?storage=${encodeURIComponent(state.vmBakStorage)}`).then((r) => { state.backups = r.data || []; renderMain(); }).catch(() => {});
    }
    if (e.target.id === "ct-bak-storage") {
      state.ctBakStorage = e.target.value || "local";
      api(`/backups?storage=${encodeURIComponent(state.ctBakStorage)}`).then((r) => { state.backups = r.data || []; renderMain(); }).catch(() => {});
    }
  });

  document.addEventListener("contextmenu", (e) => {
    const item = e.target.closest(".tree-item[data-scope], .tree-item-btn[data-scope]");
    const menu = $("#tree-ctx-menu");
    if (!item || !["node", "peernode", "vm", "ct", "peervm", "peerct"].includes(item.dataset.scope)) {
      menu.hidden = true;
      return;
    }
    e.preventDefault();
    const sc = item.dataset.scope;
    const id = item.dataset.id;
    const role = state.currentRole || "Administrator";
    const isAuditor = role === "PVEAuditor";
    const isAdmin = role === "Administrator" || role === "PVEAdmin";
    if (sc === "node") {
      if (isAuditor) {
        menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="node" data-id="${esc(id)}">Node Summary</button>`;
      } else {
        menu.innerHTML = `${isAdmin ? `<button type="button" class="ctx-menu-item" id="ctx-create-vm">Create VM</button>
          <button type="button" class="ctx-menu-item" id="ctx-create-ct">Create CT</button>` : ""}
          <button type="button" class="ctx-menu-item" id="node-quick-shell">Shell</button>
          <button type="button" class="ctx-menu-item" data-open-bulk="1">Bulk Actions</button>
          ${role === "Administrator" ? `<div class="ctx-menu-sep"></div>
          <button type="button" class="ctx-menu-item danger" data-node-power="reboot">Reboot Node</button>
          <button type="button" class="ctx-menu-item danger" data-node-power="shutdown">Shutdown Node</button>` : ""}`;
      }
    } else if (sc === "peernode") {
      menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="peernode" data-id="${esc(id)}">Node Summary</button>
        ${isAuditor ? "" : `<button type="button" class="ctx-menu-item" data-peer-shell="${esc(id)}:host">Shell</button>
        ${isAdmin ? `<button type="button" class="ctx-menu-item" data-ctx-peer-vm="${esc(id)}">Create VM on ${esc(id)}</button>
        <button type="button" class="ctx-menu-item" data-ctx-peer-ct="${esc(id)}">Create CT on ${esc(id)}</button>` : ""}`}`;
    } else if (sc === "vm") {
      const vm = state.vms.find((v) => String(v.id) === String(id));
      if (!vm) return;
      if (isAuditor) {
        menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="vm" data-id="${vm.id}">VM Summary</button>
          ${(vm.status === "running" || vm.status === "paused") ? `<button type="button" class="ctx-menu-item" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>` : ""}`;
      } else {
        menu.innerHTML = (vm.status === "running" || vm.status === "paused")
          ? `<button type="button" class="ctx-menu-item" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
             ${vm.status === "paused" ? `<button type="button" class="ctx-menu-item" data-vm-act="resume" data-vm-id="${vm.id}">Resume</button>` : `<button type="button" class="ctx-menu-item" data-vm-act="pause" data-vm-id="${vm.id}">Pause</button>`}
             <button type="button" class="ctx-menu-item" data-vm-act="reset" data-vm-id="${vm.id}">Reset</button>
             ${isAdmin ? `<button type="button" class="ctx-menu-item" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>` : ""}
             <div class="ctx-menu-sep"></div>
             <button type="button" class="ctx-menu-item danger" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
             <button type="button" class="ctx-menu-item danger" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
          : `${vm.is_template ? "" : `<button type="button" class="ctx-menu-item" data-vm-act="start" data-vm-id="${vm.id}">Start</button>`}
             ${isAdmin ? `<button type="button" class="ctx-menu-item" data-vm-clone="${vm.id}">Clone</button>
             ${vm.is_template ? "" : `<button type="button" class="ctx-menu-item" data-vm-tpl="${vm.id}">Convert to Template</button>`}
             <button type="button" class="ctx-menu-item" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
             ${vm.protection ? "" : `<div class="ctx-menu-sep"></div><button type="button" class="ctx-menu-item danger" data-vm-del="${vm.id}">Remove</button>`}` : ""}`;
      }
    } else if (sc === "peervm" || sc === "peerct") {
      if (isAuditor) {
        menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="${esc(sc)}" data-id="${esc(id)}">Summary</button>`;
      } else {
        const [pNode, ...rest] = String(id || "").split("::");
        const pId = rest.join("::");
        const isVm = sc === "peervm";
        const peer = (state.clusterPeers || []).find((p) => p.name === pNode);
        const guest = isVm
          ? (peer?.vms || []).find((v) => String(v.id) === String(pId))
          : (peer?.containers || []).find((c) => c.name === pId);
        const running = isVm ? guest?.status === "running" : guest?.state === "running";
        const base = isVm ? `/api/v1/vms/${pId}` : `/api/v1/containers/${encodeURIComponent(pId)}`;
        menu.innerHTML = running
          ? `<button type="button" class="ctx-menu-item" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "reset" : "reboot"}">${isVm ? "Reset" : "Reboot"}</button>
             <div class="ctx-menu-sep"></div>
             <button type="button" class="ctx-menu-item danger" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "shutdown" : "stop"}">Shutdown</button>
             <button type="button" class="ctx-menu-item danger" data-peer-node="${esc(pNode)}" data-peer-path="${base}/${isVm ? "stop" : "kill"}">Stop</button>`
          : `<button type="button" class="ctx-menu-item" data-peer-node="${esc(pNode)}" data-peer-path="${base}/start">Start</button>
             <button type="button" class="ctx-menu-item" data-peer-node="${esc(pNode)}" data-peer-path="${base}/backup">Backup</button>`;
      }
    } else {
      const ct = state.containers.find((c) => c.name === id);
      if (!ct) return;
      if (isAuditor) {
        menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="ct" data-id="${esc(ct.name)}">CT Summary</button>`;
      } else {
        menu.innerHTML = ct.state === "running"
          ? `<button type="button" class="ctx-menu-item" data-ct-console="${esc(ct.name)}">Console</button>
             <button type="button" class="ctx-menu-item" data-popout-shell="lxc:${esc(ct.name)}">Pop-out Console</button>
             <button type="button" class="ctx-menu-item" data-ct-act="reboot" data-ct-name="${esc(ct.name)}">Reboot</button>
             ${isAdmin ? `<button type="button" class="ctx-menu-item" data-ct-migrate="${esc(ct.name)}">Migrate</button>` : ""}
             <div class="ctx-menu-sep"></div>
             <button type="button" class="ctx-menu-item danger" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Shutdown</button>
             <button type="button" class="ctx-menu-item danger" data-ct-act="kill" data-ct-name="${esc(ct.name)}">Stop</button>`
          : `${ct.is_template ? "" : `<button type="button" class="ctx-menu-item" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>`}
             <button type="button" class="ctx-menu-item" data-ct-console="${esc(ct.name)}">Console</button>
             ${isAdmin ? `<button type="button" class="ctx-menu-item" data-ct-clone="${esc(ct.name)}">Clone</button>
             ${ct.is_template ? "" : `<button type="button" class="ctx-menu-item" data-ct-tpl="${esc(ct.name)}">Convert to Template</button>`}
             <button type="button" class="ctx-menu-item" data-ct-migrate="${esc(ct.name)}">Migrate</button>
             ${ct.protection ? "" : `<div class="ctx-menu-sep"></div><button type="button" class="ctx-menu-item danger" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`}` : ""}`;
      }
    }
    menu.style.left = `${Math.min(e.clientX, window.innerWidth - 190)}px`;
    menu.style.top = `${Math.min(e.clientY, window.innerHeight - 240)}px`;
    menu.hidden = false;
    menu.querySelector("button.ctx-menu-item")?.focus();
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
      const localHost = state.telemetry?.hostname || "cerove";
      const targetNode = String(fd.get("node") || localHost).trim();
      const isPeer = targetNode && targetNode !== localHost;
      const idRaw = String(fd.get("id") || "").trim();
      const vlanRaw = String(fd.get("vlan") || "").trim();
      const tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      const rpoolId = String(fd.get("resource_pool") || "").trim();
      const payload = {
        id: idRaw ? Number(idRaw) : null,
        name: String(fd.get("name")), sockets: Number(fd.get("sockets")), cores: Number(fd.get("cores")),
        cpu_type: String(fd.get("cpu_type")),
        cpu_limit: Number(fd.get("cpu_limit") || 0),
        cpu_units: Number(fd.get("cpu_units") || 1024),
        memory_mb: Number(fd.get("memory_mb")),
        balloon_min_mb: Number(fd.get("balloon_min_mb") || 0),
        numa: fd.get("numa") === "1",
        disk_gb: Number(fd.get("disk_gb")),
        storage: String(fd.get("storage") || "local"),
        disk_bus: String(fd.get("disk_bus")), machine: String(fd.get("machine")), bios: String(fd.get("bios")),
        bridge: String(fd.get("bridge") || "vmbr0"), net_mode: String(fd.get("net_mode") || "bridge"), vlan: vlanRaw ? Number(vlanRaw) : null,
        net0_rate_mbps: Number(fd.get("net0_rate_mbps") || 0),
        iso: fd.get("os_media") === "none" ? null : (String(fd.get("iso")) || null),
        onboot: fd.get("onboot") === "1",
        agent: fd.get("agent") === "1",
        tpm2: fd.get("tpm2") === "1",
        disk_cache: String(fd.get("disk_cache") || ""),
        iothread: fd.get("iothread") === "1",
        nic_model: String(fd.get("nic_model") || "virtio"),
        mac_addr: String(fd.get("mac_addr") || "").trim(),
        startup_order: Number(fd.get("startup_order") || 0),
        startup_delay: Number(fd.get("startup_delay") || 0),
        os_type: String(fd.get("os_type") || "linux"),
        secure_boot: fd.get("secure_boot") === "1",
        tags,
      };
      const res = isPeer
        ? await api("/cluster/proxy", "POST", { node: targetNode, method: "POST", path: "/api/v1/vms", body: payload })
        : await api("/vms", "POST", payload);
      const newId = res.data?.id;
      if (newId && fd.get("start_after") === "1") {
        if (isPeer) await api("/cluster/proxy", "POST", { node: targetNode, method: "POST", path: `/api/v1/vms/${newId}/start` }).catch(() => {});
        else await api(`/vms/${newId}/start`, "POST").catch(() => {});
      }
      if (rpoolId && newId && !isPeer) {
        const rp = state.rpools.find((p) => p.id === rpoolId);
        if (rp) {
          const nextVms = Array.from(new Set([...(rp.vms || []), newId]));
          await api("/resource-pools", "POST", { id: rp.id, comment: rp.comment || "", vms: nextVms, cts: rp.cts || [] }).catch(() => {});
        }
      }
      $("#vm-modal").close();
      e.target.reset();
      state.scopeType = isPeer ? "peervm" : "vm";
      state.scopeId = isPeer ? `${targetNode}::${newId}` : newId;
      state.tab = "summary";
      flash(`Created VM ${newId}${isPeer ? ` on ${targetNode}` : ""}`);
      await refreshAll();
    } catch (err) { $("#vm-error").textContent = err.message; $("#vm-error").hidden = false; }
  });

  $("#create-ct-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const finishBtn = $("#ctwiz-finish-btn");
    if (finishBtn?.disabled) return;
    const fd = new FormData(e.target);
    $("#ct-error").hidden = true;
    if (finishBtn) { finishBtn.disabled = true; finishBtn.textContent = "Creating..."; }
    try {
      const localHost = state.telemetry?.hostname || "cerove";
      const targetNode = String(fd.get("node") || localHost).trim();
      const isPeer = targetNode && targetNode !== localHost;
      const name = String(fd.get("name"));
      const ctidRaw = String(fd.get("ctid") || "").trim();
      const tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      const rpoolId = String(fd.get("resource_pool") || "").trim();
      const tplRaw = String(fd.get("template") || "debian|trixie");
      const isLocalTpl = tplRaw.startsWith("local:");
      const [dist, release] = isLocalTpl ? ["debian", "local"] : tplRaw.split("|");
      const vlanRaw = String(fd.get("vlan") || "").trim();
      const rateRaw = String(fd.get("rate_mbps") || "").trim();
      const isStatic4 = fd.get("ct_ip4_mode") === "static";
      const payload = {
        ctid: ctidRaw ? Number(ctidRaw) : null,
        name,
        dist: dist || "debian",
        release: release || "trixie",
        local_template: isLocalTpl ? tplRaw.slice(6) : null,
        tpl_storage: String(fd.get("tpl_storage") || "local"),
        storage: String(fd.get("disk_storage") || fd.get("storage") || "local"),
        disk_gb: Number(fd.get("disk_gb") || 8),
        cores: Number(fd.get("cores") || 1),
        cpu_limit: Number(fd.get("cpu_limit") || 0) || null,
        cpu_units: Number(fd.get("cpu_units") || 1024),
        memory_mb: Number(fd.get("memory_mb") || 512),
        swap_mb: Number(fd.get("swap_mb") || 512),
        net_mode: String(fd.get("net_mode") || "bridge"),
        bridge: String(fd.get("bridge") || "vmbr0"),
        ip_cidr: isStatic4 ? (String(fd.get("ip_cidr") || "").trim() || null) : null,
        gateway: isStatic4 ? (String(fd.get("gateway") || "").trim() || null) : null,
        ipv6_cidr: String(fd.get("ipv6_cidr") || "").trim() || null,
        ipv6_gateway: String(fd.get("ipv6_gateway") || "").trim() || null,
        vlan: vlanRaw ? Number(vlanRaw) : null,
        mac_addr: String(fd.get("mac_addr") || "").trim() || null,
        rate_mbps: rateRaw ? Number(rateRaw) : null,
        dns: String(fd.get("dns") || "") || null,
        searchdomain: String(fd.get("searchdomain") || "").trim() || null,
        password: String(fd.get("password") || "") || null,
        onboot: fd.get("onboot") === "1",
        unprivileged: fd.get("unprivileged") === "1",
        nesting: fd.get("nesting") === "1",
        startup_order: Number(fd.get("startup_order") || 0),
        ssh_key: String(fd.get("ssh_key") || "").trim() || null,
        tags,
      };
      if (isPeer) await api("/cluster/proxy", "POST", { node: targetNode, method: "POST", path: "/api/v1/containers", body: payload });
      else await api("/containers", "POST", payload);
      if (fd.get("start_after") === "1") {
        if (isPeer) await api("/cluster/proxy", "POST", { node: targetNode, method: "POST", path: `/api/v1/containers/${encodeURIComponent(name)}/start` }).catch(() => {});
        else await api(`/containers/${encodeURIComponent(name)}/start`, "POST").catch(() => {});
      }
      if (rpoolId && !isPeer) {
        const rp = state.rpools.find((p) => p.id === rpoolId);
        if (rp) {
          const nextCts = Array.from(new Set([...(rp.cts || []), name]));
          await api("/resource-pools", "POST", { id: rp.id, comment: rp.comment || "", vms: rp.vms || [], cts: nextCts }).catch(() => {});
        }
      }
      $("#ct-modal").close();
      e.target.reset();
      state.scopeType = isPeer ? "peerct" : "ct";
      state.scopeId = isPeer ? `${targetNode}::${name}` : name;
      state.tab = "summary";
      flash(`Created CT ${name}${isPeer ? ` on ${targetNode}` : ""}`);
      await refreshAll();
    } catch (err) { $("#ct-error").textContent = err.message; $("#ct-error").hidden = false; }
    finally {
      if (finishBtn) { finishBtn.disabled = false; finishBtn.textContent = "Finish"; }
    }
  });

  document.addEventListener("click", async (e) => {
    const ctxMenu = $("#tree-ctx-menu");
    if (ctxMenu && !ctxMenu.hidden) ctxMenu.hidden = true;
    const searchPop = $("#global-search-popover");
    if (searchPop && !searchPop.hidden && !e.target.closest(".pve-search")) {
      searchPop.hidden = true;
    }

    const taskRow = e.target.closest("[data-task-view]");
    if (taskRow && taskRow.dataset.taskView) {
      await openTaskViewer(taskRow.dataset.taskView, taskRow.dataset.taskNode || "");
      return;
    }
    if (e.target.id === "tv-stop-btn" && state.activeTaskId) {
      try {
        const localHost = state.telemetry?.hostname || "cerove";
        const r = state.activeTaskNode && state.activeTaskNode !== localHost
          ? await api("/cluster/proxy", "POST", { node: state.activeTaskNode, method: "POST", path: `/api/v1/tasks/${encodeURIComponent(state.activeTaskId)}/cancel` })
          : await api(`/tasks/${encodeURIComponent(state.activeTaskId)}/cancel`, "POST");
        flash(r.message || "Task cancelled.");
        await openTaskViewer(state.activeTaskId, state.activeTaskNode);
        await refreshAll();
      } catch (err) { await uiAlert("Cancel Task Failed", err.message); }
      return;
    }

    const editTagsBtn = e.target.closest("[data-edit-tags]");
    if (editTagsBtn) {
      const [kind, id] = editTagsBtn.dataset.editTags.split("|");
      const cur = kind === "vm"
        ? (state.vms.find((v) => String(v.id) === id)?.tags || [])
        : (state.containers.find((c) => c.name === id)?.tags || []);
      const raw = await uiPrompt("Edit Tags", "Tags (comma-separated, e.g. prod,linux,db):", cur.join(","));
      if (raw === null) return;
      const tags = raw.split(",").map((s) => s.trim()).filter(Boolean);
      try {
        if (kind === "vm") await api(`/vms/${id}`, "PUT", { tags });
        else await api(`/containers/${encodeURIComponent(id)}`, "PUT", { tags });
        flash("Tags updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const permSub = e.target.closest("[data-perm-sub]");
    if (permSub) {
      state.permSubTab = permSub.dataset.permSub;
      renderContextNav();
      renderMain();
      return;
    }
    const fwSub = e.target.closest("[data-fw-sub]");
    if (fwSub) {
      state.fwSubTab = fwSub.dataset.fwSub;
      renderContextNav();
      renderMain();
      return;
    }
    const sdnSub = e.target.closest("[data-sdn-sub]");
    if (sdnSub) {
      state.sdnSubTab = sdnSub.dataset.sdnSub;
      renderContextNav();
      renderMain();
      return;
    }
    const sTag = e.target.closest("[data-search-tag]");
    if (sTag) {
      state.searchTag = sTag.dataset.searchTag || "";
      renderMain();
      return;
    }
    if (e.target.id === "copy-join-info-btn" && state.cluster) {
      const payload = JSON.stringify({
        cluster_name: state.cluster.cluster_name,
        endpoint: `${window.location.protocol}//${window.location.hostname}:${window.location.port || "8006"}`,
        sha256: state.tlsCert?.sha256 || state.tlsCert?.fingerprint || "",
        join_token: state.cluster.join_token || "",
      });
      navigator.clipboard?.writeText(payload).catch(() => {});
      flash("Cluster Join Information copied.");
      return;
    }
    const tfaBtn = e.target.closest("[data-user-tfa]");
    if (tfaBtn) {
      const [uname, enFlag] = tfaBtn.dataset.userTfa.split("|");
      const enable_totp = enFlag === "1";
      if (!enable_totp && !(await uiConfirm("Disable 2FA", `Disable 2FA TOTP for '${uname}'?`))) return;
      try {
        const res = await api(`/users/${encodeURIComponent(uname)}`, "PUT", { enable_totp });
        if (res.totp_secret) {
          state.lastTotpSecret = res.totp_secret;
          state.lastRecoveryCodes = res.recovery_codes || [];
          state.lastTotpUser = uname;
        } else if (!enable_totp && state.lastTotpUser === uname) {
          state.lastTotpSecret = "";
          state.lastRecoveryCodes = [];
        }
        flash(enable_totp ? `TOTP enabled for ${uname}.` : `TOTP disabled for ${uname}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const schedRun = e.target.closest("[data-sched-run]");
    if (schedRun) {
      flash(`Running backup schedule #${schedRun.dataset.schedRun}...`);
      try {
        const r = await api(`/schedules/${schedRun.dataset.schedRun}/run`, "POST");
        flash(r.message || "Backup job finished.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const aptPre = e.target.closest("[data-apt-preset]");
    if (aptPre) {
      try {
        await api("/node/apt-repos/preset", "POST", { preset: aptPre.dataset.aptPreset });
        flash(`Enabled DEB822 preset '${aptPre.dataset.aptPreset}'. Click Refresh (apt-get update).`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const hwRow = e.target.closest("[data-hw-row]");
    if (hwRow && !e.target.closest("button,a,input,select")) {
      state.selectedHwRow = hwRow.dataset.hwRow;
      renderMain();
      return;
    }
    if (e.target.id === "clear-vm-pending-btn") {
      try { await api(`/vms/${state.scopeId}`, "PUT", { clear_pending: true }); flash("Pending hardware changes cleared."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "revert-vm-pending-btn") {
      try { await api(`/vms/${state.scopeId}/pending/revert`, "POST"); flash("Reverted pending VM hardware changes."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "dump-ci-btn") {
      try {
        const res = await api(`/vms/${state.scopeId}/cloudinit/dump`);
        const d = res.data || {};
        if ($("#cp-title")) $("#cp-title").textContent = `Cloud-Init Generated Config: VM ${state.scopeId}`;
        if ($("#cp-body")) $("#cp-body").textContent = `# --- user-data ---\n${d.user_data || ""}\n# --- meta-data ---\n${d.meta_data || ""}\n# --- network-config ---\n${d.network_config || ""}`;
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const qgaBtn = e.target.closest("[data-vm-qga]");
    if (qgaBtn) {
      const [vmid, act] = qgaBtn.dataset.vmQga.split("|");
      flash(`Running QEMU Guest Agent '${act}' on VM ${vmid}...`);
      try {
        const r = await api(`/vms/${vmid}/agent/${encodeURIComponent(act)}`, "POST");
        flash(`QGA ${act}: ${typeof r.data === "string" ? r.data : JSON.stringify(r.data ?? "ok")}`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const haMaintBtn = e.target.closest("[data-ha-maint]");
    if (haMaintBtn) {
      const [node, flag] = haMaintBtn.dataset.haMaint.split("|");
      try {
        await api("/ha/maintenance", "POST", { node, enabled: flag === "1" });
        flash(`HA maintenance ${flag === "1" ? "enabled" : "disabled"} for '${node}'.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const zfsSnapAct = e.target.closest("[data-zfs-snap-act]");
    if (zfsSnapAct) {
      const [target, action] = zfsSnapAct.dataset.zfsSnapAct.split("|");
      if (!(await uiConfirm("ZFS Snapshot", `${action === "destroy" ? "Destroy" : "Rollback"} ZFS snapshot '${target}'?`))) return;
      try {
        const r = await api("/storage/zfs/snapshots/action", "POST", { target, action });
        flash(r.message || `ZFS snapshot ${action} completed.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "ceph-join-btn") {
      try {
        const r = await api("/ceph/join", "POST");
        flash(r.message || "Synced Ceph cluster config.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const cephPoolDel = e.target.closest("[data-ceph-pool-del]");
    if (cephPoolDel && (await uiConfirm("Delete Ceph Pool", `Permanently delete Ceph pool '${cephPoolDel.dataset.cephPoolDel}'?`))) {
      try {
        const r = await api(`/ceph/pools/${encodeURIComponent(cephPoolDel.dataset.cephPoolDel)}`, "DELETE");
        flash(r.message || "Ceph pool deleted.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "revert-net-btn") {
      try { await api("/network/revert", "POST"); flash("Reverted staged /etc/network/interfaces.new changes."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const haGrpDel = e.target.closest("[data-hagroup-del]");
    if (haGrpDel) {
      try { await api(`/ha/groups/${encodeURIComponent(haGrpDel.dataset.hagroupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const ctRmMp = e.target.closest("[data-ct-rm-mp]");
    if (ctRmMp && (await uiConfirm("Detach Mount Point", `Detach mount point mp${ctRmMp.dataset.ctRmMp} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_mount_idx: Number(ctRmMp.dataset.ctRmMp) }); flash("Mount point detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const ctRmDev = e.target.closest("[data-ct-rm-dev]");
    if (ctRmDev && (await uiConfirm("Detach Device", `Detach device dev${ctRmDev.dataset.ctRmDev} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_device_idx: Number(ctRmDev.dataset.ctRmDev) }); flash("Device detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    document.querySelectorAll("details.btn-menu[open]").forEach((d) => {
      if (!d.contains(e.target) || e.target.closest(".btn-menu-pop button")) d.open = false;
    });

    const sortTh = e.target.closest("[data-sort-table]");
    if (sortTh) {
      const key = `${sortTh.dataset.sortTable}Sort`;
      const col = sortTh.dataset.sortCol;
      if (state[key] && col) {
        state[key].dir = state[key].col === col ? -state[key].dir : 1;
        state[key].col = col;
        renderMain();
      }
      return;
    }

    const toggleDc = e.target.closest("[data-toggle-dc]");
    if (toggleDc) {
      e.stopPropagation();
      state.dcCollapsed = !state.dcCollapsed;
      renderTree();
      return;
    }
    const toggleNode = e.target.closest("[data-toggle-node]");
    if (toggleNode) {
      e.stopPropagation();
      const nName = toggleNode.dataset.toggleNode;
      state.collapsedNodes[nName] = !state.collapsedNodes[nName];
      saveUiPref("cero-tree-collapsed", state.collapsedNodes);
      renderTree();
      return;
    }
    const toggleCtx = e.target.closest("[data-ctx-toggle]");
    if (toggleCtx) {
      e.stopPropagation();
      const gKey = toggleCtx.dataset.ctxToggle;
      state.collapsedCtxGroups[gKey] = !state.collapsedCtxGroups[gKey];
      saveUiPref("cero-ctx-collapsed", state.collapsedCtxGroups);
      renderContextNav();
      return;
    }
    const dockBtn = e.target.closest("[data-dock-tab]");
    if (dockBtn) {
      state.dockTab = dockBtn.dataset.dockTab;
      renderTasksDock();
      return;
    }
    const ctxPeerVm = e.target.closest("[data-ctx-peer-vm]");
    if (ctxPeerVm) { await openCreateVmModal(ctxPeerVm.dataset.ctxPeerVm); return; }
    const ctxPeerCt = e.target.closest("[data-ctx-peer-ct]");
    if (ctxPeerCt) { await openCreateCtModal(ctxPeerCt.dataset.ctxPeerCt); return; }
    const scopeBtn = e.target.closest("[data-scope]");
    if (scopeBtn) {
      if (searchPop) searchPop.hidden = true;
      closeActiveConsoles();
      state.error = "";
      state.scopeType = scopeBtn.dataset.scope;
      state.scopeId = scopeBtn.dataset.id;
      state.tab = scopeBtn.dataset.targetTab || "summary";
      state.openDrawer = "";
      state.editingCtMpIdx = null;
      state.editingCtNicIdx = null;
      state.peerDetail = null;
      state.peerDetailStatus = "idle";
      state.peerDetailError = "";
      state.selectedHwRow = "";
      state.monitorLog = "";
      state.backupFileArchive = "";
      closeTree();
      renderAll();
      await refreshAll(true);
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      closeActiveConsoles();
      state.error = "";
      state.tab = tabBtn.dataset.tab;
      if (tabBtn.dataset.subKey) state[tabBtn.dataset.subKey] = tabBtn.dataset.subVal;
      state.openDrawer = "";
      state.editingCtMpIdx = null;
      state.editingCtNicIdx = null;
      renderAll();
      if (state.tab === "shell") {
        const [pNode, pId] = String(state.scopeId).split("::");
        const shTgt = state.scopeType === "ct"
          ? `lxc:${state.scopeId}`
          : (state.scopeType === "peernode" ? `peer:${state.scopeId}:host` : (state.scopeType === "peerct" ? `peer:${pNode}:lxc:${pId}` : "host"));
        connectShell(shTgt);
      } else if (state.tab === "console" && state.scopeType === "vm") {
        const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
        if (vm && vm.status === "running") connectInlineVnc(vm.id);
      } else {
        await refreshAll(true);
      }
      return;
    }
    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) {
      if (closeBtn.dataset.closeModal === "vnc-modal" && activeRfb) {
        try { activeRfb.disconnect(); } catch {}
        activeRfb = null;
      }
      document.getElementById(closeBtn.dataset.closeModal)?.close();
      return;
    }
    if (e.target.id === "shell-connect-btn") { connectShell(state.shellTarget); return; }
    if (e.target.id === "node-quick-shell" || e.target.closest("[data-node-shell]")) {
      state.scopeType = "node";
      state.scopeId = state.telemetry?.hostname || "cerove";
      state.tab = "shell";
      renderAll();
      connectShell("host");
      return;
    }
    const nodePwr = e.target.closest("[data-node-power]");
    if (nodePwr && (await uiConfirm("Host Power Action", `Are you sure you want to ${nodePwr.dataset.nodePower} host '${state.telemetry?.hostname || "cerove"}'?`))) {
      try { await api(`/node/power/${nodePwr.dataset.nodePower}`, "POST"); flash(`Host ${nodePwr.dataset.nodePower} initiated.`); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vncBtn = e.target.closest("[data-vm-vnc]");
    if (vncBtn) {
      if (!vncBtn.dataset.vmNode && state.dcOptions?.console === "xtermjs") {
        state.scopeType = "vm";
        state.scopeId = String(vncBtn.dataset.vmVnc);
        state.tab = "console";
        renderAll();
        connectShell(`serial:${vncBtn.dataset.vmVnc}`);
        return;
      }
      openVncConsole(Number(vncBtn.dataset.vmVnc), vncBtn.dataset.vmName || "", vncBtn.dataset.vmNode || "");
      return;
    }

    const popVncBtn = e.target.closest("[data-popout-vnc]");
    if (popVncBtn) {
      const n = popVncBtn.dataset.popoutNode || "";
      const qs = n ? `&node=${encodeURIComponent(n)}` : "";
      window.open(`/?vnc=${encodeURIComponent(popVncBtn.dataset.popoutVnc)}${qs}`, "_blank", "width=1024,height=720");
      return;
    }

    const peerShBtn = e.target.closest("[data-peer-shell]");
    if (peerShBtn) {
      state.tab = "shell";
      renderAll();
      connectShell(`peer:${peerShBtn.dataset.peerShell}`);
      return;
    }

    const inlineVncBtn = e.target.closest("[data-inline-vnc]");
    if (inlineVncBtn) { connectInlineVnc(Number(inlineVncBtn.dataset.inlineVnc), inlineVncBtn.dataset.inlineVncNode || ""); return; }
    if (e.target.id === "open-ct-console-btn") {
      state.tab = "shell";
      renderAll();
      connectShell(`lxc:${state.scopeId}`);
      return;
    }
    const ctConsoleCtx = e.target.closest("[data-ct-console]");
    if (ctConsoleCtx) {
      state.scopeType = "ct";
      state.scopeId = ctConsoleCtx.dataset.ctConsole;
      state.tab = "shell";
      renderAll();
      connectShell(`lxc:${state.scopeId}`);
      return;
    }
    const popShell = e.target.closest("[data-popout-shell]");
    if (popShell) {
      window.open(`/?console=${encodeURIComponent(popShell.dataset.popoutShell)}`, "_blank", "width=960,height=620");
      return;
    }
    if (e.target.id === "ctx-create-vm") { await openCreateVmModal(); return; }
    if (e.target.id === "ctx-create-ct") { await openCreateCtModal(); return; }
    const ctRmNic = e.target.closest("[data-ct-rm-nic]");
    if (ctRmNic && (await uiConfirm("Remove CT NIC", `Remove extra NIC net${ctRmNic.dataset.ctRmNic} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_nic_idx: Number(ctRmNic.dataset.ctRmNic) }); flash("Container NIC removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const ctEditMp = e.target.closest("[data-ct-edit-mp]");
    if (ctEditMp) {
      const idx = Number(ctEditMp.dataset.ctEditMp);
      const ct = state.containers.find((c) => c.name === state.scopeId);
      const raw = ct?.mounts?.[idx] || "";
      const parts = raw.trim().split(/\s+/);
      state.editingCtMpIdx = idx;
      state.openDrawer = "ct-mp";
      renderMain();
      const inp = $("#ct-mp-input");
      if (inp && parts.length >= 2) inp.value = `${parts[0]}:${parts[1]}`;
      return;
    }
    const ctEditNic = e.target.closest("[data-ct-edit-nic]");
    if (ctEditNic) {
      state.editingCtNicIdx = Number(ctEditNic.dataset.ctEditNic);
      state.openDrawer = "ct-add-nic";
      renderMain();
      return;
    }
    if (e.target.id === "inline-vnc-cad") { if (inlineRfb) inlineRfb.sendCtrlAltDel(); return; }
    if (e.target.id === "inline-vnc-clip") {
      if (!inlineRfb) return;
      const txt = await uiPrompt("Clipboard", "Send clipboard text to VM:", "");
      if (txt !== null) inlineRfb.clipboardPasteFrom(txt);
      return;
    }
    if (e.target.id === "inline-vnc-scale") {
      if (!inlineRfb) return;
      inlineRfb.scaleViewport = !inlineRfb.scaleViewport;
      flash(`VNC scaling: ${inlineRfb.scaleViewport ? "On" : "Off"}`);
      return;
    }
    if (e.target.id === "inline-vnc-fs") {
      $("#inline-vnc-screen")?.requestFullscreen?.().catch(() => {});
      return;
    }

    const drawerBtn = e.target.closest("[data-toggle-drawer]");
    if (drawerBtn) {
      const name = drawerBtn.dataset.toggleDrawer;
      state.editingCtMpIdx = null;
      state.editingCtNicIdx = null;
      state.openDrawer = state.openDrawer === name ? "" : name;
      renderMain();
      return;
    }

    const dSub = e.target.closest("[data-disk-sub]");
    if (dSub) {
      state.diskSubTab = dSub.dataset.diskSub;
      renderContextNav();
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
              <select id="dd-spindown-sel" style="min-height:32px;padding:4px 10px;width:auto;">${timeouts.map(([v, l]) => `<option value="${v}" ${d.idle_timeout_mins === v ? "selected" : ""}>${l}</option>`).join("")}</select>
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
      catch (err) { await uiAlert("Sleep Error", err.message); }
      return;
    }

    const dMount = e.target.closest("[data-disk-mount]");
    if (dMount) {
      const [dev, defLabel] = dMount.dataset.diskMount.split("|");
      const label = await uiPrompt("Import & Mount Disk", `Mount ${dev} without erasing data. Enter Storage Pool label:`, defLabel || "nas-disk");
      if (!label) return;
      try { await api("/disks/mount", "POST", { device: dev, label, register_pool: true }); flash(`Mounted ${dev} as Storage Pool '${label}'.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const dFmt = e.target.closest("[data-disk-fmt]");
    if (dFmt) {
      const dev = dFmt.dataset.diskFmt;
      const fs = await uiPrompt("Format Disk", `WARNING: ERASES ALL DATA on ${dev}! Enter filesystem (btrfs, ext4, or xfs):`, "btrfs");
      if (!fs) return;
      try { const r = await api("/disks/format", "POST", { device: dev, fstype: fs }); flash(r.message || "Disk formatted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const dWipe = e.target.closest("[data-disk-wipe]");
    if (dWipe && (await uiConfirmId(`WARNING: Wipe all partition/filesystem signatures on ${dWipe.dataset.diskWipe}?`, dWipe.dataset.diskWipe, "Wipe Disk", "Wipe"))) {
      try { const r = await api("/disks/wipe", "POST", { device: dWipe.dataset.diskWipe }); flash(r.message || "Disk wiped."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const dGpt = e.target.closest("[data-disk-gpt]");
    if (dGpt && (await uiConfirmId(`Initialize fresh GPT partition table on ${dGpt.dataset.diskGpt}? Existing data will be erased.`, dGpt.dataset.diskGpt, "Initialize GPT", "Initialize"))) {
      try { const r = await api("/disks/init-gpt", "POST", { device: dGpt.dataset.diskGpt }); flash(r.message || "GPT initialized."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "scan-raid-btn") {
      try { const r = await api("/raid/scan", "POST"); flash(r.message || "RAID scan completed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "smb-install-btn" && (await uiConfirm("Install Samba", "Install Samba NAS Server via apt-get?"))) {
      flash("Installing Samba...");
      try { await api("/smb/install", "POST"); flash("Samba installed and active."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const smbDel = e.target.closest("[data-smb-del]");
    if (smbDel && (await uiConfirm("Remove SMB Share", `Remove SMB share '${smbDel.dataset.smbDel}'?`))) {
      try { await api(`/smb/shares/${encodeURIComponent(smbDel.dataset.smbDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const smbUDel = e.target.closest("[data-smb-user-del]");
    if (smbUDel && (await uiConfirm("Remove SMB User", `Remove SMB user '${smbUDel.dataset.smbUserDel}'?`))) {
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
    if (vmAct) {
      try { await api(`/vms/${vmAct.dataset.vmId}/${vmAct.dataset.vmAct}`, "POST"); flash(`VM ${vmAct.dataset.vmId}: ${vmAct.dataset.vmAct}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmDel = e.target.closest("[data-vm-del]");
    if (vmDel && (await uiConfirmId(`Permanently delete VM ${vmDel.dataset.vmDel} and its virtual disks?`, vmDel.dataset.vmDel, "Remove VM", "Remove"))) {
      try {
        await api(`/vms/${vmDel.dataset.vmDel}`, "DELETE");
        state.scopeType = "datacenter"; state.scopeId = "datacenter"; state.tab = "summary";
        flash(`Deleted VM ${vmDel.dataset.vmDel}`); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmBak = e.target.closest("[data-vm-backup]");
    if (vmBak) {
      const mode = $("#vm-bak-mode")?.value || "snapshot";
      const st = $("#vm-bak-storage")?.value || state.vmBakStorage || "local";
      state.vmBakStorage = st;
      flash(`Starting VM ${vmBak.dataset.vmBackup} backup on '${st}' (mode: ${mode})...`);
      try {
        const res = await api(`/vms/${vmBak.dataset.vmBackup}/backup?storage=${encodeURIComponent(st)}&mode=${encodeURIComponent(mode)}`, "POST");
        if (res.task_id) {
          for (let i = 0; i < 120; i += 1) {
            await new Promise((r) => setTimeout(r, 1500));
            const tRes = await api(`/tasks/${encodeURIComponent(res.task_id)}`);
            const tk = tRes.data || {};
            if (tk.status && tk.status !== "running") {
              if (tk.status !== "ok") throw new Error(tk.output || tk.message || `Backup finished with status: ${tk.status}`);
              break;
            }
          }
        }
        flash(`Backup completed for VM ${vmBak.dataset.vmBackup} on '${st}'`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const bakRes = e.target.closest("[data-bak-restore]");
    if (bakRes) {
      const archive = bakRes.dataset.bakRestore;
      if ($("#rm-archive")) $("#rm-archive").value = archive;
      if ($("#rm-archive-label")) $("#rm-archive-label").textContent = archive;
      const curPool = state.scopeType === "storage" ? state.scopeId : "local";
      const pools = state.pools.length ? state.pools : [{ id: "local" }];
      if ($("#rm-storage")) $("#rm-storage").innerHTML = pools.map((p) => `<option value="${esc(p.id)}" ${p.id === curPool ? "selected" : ""}>${esc(p.id)}${p.kind ? ` (${esc(p.kind)})` : ""}</option>`).join("");
      if ($("#rm-id")) $("#rm-id").value = "";
      if ($("#rm-name")) $("#rm-name").value = "";
      if ($("#rm-bridge")) $("#rm-bridge").value = "";
      if ($("#rm-disk")) $("#rm-disk").value = "";
      $("#restore-modal")?.showModal();
      return;
    }

    const bakDel = e.target.closest("[data-bak-del]");
    if (bakDel && (await uiConfirm("Delete Backup", `Delete ${bakDel.dataset.bakDel}?`))) {
      try { await api(`/backups/${encodeURIComponent(bakDel.dataset.bakDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const bakLock = e.target.closest("[data-bak-lock]");
    if (bakLock) {
      const [bname, flag] = bakLock.dataset.bakLock.split("|");
      try {
        await api(`/backups/${encodeURIComponent(bname)}/protect${storageQS()}`, "POST", { protected: flag === "1" });
        flash(flag === "1" ? `Locked backup ${bname}` : `Unlocked backup ${bname}`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const bakConfig = e.target.closest("[data-bak-config]");
    if (bakConfig) {
      const bname = bakConfig.dataset.bakConfig;
      try {
        const res = await api(`/backups/${encodeURIComponent(bname)}/config${storageQS()}`);
        if ($("#cp-title")) $("#cp-title").textContent = `Configuration: ${bname}`;
        if ($("#cp-body")) $("#cp-body").textContent = res.config || "(empty)";
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const bakNote = e.target.closest("[data-bak-note]");
    if (bakNote) {
      const bname = bakNote.dataset.bakNote;
      const cur = (state.backups.find((x) => x.name === bname)?.notes) || "";
      const next = await uiPrompt("Backup Notes", `Backup notes for ${bname}:`, cur);
      if (next === null) return;
      try {
        await api(`/backups/${encodeURIComponent(bname)}/protect${storageQS()}`, "POST", { notes: next });
        flash("Backup notes updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const snapRb = e.target.closest("[data-snap-rb]");
    if (snapRb && (await uiConfirm("Rollback Snapshot", `Rollback to ${snapRb.dataset.snapRb}?`))) {
      try { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapRb.dataset.snapRb)}/rollback`, "POST"); flash("Rollback complete."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const snapDel = e.target.closest("[data-snap-del]");
    if (snapDel && (await uiConfirm("Delete Snapshot", `Delete snapshot ${snapDel.dataset.snapDel}?`))) {
      try { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapDel.dataset.snapDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctAct = e.target.closest("[data-ct-act]");
    if (ctAct) {
      if (ctAct.dataset.ctAct === "destroy" && !(await uiConfirmId(`Permanently destroy CT '${ctAct.dataset.ctName}' and all its disks?`, ctAct.dataset.ctName, "Destroy Container", "Destroy"))) return;
      try {
        await api(`/containers/${encodeURIComponent(ctAct.dataset.ctName)}/${ctAct.dataset.ctAct}`, "POST");
        if (ctAct.dataset.ctAct === "destroy") {
          state.scopeType = "datacenter"; state.scopeId = "datacenter"; state.tab = "summary";
        }
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const isoDel = e.target.closest("[data-iso-del]");
    if (isoDel && (await uiConfirm("Delete ISO", `Delete ${isoDel.dataset.isoDel}?`))) {
      try { await api(`/storage/isos/${encodeURIComponent(isoDel.dataset.isoDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const cRm = e.target.closest("[data-cluster-rm]");
    if (cRm && (await uiConfirmId(`Remove cluster node '${cRm.dataset.clusterRm}'?`, cRm.dataset.clusterRm, "Remove Node", "Remove"))) {
      try { await api(`/cluster/nodes/${encodeURIComponent(cRm.dataset.clusterRm)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const haDel = e.target.closest("[data-ha-del]");
    if (haDel) {
      try { await api(`/ha/${haDel.dataset.haDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const fwMove = e.target.closest("[data-fw-move]");
    if (fwMove) {
      const [id, dir] = String(fwMove.dataset.fwMove || "").split("|");
      try { await api(`/firewall/${id}`, "PUT", { move_dir: dir }); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const fwEdit = e.target.closest("[data-fw-edit]");
    if (fwEdit) {
      const rule = state.firewall.find((r) => String(r.id) === String(fwEdit.dataset.fwEdit));
      if (rule && $("#fw-edit-modal")) {
        $("#fwem-id").value = String(rule.id);
        $("#fwem-dir").value = rule.direction || "IN";
        $("#fwem-act").value = rule.action || "ACCEPT";
        $("#fwem-proto").value = rule.protocol || "tcp";
        if ($("#fwem-src-ip")) $("#fwem-src-ip").value = rule.src_ip || "";
        if ($("#fwem-src-port")) $("#fwem-src-port").value = rule.src_port || "";
        $("#fwem-ip").value = rule.target_ip || "";
        $("#fwem-port").value = rule.port || "";
        if ($("#fwem-macro")) $("#fwem-macro").value = rule.macro_name || "";
        if ($("#fwem-log")) $("#fwem-log").value = rule.log_level || "nolog";
        const sgSel = $("#fwem-sg");
        if (sgSel) {
          sgSel.innerHTML = `<option value="">Manual Proto/Port</option>${(state.fwGroups || []).map((g) => `<option value="${esc(g.name)}">${esc(g.name)}</option>`).join("")}`;
          sgSel.value = rule.security_group || "";
        }
        $("#fwem-cmt").value = rule.comment || "";
        $("#fw-edit-modal").showModal();
      }
      return;
    }

    const fwDel = e.target.closest("[data-fw-del]");
    if (fwDel) {
      try { await api(`/firewall/${fwDel.dataset.fwDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const volDel = e.target.closest("[data-vol-del]");
    if (volDel && (await uiConfirm("Delete Volume", `Delete unattached volume '${volDel.dataset.volDel}'?`))) {
      const qs = volDel.dataset.storage ? `?storage=${encodeURIComponent(volDel.dataset.storage)}` : storageQS();
      try { await api(`/storage/volumes/${encodeURIComponent(volDel.dataset.volDel)}${qs}`, "DELETE"); flash("Volume removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const snipView = e.target.closest("[data-snippet-view]");
    if (snipView) {
      const sname = snipView.dataset.snippetView;
      const qs = snipView.dataset.storage ? `?storage=${encodeURIComponent(snipView.dataset.storage)}` : storageQS();
      try {
        const res = await api(`/storage/snippets/${encodeURIComponent(sname)}${qs}`);
        if ($("#cp-title")) $("#cp-title").textContent = `Snippet: ${sname}`;
        if ($("#cp-body")) $("#cp-body").textContent = res.content ?? res.data?.content ?? "";
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const snipDel = e.target.closest("[data-snippet-del]");
    if (snipDel && (await uiConfirm("Delete Snippet", `Delete snippet '${snipDel.dataset.snippetDel}'?`))) {
      const qs = snipDel.dataset.storage ? `?storage=${encodeURIComponent(snipDel.dataset.storage)}` : storageQS();
      try { await api(`/storage/snippets/${encodeURIComponent(snipDel.dataset.snippetDel)}${qs}`, "DELETE"); flash("Snippet removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const schedDel = e.target.closest("[data-sched-del]");
    if (schedDel) {
      try { await api(`/schedules/${schedDel.dataset.schedDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const userEdit = e.target.closest("[data-user-edit]");
    if (userEdit) {
      const uname = userEdit.dataset.userEdit;
      const u = state.users.find((x) => x.username === uname) || { username: uname, role: "Administrator", enabled: true, comment: "" };
      if ($("#uem-title")) $("#uem-title").textContent = `Edit User: ${uname}`;
      if ($("#uem-user")) $("#uem-user").value = uname;
      if ($("#uem-role")) { $("#uem-role").value = u.role || "PVEAdmin"; $("#uem-role").disabled = uname === "root"; }
      if ($("#uem-pass")) $("#uem-pass").value = "";
      if ($("#uem-comment")) { $("#uem-comment").value = u.comment || ""; $("#uem-comment").disabled = uname === "root"; }
      if ($("#uem-enabled")) { $("#uem-enabled").checked = u.enabled !== false; $("#uem-enabled").disabled = uname === "root"; }
      $("#user-edit-modal")?.showModal();
      return;
    }

    const userDel = e.target.closest("[data-user-del]");
    if (userDel && (await uiConfirm("Delete User", `Delete user ${userDel.dataset.userDel}?`))) {
      try { await api(`/users/${encodeURIComponent(userDel.dataset.userDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const tokDel = e.target.closest("[data-token-del]");
    if (tokDel && (await uiConfirm("Revoke API Token", `Revoke API token ${tokDel.dataset.tokenDel}?`))) {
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

    if (e.target.id === "upgrade-apt-btn" && (await uiConfirm("Upgrade Debian Packages", "Upgrade all Debian packages now?"))) {
      flash("Upgrading packages (apt-get upgrade -y)...");
      try { const r = await api("/node/updates/upgrade", "POST"); flash(r.message || "Packages upgraded."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "toggle-notes-preview-btn") {
      state.notesPreview = !state.notesPreview;
      renderMain();
      return;
    }

    if (e.target.id === "save-notes-btn") {
      const txt = $("#scope-notes")?.value || "";
      const key = getNotesKey();
      localStorage.setItem(key, txt);
      try { await api("/notes", "PUT", { key, text: txt }); state.notes[key] = txt; state.notesPreview = true; flash("Notes saved to server."); renderMain(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.closest("[data-peer-retry]")) {
      state.peerDetail = null;
      state.peerDetailStatus = "loading";
      state.peerDetailError = "";
      renderMain();
      await refreshAll(true);
      return;
    }
    if (e.target.closest("[data-open-bulk]")) {
      const rows = [
        ...state.vms.filter((v) => !v.is_template).map((v) => `<label class="check-row" style="padding:3px 0;"><input type="checkbox" class="bm-check" value="vm:${v.id}" ${v.status === "running" ? "" : "checked"} /> VM ${v.id} (${esc(v.name)}) - <span class="muted">${esc(v.status)}</span></label>`),
        ...state.containers.filter((c) => !c.is_template).map((c) => `<label class="check-row" style="padding:3px 0;"><input type="checkbox" class="bm-check" value="ct:${esc(c.name)}" ${c.state === "running" ? "" : "checked"} /> CT ${c.ctid || 100} (${esc(c.name)}) - <span class="muted">${esc(c.state)}</span></label>`),
      ];
      if ($("#bulk-guest-list")) $("#bulk-guest-list").innerHTML = rows.join("") || `<span class="muted">No guests available.</span>`;
      if ($("#bm-target")) {
        const peers = (state.clusterPeers || []).filter((p) => p.online);
        $("#bm-target").innerHTML = peers.length
          ? peers.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${esc(p.endpoint || "")})</option>`).join("")
          : `<option value="">No online cluster peers</option>`;
      }
      if ($("#bm-target-wrap") && $("#bm-action")) $("#bm-target-wrap").hidden = $("#bm-action").value !== "migrate";
      $("#bulk-modal")?.showModal();
      return;
    }

    if (e.target.id === "bm-toggle-all") {
      const boxes = [...document.querySelectorAll(".bm-check")];
      const allChecked = boxes.length && boxes.every((b) => b.checked);
      boxes.forEach((b) => { b.checked = !allChecked; });
      return;
    }

    if (e.target.id === "corosync-init-btn") {
      try { await api("/cluster/corosync-init", "POST"); flash("Corosync configuration written & service restarted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "ceph-install-btn" && (await uiConfirm("Install Ceph", "Install Ceph packages via apt-get?"))) {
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
    if (realmDel) {
      try { await api(`/realms/${encodeURIComponent(realmDel.dataset.realmDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const aclDel = e.target.closest("[data-acl-del]");
    if (aclDel) {
      try { await api(`/acls/${aclDel.dataset.aclDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const zfsScrub = e.target.closest("[data-zfs-scrub]");
    if (zfsScrub) {
      try {
        const r = await api("/storage/zfs/scrub", "POST", { pool: zfsScrub.dataset.zfsScrub });
        flash(r.message || "ZFS scrub started."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const histRange = e.target.closest("[data-hist-range]");
    if (histRange) {
      state.historyRange = histRange.dataset.histRange;
      await refreshAll(); return;
    }

    const ctBak = e.target.closest("[data-ct-backup]");
    if (ctBak) {
      const st = $("#ct-bak-storage")?.value || state.ctBakStorage || "local";
      const mode = $("#ct-bak-mode")?.value || "snapshot";
      state.ctBakStorage = st;
      flash(`Backing up CT ${ctBak.dataset.ctBackup} to '${st}' (${mode})...`);
      try { await api(`/containers/${encodeURIComponent(ctBak.dataset.ctBackup)}/backup?storage=${encodeURIComponent(st)}&mode=${encodeURIComponent(mode)}`, "POST"); flash(`CT backup created on '${st}'.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctSnapRb = e.target.closest("[data-ct-snap-rb]");
    if (ctSnapRb && (await uiConfirm("Rollback CT Snapshot", `Rollback CT '${state.scopeId}' to snapshot '${ctSnapRb.dataset.ctSnapRb}'? Running CT will be stopped.`))) {
      flash(`Rolling back CT '${state.scopeId}' to '${ctSnapRb.dataset.ctSnapRb}'...`);
      try {
        const r = await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots/${encodeURIComponent(ctSnapRb.dataset.ctSnapRb)}/rollback`, "POST");
        flash(r.message || "Rollback complete.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctSnapDel = e.target.closest("[data-ct-snap-del]");
    if (ctSnapDel) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots/${encodeURIComponent(ctSnapDel.dataset.ctSnapDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmRmDisk = e.target.closest("[data-vm-rm-disk]");
    if (vmRmDisk && (await uiConfirm("Remove Extra Disk", `Detach and delete extra disk #${Number(vmRmDisk.dataset.vmRmDisk) + 1}? (VM must be stopped)`))) {
      try { await api(`/vms/${state.scopeId}/disks/${vmRmDisk.dataset.vmRmDisk}`, "DELETE"); flash("Extra disk deleted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const vmRmNic = e.target.closest("[data-vm-rm-nic]");
    if (vmRmNic && (await uiConfirm("Remove Extra NIC", "Remove extra NIC from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.extra_nics || []).filter((_, i) => i !== Number(vmRmNic.dataset.vmRmNic));
        try { await api(`/vms/${state.scopeId}`, "PUT", { extra_nics: next }); flash("Extra NIC removed."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return;
    }
    const vmRmPci = e.target.closest("[data-vm-rm-pci]");
    if (vmRmPci && (await uiConfirm("Detach PCIe Device", "Detach PCIe device from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.pci_devices || []).filter((_, i) => i !== Number(vmRmPci.dataset.vmRmPci));
        try { await api(`/vms/${state.scopeId}`, "PUT", { pci_devices: next }); flash("PCIe device detached."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return;
    }
    const vmRmUsb = e.target.closest("[data-vm-rm-usb]");
    if (vmRmUsb && (await uiConfirm("Detach USB Device", "Detach USB device from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.usb_devices || []).filter((_, i) => i !== Number(vmRmUsb.dataset.vmRmUsb));
        try { await api(`/vms/${state.scopeId}`, "PUT", { usb_devices: next }); flash("USB device detached."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return;
    }
    const vmRmFs = e.target.closest("[data-vm-rm-fs]");
    if (vmRmFs && (await uiConfirm("Detach VirtIO-FS", `Detach VirtIO-FS share${vmRmFs.dataset.vmRmFs} from VM?`))) {
      try { await api(`/vms/${state.scopeId}`, "PUT", { remove_virtiofs_idx: Number(vmRmFs.dataset.vmRmFs) }); flash("VirtIO-FS share detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const poolDel = e.target.closest("[data-pool-del]");
    if (poolDel && (await uiConfirmId(`Remove storage pool '${poolDel.dataset.poolDel}' from configuration?`, poolDel.dataset.poolDel, "Remove Storage", "Remove"))) {
      try { await api(`/storage/pools/${encodeURIComponent(poolDel.dataset.poolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const sdnDel = e.target.closest("[data-sdn-del]");
    if (sdnDel) {
      try { await api(`/sdn/${encodeURIComponent(sdnDel.dataset.sdnDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const repDel = e.target.closest("[data-rep-del]");
    if (repDel) {
      try { await api(`/replication/${repDel.dataset.repDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const tplRow = e.target.closest("[data-tpl-select]");
    if (tplRow) {
      state.selectedTplId = tplRow.dataset.tplSelect;
      renderTplCatalog();
      return;
    }

    if (e.target.id === "open-ct-tpl-modal") {
      const btn = e.target;
      state.tplSearch = "";
      state.tplSection = "all";
      state.selectedTplId = "";
      state.tplModalTarget = btn.dataset.tplPeer
        ? { peerNode: btn.dataset.tplPeer, storageId: btn.dataset.tplStorage || "local" }
        : { peerNode: "", storageId: state.scopeType === "storage" ? state.scopeId : "local" };
      if ($("#ct-tpl-search")) $("#ct-tpl-search").value = "";
      if ($("#ct-tpl-modal-status")) $("#ct-tpl-modal-status").textContent = "";
      renderTplCatalog();
      $("#ct-tpl-modal")?.showModal();
      return;
    }

    const localTplDel = e.target.closest("[data-local-tpl-del]");
    if (localTplDel && (await uiConfirm("Delete Template", `Delete template ${localTplDel.dataset.localTplDel}?`))) {
      try { await api(`/storage/lxc-templates/${encodeURIComponent(localTplDel.dataset.localTplDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmRmCi = e.target.closest("[data-vm-rm-ci]");
    if (vmRmCi && (await uiConfirm("Remove Cloud-Init Drive", `Remove Cloud-Init drive from VM ${vmRmCi.dataset.vmRmCi}?`))) {
      try { await api(`/vms/${vmRmCi.dataset.vmRmCi}`, "PUT", { remove_cloudinit: true }); flash("Cloud-Init drive removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const poolEdit = e.target.closest("[data-pool-edit]");
    if (poolEdit) {
      const p = state.pools.find((x) => x.id === poolEdit.dataset.poolEdit);
      if (p) { state.editingPool = p; state.openDrawer = state.openDrawer === "edit-pool" ? "" : "edit-pool"; renderMain(); }
      return;
    }

    const netEdit = e.target.closest("[data-net-edit]");
    if (netEdit) {
      const n = state.interfaces.find((x) => x.name === netEdit.dataset.netEdit);
      if (n) { state.editingNet = n; state.openDrawer = state.openDrawer === "edit-net" ? "" : "edit-net"; renderMain(); }
      return;
    }

    const repoTog = e.target.closest("[data-repo-toggle]");
    if (repoTog) {
      const [idxStr, file, enStr] = repoTog.dataset.repoToggle.split("|");
      try {
        await api("/node/apt-repos/toggle", "POST", { index: Number(idxStr), file, enabled: enStr === "1" });
        flash(`APT repository ${enStr === "1" ? "enabled" : "disabled"}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmClone = e.target.closest("[data-vm-clone]");
    if (vmClone) {
      const id = vmClone.dataset.vmClone;
      const pools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
      if ($("#clm-title")) $("#clm-title").textContent = `Clone VM ${id}`;
      if ($("#clm-kind")) $("#clm-kind").value = "vm";
      if ($("#clm-source")) $("#clm-source").value = id;
      if ($("#clm-tid")) $("#clm-tid").value = "";
      if ($("#clm-name")) $("#clm-name").value = `vm-${id}-clone`;
      if ($("#clm-mode-wrap")) $("#clm-mode-wrap").hidden = false;
      if ($("#clm-storage")) $("#clm-storage").innerHTML = [`<option value="">Same as source</option>`, ...pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)} (${esc(p.kind)})</option>`)].join("");
      $("#clone-modal")?.showModal();
      return;
    }

    const vmTpl = e.target.closest("[data-vm-tpl]");
    if (vmTpl && (await uiConfirm("Convert VM to Template", `Convert VM ${vmTpl.dataset.vmTpl} to a read-only template?`))) {
      try { await api(`/vms/${vmTpl.dataset.vmTpl}/template`, "POST"); flash(`VM ${vmTpl.dataset.vmTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const vmMig = e.target.closest("[data-vm-migrate]");
    if (vmMig) {
      const id = vmMig.dataset.vmMigrate;
      if (!state.clusterPeers?.length) await api("/cluster/peers").then((r) => { state.clusterPeers = r.data || []; }).catch(() => {});
      const localHost = state.telemetry?.hostname || "cerove";
      const srcNode = vmMig.dataset.sourceNode || localHost;
      if ($("#mgm-title")) $("#mgm-title").textContent = `Migrate VM ${id}${srcNode !== localHost ? ` (from ${srcNode})` : ""}`;
      if ($("#mgm-kind")) $("#mgm-kind").value = "vm";
      if ($("#mgm-source")) $("#mgm-source").value = id;
      if ($("#mgm-source-node")) $("#mgm-source-node").value = srcNode === localHost ? "" : srcNode;
      if ($("#mgm-online")) $("#mgm-online").checked = vmMig.dataset.vmOnline === "1";
      const allNodes = [{ name: localHost, online: true }, ...(state.clusterPeers || [])].filter((p) => p.name !== srcNode);
      if ($("#mgm-target")) {
        $("#mgm-target").innerHTML = allNodes.length
          ? allNodes.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${p.online ? "Online" : "Offline"})</option>`).join("")
          : `<option value="">-- Join a peer in Datacenter -> Cluster first --</option>`;
      }
      $("#migrate-modal")?.showModal();
      return;
    }

    const ctClone = e.target.closest("[data-ct-clone]");
    if (ctClone) {
      const name = ctClone.dataset.ctClone;
      const pools = state.pools.length ? state.pools : [{ id: "local", kind: "dir" }];
      if ($("#clm-title")) $("#clm-title").textContent = `Clone CT '${name}'`;
      if ($("#clm-kind")) $("#clm-kind").value = "ct";
      if ($("#clm-source")) $("#clm-source").value = name;
      if ($("#clm-tid")) $("#clm-tid").value = "";
      if ($("#clm-name")) $("#clm-name").value = `${name}-clone`;
      if ($("#clm-mode-wrap")) $("#clm-mode-wrap").hidden = true;
      if ($("#clm-storage")) $("#clm-storage").innerHTML = [`<option value="">Same / local</option>`, ...pools.map((p) => `<option value="${esc(p.id)}">${esc(p.id)} (${esc(p.kind)})</option>`)].join("");
      $("#clone-modal")?.showModal();
      return;
    }

    const ctTpl = e.target.closest("[data-ct-tpl]");
    if (ctTpl && (await uiConfirm("Convert CT to Template", `Convert CT ${ctTpl.dataset.ctTpl} to a template?`))) {
      try { await api(`/containers/${encodeURIComponent(ctTpl.dataset.ctTpl)}/template`, "POST"); flash(`CT ${ctTpl.dataset.ctTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const netDel = e.target.closest("[data-net-del]");
    if (netDel && (await uiConfirm("Remove Network Interface", `Remove interface '${netDel.dataset.netDel}' from /etc/network/interfaces?`))) {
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

    const fwIpsetDel = e.target.closest("[data-fwipset-del]");
    if (fwIpsetDel) {
      try { await api(`/firewall/ipsets/${encodeURIComponent(fwIpsetDel.dataset.fwipsetDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const haAffDel = e.target.closest("[data-haaff-del]");
    if (haAffDel) {
      try { await api(`/ha/affinity/${encodeURIComponent(haAffDel.dataset.haaffDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const grpDel = e.target.closest("[data-group-del]");
    if (grpDel) {
      try { await api(`/groups/${encodeURIComponent(grpDel.dataset.groupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const mapDel = e.target.closest("[data-mapping-del]");
    if (mapDel) {
      try { await api(`/mappings/${encodeURIComponent(mapDel.dataset.mappingDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "toggle-ksm-btn") {
      try {
        const next = !(state.ksm?.run);
        await api("/node/ksm", "POST", { enabled: next });
        flash(`KSM memory deduplication ${next ? "enabled" : "disabled"}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    if (e.target.id === "notif-test-btn") {
      flash("Sending test alert...");
      try {
        const r = await api("/notifications/test", "POST", {});
        flash(`Test alert delivered via: ${(r.delivered || []).join(", ")}`);
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const rpoolDel = e.target.closest("[data-rpool-del]");
    if (rpoolDel) {
      try { await api(`/resource-pools/${encodeURIComponent(rpoolDel.dataset.rpoolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const peerSnapBtn = e.target.closest("[data-peer-snap-create]");
    if (peerSnapBtn) {
      const [pNode, base] = peerSnapBtn.dataset.peerSnapCreate.split("|");
      const name = $("#peer-snap-name")?.value?.trim() || `remote-snap-${Math.floor(Date.now() / 1000)}`;
      try {
        await api("/cluster/proxy", "POST", { node: pNode, method: "POST", path: `${base}/snapshots`, body: { name } });
        flash(`Snapshot '${name}' created on peer '${pNode}'.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const peerBtn = e.target.closest("[data-peer-node]");
    if (peerBtn && (await uiConfirm("Peer Action", `Send action to peer node '${peerBtn.dataset.peerNode}' (${peerBtn.dataset.peerPath})?`))) {
      try {
        const body = peerBtn.dataset.peerBody ? JSON.parse(peerBtn.dataset.peerBody) : null;
        const method = peerBtn.dataset.peerMethod || "POST";
        await api("/cluster/proxy", "POST", { node: peerBtn.dataset.peerNode, method, path: peerBtn.dataset.peerPath, body });
        flash(`Proxied action to peer '${peerBtn.dataset.peerNode}'.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const ctMig = e.target.closest("[data-ct-migrate]");
    if (ctMig) {
      const cname = ctMig.dataset.ctMigrate;
      if (!state.clusterPeers?.length) await api("/cluster/peers").then((r) => { state.clusterPeers = r.data || []; }).catch(() => {});
      const localHost = state.telemetry?.hostname || "cerove";
      const srcNode = ctMig.dataset.sourceNode || localHost;
      if ($("#mgm-title")) $("#mgm-title").textContent = `Migrate CT '${cname}'${srcNode !== localHost ? ` (from ${srcNode})` : ""}`;
      if ($("#mgm-kind")) $("#mgm-kind").value = "ct";
      if ($("#mgm-source")) $("#mgm-source").value = cname;
      if ($("#mgm-source-node")) $("#mgm-source-node").value = srcNode === localHost ? "" : srcNode;
      if ($("#mgm-online")) $("#mgm-online").checked = true;
      const allNodes = [{ name: localHost, online: true }, ...(state.clusterPeers || [])].filter((p) => p.name !== srcNode);
      if ($("#mgm-target")) {
        $("#mgm-target").innerHTML = allNodes.length
          ? allNodes.map((p) => `<option value="${esc(p.name)}">${esc(p.name)} (${p.online ? "Online" : "Offline"})</option>`).join("")
          : `<option value="">-- Join a peer in Datacenter -> Cluster first --</option>`;
      }
      $("#migrate-modal")?.showModal();
      return;
    }

    if (e.target.id === "ceph-boot-btn" && (await uiConfirm("Bootstrap Ceph", "Bootstrap Ceph MON + MGR on this node?"))) {
      const net = (await uiPrompt("Ceph Network", "Ceph public network CIDR (leave blank to auto-detect):", "")) || "";
      flash("Bootstrapping Ceph MON + MGR...");
      try { const r = await api("/ceph/bootstrap", "POST", { public_network: net }); flash(r.message || "Ceph bootstrapped."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }

    const iscsiOut = e.target.closest("[data-iscsi-logout]");
    if (iscsiOut && (await uiConfirm("iSCSI Logout", "Logout of this iSCSI session?"))) {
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
      const vmId = String(vmSer.dataset.vmSerial);
      const target = `serial:${vmId}`;
      closeActiveConsoles();
      state.scopeType = "vm";
      state.scopeId = vmId;
      state.tab = "console";
      state.shellTarget = target;
      renderAll();
      connectShell(target);
      return;
    }
  });

  document.addEventListener("submit", async (e) => {
    const formId = e.target?.getAttribute?.("id") || "";
    if (formId === "shell-input-form") {
      e.preventDefault();
      const inp = $("#shell-cmd-input");
      if (!shellWs || shellWs.readyState !== WebSocket.OPEN) { connectShell(state.shellTarget); return; }
      appendShell(`$ ${inp.value}\n`);
      shellWs.send(`${inp.value}\n`);
      inp.value = "";
      return;
    }
    if (formId === "create-cluster-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/cluster/create", "POST", { cluster_name: String(fd.get("cluster_name")), endpoint: window.location.origin });
        flash("Cluster created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "join-node-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/cluster/join", "POST", {
          name: String(fd.get("name")),
          endpoint: String(fd.get("endpoint")),
          token: String(fd.get("token") || state.cluster?.join_token || ""),
        });
        e.target.reset(); flash("Peer node added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "restore-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const archive = String(fd.get("archive") || "");
      const idRaw = String(fd.get("target_id") || "").trim();
      const nameRaw = String(fd.get("target_name") || "").trim();
      const brRaw = String(fd.get("bridge") || "").trim();
      const stRaw = String(fd.get("target_storage") || "").trim();
      const diskRaw = String(fd.get("disk_gb") || "").trim();
      $("#restore-modal")?.close();
      flash(`Restoring ${archive}...`);
      try {
        const res = await api(`/backups/${encodeURIComponent(archive)}/restore${storageQS()}`, "POST", {
          target_storage: stRaw || null,
          target_id: idRaw ? Number(idRaw) : null,
          target_name: nameRaw || null,
          bridge: brRaw || null,
          disk_gb: diskRaw ? Number(diskRaw) : null,
        });
        flash(res.message || res.restored || "Backup restored.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ha-watchdog-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/ha/watchdog", "PUT", { softdog_enabled: fd.get("softdog_enabled") === "1" });
        state.haWatchdog = { ...(res.data || {}), device_present: state.haWatchdog?.device_present || false };
        flash("HA watchdog configuration updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ha-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const rawTarget = String(fd.get("ha_target") || "");
      const [rtype, vidStr, cname] = rawTarget.includes("|") ? rawTarget.split("|") : ["vm", String(fd.get("vmid") || "100"), ""];
      try {
        await api("/ha", "POST", {
          vmid: Number(vidStr || 100),
          resource_type: rtype || "vm",
          ct_name: cname || "",
          group: String(fd.get("group") || ""),
          desired_state: String(fd.get("desired_state") || "started"),
          max_relocate: Number(fd.get("max_relocate") || 1),
        });
        flash("HA resource policy saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ha-group-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const nodes = [];
      const priorities = {};
      for (const tok of String(fd.get("nodes") || "").split(",").map((s) => s.trim()).filter(Boolean)) {
        const [nName, prioStr] = tok.split(":");
        const clean = (nName || "").trim();
        if (!clean) continue;
        nodes.push(clean);
        if (prioStr !== undefined && prioStr.trim() !== "" && !Number.isNaN(Number(prioStr))) {
          priorities[clean] = Number(prioStr);
        }
      }
      try {
        await api("/ha/groups", "POST", {
          name: String(fd.get("name") || ""),
          nodes,
          restricted: fd.get("restricted") === "1",
          nofailback: fd.get("nofailback") === "1",
          priorities,
        });
        e.target.reset(); flash("HA group saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ha-affinity-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const resources = String(fd.get("resources") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api("/ha/affinity", "POST", {
          name: String(fd.get("name") || ""),
          kind: String(fd.get("kind") || "negative"),
          resources,
          comment: String(fd.get("comment") || ""),
        });
        e.target.reset(); flash("HA affinity rule saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "fw-ipset-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cidrs = String(fd.get("cidrs") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api("/firewall/ipsets", "POST", {
          name: String(fd.get("name") || ""),
          cidrs,
          comment: String(fd.get("comment") || ""),
        });
        e.target.reset(); flash("Firewall IPSet saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "fw-options-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall/options", "PUT", {
          enabled: fd.get("enabled") === "1",
          policy_in: String(fd.get("policy_in") || "ACCEPT"),
          policy_out: String(fd.get("policy_out") || "ACCEPT"),
          log_level: String(fd.get("log_level") || "nolog"),
        });
        flash("Firewall options saved. Click 'Apply to nftables' to enforce."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "group-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const members = String(fd.get("members") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api("/groups", "POST", {
          name: String(fd.get("name") || ""),
          members,
          comment: String(fd.get("comment") || ""),
        });
        e.target.reset(); flash("User group saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "mapping-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/mappings", "POST", {
          id: String(fd.get("id") || ""),
          kind: String(fd.get("kind") || "pci"),
          device_id: String(fd.get("device_id") || ""),
          node: state.telemetry?.hostname || "cerove",
          comment: String(fd.get("comment") || ""),
        });
        e.target.reset(); flash("Hardware resource mapping saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "add-bridge-form") {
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
    if (formId === "add-bond-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/network/bond", "POST", {
          name: String(fd.get("name")),
          slaves: String(fd.get("slaves")),
          mode: String(fd.get("mode") || "802.3ad"),
          xmit_hash_policy: String(fd.get("xmit_hash_policy") || "layer2+3"),
          lacp_rate: String(fd.get("lacp_rate") || "fast"),
        });
        e.target.reset();
        flash("Linux Bond written to /etc/network/interfaces. Click 'Apply Configuration' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "add-vlan-form") {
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
    if (formId === "host-sys-form") {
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
    if (formId === "fw-alias-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall/aliases", "POST", { name: String(fd.get("name")), cidr: String(fd.get("cidr")), comment: String(fd.get("comment") || "") });
        e.target.reset(); flash("Firewall alias saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "fw-group-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const multiRaw = String(fd.get("multi_rules") || "").trim();
      const rules = multiRaw
        ? multiRaw.split(";").map((s) => s.trim()).filter(Boolean).map((entry) => {
            const [p, pts] = entry.split(":");
            return { protocol: (p || "tcp").trim(), ports: (pts || "any").trim(), direction: "IN", action: "ACCEPT" };
          })
        : null;
      try {
        await api("/firewall/groups", "POST", {
          name: String(fd.get("name")),
          protocol: String(fd.get("protocol") || "tcp"),
          ports: String(fd.get("ports") || "any"),
          rules,
        });
        e.target.reset(); flash("Security group saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "rpool-form") {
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
    if (formId === "zfs-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devices = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!(await uiConfirm("Create ZFS Pool", `WARNING: Creating ZFS pool will erase ${devices.join(", ")}. Continue?`))) return;
      try {
        const r = await api("/storage/zfs", "POST", { name: String(fd.get("name")), raid_level: String(fd.get("raid_level") || "single"), devices });
        e.target.reset(); flash(r.message || "ZFS pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "lvmthin-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dev = String(fd.get("device") || "");
      if (!(await uiConfirm("Create LVM-Thin Pool", `WARNING: Creating LVM-Thin pool will erase ${dev}. Continue?`))) return;
      try {
        const r = await api("/storage/lvmthin", "POST", { name: String(fd.get("name")), device: dev });
        e.target.reset(); flash(r.message || "LVM-Thin pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "fw-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall", "POST", {
          scope: String(fd.get("scope") || "datacenter"),
          src_ip: String(fd.get("src_ip") || "").trim() || null,
          src_port: String(fd.get("src_port") || "").trim() || null,
          target_ip: String(fd.get("target_ip") || ""),
          iface: String(fd.get("iface") || ""),
          security_group: String(fd.get("security_group") || ""),
          macro_name: String(fd.get("macro_name") || ""),
          direction: String(fd.get("direction")),
          action: String(fd.get("action")),
          protocol: String(fd.get("protocol") || "tcp"),
          port: String(fd.get("port") || "any"),
          log_level: String(fd.get("log_level") || "nolog"),
          comment: String(fd.get("comment") || ""),
        });
        e.target.reset(); flash("Firewall rule added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "guest-fw-opts-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const scope = String(fd.get("scope") || "");
      try {
        await api(`/firewall/guest-options?scope=${encodeURIComponent(scope)}`, "PUT", {
          enabled: fd.get("enabled") === "1",
          dhcp: fd.get("dhcp") === "1",
          macfilter: fd.get("macfilter") === "1",
          policy_in: String(fd.get("policy_in") || "ACCEPT"),
          policy_out: String(fd.get("policy_out") || "ACCEPT"),
        });
        flash(`Saved firewall options for ${scope} & applied nftables.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "acl-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/acls", "POST", {
          path: String(fd.get("path")),
          user: String(fd.get("user")),
          role: String(fd.get("role")),
          propagate: fd.get("propagate") === "1",
        });
        e.target.reset(); flash("Object ACL added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "zfs-snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/storage/zfs/snapshots", "POST", { dataset: String(fd.get("dataset")), name: String(fd.get("name")) });
        e.target.reset(); flash(r.message || "ZFS snapshot created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "sched-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const ttype = String(fd.get("target_type") || "all");
      const vmidRaw = String(fd.get("vmid") || "");
      const ctRaw = String(fd.get("ct_name") || "").trim();
      try {
        await api("/schedules", "POST", {
          node: String(fd.get("node") || "").trim() || null,
          selection_mode: String(fd.get("selection_mode") || "include"),
          pool: String(fd.get("pool") || "").trim() || null,
          target_type: ttype,
          vmid: ttype !== "ct" && vmidRaw ? Number(vmidRaw) : null,
          ct_name: ttype === "ct" && ctRaw ? ctRaw : null,
          target_storage: String(fd.get("target_storage") || "local"),
          compression: String(fd.get("compression") || "zstd"),
          mode: String(fd.get("mode") || "snapshot"),
          start_time: String(fd.get("start_time") || "").trim(),
          interval_hours: Number(fd.get("interval_hours") || 24),
          keep_last: Number(fd.get("keep_last") || 5),
          keep_daily: Number(fd.get("keep_daily") || 0),
          keep_weekly: Number(fd.get("keep_weekly") || 0),
          keep_monthly: Number(fd.get("keep_monthly") || 0),
          keep_yearly: Number(fd.get("keep_yearly") || 0),
          enabled: true,
        });
        flash("Backup schedule created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "prune-sim-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      state.pruneSim = {
        keep_last: Number(fd.get("keep_last") || 0),
        keep_daily: Number(fd.get("keep_daily") || 0),
        keep_weekly: Number(fd.get("keep_weekly") || 0),
        keep_monthly: Number(fd.get("keep_monthly") || 0),
      };
      renderMain();
      return;
    }
    if (formId === "dc-options-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/datacenter/options", "PUT", {
          keyboard: String(fd.get("keyboard") || "en-us"),
          language: String(fd.get("language") || "en"),
          console: String(fd.get("console") || "novnc"),
          migration_type: String(fd.get("migration_type") || "secure"),
          migration_network: String(fd.get("migration_network") || "").trim(),
          mac_prefix: String(fd.get("mac_prefix") || "52:54:00").trim(),
          max_workers: Number(fd.get("max_workers") || 4),
          next_id_min: Number(fd.get("next_id_min") || 100),
          next_id_max: Number(fd.get("next_id_max") || 999999),
        });
        state.dcOptions = res.data || state.dcOptions;
        flash("Datacenter options saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "node-cert-upload-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/node/certificates/upload", "POST", {
          cert_pem: String(fd.get("cert_pem") || ""),
          key_pem: String(fd.get("key_pem") || ""),
        });
        state.tlsCert = res.data || null;
        e.target.reset(); flash("Node TLS certificate installed."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "notif-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/notifications", "PUT", {
          webhook_url: String(fd.get("webhook_url") || ""),
          gotify_url: String(fd.get("gotify_url") || ""),
          gotify_token: String(fd.get("gotify_token") || ""),
          smtp_host: String(fd.get("smtp_host") || ""),
          smtp_port: Number(fd.get("smtp_port") || 587),
          smtp_user: String(fd.get("smtp_user") || ""),
          smtp_pass: String(fd.get("smtp_pass") || ""),
          smtp_from: String(fd.get("smtp_from") || ""),
          smtp_to: String(fd.get("smtp_to") || ""),
          notify_on_backup: fd.get("notify_on_backup") === "1",
          notify_on_ha: fd.get("notify_on_ha") === "1",
        });
        flash("Notification settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "realm-form") {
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
    if (formId === "sec-policy-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/security/policy", "PUT", { enforce_2fa: fd.get("enforce_2fa") === "1" });
        flash("Global 2FA security policy updated."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "remote-bak-form") {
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
          auto_encrypt: fd.get("auto_encrypt") === "1",
          auto_sync: fd.get("auto_sync") === "1",
        });
        flash("Remote backup & encryption settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "iscsi-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/storage/iscsi", "POST", { portal: String(fd.get("portal")), iqn: String(fd.get("iqn") || "") || null });
        e.target.reset(); flash(r.message || "iSCSI target connected."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ceph-pool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/pools", "POST", { name: String(fd.get("name")), pg_num: Number(fd.get("pg_num") || 32), register_storage: true });
        e.target.reset(); flash(r.message || "Ceph pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ceph-fs-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/fs", "POST", { name: String(fd.get("name")) });
        e.target.reset(); flash(r.message || "CephFS created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "acme-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/acme", "PUT", {
          domain: String(fd.get("domain")),
          email: String(fd.get("email")),
          enabled: true,
          challenge_type: String(fd.get("challenge_type") || "http-01"),
          dns_provider: String(fd.get("dns_provider") || ""),
          dns_api_token: String(fd.get("dns_api_token") || ""),
        });
        flash("ACME configuration saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ceph-osd-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/ceph/osd", "POST", { device: String(fd.get("device")) });
        e.target.reset(); flash("Ceph OSD created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "user-form") {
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
        state.lastRecoveryCodes = res.recovery_codes || [];
        state.lastTotpUser = String(fd.get("username"));
        e.target.reset(); flash("User created (Argon2id hashed)."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "pool-form") {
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
    if (formId === "raid-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devs = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!(await uiConfirm("Create RAID Array", `WARNING: Creating RAID will erase ${devs.join(", ")}. Continue?`))) return;
      try {
        const r = await api("/raid/create", "POST", { name: String(fd.get("name")), engine: String(fd.get("engine")), level: String(fd.get("level")), devices: devs });
        state.openDrawer = ""; flash(r.message || "RAID array created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "smb-share-form") {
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
    if (formId === "smb-user-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/smb/users", "POST", { username: String(fd.get("username")), password: String(fd.get("password")) });
        state.openDrawer = ""; flash("SMB user saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "import-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Converting & importing virtual disk (qemu-img convert)...");
      try {
        await api(`/vms/${state.scopeId}/import-disk`, "POST", { source_path: String(fd.get("source_path")) });
        state.openDrawer = ""; flash("Virtual disk imported & attached to VM."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "sdn-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const svlanRaw = String(fd.get("s_vlan") || "").trim();
      try {
        await api("/sdn", "POST", {
          name: String(fd.get("name")),
          zone_kind: String(fd.get("zone_kind") || "vxlan"),
          vni: Number(fd.get("vni") || 100),
          s_vlan: svlanRaw ? Number(svlanRaw) : 0,
          peers: String(fd.get("peers") || ""),
          cidr: String(fd.get("cidr") || ""),
          dhcp_range: String(fd.get("dhcp_range") || ""),
          snat: fd.get("snat") === "1",
        });
        e.target.reset(); flash("SDN VNet saved. Click 'Apply SDN' to activate."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "rep-form") {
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
    if (formId === "token-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const expStr = String(fd.get("expire_date") || "").trim();
      const expires_at = expStr ? Math.floor(Date.parse(`${expStr}T23:59:59Z`) / 1000) : null;
      const comment = String(fd.get("comment") || "").trim() || null;
      try {
        const res = await api("/tokens", "POST", {
          user: String(fd.get("user") || "root"),
          token_name: String(fd.get("token_name")),
          role: String(fd.get("role")),
          expires_at,
          comment,
          privsep: fd.get("privsep") === "1",
        });
        state.lastCreatedToken = res.data?.token_header || "";
        e.target.reset(); flash("API token created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "metric-cfg-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api("/metrics/config", "PUT", {
          kind: String(fd.get("kind") || "disabled"),
          url: String(fd.get("url") || "").trim(),
          org: String(fd.get("org") || "").trim(),
          bucket: String(fd.get("bucket") || "").trim(),
          token: String(fd.get("token") || "").trim(),
          prefix: String(fd.get("prefix") || "cero").trim(),
        });
        state.metricConfig = res.data || state.metricConfig;
        flash("Metric server configuration saved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "fw-edit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const id = fd.get("id");
      try {
        const rawIp = String(fd.get("target_ip") || "").trim();
        const rawSrcIp = String(fd.get("src_ip") || "").trim();
        await api(`/firewall/${id}`, "PUT", {
          direction: String(fd.get("direction") || "IN"),
          action: String(fd.get("action") || "ACCEPT"),
          protocol: String(fd.get("protocol") || "tcp"),
          src_ip: rawSrcIp === "any" ? "" : rawSrcIp,
          src_port: String(fd.get("src_port") || "").trim(),
          target_ip: rawIp === "any" ? "" : rawIp,
          port: String(fd.get("port") || "any").trim() || "any",
          macro_name: String(fd.get("macro_name") || "").trim(),
          security_group: String(fd.get("security_group") || "").trim(),
          log_level: String(fd.get("log_level") || "nolog"),
          comment: String(fd.get("comment") || "").trim(),
        });
        $("#fw-edit-modal")?.close();
        flash(`Updated firewall rule #${id}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "snippet-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const st = e.target.dataset.storage || state.scopeId || "local";
      try {
        await api(`/storage/snippets?storage=${encodeURIComponent(st)}`, "POST", {
          name: String(fd.get("name") || "").trim(),
          content: String(fd.get("content") || ""),
        });
        e.target.reset();
        flash("Snippet saved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "cloudinit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api(`/vms/${state.scopeId}/cloudinit`, "POST", {
          user: String(fd.get("user") || "ubuntu"),
          password: String(fd.get("password") || ""),
          ssh_key: String(fd.get("ssh_key") || ""),
          ip_cidr: String(fd.get("ip_cidr") || ""),
          gateway: String(fd.get("gateway") || ""),
          dns: String(fd.get("dns") || ""),
          ipv6_cidr: String(fd.get("ipv6_cidr") || ""),
          ipv6_gateway: String(fd.get("ipv6_gateway") || ""),
          searchdomain: String(fd.get("searchdomain") || ""),
          cicustom: String(fd.get("cicustom") || "").trim(),
          ciupgrade: fd.get("ciupgrade") === "1",
          custom_user_data: String(fd.get("custom_user_data") || ""),
        });
        flash(res.live_reloaded ? "Cloud-Init ISO regenerated & reloaded into running VM." : "Cloud-Init ISO generated. Restart VM to apply.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "edit-vm-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const splitCsv = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api(`/vms/${state.scopeId}`, "PUT", {
          sockets: Number(fd.get("sockets") || 1),
          cores: Number(fd.get("cores")),
          cpu_type: String(fd.get("cpu_type") || "host"),
          cpu_limit: Number(fd.get("cpu_limit") || 0),
          cpu_units: Number(fd.get("cpu_units") || 1024),
          memory_mb: Number(fd.get("memory_mb")),
          balloon_min_mb: Number(fd.get("balloon_min_mb") || 0),
          numa: fd.get("numa") === "1",
          bios: String(fd.get("bios")),
          net_mode: String(fd.get("net_mode") || "bridge"),
          bridge: fd.get("bridge") ? String(fd.get("bridge")) : undefined,
          nic_model: String(fd.get("nic_model") || "virtio"),
          vlan: Number(fd.get("vlan") || 0),
          net0_rate_mbps: Number(fd.get("net0_rate_mbps") || 0),
          mac_addr: String(fd.get("mac_addr") || "").trim(),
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
    if (formId === "vm-hotplug-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const diskRaw = String(fd.get("disk_gb") || "").trim();
      const nicBr = String(fd.get("nic_bridge") || "").trim();
      const nicVlan = String(fd.get("nic_vlan") || "").trim();
      try {
        const r = await api(`/vms/${state.scopeId}/hotplug`, "POST", {
          memory_mb: Number(fd.get("memory_mb")),
          cores: Number(fd.get("cores")),
          disk_gb: diskRaw ? Number(diskRaw) : null,
          nic_bridge: nicBr || null,
          nic_vlan: nicVlan ? Number(nicVlan) : null,
        });
        state.openDrawer = "";
        flash(r.message || "Live hotplug applied.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "vm-monitor-form") {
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
    if (formId === "move-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Moving VM disk to target storage pool...");
      try {
        const res = await api(`/vms/${state.scopeId}/move-disk`, "POST", {
          storage: String(fd.get("storage")),
          disk_idx: Number(fd.get("disk_idx") || 0),
          delete_source: fd.get("delete_source") === "1",
        });
        state.openDrawer = "";
        flash(res.message || "VM disk moved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "add-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/disks`, "POST", {
          size_gb: Number(fd.get("size_gb") || 20),
          storage: String(fd.get("storage") || "") || null,
          bus: String(fd.get("bus") || "") || null,
        });
        state.openDrawer = "";
        flash("Extra disk attached. Restart VM to see new disk.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "add-vm-nic-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (!vm) return;
      const parts = [`bridge=${String(fd.get("bridge") || "vmbr0")}`, `model=${String(fd.get("model") || "virtio")}`];
      const vlan = String(fd.get("vlan") || "").trim();
      const mac = String(fd.get("mac") || "").trim();
      const rate = Number(fd.get("rate") || 0);
      if (vlan) parts.push(`tag=${vlan}`);
      if (mac) parts.push(`mac=${mac}`);
      if (rate > 0) parts.push(`rate=${rate}`);
      const nextNics = [...(vm.extra_nics || []), parts.join(";")];
      try {
        await api(`/vms/${state.scopeId}`, "PUT", { extra_nics: nextNics });
        state.openDrawer = "";
        flash("Extra NIC attached (cold restart VM to activate).");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-add-nic-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vlan = String(fd.get("vlan") || "").trim();
      const rate = Number(fd.get("rate_mbps") || 0);
      const repRaw = String(fd.get("replace_nic_idx") || "").trim();
      try {
        await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", {
          ...(repRaw !== "" ? { remove_nic_idx: Number(repRaw) } : {}),
          add_nic: {
            bridge: String(fd.get("bridge") || "vmbr0"),
            ip_cidr: String(fd.get("ip_cidr") || "").trim() || null,
            gateway: String(fd.get("gateway") || "").trim() || null,
            ipv6_cidr: String(fd.get("ipv6_cidr") || "").trim() || null,
            ipv6_gateway: String(fd.get("ipv6_gateway") || "").trim() || null,
            vlan: vlan ? Number(vlan) : null,
            rate_mbps: rate > 0 ? rate : null,
            mac_addr: String(fd.get("mac_addr") || "").trim() || null,
          },
        });
        state.editingCtNicIdx = null;
        state.openDrawer = "";
        flash(repRaw !== "" ? "Container NIC updated." : "Container NIC added (restart CT to apply).");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "vm-cdrom-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const iso = String(fd.get("iso") || "").trim();
      try {
        const res = await api(`/vms/${state.scopeId}/cdrom`, "POST", { iso: iso || null });
        state.openDrawer = "";
        flash(res.message || "CD/DVD drive updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-vol-mp-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Creating and formatting mount point volume...");
      try {
        await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", {
          add_volume_mp: {
            storage: String(fd.get("storage") || "local"),
            size_gb: Number(fd.get("size_gb") || 10),
            mp_path: String(fd.get("mp_path") || "mnt/data"),
          },
        });
        state.openDrawer = "";
        flash("Allocated volume mount point attached (restart CT to mount).");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-move-vol-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Moving CT volume to target storage pool...");
      try {
        const res = await api(`/containers/${encodeURIComponent(state.scopeId)}/move-volume`, "POST", {
          storage: String(fd.get("storage") || "local"),
          volume: String(fd.get("volume") || "rootfs"),
          delete_source: fd.get("delete_source") === "1",
        });
        state.openDrawer = "";
        flash(res.message || "CT volume moved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get("name") || "").trim();
      flash("Creating CT snapshot...");
      try {
        await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots`, "POST", { name: name || null });
        e.target.reset();
        flash("CT snapshot created.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "tag-color-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const val = String(fd.get("tag_colors") || "").trim();
      localStorage.setItem("cero-tag-colors", val);
      try { await api("/notes", "PUT", { key: "cero-tag-colors", text: val }); state.notes["cero-tag-colors"] = val; flash("Tag colors updated."); renderAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "bulk-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const act = String(fd.get("action") || "start");
      const targetNode = String(fd.get("target_node") || "").trim();
      const selected = [...document.querySelectorAll(".bm-check:checked")].map((b) => b.value);
      if (!selected.length) return;
      if (act === "migrate" && !targetNode) { await uiAlert("Target Required", "Specify Target Cluster Peer node."); return; }
      $("#bulk-modal")?.close();
      flash(`Running bulk ${act} on ${selected.length} guest(s)...`);
      if (act === "backup") {
        let ok = 0; const errs = [];
        for (const item of selected) {
          const [kind, id] = item.split(":");
          try {
            const path = kind === "vm" ? `/vms/${id}/backup` : `/containers/${encodeURIComponent(id)}/backup`;
            await api(path, "POST");
            ok += 1;
          } catch (err) { errs.push(`${item}: ${err.message || "failed"}`); }
        }
        if (errs.length) state.error = `Bulk ${act}: ${ok} ok, ${errs.length} failed (${errs.join("; ")})`;
        flash(`Bulk ${act} finished: ${ok} ok${errs.length ? `, ${errs.length} failed` : ""}.`);
      } else {
        const vms = selected.filter((s) => s.startsWith("vm:")).map((s) => Number(s.slice(3)));
        const cts = selected.filter((s) => s.startsWith("ct:")).map((s) => s.slice(3));
        try {
          const r = await api("/cluster/bulk", "POST", { action: act, vms, cts, target_node: targetNode || null });
          const errs = r.errors || [];
          const ok = r.succeeded || 0;
          if (errs.length) state.error = `Bulk ${act}: ${ok} ok, ${errs.length} failed (${errs.join("; ")})`;
          flash(`Bulk ${act} finished: ${ok} ok${errs.length ? `, ${errs.length} failed` : ""}.`);
        } catch (err) { state.error = err.message; renderMain(); }
      }
      await refreshAll();
      return;
    }
    if (formId === "resize-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/resize`, "POST", {
          size_gb: Number(fd.get("size_gb") || 10),
          disk_idx: Number(fd.get("disk_idx") || 0),
        });
        state.openDrawer = "";
        flash("VM disk resized.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "vm-options-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      try {
        await api(`/vms/${state.scopeId}`, "PUT", {
          name: String(fd.get("name")),
          os_type: String(fd.get("os_type") || "linux"),
          cpu_type: String(fd.get("cpu_type")),
          boot_order: String(fd.get("boot_order") || "dc"),
          display: String(fd.get("display") || "std"),
          tablet: String(fd.get("tablet")) === "1",
          localtime: String(fd.get("localtime")) === "1",
          agent: String(fd.get("agent")) === "1",
          rng: String(fd.get("rng")) === "1",
          secure_boot: String(fd.get("secure_boot")) === "1",
          protection: String(fd.get("protection")) === "1",
          onboot: String(fd.get("onboot")) === "1",
          startup_order: Number(fd.get("startup_order") || 0),
          startup_delay: Number(fd.get("startup_delay") || 0),
          hookscript: String(fd.get("hookscript") || "").trim(),
          tags,
        });
        state.openDrawer = "";
        flash("VM options saved.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.scopeId}/snapshots`, "POST", {
          name: String(fd.get("name")),
          description: String(fd.get("description") || ""),
          include_ram: fd.get("include_ram") === "1",
        });
        e.target.reset(); flash("Snapshot created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-edit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = {};
      if (fd.has("memory_mb")) body.memory_mb = Number(fd.get("memory_mb"));
      if (fd.has("swap_mb")) body.swap_mb = Number(fd.get("swap_mb"));
      if (fd.has("cores")) body.cores = Number(fd.get("cores"));
      if (fd.has("cpu_limit")) body.cpu_limit = Number(fd.get("cpu_limit") || 0);
      if (fd.has("cpu_units")) body.cpu_units = Number(fd.get("cpu_units") || 1024);
      if (fd.has("hostname")) body.hostname = String(fd.get("hostname") || "").trim();
      if (fd.has("searchdomain")) body.searchdomain = String(fd.get("searchdomain") || "").trim();
      if (fd.has("net_mode")) body.net_mode = String(fd.get("net_mode"));
      if (fd.has("bridge") && fd.get("bridge")) body.bridge = String(fd.get("bridge"));
      if (fd.has("ip_cidr")) body.ip_cidr = String(fd.get("ip_cidr"));
      if (fd.has("gateway")) body.gateway = String(fd.get("gateway"));
      if (fd.has("ipv6_cidr")) body.ipv6_cidr = String(fd.get("ipv6_cidr"));
      if (fd.has("ipv6_gateway")) body.ipv6_gateway = String(fd.get("ipv6_gateway"));
      if (fd.has("vlan")) {
        const vr = String(fd.get("vlan") || "").trim();
        body.vlan = vr ? Number(vr) : 0;
      }
      if (fd.has("mac_addr")) body.mac_addr = String(fd.get("mac_addr"));
      if (fd.has("rate_mbps")) body.rate_mbps = Number(fd.get("rate_mbps") || 0);
      if (fd.has("dns")) body.dns = String(fd.get("dns"));
      if (fd.has("onboot")) body.onboot = fd.get("onboot") === "1";
      if (fd.has("nesting")) body.nesting = fd.get("nesting") === "1";
      if (fd.has("features_keyctl")) body.features_keyctl = fd.get("features_keyctl") === "1";
      if (fd.has("features_fuse")) body.features_fuse = fd.get("features_fuse") === "1";
      if (fd.has("features_mknod")) body.features_mknod = fd.get("features_mknod") === "1";
      if (fd.has("features_mount")) body.features_mount = String(fd.get("features_mount") || "").trim();
      if (fd.has("console_mode")) body.console_mode = String(fd.get("console_mode") || "tty");
      if (fd.has("tty")) body.tty = Number(fd.get("tty") ?? 2);
      if (fd.has("entrypoint")) body.entrypoint = String(fd.get("entrypoint") || "").trim();
      if (fd.has("env_vars")) body.env_vars = String(fd.get("env_vars") || "").split(/[\n,]+/).map((s) => s.trim()).filter((s) => s.includes("="));
      if (fd.has("protection")) body.protection = fd.get("protection") === "1";
      if (fd.has("startup_order")) body.startup_order = Number(fd.get("startup_order") || 0);
      if (fd.has("tags")) body.tags = String(fd.get("tags") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (fd.has("add_mount") && String(fd.get("add_mount")).trim()) {
        body.add_mount = String(fd.get("add_mount")).trim();
        if (fd.has("replace_mount_idx")) body.remove_mount_idx = Number(fd.get("replace_mount_idx"));
      }
      if (fd.has("hookscript")) body.hookscript = String(fd.get("hookscript") || "").trim();
      if (fd.has("add_device") && String(fd.get("add_device")).trim()) body.add_device = String(fd.get("add_device")).trim();
      if (fd.has("io_mbps")) body.io_mbps = Number(fd.get("io_mbps") || 0);
      try {
        await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", body);
        state.editingCtMpIdx = null;
        state.openDrawer = "";
        flash(`Updated CT ${state.scopeId} config (restart CT to apply changes).`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "ct-resize-form") {
      e.preventDefault();
      if (state.ctResizing) return;
      const fd = new FormData(e.target);
      const size_gb = Number(fd.get("size_gb") || 20);
      const mode = String(fd.get("mode") || "set");
      const volume = String(fd.get("volume") || "rootfs");
      const btn = e.target.querySelector("#ct-resize-submit-btn");
      state.ctResizing = true;
      if (btn) { btn.disabled = true; btn.textContent = "Resizing..."; }
      flash("Resizing CT disk (please wait)...");
      try {
        const res = await api(`/containers/${encodeURIComponent(state.scopeId)}/resize`, "POST", { size_gb, mode, volume });
        state.openDrawer = "";
        flash(res.message || "CT disk resized.");
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        renderMain();
      } finally {
        state.ctResizing = false;
        const curBtn = $("#ct-resize-submit-btn");
        if (curBtn) { curBtn.disabled = false; curBtn.textContent = "Resize"; }
      }
      return;
    }
      if (formId === "edit-pool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/storage/pools/${encodeURIComponent(String(fd.get("id")))}`, "PUT", {
          content: String(fd.get("content") || "images, backups"),
          enabled: fd.get("enabled") === "1",
        });
        state.openDrawer = ""; state.editingPool = null;
        flash("Storage pool updated."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "edit-net-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const mtuRaw = String(fd.get("mtu") || "").trim();
      try {
        await api(`/network/${encodeURIComponent(String(fd.get("name")))}`, "PUT", {
          cidr: String(fd.get("cidr") || ""),
          gateway: String(fd.get("gateway") || ""),
          ipv6_cidr: String(fd.get("ipv6_cidr") || "").trim(),
          ipv6_gateway: String(fd.get("ipv6_gateway") || "").trim(),
          dhcp: fd.get("dhcp") === "1",
          ports: String(fd.get("ports") || ""),
          mtu: mtuRaw ? Number(mtuRaw) : null,
          comment: String(fd.get("comment") || ""),
          autostart: fd.get("autostart") === "1",
          vlan_aware: fd.get("vlan_aware") === "1",
        });
        state.openDrawer = ""; state.editingNet = null;
        flash("Interface staged. Click 'Apply Configuration (ifreload)' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "cert-upload-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/node/certificates/upload", "POST", {
          cert_pem: String(fd.get("cert_pem") || ""),
          key_pem: String(fd.get("key_pem") || ""),
        });
        state.tlsCert = r.data || null;
        e.target.reset(); flash("Custom TLS certificate installed & proxy restarted."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "apt-repo-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/node/apt-repos", "POST", {
          line: String(fd.get("line") || ""),
          filename: String(fd.get("filename") || "").trim() || null,
        });
        e.target.reset(); flash("APT repository added. Click Refresh (apt-get update)."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "clone-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const kind = String(fd.get("kind"));
      const src = String(fd.get("source_id"));
      const tid = String(fd.get("target_id") || "").trim();
      const st = String(fd.get("target_storage") || "").trim();
      try {
        if (kind === "vm") {
          const linked = String(fd.get("linked") || "0") === "1";
          await api(`/vms/${src}/clone`, "POST", {
            name: String(fd.get("name")),
            target_id: tid ? Number(tid) : null,
            linked,
            target_storage: st || null,
          });
          flash(`Cloned VM ${src}.`);
        } else {
          flash(`Cloning CT ${src}...`);
          const res = await api(`/containers/${encodeURIComponent(src)}/clone`, "POST", {
            name: String(fd.get("name")),
            target_id: tid ? Number(tid) : null,
            target_storage: st || null,
          });
          flash(res.message || `Cloned CT ${src}.`);
        }
        $("#clone-modal")?.close();
        await refreshAll();
      } catch (err) { await uiAlert("Clone Failed", err.message); }
      return;
    }
    if (formId === "migrate-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const kind = String(fd.get("kind"));
      const src = String(fd.get("source_id"));
      const localHost = state.telemetry?.hostname || "cerove";
      const srcNode = String(fd.get("source_node") || "").trim();
      const target = String(fd.get("target_node") || "").trim();
      if (!target) { await uiAlert("Target Required", "Select or add a target cluster peer node first."); return; }
      const online = fd.get("online") === "1";
      try {
        const path = kind === "vm" ? `/vms/${src}/migrate` : `/containers/${encodeURIComponent(src)}/migrate`;
        flash(`Migrating ${kind.toUpperCase()} ${src}${srcNode ? ` (${srcNode} -> ${target})` : ` -> ${target}`}...`);
        const res = srcNode && srcNode !== localHost
          ? await api("/cluster/proxy", "POST", { node: srcNode, method: "POST", path: `/api/v1${path}`, body: { target_node: target, online } })
          : await api(path, "POST", { target_node: target, online });
        $("#migrate-modal")?.close();
        flash(res.message || "Migration initiated.");
        await refreshAll();
      } catch (err) { await uiAlert("Migration Failed", err.message); }
      return;
    }
    if (formId === "user-edit-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const uname = String(fd.get("username"));
      const pass = String(fd.get("password") || "");
      const body = { password: pass || null };
      if (uname !== "root") {
        body.role = String(fd.get("role"));
        body.comment = String(fd.get("comment") || "");
        body.enabled = $("#uem-enabled")?.checked !== false;
      }
      try {
        await api(`/users/${encodeURIComponent(uname)}`, "PUT", body);
        $("#user-edit-modal")?.close();
        flash(`Updated user '${uname}'.`);
        await refreshAll();
      } catch (err) { await uiAlert("Update User Failed", err.message); }
      return;
    }
    if (formId === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading ISO...");
      try {
        await api(`/storage/isos/download${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
        e.target.reset(); flash("ISO downloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "download-tpl-url-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading CT template from URL...");
      try {
        await api(`/storage/lxc-templates/download-url${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
        e.target.reset(); state.openDrawer = ""; flash("CT template downloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (formId === "pull-oci-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Pulling OCI image as CT rootfs template...");
      try {
        const res = await api(`/storage/lxc-templates/oci${storageQS()}`, "POST", {
          image_ref: String(fd.get("image_ref") || "").trim(),
          filename: String(fd.get("filename") || "").trim() || null,
        });
        e.target.reset(); state.openDrawer = ""; flash(`Pulled OCI template: ${res.name || "ok"}`); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    const runXhrUpload = (url, file, label, formEl, { barWrap, barFill, barPct, btn, clearDrawer }) => {
      state.uploading = true;
      if (barWrap) barWrap.hidden = false;
      if (btn) btn.disabled = true;
      const fd = new FormData();
      fd.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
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
          formEl.reset();
          if (clearDrawer) state.openDrawer = "";
          if (barWrap) barWrap.hidden = true;
          flash(`Uploaded ${file.name}`);
          await refreshAll();
        } else {
          let errMsg = `${label} upload failed (HTTP ${xhr.status})`;
          try { const j = JSON.parse(xhr.responseText); if (j.error) errMsg = j.error; } catch {}
          state.error = errMsg;
          renderMain();
        }
      };
      xhr.onerror = () => { state.uploading = false; if (btn) btn.disabled = false; state.error = `${label} upload network error`; renderMain(); };
      xhr.onabort = () => { state.uploading = false; if (btn) btn.disabled = false; state.error = `${label} upload aborted`; renderMain(); };
      xhr.send(fd);
    };
    if (formId === "upload-bak-form") {
      e.preventDefault();
      const file = e.target.querySelector("#bak-file")?.files?.[0];
      if (!file) return;
      runXhrUpload(`/api/v1/backups/upload${storageQS()}`, file, "Backup", e.target, {
        barWrap: $("#bak-upload-bar-wrap"), barFill: $("#bak-upload-bar-fill"), barPct: $("#bak-upload-bar-pct"), btn: $("#upload-bak-btn"), clearDrawer: true,
      });
      return;
    }
    if (formId === "upload-tpl-form") {
      e.preventDefault();
      const file = e.target.querySelector("#tpl-file")?.files?.[0];
      if (!file) return;
      runXhrUpload(`/api/v1/storage/lxc-templates/upload${storageQS()}`, file, "Template", e.target, {
        barWrap: $("#tpl-upload-bar-wrap"), barFill: $("#tpl-upload-bar-fill"), barPct: $("#tpl-upload-bar-pct"), btn: $("#upload-tpl-btn"), clearDrawer: true,
      });
      return;
    }
    if (formId === "upload-iso-form") {
      e.preventDefault();
      const file = e.target.querySelector("#iso-file")?.files?.[0];
      if (!file) return;
      runXhrUpload(`/api/v1/storage/isos/upload${storageQS()}`, file, "ISO", e.target, {
        barWrap: $("#upload-bar-wrap"), barFill: $("#upload-bar-fill"), barPct: $("#upload-bar-pct"), btn: $("#upload-iso-btn"), clearDrawer: false,
      });
      return;
    }
    if (formId === "peer-upload-form") {
      e.preventDefault();
      const file = e.target.querySelector('input[name="file"]')?.files?.[0];
      const pNode = e.target.dataset.peerNode || "";
      const pPath = e.target.dataset.peerPath || "";
      if (!file || !pNode || !pPath) return;
      runXhrUpload(`/api/v1/cluster/proxy-upload?node=${encodeURIComponent(pNode)}&path=${encodeURIComponent(pPath)}`, file, "Peer storage", e.target, {
        barWrap: $("#peer-upload-bar-wrap"), barFill: $("#peer-upload-bar-fill"), barPct: $("#peer-upload-bar-pct"), btn: $("#peer-upload-btn"), clearDrawer: true,
      });
    }
  });

  document.addEventListener("change", async (e) => {
    const fwTog = e.target.closest("[data-fw-toggle]");
    if (fwTog) {
      const id = Number(fwTog.dataset.fwToggle);
      try { await api(`/firewall/${id}`, "PUT", { enabled: fwTog.checked }); flash(`Rule #${id} ${fwTog.checked ? "enabled" : "disabled"}.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
    }
    if (e.target.id === "dc-search-kind") {
      state.dcSearchKind = e.target.value;
      renderMain();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "dc-search-input") {
      state.dcSearch = e.target.value;
      renderMain();
      const inp = $("#dc-search-input");
      if (inp) { inp.focus(); const len = inp.value.length; inp.setSelectionRange(len, len); }
    }
  });
}

function maybeEnterPopoutMode() {
  const params = new URLSearchParams(window.location.search);
  const popTarget = params.get("console");
  const popVnc = params.get("vnc");
  const popNode = params.get("node") || "";
  if (!state.authed || (!popTarget && !popVnc)) return false;
  document.body.classList.add("popout-mode");
  $(".pve-tree-pane")?.setAttribute("hidden", "");
  $("#split-tree")?.setAttribute("hidden", "");
  $(".pve-context-pane")?.setAttribute("hidden", "");
  $("#split-ctx")?.setAttribute("hidden", "");
  $("#pve-tasks-dock")?.setAttribute("hidden", "");
  $("#split-dock")?.setAttribute("hidden", "");
  $("#main-toolbar")?.setAttribute("hidden", "");
  if (popVnc) {
    document.title = `Cero VE noVNC VM ${popVnc}${popNode ? ` @ ${popNode}` : ""}`;
    $("#main-content").innerHTML = `<section class="panel" style="padding:10px 12px;"><div class="panel-head" style="margin-bottom:8px;"><h2>VM ${esc(popVnc)} noVNC Console${popNode ? ` (${esc(popNode)})` : ""}</h2><div class="action-row"><button type="button" class="btn-secondary btn-sm" id="inline-vnc-cad">Ctrl+Alt+Del</button><button type="button" class="btn-secondary btn-sm" id="inline-vnc-clip">Clipboard</button><button type="button" class="btn-secondary btn-sm" id="inline-vnc-scale">Scale</button><button type="button" class="btn-secondary btn-sm" id="inline-vnc-fs">Fullscreen</button></div></div><div id="inline-vnc-screen" class="vnc-screen" style="height:calc(100vh - 140px);"></div><p class="helper-text" id="inline-vnc-status" style="margin-top:8px;">Connecting to noVNC...</p></section>`;
    connectInlineVnc(Number(popVnc), popNode);
    return true;
  }
  document.title = `Cero VE Console (${popTarget})`;
  $("#main-content").innerHTML = renderShellPane(popTarget);
  const box = $("#shell-output-box");
  if (box) box.style.height = "calc(100vh - 130px)";
  connectShell(popTarget);
  return true;
}

async function boot() {
  const saved = localStorage.getItem("cero-native-theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  $("#toggle-theme-btn").textContent = saved === "dark" ? "Light" : "Dark";
  const savedUser = localStorage.getItem("cero-saved-user");
  if (savedUser && $("#login-user")) $("#login-user").value = savedUser;
  try {
    const cachedPeers = JSON.parse(sessionStorage.getItem("cero-cluster-peers") || "null");
    if (Array.isArray(cachedPeers)) state.clusterPeers = cachedPeers;
  } catch {}
  bindEvents();
  initSplitters();
  loadUiPrefs();
  renderAll();
  fetch("/api/v1/auth/realms-public").then((r) => r.json()).then((j) => {
    if (j.version) {
      state.version = j.version;
      document.querySelectorAll(".version-tag").forEach((el) => { el.textContent = `v${j.version}`; });
    }
    const realms = Array.isArray(j.data) ? j.data : [];
    const sel = $("#login-realm");
    if (sel && realms.length) {
      sel.innerHTML = `<option value="pam">Linux PAM / Local</option>` + realms.map((r) => `<option value="${r.kind === "oidc" ? `oidc:${esc(r.name)}` : esc(r.name)}">${esc(r.name)} (${esc((r.kind || "").toUpperCase())})</option>`).join("");
    }
    const wrap = $("#oidc-login-wrap");
    const oidcRealms = realms.filter((r) => r.kind === "oidc");
    if (wrap && oidcRealms.length) {
      wrap.innerHTML = oidcRealms.map((r) => `<a class="btn-secondary" style="width:100%;text-align:center;" href="/api/v1/auth/oidc/start?realm=${encodeURIComponent(r.name)}">Sign in with SSO (${esc(r.name)})</a>`).join("");
    }
  }).catch(() => {});
  await refreshAll();
  if (maybeEnterPopoutMode()) return;
  setInterval(() => {
    if (!state.authed || document.hidden || state.uploading || state.openDrawer || document.querySelector("dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    refreshAll(true);
  }, 2500);
}

boot();
