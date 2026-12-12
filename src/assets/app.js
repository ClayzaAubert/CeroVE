const state = {
  authed: false,
  view: "overview",
  telemetry: null,
  disks: [],
  vms: [],
  containers: [],
  isos: [],
  selectedVmId: null,
  snapshots: [],
  notice: "",
  error: "",
  uploading: false,
};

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
    const [node, vms, cts, isos] = await Promise.all([
      api("/node/telemetry"),
      api("/vms"),
      api("/containers"),
      api("/storage/isos"),
    ]);
    state.authed = true;
    state.telemetry = node.telemetry;
    state.disks = node.disks || [];
    state.vms = vms.data || [];
    state.containers = cts.data || [];
    state.isos = isos.data || [];
    if (state.selectedVmId) {
      const snaps = await api(`/vms/${state.selectedVmId}/snapshots`).catch(() => ({ data: [] }));
      state.snapshots = snaps.data || [];
    }
    if (!silent) state.error = "";
    renderAuth();
    render();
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
        <h2>Running Summary</h2>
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
        <td>${v.cores} vCPU / ${v.memory_mb} MiB / ${v.disk_gb} GiB</td>
        <td><code>:${v.vnc_port}</code> (${esc(v.bridge)})</td>
        <td>
          <div class="action-row">
            ${
              v.status === "running"
                ? `<button type="button" class="btn-danger btn-sm" data-vm-act="shutdown" data-vm-id="${v.id}">Shutdown</button>
                   <button type="button" class="btn-danger btn-sm" data-vm-act="stop" data-vm-id="${v.id}">Force Stop</button>`
                : `<button type="button" class="btn-primary btn-sm" data-vm-act="start" data-vm-id="${v.id}">Start</button>
                   <button type="button" class="btn-danger btn-sm" data-vm-del="${v.id}">Delete</button>`
            }
            <button type="button" class="btn-secondary btn-sm" data-vm-snaps="${v.id}">Snapshots</button>
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="5">No Virtual Machines created yet. Click "Create VM" above.</td></tr>`;

  const snapPanel = state.selectedVmId
    ? `<section class="panel">
         <div class="panel-head">
           <h2>Snapshots for VM ${state.selectedVmId}</h2>
           <form id="snap-form" class="action-row">
             <input name="name" type="text" required placeholder="Snapshot tag (e.g. clean-install)" style="min-height:34px;padding:4px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg);" />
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
       </section>`
    : "";

  return `
    <section class="panel">
      <div class="panel-head"><h2>Virtual Machines (KVM/QEMU)</h2></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>VM</th><th>Status</th><th>Resources</th><th>VNC / Network</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
    ${snapPanel}`;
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
                ? `<button type="button" class="btn-danger btn-sm" data-ct-act="stop" data-ct-name="${esc(c.name)}">Stop</button>`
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

function render() {
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === state.view);
  });
  const titles = {
    overview: "Node Summary",
    vms: "Virtual Machines",
    containers: "Containers (LXC)",
    storage: "Storage & ISOs",
  };
  $("#page-title").textContent = titles[state.view] || "Cero VE";

  const notice = state.notice ? `<div class="toast">${esc(state.notice)}</div>` : "";
  const err = state.error ? `<div class="error-inline">${esc(state.error)}</div>` : "";
  let body = "";
  if (state.view === "overview") body = renderOverview();
  else if (state.view === "vms") body = renderVms();
  else if (state.view === "containers") body = renderContainers();
  else body = renderStorage();

  $("#main-content").innerHTML = `${notice}${err}${body}`;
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
        cores: Number(fd.get("cores")),
        memory_mb: Number(fd.get("memory_mb")),
        disk_gb: Number(fd.get("disk_gb")),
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
    const vmSnaps = e.target.closest("[data-vm-snaps]");
    if (vmSnaps) {
      state.selectedVmId = Number(vmSnaps.dataset.vmSnaps);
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
    if (!state.authed || document.hidden || state.uploading || document.querySelector("dialog[open]")) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    refreshAll(true);
  }, 2500);
}

boot();
