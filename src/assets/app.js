const state = {
  authed: false,
  view: "overview",
  telemetry: null,
  disks: [],
  vms: [],
  containers: [],
  isos: [],
  backups: [],
  tasks: [],
  selectedVmId: null,
  vmSubView: "snapshots",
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
  return new Date(epoch * 1000).toLocaleString();
}

function pct(used = 0, total = 0) {
  if (!total) return 0;
  return Math.min(100, Math.round((used / total) * 100));
}

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function flash(msg) {
  state.notice = msg;
  render();
  setTimeout(() => {
    if (state.notice === msg) {
      state.notice = "";
      render();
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
    const [node, vms, cts, isos, backups, tasks] = await Promise.all([
      api("/node/telemetry"),
      api("/vms"),
      api("/containers"),
      api("/storage/isos"),
      api("/backups"),
      api("/tasks"),
    ]);
    state.authed = true;
    state.telemetry = node.telemetry;
    state.disks = node.disks || [];
    state.vms = vms.data || [];
    state.containers = cts.data || [];
    state.isos = isos.data || [];
    state.backups = backups.data || [];
    state.tasks = tasks.data || [];
    if (state.selectedVmId && state.vmSubView === "snapshots") {
      const snaps = await api(`/vms/${state.selectedVmId}/snapshots`).catch(() => ({ data: [] }));
      state.snapshots = snaps.data || [];
    }
    if (!silent) state.error = "";
    renderAuth();
    if (state.view !== "shell" || !silent) render();
  } catch (err) {
    if (err.message !== "AUTH_REQUIRED" && !silent) {
      state.error = err.message;
      render();
    }
  }
}

function renderAuth() {
  $("#login-screen").hidden = state.authed;
  $("#app-shell").hidden = !state.authed;
}

async function openVncConsole(vmId, vmName) {
  const modal = $("#vnc-modal");
  const screen = $("#vnc-screen");
  const status = $("#vnc-status");
  $("#vnc-modal-title").textContent = `Console: VM ${vmId} (${vmName})`;
  screen.innerHTML = "";
  status.textContent = "Connecting to Rust WebSocket VNC proxy...";
  modal.showModal();

  try {
    const mod = await import("https://cdn.jsdelivr.net/npm/@novnc/novnc@1.5.0/lib/rfb.js");
    const RFB = mod.default;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const wsUrl = `${proto}://${window.location.host}/api/v1/vms/${vmId}/vnc`;
    activeRfb = new RFB(screen, wsUrl);
    activeRfb.scaleViewport = true;
    activeRfb.resizeSession = true;
    activeRfb.addEventListener("connect", () => {
      status.textContent = `Connected to VM ${vmId} via native Rust WebSocket proxy.`;
    });
    activeRfb.addEventListener("disconnect", () => {
      status.textContent = "Console disconnected.";
    });
  } catch (err) {
    status.textContent = `noVNC client could not load (${err.message}). Connect directly with any VNC viewer to ${window.location.hostname}:${5900 + (vmId % 900)}.`;
  }
}

function closeVncConsole() {
  if (activeRfb) {
    try { activeRfb.disconnect(); } catch {}
    activeRfb = null;
  }
  $("#vnc-modal").close();
}

function connectShell(target) {
  if (shellWs) {
    try { shellWs.close(); } catch {}
    shellWs = null;
  }
  state.shellTarget = target;
  state.shellOutput = `[Connecting to ${target}...]\n`;
  render();

  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  shellWs = new WebSocket(`${proto}://${window.location.host}/api/v1/shell/ws?target=${encodeURIComponent(target)}`);
  shellWs.onopen = () => {
    appendShellOutput(`[Connected to ${target}. Type a command below and press Enter.]\n`);
  };
  shellWs.onmessage = (ev) => {
    appendShellOutput(ev.data);
  };
  shellWs.onclose = () => {
    appendShellOutput("\n[Session closed]\n");
  };
}

function appendShellOutput(text) {
  state.shellOutput += text;
  if (state.shellOutput.length > 30000) {
    state.shellOutput = state.shellOutput.slice(-24000);
  }
  const box = $("#shell-output-box");
  if (box) {
    box.textContent = state.shellOutput;
    box.scrollTop = box.scrollHeight;
  }
}

function renderOverview() {
  const t = state.telemetry;
  if (!t) return `<section class="panel"><p class="helper-text">Loading telemetry...</p></section>`;
  const memPct = pct(t.mem_used_bytes, t.mem_total_bytes);
  const diskPct = pct(t.disk_used_bytes, t.disk_total_bytes);

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Node: ${esc(t.hostname)}</h2>
        <span class="status-tag status-running">${t.kvm_available ? "KVM Hardware Accel" : "QEMU Software Mode"}</span>
      </div>
      <div class="metric-grid">
        <div class="metric-block">
          <div class="metric-label"><span>CPU Load</span><span>${t.cpu_cores} Cores</span></div>
          <div class="metric-value">${t.cpu_usage_pct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${t.cpu_usage_pct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Memory</span><span>${formatBytes(t.mem_used_bytes)} / ${formatBytes(t.mem_total_bytes)}</span></div>
          <div class="metric-value">${memPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Root Storage</span><span>${formatBytes(t.disk_used_bytes)} / ${formatBytes(t.disk_total_bytes)}</span></div>
          <div class="metric-value">${diskPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Uptime</span><span>Kernel ${esc(t.kernel)}</span></div>
          <div class="metric-value">${formatUptime(t.uptime_secs)}</div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <h2>Workloads Overview</h2>
        <span class="helper-text" style="margin:0;">Bridges: ${esc((t.bridges || []).join(", "))}</span>
      </div>
      <div class="metric-grid">
        <div class="metric-block">
          <div class="metric-label"><span>Virtual Machines</span><span>KVM/QEMU</span></div>
          <div class="metric-value">${state.vms.filter((v) => v.status === "running").length} / ${state.vms.length}</div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Containers</span><span>LXC</span></div>
          <div class="metric-value">${state.containers.filter((c) => c.state === "running").length} / ${state.containers.length}</div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Backups</span><span>zstd Archives</span></div>
          <div class="metric-value">${state.backups.length}</div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>ISO Library</span><span>/var/lib/cero-ve/isos</span></div>
          <div class="metric-value">${state.isos.length} ISOs</div>
        </div>
      </div>
    </section>`;
}

function renderVms() {
  const rows = state.vms.length
    ? state.vms
        .map(
          (v) => `
      <tr>
        <td><strong>${v.id}</strong> - ${esc(v.name)}</td>
        <td><span class="status-tag status-${esc(v.status)}">${v.status === "running" ? "Running" : "Stopped"}</span></td>
        <td>${v.sockets || 1}x${v.cores} vCPU / ${v.memory_mb} MiB / ${v.disk_gb} GiB</td>
        <td>${esc(v.bios)} | ${esc(v.bridge)}</td>
        <td>
          <div class="action-row">
            ${
              v.status === "running"
                ? `<button type="button" class="btn-primary btn-sm" data-vm-vnc="${v.id}" data-vm-name="${esc(v.name)}">Console</button>
                   <button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${v.id}">Shutdown</button>
                   <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${v.id}">Stop</button>`
                : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${v.id}">Start</button>
                   <button type="button" class="btn-danger btn-sm" data-vm-del="${v.id}">Delete</button>`
            }
            <button type="button" class="btn-secondary btn-sm" data-vm-sub="hardware" data-vm-id="${v.id}">Hardware</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-sub="snapshots" data-vm-id="${v.id}">Snapshots</button>
            <button type="button" class="btn-secondary btn-sm" data-vm-backup="${v.id}">Backup</button>
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5">No Virtual Machines created yet. Click "Create VM" above.</td></tr>`;

  let subPanel = "";
  const selectedVm = state.vms.find((v) => v.id === state.selectedVmId);
  if (selectedVm && state.vmSubView === "hardware") {
    const bridges = state.telemetry?.bridges || ["vmbr0"];
    subPanel = `
      <section class="panel">
        <div class="panel-head"><h2>Edit Hardware: VM ${selectedVm.id} (${esc(selectedVm.name)})</h2></div>
        <form id="edit-vm-form" class="field-row" style="align-items:end;">
          <div class="field-group" style="margin:0;"><label>Cores</label><input name="cores" type="number" min="1" max="128" value="${selectedVm.cores}" /></div>
          <div class="field-group" style="margin:0;"><label>Memory (MiB)</label><input name="memory_mb" type="number" min="256" step="256" value="${selectedVm.memory_mb}" /></div>
          <div class="field-group" style="margin:0;">
            <label>BIOS</label>
            <select name="bios">
              <option value="seabios" ${selectedVm.bios === "seabios" ? "selected" : ""}>SeaBIOS</option>
              <option value="ovmf" ${selectedVm.bios === "ovmf" ? "selected" : ""}>UEFI (OVMF)</option>
            </select>
          </div>
          <div class="field-group" style="margin:0;">
            <label>Bridge</label>
            <select name="bridge">${bridges.map((b) => `<option value="${esc(b)}" ${selectedVm.bridge === b ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>
          </div>
          <div class="field-group" style="margin:0;">
            <label>ISO</label>
            <select name="iso">
              <option value="">None</option>
              ${state.isos.map((i) => `<option value="${esc(i.name)}" ${selectedVm.iso === i.name ? "selected" : ""}>${esc(i.name)}</option>`).join("")}
            </select>
          </div>
          <button type="submit" class="btn-primary">Save</button>
        </form>
      </section>`;
  } else if (selectedVm && state.vmSubView === "snapshots") {
    subPanel = `
      <section class="panel">
        <div class="panel-head">
          <h2>Snapshots: VM ${selectedVm.id} (${esc(selectedVm.name)})</h2>
          <form id="snap-form" class="action-row">
            <input name="name" type="text" required placeholder="Snapshot tag (e.g. pre-update)" style="min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
            <button type="submit" class="btn-primary btn-sm">Take Snapshot</button>
          </form>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>ID</th><th>Tag</th><th>Size</th><th>Date</th><th>Actions</th></tr></thead>
            <tbody>
              ${
                state.snapshots.length
                  ? state.snapshots
                      .map(
                        (s) => `
                  <tr>
                    <td>${esc(s.id)}</td>
                    <td><strong>${esc(s.tag)}</strong></td>
                    <td>${esc(s.size)}</td>
                    <td>${esc(s.date)}</td>
                    <td>
                      <div class="action-row">
                        <button type="button" class="btn-secondary btn-sm" data-snap-rb="${esc(s.tag)}">Rollback</button>
                        <button type="button" class="btn-danger btn-sm" data-snap-del="${esc(s.tag)}">Delete</button>
                      </div>
                    </td>
                  </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="5">No snapshots for this VM.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </section>`;
  }

  return `
    <section class="panel">
      <div class="panel-head"><h2>Virtual Machines (KVM/QEMU)</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>VM</th><th>Status</th><th>Resources</th><th>BIOS / Net</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
    ${subPanel}`;
}

function renderContainers() {
  const rows = state.containers.length
    ? state.containers
        .map(
          (c) => `
      <tr>
        <td><strong>${esc(c.name)}</strong></td>
        <td><span class="status-tag status-${c.state === "running" ? "running" : "stopped"}">${esc(c.state)}</span></td>
        <td><code>${esc(c.ipv4)}</code></td>
        <td>
          <div class="action-row">
            ${
              c.state === "running"
                ? `<button type="button" class="btn-primary btn-sm" data-ct-shell="${esc(c.name)}">Shell</button>
                   <button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(c.name)}">Stop</button>`
                : `<button type="button" class="btn-primary btn-sm" data-ct-act="start" data-ct-name="${esc(c.name)}">Start</button>
                   <button type="button" class="btn-danger btn-sm" data-ct-act="destroy" data-ct-name="${esc(c.name)}">Delete</button>`
            }
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="4">No LXC containers found. Click "Create CT" above.</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head"><h2>Containers (LXC)</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>State</th><th>IPv4</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderStorage() {
  const rows = state.isos.length
    ? state.isos
        .map(
          (iso) => `
      <tr>
        <td><code>${esc(iso.name)}</code></td>
        <td>${formatBytes(iso.size_bytes)}</td>
        <td><button type="button" class="btn-danger btn-sm" data-iso-del="${esc(iso.name)}">Delete</button></td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="3">No ISO images uploaded yet.</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head"><h2>ISO Images (/var/lib/cero-ve/isos)</h2></div>
      <form id="upload-iso-form" class="field-row" style="margin-bottom:14px;align-items:end;">
        <div class="field-group" style="margin:0;">
          <label for="iso-file">Upload ISO from PC</label>
          <input id="iso-file" name="file" type="file" accept=".iso,.img" required />
        </div>
        <button type="submit" class="btn-primary" id="upload-iso-btn">Upload ISO</button>
      </form>
      <div id="upload-bar-wrap" hidden style="margin-bottom:14px;">
        <div class="metric-label"><span id="upload-bar-label">Uploading...</span><span id="upload-bar-pct">0%</span></div>
        <div class="bar"><div class="bar-fill" id="upload-bar-fill" style="width:0%"></div></div>
      </div>

      <form id="download-iso-form" class="field-row" style="margin-bottom:16px;align-items:end;">
        <div class="field-group" style="margin:0;">
          <label for="dl-url">Download ISO from URL</label>
          <input id="dl-url" name="url" type="url" required placeholder="https://releases.ubuntu.com/.../ubuntu.iso" />
        </div>
        <div class="field-group" style="margin:0;">
          <label for="dl-name">Filename</label>
          <input id="dl-name" name="filename" type="text" required placeholder="ubuntu-24.04.iso" />
        </div>
        <button type="submit" class="btn-secondary">Download</button>
      </form>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Filename</th><th>Size</th><th>Action</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Host Block Devices</h2></div>
      <ul style="margin:0;padding-left:18px;font-family:var(--font-mono);font-size:0.86rem;">
        ${state.disks.map((d) => `<li>${esc(d)}</li>`).join("") || "<li>No disks reported</li>"}
      </ul>
    </section>`;
}

function renderBackups() {
  const rows = state.backups.length
    ? state.backups
        .map(
          (b) => `
      <tr>
        <td><code>${esc(b.name)}</code></td>
        <td>${formatBytes(b.size_bytes)}</td>
        <td>${formatTime(b.modified_at)}</td>
        <td>
          <div class="action-row">
            <button type="button" class="btn-primary btn-sm" data-bak-restore="${esc(b.name)}">Restore</button>
            <button type="button" class="btn-danger btn-sm" data-bak-del="${esc(b.name)}">Delete</button>
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="4">No backups yet. Click "Backup" on any Virtual Machine to create a compressed zstd archive.</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head"><h2>VM Backups (/var/lib/cero-ve/backups)</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Archive</th><th>Size</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function renderShell() {
  const runningCts = state.containers.filter((c) => c.state === "running");
  return `
    <section class="panel">
      <div class="panel-head">
        <h2>Interactive Web Shell</h2>
        <div class="action-row">
          <select id="shell-target-select" style="min-height:36px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);">
            <option value="host" ${state.shellTarget === "host" ? "selected" : ""}>Host Node (${esc(state.telemetry?.hostname || "cerove")})</option>
            ${runningCts.map((c) => `<option value="lxc:${esc(c.name)}" ${state.shellTarget === `lxc:${c.name}` ? "selected" : ""}>LXC: ${esc(c.name)}</option>`).join("")}
          </select>
          <button type="button" class="btn-primary btn-sm" id="shell-connect-btn">Connect</button>
        </div>
      </div>
      <div id="shell-output-box" class="shell-box">${esc(state.shellOutput || "Click 'Connect' to open a live shell session.")}</div>
      <form id="shell-input-form" class="action-row">
        <input id="shell-cmd-input" type="text" placeholder="Type command (e.g. free -h, ip a, lsblk) and press Enter..." style="flex:1;min-height:38px;padding:6px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);font-family:var(--font-mono);" />
        <button type="submit" class="btn-primary">Send</button>
      </form>
    </section>`;
}

function renderTasks() {
  const rows = state.tasks.length
    ? state.tasks
        .map(
          (t) => `
      <tr>
        <td>${formatTime(t.started_at)}</td>
        <td><strong>${esc(t.action)}</strong></td>
        <td><code>${esc(t.target)}</code></td>
        <td><span class="status-tag status-${t.status === "ok" || t.status === "running" ? "running" : "stopped"}">${esc(t.status)}</span></td>
        <td>${esc(t.output || "-")}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5">No tasks recorded since service start.</td></tr>`;

  return `
    <section class="panel">
      <div class="panel-head"><h2>Task History</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Started</th><th>Action</th><th>Target</th><th>Status</th><th>Output</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>`;
}

function render() {
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === state.view);
  });
  const titles = {
    overview: "Node Summary",
    vms: "Virtual Machines",
    containers: "Containers (LXC)",
    storage: "Storage & ISOs",
    backups: "VM Backups",
    shell: "Web Shell",
    tasks: "Task History",
  };
  $("#page-title").textContent = titles[state.view] || "Cero VE";

  const notice = state.notice ? `<div class="toast">${esc(state.notice)}</div>` : "";
  const err = state.error ? `<div class="error-inline">${esc(state.error)}</div>` : "";
  let body = "";
  if (state.view === "overview") body = renderOverview();
  else if (state.view === "vms") body = renderVms();
  else if (state.view === "containers") body = renderContainers();
  else if (state.view === "storage") body = renderStorage();
  else if (state.view === "backups") body = renderBackups();
  else if (state.view === "shell") body = renderShell();
  else body = renderTasks();

  $("#main-content").innerHTML = `${notice}${err}${body}`;
  if (state.view === "shell") {
    const box = $("#shell-output-box");
    if (box) box.scrollTop = box.scrollHeight;
  }
}

function bindEvents() {
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#login-error");
    errEl.hidden = true;
    try {
      await api("/auth/login", "POST", {
        username: String(fd.get("username")),
        password: String(fd.get("password")),
      });
      e.target.reset();
      await refreshAll();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $("#logout-btn").addEventListener("click", async () => {
    await api("/auth/logout", "POST").catch(() => {});
    state.authed = false;
    renderAuth();
  });

  $("#vnc-close-btn").addEventListener("click", closeVncConsole);
  $("#vnc-cad-btn").addEventListener("click", () => {
    if (activeRfb) activeRfb.sendCtrlAltDel();
  });

  $("#toggle-theme-btn").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("cero-native-theme", next);
    $("#toggle-theme-btn").textContent = next === "dark" ? "Light Theme" : "Dark Theme";
  });

  $("#open-sidebar-btn").addEventListener("click", () => {
    $("#sidebar").classList.add("open");
    $("#sidebar-backdrop").hidden = false;
  });
  const closeNav = () => {
    $("#sidebar").classList.remove("open");
    $("#sidebar-backdrop").hidden = true;
  };
  $("#close-sidebar-btn").addEventListener("click", closeNav);
  $("#sidebar-backdrop").addEventListener("click", closeNav);

  $("#open-vm-modal-btn").addEventListener("click", () => {
    const bridges = state.telemetry?.bridges || ["vmbr0"];
    $("#vm-bridge").innerHTML = bridges.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join("");
    $("#vm-iso").innerHTML = [
      `<option value="">No ISO</option>`,
      ...state.isos.map((i) => `<option value="${esc(i.name)}">${esc(i.name)}</option>`),
    ].join("");
    $("#vm-error").hidden = true;
    $("#vm-modal").showModal();
  });

  $("#open-ct-modal-btn").addEventListener("click", () => {
    $("#ct-error").hidden = true;
    $("#ct-modal").showModal();
  });

  $("#create-vm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errEl = $("#vm-error");
    errEl.hidden = true;
    try {
      await api("/vms", "POST", {
        name: String(fd.get("name")),
        sockets: Number(fd.get("sockets")),
        cores: Number(fd.get("cores")),
        cpu_type: String(fd.get("cpu_type")),
        memory_mb: Number(fd.get("memory_mb")),
        disk_gb: Number(fd.get("disk_gb")),
        disk_bus: String(fd.get("disk_bus")),
        machine: String(fd.get("machine")),
        bios: String(fd.get("bios")),
        bridge: String(fd.get("bridge")),
        iso: String(fd.get("iso")) || null,
      });
      $("#vm-modal").close();
      e.target.reset();
      state.view = "vms";
      flash("Virtual Machine created.");
      await refreshAll();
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
    try {
      await api("/containers", "POST", {
        name: String(fd.get("name")),
        dist: String(fd.get("dist")),
        release: String(fd.get("release")),
      });
      $("#ct-modal").close();
      e.target.reset();
      state.view = "containers";
      flash("LXC Container created.");
      await refreshAll();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  document.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      state.view = viewBtn.dataset.view;
      closeNav();
      render();
      return;
    }
    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.closeModal)?.close();
      return;
    }
    if (e.target.id === "shell-connect-btn") {
      connectShell($("#shell-target-select")?.value || "host");
      return;
    }
    const ctShell = e.target.closest("[data-ct-shell]");
    if (ctShell) {
      state.view = "shell";
      connectShell(`lxc:${ctShell.dataset.ctShell}`);
      return;
    }
    const vncBtn = e.target.closest("[data-vm-vnc]");
    if (vncBtn) {
      openVncConsole(Number(vncBtn.dataset.vmVnc), vncBtn.dataset.vmName || "");
      return;
    }
    const vmAct = e.target.closest("[data-vm-act]");
    if (vmAct) {
      try {
        await api(`/vms/${vmAct.dataset.vmId}/${vmAct.dataset.vmAct}`, "POST");
        flash(`VM ${vmAct.dataset.vmId}: ${vmAct.dataset.vmAct}`);
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    const vmDel = e.target.closest("[data-vm-del]");
    if (vmDel && confirm(`Delete VM ${vmDel.dataset.vmDel} and its disk?`)) {
      await api(`/vms/${vmDel.dataset.vmDel}`, "DELETE");
      if (state.selectedVmId == vmDel.dataset.vmDel) state.selectedVmId = null;
      flash(`Deleted VM ${vmDel.dataset.vmDel}`);
      await refreshAll();
      return;
    }
    const vmSub = e.target.closest("[data-vm-sub]");
    if (vmSub) {
      state.selectedVmId = Number(vmSub.dataset.vmId);
      state.vmSubView = vmSub.dataset.vmSub;
      await refreshAll();
      return;
    }
    const vmBak = e.target.closest("[data-vm-backup]");
    if (vmBak) {
      await api(`/vms/${vmBak.dataset.vmBackup}/backup`, "POST");
      flash(`Backup started for VM ${vmBak.dataset.vmBackup}. Check Task History & Backups.`);
      await refreshAll();
      return;
    }
    const bakRes = e.target.closest("[data-bak-restore]");
    if (bakRes && confirm(`Restore backup ${bakRes.dataset.bakRestore}? Existing VM files with same ID will be overwritten.`)) {
      await api(`/backups/${encodeURIComponent(bakRes.dataset.bakRestore)}/restore`, "POST");
      flash(`Restored ${bakRes.dataset.bakRestore}`);
      await refreshAll();
      return;
    }
    const bakDel = e.target.closest("[data-bak-del]");
    if (bakDel && confirm(`Delete backup ${bakDel.dataset.bakDel}?`)) {
      await api(`/backups/${encodeURIComponent(bakDel.dataset.bakDel)}`, "DELETE");
      flash(`Deleted ${bakDel.dataset.bakDel}`);
      await refreshAll();
      return;
    }
    const snapRb = e.target.closest("[data-snap-rb]");
    if (snapRb && state.selectedVmId && confirm(`Rollback to ${snapRb.dataset.snapRb}?`)) {
      try {
        await api(`/vms/${state.selectedVmId}/snapshots/${encodeURIComponent(snapRb.dataset.snapRb)}/rollback`, "POST");
        flash(`Rolled back to ${snapRb.dataset.snapRb}`);
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    const snapDel = e.target.closest("[data-snap-del]");
    if (snapDel && state.selectedVmId) {
      await api(`/vms/${state.selectedVmId}/snapshots/${encodeURIComponent(snapDel.dataset.snapDel)}`, "DELETE");
      flash(`Deleted snapshot ${snapDel.dataset.snapDel}`);
      await refreshAll();
      return;
    }
    const ctAct = e.target.closest("[data-ct-act]");
    if (ctAct) {
      try {
        await api(`/containers/${encodeURIComponent(ctAct.dataset.ctName)}/${ctAct.dataset.ctAct}`, "POST");
        flash(`Container ${ctAct.dataset.ctName}: ${ctAct.dataset.ctAct}`);
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    const isoDel = e.target.closest("[data-iso-del]");
    if (isoDel && confirm(`Delete ISO ${isoDel.dataset.isoDel}?`)) {
      await api(`/storage/isos/${encodeURIComponent(isoDel.dataset.isoDel)}`, "DELETE");
      flash(`Deleted ISO ${isoDel.dataset.isoDel}`);
      await refreshAll();
    }
  });

  document.addEventListener("submit", async (e) => {
    if (e.target.id === "shell-input-form") {
      e.preventDefault();
      const input = $("#shell-cmd-input");
      const cmd = input?.value || "";
      if (!shellWs || shellWs.readyState !== WebSocket.OPEN) {
        connectShell($("#shell-target-select")?.value || "host");
        return;
      }
      appendShellOutput(`$ ${cmd}\n`);
      shellWs.send(`${cmd}\n`);
      input.value = "";
      return;
    }
    if (e.target.id === "edit-vm-form" && state.selectedVmId) {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.selectedVmId}`, "PUT", {
          cores: Number(fd.get("cores")),
          memory_mb: Number(fd.get("memory_mb")),
          bios: String(fd.get("bios")),
          bridge: String(fd.get("bridge")),
          iso: String(fd.get("iso")),
        });
        flash("VM hardware updated (restart VM if running).");
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    if (e.target.id === "snap-form" && state.selectedVmId) {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api(`/vms/${state.selectedVmId}/snapshots`, "POST", { name: String(fd.get("name")) });
        e.target.reset();
        flash("Snapshot created.");
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    if (e.target.id === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        flash("Downloading ISO on server...");
        await api("/storage/isos/download", "POST", {
          url: String(fd.get("url")),
          filename: String(fd.get("filename")),
        });
        e.target.reset();
        flash("ISO downloaded.");
        await refreshAll();
      } catch (err) {
        state.error = err.message;
        render();
      }
      return;
    }
    if (e.target.id === "upload-iso-form") {
      e.preventDefault();
      const file = e.target.querySelector("#iso-file")?.files?.[0];
      if (!file) return;
      state.uploading = true;
      const wrap = $("#upload-bar-wrap");
      const fill = $("#upload-bar-fill");
      const pctEl = $("#upload-bar-pct");
      const btn = $("#upload-iso-btn");
      if (wrap) wrap.hidden = false;
      if (btn) btn.disabled = true;

      const fd = new FormData();
      fd.append("file", file, file.name);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/v1/storage/isos/upload", true);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && fill && pctEl) {
          const p = Math.round((ev.loaded / ev.total) * 100);
          fill.style.width = `${p}%`;
          pctEl.textContent = `${p}%`;
        }
      };
      xhr.onload = async () => {
        state.uploading = false;
        if (btn) btn.disabled = false;
        if (xhr.status >= 200 && xhr.status < 300) {
          e.target.reset();
          if (wrap) wrap.hidden = true;
          flash(`Uploaded ${file.name}`);
          await refreshAll();
        } else {
          state.error = `Upload failed (HTTP ${xhr.status})`;
          render();
        }
      };
      xhr.onerror = () => {
        state.uploading = false;
        if (btn) btn.disabled = false;
        state.error = "Upload network error.";
        render();
      };
      xhr.send(fd);
    }
  });
}

async function boot() {
  const savedTheme = localStorage.getItem("cero-native-theme") || "dark";
  document.documentElement.setAttribute("data-theme", savedTheme);
  $("#toggle-theme-btn").textContent = savedTheme === "dark" ? "Light Theme" : "Dark Theme";
  bindEvents();
  await refreshAll();

  setInterval(() => {
    if (!state.authed || document.hidden || state.uploading || state.view === "shell" || document.querySelector("dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    refreshAll(true);
  }, 2500);
}

boot();
