import { $, api, esc, flash, formatBytes, state, storageQS, uiAlert, uiConfirm, uiConfirmId, uiPrompt } from "./core.js";
import { closeActiveConsoles, connectInlineVnc, connectShell, getInlineRfb, openVncConsole } from "./console.js";

export function updateCloneSpaceWarn() {
  const warn = $("#clm-space-warn");
  if (!warn) return;
  const kind = $("#clm-kind")?.value;
  const srcId = $("#clm-source")?.value;
  const linked = $("#clm-linked")?.value === "1";
  const tgtPoolId = $("#clm-storage")?.value || "";
  if (linked) { warn.hidden = true; warn.textContent = ""; return; }
  const guest = kind === "vm"
    ? state.vms.find((v) => String(v.id) === String(srcId))
    : state.containers.find((c) => c.name === srcId);
  const needBytes = (guest?.disk_gb || 0) * 1024 * 1024 * 1024;
  const poolId = tgtPoolId || guest?.storage || "local";
  const pool = state.pools.find((p) => p.id === poolId);
  const freeBytes = pool && pool.total_bytes > 0 ? Math.max(0, pool.total_bytes - (pool.used_bytes || 0)) : 0;
  if (needBytes > 0 && freeBytes > 0 && needBytes > freeBytes) {
    warn.textContent = `Warning: '${poolId}' has ${formatBytes(freeBytes)} free, clone disk requires ${formatBytes(needBytes)}.`;
    warn.hidden = false;
  } else {
    warn.hidden = true;
    warn.textContent = "";
  }
}

export function updateMigrateSpaceWarn() {
  const warn = $("#mgm-space-warn");
  if (!warn) return;
  const kind = $("#mgm-kind")?.value;
  const srcId = $("#mgm-source")?.value;
  const tgtNode = $("#mgm-target")?.value || "";
  const localHost = state.telemetry?.hostname || "cerove";
  const peer = tgtNode === localHost
    ? { telemetry: state.telemetry }
    : (state.clusterPeers || []).find((p) => p.name === tgtNode);
  const pt = peer?.telemetry;
  const guest = kind === "vm"
    ? state.vms.find((v) => String(v.id) === String(srcId))
    : state.containers.find((c) => c.name === srcId);
  if (!guest || !pt) { warn.hidden = true; warn.textContent = ""; return; }
  const msgs = [];
  const needDisk = (guest.disk_gb || 0) * 1024 * 1024 * 1024;
  const freeDisk = pt.disk_total_bytes > 0 ? Math.max(0, pt.disk_total_bytes - (pt.disk_used_bytes || 0)) : 0;
  if (needDisk > 0 && freeDisk > 0 && needDisk > freeDisk) {
    msgs.push(`disk ${formatBytes(needDisk)} > target free ${formatBytes(freeDisk)}`);
  }
  const needRam = ((guest.memory_mb || guest.memory_max_mb || 0)) * 1024 * 1024;
  const freeRam = pt.mem_total_bytes > 0 ? Math.max(0, pt.mem_total_bytes - (pt.mem_used_bytes || 0)) : 0;
  if (needRam > 0 && freeRam > 0 && needRam > freeRam) {
    msgs.push(`RAM ${formatBytes(needRam)} > target available ${formatBytes(freeRam)}`);
  }
  if (msgs.length) {
    warn.textContent = `Warning on '${tgtNode}': ${msgs.join("; ")}.`;
    warn.hidden = false;
  } else {
    warn.hidden = true;
    warn.textContent = "";
  }
}

export async function handleGuestClick(e, ctx) {
  const { refreshAll, renderMain, renderAll, openTaskViewer, openCreateVmModal, openCreateCtModal, renderTplCatalog } = ctx;
  const editTagsBtn = e.target.closest("[data-edit-tags]");
    if (editTagsBtn) {
      const [kind, id] = editTagsBtn.dataset.editTags.split("|");
      const cur = kind === "vm"
        ? (state.vms.find((v) => String(v.id) === id)?.tags || [])
        : (state.containers.find((c) => c.name === id)?.tags || []);
      const raw = await uiPrompt("Edit Tags", "Tags (comma-separated, e.g. prod,linux,db):", cur.join(","));
      if (raw === null) return true;
      const tags = raw.split(",").map((s) => s.trim()).filter(Boolean);
      try {
        if (kind === "vm") await api(`/vms/${id}`, "PUT", { tags });
        else await api(`/containers/${encodeURIComponent(id)}`, "PUT", { tags });
        flash("Tags updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "clear-vm-pending-btn") {
      try { await api(`/vms/${state.scopeId}`, "PUT", { clear_pending: true }); flash("Pending hardware changes cleared."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "revert-vm-pending-btn") {
      try { await api(`/vms/${state.scopeId}/pending/revert`, "POST"); flash("Reverted pending VM hardware changes."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "dump-ci-btn") {
      try {
        const res = await api(`/vms/${state.scopeId}/cloudinit/dump`);
        const d = res.data || {};
        if ($("#cp-title")) $("#cp-title").textContent = `Cloud-Init Generated Config: VM ${state.scopeId}`;
        if ($("#cp-body")) $("#cp-body").textContent = `# --- user-data ---\n${d.user_data || ""}\n# --- meta-data ---\n${d.meta_data || ""}\n# --- network-config ---\n${d.network_config || ""}`;
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const ctRmMp = e.target.closest("[data-ct-rm-mp]");
    if (ctRmMp && (await uiConfirm("Detach Mount Point", `Detach mount point mp${ctRmMp.dataset.ctRmMp} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_mount_idx: Number(ctRmMp.dataset.ctRmMp) }); flash("Mount point detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const ctRmDev = e.target.closest("[data-ct-rm-dev]");
    if (ctRmDev && (await uiConfirm("Detach Device", `Detach device dev${ctRmDev.dataset.ctRmDev} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_device_idx: Number(ctRmDev.dataset.ctRmDev) }); flash("Device detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const vncBtn = e.target.closest("[data-vm-vnc]");
    if (vncBtn) {
      if (!vncBtn.dataset.vmNode && state.dcOptions?.console === "xtermjs") {
        state.scopeType = "vm";
        state.scopeId = String(vncBtn.dataset.vmVnc);
        state.tab = "console";
        renderAll();
        connectShell(`serial:${vncBtn.dataset.vmVnc}`);
        return true;
      }
      openVncConsole(Number(vncBtn.dataset.vmVnc), vncBtn.dataset.vmName || "", vncBtn.dataset.vmNode || "");
      return true;
    }
    const popVncBtn = e.target.closest("[data-popout-vnc]");
    if (popVncBtn) {
      const n = popVncBtn.dataset.popoutNode || "";
      const qs = n ? `&node=${encodeURIComponent(n)}` : "";
      window.open(`/?vnc=${encodeURIComponent(popVncBtn.dataset.popoutVnc)}${qs}`, "_blank", "width=1024,height=720");
      return true;
    }
    const spiceBtn = e.target.closest("[data-vm-spice]");
    if (spiceBtn) {
      const vid = Number(spiceBtn.dataset.vmSpice);
      const vname = String(spiceBtn.dataset.vmName || `vm-${vid}`).replace(/[\r\n]/g, "");
      const spicePort = 6100 + (vid % 500);
      const vv = [
        "[virt-viewer]",
        "type=spice",
        "host=127.0.0.1",
        `port=${spicePort}`,
        `title=Cero VE VM ${vid} (${vname})`,
        "delete-this-file=1",
        "fullscreen=0",
        "",
      ].join("\n");
      const blob = new Blob([vv], { type: "application/x-virt-viewer;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cero-vm-${vid}.vv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      flash(`Downloaded cero-vm-${vid}.vv (tunnel 127.0.0.1:${spicePort} via SSH for remote virt-viewer).`);
      return true;
    }
    const peerShBtn = e.target.closest("[data-peer-shell]");
    if (peerShBtn) {
      state.tab = "shell";
      renderAll();
      connectShell(`peer:${peerShBtn.dataset.peerShell}`);
      return true;
    }
    const inlineVncBtn = e.target.closest("[data-inline-vnc]");
    if (inlineVncBtn) { connectInlineVnc(Number(inlineVncBtn.dataset.inlineVnc), inlineVncBtn.dataset.inlineVncNode || ""); return true; }
    if (e.target.id === "open-ct-console-btn") {
      state.tab = "shell";
      renderAll();
      connectShell(`lxc:${state.scopeId}`);
      return true;
    }
    const ctConsoleCtx = e.target.closest("[data-ct-console]");
    if (ctConsoleCtx) {
      state.scopeType = "ct";
      state.scopeId = ctConsoleCtx.dataset.ctConsole;
      state.tab = "shell";
      renderAll();
      connectShell(`lxc:${state.scopeId}`);
      return true;
    }
    const popShell = e.target.closest("[data-popout-shell]");
    if (popShell) {
      window.open(`/?console=${encodeURIComponent(popShell.dataset.popoutShell)}`, "_blank", "width=960,height=620");
      return true;
    }
    if (e.target.id === "ctx-create-vm") { await openCreateVmModal(); return true; }
    if (e.target.id === "ctx-create-ct") { await openCreateCtModal(); return true; }
    const ctRmNic = e.target.closest("[data-ct-rm-nic]");
    if (ctRmNic && (await uiConfirm("Remove CT NIC", `Remove extra NIC net${ctRmNic.dataset.ctRmNic} from CT '${state.scopeId}'?`))) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}`, "PUT", { remove_nic_idx: Number(ctRmNic.dataset.ctRmNic) }); flash("Container NIC removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const ctEditNic = e.target.closest("[data-ct-edit-nic]");
    if (ctEditNic) {
      state.editingCtNicIdx = Number(ctEditNic.dataset.ctEditNic);
      state.openDrawer = "ct-add-nic";
      renderMain();
      return true;
    }
    if (e.target.id === "inline-vnc-cad") { if (getInlineRfb()) getInlineRfb().sendCtrlAltDel(); return true; }
    if (e.target.id === "inline-vnc-clip") {
      if (!getInlineRfb()) return true;
      const txt = await uiPrompt("Clipboard", "Send clipboard text to VM:", "");
      if (txt !== null) getInlineRfb().clipboardPasteFrom(txt);
      return true;
    }
    if (e.target.id === "inline-vnc-scale") {
      if (!getInlineRfb()) return true;
      getInlineRfb().scaleViewport = !getInlineRfb().scaleViewport;
      flash(`VNC scaling: ${getInlineRfb().scaleViewport ? "On" : "Off"}`);
      return true;
    }
    if (e.target.id === "inline-vnc-fs") {
      $("#inline-vnc-screen")?.requestFullscreen?.().catch(() => {});
      return true;
    }
    const vmAct = e.target.closest("[data-vm-act]");
    if (vmAct) {
      try { await api(`/vms/${vmAct.dataset.vmId}/${vmAct.dataset.vmAct}`, "POST"); flash(`VM ${vmAct.dataset.vmId}: ${vmAct.dataset.vmAct}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const vmDel = e.target.closest("[data-vm-del]");
    if (vmDel && (await uiConfirmId(`Permanently delete VM ${vmDel.dataset.vmDel} and its virtual disks?`, vmDel.dataset.vmDel, "Remove VM", "Remove"))) {
      try {
        await api(`/vms/${vmDel.dataset.vmDel}`, "DELETE");
        state.scopeType = "datacenter"; state.scopeId = "datacenter"; state.tab = "summary";
        flash(`Deleted VM ${vmDel.dataset.vmDel}`); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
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
      return true;
    }
    const bakDel = e.target.closest("[data-bak-del]");
    if (bakDel && (await uiConfirm("Delete Backup", `Delete ${bakDel.dataset.bakDel}?`))) {
      try { await api(`/backups/${encodeURIComponent(bakDel.dataset.bakDel)}${storageQS()}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const bakLock = e.target.closest("[data-bak-lock]");
    if (bakLock) {
      const [bname, flag] = bakLock.dataset.bakLock.split("|");
      try {
        await api(`/backups/${encodeURIComponent(bname)}/protect${storageQS()}`, "POST", { protected: flag === "1" });
        flash(flag === "1" ? `Locked backup ${bname}` : `Unlocked backup ${bname}`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const bakNote = e.target.closest("[data-bak-note]");
    if (bakNote) {
      const bname = bakNote.dataset.bakNote;
      const cur = (state.backups.find((x) => x.name === bname)?.notes) || "";
      const next = await uiPrompt("Backup Notes", `Backup notes for ${bname}:`, cur);
      if (next === null) return true;
      try {
        await api(`/backups/${encodeURIComponent(bname)}/protect${storageQS()}`, "POST", { notes: next });
        flash("Backup notes updated.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const snapRb = e.target.closest("[data-snap-rb]");
    if (snapRb && (await uiConfirm("Rollback Snapshot", `Rollback to ${snapRb.dataset.snapRb}?`))) {
      try { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapRb.dataset.snapRb)}/rollback`, "POST"); flash("Rollback complete."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const snapDel = e.target.closest("[data-snap-del]");
    if (snapDel && (await uiConfirm("Delete Snapshot", `Delete snapshot ${snapDel.dataset.snapDel}?`))) {
      try { await api(`/vms/${state.scopeId}/snapshots/${encodeURIComponent(snapDel.dataset.snapDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const ctAct = e.target.closest("[data-ct-act]");
    if (ctAct) {
      if (ctAct.dataset.ctAct === "destroy" && !(await uiConfirmId(`Permanently destroy CT '${ctAct.dataset.ctName}' and all its disks?`, ctAct.dataset.ctName, "Destroy Container", "Destroy"))) return true;
      try {
        await api(`/containers/${encodeURIComponent(ctAct.dataset.ctName)}/${ctAct.dataset.ctAct}`, "POST");
        if (ctAct.dataset.ctAct === "destroy") {
          state.scopeType = "datacenter"; state.scopeId = "datacenter"; state.tab = "summary";
        }
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const ctBak = e.target.closest("[data-ct-backup]");
    if (ctBak) {
      const st = $("#ct-bak-storage")?.value || state.ctBakStorage || "local";
      const mode = $("#ct-bak-mode")?.value || "snapshot";
      state.ctBakStorage = st;
      flash(`Backing up CT ${ctBak.dataset.ctBackup} to '${st}' (${mode})...`);
      try { await api(`/containers/${encodeURIComponent(ctBak.dataset.ctBackup)}/backup?storage=${encodeURIComponent(st)}&mode=${encodeURIComponent(mode)}`, "POST"); flash(`CT backup created on '${st}'.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const ctSnapRb = e.target.closest("[data-ct-snap-rb]");
    if (ctSnapRb && (await uiConfirm("Rollback CT Snapshot", `Rollback CT '${state.scopeId}' to snapshot '${ctSnapRb.dataset.ctSnapRb}'? Running CT will be stopped.`))) {
      flash(`Rolling back CT '${state.scopeId}' to '${ctSnapRb.dataset.ctSnapRb}'...`);
      try {
        const r = await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots/${encodeURIComponent(ctSnapRb.dataset.ctSnapRb)}/rollback`, "POST");
        flash(r.message || "Rollback complete.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const ctSnapDel = e.target.closest("[data-ct-snap-del]");
    if (ctSnapDel) {
      try { await api(`/containers/${encodeURIComponent(state.scopeId)}/snapshots/${encodeURIComponent(ctSnapDel.dataset.ctSnapDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const vmRmDisk = e.target.closest("[data-vm-rm-disk]");
    if (vmRmDisk && (await uiConfirm("Remove Extra Disk", `Detach and delete extra disk #${Number(vmRmDisk.dataset.vmRmDisk) + 1}? (VM must be stopped)`))) {
      try { await api(`/vms/${state.scopeId}/disks/${vmRmDisk.dataset.vmRmDisk}`, "DELETE"); flash("Extra disk deleted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const vmRmNic = e.target.closest("[data-vm-rm-nic]");
    if (vmRmNic && (await uiConfirm("Remove Extra NIC", "Remove extra NIC from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.extra_nics || []).filter((_, i) => i !== Number(vmRmNic.dataset.vmRmNic));
        try { await api(`/vms/${state.scopeId}`, "PUT", { extra_nics: next }); flash("Extra NIC removed."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return true;
    }
    const vmRmPci = e.target.closest("[data-vm-rm-pci]");
    if (vmRmPci && (await uiConfirm("Detach PCIe Device", "Detach PCIe device from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.pci_devices || []).filter((_, i) => i !== Number(vmRmPci.dataset.vmRmPci));
        try { await api(`/vms/${state.scopeId}`, "PUT", { pci_devices: next }); flash("PCIe device detached."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return true;
    }
    const vmRmUsb = e.target.closest("[data-vm-rm-usb]");
    if (vmRmUsb && (await uiConfirm("Detach USB Device", "Detach USB device from VM?"))) {
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (vm) {
        const next = (vm.usb_devices || []).filter((_, i) => i !== Number(vmRmUsb.dataset.vmRmUsb));
        try { await api(`/vms/${state.scopeId}`, "PUT", { usb_devices: next }); flash("USB device detached."); await refreshAll(); }
        catch (err) { state.error = err.message; renderMain(); }
      }
      return true;
    }
    const vmRmFs = e.target.closest("[data-vm-rm-fs]");
    if (vmRmFs && (await uiConfirm("Detach VirtIO-FS", `Detach VirtIO-FS share${vmRmFs.dataset.vmRmFs} from VM?`))) {
      try { await api(`/vms/${state.scopeId}`, "PUT", { remove_virtiofs_idx: Number(vmRmFs.dataset.vmRmFs) }); flash("VirtIO-FS share detached."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const vmRmCi = e.target.closest("[data-vm-rm-ci]");
    if (vmRmCi && (await uiConfirm("Remove Cloud-Init Drive", `Remove Cloud-Init drive from VM ${vmRmCi.dataset.vmRmCi}?`))) {
      try { await api(`/vms/${vmRmCi.dataset.vmRmCi}`, "PUT", { remove_cloudinit: true }); flash("Cloud-Init drive removed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      updateCloneSpaceWarn();
      $("#clone-modal")?.showModal();
      return true;
    }
    const vmTpl = e.target.closest("[data-vm-tpl]");
    if (vmTpl && (await uiConfirm("Convert VM to Template", `Convert VM ${vmTpl.dataset.vmTpl} to a read-only template?`))) {
      try { await api(`/vms/${vmTpl.dataset.vmTpl}/template`, "POST"); flash(`VM ${vmTpl.dataset.vmTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      updateMigrateSpaceWarn();
      $("#migrate-modal")?.showModal();
      return true;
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
      updateCloneSpaceWarn();
      $("#clone-modal")?.showModal();
      return true;
    }
    const ctTpl = e.target.closest("[data-ct-tpl]");
    if (ctTpl && (await uiConfirm("Convert CT to Template", `Convert CT ${ctTpl.dataset.ctTpl} to a template?`))) {
      try { await api(`/containers/${encodeURIComponent(ctTpl.dataset.ctTpl)}/template`, "POST"); flash(`CT ${ctTpl.dataset.ctTpl} converted to template.`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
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
      return true;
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
      updateMigrateSpaceWarn();
      $("#migrate-modal")?.showModal();
      return true;
    }
    const bakVerify = e.target.closest("[data-bak-verify]");
    if (bakVerify) {
      const name = bakVerify.dataset.bakVerify;
      const storage = state.scopeType === "storage" ? state.scopeId : null;
      flash(`Verifying integrity of ${name}...`);
      try {
        const r = await api("/backups/verify", "POST", { name, storage });
        flash(r.message || `Verified ${name}.`);
      } catch (err) {
        await uiAlert(`Verification failed for ${name}: ${err.message}`, "Backup Verify");
      }
      return true;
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
      return true;
    }
    if (e.target.id === "close-bak-files") {
      state.backupFileArchive = "";
      state.backupFiles = [];
      renderMain();
      return true;
    }
    const bakEnc = e.target.closest("[data-bak-enc]");
    if (bakEnc) {
      flash(`Encrypting ${bakEnc.dataset.bakEnc} (AES-256)...`);
      try { const r = await api(`/backups/${encodeURIComponent(bakEnc.dataset.bakEnc)}/encrypt${storageQS()}`, "POST"); flash(`Created encrypted archive ${r.file}`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const bakSync = e.target.closest("[data-bak-sync]");
    if (bakSync) {
      flash(`Syncing ${bakSync.dataset.bakSync} to remote backup target...`);
      try { const r = await api(`/backups/${encodeURIComponent(bakSync.dataset.bakSync)}/sync${storageQS()}`, "POST"); flash(r.message || "Synced to remote."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
  return false;
}

export async function handleGuestSubmit(e, formId, ctx) {
  const { refreshAll, renderMain, renderAll } = ctx;
  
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "import-disk-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      flash("Converting & importing virtual disk (qemu-img convert)...");
      try {
        await api(`/vms/${state.scopeId}/import-disk`, "POST", { source_path: String(fd.get("source_path")) });
        state.openDrawer = ""; flash("Virtual disk imported & attached to VM."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "vm-monitor-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const cmd = String(fd.get("command") || "").trim();
      if (!cmd) return true;
      try {
        const res = await api(`/vms/${state.scopeId}/monitor`, "POST", { command: cmd });
        state.monitorLog = `${state.monitorLog ? `${state.monitorLog}\n` : ""}(qemu) ${cmd}\n${res.output || "(ok)"}`;
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "add-vm-nic-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const vm = state.vms.find((v) => String(v.id) === String(state.scopeId));
      if (!vm) return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "ct-resize-form") {
      e.preventDefault();
      if (state.ctResizing) return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "migrate-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const kind = String(fd.get("kind"));
      const src = String(fd.get("source_id"));
      const localHost = state.telemetry?.hostname || "cerove";
      const srcNode = String(fd.get("source_node") || "").trim();
      const target = String(fd.get("target_node") || "").trim();
      if (!target) { await uiAlert("Target Required", "Select or add a target cluster peer node first."); return true; }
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
      return true;
      return true;
    }
  return false;
}
