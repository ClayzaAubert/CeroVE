const state = {
  resources: [],
  view: "overview",
  selectedId: null,
  detailTab: "summary",
  search: "",
  demoMode: false,
  needsLogin: false,
  csrfToken: sessionStorage.getItem("cero-csrf") || "",
  username: sessionStorage.getItem("cero-user") || "",
  vmStep: 1,
  ctStep: 1,
  error: "",
  notice: "",
  loading: true,
  clusterStatus: [],
  tasks: [],
  taskLog: "",
  selectedTaskUpid: "",
  networks: [],
  services: [],
  selectedStorage: "",
  storageContent: [],
  aplTemplates: [],
  aplFilter: "",
  guestConfig: null,
  guestSnapshots: [],
  guestBackups: [],
  guestFirewall: [],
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

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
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

async function loadResources(silent = false) {
  if (!silent) {
    state.loading = true;
    state.error = "";
    state.needsLogin = false;
    render();
  }

  try {
    if (state.demoMode) {
      const res = await fetchWithTimeout("/cero/demo/resources");
      const payload = await res.json();
      state.resources = Array.isArray(payload.data) ? payload.data : [];
    } else {
      const data = await pveApi("/cluster/resources");
      state.resources = Array.isArray(data) ? data : [];
    }
    if (silent && state.view === "tasks" && !state.demoMode) {
      const tasks = await pveApi("/cluster/tasks").catch(() => null);
      if (Array.isArray(tasks)) state.tasks = tasks.slice(0, 40);
    }
  } catch (err) {
    if (err.message === "AUTH_REQUIRED") {
      state.resources = [];
      state.loading = false;
      render();
      return;
    }
    if (!silent) {
      const msg = err.name === "AbortError" ? "Request timed out" : err.message;
      state.error = state.demoMode
        ? `Failed to load preview data (${msg}).`
        : `Failed to reach PVE API (${msg}). Check that pveproxy is running on port 8006, or switch to Preview Mode.`;
      state.resources = [];
    }
  } finally {
    if (!silent) state.loading = false;
    render();
  }
}

function isUserInteracting() {
  if (document.querySelector("dialog[open]")) return true;
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function startRealtimePolling() {
  setInterval(() => {
    if (document.hidden || state.needsLogin || state.loading || isUserInteracting()) {
      return;
    }
    loadResources(true);
  }, 3000);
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
        const [content, apl] = await Promise.all([
          pveApi(`/nodes/${encodeURIComponent(stNode)}/storage/${encodeURIComponent(state.selectedStorage)}/content`).catch(() => []),
          state.aplTemplates.length ? Promise.resolve(state.aplTemplates) : pveApi(`/nodes/${encodeURIComponent(stNode)}/aplinfo`).catch(() => []),
        ]);
        state.storageContent = Array.isArray(content) ? content : [];
        if (Array.isArray(apl)) state.aplTemplates = apl;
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
        } else if (state.detailTab === "firewall") {
          const rules = await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/firewall/rules`
          ).catch(() => []);
          state.guestFirewall = Array.isArray(rules) ? rules : [];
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
        <span>${escapeHtml(r.vmid)} (${escapeHtml(r.name || "vm")})</span>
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
        <span>${escapeHtml(r.vmid)} (${escapeHtml(r.name || "ct")})</span>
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
            ${escapeHtml(w.vmid)} - ${escapeHtml(w.name || w.type.toUpperCase())}
          </button>
        </td>
        <td>${w.type === "qemu" ? "VM" : "LXC"}</td>
        <td>${escapeHtml(w.node)}</td>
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
    : `<tr><td colspan="8">No virtual machines or containers found. Click "Create VM" or "Create CT" above.</td></tr>`;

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
              <th>VMID / Name</th>
              <th>Type</th>
              <th>Node</th>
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
        .slice(0, 18)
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

  const stObj = storages.find((s) => s.storage === state.selectedStorage) || storages[0];
  const supportsIso = String(stObj?.content || "").includes("iso");
  const supportsTmpl = String(stObj?.content || "").includes("vztmpl");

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

  const filteredApl = state.aplTemplates
    .filter((t) => {
      if (!state.aplFilter) return true;
      const q = state.aplFilter.toLowerCase();
      return String(t.template || "").toLowerCase().includes(q) || String(t.headline || "").toLowerCase().includes(q);
    })
    .slice(0, 12);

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
      ${
        !state.demoMode && (supportsIso || supportsTmpl)
          ? `<form id="upload-file-form" class="field-row" style="margin-bottom:14px;align-items:end;">
               <div class="field-group" style="margin:0;">
                 <label for="upload-content">Upload Type</label>
                 <select id="upload-content" name="content">
                   ${supportsIso ? `<option value="iso">ISO Image (.iso)</option>` : ""}
                   ${supportsTmpl ? `<option value="vztmpl">CT Template (.tar.zst / .tar.gz)</option>` : ""}
                 </select>
               </div>
               <div class="field-group" style="margin:0;">
                 <label for="upload-file">Local File from PC</label>
                 <input id="upload-file" name="filename" type="file" accept=".iso,.img,.tar.gz,.tar.xz,.tar.zst" required />
               </div>
               <button type="submit" class="btn-primary" id="upload-submit-btn">Upload File</button>
             </form>
             <div id="upload-progress-wrap" hidden style="margin-bottom:14px;">
               <div class="metric-label"><span id="upload-progress-label">Uploading...</span><span id="upload-progress-pct">0%</span></div>
               <div class="bar"><div class="bar-fill" id="upload-progress-bar" style="width:0%"></div></div>
             </div>`
          : ""
      }
      ${
        !state.demoMode && supportsIso
          ? `<form id="download-iso-form" class="field-row" style="margin-bottom:14px;align-items:end;">
               <div class="field-group" style="margin:0;">
                 <label for="iso-url">Download ISO from URL</label>
                 <input id="iso-url" name="url" type="url" required placeholder="https://releases.ubuntu.com/.../ubuntu-24.04-live-server-amd64.iso" />
               </div>
               <div class="field-group" style="margin:0;">
                 <label for="iso-filename">File name (.iso)</label>
                 <input id="iso-filename" name="filename" type="text" required placeholder="ubuntu-24.04.iso" />
               </div>
               <button type="submit" class="btn-primary">Download ISO</button>
             </form>`
          : ""
      }
      <div class="table-wrap">
        <table>
          <thead><tr><th>Volume ID</th><th>Content</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
          <tbody>${contentRows}</tbody>
        </table>
      </div>
    </section>

    ${
      !state.demoMode && supportsTmpl && state.aplTemplates.length
        ? `<section class="panel">
             <div class="panel-head">
               <h2>Download Official LXC Templates</h2>
               <input type="search" id="apl-filter-input" value="${escapeHtml(state.aplFilter)}" placeholder="Filter (e.g. debian, ubuntu, alpine)..." style="min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
             </div>
             <div class="table-wrap">
               <table>
                 <thead><tr><th>Template</th><th>OS / Description</th><th>Section</th><th>Action</th></tr></thead>
                 <tbody>
                   ${filteredApl
                     .map(
                       (t) => `
                     <tr>
                       <td><code>${escapeHtml(t.template)}</code></td>
                       <td>${escapeHtml(t.headline || t.package)}</td>
                       <td>${escapeHtml(t.section || "-")}</td>
                       <td><button type="button" class="btn-primary btn-sm" data-download-apl="${escapeHtml(t.template)}">Download</button></td>
                     </tr>`
                     )
                     .join("")}
                 </tbody>
               </table>
             </div>
           </section>`
        : ""
    }`;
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
  const otherNodes = state.resources.filter((r) => r.type === "node" && r.node !== item.node);

  const tabs = `
    <div class="tab-bar" role="tablist">
      <button type="button" class="tab-btn ${state.detailTab === "summary" ? "active" : ""}" data-detail-tab="summary">Summary</button>
      <button type="button" class="tab-btn ${state.detailTab === "hardware" ? "active" : ""}" data-detail-tab="hardware">Hardware / Resources</button>
      <button type="button" class="tab-btn ${state.detailTab === "snapshots" ? "active" : ""}" data-detail-tab="snapshots">Snapshots</button>
      <button type="button" class="tab-btn ${state.detailTab === "backups" ? "active" : ""}" data-detail-tab="backups">Backup</button>
      <button type="button" class="tab-btn ${state.detailTab === "firewall" ? "active" : ""}" data-detail-tab="firewall">Firewall</button>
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
      </div>
      ${
        !state.demoMode && otherNodes.length
          ? `<form id="migrate-guest-form" class="action-row" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
               <select name="target" style="min-height:36px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);">
                 ${otherNodes.map((n) => `<option value="${escapeHtml(n.node)}">Migrate to: ${escapeHtml(n.node)}</option>`).join("")}
               </select>
               <label class="check-row"><input type="checkbox" name="online" value="1" checked /> Online (Live Migration)</label>
               <button type="submit" class="btn-secondary btn-sm">Migrate</button>
             </form>`
          : ""
      }`;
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
                 <input id="hw-cores" name="cores" type="number" min="1" max="128" value="${escapeHtml(cfg.cores || item.maxcpu || 1)}" />
               </div>
               <div class="field-group" style="margin:0;">
                 <label for="hw-memory">Memory (MiB)</label>
                 <input id="hw-memory" name="memory" type="number" min="128" step="128" value="${escapeHtml(cfg.memory || Math.round((item.maxmem || 0) / (1024 * 1024)) || 1024)}" />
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
  } else if (state.detailTab === "firewall") {
    const fwRows = state.guestFirewall.length
      ? state.guestFirewall
          .map(
            (r) => `
        <tr>
          <td>${escapeHtml(r.pos)}</td>
          <td>${escapeHtml(r.type)}</td>
          <td><strong>${escapeHtml(r.action)}</strong></td>
          <td>${escapeHtml(r.proto || "any")}</td>
          <td>${escapeHtml(r.dport || "any")}</td>
          <td>${escapeHtml(r.comment || "-")}</td>
          <td><button type="button" class="btn-danger btn-sm" data-fw-del="${escapeHtml(r.pos)}">Delete</button></td>
        </tr>`
          )
          .join("")
      : `<tr><td colspan="7">${state.demoMode ? "Firewall rules require a live PVE 9 node." : "No firewall rules configured."}</td></tr>`;

    bodyHtml = `
      ${
        !state.demoMode
          ? `<form id="add-fw-form" class="field-row" style="margin-bottom:14px;align-items:end;">
               <div class="field-group" style="margin:0;"><label>Direction</label><select name="type"><option value="in">IN</option><option value="out">OUT</option></select></div>
               <div class="field-group" style="margin:0;"><label>Action</label><select name="action"><option value="ACCEPT">ACCEPT</option><option value="DROP">DROP</option><option value="REJECT">REJECT</option></select></div>
               <div class="field-group" style="margin:0;"><label>Protocol</label><select name="proto"><option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP</option></select></div>
               <div class="field-group" style="margin:0;"><label>Dest. Port</label><input name="dport" type="text" placeholder="e.g. 22, 80, 443" /></div>
               <button type="submit" class="btn-primary">Add Rule</button>
             </form>`
          : ""
      }
      <div class="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Dir</th><th>Action</th><th>Proto</th><th>Port</th><th>Comment</th><th>Remove</th></tr></thead>
          <tbody>${fwRows}</tbody>
        </table>
      </div>`;
  }

  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHtml(item.vmid)} (${escapeHtml(item.name || item.type)})</h2>
          <p class="helper-text" style="margin:4px 0 0;">
            ${item.type === "qemu" ? "Virtual Machine (KVM)" : "Container (LXC)"} on node ${escapeHtml(item.node)}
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
    titleEl.textContent = item ? `${item.vmid} (${item.name || item.type})` : "Guest Summary";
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
  const errHtml = state.error ? `<div class="error-inline">${escapeHtml(state.error)}</div>` : "";

  let content = "";
  if (state.view === "overview") content = renderOverview();
  else if (state.view === "cluster") content = renderCluster();
  else if (state.view === "storage") content = renderStorage();
  else if (state.view === "network") content = renderNetwork();
  else if (state.view === "tasks") content = renderTasks();
  else content = renderDetail();

  main.innerHTML = `${noticeHtml}${errHtml}${content}`;
}

function setVmStep(step) {
  state.vmStep = Math.max(1, Math.min(8, step));
  document.querySelectorAll("[data-vm-pane]").forEach((el) => {
    el.hidden = Number(el.dataset.vmPane) !== state.vmStep;
  });
  document.querySelectorAll("[data-vm-step]").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.vmStep) === state.vmStep);
  });
  $("#vm-prev-btn").hidden = state.vmStep === 1;
  $("#vm-next-btn").hidden = state.vmStep === 8;
  $("#vm-submit-btn").hidden = state.vmStep !== 8;

  if (state.vmStep === 8) {
    const fd = new FormData($("#create-vm-form"));
    $("#vm-summary").innerHTML = `
      <dt>Node / VMID</dt><dd>${escapeHtml(fd.get("node"))} / ${escapeHtml(fd.get("vmid"))}</dd>
      <dt>Name</dt><dd>${escapeHtml(fd.get("name"))}</dd>
      <dt>OS / ISO</dt><dd>${escapeHtml(fd.get("ostype"))} | ${escapeHtml(fd.get("iso") || "none")}</dd>
      <dt>System</dt><dd>${escapeHtml(fd.get("machine") || "i440fx")} / ${escapeHtml(fd.get("bios"))} / ${escapeHtml(fd.get("scsihw"))}</dd>
      <dt>Disk</dt><dd>${escapeHtml(fd.get("bus"))}: ${escapeHtml(fd.get("storage"))}:${escapeHtml(fd.get("disk_gb"))} GiB (${escapeHtml(fd.get("cache"))})</dd>
      <dt>CPU / RAM</dt><dd>${escapeHtml(fd.get("sockets"))}x${escapeHtml(fd.get("cores"))} (${escapeHtml(fd.get("cpu"))}) / ${escapeHtml(fd.get("memory"))} MiB</dd>
      <dt>Network</dt><dd>${escapeHtml(fd.get("netmodel"))}, bridge=${escapeHtml(fd.get("bridge"))}${fd.get("vlan") ? `, tag=${escapeHtml(fd.get("vlan"))}` : ""}</dd>
    `;
  }
}

function setCtStep(step) {
  state.ctStep = Math.max(1, Math.min(8, step));
  document.querySelectorAll("[data-ct-pane]").forEach((el) => {
    el.hidden = Number(el.dataset.ctPane) !== state.ctStep;
  });
  document.querySelectorAll("[data-ct-step]").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.ctStep) === state.ctStep);
  });
  $("#ct-prev-btn").hidden = state.ctStep === 1;
  $("#ct-next-btn").hidden = state.ctStep === 8;
  $("#ct-submit-btn").hidden = state.ctStep !== 8;

  if (state.ctStep === 8) {
    const fd = new FormData($("#create-ct-form"));
    $("#ct-summary").innerHTML = `
      <dt>Node / CT ID</dt><dd>${escapeHtml(fd.get("node"))} / ${escapeHtml(fd.get("vmid"))}</dd>
      <dt>Hostname</dt><dd>${escapeHtml(fd.get("hostname"))} (${fd.get("unprivileged") ? "unprivileged" : "privileged"})</dd>
      <dt>Template</dt><dd>${escapeHtml(fd.get("ostemplate") || "none")}</dd>
      <dt>Root Disk</dt><dd>${escapeHtml(fd.get("storage"))}:${escapeHtml(fd.get("disk_gb"))} GiB</dd>
      <dt>CPU / RAM / Swap</dt><dd>${escapeHtml(fd.get("cores"))} Cores / ${escapeHtml(fd.get("memory"))} MiB / ${escapeHtml(fd.get("swap"))} MiB</dd>
      <dt>Network</dt><dd>${escapeHtml(fd.get("netname"))} on ${escapeHtml(fd.get("bridge"))} (${fd.get("ipmode") === "static" ? escapeHtml(fd.get("ip")) : "DHCP"})</dd>
      <dt>DNS</dt><dd>${escapeHtml(fd.get("nameserver") || "host settings")}</dd>
    `;
  }
}

async function loadNodeOptions(node, kind) {
  const diskStores = state.resources.filter(
    (r) => r.type === "storage" && r.node === node && String(r.content || "").includes(kind === "vm" ? "images" : "rootdir")
  );
  const storeOptions = (diskStores.length ? diskStores : [{ storage: "local-lvm" }, { storage: "local" }])
    .map((s) => `<option value="${escapeHtml(s.storage)}">${escapeHtml(s.storage)}</option>`)
    .join("");

  let bridges = ["vmbr0"];
  const mediaList = [];
  if (!state.demoMode) {
    const nets = await pveApi(`/nodes/${encodeURIComponent(node)}/network?type=bridge`).catch(() => []);
    if (Array.isArray(nets) && nets.length) bridges = nets.map((n) => n.iface);
    const contentKey = kind === "vm" ? "iso" : "vztmpl";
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

  const bridgeOptions = bridges.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");

  if (kind === "vm") {
    $("#vm-storage").innerHTML = storeOptions;
    $("#vm-bridge").innerHTML = bridgeOptions;
    $("#vm-iso").innerHTML = [
      `<option value="">Do not use any media</option>`,
      ...mediaList.map((m) => `<option value="${escapeHtml(m.volid)}">${escapeHtml(m.volid)}</option>`),
    ].join("");
  } else {
    $("#ct-storage").innerHTML = storeOptions;
    $("#ct-bridge").innerHTML = bridgeOptions;
    $("#ct-template").innerHTML = mediaList.length
      ? mediaList.map((m) => `<option value="${escapeHtml(m.volid)}">${escapeHtml(m.volid)}</option>`).join("")
      : `<option value="">No templates found (download in Storage &amp; ISOs)</option>`;
  }
}

async function openCreateVmModal() {
  const nodes = state.resources.filter((r) => r.type === "node");
  const nodeOpts = (nodes.length ? nodes : [{ node: "cerove" }])
    .map((n) => `<option value="${escapeHtml(n.node)}">${escapeHtml(n.node)}</option>`)
    .join("");
  $("#vm-node").innerHTML = nodeOpts;
  const nextId = Math.max(99, ...state.resources.map((r) => r.vmid || 0)) + 1;
  $("#vm-id").value = String(nextId);
  $("#vm-error").hidden = true;
  setVmStep(1);
  $("#create-vm-modal").showModal();
  await loadNodeOptions($("#vm-node").value, "vm");
}

async function openCreateCtModal() {
  const nodes = state.resources.filter((r) => r.type === "node");
  const nodeOpts = (nodes.length ? nodes : [{ node: "cerove" }])
    .map((n) => `<option value="${escapeHtml(n.node)}">${escapeHtml(n.node)}</option>`)
    .join("");
  $("#ct-node").innerHTML = nodeOpts;
  const nextId = Math.max(99, ...state.resources.map((r) => r.vmid || 0)) + 1;
  $("#ct-id").value = String(nextId);
  $("#ct-error").hidden = true;
  setCtStep(1);
  $("#create-ct-modal").showModal();
  await loadNodeOptions($("#ct-node").value, "ct");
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

    const vmStepBtn = e.target.closest("[data-vm-step]");
    if (vmStepBtn) {
      setVmStep(Number(vmStepBtn.dataset.vmStep));
      return;
    }

    const ctStepBtn = e.target.closest("[data-ct-step]");
    if (ctStepBtn) {
      setCtStep(Number(ctStepBtn.dataset.ctStep));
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

    const storageBtn = e.target.closest("[data-select-storage]");
    if (storageBtn) {
      state.selectedStorage = storageBtn.dataset.selectStorage;
      render();
      await loadViewData();
      return;
    }

    const aplBtn = e.target.closest("[data-download-apl]");
    if (aplBtn) {
      try {
        await pveApi(`/nodes/${encodeURIComponent(primaryNode())}/aplinfo`, "POST", {
          storage: state.selectedStorage || "local",
          template: aplBtn.dataset.downloadApl,
        });
        flashNotice(`Downloading template ${aplBtn.dataset.downloadApl}. Check Task History for progress.`);
      } catch (err) {
        state.error = err.message;
        render();
      }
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
      if (item && confirm(`Permanently destroy ${item.vmid} (${item.name || item.type})?`)) {
        try {
          await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}`, "DELETE");
          state.view = "overview";
          state.selectedId = null;
          flashNotice(`Destroyed VMID ${item.vmid}.`);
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
          flashNotice(`Backup started for VMID ${item.vmid}. Check Task History for progress.`);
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
      return;
    }

    const fwDelBtn = e.target.closest("[data-fw-del]");
    if (fwDelBtn) {
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (item) {
        try {
          await pveApi(
            `/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/firewall/rules/${fwDelBtn.dataset.fwDel}`,
            "DELETE"
          );
          flashNotice("Firewall rule removed.");
          await loadViewData();
        } catch (err) {
          state.error = err.message;
          render();
        }
      }
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id === "apl-filter-input") {
      state.aplFilter = e.target.value;
      render();
      const el = $("#apl-filter-input");
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "upload-file-form") {
      e.preventDefault();
      const form = e.target;
      const fileInput = form.querySelector("#upload-file");
      const contentType = form.querySelector("#upload-content").value;
      const file = fileInput?.files?.[0];
      if (!file) return;

      const wrap = $("#upload-progress-wrap");
      const bar = $("#upload-progress-bar");
      const pctEl = $("#upload-progress-pct");
      const labelEl = $("#upload-progress-label");
      const btn = $("#upload-submit-btn");
      if (wrap) wrap.hidden = false;
      if (btn) btn.disabled = true;
      if (labelEl) labelEl.textContent = `Uploading ${file.name} (${formatBytes(file.size)})...`;

      const fd = new FormData();
      fd.append("content", contentType);
      fd.append("filename", file, file.name);

      const storage = state.selectedStorage || "local";
      const url = `/api2/json/nodes/${encodeURIComponent(primaryNode())}/storage/${encodeURIComponent(storage)}/upload`;

      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.withCredentials = true;
      if (state.csrfToken) {
        xhr.setRequestHeader("CSRFPreventionToken", state.csrfToken);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && bar && pctEl) {
          const p = Math.round((ev.loaded / ev.total) * 100);
          bar.style.width = `${p}%`;
          pctEl.textContent = `${p}%`;
        }
      };
      xhr.onload = async () => {
        if (btn) btn.disabled = false;
        if (xhr.status >= 200 && xhr.status < 300) {
          form.reset();
          if (wrap) wrap.hidden = true;
          flashNotice(`Uploaded ${file.name} to ${storage}.`);
          await loadViewData();
        } else {
          state.error = `Upload failed (HTTP ${xhr.status}): ${xhr.responseText || xhr.statusText}`;
          render();
        }
      };
      xhr.onerror = () => {
        if (btn) btn.disabled = false;
        state.error = "Upload network error. Check connection to Cero VE.";
        render();
      };
      xhr.send(fd);
      return;
    }

    if (e.target.id === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await pveApi(
          `/nodes/${encodeURIComponent(primaryNode())}/storage/${encodeURIComponent(state.selectedStorage || "local")}/download-url`,
          "POST",
          {
            content: "iso",
            url: String(fd.get("url")).trim(),
            filename: String(fd.get("filename")).trim(),
          }
        );
        e.target.reset();
        flashNotice("ISO download started on server. Check Task History for progress.");
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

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

    if (e.target.id === "migrate-guest-form") {
      e.preventDefault();
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (!item) return;
      const fd = new FormData(e.target);
      try {
        await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/migrate`, "POST", {
          target: String(fd.get("target")),
          ...(fd.get("online") ? { online: "1" } : {}),
        });
        flashNotice(`Migration of VMID ${item.vmid} started.`);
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
        await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/config`, "PUT", {
          cores: String(fd.get("cores")),
          memory: String(fd.get("memory")),
        });
        flashNotice("Hardware updated.");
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
        await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/snapshot`, "POST", {
          snapname: String(fd.get("snapname")).trim(),
          description: String(fd.get("description") || "").trim(),
        });
        flashNotice("Snapshot creation started.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }

    if (e.target.id === "add-fw-form") {
      e.preventDefault();
      const item = state.resources.find((r) => r.id === state.selectedId);
      if (!item) return;
      const fd = new FormData(e.target);
      const params = {
        type: String(fd.get("type")),
        action: String(fd.get("action")),
        proto: String(fd.get("proto")),
        enable: "1",
      };
      if (String(fd.get("dport") || "").trim()) params.dport = String(fd.get("dport")).trim();
      try {
        await pveApi(`/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/firewall/rules`, "POST", params);
        flashNotice("Firewall rule added.");
        await loadViewData();
      } catch (err) {
        state.error = err.message;
        render();
      }
    }
  });

  $("#vm-node").addEventListener("change", () => loadNodeOptions($("#vm-node").value, "vm"));
  $("#ct-node").addEventListener("change", () => loadNodeOptions($("#ct-node").value, "ct"));

  $("#search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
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

  $("#open-create-vm-btn").addEventListener("click", openCreateVmModal);
  $("#open-create-ct-btn").addEventListener("click", openCreateCtModal);
  $("#open-login-btn").addEventListener("click", () => $("#login-modal").showModal());
  $("#banner-login-btn").addEventListener("click", () => $("#login-modal").showModal());

  $("#vm-prev-btn").addEventListener("click", () => setVmStep(state.vmStep - 1));
  $("#vm-next-btn").addEventListener("click", () => setVmStep(state.vmStep + 1));
  $("#ct-prev-btn").addEventListener("click", () => setCtStep(state.ctStep - 1));
  $("#ct-next-btn").addEventListener("click", () => setCtStep(state.ctStep + 1));

  $("#create-vm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#vm-error");
    errEl.hidden = true;

    try {
      const node = String(fd.get("node"));
      const vmid = String(fd.get("vmid"));
      const bus = String(fd.get("bus") || "scsi0");
      let diskSpec = `${fd.get("storage")}:${fd.get("disk_gb")}`;
      if (fd.get("cache") && fd.get("cache") !== "none") diskSpec += `,cache=${fd.get("cache")}`;
      if (fd.get("discard")) diskSpec += ",discard=on";
      if (fd.get("ssd")) diskSpec += ",ssd=1";

      let netSpec = `${fd.get("netmodel")},bridge=${fd.get("bridge")}`;
      if (String(fd.get("vlan") || "").trim()) netSpec += `,tag=${String(fd.get("vlan")).trim()}`;
      if (fd.get("firewall")) netSpec += ",firewall=1";

      const params = {
        vmid,
        name: String(fd.get("name")).trim(),
        ostype: String(fd.get("ostype") || "l26"),
        bios: String(fd.get("bios") || "seabios"),
        scsihw: String(fd.get("scsihw") || "virtio-scsi-single"),
        sockets: String(fd.get("sockets") || "1"),
        cores: String(fd.get("cores") || "2"),
        cpu: String(fd.get("cpu") || "x86-64-v2-AES"),
        memory: String(fd.get("memory") || "2048"),
        net0: netSpec,
        [bus]: diskSpec,
      };
      if (fd.get("machine")) params.machine = String(fd.get("machine"));
      if (fd.get("vga")) params.vga = String(fd.get("vga"));
      if (fd.get("iso")) params.ide2 = `${fd.get("iso")},media=cdrom`;
      if (fd.get("agent")) params.agent = "1";
      if (fd.get("onboot")) params.onboot = "1";
      if (!fd.get("balloon")) params.balloon = "0";
      if (fd.get("start")) params.start = "1";

      if (state.demoMode) {
        await fetchWithTimeout("/cero/demo/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "qemu",
            node,
            vmid: Number(vmid),
            name: params.name,
            cores: Number(params.cores),
            memory_mb: Number(params.memory),
            disk_gb: Number(fd.get("disk_gb")),
          }),
        });
      } else {
        await pveApi(`/nodes/${encodeURIComponent(node)}/qemu`, "POST", params);
      }
      $("#create-vm-modal").close();
      e.target.reset();
      flashNotice(`Virtual Machine ${params.name} (VMID ${vmid}) created.`);
      await loadResources();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $("#create-ct-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#ct-error");
    errEl.hidden = true;

    if (fd.get("password") !== fd.get("password2")) {
      errEl.textContent = "Password confirmation does not match.";
      errEl.hidden = false;
      return;
    }

    try {
      const node = String(fd.get("node"));
      const vmid = String(fd.get("vmid"));
      const template = String(fd.get("ostemplate") || "");
      if (!state.demoMode && !template) {
        throw new Error("Please select an LXC template first (download one in Storage & ISOs).");
      }

      let netSpec = `name=${fd.get("netname") || "eth0"},bridge=${fd.get("bridge") || "vmbr0"}`;
      if (String(fd.get("vlan") || "").trim()) netSpec += `,tag=${String(fd.get("vlan")).trim()}`;
      if (fd.get("ipmode") === "static") {
        netSpec += `,ip=${String(fd.get("ip") || "").trim()}`;
        if (String(fd.get("gw") || "").trim()) netSpec += `,gw=${String(fd.get("gw")).trim()}`;
      } else {
        netSpec += ",ip=dhcp";
      }
      if (fd.get("firewall")) netSpec += ",firewall=1";

      const params = {
        vmid,
        hostname: String(fd.get("hostname")).trim(),
        password: String(fd.get("password")),
        ostemplate: template,
        rootfs: `${fd.get("storage")}:${fd.get("disk_gb")}`,
        cores: String(fd.get("cores") || "1"),
        memory: String(fd.get("memory") || "512"),
        swap: String(fd.get("swap") || "512"),
        net0: netSpec,
        unprivileged: fd.get("unprivileged") ? "1" : "0",
      };
      if (fd.get("nesting")) params.features = "nesting=1";
      if (String(fd.get("searchdomain") || "").trim()) params.searchdomain = String(fd.get("searchdomain")).trim();
      if (String(fd.get("nameserver") || "").trim()) params.nameserver = String(fd.get("nameserver")).trim();
      if (fd.get("start")) params.start = "1";

      if (state.demoMode) {
        await fetchWithTimeout("/cero/demo/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "lxc",
            node,
            vmid: Number(vmid),
            name: params.hostname,
            cores: Number(params.cores),
            memory_mb: Number(params.memory),
            disk_gb: Number(fd.get("disk_gb")),
          }),
        });
      } else {
        await pveApi(`/nodes/${encodeURIComponent(node)}/lxc`, "POST", params);
      }
      $("#create-ct-modal").close();
      e.target.reset();
      flashNotice(`LXC Container ${params.hostname} (CT ${vmid}) created.`);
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
  startRealtimePolling();
}

boot();
