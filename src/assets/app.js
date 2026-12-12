const state = {
  resources: [],
  view: "overview",
  selectedId: null,
  detailTab: "summary",
  search: "",
  advanced: false,
  demoMode: false,
  needsLogin: false,
  csrfToken: sessionStorage.getItem("cero-csrf") || "",
  username: sessionStorage.getItem("cero-user") || "",
  wizardStep: 1,
  error: "",
  notice: "",
  loading: true,
  // Live secondary data fetched per view
  clusterStatus: [],
  tasks: [],
  taskLog: "",
  selectedTaskUpid: "",
  networks: [],
  services: [],
  selectedStorage: "",
  storageContent: [],
  guestConfig: null,
  guestSnapshots: [],
  guestBackups: [],
};

const PRESETS = {
  light: { cores: 1, memory_mb: 1024, disk_gb: 16 },
  standard: { cores: 2, memory_mb: 4096, disk_gb: 40 },
  heavy: { cores: 4, memory_mb: 8192, disk_gb: 100 },
};

const $ = (sel) => document.querySelector(sel);

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatUptime(sec = 0) {
  if (!sec) return "-";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTime(epoch) {
  if (!epoch) return "-";
  return new Date(epoch * 1000).toLocaleString();
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function pct(used = 0, total = 0) {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.round((used / total) * 100));
}

function primaryNode() {
  const n = state.resources.find((r) => r.type === "node");
  return n ? n.node : "cerove";
}

function flashNotice(msg) {
  state.notice = msg;
  render();
  setTimeout(() => {
    if (state.notice === msg) {
      state.notice = "";
      render();
    }
  }, 5000);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function pveApi(path, method = "GET", formParams = null) {
  const headers = {};
  if (state.csrfToken && method !== "GET") {
    headers["CSRFPreventionToken"] = state.csrfToken;
  }
  let body;
  if (formParams) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(formParams);
  }
  const res = await fetchWithTimeout(`/api2/json${path}`, {
    method,
    headers,
    body,
    credentials: "include",
  });
  if (res.status === 401) {
    state.needsLogin = true;
    throw new Error("AUTH_REQUIRED");
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  const json = await res.json();
  return json.data;
}

function openConsole(item) {
  const consoleType = item.type === "qemu" ? "kvm" : "lxc";
  const host = window.location.hostname;
  const url = `https://${host}:8006/?console=${consoleType}&novnc=1&vmid=${item.vmid}&node=${encodeURIComponent(item.node)}`;
  window.open(url, "_blank", "noopener");
}

async function loadResources() {
  state.loading = true;
  state.error = "";
  state.needsLogin = false;
  render();

  try {
    if (state.demoMode) {
      const res = await fetchWithTimeout("/cero/demo/resources");
      const payload = await res.json();
      state.resources = Array.isArray(payload.data) ? payload.data : [];
    } else {
      const data = await pveApi("/cluster/resources");
      state.resources = Array.isArray(data) ? data : [];
    }
  } catch (err) {
    if (err.message === "AUTH_REQUIRED") {
      state.resources = [];
      state.loading = false;
      render();
      return;
    }
    const msg = err.name === "AbortError" ? "Request timed out" : err.message;
    state.error = state.demoMode
      ? `Failed to load preview data (${msg}).`
      : `Failed to reach PVE API (${msg}). Check that pveproxy is running on port 8006, or switch to Preview Mode.`;
    state.resources = [];
  } finally {
    state.loading = false;
    render();
  }
}

async function loadViewData() {
  if (state.demoMode || state.needsLogin) return;
  const node = primaryNode();
  try {
    if (state.view === "cluster") {
      const [status, svcs] = await Promise.all([
        pveApi("/cluster/status").catch(() => []),
        pveApi(`/nodes/${encodeURIComponent(node)}/services`).catch(() => []),
      ]);
      state.clusterStatus = Array.isArray(status) ? status : [];
      state.services = Array.isArray(svcs) ? svcs : [];
    } else if (state.view === "network") {
      const nets = await pveApi(`/nodes/${encodeURIComponent(node)}/network`);
      state.networks = Array.isArray(nets) ? nets : [];
    } else if (state.view === "tasks") {
      const tasks = await pveApi("/cluster/tasks");
      state.tasks = Array.isArray(tasks) ? tasks.slice(0, 40) : [];
    } else if (state.view === "storage") {
      const storages = state.resources.filter((r) => r.type === "storage");
      if (!state.selectedStorage && storages.length) {
        state.selectedStorage = storages[0].storage || "";
      }
      if (state.selectedStorage) {
        const stObj = storages.find((s) => s.storage === state.selectedStorage);
        const stNode = stObj ? stObj.node : node;
        const content = await pveApi(
          `/nodes/${encodeURIComponent(stNode)}/storage/${encodeURIComponent(state.selectedStorage)}/content`
        ).catch(() => []);
        state.storageContent = Array.isArray(content) ? content : [];
      }
    } else if (state.view === "detail" && state.selectedId) {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item) {
        if (state.detailTab === "hardware") {
          state.guestConfig = await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/config`
          ).catch(() => null);
        } else if (state.detailTab === "snapshots") {
          const snaps = await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/snapshot`
          ).catch(() => []);
          state.guestSnapshots = Array.isArray(snaps) ? snaps : [];
        } else if (state.detailTab === "backups") {
          const backupStores = state.resources.filter(
            (r) => r.type === "storage" && r.node === item.node && String(r.content || "").includes("backup")
          );
          const allBackups = [];
          for (const bs of backupStores) {
            const list = await pveApi(
              `/nodes/${encodeURIComponent(item.node)}/storage/${encodeURIComponent(bs.storage)}/content?content=backup&vmid=${item.vmid}`
            ).catch(() => []);
            if (Array.isArray(list)) allBackups.push(...list);
          }
          state.guestBackups = allBackups;
        }
      }
    }
    render();
  } catch (err) {
    if (err.message !== "AUTH_REQUIRED") {
      state.error = err.message;
      render();
    }
  }
}

async function runPowerAction(item, action) {
  try {
    if (state.demoMode) {
      const res = await fetchWithTimeout("/cero/demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, action }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } else {
      await pveApi(
        `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/status/${action}`,
        "POST"
      );
    }
    flashNotice(`Action '${action}' sent to ${item.name || item.vmid}.`);
    await loadResources();
  } catch (err) {
    state.error = `Action '${action}' failed: ${err.message}`;
    render();
  }
}

function renderSidebar() {
  const vms = state.resources.filter((r) => r.type === "qemu");
  const cts = state.resources.filter((r) => r.type === "lxc");

  $("#nav-vms").innerHTML = vms.length
    ? vms
        .map(
          (r) => `
      <button type="button" class="nav-item ${state.view === "detail" && state.selectedId === r.id ? "active" : ""}" data-detail="${escapeHtml(r.id)}">
        <span>${escapeHtml(r.name || `VM ${r.vmid}`)}</span>
        <span class="status-tag status-${escapeHtml(r.status)}">${r.status === "running" ? "Running" : "Stopped"}</span>
      </button>`
        )
        .join("")
    : `<p class="helper-text" style="padding:0 8px;">No VMs</p>`;

  $("#nav-cts").innerHTML = cts.length
    ? cts
        .map(
          (r) => `
      <button type="button" class="nav-item ${state.view === "detail" && state.selectedId === r.id ? "active" : ""}" data-detail="${escapeHtml(r.id)}">
        <span>${escapeHtml(r.name || `CT ${r.vmid}`)}</span>
        <span class="status-tag status-${escapeHtml(r.status)}">${r.status === "running" ? "Running" : "Stopped"}</span>
      </button>`
        )
        .join("")
    : `<p class="helper-text" style="padding:0 8px;">No Containers</p>`;

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.view);
  });

  $("#connection-badge").textContent = state.demoMode
    ? "Preview Mode"
    : state.username
    ? state.username
    : "Not signed in";
  $("#demo-banner").hidden = !state.demoMode;
}

function renderOverview() {
  const nodes = state.resources.filter((r) => r.type === "node");
  const workloads = state.resources
    .filter((r) => r.type === "qemu" || r.type === "lxc")
    .filter((r) => {
      if (!state.search) return true;
      const q = state.search.toLowerCase();
      return (
        String(r.name || "").toLowerCase().includes(q) ||
        String(r.vmid || "").includes(q) ||
        String(r.node || "").toLowerCase().includes(q)
      );
    });

  const nodeCards = nodes
    .map((n) => {
      const cpuPct = Math.round((n.cpu || 0) * 100);
      const memPct = pct(n.mem, n.maxmem);
      const diskPct = pct(n.disk, n.maxdisk);
      return `
        <section class="panel">
          <div class="panel-head">
            <h2>Node: ${escapeHtml(n.node)}</h2>
            <div class="action-row">
              <span class="status-tag status-${escapeHtml(n.status)}">${n.status === "online" ? "Online" : escapeHtml(n.status)}</span>
              ${!state.demoMode ? `<a class="btn-secondary btn-sm" style="display:inline-flex;align-items:center;text-decoration:none;" target="_blank" rel="noopener" href="https://${escapeHtml(window.location.hostname)}:8006/?console=shell&xtermjs=1&node=${encodeURIComponent(n.node)}">Shell</a>` : ""}
            </div>
          </div>
          <div class="node-grid">
            <div class="metric-block">
              <div class="metric-label"><span>CPU Usage</span><span>${n.maxcpu || 0} Cores</span></div>
              <div class="metric-value">${cpuPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${cpuPct}%"></div></div>
            </div>
            <div class="metric-block">
              <div class="metric-label"><span>Memory</span><span>${formatBytes(n.mem)} / ${formatBytes(n.maxmem)}</span></div>
              <div class="metric-value">${memPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div>
            </div>
            <div class="metric-block">
              <div class="metric-label"><span>Root HD Space</span><span>${formatBytes(n.disk)} / ${formatBytes(n.maxdisk)}</span></div>
              <div class="metric-value">${diskPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div>
            </div>
          </div>
        </section>`;
    })
    .join("");

  const rows = workloads.length
    ? workloads
        .map(
          (w) => `
      <tr>
        <td>
          <button type="button" class="btn-secondary btn-sm" data-detail="${escapeHtml(w.id)}">
            ${escapeHtml(w.name || `${w.type.toUpperCase()} ${w.vmid}`)}
          </button>
        </td>
        <td>${w.type === "qemu" ? "VM" : "LXC"}</td>
        ${state.advanced ? `<td>${escapeHtml(w.vmid)}</td><td>${escapeHtml(w.node)}</td>` : ""}
        <td><span class="status-tag status-${escapeHtml(w.status)}">${w.status === "running" ? "Running" : "Stopped"}</span></td>
        <td>${Math.round((w.cpu || 0) * 100)}% (${w.maxcpu || 0}c)</td>
        <td>${formatBytes(w.mem)} / ${formatBytes(w.maxmem)}</td>
        <td>${formatUptime(w.uptime)}</td>
        <td>
          <div class="action-row">
            ${
              w.status === "running"
                ? `<button type="button" class="btn-secondary btn-sm" data-console="${escapeHtml(w.id)}">Console</button>
                   <button type="button" class="btn-secondary btn-sm" data-act="reboot" data-id="${escapeHtml(w.id)}">Reboot</button>
                   <button type="button" class="btn-danger btn-sm" data-act="shutdown" data-id="${escapeHtml(w.id)}">Shutdown</button>`
                : `<button type="button" class="btn-primary btn-sm" data-act="start" data-id="${escapeHtml(w.id)}">Start</button>`
            }
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="${state.advanced ? 8 : 6}">No virtual machines or containers found. Click "Create VM / CT" to add one.</td></tr>`;

  return `
    ${nodeCards}
    <section class="panel">
      <div class="panel-head">
        <h2>Guests (VMs &amp; Containers)</h2>
        <span class="helper-text" style="margin:0;">${workloads.length} total</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              ${state.advanced ? "<th>VMID</th><th>Node</th>" : ""}
              <th>Status</th>
              <th>CPU</th>
              <th>Memory</th>
              <th>Uptime</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderCluster() {
  const clusterRows = state.clusterStatus.length
    ? state.clusterStatus
        .map(
          (c) => `
      <tr>
        <td>${escapeHtml(c.name)}</td>
        <td>${escapeHtml(c.type)}</td>
        <td>${escapeHtml(c.ip || "-")}</td>
        <td><span class="status-tag status-${c.online || c.quorate ? "online" : "stopped"}">${c.type === "cluster" ? (c.quorate ? "Quorate" : "No Quorum") : c.online ? "Online" : "Offline"}</span></td>
        <td>${escapeHtml(c.nodes || c.nodeid || "-")}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5">${state.demoMode ? "Cluster management requires a live PVE 9 node." : "Standalone node (no cluster configured yet)."}</td></tr>`;

  const svcRows = state.services.length
    ? state.services
        .slice(0, 15)
        .map(
          (s) => `
      <tr>
        <td><code>${escapeHtml(s.service || s.name)}</code></td>
        <td>${escapeHtml(s.desc || "-")}</td>
        <td><span class="status-tag status-${s.state === "running" ? "running" : "stopped"}">${escapeHtml(s.state)}</span></td>
        <td>
          <button type="button" class="btn-secondary btn-sm" data-svc-restart="${escapeHtml(s.service || s.name)}">Restart</button>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="4">No services loaded.</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Cluster Status</h2>
        ${
          !state.demoMode && !state.clusterStatus.some((c) => c.type === "cluster")
            ? `<form id="create-cluster-form" class="action-row">
                 <input type="text" name="clustername" placeholder="Cluster name (e.g. cero-cluster)" required style="min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
                 <button type="submit" class="btn-primary btn-sm">Create Cluster</button>
               </form>`
            : ""
        }
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>IP Address</th><th>Status</th><th>Nodes / ID</th></tr></thead>
          <tbody>${clusterRows}</tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>System Services (${escapeHtml(primaryNode())})</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Service</th><th>Description</th><th>State</th><th>Action</th></tr></thead>
          <tbody>${svcRows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderStorage() {
  const storages = state.resources.filter((r) => r.type === "storage");
  if (!storages.length) {
    return `<div class="state-box"><p>No storage pools detected on this node.</p></div>`;
  }

  const contentRows = state.storageContent.length
    ? state.storageContent
        .map(
          (c) => `
      <tr>
        <td><code>${escapeHtml(c.volid)}</code></td>
        <td>${escapeHtml(c.content)}</td>
        <td>${escapeHtml(c.format || "-")}</td>
        <td>${formatBytes(c.size)}</td>
        <td>
          ${!state.demoMode ? `<button type="button" class="btn-danger btn-sm" data-del-vol="${escapeHtml(c.volid)}">Remove</button>` : ""}
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5">${state.demoMode ? "Storage content browser requires a live PVE 9 node." : "No ISOs, templates, disk images, or backups in this storage."}</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head"><h2>Storage Pools</h2></div>
      <div class="node-grid">
        ${storages
          .map((s) => {
            const usedPct = pct(s.disk, s.maxdisk);
            const active = state.selectedStorage === s.storage;
            return `
              <div class="metric-block" style="${active ? "border-color:var(--accent);" : ""}">
                <div class="metric-label">
                  <strong>${escapeHtml(s.storage || s.id)}</strong>
                  <span>${escapeHtml(s.node)}</span>
                </div>
                <div class="metric-value">${formatBytes(s.disk)} / ${formatBytes(s.maxdisk)}</div>
                <div class="bar"><div class="bar-fill" style="width:${usedPct}%"></div></div>
                <div class="panel-head" style="margin:10px 0 0;">
                  <span class="helper-text" style="margin:0;">${escapeHtml(s.content || `${usedPct}% used`)}</span>
                  <button type="button" class="btn-secondary btn-sm" data-select-storage="${escapeHtml(s.storage)}">Browse</button>
                </div>
              </div>`;
          })
          .join("")}
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Storage Content: ${escapeHtml(state.selectedStorage || "-")}</h2>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Volume ID</th><th>Content</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
          <tbody>${contentRows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderNetwork() {
  const rows = state.networks.length
    ? state.networks
        .map(
          (n) => `
      <tr>
        <td><strong>${escapeHtml(n.iface)}</strong></td>
        <td>${escapeHtml(n.type)}</td>
        <td><span class="status-tag status-${n.active ? "online" : "stopped"}">${n.active ? "Active" : "Down"}</span></td>
        <td>${escapeHtml(n.cidr || n.address || (n.method === "dhcp" ? "DHCP" : "-"))}</td>
        <td>${escapeHtml(n.gateway || "-")}</td>
        <td>${escapeHtml(n.bridge_ports || "-")}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6">${state.demoMode ? "Network interface management requires a live PVE 9 node." : "No network interfaces returned."}</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Network Interfaces (${escapeHtml(primaryNode())})</h2>
        ${!state.demoMode ? `<button type="button" class="btn-primary btn-sm" id="apply-net-btn">Apply Configuration</button>` : ""}
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Type</th><th>Active</th><th>IP / CIDR</th><th>Gateway</th><th>Bridge Ports</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderTasks() {
  const rows = state.tasks.length
    ? state.tasks
        .map(
          (t) => `
      <tr>
        <td>${formatTime(t.starttime)}</td>
        <td>${escapeHtml(t.node)}</td>
        <td>${escapeHtml(t.type)}</td>
        <td>${escapeHtml(t.user)}</td>
        <td><span class="status-tag status-${t.status === "OK" ? "online" : t.status ? "stopped" : "running"}">${escapeHtml(t.status || "Running")}</span></td>
        <td><button type="button" class="btn-secondary btn-sm" data-task-log="${escapeHtml(t.upid)}" data-task-node="${escapeHtml(t.node)}">Log</button></td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6">${state.demoMode ? "Task logs require a live PVE 9 node." : "No recent tasks recorded."}</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Recent Cluster Tasks</h2>
        <button type="button" class="btn-secondary btn-sm" id="refresh-tasks-btn">Refresh</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Start Time</th><th>Node</th><th>Task</th><th>User</th><th>Status</th><th>Output</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${state.taskLog ? `<div style="margin-top:14px;"><p class="helper-text">Task Log: <code>${escapeHtml(state.selectedTaskUpid)}</code></p><pre class="log-pre">${escapeHtml(state.taskLog)}</pre></div>` : ""}
    </section>`;
}

function renderDetail() {
  const item = state.resources.find((r) => r.id === state.selectedId);
  if (!item) {
    return `<div class="state-box"><p>Guest not found. Select a VM or Container from the sidebar.</p></div>`;
  }
  const cpuPct = Math.round((item.cpu || 0) * 100);
  const memPct = pct(item.mem, item.maxmem);
  const diskPct = pct(item.disk, item.maxdisk);

  const tabs = `
    <div class="tab-bar" role="tablist">
      <button type="button" class="tab-btn ${state.detailTab === "summary" ? "active" : ""}" data-detail-tab="summary">Summary</button>
      <button type="button" class="tab-btn ${state.detailTab === "hardware" ? "active" : ""}" data-detail-tab="hardware">Hardware &amp; Config</button>
      <button type="button" class="tab-btn ${state.detailTab === "snapshots" ? "active" : ""}" data-detail-tab="snapshots">Snapshots</button>
      <button type="button" class="tab-btn ${state.detailTab === "backups" ? "active" : ""}" data-detail-tab="backups">Backup</button>
    </div>`;

  let bodyHtml = "";
  if (state.detailTab === "summary") {
    bodyHtml = `
      <div class="node-grid">
        <div class="metric-block">
          <div class="metric-label"><span>Status</span><span>Uptime: ${formatUptime(item.uptime)}</span></div>
          <div class="metric-value">${item.status === "running" ? "Running" : "Stopped"}</div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>CPU</span><span>${item.maxcpu || 0} vCPU</span></div>
          <div class="metric-value">${cpuPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${cpuPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Memory</span><span>${formatBytes(item.mem)} / ${formatBytes(item.maxmem)}</span></div>
          <div class="metric-value">${memPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Bootdisk</span><span>${formatBytes(item.disk)} / ${formatBytes(item.maxdisk)}</span></div>
          <div class="metric-value">${diskPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div>
        </div>
      </div>`;
  } else if (state.detailTab === "hardware") {
    const cfg = state.guestConfig;
    const entries = cfg
      ? Object.entries(cfg)
          .filter(([k]) => k !== "digest")
          .map(
            ([k, v]) => `
        <div class="kv-item">
          <div class="kv-key">${escapeHtml(k)}</div>
          <div class="kv-val">${escapeHtml(v)}</div>
        </div>`
          )
          .join("")
      : `<p class="helper-text">${state.demoMode ? "Live hardware configuration requires a real PVE 9 node." : "Loading configuration..."}</p>`;

    bodyHtml = `
      ${
        !state.demoMode && cfg
          ? `<form id="edit-hw-form" class="field-row" style="margin-bottom:16px;align-items:end;">
               <div class="field-group" style="margin:0;">
                 <label for="hw-cores">CPU Cores</label>
                 <input id="hw-cores" name="cores" type="number" min="1" max="64" value="${escapeHtml(cfg.cores || item.maxcpu || 1)}" />
               </div>
               <div class="field-group" style="margin:0;">
                 <label for="hw-memory">Memory (MiB)</label>
                 <input id="hw-memory" name="memory" type="number" min="256" step="256" value="${escapeHtml(cfg.memory || Math.round((item.maxmem || 0) / (1024 * 1024)) || 1024)}" />
               </div>
               <button type="submit" class="btn-primary">Save Hardware</button>
             </form>`
          : ""
      }
      <div class="kv-grid">${entries}</div>`;
  } else if (state.detailTab === "snapshots") {
    const snapRows = state.guestSnapshots.length
      ? state.guestSnapshots
          .map(
            (s) => `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td>${escapeHtml(s.description || "-")}</td>
          <td>${formatTime(s.snaptime)}</td>
          <td>
            ${
              s.name !== "current" && !state.demoMode
                ? `<div class="action-row">
                     <button type="button" class="btn-secondary btn-sm" data-snap-rollback="${escapeHtml(s.name)}">Rollback</button>
                     <button type="button" class="btn-danger btn-sm" data-snap-del="${escapeHtml(s.name)}">Delete</button>
                   </div>`
                : ""
            }
          </td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="4">${state.demoMode ? "Snapshots require a live PVE 9 node." : "No snapshots yet."}</td></tr>`;

    bodyHtml = `
      ${
        !state.demoMode
          ? `<form id="create-snap-form" class="action-row" style="margin-bottom:14px;">
               <input type="text" name="snapname" placeholder="Snapshot name (e.g. before-update)" required style="min-height:36px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
               <input type="text" name="description" placeholder="Description (optional)" style="min-height:36px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
               <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
             </form>`
          : ""
      }
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Description</th><th>Date</th><th>Actions</th></tr></thead>
          <tbody>${snapRows}</tbody>
        </table>
      </div>`;
  } else if (state.detailTab === "backups") {
    const bRows = state.guestBackups.length
      ? state.guestBackups
          .map(
            (b) => `
        <tr>
          <td><code>${escapeHtml(b.volid)}</code></td>
          <td>${formatBytes(b.size)}</td>
          <td>${formatTime(b.ctime)}</td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="3">${state.demoMode ? "Backups require a live PVE 9 node." : "No backups found for this guest."}</td></tr>`;

    bodyHtml = `
      ${!state.demoMode ? `<div style="margin-bottom:14px;"><button type="button" class="btn-primary btn-sm" id="run-backup-btn">Backup Now (vzdump)</button></div>` : ""}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Backup Archive</th><th>Size</th><th>Created</th></tr></thead>
          <tbody>${bRows}</tbody>
        </table>
      </div>`;
  }

  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHtml(item.name || item.id)}</h2>
          <p class="helper-text" style="margin:4px 0 0;">
            ${item.type === "qemu" ? "Virtual Machine (KVM)" : "Container (LXC)"} on node ${escapeHtml(item.node)} (VMID: ${escapeHtml(item.vmid)})
          </p>
        </div>
        <div class="action-row">
          ${!state.demoMode ? `<button type="button" class="btn-secondary" data-console="${escapeHtml(item.id)}">Console</button>` : ""}
          ${
            item.status === "running"
              ? `<button type="button" class="btn-secondary" data-act="reboot" data-id="${escapeHtml(item.id)}">Reboot</button>
                 <button type="button" class="btn-danger" data-act="shutdown" data-id="${escapeHtml(item.id)}">Shutdown</button>
                 <button type="button" class="btn-danger" data-act="stop" data-id="${escapeHtml(item.id)}">Stop</button>`
              : `<button type="button" class="btn-primary" data-act="start" data-id="${escapeHtml(item.id)}">Start</button>
                 ${!state.demoMode ? `<button type="button" class="btn-danger" id="delete-guest-btn">Delete</button>` : ""}`
          }
        </div>
      </div>
      ${tabs}
      ${bodyHtml}
    </section>`;
}

function render() {
  renderSidebar();

  const titleEl = $("#page-title");
  const titles = {
    overview: "Datacenter Summary",
    cluster: "Cluster & Services",
    storage: "Storage & ISOs",
    network: "Network Bridges",
    tasks: "Task History",
  };
  if (state.view === "detail") {
    const item = state.resources.find((r) => r.id === state.selectedId);
    titleEl.textContent = item ? item.name || item.id : "Guest Summary";
  } else {
    titleEl.textContent = titles[state.view] || "Cero VE";
  }

  const main = $("#main-content");
  if (state.loading) {
    main.innerHTML = `<div class="state-box"><p>Loading cluster resources...</p></div>`;
    return;
  }

  if (state.needsLogin) {
    main.innerHTML = `
      <div class="state-box" style="max-width:460px;margin:32px auto;text-align:left;">
        <h2 style="margin:0 0 8px;color:var(--text);">Sign in to Cero VE</h2>
        <p class="helper-text">Authenticate with your Linux PAM account (<code>root</code>) to manage VMs, Containers, Cluster, and Storage on this node.</p>
        <div class="action-row" style="margin-top:14px;">
          <button type="button" class="btn-primary" id="inline-login-btn">Sign In</button>
          <button type="button" class="btn-secondary" id="inline-demo-btn">Preview Mode</button>
        </div>
      </div>`;
    $("#inline-login-btn")?.addEventListener("click", () => $("#login-modal").showModal());
    $("#inline-demo-btn")?.addEventListener("click", () => {
      state.demoMode = true;
      state.needsLogin = false;
      loadResources();
    });
    return;
  }

  const noticeHtml = state.notice ? `<div class="toast">${escapeHtml(state.notice)}</div>` : "";
  const errHtml = state.error
    ? `<div class="error-inline">${escapeHtml(state.error)}</div>`
    : "";

  let content = "";
  if (state.view === "overview") content = renderOverview();
  else if (state.view === "cluster") content = renderCluster();
  else if (state.view === "storage") content = renderStorage();
  else if (state.view === "network") content = renderNetwork();
  else if (state.view === "tasks") content = renderTasks();
  else content = renderDetail();

  main.innerHTML = `${noticeHtml}${errHtml}${content}`;
}

function setWizardStep(step) {
  state.wizardStep = step;
  document.querySelectorAll("[data-step-pane]").forEach((el) => {
    el.hidden = Number(el.dataset.stepPane) !== step;
  });
  document.querySelectorAll("[data-step-chip]").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.stepChip) === step);
  });
  $("#wizard-prev-btn").hidden = step === 1;
  $("#wizard-next-btn").hidden = step === 3;
  $("#wizard-submit-btn").hidden = step !== 3;

  if (step === 3) {
    const fd = new FormData($("#create-form"));
    $("#create-summary").innerHTML = `
      <dt>Type</dt><dd>${fd.get("type") === "qemu" ? "Virtual Machine (KVM)" : "Container (LXC)"}</dd>
      <dt>Name</dt><dd>${escapeHtml(fd.get("name"))}</dd>
      <dt>VM ID</dt><dd>${escapeHtml(fd.get("vmid"))}</dd>
      <dt>Node</dt><dd>${escapeHtml(fd.get("node"))}</dd>
      <dt>Storage / Net</dt><dd>${escapeHtml(fd.get("storage"))} / ${escapeHtml(fd.get("bridge"))}</dd>
      <dt>Media</dt><dd>${escapeHtml(fd.get("media") || "None")}</dd>
      <dt>Resources</dt><dd>${escapeHtml(fd.get("cores"))} Cores / ${escapeHtml(fd.get("memory_mb"))} MiB / ${escapeHtml(fd.get("disk_gb"))} GiB</dd>
    `;
  }
}

async function populateWizardOptions() {
  const node = $("#workload-node").value || primaryNode();
  const type = $("#workload-type").value;
  $("#workload-media-label").textContent =
    type === "qemu" ? "ISO Image (optional)" : "Container Template (vztmpl)";

  const diskStores = state.resources.filter(
    (r) =>
      r.type === "storage" &&
      r.node === node &&
      String(r.content || "").includes(type === "qemu" ? "images" : "rootdir")
  );
  $("#workload-storage").innerHTML = (diskStores.length ? diskStores : [{ storage: "local-lvm" }, { storage: "local" }])
    .map((s) => `<option value="${escapeHtml(s.storage)}">${escapeHtml(s.storage)}</option>`)
    .join("");

  let bridges = ["vmbr0"];
  const mediaList = [];
  if (!state.demoMode) {
    const nets = await pveApi(`/nodes/${encodeURIComponent(node)}/network?type=bridge`).catch(() => []);
    if (Array.isArray(nets) && nets.length) {
      bridges = nets.map((n) => n.iface);
    }
    const contentKey = type === "qemu" ? "iso" : "vztmpl";
    const mediaStores = state.resources.filter(
      (r) => r.type === "storage" && r.node === node && String(r.content || "").includes(contentKey)
    );
    for (const ms of mediaStores) {
      const items = await pveApi(
        `/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(ms.storage)}/content?content=${contentKey}`
      ).catch(() => []);
      if (Array.isArray(items)) mediaList.push(...items);
    }
  }

  $("#workload-bridge").innerHTML = bridges
    .map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`)
    .join("");

  const emptyLabel = type === "qemu" ? "No ISO (attach later)" : "No templates found (upload to local storage)";
  $("#workload-media").innerHTML = [
    `<option value="">${emptyLabel}</option>`,
    ...mediaList.map((m) => `<option value="${escapeHtml(m.volid)}">${escapeHtml(m.volid)}</option>`),
  ].join("");
}

async function openCreateModal() {
  const nodes = state.resources.filter((r) => r.type === "node");
  $("#workload-node").innerHTML = (nodes.length ? nodes : [{ node: "cerove" }])
    .map((n) => `<option value="${escapeHtml(n.node)}">${escapeHtml(n.node)}</option>`)
    .join("");

  const usedIds = state.resources.map((r) => r.vmid || 0);
  $("#workload-vmid").value = String(Math.max(100, ...usedIds) + 1);
  $("#create-error").hidden = true;
  setWizardStep(1);
  $("#create-modal").showModal();
  await populateWizardOptions();
}

function setSidebarOpen(open) {
  $("#sidebar").classList.toggle("open", open);
  $("#sidebar-backdrop").hidden = !open;
  $("#open-sidebar-btn").setAttribute("aria-expanded", String(open));
}

function initTheme() {
  const saved = localStorage.getItem("cero-theme") || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  $("#toggle-theme-btn").textContent = saved === "dark" ? "Light Theme" : "Dark Theme";
}

function bindEvents() {
  document.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      state.view = viewBtn.dataset.view;
      state.selectedId = null;
      state.error = "";
      setSidebarOpen(false);
      render();
      await loadViewData();
      return;
    }

    const detailBtn = e.target.closest("[data-detail]");
    if (detailBtn) {
      state.view = "detail";
      state.selectedId = detailBtn.dataset.detail;
      state.detailTab = "summary";
      state.error = "";
      setSidebarOpen(false);
      render();
      await loadViewData();
      return;
    }

    const tabBtn = e.target.closest("[data-detail-tab]");
    if (tabBtn) {
      state.detailTab = tabBtn.dataset.detailTab;
      render();
      await loadViewData();
      return;
    }

    const consoleBtn = e.target.closest("[data-console]");
    if (consoleBtn) {
      const item = state.resources.find((r) => r.id === consoleBtn.dataset.console);
      if (item) openConsole(item);
      return;
    }

    const actBtn = e.target.closest("[data-act]");
    if (actBtn) {
      const item = state.resources.find((r) => r.id === actBtn.dataset.id);
      if (item) await runPowerAction(item, actBtn.dataset.act);
      return;
    }

    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.closeModal)?.close();
      return;
    }

    const presetBtn = e.target.closest("[data-preset]");
    if (presetBtn) {
      const p = PRESETS[presetBtn.dataset.preset];
      if (p) {
        $("#workload-cores").value = String(p.cores);
        $("#workload-mem").value = String(p.memory_mb);
        $("#workload-disk").value = String(p.disk_gb);
        document.querySelectorAll("[data-preset]").forEach((b) => b.classList.remove("active"));
        presetBtn.classList.add("active");
      }
      return;
    }

    const storageBtn = e.target.closest("[data-select-storage]");
    if (storageBtn) {
      state.selectedStorage = storageBtn.dataset.selectStorage;
      render();
      await loadViewData();
      return;
    }

    const delVolBtn = e.target.closest("[data-del-vol]");
    if (delVolBtn && confirm(`Remove volume ${delVolBtn.dataset.delVol}?`)) {
      try {
        await pveApi(
          `/nodes/${encodeURIComponent(primaryNode())}/storage/${encodeURIComponent(state.selectedStorage)}/content/${encodeURIComponent(delVolBtn.dataset.delVol)}`,
          "DELETE"
        );
        flashNotice("Volume removed.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    const svcBtn = e.target.closest("[data-svc-restart]");
    if (svcBtn) {
      try {
        await pveApi(`/nodes/${encodeURIComponent(primaryNode())}/services/${encodeURIComponent(svcBtn.dataset.svcRestart)}/restart`, "POST");
        flashNotice(`Restarted ${svcBtn.dataset.svcRestart}.`);
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    const logBtn = e.target.closest("[data-task-log]");
    if (logBtn) {
      try {
        const lines = await pveApi(
          `/nodes/${encodeURIComponent(logBtn.dataset.taskNode)}/tasks/${encodeURIComponent(logBtn.dataset.taskLog)}/log`
        );
        state.selectedTaskUpid = logBtn.dataset.taskLog;
        state.taskLog = Array.isArray(lines) ? lines.map((l) => l.t).join("\n") : "";
        render();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    if (e.target.id === "refresh-tasks-btn") {
      await loadViewData();
      return;
    }

    if (e.target.id === "apply-net-btn") {
      try {
        await pveApi(`/nodes/${encodeURIComponent(primaryNode())}/network`, "PUT");
        flashNotice("Network configuration applied.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    if (e.target.id === "delete-guest-btn") {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item && confirm(`Permanently destroy ${item.name || item.vmid}?`)) {
        try {
          await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}`, "DELETE");
          state.view = "overview";
          state.selectedId = null;
          flashNotice(`Destroyed ${item.name || item.vmid}.`);
          await loadResources();
        } catch (err) {
          state.error = err.message;
          render();
        }
      }
      return;
    }

    if (e.target.id === "run-backup-btn") {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item) {
        try {
          await pveApi(`/nodes/${encodeURIComponent(item.node)}/vzdump`, "POST", {
            vmid: String(item.vmid),
            storage: "local",
            mode: "snapshot",
            compress: "zstd",
          });
          flashNotice(`Backup job started for VMID ${item.vmid}. Check Task History for progress.`);
          await loadViewData();
        } catch (err) {
          state.error = err.message;
          render();
        }
      }
      return;
    }

    const rbBtn = e.target.closest("[data-snap-rollback]");
    if (rbBtn) {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item && confirm(`Rollback to snapshot '${rbBtn.dataset.snapRollback}'?`)) {
        try {
          await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/snapshot/${encodeURIComponent(rbBtn.dataset.snapRollback)}/rollback`,
            "POST"
          );
          flashNotice(`Rollback to '${rbBtn.dataset.snapRollback}' started.`);
        } catch (err) {
          state.error = err.message;
          render();
        }
      }
      return;
    }

    const delSnapBtn = e.target.closest("[data-snap-del]");
    if (delSnapBtn) {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item && confirm(`Delete snapshot '${delSnapBtn.dataset.snapDel}'?`)) {
        try {
          await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/snapshot/${encodeURIComponent(delSnapBtn.dataset.snapDel)}`,
            "DELETE"
          );
          flashNotice(`Deleted snapshot '${delSnapBtn.dataset.snapDel}'.`);
          await loadViewData();
        } catch (err) {
          state.error = err.message;
          render();
        }
      }
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "create-cluster-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await pveApi("/cluster/config", "POST", { clustername: String(fd.get("clustername")).trim() });
        flashNotice("Cluster created.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    if (e.target.id === "edit-hw-form") {
      e.preventDefault();
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (!item) return;
      const fd = new FormData(e.target);
      try {
        await pveApi(
          `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/config`,
          "PUT",
          { cores: String(fd.get("cores")), memory: String(fd.get("memory")) }
        );
        flashNotice("Hardware updated (reboot guest if running for full effect).");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    if (e.target.id === "create-snap-form") {
      e.preventDefault();
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (!item) return;
      const fd = new FormData(e.target);
      try {
        await pveApi(
          `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/snapshot`,
          "POST",
          {
            snapname: String(fd.get("snapname")).trim(),
            description: String(fd.get("description") || "").trim(),
          }
        );
        flashNotice("Snapshot creation started.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
    }
  });

  $("#workload-type").addEventListener("change", populateWizardOptions);
  $("#workload-node").addEventListener("change", populateWizardOptions);

  $("#search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
    render();
  });

  $("#toggle-advanced-btn").addEventListener("click", (e) => {
    state.advanced = !state.advanced;
    e.target.textContent = state.advanced ? "Mode: Advanced" : "Mode: Simple";
    e.target.setAttribute("aria-pressed", String(state.advanced));
    render();
  });

  $("#toggle-theme-btn").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("cero-theme", next);
    $("#toggle-theme-btn").textContent = next === "dark" ? "Light Theme" : "Dark Theme";
  });

  $("#open-sidebar-btn").addEventListener("click", () => setSidebarOpen(true));
  $("#close-sidebar-btn").addEventListener("click", () => setSidebarOpen(false));
  $("#sidebar-backdrop").addEventListener("click", () => setSidebarOpen(false));

  $("#open-create-btn").addEventListener("click", openCreateModal);
  $("#open-login-btn").addEventListener("click", () => $("#login-modal").showModal());
  $("#banner-login-btn").addEventListener("click", () => $("#login-modal").showModal());

  $("#wizard-prev-btn").addEventListener("click", () => setWizardStep(state.wizardStep - 1));
  $("#wizard-next-btn").addEventListener("click", () => {
    if (state.wizardStep === 1 && !$("#workload-name").value.trim()) {
      $("#workload-name").focus();
      return;
    }
    setWizardStep(state.wizardStep + 1);
  });

  $("#create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#create-error");
    errEl.hidden = true;

    const payload = {
      type: String(fd.get("type")),
      node: String(fd.get("node")),
      vmid: Number(fd.get("vmid")),
      name: String(fd.get("name")).trim(),
      storage: String(fd.get("storage") || "local-lvm"),
      bridge: String(fd.get("bridge") || "vmbr0"),
      media: String(fd.get("media") || ""),
      cores: Number(fd.get("cores")),
      memory_mb: Number(fd.get("memory_mb")),
      disk_gb: Number(fd.get("disk_gb")),
    };

    try {
      if (state.demoMode) {
        const res = await fetchWithTimeout("/cero/demo/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      } else {
        const params = {
          vmid: String(payload.vmid),
          cores: String(payload.cores),
          memory: String(payload.memory_mb),
        };
        if (payload.type === "qemu") {
          params.name = payload.name;
          params.ostype = "l26";
          params.scsihw = "virtio-scsi-single";
          params.scsi0 = `${payload.storage}:${payload.disk_gb}`;
          params.net0 = `virtio,bridge=${payload.bridge}`;
          if (payload.media) params.ide2 = `${payload.media},media=cdrom`;
        } else {
          if (!payload.media) {
            throw new Error("Please select an LXC Container Template first.");
          }
          params.hostname = payload.name;
          params.ostemplate = payload.media;
          params.rootfs = `${payload.storage}:${payload.disk_gb}`;
          params.net0 = `name=eth0,bridge=${payload.bridge},ip=dhcp`;
        }
        await pveApi(`/nodes/${encodeURIComponent(payload.node)}/${payload.type}`, "POST", params);
      }
      $("#create-modal").close();
      e.target.reset();
      flashNotice(`Created ${payload.name} (VMID ${payload.vmid}).`);
      await loadResources();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $("#use-demo-btn").addEventListener("click", () => {
    state.demoMode = true;
    state.needsLogin = false;
    $("#login-modal").close();
    loadResources();
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#login-error");
    errEl.hidden = true;

    try {
      const body = new URLSearchParams({
        username: `${fd.get("username")}@${fd.get("realm")}`,
        password: String(fd.get("password")),
      });
      const res = await fetchWithTimeout("/api2/json/access/ticket", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        credentials: "include",
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`Login failed (HTTP ${res.status}): ${msg || "invalid credentials or pveproxy unavailable"}`);
      }
      const json = await res.json();
      if (json.data?.ticket) {
        document.cookie = `PVEAuthCookie=${encodeURIComponent(json.data.ticket)}; path=/; SameSite=Lax`;
      }
      state.demoMode = false;
      state.needsLogin = false;
      state.username = json.data?.username || String(fd.get("username"));
      state.csrfToken = json.data?.CSRFPreventionToken || "";
      sessionStorage.setItem("cero-user", state.username);
      sessionStorage.setItem("cero-csrf", state.csrfToken);
      $("#login-modal").close();
      await loadResources();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });
}

async function boot() {
  initTheme();
  bindEvents();
  try {
    const health = await fetchWithTimeout("/cero/health", {}, 5000).then((r) => r.json());
    state.demoMode = Boolean(health.demo_mode);
  } catch {
    state.demoMode = false;
  }
  await loadResources();
}

boot();
