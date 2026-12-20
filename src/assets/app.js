import { $, api, applyDomI18n, applyUiLang, b64uToBytes, bumpAuthEpoch, bytesToB64u, enhanceDataTables, esc, flash, formatBytes, getAuthEpoch, getNotesKey, hydrateGuestRrd, loadUiPrefs, openQuickFormModal, pct, renderHelpContent, saveUiPref, setAuthErrCallback, setRenderMainCallback, state, storageQS, syncCtNetModeFields, syncVmNetModeFields, uiAlert, uiConfirm, uiConfirmId, uiPrompt } from "./ui/core.js";
import { appendShell, clearActiveRfb, closeActiveConsoles, connectInlineVnc, connectShell, getActiveRfb, getInlineRfb, getShellWs, hasActiveConsole, openVncConsole, renderShellPane, sendRfbCombo, setConsoleRenderMain } from "./ui/console.js";
import { initSplitters, renderContextNav, renderSearchPopover, renderTasksDock, renderTree } from "./ui/tree.js";
import { renderDatacenterView } from "./ui/views_dc.js";
import { renderNodeView, renderPeerView } from "./ui/views_node.js";
import { renderVmView } from "./ui/views_vm.js";
import { renderCtView } from "./ui/views_ct.js";
import { renderStorageView } from "./ui/views_storage.js";
import { handleRowEditSubmit, openRowEditor } from "./ui/row_editor.js";
import { bindWizards } from "./ui/wizards.js";
import { handleDcClick, handleDcSubmit } from "./ui/events_dc.js";
import { handleNodeClick, handleNodeSubmit } from "./ui/events_node.js";
import { handleGuestClick, handleGuestSubmit, updateCloneSpaceWarn, updateMigrateSpaceWarn } from "./ui/events_guest.js";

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
    if (!state.machineTypes) {
      lazy.push(api("/vms/machine-types").then((r) => {
        state.machineTypes = r.data || ["q35", "pc", "pc-q35-9.2", "pc-i440fx-9.2"];
        const sel = $("#vm-machine");
        if (sel && Array.isArray(state.machineTypes) && state.machineTypes.length) {
          const cur = sel.value || "q35";
          sel.innerHTML = state.machineTypes.map((m) => `<option value="${esc(m)}" ${m === cur ? "selected" : ""}>${esc(m)}</option>`).join("");
        }
      }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "options") lazy.push(api("/datacenter/options").then((r) => { state.dcOptions = r.data || state.dcOptions; }).catch(() => {}));
    if (sc === "node" && tb === "options") {
      lazy.push(api("/node/system-info").then((r) => { state.sysInfo = r.data || state.sysInfo; }).catch(() => {}));
      lazy.push(api("/node/ksm").then((r) => { state.ksm = r.data || null; }).catch(() => {}));
    }
    if (sc === "node" && tb === "pci") {
      lazy.push(api("/node/sriov").then((r) => { state.sriov = r.data || { sriov: [], mdev: [] }; }).catch(() => {}));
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
      lazy.push(api("/backups/pbs-jobs").then((r) => { state.pbsJobs = r.data || []; }).catch(() => {}));
      lazy.push(api("/resource-pools").then((r) => { state.rpools = r.data || []; }).catch(() => {}));
    }
    if ((sc === "datacenter" || sc === "node" || sc === "vm" || sc === "ct") && tb === "replication") lazy.push(api("/replication").then((r) => { state.replications = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && (tb === "summary" || tb === "sdn" || tb === "firewall")) {
      lazy.push(api("/sdn").then((r) => { state.sdn = r.data || []; }).catch(() => {}));
      if (tb === "sdn") {
        lazy.push(api("/sdn/ipam").then((r) => { state.sdnIpam = r.data || []; }).catch(() => {}));
        if (state.sdnSubTab === "frr") lazy.push(api("/sdn/frr").then((r) => { state.frrConfig = r.data || null; }).catch(() => {}));
      }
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
      lazy.push(api("/auth/webauthn/credentials").then((r) => { state.webauthnCreds = r.data || []; }).catch(() => {}));
    }
    if (state.treeView === "pool") lazy.push(api("/resource-pools").then((r) => { state.rpools = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "storage") {
      lazy.push(api("/storage/zfs").then((r) => { state.zfsPools = r.data || []; state.zfsSnaps = r.snapshots || []; }).catch(() => {}));
      lazy.push(api("/storage/lvmthin").then((r) => { state.lvmThin = r.data || []; }).catch(() => {}));
      lazy.push(api("/storage/iscsi").then((r) => { state.iscsi = r.data || []; }).catch(() => {}));
      lazy.push(api("/esxi/sources").then((r) => { state.esxiSources = r.data || []; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "acme") {
      lazy.push(api("/acme").then((r) => { state.acme = r.data || state.acme; }).catch(() => {}));
      lazy.push(api("/node/certificates").then((r) => { state.tlsCert = r.data || null; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "notifications") lazy.push(api("/notifications").then((r) => { state.notifications = r.data || state.notifications; }).catch(() => {}));
    if (sc === "datacenter" && tb === "mappings") {
      lazy.push(api("/mappings").then((r) => { state.mappings = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/pci").then((r) => { state.pciDevices = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/usb").then((r) => { state.usbDevices = r.data || []; }).catch(() => {}));
    }
    if (sc === "datacenter" && tb === "cpumodels") lazy.push(api("/cluster/cpu-models").then((r) => { state.cpuModels = r.data || []; }).catch(() => {}));
    if (sc === "datacenter" && tb === "metrics") lazy.push(api("/metrics/config").then((r) => { state.metricConfig = r.data || null; }).catch(() => {}));
    if (sc === "localnet") {
      lazy.push(api("/network").then((r) => { state.interfaces = r.data || []; state.netPendingDiff = r.pending_diff || ""; }).catch(() => {}));
      lazy.push(api("/sdn").then((r) => { state.sdn = r.data || []; }).catch(() => {}));
      lazy.push(api("/acls").then((r) => { state.acls = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "services") {
      lazy.push(api("/node/services").then((r) => { state.services = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/system-info").then((r) => { state.sysInfo = r.data || state.sysInfo; }).catch(() => {}));
    }
    if (sc === "node" && tb === "accesslog") lazy.push(api("/audit").then((r) => { state.auditLog = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "network") lazy.push(api("/network").then((r) => { state.interfaces = r.data || []; state.netPendingDiff = r.pending_diff || ""; }).catch(() => {}));
    if (sc === "node" && tb === "syslog") lazy.push(api("/node/syslog").then((r) => { state.syslog = r.data || []; }).catch(() => {}));
    if (sc === "node" && tb === "updates") {
      lazy.push(api("/node/updates").then((r) => { state.updates = r.data || []; state.upgrading = Boolean(r.upgrading); state.upgradeLog = r.log || []; }).catch(() => {}));
      lazy.push(api("/node/apt-repos").then((r) => { state.aptRepos = r.data || []; }).catch(() => {}));
      lazy.push(api("/node/apt-history").then((r) => { state.aptHistory = r.data || []; }).catch(() => {}));
    }
    if (sc === "node" && tb === "summary") lazy.push(api("/node/ksm").then((r) => { state.ksm = r.data || null; }).catch(() => {}));
    if (sc === "node" && tb === "pci") {
      lazy.push(api("/node/pci").then((r) => { state.pciDevices = r.data || []; }).catch(() => {}));
      lazy.push(api("/mappings").then((r) => { state.mappings = r.data || []; }).catch(() => {}));
    }
    if (sc === "vm" && tb === "hardware") {
      lazy.push(api("/cluster/cpu-models").then((r) => { state.cpuModels = r.data || []; }).catch(() => {}));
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
      if (["log", "osds", "rgw"].includes(state.cephSubTab)) {
        lazy.push(api("/ceph/diagnostics").then((r) => { state.cephDiag = r.data || null; }).catch(() => {}));
      }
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

function syncLoginRealmUi() {
  const realmVal = $("#login-realm")?.value || "pam";
  const isOidc = realmVal.startsWith("oidc:");
  state.loginOpenId = isOidc;
  const userRow = $("#login-user-row");
  const passRow = $("#login-pass-row");
  const saveWrap = $("#login-save-wrap");
  const userIn = $("#login-user");
  const passIn = $("#login-pass");
  if (userRow) userRow.hidden = isOidc;
  if (passRow) passRow.hidden = isOidc;
  if (saveWrap) saveWrap.hidden = isOidc;
  if (userIn) userIn.disabled = isOidc;
  if (passIn) passIn.disabled = isOidc;
  const submit = $("#login-submit-btn");
  if (submit && submit.getAttribute("aria-busy") !== "true") {
    submit.textContent = isOidc
      ? (state.uiLang === "id" ? "Login (pengalihan OpenID)" : "Login (OpenID redirect)")
      : "Login";
  }
}

function setLoginBusy(busy) {
  const submit = $("#login-submit-btn");
  if (submit) {
    submit.disabled = busy;
    submit.setAttribute("aria-busy", busy ? "true" : "false");
    submit.textContent = busy
      ? (state.uiLang === "id" ? "Mohon tunggu..." : "Please wait...")
      : (state.loginOpenId
          ? (state.uiLang === "id" ? "Login (pengalihan OpenID)" : "Login (OpenID redirect)")
          : "Login");
  }
}

function clearLoginInvalid() {
  ["#login-user", "#login-pass"].forEach((s) => $(s)?.removeAttribute("aria-invalid"));
}

function showLoginError(msg, markInvalid = false) {
  const errEl = $("#login-error");
  if (errEl) {
    const prefix = state.uiLang === "id" ? "Login gagal: " : "Login failed: ";
    const text = String(msg || "");
    errEl.textContent = text.toLowerCase().startsWith("login ") ? text : prefix + text;
    errEl.hidden = false;
  }
  if (markInvalid) {
    ["#login-user", "#login-pass"].forEach((s) => {
      const el = $(s);
      if (el && !el.disabled) el.setAttribute("aria-invalid", "true");
    });
  }
}

function syncTfaSubmitLabel() {
  const btn = $("#tfa-submit-btn");
  if (!btn || btn.getAttribute("aria-busy") === "true") return;
  const isId = state.uiLang === "id";
  btn.textContent = state.tfaActiveTab === "webauthn"
    ? (isId ? "Mulai tantangan WebAuthn" : "Start WebAuthn challenge")
    : (isId ? "Konfirmasi Faktor Kedua" : "Confirm Second Factor");
}

function selectTfaTab(tab, autoRun = false) {
  state.tfaActiveTab = tab;
  try { localStorage.setItem("cero-tfa-last-tab", tab); } catch {}
  ["webauthn", "totp", "recovery"].forEach((k) => {
    const btn = $(`#tfa-tab-${k}`);
    const panel = $(`#tfa-panel-${k}`);
    if (btn) btn.setAttribute("aria-selected", k === tab ? "true" : "false");
    if (panel) panel.hidden = k !== tab;
  });
  const errEl = $("#tfa-error");
  if (errEl) errEl.hidden = true;
  ["#tfa-totp-input", "#tfa-recovery-input"].forEach((s) => $(s)?.removeAttribute("aria-invalid"));
  syncTfaSubmitLabel();
  if (tab === "totp") $("#tfa-totp-input")?.focus();
  else if (tab === "recovery") $("#tfa-recovery-input")?.focus();
  else if (tab === "webauthn" && autoRun) runTfaWebauthn();
}

function closeTfaModal(refocusLogin = true) {
  state.tfaPending = null;
  const scr = $("#tfa-screen");
  if (scr) scr.hidden = true;
  const waWait = $("#tfa-wa-waiting");
  if (waWait) waWait.hidden = true;
  const errEl = $("#tfa-error");
  if (errEl) errEl.hidden = true;
  if ($("#tfa-totp-input")) $("#tfa-totp-input").value = "";
  if ($("#tfa-recovery-input")) $("#tfa-recovery-input").value = "";
  if (refocusLogin) $("#login-pass")?.focus();
}

async function finishTfaLogin(res) {
  const uname = res.username || state.tfaPending?.username || "root";
  if ($("#login-save-user")?.checked) localStorage.setItem("cero-saved-user", uname);
  else localStorage.removeItem("cero-saved-user");
  closeTfaModal(false);
  if ($("#login-pass")) $("#login-pass").value = "";
  bumpAuthEpoch();
  state.refreshing = false;
  state.authChecked = true;
  if (res.username) state.currentUser = res.username;
  if (res.role) state.currentRole = res.role;
  state.authed = true;
  renderAuth();
  await refreshAll();
  maybeEnterPopoutMode();
}

async function runTfaWebauthn() {
  const pending = state.tfaPending;
  const errEl = $("#tfa-error");
  const waWait = $("#tfa-wa-waiting");
  const submit = $("#tfa-submit-btn");
  if (!pending) return;
  if (!window.PublicKeyCredential || !navigator.credentials?.get) {
    if (errEl) {
      errEl.textContent = state.uiLang === "id"
        ? "WebAuthn memerlukan HTTPS (atau localhost) pada browser yang didukung."
        : "WebAuthn requires HTTPS (or localhost) in a supported browser.";
      errEl.hidden = false;
    }
    return;
  }
  try {
    if (errEl) errEl.hidden = true;
    if (waWait) waWait.hidden = false;
    if (submit) { submit.disabled = true; submit.setAttribute("aria-busy", "true"); }
    let opt = pending.webauthn;
    if (!opt || opt.used) {
      const start = await api("/auth/tfa/webauthn-start", "POST", { tfa_ticket: pending.tfa_ticket });
      opt = start.data;
    }
    pending.webauthn = { ...opt, used: true };
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: b64uToBytes(opt.challenge),
        rpId: opt.rpId,
        allowCredentials: (opt.allowCredentials || []).map((c) => ({ type: "public-key", id: b64uToBytes(c.id) })),
        timeout: opt.timeout || 60000,
      },
    });
    const res = await api("/auth/tfa", "POST", {
      tfa_ticket: pending.tfa_ticket,
      method: "webauthn",
      challenge: opt.challenge,
      id: bytesToB64u(assertion.rawId),
      clientDataJSON: bytesToB64u(assertion.response.clientDataJSON),
      authenticatorData: bytesToB64u(assertion.response.authenticatorData),
      signature: bytesToB64u(assertion.response.signature),
    });
    await finishTfaLogin(res);
  } catch (err) {
    if (errEl) { errEl.textContent = err.message || "WebAuthn verification failed."; errEl.hidden = false; }
  } finally {
    if (waWait) waWait.hidden = true;
    if (submit) { submit.disabled = false; submit.setAttribute("aria-busy", "false"); syncTfaSubmitLabel(); }
  }
}

function openTfaModal(res) {
  const ch = res.challenge || {};
  const hasWa = Boolean(ch.webauthn);
  const hasTotp = Boolean(ch.totp);
  const recCount = typeof ch.recovery === "number" ? ch.recovery : null;
  const hasRec = recCount !== null && recCount > 0;
  state.tfaPending = { tfa_ticket: res.tfa_ticket, username: res.username, webauthn: ch.webauthn || null, hasWa, hasTotp, hasRec };
  if ($("#tfa-tab-webauthn")) $("#tfa-tab-webauthn").disabled = !hasWa;
  if ($("#tfa-tab-totp")) $("#tfa-tab-totp").disabled = !hasTotp;
  if ($("#tfa-tab-recovery")) $("#tfa-tab-recovery").disabled = !hasRec;
  const recInfo = $("#tfa-recovery-info");
  if (recInfo) {
    if (recCount !== null && recCount <= 3) {
      recInfo.textContent = state.uiLang === "id"
        ? `Tersisa ${recCount} kunci pemulihan. Buat ulang setelah login.`
        : `${recCount} recovery key(s) remaining. Generate a new set after login.`;
      recInfo.hidden = false;
    } else {
      recInfo.hidden = true;
    }
  }
  const scr = $("#tfa-screen");
  if (scr) scr.hidden = false;
  const savedTab = (() => { try { return localStorage.getItem("cero-tfa-last-tab") || ""; } catch { return ""; } })();
  const avail = { webauthn: hasWa, totp: hasTotp, recovery: hasRec };
  const initial = avail[savedTab] ? savedTab : (hasWa ? "webauthn" : (hasTotp ? "totp" : "recovery"));
  selectTfaTab(initial, true);
}

function renderAuth() {
  const showLogin = state.authChecked && !state.authed;
  const loginScreen = $("#login-screen");
  const wasHidden = loginScreen?.hidden !== false;
  if (loginScreen) loginScreen.hidden = !showLogin;
  const shell = $("#app-shell");
  if (shell) {
    shell.hidden = false;
    shell.inert = !state.authed;
  }
  document.body.classList.toggle("auth-locked", showLogin);
  if (showLogin && wasHidden) {
    syncLoginRealmUi();
    requestAnimationFrame(() => {
      if (loginScreen && !loginScreen.contains(document.activeElement)) {
        const userEl = $("#login-user");
        const passEl = $("#login-pass");
        if (state.loginOpenId) $("#login-realm")?.focus();
        else if (userEl?.value.trim()) passEl?.focus();
        else userEl?.focus();
      }
    });
  }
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
  else if (state.scopeType === "node" || state.scopeType === "localnet") res = renderNodeView(t, host, toolbar);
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
  enhanceDataTables(mainEl);
  applyDomI18n(document.querySelector(".pve-context-pane") || document);
  applyDomI18n(mainEl);
  applyDomI18n(toolbar);
  const dock = $("#pve-tasks-dock");
  if (dock) applyDomI18n(dock);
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
  $("#login-realm")?.addEventListener("change", syncLoginRealmUi);
  $("#login-lang")?.addEventListener("change", (e) => applyUiLang(e.target.value));
  ["#login-user", "#login-pass"].forEach((s) => {
    $(s)?.addEventListener("input", clearLoginInvalid);
  });
  ["#tfa-totp-input", "#tfa-recovery-input"].forEach((s) => {
    $(s)?.addEventListener("input", () => $(s)?.removeAttribute("aria-invalid"));
  });
  ["webauthn", "totp", "recovery"].forEach((k) => {
    $(`#tfa-tab-${k}`)?.addEventListener("click", () => {
      if (!$(`#tfa-tab-${k}`)?.disabled) selectTfaTab(k, false);
    });
  });
  $("#tfa-cancel-btn")?.addEventListener("click", () => closeTfaModal(true));
  $("#tfa-screen")?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeTfaModal(true); return; }
    if (e.key !== "Tab") return;
    const modal = $("#tfa-modal");
    if (!modal) return;
    const items = [...modal.querySelectorAll('button, input, select')]
      .filter((el) => !el.disabled && !el.closest("[hidden]") && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  });
  $("#tfa-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.tfaPending) return;
    if (state.tfaActiveTab === "webauthn") {
      await runTfaWebauthn();
      return;
    }
    const inputEl = state.tfaActiveTab === "totp" ? $("#tfa-totp-input") : $("#tfa-recovery-input");
    const code = (inputEl?.value || "").trim();
    const errEl = $("#tfa-error");
    if (!code) {
      if (errEl) { errEl.textContent = state.uiLang === "id" ? "Kode verifikasi wajib diisi." : "Verification code is required."; errEl.hidden = false; }
      inputEl?.setAttribute("aria-invalid", "true");
      inputEl?.focus();
      return;
    }
    const submit = $("#tfa-submit-btn");
    if (errEl) errEl.hidden = true;
    if (submit) { submit.disabled = true; submit.setAttribute("aria-busy", "true"); submit.textContent = state.uiLang === "id" ? "Mohon tunggu..." : "Please wait..."; }
    try {
      const res = await api("/auth/tfa", "POST", {
        tfa_ticket: state.tfaPending.tfa_ticket,
        method: state.tfaActiveTab,
        code,
      });
      await finishTfaLogin(res);
    } catch (err) {
      if (errEl) { errEl.textContent = err.message || "Invalid verification code."; errEl.hidden = false; }
      inputEl?.setAttribute("aria-invalid", "true");
      inputEl?.focus();
    } finally {
      if (submit) { submit.disabled = false; submit.setAttribute("aria-busy", "false"); syncTfaSubmitLabel(); }
    }
  });
  $("#login-user")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !$("#login-pass")?.value) {
      e.preventDefault();
      $("#login-pass")?.focus();
    }
  });
  $("#login-screen")?.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const form = $("#login-form");
    if (!form) return;
    const items = [...form.querySelectorAll('input, select, button, a[href]')]
      .filter((el) => !el.disabled && !el.closest("[hidden]") && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !form.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !form.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const realmVal = String(fd.get("realm") || "pam");
    if (realmVal.startsWith("oidc:")) {
      const oidcRealm = realmVal.slice(5);
      setLoginBusy(true);
      window.location.href = `/api/v1/auth/oidc/start?realm=${encodeURIComponent(oidcRealm)}`;
      return;
    }
    $("#login-error").hidden = true;
    clearLoginInvalid();
    const uname = String(fd.get("username") || "root").trim();
    setLoginBusy(true);
    try {
      const loginRes = await api("/auth/login", "POST", {
        username: uname,
        password: String(fd.get("password")),
        realm: realmVal,
      });
      if (loginRes.tfa_required && loginRes.tfa_ticket) {
        openTfaModal(loginRes);
        return;
      }
      if ($("#login-save-user")?.checked) localStorage.setItem("cero-saved-user", uname);
      else localStorage.removeItem("cero-saved-user");
      $("#login-pass").value = "";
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
      showLoginError(err.message, true);
    } finally {
      setLoginBusy(false);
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
    const inTypingCtx = ["INPUT", "TEXTAREA", "SELECT"].includes(e.target?.tagName || "") || Boolean(e.target?.closest?.("[contenteditable], .xterm"));
    if (!inTypingCtx && !e.ctrlKey && !e.metaKey && !e.altKey && !document.querySelector("dialog[open]")) {
      if (e.key === "?") {
        e.preventDefault();
        if ($("#hm-title")) $("#hm-title").textContent = state.uiLang === "id" ? "Bantuan Cero VE" : "Cero VE Help";
        if ($("#hm-body")) $("#hm-body").innerHTML = renderHelpContent(state.scopeType, state.tab);
        $("#help-modal")?.showModal();
        return;
      }
      if (e.key === "f") {
        const flt = $("#main-content")?.querySelector("[data-table-filter], #dc-search-input, #task-filter-query, #pbs-ns-filter");
        if (flt) {
          e.preventDefault();
          flt.focus();
          flt.select?.();
          return;
        }
      }
      if (e.key === "r") {
        e.preventDefault();
        refreshAll();
        flash(state.uiLang === "id" ? "Memuat ulang..." : "Refreshing...");
        return;
      }
      if (e.key === "j" || e.key === "k") {
        const rows = [...($("#main-content")?.querySelectorAll("tbody tr") || [])].filter((tr) => !tr.hidden && !(tr.children.length === 1 && tr.children[0].colSpan > 1));
        if (rows.length) {
          e.preventDefault();
          const curIdx = rows.findIndex((tr) => tr.classList.contains("kb-row-focus"));
          const nextIdx = e.key === "j" ? Math.min(rows.length - 1, curIdx + 1) : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
          rows.forEach((tr) => tr.classList.remove("kb-row-focus"));
          rows[nextIdx].classList.add("kb-row-focus");
          rows[nextIdx].setAttribute("tabindex", "0");
          rows[nextIdx].focus();
          return;
        }
      }
    }
    if ((e.key === "Enter" || e.key === " ") && e.target?.matches?.("th.sortable-th[data-sort-tbody], th.sortable-th[data-sort-table]")) {
      e.preventDefault();
      e.target.click();
      return;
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
      const taskTr = e.target.closest("tr[data-task-view]");
      if (taskTr && !e.target.closest("button,a,input,select,textarea")) {
        e.preventDefault();
        openTaskViewer(taskTr.dataset.taskView, taskTr.dataset.taskNode || "");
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

  const {
    openCreateVmModal, openCreateCtModal, renderTplCatalog,
    loadVmWizardNodeResources, loadCtWizardNodeResources, renderCtTemplateSelect, closeTree,
  } = bindWizards({ refreshAll, renderMain });
  const evCtx = { refreshAll, renderMain, renderAll, openTaskViewer, openCreateVmModal, openCreateCtModal, renderTplCatalog };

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
    if (e.target.dataset?.tableFilter) {
      const fid = e.target.dataset.tableFilter;
      state.tableFilters[fid] = e.target.value;
      const tbody = document.getElementById(fid);
      const q = e.target.value.trim().toLowerCase();
      if (tbody) {
        tbody.querySelectorAll("tr").forEach((tr) => {
          if (tr.children.length === 1 && tr.children[0].colSpan > 1) return;
          tr.hidden = Boolean(q) && !tr.textContent.toLowerCase().includes(q);
        });
      }
      return;
    }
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
    if (e.target.id === "pbs-ns-filter") {
      state.pbsFilterNs = e.target.value;
      const pos = e.target.selectionStart ?? e.target.value.length;
      renderMain();
      const inp = $("#pbs-ns-filter");
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    }
  });

  document.addEventListener("click", async (e) => {
    const ctxMenu = $("#tree-ctx-menu");
    if (ctxMenu && !ctxMenu.hidden) ctxMenu.hidden = true;
    const searchPop = $("#global-search-popover");
    if (searchPop && !searchPop.hidden && !e.target.closest(".pve-search")) {
      searchPop.hidden = true;
    }

    if (e.target.id === "open-help-btn") {
      if ($("#hm-title")) $("#hm-title").textContent = state.uiLang === "id" ? "Bantuan Cero VE" : "Cero VE Help";
      if ($("#hm-body")) $("#hm-body").innerHTML = renderHelpContent(state.scopeType, state.tab);
      $("#help-modal")?.showModal();
      return;
    }
    if (e.target.id === "open-settings-btn") {
      const modal = $("#user-settings-modal");
      if ($("#usm-theme")) $("#usm-theme").value = document.documentElement.getAttribute("data-theme") || "light";
      if ($("#usm-console")) $("#usm-console").value = state.prefConsole || "novnc";
      if ($("#usm-lang")) $("#usm-lang").value = state.uiLang || "en";
      modal?.showModal();
      return;
    }
    if (e.target.id === "usm-save-btn") {
      const th = $("#usm-theme")?.value || "light";
      const pcon = $("#usm-console")?.value || "novnc";
      const lang = $("#usm-lang")?.value || "en";
      document.documentElement.setAttribute("data-theme", th);
      try { localStorage.setItem("cero-native-theme", th); localStorage.setItem("cero-pref-console", pcon); } catch {}
      state.prefConsole = pcon;
      if ($("#toggle-theme-btn")) $("#toggle-theme-btn").textContent = th === "dark" ? "Light" : "Dark";
      applyUiLang(lang);
      $("#user-settings-modal")?.close();
      renderAll();
      flash("Settings saved.");
      return;
    }
    if (e.target.id === "usm-reset-layout-btn") {
      ["cero-w-tree", "cero-w-ctx", "cero-h-dock", "cero-dock-collapsed", "cero-tree-collapsed", "cero-ctx-expanded", "cero-hidden-cols", "cero-col-widths"].forEach((k) => {
        try { localStorage.removeItem(k); } catch {}
      });
      state.collapsedNodes = {};
      state.expandedCtxGroups = {};
      state.hiddenCols = {};
      state.colWidths = {};
      state.tableFilters = {};
      state.dockCollapsed = false;
      $("#app-shell")?.classList.remove("dock-collapsed");
      $("#app-shell")?.style.removeProperty("--tree-w");
      $("#app-shell")?.style.removeProperty("--ctx-w");
      $("#app-shell")?.style.removeProperty("--dock-h");
      $("#user-settings-modal")?.close();
      renderTree();
      renderContextNav();
      flash("Layout preferences reset.");
      return;
    }
    const sortTbodyTh = e.target.closest("[data-sort-tbody]");
    if (sortTbodyTh) {
      const tbody = document.getElementById(sortTbodyTh.dataset.sortTbody);
      const col = Number(sortTbodyTh.dataset.sortColIdx || 0);
      if (tbody) {
        const asc = sortTbodyTh.dataset.sortDir !== "asc";
        sortTbodyTh.closest("tr")?.querySelectorAll("th[data-sort-tbody]").forEach((h) => {
          h.setAttribute("aria-sort", h === sortTbodyTh ? (asc ? "ascending" : "descending") : "none");
          if (h !== sortTbodyTh) delete h.dataset.sortDir;
        });
        sortTbodyTh.dataset.sortDir = asc ? "asc" : "desc";
        const rows = [...tbody.querySelectorAll("tr")];
        rows.sort((a, b) => {
          const av = (a.children[col]?.textContent || "").trim();
          const bv = (b.children[col]?.textContent || "").trim();
          const an = parseFloat(av);
          const bn = parseFloat(bv);
          const cmp = (!Number.isNaN(an) && !Number.isNaN(bn) && /^[\d.]/.test(av) && /^[\d.]/.test(bv))
            ? an - bn
            : av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
          return asc ? cmp : -cmp;
        });
        rows.forEach((r) => tbody.appendChild(r));
      }
      return;
    }
    const qmBtn = e.target.closest("[data-quick-modal]");
    if (qmBtn) {
      const key = qmBtn.dataset.quickModal;
      const tpl = document.querySelector(`template[data-modal-tpl="${key}"]`);
      if (tpl) openQuickFormModal(qmBtn.dataset.modalTitle || "Add", tpl.innerHTML);
      return;
    }
    const updSub = e.target.closest("[data-updates-sub]");
    if (updSub) {
      state.updatesSubTab = updSub.dataset.updatesSub || "packages";
      renderMain();
      return;
    }
    const lnSub = e.target.closest("[data-localnet-sub]");
    if (lnSub) {
      state.localnetSubTab = lnSub.dataset.localnetSub || "content";
      renderMain();
      return;
    }
    const chgBtn = e.target.closest("[data-apt-changelog]");
    if (chgBtn) {
      const pkg = chgBtn.dataset.aptChangelog;
      try {
        const r = await api(`/node/apt-changelog?pkg=${encodeURIComponent(pkg)}`);
        if ($("#cp-title")) $("#cp-title").textContent = `Changelog: ${pkg}`;
        if ($("#cp-body")) $("#cp-body").textContent = r.data || "No changelog lines.";
        $("#config-preview-modal")?.showModal();
      } catch (err) { flash(err.message, true); }
      return;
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
    const drawerBtn = e.target.closest("[data-toggle-drawer]");
    if (drawerBtn) {
      const name = drawerBtn.dataset.toggleDrawer;
      state.editingCtMpIdx = null;
      state.editingCtNicIdx = null;
      state.openDrawer = state.openDrawer === name ? "" : name;
      renderMain();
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
    const histRange = e.target.closest("[data-hist-range]");
    if (histRange) {
      state.historyRange = histRange.dataset.histRange;
      await refreshAll(); return;
    }
    if (await handleDcClick(e, evCtx)) return;
    if (await handleNodeClick(e, evCtx)) return;
    if (await handleGuestClick(e, evCtx)) return;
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


  // Interactive SVG chart hover tooltip
  const tooltip = $("#chart-tooltip");
  $("#main-content")?.addEventListener("pointermove", (e) => {
    const svg = e.target.closest?.("svg.perf-svg");
    if (!svg || !tooltip) {
      if (tooltip) tooltip.hidden = true;
      return;
    }
    let vals = [];
    try { vals = JSON.parse(svg.dataset.chartVals || "[]"); } catch {}
    if (!vals.length) return;
    const rect = svg.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.round(frac * (vals.length - 1));
    const v = vals[idx];
    const maxVal = Number(svg.dataset.chartMax || 100) || 100;
    const x = vals.length > 1 ? (idx / (vals.length - 1)) * 280 : 140;
    const y = 76 - Math.min(1, Math.max(0, v / maxVal)) * 66 - 5;
    const cross = svg.querySelector(".chart-cross");
    const dot = svg.querySelector(".chart-dot");
    if (cross) { cross.setAttribute("x1", x.toFixed(1)); cross.setAttribute("x2", x.toFixed(1)); cross.hidden = false; }
    if (dot) { dot.setAttribute("cx", x.toFixed(1)); dot.setAttribute("cy", y.toFixed(1)); dot.hidden = false; }
    const ago = vals.length - 1 - idx;
    tooltip.textContent = `${svg.dataset.chartTitle}: ${v}${svg.dataset.chartUnit} (${ago === 0 ? "latest" : `-${ago} sample${ago > 1 ? "s" : ""}`})`;
    tooltip.style.left = `${Math.min(window.innerWidth - 220, e.clientX + 12)}px`;
    tooltip.style.top = `${Math.max(8, e.clientY - 30)}px`;
    tooltip.hidden = false;
  });
  $("#main-content")?.addEventListener("pointerleave", () => {
    if (tooltip) tooltip.hidden = true;
    document.querySelectorAll("svg.perf-svg .chart-cross, svg.perf-svg .chart-dot").forEach((el) => { el.hidden = true; });
  });

  document.addEventListener("submit", async (e) => {
    const formId = e.target?.getAttribute?.("id") || "";
    const inQuickModal = Boolean(e.target?.closest?.("#quick-form-modal"));
    const prevErr = state.error;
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
    const handled = (await handleDcSubmit(e, formId, evCtx))
      || (await handleNodeSubmit(e, formId, evCtx))
      || (await handleGuestSubmit(e, formId, evCtx));
    if (handled && inQuickModal && (!state.error || state.error === prevErr)) {
      $("#quick-form-modal")?.close();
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
    if (e.target.id === "fw-vnet-select") {
      state.fwVnet = e.target.value;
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
  $("#clm-storage")?.addEventListener("change", updateCloneSpaceWarn);
  $("#clm-linked")?.addEventListener("change", updateCloneSpaceWarn);
  $("#mgm-target")?.addEventListener("change", updateMigrateSpaceWarn);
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
      const pamTxt = state.uiLang === "id" ? "Autentikasi standar Linux PAM" : "Linux PAM standard authentication";
      sel.innerHTML = `<option value="pam">${pamTxt}</option>` + realms.map((r) => `<option value="${r.kind === "oidc" ? `oidc:${esc(r.name)}` : esc(r.name)}">${esc(r.name)} (${esc((r.kind || "").toUpperCase())})</option>`).join("");
      syncLoginRealmUi();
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
