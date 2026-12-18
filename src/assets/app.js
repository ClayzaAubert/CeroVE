import { $, api, bumpAuthEpoch, esc, flash, formatBytes, getAuthEpoch, getNotesKey, hydrateGuestRrd, loadUiPrefs, pct, saveUiPref, setAuthErrCallback, setRenderMainCallback, state, storageQS, syncCtNetModeFields, syncVmNetModeFields, uiAlert, uiConfirm, uiConfirmId, uiPrompt } from "./ui/core.js";
import { appendShell, clearActiveRfb, closeActiveConsoles, connectInlineVnc, connectShell, getActiveRfb, getInlineRfb, getShellWs, hasActiveConsole, openVncConsole, renderShellPane, sendRfbCombo, setConsoleRenderMain } from "./ui/console.js";
import { initSplitters, renderContextNav, renderSearchPopover, renderTasksDock, renderTree } from "./ui/tree.js";
import { renderDatacenterView } from "./ui/views_dc.js";
import { renderNodeView, renderPeerView } from "./ui/views_node.js";
import { renderVmView } from "./ui/views_vm.js";
import { renderCtView } from "./ui/views_ct.js";
import { renderStorageView } from "./ui/views_storage.js";
import { handleRowEditSubmit, openRowEditor } from "./ui/row_editor.js";

setAuthErrCallback(renderAuth);
setRenderMainCallback(renderMain);
setConsoleRenderMain(renderMain);
window.uiConfirmId = uiConfirmId;

async function refreshAll(silent = false) {
  if (silent && state.refreshing) return;
  const reqEpoch = getAuthEpoch();
  state.refreshing = true;
  try {
    // Fast core endpoints only (~10ms) so login and 2.5s polling stay instant & ultra-low CPU
    const node = await api("/node/telemetry");
    if (reqEpoch !== getAuthEpoch()) return;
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
    if (reqEpoch !== getAuthEpoch()) return;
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
    if (reqEpoch !== getAuthEpoch()) return;

    if (!silent) state.error = "";
    renderAuth();
    renderAll(silent);
  } catch (err) {
    if (reqEpoch === getAuthEpoch() && err.message !== "AUTH_REQUIRED" && !silent) {
      state.error = err.message;
      renderMain();
    }
  } finally {
    if (reqEpoch === getAuthEpoch()) state.refreshing = false;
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
  if (!(silent && (state.tab === "shell" || state.tab === "console" || state.openDrawer || state.uploading || focusedInMain || hasActiveConsole()))) {
    renderMain();
  }
}

function renderMain() {
  const t = state.telemetry;
  const host = t?.hostname || "cerove";
  const toolbar = $("#main-toolbar-actions");
  toolbar.innerHTML = "";
  let res;
  if (state.scopeType === "datacenter") res = renderDatacenterView(t, host, toolbar);
  else if (state.scopeType === "node") res = renderNodeView(t, host, toolbar);
  else if (state.scopeType === "vm") res = renderVmView(t, host, toolbar);
  else if (state.scopeType === "ct") res = renderCtView(t, host, toolbar);
  else if (state.scopeType === "peernode" || state.scopeType === "peervm" || state.scopeType === "peerct") res = renderPeerView(t, host, toolbar);
  else res = renderStorageView(t, host, toolbar);
  const { html, heading } = res;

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
  document.querySelectorAll("[data-tv-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tvTab === (state.taskViewerTab || "output"));
  });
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
      state.taskLogText = lines.join("\n") || tk.output || "";
      if (stopBtn) stopBtn.hidden = tk.status !== "running";
      const dur = tk.finished_at && tk.started_at ? `${Math.max(0, tk.finished_at - tk.started_at)}s` : (tk.status === "running" ? "running..." : "-");
      const prevLogBox = body.querySelector('[data-scroll-key="tv-log"]');
      const wasAtBottom = !prevLogBox || (prevLogBox.scrollTop + prevLogBox.clientHeight >= prevLogBox.scrollHeight - 24);
      const prevTop = prevLogBox ? prevLogBox.scrollTop : 0;
      const tab = state.taskViewerTab || "output";
      document.querySelectorAll("[data-tv-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tvTab === tab));
      if (tab === "status") {
        body.innerHTML = `
          <div class="table-wrap"><table class="kv-table"><tbody>
            <tr><td>UPID</td><td><code>${esc(tk.id || taskId)}</code></td></tr>
            <tr><td>Node</td><td><strong>${esc(tk.node || effectiveNode || localHost)}</strong></td></tr>
            <tr><td>User</td><td><code>${esc(tk.user || "root")}</code></td></tr>
            <tr><td>Action</td><td><code>${esc(tk.action || "-")}</code></td></tr>
            <tr><td>Target</td><td><code>${esc(tk.target || "-")}</code></td></tr>
            <tr><td>Status</td><td><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : "stopped"}">${esc(tk.status || "-")}</span></td></tr>
            <tr><td>Duration</td><td>${dur}</td></tr>
            <tr><td>Start Time</td><td>${tk.started_at ? new Date(tk.started_at * 1000).toLocaleString() : "-"}</td></tr>
            <tr><td>End Time</td><td>${tk.finished_at ? new Date(tk.finished_at * 1000).toLocaleString() : "-"}</td></tr>
          </tbody></table></div>`;
      } else {
        body.innerHTML = `
          <div class="metric-label" style="margin-bottom:6px;">
            <span><code>${esc(tk.action || "-")}</code> &middot; <code>${esc(tk.target || "-")}</code></span>
            <span><span class="status-tag status-${tk.status === "ok" || tk.status === "running" ? "running" : "stopped"}">${esc(tk.status || "-")}</span> (${dur})</span>
          </div>
          <div class="shell-box" data-scroll-key="tv-log" data-auto-follow="1" style="height:320px;">${esc(state.taskLogText || "No output lines recorded.")}</div>`;
        const logBox = body.querySelector('[data-scroll-key="tv-log"]');
        if (logBox) logBox.scrollTop = wasAtBottom ? logBox.scrollHeight : prevTop;
      }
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
      bumpAuthEpoch();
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
    bumpAuthEpoch();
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
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = e.target?.tagName || "";
      if (!["INPUT", "TEXTAREA", "SELECT"].includes(tag) && !e.target?.closest?.("[contenteditable], .xterm") && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        $("#tree-search")?.focus();
        $("#tree-search")?.select();
        return;
      }
    }
    if (e.key === "Escape") {
      if ($("#vnc-modal")?.open && getActiveRfb()) return;
      clearActiveRfb();
      const pop = $("#global-search-popover");
      if (pop) pop.hidden = true;
      const menu = $("#tree-ctx-menu");
      if (menu) menu.hidden = true;
    }
    const pop = $("#global-search-popover");
    if (pop && !pop.hidden && (e.key === "ArrowDown" || e.key === "ArrowUp") && (document.activeElement?.id === "tree-search" || pop.contains(document.activeElement))) {
      const hits = [...pop.querySelectorAll("button.search-hit")];
      if (hits.length) {
        e.preventDefault();
        const curIdx = hits.indexOf(document.activeElement);
        const nextIdx = e.key === "ArrowDown"
          ? (curIdx + 1) % hits.length
          : (curIdx <= 0 ? hits.length - 1 : curIdx - 1);
        hits[nextIdx].focus();
        return;
      }
    }
    if (e.key === "Enter" && e.target.closest) {
      const editTr = e.target.closest("tr[data-row-edit]");
      if (editTr && !e.target.closest("button,a,input,select,textarea")) {
        e.preventDefault();
        const [kind, key] = editTr.dataset.rowEdit.split("|");
        openRowEditor(kind, key);
        return;
      }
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

  $("#vnc-close-btn").addEventListener("click", () => { clearActiveRfb(); $("#vnc-modal").close(); });
  $("#vnc-modal")?.addEventListener("cancel", (ev) => { if (getActiveRfb()) ev.preventDefault(); });
  $("#vnc-modal")?.addEventListener("close", () => { clearActiveRfb(); });
  $("#task-viewer-modal")?.addEventListener("close", () => {
    if (state.taskPollTimer) { clearTimeout(state.taskPollTimer); state.taskPollTimer = null; }
    state.activeTaskId = null;
    state.activeTaskNode = "";
  });
  $("#vnc-cad-btn").addEventListener("click", () => { if (getActiveRfb()) getActiveRfb().sendCtrlAltDel(); });
  $("#vnc-keys-sel")?.addEventListener("change", (ev) => {
    if (ev.target.value && getActiveRfb()) sendRfbCombo(getActiveRfb(), ev.target.value);
    ev.target.value = "";
  });
  $("#vnc-clip-btn")?.addEventListener("click", async () => {
    if (!getActiveRfb()) return;
    const txt = await uiPrompt("Clipboard", "Send clipboard text to VM:", "");
    if (txt !== null) getActiveRfb().clipboardPasteFrom(txt);
  });
  $("#vnc-popout-btn")?.addEventListener("click", () => {
    const v = state.activeVnc;
    if (!v) return;
    const qs = v.node ? `&node=${encodeURIComponent(v.node)}` : "";
    window.open(`/?vnc=${encodeURIComponent(v.id)}${qs}`, "_blank", "width=1024,height=720");
  });
  $("#vnc-scale-btn")?.addEventListener("click", () => {
    if (!getActiveRfb()) return;
    getActiveRfb().scaleViewport = !getActiveRfb().scaleViewport;
    flash(`VNC scaling: ${getActiveRfb().scaleViewport ? "On" : "Off"}`);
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
    if (e.target.id === "task-filter-status") {
      state.taskFilterStatus = e.target.value || "all";
      renderMain();
      return;
    }
    if (e.target.name === "net_mode") {
      const f = e.target.closest("form");
      const fid = f?.getAttribute("id");
      if (fid === "create-vm-form" || fid === "edit-vm-form") syncVmNetModeFields(f);
      if (fid === "create-ct-form" || fid === "ct-edit-form") syncCtNetModeFields(f);
      if (fid === "row-edit-form") {
        if (f.dataset.rowKind === "vm-hw") syncVmNetModeFields(f);
        else if (f.dataset.rowKind === "ct-net") syncCtNetModeFields(f);
      }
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
      if (e.target.value && getInlineRfb()) sendRfbCombo(getInlineRfb(), e.target.value);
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
    if (!item || !["datacenter", "node", "peernode", "vm", "ct", "peervm", "peerct", "storage"].includes(item.dataset.scope)) {
      menu.hidden = true;
      return;
    }
    e.preventDefault();
    const sc = item.dataset.scope;
    const id = item.dataset.id;
    const role = state.currentRole || "Administrator";
    const isAuditor = role === "PVEAuditor";
    const isAdmin = role === "Administrator" || role === "PVEAdmin";
    if (sc === "datacenter") {
      menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="datacenter" data-id="datacenter">Datacenter Summary</button>
        <button type="button" class="ctx-menu-item" data-scope="datacenter" data-id="datacenter" data-target-tab="search">Search</button>
        ${!isAuditor ? `<div class="ctx-menu-sep"></div>
        ${isAdmin ? `<button type="button" class="ctx-menu-item" id="ctx-create-vm">Create VM</button>
        <button type="button" class="ctx-menu-item" id="ctx-create-ct">Create CT</button>` : ""}
        <button type="button" class="ctx-menu-item" data-open-bulk="1">Bulk Actions</button>` : ""}`;
    } else if (sc === "node") {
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
    } else if (sc === "storage") {
      menu.innerHTML = `<button type="button" class="ctx-menu-item" data-scope="storage" data-id="${esc(id)}">Storage Summary</button>
        <button type="button" class="ctx-menu-item" data-scope="storage" data-id="${esc(id)}" data-target-tab="vmdisks">VM Disks</button>
        <button type="button" class="ctx-menu-item" data-scope="storage" data-id="${esc(id)}" data-target-tab="isos">ISO Images</button>
        <button type="button" class="ctx-menu-item" data-scope="storage" data-id="${esc(id)}" data-target-tab="cttemplates">CT Templates</button>
        <button type="button" class="ctx-menu-item" data-scope="storage" data-id="${esc(id)}" data-target-tab="backups">Backups</button>`;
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
    if (e.target.id === "task-filter-query") {
      state.taskFilterQuery = e.target.value;
      const pos = e.target.selectionStart ?? e.target.value.length;
      renderMain();
      const inp = $("#task-filter-query");
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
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
    const tvTabBtn = e.target.closest("[data-tv-tab]");
    if (tvTabBtn) {
      state.taskViewerTab = tvTabBtn.dataset.tvTab || "output";
      if (state.activeTaskId) await openTaskViewer(state.activeTaskId, state.activeTaskNode);
      return;
    }
    if (e.target.id === "tv-download-btn") {
      const safeId = String(state.activeTaskId || "task").replace(/[^a-zA-Z0-9_.-]+/g, "_");
      const blob = new Blob([state.taskLogText || "No output lines recorded."], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeId}.log`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    const editSelBtn = e.target.closest("[data-edit-selected]");
    if (editSelBtn) {
      const sel = $("#main-content")?.querySelector("tr.hw-row-selected[data-row-edit]");
      if (sel) {
        const [kind, key] = sel.dataset.rowEdit.split("|");
        openRowEditor(kind, key);
      }
      return;
    }
    const hwRow = e.target.closest("[data-hw-row]");
    if (hwRow && !e.target.closest("button,a,input,select")) {
      state.selectedHwRow = hwRow.dataset.hwRow;
      const mainEl = $("#main-content");
      mainEl?.querySelectorAll("tr[data-hw-row]").forEach((r) => {
        r.classList.toggle("hw-row-selected", r.dataset.hwRow === state.selectedHwRow);
      });
      const editBtn = hwRow.closest("section.panel")?.querySelector("[data-edit-selected]");
      if (editBtn) editBtn.disabled = !hwRow.hasAttribute("data-row-edit");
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
      const wasOpen = toggleCtx.getAttribute("aria-expanded") === "true";
      state.expandedCtxGroups[gKey] = !wasOpen;
      saveUiPref("cero-ctx-expanded", state.expandedCtxGroups);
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
      if (closeBtn.dataset.closeModal === "vnc-modal" && getActiveRfb()) {
        clearActiveRfb();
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
    if (e.target.id === "inline-vnc-cad") { if (getInlineRfb()) getInlineRfb().sendCtrlAltDel(); return; }
    if (e.target.id === "inline-vnc-clip") {
      if (!getInlineRfb()) return;
      const txt = await uiPrompt("Clipboard", "Send clipboard text to VM:", "");
      if (txt !== null) getInlineRfb().clipboardPasteFrom(txt);
      return;
    }
    if (e.target.id === "inline-vnc-scale") {
      if (!getInlineRfb()) return;
      getInlineRfb().scaleViewport = !getInlineRfb().scaleViewport;
      flash(`VNC scaling: ${getInlineRfb().scaleViewport ? "On" : "Off"}`);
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

  $("#main-content")?.addEventListener("dblclick", (e) => {
    if (e.target.closest("button,a,input,select,textarea")) return;
    const tr = e.target.closest("tr[data-row-edit]");
    if (tr) {
      const [kind, key] = tr.dataset.rowEdit.split("|");
      openRowEditor(kind, key);
      return;
    }
    const fwTr = e.target.closest("tr[data-fw-row-edit]");
    if (fwTr) {
      fwTr.querySelector("[data-fw-edit]")?.click();
      return;
    }
    const netTr = e.target.closest("tr[data-net-row-edit]");
    if (netTr) {
      netTr.querySelector("[data-net-edit]")?.click();
    }
  });

  document.addEventListener("submit", async (e) => {
    const formId = e.target?.getAttribute?.("id") || "";
    if (formId === "row-edit-form") {
      e.preventDefault();
      try { await handleRowEditSubmit(e.target, refreshAll); }
      catch (err) { flash(err.message, true); }
      return;
    }
    if (formId === "shell-input-form") {
      e.preventDefault();
      const inp = $("#shell-cmd-input");
      if (!getShellWs() || getShellWs().readyState !== WebSocket.OPEN) { connectShell(state.shellTarget); return; }
      appendShell(`$ ${inp.value}\n`);
      getShellWs().send(`${inp.value}\n`);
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
