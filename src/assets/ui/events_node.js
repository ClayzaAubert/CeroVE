import { $, api, esc, flash, pct, state, storageQS, uiAlert, uiConfirm, uiConfirmId, uiPrompt } from "./core.js";
import { connectShell } from "./console.js";
import { renderContextNav } from "./tree.js";

export async function handleNodeClick(e, ctx) {
  const { refreshAll, renderMain, renderAll, openTaskViewer, openCreateVmModal, openCreateCtModal, renderTplCatalog } = ctx;
  const aptPre = e.target.closest("[data-apt-preset]");
    if (aptPre) {
      try {
        await api("/node/apt-repos/preset", "POST", { preset: aptPre.dataset.aptPreset });
        flash(`Enabled DEB822 preset '${aptPre.dataset.aptPreset}'. Click Refresh (apt-get update).`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const cephSub = e.target.closest("[data-ceph-sub]");
    if (cephSub) {
      state.cephSubTab = cephSub.dataset.cephSub || "status";
      if (["log", "osds", "rgw"].includes(state.cephSubTab) && !state.cephDiag) {
        api("/ceph/diagnostics").then((r) => { state.cephDiag = r.data || null; renderMain(); }).catch(() => {});
      }
      renderMain();
      return true;
    }
    if (e.target.id === "ceph-diag-refresh-btn") {
      try {
        const r = await api("/ceph/diagnostics");
        state.cephDiag = r.data || null;
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "ceph-diag-btn") {
      try {
        const r = await api("/ceph/diagnostics");
        const d = r.data || {};
        if ($("#cp-title")) $("#cp-title").textContent = "Ceph CRUSH Tree & Logs";
        if ($("#cp-body")) {
          $("#cp-body").textContent = d.installed
            ? `=== ceph osd tree ===\n${d.crush || "(empty)"}\n\n=== ceph log last 30 ===\n${d.logs || "(empty)"}`
            : (d.message || "Ceph CLI not installed on host.");
        }
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "ceph-join-btn") {
      try {
        const r = await api("/ceph/join", "POST");
        flash(r.message || "Synced Ceph cluster config.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const cephOsdAct = e.target.closest("[data-ceph-osd-act]");
    if (cephOsdAct) {
      const [id, act] = cephOsdAct.dataset.cephOsdAct.split("|");
      const body = {};
      if (act === "reweight") {
        const w = await uiPrompt("Reweight Ceph OSD", `New CRUSH weight for osd.${id} (0.0 - 100.0):`, "1.0");
        if (w === null) return true;
        body.weight = Number(w);
      } else if (act === "destroy") {
        if (!(await uiConfirm("Destroy Ceph OSD", `Purge osd.${id} permanently?`))) return true;
      }
      try {
        const r = await api(`/ceph/osds/${encodeURIComponent(id)}/${encodeURIComponent(act)}`, "POST", body);
        flash(r.message || `OSD ${id} ${act} completed.`);
        await refreshAll();
      } catch (err) { await uiAlert("Ceph OSD Action Failed", err.message); }
      return true;
    }
    const cephPoolEdit = e.target.closest("[data-ceph-pool-edit]");
    if (cephPoolEdit) {
      const pname = cephPoolEdit.dataset.cephPoolEdit;
      const spec = await uiPrompt("Edit Ceph Pool", `Set size,min_size,pg_num for '${pname}' (blank to skip):`, "3,2,32");
      if (spec === null) return true;
      const [sz, msz, pg] = spec.split(",").map((x) => x.trim());
      const body = {};
      if (sz) body.size = Number(sz);
      if (msz) body.min_size = Number(msz);
      if (pg) body.pg_num = Number(pg);
      try {
        const r = await api(`/ceph/pools/${encodeURIComponent(pname)}`, "PUT", body);
        flash(r.message || `Updated pool '${pname}'.`);
        await refreshAll();
      } catch (err) { await uiAlert("Update Ceph Pool Failed", err.message); }
      return true;
    }
    const cephPoolDel = e.target.closest("[data-ceph-pool-del]");
    if (cephPoolDel && (await uiConfirm("Delete Ceph Pool", `Permanently delete Ceph pool '${cephPoolDel.dataset.cephPoolDel}'?`))) {
      try {
        const r = await api(`/ceph/pools/${encodeURIComponent(cephPoolDel.dataset.cephPoolDel)}`, "DELETE");
        flash(r.message || "Ceph pool deleted.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "revert-net-btn") {
      try { await api("/network/revert", "POST"); flash("Reverted staged /etc/network/interfaces.new changes."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "shell-connect-btn") { connectShell(state.shellTarget); return true; }
    if (e.target.id === "node-quick-shell" || e.target.closest("[data-node-shell]")) {
      state.scopeType = "node";
      state.scopeId = state.telemetry?.hostname || "cerove";
      state.tab = "shell";
      renderAll();
      connectShell("host");
      return true;
    }
    const nodePwr = e.target.closest("[data-node-power]");
    if (nodePwr && (await uiConfirm("Host Power Action", `Are you sure you want to ${nodePwr.dataset.nodePower} host '${state.telemetry?.hostname || "cerove"}'?`))) {
      try { await api(`/node/power/${nodePwr.dataset.nodePower}`, "POST"); flash(`Host ${nodePwr.dataset.nodePower} initiated.`); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const dSub = e.target.closest("[data-disk-sub]");
    if (dSub) {
      state.diskSubTab = dSub.dataset.diskSub;
      renderContextNav();
      renderMain();
      return true;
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
      return true;
    }
    if (e.target.id === "dd-sleep-now-btn" && state.activeDiskDevice) {
      try { const r = await api("/disks/sleep", "POST", { device: state.activeDiskDevice }); flash(r.message || "Drive put to sleep."); $("#disk-detail-modal").close(); }
      catch (err) { await uiAlert("Sleep Error", err.message); }
      return true;
    }
    const dMount = e.target.closest("[data-disk-mount]");
    if (dMount) {
      const [dev, defLabel] = dMount.dataset.diskMount.split("|");
      const label = await uiPrompt("Import & Mount Disk", `Mount ${dev} without erasing data. Enter Storage Pool label:`, defLabel || "nas-disk");
      if (!label) return true;
      try { await api("/disks/mount", "POST", { device: dev, label, register_pool: true }); flash(`Mounted ${dev} as Storage Pool '${label}'.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const dFmt = e.target.closest("[data-disk-fmt]");
    if (dFmt) {
      const dev = dFmt.dataset.diskFmt;
      const fs = await uiPrompt("Format Disk", `WARNING: ERASES ALL DATA on ${dev}! Enter filesystem (btrfs, ext4, or xfs):`, "btrfs");
      if (!fs) return true;
      try { const r = await api("/disks/format", "POST", { device: dev, fstype: fs }); flash(r.message || "Disk formatted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const dWipe = e.target.closest("[data-disk-wipe]");
    if (dWipe && (await uiConfirmId(`WARNING: Wipe all partition/filesystem signatures on ${dWipe.dataset.diskWipe}?`, dWipe.dataset.diskWipe, "Wipe Disk", "Wipe"))) {
      try { const r = await api("/disks/wipe", "POST", { device: dWipe.dataset.diskWipe }); flash(r.message || "Disk wiped."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const dGpt = e.target.closest("[data-disk-gpt]");
    if (dGpt && (await uiConfirmId(`Initialize fresh GPT partition table on ${dGpt.dataset.diskGpt}? Existing data will be erased.`, dGpt.dataset.diskGpt, "Initialize GPT", "Initialize"))) {
      try { const r = await api("/disks/init-gpt", "POST", { device: dGpt.dataset.diskGpt }); flash(r.message || "GPT initialized."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "scan-raid-btn") {
      try { const r = await api("/raid/scan", "POST"); flash(r.message || "RAID scan completed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "smb-install-btn" && (await uiConfirm("Install Samba", "Install Samba NAS Server via apt-get?"))) {
      flash("Installing Samba...");
      try { await api("/smb/install", "POST"); flash("Samba installed and active."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const smbDel = e.target.closest("[data-smb-del]");
    if (smbDel && (await uiConfirm("Remove SMB Share", `Remove SMB share '${smbDel.dataset.smbDel}'?`))) {
      try { await api(`/smb/shares/${encodeURIComponent(smbDel.dataset.smbDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const smbUDel = e.target.closest("[data-smb-user-del]");
    if (smbUDel && (await uiConfirm("Remove SMB User", `Remove SMB user '${smbUDel.dataset.smbUserDel}'?`))) {
      try { await api(`/smb/users/${encodeURIComponent(smbUDel.dataset.smbUserDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const qSmb = e.target.closest("[data-quick-smb]");
    if (qSmb) {
      const [name, path] = qSmb.dataset.quickSmb.split("|");
      try { await api("/smb/shares", "POST", { name, path, guest_ok: true, read_only: false }); flash(`Shared '${name}' via SMB (${path}).`); state.tab = "smb"; await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const isoDel = e.target.closest("[data-iso-del]");
    if (isoDel && (await uiConfirm("Delete ISO", `Delete ${isoDel.dataset.isoDel}?`))) {
      try { await api(`/storage/isos/${encodeURIComponent(isoDel.dataset.isoDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const volDel = e.target.closest("[data-vol-del]");
    if (volDel && (await uiConfirm("Delete Volume", `Delete unattached volume '${volDel.dataset.volDel}'?`))) {
      const qs = volDel.dataset.storage ? `?storage=${encodeURIComponent(volDel.dataset.storage)}` : storageQS();
      try { await api(`/storage/volumes/${encodeURIComponent(volDel.dataset.volDel)}${qs}`, "DELETE"); flash("Volume removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const snipDel = e.target.closest("[data-snippet-del]");
    if (snipDel && (await uiConfirm("Delete Snippet", `Delete snippet '${snipDel.dataset.snippetDel}'?`))) {
      const qs = snipDel.dataset.storage ? `?storage=${encodeURIComponent(snipDel.dataset.storage)}` : storageQS();
      try { await api(`/storage/snippets/${encodeURIComponent(snipDel.dataset.snippetDel)}${qs}`, "DELETE"); flash("Snippet removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "apply-net-btn") {
      try { await api("/network/apply", "POST"); flash("Network configuration applied (ifreload -a)."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const svcAct = e.target.closest("[data-svc-act]");
    if (svcAct) {
      try { await api(`/node/services/${encodeURIComponent(svcAct.dataset.svcName)}/${svcAct.dataset.svcAct}`, "POST"); flash(`Service ${svcAct.dataset.svcName}: ${svcAct.dataset.svcAct}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "refresh-syslog-btn") {
      const r = await api("/node/syslog").catch(() => ({ data: [] }));
      state.syslog = r.data || [];
      renderMain();
      return true;
    }
    if (e.target.id === "refresh-apt-btn") {
      flash("Running apt-get update...");
      try { const r = await api("/node/updates/refresh", "POST"); flash(`APT refreshed: ${r.upgradable || 0} upgradable.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "upgrade-apt-btn" && (await uiConfirm("Upgrade Debian Packages", "Upgrade all Debian packages now?"))) {
      flash("Upgrading packages (apt-get upgrade -y)...");
      try { const r = await api("/node/updates/upgrade", "POST"); flash(r.message || "Packages upgraded."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "ceph-install-btn" && (await uiConfirm("Install Ceph", "Install Ceph packages via apt-get?"))) {
      flash("Installing Ceph...");
      try { await api("/ceph/install", "POST"); flash("Ceph installed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const tplRow = e.target.closest("[data-tpl-select]");
    if (tplRow) {
      state.selectedTplId = tplRow.dataset.tplSelect;
      renderTplCatalog();
      return true;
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
      return true;
    }
    const localTplDel = e.target.closest("[data-local-tpl-del]");
    if (localTplDel && (await uiConfirm("Delete Template", `Delete template ${localTplDel.dataset.localTplDel}?`))) {
      try { await api(`/storage/lxc-templates/${encodeURIComponent(localTplDel.dataset.localTplDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const netEdit = e.target.closest("[data-net-edit]");
    if (netEdit) {
      const n = state.interfaces.find((x) => x.name === netEdit.dataset.netEdit);
      if (n) { state.editingNet = n; state.openDrawer = state.openDrawer === "edit-net" ? "" : "edit-net"; renderMain(); }
      return true;
    }
    const repoTog = e.target.closest("[data-repo-toggle]");
    if (repoTog) {
      const [idxStr, file, enStr] = repoTog.dataset.repoToggle.split("|");
      try {
        await api("/node/apt-repos/toggle", "POST", { index: Number(idxStr), file, enabled: enStr === "1" });
        flash(`APT repository ${enStr === "1" ? "enabled" : "disabled"}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const netDel = e.target.closest("[data-net-del]");
    if (netDel && (await uiConfirm("Remove Network Interface", `Remove interface '${netDel.dataset.netDel}' from /etc/network/interfaces?`))) {
      try { await api(`/network/${encodeURIComponent(netDel.dataset.netDel)}`, "DELETE"); flash(`Removed ${netDel.dataset.netDel}. Click Apply Configuration to reload.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "toggle-ksm-btn") {
      try {
        const next = !(state.ksm?.run);
        await api("/node/ksm", "POST", { enabled: next });
        flash(`KSM memory deduplication ${next ? "enabled" : "disabled"}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "ceph-boot-btn" && (await uiConfirm("Bootstrap Ceph", "Bootstrap Ceph MON + MGR on this node?"))) {
      const net = (await uiPrompt("Ceph Network", "Ceph public network CIDR (leave blank to auto-detect):", "")) || "";
      flash("Bootstrapping Ceph MON + MGR...");
      try { const r = await api("/ceph/bootstrap", "POST", { public_network: net }); flash(r.message || "Ceph bootstrapped."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
  return false;
}

export async function handleNodeSubmit(e, formId, ctx) {
  const { refreshAll, renderMain, renderAll } = ctx;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "ceph-fs-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/fs", "POST", { name: String(fd.get("name")) });
        e.target.reset(); flash(r.message || "CephFS created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "ceph-osd-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/ceph/osd", "POST", { device: String(fd.get("device")) });
        e.target.reset(); flash("Ceph OSD created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "raid-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devs = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!(await uiConfirm("Create RAID Array", `WARNING: Creating RAID will erase ${devs.join(", ")}. Continue?`))) return true;
      try {
        const r = await api("/raid/create", "POST", { name: String(fd.get("name")), engine: String(fd.get("engine")), level: String(fd.get("level")), devices: devs });
        state.openDrawer = ""; flash(r.message || "RAID array created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (e.target.classList?.contains("sriov-form")) {
      e.preventDefault();
      const bdf = e.target.dataset.sriovBdf;
      const numvfs = Number(new FormData(e.target).get("numvfs") || 0);
      try {
        const r = await api("/node/sriov", "POST", { bdf, numvfs });
        flash(r.message || `Updated SR-IOV on ${bdf}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (formId === "peer-proxy-form") {
      e.preventDefault();
      const form = e.target;
      const node = form.dataset.peerNode;
      const method = form.dataset.peerMethod || "POST";
      const path = form.dataset.peerPath;
      const fd = new FormData(form);
      const body = {};
      const numKeys = new Set(["cores", "memory_mb", "memory_max_mb", "swap_max_mb", "startup_order"]);
      const boolKeys = new Set(["onboot", "protection", "autostart"]);
      for (const [k, v] of fd.entries()) {
        if (boolKeys.has(k)) continue;
        const s = String(v).trim();
        if (path === "/api/v1/node/system-info" && s === "") continue;
        body[k] = numKeys.has(k) ? Number(s || 0) : s;
      }
      form.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        if (cb.name) body[cb.name] = cb.checked;
      });
      try {
        await api("/cluster/proxy", "POST", { node, method, path, body });
        $("#quick-form-modal")?.close();
        flash(`Saved change on peer '${node}'.`);
        await refreshAll();
      } catch (err) { await uiAlert(err.message || "Peer update failed.", "Peer Update Failed"); }
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "download-iso-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading ISO...");
      try {
        await api(`/storage/isos/download${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
        e.target.reset(); flash("ISO downloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "download-tpl-url-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Downloading CT template from URL...");
      try {
        await api(`/storage/lxc-templates/download-url${storageQS()}`, "POST", { url: String(fd.get("url")), filename: String(fd.get("filename")) });
        e.target.reset(); state.openDrawer = ""; flash("CT template downloaded."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "upload-bak-form") {
      e.preventDefault();
      const file = e.target.querySelector("#bak-file")?.files?.[0];
      if (!file) return true;
      runXhrUpload(`/api/v1/backups/upload${storageQS()}`, file, "Backup", e.target, {
        barWrap: $("#bak-upload-bar-wrap"), barFill: $("#bak-upload-bar-fill"), barPct: $("#bak-upload-bar-pct"), btn: $("#upload-bak-btn"), clearDrawer: true,
      });
      return true;
      return true;
    }
    if (formId === "upload-tpl-form") {
      e.preventDefault();
      const file = e.target.querySelector("#tpl-file")?.files?.[0];
      if (!file) return true;
      runXhrUpload(`/api/v1/storage/lxc-templates/upload${storageQS()}`, file, "Template", e.target, {
        barWrap: $("#tpl-upload-bar-wrap"), barFill: $("#tpl-upload-bar-fill"), barPct: $("#tpl-upload-bar-pct"), btn: $("#upload-tpl-btn"), clearDrawer: true,
      });
      return true;
      return true;
    }
    if (formId === "upload-iso-form") {
      e.preventDefault();
      const file = e.target.querySelector("#iso-file")?.files?.[0];
      if (!file) return true;
      runXhrUpload(`/api/v1/storage/isos/upload${storageQS()}`, file, "ISO", e.target, {
        barWrap: $("#upload-bar-wrap"), barFill: $("#upload-bar-fill"), barPct: $("#upload-bar-pct"), btn: $("#upload-iso-btn"), clearDrawer: false,
      });
      return true;
      return true;
    }
    if (formId === "peer-upload-form") {
      e.preventDefault();
      const file = e.target.querySelector('input[name="file"]')?.files?.[0];
      const pNode = e.target.dataset.peerNode || "";
      const pPath = e.target.dataset.peerPath || "";
      if (!file || !pNode || !pPath) return true;
      runXhrUpload(`/api/v1/cluster/proxy-upload?node=${encodeURIComponent(pNode)}&path=${encodeURIComponent(pPath)}`, file, "Peer storage", e.target, {
        barWrap: $("#peer-upload-bar-wrap"), barFill: $("#peer-upload-bar-fill"), barPct: $("#peer-upload-bar-pct"), btn: $("#peer-upload-btn"), clearDrawer: true,
      });
      return true;
    }
  return false;
}
