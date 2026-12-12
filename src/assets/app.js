const state = {
  authed: false,
  // Proxmox 1:1 3-pane selection: scopeType = 'datacenter' | 'node' | 'vm' | 'ct' | 'storage'
  scopeType: "datacenter",
  scopeId: "datacenter",
  tab: "summary",
  search: "",
  dockCollapsed: false,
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
  interfaces: [],
  schedules: [],
  users: [],
  tokens: [],
  pools: [],
  zfsPools: [],
  lxcTemplates: [],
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
let shellWs = null;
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

async function api(path, method = "GET", body = null) {
  const opts = { method, credentials: "include", headers: {} };
  if (body) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api/v1${path}`, opts);
  if (res.status === 401) {
    state.authed = false;
    renderAuth();
    throw new Error("AUTH_REQUIRED");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

async function refreshAll(silent = false) {
  try {
    const [node, vms, cts, isos, backups, tasks, cluster, ha, fw, hist, nets, scheds, users, tokens, pools, zfs, lxcTpls, sdn, reps, pcis] = await Promise.all([
      api("/node/telemetry"),
      api("/vms"),
      api("/containers"),
      api("/storage/isos"),
      api("/backups"),
      api("/tasks"),
      api("/cluster"),
      api("/ha"),
      api("/firewall"),
      api("/node/history").catch(() => ({ data: [] })),
      api("/network").catch(() => ({ data: [] })),
      api("/schedules").catch(() => ({ data: [] })),
      api("/users").catch(() => ({ data: [] })),
      api("/tokens").catch(() => ({ data: [] })),
      api("/storage/pools").catch(() => ({ data: [] })),
      api("/storage/zfs").catch(() => ({ data: [] })),
      api("/storage/lxc-templates").catch(() => ({ data: [] })),
      api("/sdn").catch(() => ({ data: [] })),
      api("/replication").catch(() => ({ data: [] })),
      api("/node/pci").catch(() => ({ data: [] })),
    ]);
    state.authed = true;
    state.telemetry = node.telemetry;
    state.disks = node.disks || [];
    state.vms = vms.data || [];
    state.containers = cts.data || [];
    state.isos = isos.data || [];
    state.backups = backups.data || [];
    state.tasks = tasks.data || [];
    state.cluster = cluster.data || null;
    state.ha = ha.data || [];
    state.firewall = fw.data || [];
    state.history = hist.data || [];
    state.interfaces = nets.data || [];
    state.schedules = scheds.data || [];
    state.users = users.data || [];
    state.tokens = tokens.data || [];
    state.pools = pools.data || [];
    state.zfsPools = zfs.data || [];
    state.lxcTemplates = lxcTpls.data || [];
    state.sdn = sdn.data || [];
    state.replications = reps.data || [];
    state.pciDevices = pcis.data || [];
    if (state.scopeType === "vm" && state.tab === "snapshots") {
      const snaps = await api(`/vms/${state.scopeId}/snapshots`).catch(() => ({ data: [] }));
      state.snapshots = snaps.data || [];
    }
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
  if (!(silent && state.tab === "shell")) {
    renderMain();
  }
}

function renderTree() {
  const host = state.telemetry?.hostname || "cerove";
  const q = state.search.toLowerCase();
  const vms = state.vms.filter((v) => !q || String(v.name).toLowerCase().includes(q) || String(v.id).includes(q));
  const cts = state.containers.filter((c) => !q || String(c.name).toLowerCase().includes(q));

  const isActive = (t, id) => state.scopeType === t && String(state.scopeId) === String(id);
  const items = [
    `<button type="button" class="tree-item ${isActive("datacenter", "datacenter") ? "active" : ""}" data-scope="datacenter" data-id="datacenter">
       <span class="dot dot-online"></span><span>Datacenter</span>
     </button>`,
    `<button type="button" class="tree-item tree-indent-1 ${isActive("node", host) ? "active" : ""}" data-scope="node" data-id="${esc(host)}">
       <span class="dot dot-online"></span><span>${esc(host)}</span>
     </button>`,
    ...vms.map(
      (v) => `<button type="button" class="tree-item tree-indent-2 ${isActive("vm", v.id) ? "active" : ""}" data-scope="vm" data-id="${v.id}">
        <span class="dot ${v.status === "running" ? "dot-online" : "dot-stopped"}"></span>
        <span>${v.id} (${esc(v.name)})</span>
      </button>`
    ),
    ...cts.map(
      (c) => `<button type="button" class="tree-item tree-indent-2 ${isActive("ct", c.name) ? "active" : ""}" data-scope="ct" data-id="${esc(c.name)}">
        <span class="dot ${c.state === "running" ? "dot-online" : "dot-stopped"}"></span>
        <span>ct (${esc(c.name)})</span>
      </button>`
    ),
    `<button type="button" class="tree-item tree-indent-2 ${isActive("storage", "local") ? "active" : ""}" data-scope="storage" data-id="local">
       <span class="dot dot-online"></span><span>local (storage)</span>
     </button>`,
  ];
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
    ];
  }
  if (state.scopeType === "node") {
    return [
      ["summary", "Summary"],
      ["shell", "Shell"],
      ["network", "Network"],
      ["pci", "PCIe / GPU"],
      ["disks", "Disks"],
    ];
  }
  if (state.scopeType === "vm") {
    return [
      ["summary", "Summary"],
      ["hardware", "Hardware"],
      ["cloudinit", "Cloud-Init"],
      ["snapshots", "Snapshots"],
      ["backup", "Backup"],
    ];
  }
  if (state.scopeType === "ct") {
    return [
      ["summary", "Summary"],
      ["shell", "Console"],
    ];
  }
  return [
    ["summary", "Summary"],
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
        `<button type="button" class="ctx-item ${state.tab === k ? "active" : ""}" data-tab="${k}">${label}</button>`
    )
    .join("");
}

function renderTasksDock() {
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
          <div class="metric-grid">
            <div class="metric-block"><div class="metric-label"><span>CPU</span><span>${t?.cpu_cores || 0} Cores</span></div><div class="metric-value">${t?.cpu_usage_pct || 0}%</div><div class="bar"><div class="bar-fill" style="width:${t?.cpu_usage_pct || 0}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>Memory</span><span>${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}</span></div><div class="metric-value">${memPct}%</div><div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>Storage</span><span>${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}</span></div><div class="metric-value">${diskPct}%</div><div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>Guests</span><span>VMs / LXC</span></div><div class="metric-value">${runVms}/${state.vms.length} VM · ${runCts}/${state.containers.length} CT</div></div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Nodes</h2></div>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Status</th><th>CPU</th><th>Memory</th><th>Uptime</th></tr></thead>
          <tbody><tr><td><strong>${esc(host)}</strong></td><td><span class="status-tag status-running">Online</span></td><td>${t?.cpu_usage_pct || 0}%</td><td>${memPct}%</td><td>${formatUptime(t?.uptime_secs)}</td></tr></tbody></table></div>
        </section>`;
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
                : `<div class="action-row"><span class="helper-text" style="margin:0;">Join Token: <code>${esc(c.join_token)}</code></span><button type="button" class="btn-secondary btn-sm" id="sync-cluster-btn">Sync Configs</button></div>`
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
        </section>`;
    } else if (state.tab === "backup") {
      html = `
        <section class="panel">
          <div class="panel-head"><h2>Scheduled Backup Jobs</h2></div>
          <form id="sched-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Target VM</label><select name="vmid"><option value="">All VMs</option>${state.vms.map((v) => `<option value="${v.id}">${v.id} (${esc(v.name)})</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Interval</label><select name="interval_hours"><option value="1">Hourly (1h)</option><option value="6">Every 6h</option><option value="12">Every 12h</option><option value="24" selected>Daily (24h)</option><option value="168">Weekly (7d)</option></select></div>
            <button type="submit" class="btn-primary">Add Schedule</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>ID</th><th>Target</th><th>Interval</th><th>Last Run</th><th>Remove</th></tr></thead>
          <tbody>${state.schedules.map((s) => `<tr><td>${s.id}</td><td>${s.vmid ? `VM ${s.vmid}` : "All VMs"}</td><td>Every ${s.interval_hours}h</td><td>${s.last_run ? formatTime(s.last_run) : "Pending"}</td><td><button type="button" class="btn-danger btn-xs" data-sched-del="${s.id}">Delete</button></td></tr>`).join("") || `<tr><td colspan="5">No backup schedules configured.</td></tr>`}</tbody></table></div>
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
        </section>`;
    } else {
      html = `<section class="panel"><div class="panel-head"><h2>Storage Pools (Dir / NFS / SMB / ZFS / LVM-Thin)</h2></div>
        <form id="pool-form" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Pool ID</label><input name="id" required placeholder="nas-nfs" /></div>
          <div class="field-group" style="margin:0;"><label>Type</label><select name="kind"><option value="dir">Directory</option><option value="nfs">NFS</option><option value="cifs">SMB / CIFS</option><option value="zfs">ZFS Pool</option><option value="lvmthin">LVM-Thin</option></select></div>
          <div class="field-group" style="margin:0;"><label>Target / Export</label><input name="target" required placeholder="192.168.1.10:/export or rpool" /></div>
          <div class="field-group" style="margin:0;"><label>Content</label><input name="content" value="images, backups" /></div>
          <button type="submit" class="btn-primary">Add Storage</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Target</th><th>Mountpoint</th><th>Content</th><th>Action</th></tr></thead>
        <tbody>${state.pools.map((p) => `<tr><td><strong>${esc(p.id)}</strong></td><td><code>${esc(p.kind)}</code></td><td><code>${esc(p.target)}</code></td><td><code>${esc(p.mountpoint)}</code></td><td>${esc(p.content)}</td><td>${p.id === "local" ? "-" : `<button type="button" class="btn-danger btn-xs" data-pool-del="${esc(p.id)}">Remove</button>`}</td></tr>`).join("")}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h2>Detected ZFS Pools (zpool list)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Alloc</th><th>Free</th><th>Health</th></tr></thead>
        <tbody>${state.zfsPools.map((z) => `<tr><td><strong>${esc(z.name)}</strong></td><td>${esc(z.size)}</td><td>${esc(z.alloc)}</td><td>${esc(z.free)}</td><td><span class="status-tag status-running">${esc(z.health)}</span></td></tr>`).join("") || `<tr><td colspan="5">No ZFS pools detected on host.</td></tr>`}</tbody></table></div></section>`;
    }
  } else if (state.scopeType === "node") {
    heading = `Node '${host}' - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    if (state.tab === "summary") {
      const memPct = pct(t?.mem_used_bytes, t?.mem_total_bytes);
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      html = `
        <section class="panel">
          <div class="panel-head"><h2>${esc(host)}</h2><span class="status-tag status-running">${t?.kvm_available ? "KVM Enabled" : "QEMU Mode"}</span></div>
          <div class="metric-grid">
            <div class="metric-block"><div class="metric-label"><span>CPU Usage</span><span>${t?.cpu_cores || 0} Cores</span></div><div class="metric-value">${t?.cpu_usage_pct || 0}%</div><div class="bar"><div class="bar-fill" style="width:${t?.cpu_usage_pct || 0}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>RAM Usage</span><span>${formatBytes(t?.mem_used_bytes)} / ${formatBytes(t?.mem_total_bytes)}</span></div><div class="metric-value">${memPct}%</div><div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>HD Space</span><span>${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}</span></div><div class="metric-value">${diskPct}%</div><div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></div>
            <div class="metric-block"><div class="metric-label"><span>Uptime</span><span>${esc(t?.kernel || "")}</span></div><div class="metric-value">${formatUptime(t?.uptime_secs)}</div></div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Real-Time Performance (Last 2 Minutes)</h2></div>
          <div class="metric-grid">
            ${renderSvgChart("CPU Usage (%)", state.history.map((p) => p.cpu_pct), 100, "#17e8c4", "%")}
            ${renderSvgChart("Memory Usage (%)", state.history.map((p) => p.mem_pct), 100, "#5b6ef5", "%")}
            ${renderSvgChart("Network RX (KB/s)", state.history.map((p) => p.net_rx_kbs), null, "#17e8c4", " KB/s")}
          </div>
        </section>`;
    } else if (state.tab === "network") {
      html = `
        <section class="panel">
          <div class="panel-head">
            <h2>Network Interfaces &amp; Linux Bridges</h2>
            <button type="button" class="btn-primary btn-sm" id="apply-net-btn">Apply Configuration (ifreload)</button>
          </div>
          <form id="add-bridge-form" class="field-row" style="margin-bottom:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Bridge Name</label><input name="name" required placeholder="vmbr1" /></div>
            <div class="field-group" style="margin:0;"><label>Bridge Ports (optional)</label><input name="ports" placeholder="none or enp0s8" /></div>
            <div class="field-group" style="margin:0;"><label>IPv4 / CIDR (optional)</label><input name="cidr" placeholder="10.10.0.1/24" /></div>
            <div class="field-group" style="margin:0;"><label>Gateway (optional)</label><input name="gateway" placeholder="10.10.0.254" /></div>
            <button type="submit" class="btn-secondary">Create Bridge</button>
          </form>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>State</th><th>MAC</th><th>IPv4</th></tr></thead>
          <tbody>${state.interfaces.map((n) => `<tr><td><strong>${esc(n.name)}</strong></td><td>${esc(n.kind)}</td><td><span class="status-tag status-${n.state === "UP" ? "running" : "stopped"}">${esc(n.state)}</span></td><td><code>${esc(n.mac)}</code></td><td><code>${esc((n.ipv4 || []).join(", ") || "-")}</code></td></tr>`).join("") || `<tr><td colspan="5">No interfaces detected.</td></tr>`}</tbody></table></div>
        </section>`;
    } else if (state.tab === "shell") {
      html = renderShellPane("host");
    } else if (state.tab === "pci") {
      html = `<section class="panel"><div class="panel-head"><h2>Host PCIe / GPU Devices (VFIO Passthrough)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>BDF Address</th><th>Device</th></tr></thead>
        <tbody>${state.pciDevices.map((d) => `<tr><td><code>${esc(d.bdf)}</code></td><td>${esc(d.description)}</td></tr>`).join("") || `<tr><td colspan="2">No PCI devices reported (lspci).</td></tr>`}</tbody></table></div></section>`;
    } else {
      html = `<section class="panel"><div class="panel-head"><h2>Host Disks</h2></div>
        <ul style="margin:0;padding-left:18px;font-family:var(--font-mono);font-size:0.84rem;">${state.disks.map((d) => `<li>${esc(d)}</li>`).join("") || "<li>No block disks</li>"}</ul></section>`;
    }
  } else if (state.scopeType === "vm") {
    const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
    if (!vm) {
      html = `<section class="panel"><p class="helper-text">VM not found.</p></section>`;
    } else {
      heading = `VM ${vm.id} (${vm.name}) - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
      toolbar.innerHTML = vm.status === "running"
        ? `<button type="button" class="btn-primary btn-sm" data-vm-vnc="${vm.id}" data-vm-name="${esc(vm.name)}">Console</button>
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="1">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${vm.id}">Shutdown</button>
           <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${vm.id}">Stop</button>`
        : `${vm.is_template ? "" : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${vm.id}">Start</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-clone="${vm.id}">Clone</button>
           ${vm.is_template ? `<span class="status-tag status-running">Template</span>` : `<button type="button" class="btn-secondary btn-sm" data-vm-tpl="${vm.id}">Convert to Template</button>`}
           <button type="button" class="btn-secondary btn-sm" data-vm-migrate="${vm.id}" data-vm-online="0">Migrate</button>
           <button type="button" class="btn-danger btn-sm" data-vm-del="${vm.id}">Remove</button>`;

      if (state.tab === "summary") {
        html = `<section class="panel"><div class="panel-head"><h2>Status</h2><span class="status-tag status-${esc(vm.status)}">${vm.status === "running" ? "Running" : "Stopped"}</span></div>
          <div class="metric-grid">
            <div class="metric-block"><div class="metric-label"><span>CPUs</span><span>${esc(vm.cpu_type)}</span></div><div class="metric-value">${vm.sockets || 1}x${vm.cores} vCPU</div></div>
            <div class="metric-block"><div class="metric-label"><span>Memory</span><span>Allocated</span></div><div class="metric-value">${vm.memory_mb} MiB</div></div>
            <div class="metric-block"><div class="metric-label"><span>Bootdisk</span><span>${esc(vm.disk_bus)}</span></div><div class="metric-value">${vm.disk_gb} GiB</div></div>
            <div class="metric-block"><div class="metric-label"><span>Network / BIOS</span><span>${esc(vm.bios)}</span></div><div class="metric-value">${esc(vm.bridge)}</div></div>
          </div></section>`;
      } else if (state.tab === "hardware") {
        const bridges = t?.bridges || ["vmbr0"];
        html = `<section class="panel"><div class="panel-head"><h2>Hardware Configuration</h2></div>
          <form id="edit-vm-form" class="field-row" style="align-items:end;">
            <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${vm.cores}" /></div>
            <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="256" step="256" value="${vm.memory_mb}" /></div>
            <div class="field-group" style="margin:0;"><label>BIOS</label><select name="bios"><option value="seabios" ${vm.bios === "seabios" ? "selected" : ""}>SeaBIOS</option><option value="ovmf" ${vm.bios === "ovmf" ? "selected" : ""}>OVMF (UEFI)</option></select></div>
            <div class="field-group" style="margin:0;"><label>Bridge</label><select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${vm.bridge === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>CD/DVD (ISO)</label><select name="iso"><option value="">None</option>${state.isos.map((i) => `<option value="${esc(i.name)}" ${vm.iso === i.name ? "selected" : ""}>${esc(i.name)}</option>`).join("")}</select></div>
            <div class="field-group" style="margin:0;"><label>Extra NIC Bridges (comma)</label><input name="extra_nics" value="${esc((vm.extra_nics || []).join(","))}" placeholder="vmbr1,vnet100" /></div>
            <div class="field-group" style="margin:0;"><label>PCIe Passthrough BDF (comma)</label><input name="pci_devices" value="${esc((vm.pci_devices || []).join(","))}" placeholder="0000:01:00.0" /></div>
            <button type="submit" class="btn-primary">Apply</button>
          </form>
          <form id="add-disk-form" class="field-row" style="margin-top:12px;align-items:end;">
            <div class="field-group" style="margin:0;"><label>Attach Extra Disk (GiB) — current extra: ${(vm.extra_disks || []).length}</label><input name="size_gb" type="number" min="1" value="20" /></div>
            <button type="submit" class="btn-secondary">Add Disk</button>
          </form></section>`;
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
    heading = `CT '${state.scopeId}' - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    if (ct) {
      toolbar.innerHTML = ct.state === "running"
        ? `<button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(ct.name)}">Stop</button>`
        : `<button type="button" class="btn-primary btn-sm" data-ct-act="start" data-ct-name="${esc(ct.name)}">Start</button>
           <button type="button" class="btn-danger btn-sm" data-ct-act="destroy" data-ct-name="${esc(ct.name)}">Remove</button>`;
    }
    html = state.tab === "shell"
      ? renderShellPane(`lxc:${state.scopeId}`)
      : `<section class="panel"><div class="panel-head"><h2>Container Status</h2><span class="status-tag status-${ct?.state === "running" ? "running" : "stopped"}">${esc(ct?.state || "unknown")}</span></div><p class="helper-text">IPv4: <code>${esc(ct?.ipv4 || "-")}</code></p></section>`;
  } else {
    heading = `Storage 'local' - ${state.tab[0].toUpperCase() + state.tab.slice(1)}`;
    if (state.tab === "isos") {
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images</h2></div>
        <form id="upload-iso-form" class="field-row" style="margin-bottom:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO</label><input id="iso-file" name="file" type="file" accept=".iso,.img" required /></div><button type="submit" class="btn-primary" id="upload-iso-btn">Upload</button></form>
        <div id="upload-bar-wrap" hidden style="margin-bottom:10px;"><div class="metric-label"><span>Uploading...</span><span id="upload-bar-pct">0%</span></div><div class="bar"><div class="bar-fill" id="upload-bar-fill" style="width:0%"></div></div></div>
        <form id="download-iso-form" class="field-row" style="margin-bottom:12px;align-items:end;"><div class="field-group" style="margin:0;"><label>Download from URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="ubuntu.iso" /></div><button type="submit" class="btn-secondary">Download</button></form>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th><th>Action</th></tr></thead><tbody>${state.isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-iso-del="${esc(i.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No ISOs.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cttemplates") {
      html = `<section class="panel"><div class="panel-head"><h2>LXC Container Templates (images.linuxcontainers.org)</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Template</th><th>Dist</th><th>Release</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${state.lxcTemplates.map((tpl) => `<tr><td><code>${esc(tpl.id)}</code></td><td>${esc(tpl.dist)}</td><td>${esc(tpl.release)}</td><td><span class="status-tag status-${tpl.cached ? "running" : "stopped"}">${tpl.cached ? "Cached" : "Remote"}</span></td><td><button type="button" class="btn-primary btn-xs" data-tpl-dl="${esc(tpl.dist)}|${esc(tpl.release)}">Download</button></td></tr>`).join("")}</tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      html = `<section class="panel"><div class="panel-head"><h2>All Backups</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Actions</th></tr></thead><tbody>${state.backups.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-danger btn-xs" data-bak-del="${esc(b.name)}">Remove</button></div></td></tr>`).join("") || `<tr><td colspan="3">No backups.</td></tr>`}</tbody></table></div></section>`;
    } else {
      const diskPct = pct(t?.disk_used_bytes, t?.disk_total_bytes);
      html = `<section class="panel"><div class="panel-head"><h2>Storage 'local' Summary</h2></div><div class="metric-block"><div class="metric-label"><span>Usage</span><span>${formatBytes(t?.disk_used_bytes)} / ${formatBytes(t?.disk_total_bytes)}</span></div><div class="metric-value">${diskPct}%</div><div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></div></section>`;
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
  const maxVal = fixedMax || Math.max(10, ...values);
  const pts = values.length > 1
    ? values
        .map((v, idx) => {
          const x = (idx / (values.length - 1)) * w;
          const y = h - Math.min(1, Math.max(0, v / maxVal)) * (h - 8) - 4;
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(" ")
    : `0,${h - 4} ${w},${h - 4}`;

  return `
    <div class="metric-block">
      <div class="metric-label"><span>${esc(title)}</span><strong>${latest}${unit}</strong></div>
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="display:block;">
        <polyline fill="none" stroke="${strokeColor}" stroke-width="2" points="${pts}" />
      </svg>
    </div>`;
}

function renderShellPane(target) {
  state.shellTarget = target;
  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Shell (${esc(target)})</h2>
        <button type="button" class="btn-primary btn-sm" id="shell-connect-btn">Connect</button>
      </div>
      <div id="shell-output-box" class="shell-box">${esc(state.shellOutput || "Click 'Connect' to start shell.")}</div>
      <form id="shell-input-form" class="action-row">
        <input id="shell-cmd-input" type="text" placeholder="Type command and press Enter..." style="flex:1;min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:4px;background:var(--bg);font-family:var(--font-mono);" />
        <button type="submit" class="btn-primary btn-sm">Send</button>
      </form>
    </section>`;
}

function connectShell(target) {
  if (shellWs) { try { shellWs.close(); } catch {} shellWs = null; }
  state.shellTarget = target;
  state.shellOutput = `[Connecting to ${target}...]\n`;
  renderMain();
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  shellWs = new WebSocket(`${proto}://${window.location.host}/api/v1/shell/ws?target=${encodeURIComponent(target)}`);
  shellWs.onopen = () => appendShell(`[Connected to ${target}]\n`);
  shellWs.onmessage = (ev) => appendShell(ev.data);
  shellWs.onclose = () => appendShell("\n[Disconnected]\n");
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
      e.target.reset();
      await refreshAll();
    } catch (err) {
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

  $("#open-vm-modal-btn").addEventListener("click", () => {
    const bridges = state.telemetry?.bridges || ["vmbr0"];
    $("#vm-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    $("#vm-iso").innerHTML = [`<option value="">None</option>`, ...state.isos.map((i) => `<option value="${esc(i.name)}">${esc(i.name)}</option>`)].join("");
    $("#vm-error").hidden = true;
    $("#vm-modal").showModal();
  });
  $("#open-ct-modal-btn").addEventListener("click", () => { $("#ct-error").hidden = true; $("#ct-modal").showModal(); });

  $("#create-vm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await api("/vms", "POST", {
        name: String(fd.get("name")), sockets: Number(fd.get("sockets")), cores: Number(fd.get("cores")),
        cpu_type: String(fd.get("cpu_type")), memory_mb: Number(fd.get("memory_mb")), disk_gb: Number(fd.get("disk_gb")),
        disk_bus: String(fd.get("disk_bus")), machine: String(fd.get("machine")), bios: String(fd.get("bios")),
        bridge: String(fd.get("bridge")), iso: String(fd.get("iso")) || null,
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
      await api("/containers", "POST", { name, dist: String(fd.get("dist")), release: String(fd.get("release")) });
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
    const scopeBtn = e.target.closest("[data-scope]");
    if (scopeBtn) {
      state.scopeType = scopeBtn.dataset.scope;
      state.scopeId = scopeBtn.dataset.id;
      state.tab = "summary";
      closeTree();
      renderAll();
      await refreshAll(true);
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      state.tab = tabBtn.dataset.tab;
      renderAll();
      await refreshAll(true);
      return;
    }
    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) { document.getElementById(closeBtn.dataset.closeModal)?.close(); return; }
    if (e.target.id === "shell-connect-btn") { connectShell(state.shellTarget); return; }

    const vncBtn = e.target.closest("[data-vm-vnc]");
    if (vncBtn) { openVncConsole(Number(vncBtn.dataset.vmVnc), vncBtn.dataset.vmName || ""); return; }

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
    if (bakRes && confirm(`Restore ${bakRes.dataset.bakRestore}?`)) { await api(`/backups/${encodeURIComponent(bakRes.dataset.bakRestore)}/restore`, "POST"); flash("Backup restored."); await refreshAll(); return; }

    const bakDel = e.target.closest("[data-bak-del]");
    if (bakDel && confirm(`Delete ${bakDel.dataset.bakDel}?`)) { await api(`/backups/${encodeURIComponent(bakDel.dataset.bakDel)}`, "DELETE"); await refreshAll(); return; }

    const snapRb = e.target.closest("[data-snap-rb]");
    if (snapRb && confirm(`Rollback to ${snapRb.dataset.snapRb}?`)) { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapRb.dataset.snapRb)}/rollback`, "POST"); flash("Rollback complete."); return; }

    const snapDel = e.target.closest("[data-snap-del]");
    if (snapDel) { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapDel.dataset.snapDel)}`, "DELETE"); await refreshAll(); return; }

    const ctAct = e.target.closest("[data-ct-act]");
    if (ctAct) { await api(`/containers/${encodeURIComponent(ctAct.dataset.ctName)}/${ctAct.dataset.ctAct}`, "POST"); await refreshAll(); return; }

    const isoDel = e.target.closest("[data-iso-del]");
    if (isoDel && confirm(`Delete ${isoDel.dataset.isoDel}?`)) { await api(`/storage/isos/${encodeURIComponent(isoDel.dataset.isoDel)}`, "DELETE"); await refreshAll(); return; }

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
      flash(`Downloading LXC template ${dist}/${release}...`);
      try { await api("/storage/lxc-templates/download", "POST", { dist, release }); flash(`Downloaded ${dist}/${release}.`); await refreshAll(); }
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
        });
        e.target.reset();
        flash("Bridge written to /etc/network/interfaces. Click 'Apply Configuration' to activate.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return;
    }
    if (e.target.id === "fw-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api("/firewall", "POST", { direction: String(fd.get("direction")), action: String(fd.get("action")), protocol: String(fd.get("protocol")), port: String(fd.get("port") || "any") });
      e.target.reset(); flash("Firewall rule added."); await refreshAll(); return;
    }
    if (e.target.id === "sched-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vmidRaw = String(fd.get("vmid") || "");
      await api("/schedules", "POST", { vmid: vmidRaw ? Number(vmidRaw) : null, interval_hours: Number(fd.get("interval_hours") || 24), enabled: true });
      flash("Backup schedule created."); await refreshAll(); return;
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
          content: String(fd.get("content") || "images, backups"),
        });
        e.target.reset(); flash("Storage pool added."); await refreshAll();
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
      await api(`/vms/${state.scopeId}`, "PUT", {
        cores: Number(fd.get("cores")),
        memory_mb: Number(fd.get("memory_mb")),
        bios: String(fd.get("bios")),
        bridge: String(fd.get("bridge")),
        iso: String(fd.get("iso")),
        extra_nics: splitCsv(fd.get("extra_nics")),
        pci_devices: splitCsv(fd.get("pci_devices")),
      });
      flash("Hardware updated."); await refreshAll(); return;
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
    if (e.target.id === "snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api(`/vms/${state.scopeId}/snapshots`, "POST", { name: String(fd.get("name")) });
      e.target.reset(); flash("Snapshot created."); await refreshAll(); return;
    }
    if (e.target.id === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading ISO...");
      await api("/storage/isos/download", "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
      e.target.reset(); flash("ISO downloaded."); await refreshAll(); return;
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
      xhr.open("POST", "/api/v1/storage/isos/upload", true);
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
  const saved = localStorage.getItem("cero-native-theme") || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  $("#toggle-theme-btn").textContent = saved === "dark" ? "Light" : "Dark";
  bindEvents();
  await refreshAll();
  setInterval(() => {
    if (!state.authed || document.hidden || state.uploading || document.querySelector("dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    refreshAll(true);
  }, 2500);
}

boot();
