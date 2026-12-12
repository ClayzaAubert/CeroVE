const state = {
  resources: [],
  view: "overview",
  selectedId: null,
  search: "",
  advanced: false,
  demoMode: true,
  needsLogin: false,
  csrfToken: sessionStorage.getItem("cero-csrf") || "",
  username: sessionStorage.getItem("cero-user") || "",
  wizardStep: 1,
  error: "",
  loading: true,
};

const PRESETS = {
  light: { cores: 1, memory_mb: 1024, disk_gb: 16 },
  standard: { cores: 2, memory_mb: 4096, disk_gb: 40 },
  heavy: { cores: 4, memory_mb: 8192, disk_gb: 100 },
};

const $ = (sel) => document.querySelector(sel);

function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatUptime(sec = 0) {
  if (!sec) return "-";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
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

async function loadResources() {
  state.loading = true;
  state.error = "";
  state.needsLogin = false;
  render();

  try {
    const url = state.demoMode ? "/cero/demo/resources" : "/api2/json/cluster/resources";
    const res = await fetch(url, { credentials: "include" });
    if (res.status === 401) {
      state.needsLogin = true;
      state.resources = [];
      state.loading = false;
      render();
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    state.resources = Array.isArray(payload.data) ? payload.data : [];
  } catch (err) {
    if (!state.demoMode) {
      state.error = `Gagal memuat API PVE 9 (${err.message}). Pastikan pveproxy berjalan di port 8006, atau gunakan Mode Preview.`;
    } else {
      state.error = `Gagal memuat data simulasi (${err.message}).`;
    }
    state.resources = [];
  } finally {
    state.loading = false;
    render();
  }
}

async function runPowerAction(item, action) {
  try {
    if (state.demoMode) {
      const res = await fetch("/cero/demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, action }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } else {
      const res = await fetch(
        `/api2/json/nodes/${encodeURIComponent(item.node)}/${item.type}/${item.vmid}/status/${action}`,
        {
          method: "POST",
          headers: state.csrfToken ? { CSRFPreventionToken: state.csrfToken } : {},
          credentials: "include",
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    }
    await loadResources();
  } catch (err) {
    state.error = `Gagal menjalankan aksi ${action}: ${err.message}`;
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
        <span class="status-tag status-${escapeHtml(r.status)}">${r.status === "running" ? "Aktif" : "Mati"}</span>
      </button>`
        )
        .join("")
    : `<p class="helper-text" style="padding:0 8px;">Belum ada VM</p>`;

  $("#nav-cts").innerHTML = cts.length
    ? cts
        .map(
          (r) => `
      <button type="button" class="nav-item ${state.view === "detail" && state.selectedId === r.id ? "active" : ""}" data-detail="${escapeHtml(r.id)}">
        <span>${escapeHtml(r.name || `CT ${r.vmid}`)}</span>
        <span class="status-tag status-${escapeHtml(r.status)}">${r.status === "running" ? "Aktif" : "Mati"}</span>
      </button>`
        )
        .join("")
    : `<p class="helper-text" style="padding:0 8px;">Belum ada Container</p>`;

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.view);
  });

  $("#connection-badge").textContent = state.demoMode
    ? "Preview (Simulasi)"
    : `Live: ${state.username || "PVE 9"}`;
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
            <span class="status-tag status-${escapeHtml(n.status)}">${n.status === "online" ? "Online" : escapeHtml(n.status)}</span>
          </div>
          <div class="node-grid">
            <div class="metric-block">
              <div class="metric-label"><span>CPU</span><span>${n.maxcpu || 0} Core</span></div>
              <div class="metric-value">${cpuPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${cpuPct}%"></div></div>
            </div>
            <div class="metric-block">
              <div class="metric-label"><span>Memori (RAM)</span><span>${formatBytes(n.mem)} / ${formatBytes(n.maxmem)}</span></div>
              <div class="metric-value">${memPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div>
            </div>
            <div class="metric-block">
              <div class="metric-label"><span>Penyimpanan Sistem</span><span>${formatBytes(n.disk)} / ${formatBytes(n.maxdisk)}</span></div>
              <div class="metric-value">${diskPct}%</div>
              <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div>
            </div>
          </div>
        </section>
      `;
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
        <td>${w.type === "qemu" ? "VM" : "Container"}</td>
        ${state.advanced ? `<td>${escapeHtml(w.vmid)}</td><td>${escapeHtml(w.node)}</td>` : ""}
        <td><span class="status-tag status-${escapeHtml(w.status)}">${w.status === "running" ? "Aktif" : "Mati"}</span></td>
        <td>${Math.round((w.cpu || 0) * 100)}% (${w.maxcpu || 0}c)</td>
        <td>${formatBytes(w.mem)} / ${formatBytes(w.maxmem)}</td>
        <td>${formatUptime(w.uptime)}</td>
        <td>
          <div class="action-row">
            ${
              w.status === "running"
                ? `<button type="button" class="btn-secondary btn-sm" data-act="reboot" data-id="${escapeHtml(w.id)}">Reboot</button>
                   <button type="button" class="btn-danger btn-sm" data-act="shutdown" data-id="${escapeHtml(w.id)}">Matikan</button>`
                : `<button type="button" class="btn-primary btn-sm" data-act="start" data-id="${escapeHtml(w.id)}">Nyalakan</button>`
            }
          </div>
        </td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="${state.advanced ? 8 : 6}">Tidak ada VM atau Container yang cocok. Klik "Buat VM / Container" untuk memulai.</td></tr>`;

  return `
    ${nodeCards}
    <section class="panel">
      <div class="panel-head">
        <h2>Daftar VM &amp; Container</h2>
        <span class="helper-text" style="margin:0;">${workloads.length} workload</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nama</th>
              <th>Jenis</th>
              ${state.advanced ? "<th>VMID</th><th>Node</th>" : ""}
              <th>Status</th>
              <th>CPU</th>
              <th>RAM</th>
              <th>Uptime</th>
              <th>Aksi Cepat</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderStorage() {
  const storages = state.resources.filter((r) => r.type === "storage");
  if (!storages.length) {
    return `<div class="state-box"><p>Belum ada penyimpanan terdeteksi pada node ini.</p></div>`;
  }
  return `
    <section class="panel">
      <div class="panel-head"><h2>Penyimpanan Node</h2></div>
      <div class="node-grid">
        ${storages
          .map((s) => {
            const usedPct = pct(s.disk, s.maxdisk);
            return `
              <div class="metric-block">
                <div class="metric-label">
                  <strong>${escapeHtml(s.storage || s.id)}</strong>
                  <span>${escapeHtml(s.node)}</span>
                </div>
                <div class="metric-value">${formatBytes(s.disk)} / ${formatBytes(s.maxdisk)}</div>
                <div class="bar"><div class="bar-fill" style="width:${usedPct}%"></div></div>
                <p class="helper-text" style="margin:8px 0 0;">
                  ${state.advanced ? `Tipe: ${escapeHtml(s.plugintype || "-")} | Konten: ${escapeHtml(s.content || "-")}` : `Terpakai ${usedPct}%`}
                </p>
              </div>`;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderDetail() {
  const item = state.resources.find((r) => r.id === state.selectedId);
  if (!item) {
    return `<div class="state-box"><p>Workload tidak ditemukan. Pilih item dari menu sebelah kiri.</p></div>`;
  }
  const cpuPct = Math.round((item.cpu || 0) * 100);
  const memPct = pct(item.mem, item.maxmem);
  const diskPct = pct(item.disk, item.maxdisk);

  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHtml(item.name || item.id)}</h2>
          <p class="helper-text" style="margin:4px 0 0;">
            ${item.type === "qemu" ? "Virtual Machine (KVM)" : "Container (LXC)"} pada node ${escapeHtml(item.node)} (ID: ${escapeHtml(item.vmid)})
          </p>
        </div>
        <div class="action-row">
          ${
            item.status === "running"
              ? `<button type="button" class="btn-secondary" data-act="reboot" data-id="${escapeHtml(item.id)}">Reboot</button>
                 <button type="button" class="btn-danger" data-act="shutdown" data-id="${escapeHtml(item.id)}">Matikan</button>
                 <button type="button" class="btn-danger" data-act="stop" data-id="${escapeHtml(item.id)}">Paksa Berhenti</button>`
              : `<button type="button" class="btn-primary" data-act="start" data-id="${escapeHtml(item.id)}">Nyalakan</button>`
          }
        </div>
      </div>

      <div class="node-grid">
        <div class="metric-block">
          <div class="metric-label"><span>Status</span><span>Uptime: ${formatUptime(item.uptime)}</span></div>
          <div class="metric-value">${item.status === "running" ? "Sedang Berjalan" : "Mati"}</div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>CPU</span><span>${item.maxcpu || 0} vCPU</span></div>
          <div class="metric-value">${cpuPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${cpuPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>RAM</span><span>${formatBytes(item.mem)} / ${formatBytes(item.maxmem)}</span></div>
          <div class="metric-value">${memPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${memPct}%"></div></div>
        </div>
        <div class="metric-block">
          <div class="metric-label"><span>Disk</span><span>${formatBytes(item.disk)} / ${formatBytes(item.maxdisk)}</span></div>
          <div class="metric-value">${diskPct}%</div>
          <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div>
        </div>
      </div>

      ${
        state.advanced
          ? `<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
               <p class="helper-text">Info Advanced PVE 9 API: <code>/api2/json/nodes/${escapeHtml(item.node)}/${escapeHtml(item.type)}/${escapeHtml(item.vmid)}/status/current</code></p>
             </div>`
          : ""
      }
    </section>
  `;
}

function render() {
  renderSidebar();

  const titleEl = $("#page-title");
  if (state.view === "overview") titleEl.textContent = "Ringkasan Cluster";
  else if (state.view === "storage") titleEl.textContent = "Penyimpanan";
  else {
    const item = state.resources.find((r) => r.id === state.selectedId);
    titleEl.textContent = item ? item.name || item.id : "Detail Workload";
  }

  const main = $("#main-content");
  if (state.loading) {
    main.innerHTML = `<div class="state-box"><p>Memuat data node dan workload...</p></div>`;
    return;
  }

  if (state.needsLogin) {
    main.innerHTML = `
      <div class="state-box" style="max-width:460px;margin:32px auto;text-align:left;">
        <h2 style="margin:0 0 8px;color:var(--text);">Masuk ke Node Cero VE</h2>
        <p class="helper-text">Login dengan akun Linux PAM (<code>root</code>) untuk mengelola VM, Container, dan Storage pada server ini.</p>
        <div class="action-row" style="margin-top:14px;">
          <button type="button" class="btn-primary" id="inline-login-btn">Login Sekarang</button>
          <button type="button" class="btn-secondary" id="inline-demo-btn">Buka Mode Preview</button>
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

  if (state.error) {
    main.innerHTML = `
      <div class="state-box">
        <p style="color:var(--danger);font-weight:600;">${escapeHtml(state.error)}</p>
        <div class="action-row" style="justify-content:center;margin-top:12px;">
          <button type="button" class="btn-primary" id="retry-btn">Coba Lagi</button>
          <button type="button" class="btn-secondary" id="error-demo-btn">Buka Mode Preview</button>
        </div>
      </div>`;
    $("#retry-btn")?.addEventListener("click", loadResources);
    $("#error-demo-btn")?.addEventListener("click", () => {
      state.demoMode = true;
      loadResources();
    });
    return;
  }

  if (state.view === "overview") main.innerHTML = renderOverview();
  else if (state.view === "storage") main.innerHTML = renderStorage();
  else main.innerHTML = renderDetail();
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
    const form = $("#create-form");
    const fd = new FormData(form);
    $("#create-summary").innerHTML = `
      <dt>Jenis</dt><dd>${fd.get("type") === "qemu" ? "Virtual Machine (KVM)" : "Container (LXC)"}</dd>
      <dt>Nama</dt><dd>${escapeHtml(fd.get("name"))}</dd>
      <dt>VMID</dt><dd>${escapeHtml(fd.get("vmid"))}</dd>
      <dt>Node</dt><dd>${escapeHtml(fd.get("node"))}</dd>
      <dt>CPU / RAM / Disk</dt><dd>${escapeHtml(fd.get("cores"))} Core / ${escapeHtml(fd.get("memory_mb"))} MB / ${escapeHtml(fd.get("disk_gb"))} GB</dd>
    `;
  }
}

function openCreateModal() {
  const nodes = state.resources.filter((r) => r.type === "node");
  const nodeSelect = $("#workload-node");
  nodeSelect.innerHTML = (nodes.length ? nodes : [{ node: "cero-node-01" }])
    .map((n) => `<option value="${escapeHtml(n.node)}">${escapeHtml(n.node)}</option>`)
    .join("");

  const usedIds = state.resources.map((r) => r.vmid || 0);
  const nextId = Math.max(100, ...usedIds) + 1;
  $("#workload-vmid").value = String(nextId);
  $("#create-error").hidden = true;
  setWizardStep(1);
  $("#create-modal").showModal();
}

function setSidebarOpen(open) {
  $("#sidebar").classList.toggle("open", open);
  $("#sidebar-backdrop").hidden = !open;
  $("#open-sidebar-btn").setAttribute("aria-expanded", String(open));
}

function initTheme() {
  const saved = localStorage.getItem("cero-theme") || "dark";
  document.documentElement.setAttribute("data-theme", saved);
  $("#toggle-theme-btn").textContent = saved === "dark" ? "Tema Terang" : "Tema Gelap";
}

function bindEvents() {
  document.addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      state.view = viewBtn.dataset.view;
      state.selectedId = null;
      setSidebarOpen(false);
      render();
      return;
    }

    const detailBtn = e.target.closest("[data-detail]");
    if (detailBtn) {
      state.view = "detail";
      state.selectedId = detailBtn.dataset.detail;
      setSidebarOpen(false);
      render();
      return;
    }

    const actBtn = e.target.closest("[data-act]");
    if (actBtn) {
      const item = state.resources.find((r) => r.id === actBtn.dataset.id);
      if (item) runPowerAction(item, actBtn.dataset.act);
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
    }
  });

  $("#search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
    render();
  });

  $("#toggle-advanced-btn").addEventListener("click", (e) => {
    state.advanced = !state.advanced;
    e.target.textContent = state.advanced ? "Mode: Advanced" : "Mode: Sederhana";
    e.target.setAttribute("aria-pressed", String(state.advanced));
    render();
  });

  $("#toggle-theme-btn").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("cero-theme", next);
    $("#toggle-theme-btn").textContent = next === "dark" ? "Tema Terang" : "Tema Gelap";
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
      cores: Number(fd.get("cores")),
      memory_mb: Number(fd.get("memory_mb")),
      disk_gb: Number(fd.get("disk_gb")),
    };

    try {
      if (state.demoMode) {
        const res = await fetch("/cero/demo/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      } else {
        const body = new URLSearchParams({
          vmid: String(payload.vmid),
          cores: String(payload.cores),
          memory: String(payload.memory_mb),
        });
        if (payload.type === "qemu") {
          body.set("name", payload.name);
          body.set("ostype", "l26");
          body.set("scsihw", "virtio-scsi-single");
          body.set("scsi0", `local-lvm:${payload.disk_gb}`);
          body.set("net0", "virtio,bridge=vmbr0");
        } else {
          body.set("hostname", payload.name);
          body.set("rootfs", `local-lvm:${payload.disk_gb}`);
          body.set("net0", "name=eth0,bridge=vmbr0,ip=dhcp");
        }
        const res = await fetch(
          `/api2/json/nodes/${encodeURIComponent(payload.node)}/${payload.type}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              ...(state.csrfToken ? { CSRFPreventionToken: state.csrfToken } : {}),
            },
            body,
            credentials: "include",
          }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      $("#create-modal").close();
      e.target.reset();
      await loadResources();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
  });

  $("#use-demo-btn").addEventListener("click", () => {
    state.demoMode = true;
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
      const res = await fetch("/api2/json/access/ticket", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        credentials: "include",
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`Login ditolak (HTTP ${res.status}): ${msg || "cek username/password atau pastikan pveproxy aktif"}`);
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
    const health = await fetch("/cero/health").then((r) => r.json());
    state.demoMode = Boolean(health.demo_mode);
  } catch {
    state.demoMode = true;
  }
  await loadResources();
}

boot();
