import { $, api, b64uToBytes, bytesToB64u, esc, flash, getNotesKey, state, uiAlert, uiConfirm, uiConfirmId, uiPrompt } from "./core.js";
import { renderContextNav } from "./tree.js";

export async function handleDcClick(e, ctx) {
  const { refreshAll, renderMain, renderAll, openTaskViewer, openCreateVmModal, openCreateCtModal, renderTplCatalog } = ctx;
  const permSub = e.target.closest("[data-perm-sub]");
    if (permSub) {
      state.permSubTab = permSub.dataset.permSub;
      renderContextNav();
      renderMain();
      return true;
    }
    const fwSub = e.target.closest("[data-fw-sub]");
    if (fwSub) {
      state.fwSubTab = fwSub.dataset.fwSub;
      renderContextNav();
      renderMain();
      return true;
    }
    const sdnSub = e.target.closest("[data-sdn-sub]");
    if (sdnSub) {
      state.sdnSubTab = sdnSub.dataset.sdnSub;
      if (state.sdnSubTab === "frr" && !state.frrConfig) {
        api("/sdn/frr").then((r) => { state.frrConfig = r.data || null; renderMain(); }).catch(() => {});
      }
      renderContextNav();
      renderMain();
      return true;
    }
    const sTag = e.target.closest("[data-search-tag]");
    if (sTag) {
      state.searchTag = sTag.dataset.searchTag || "";
      renderMain();
      return true;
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
      return true;
    }
    const tfaBtn = e.target.closest("[data-user-tfa]");
    if (tfaBtn) {
      const [uname, enFlag] = tfaBtn.dataset.userTfa.split("|");
      const enable_totp = enFlag === "1";
      if (!enable_totp && !(await uiConfirm("Disable 2FA", `Disable 2FA TOTP for '${uname}'?`))) return true;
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
      return true;
    }
    const schedRun = e.target.closest("[data-sched-run]");
    if (schedRun) {
      flash(`Running backup schedule #${schedRun.dataset.schedRun}...`);
      try {
        const r = await api(`/schedules/${schedRun.dataset.schedRun}/run`, "POST");
        flash(r.message || "Backup job finished.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const haMaintBtn = e.target.closest("[data-ha-maint]");
    if (haMaintBtn) {
      const [node, flag] = haMaintBtn.dataset.haMaint.split("|");
      try {
        await api("/ha/maintenance", "POST", { node, enabled: flag === "1" });
        flash(`HA maintenance ${flag === "1" ? "enabled" : "disabled"} for '${node}'.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const zfsSnapAct = e.target.closest("[data-zfs-snap-act]");
    if (zfsSnapAct) {
      const [target, action] = zfsSnapAct.dataset.zfsSnapAct.split("|");
      if (!(await uiConfirm("ZFS Snapshot", `${action === "destroy" ? "Destroy" : "Rollback"} ZFS snapshot '${target}'?`))) return true;
      try {
        const r = await api("/storage/zfs/snapshots/action", "POST", { target, action });
        flash(r.message || `ZFS snapshot ${action} completed.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const haGrpDel = e.target.closest("[data-hagroup-del]");
    if (haGrpDel) {
      try { await api(`/ha/groups/${encodeURIComponent(haGrpDel.dataset.hagroupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const cRm = e.target.closest("[data-cluster-rm]");
    if (cRm && (await uiConfirmId(`Remove cluster node '${cRm.dataset.clusterRm}'?`, cRm.dataset.clusterRm, "Remove Node", "Remove"))) {
      try { await api(`/cluster/nodes/${encodeURIComponent(cRm.dataset.clusterRm)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const haDel = e.target.closest("[data-ha-del]");
    if (haDel) {
      try { await api(`/ha/${haDel.dataset.haDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const fwMove = e.target.closest("[data-fw-move]");
    if (fwMove) {
      const [id, dir] = String(fwMove.dataset.fwMove || "").split("|");
      try { await api(`/firewall/${id}`, "PUT", { move_dir: dir }); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const fwDel = e.target.closest("[data-fw-del]");
    if (fwDel) {
      try { await api(`/firewall/${fwDel.dataset.fwDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const schedDel = e.target.closest("[data-sched-del]");
    if (schedDel) {
      try { await api(`/schedules/${schedDel.dataset.schedDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
    }
    const userDel = e.target.closest("[data-user-del]");
    if (userDel && (await uiConfirm("Delete User", `Delete user ${userDel.dataset.userDel}?`))) {
      try { await api(`/users/${encodeURIComponent(userDel.dataset.userDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const tokDel = e.target.closest("[data-token-del]");
    if (tokDel && (await uiConfirm("Revoke API Token", `Revoke API token ${tokDel.dataset.tokenDel}?`))) {
      try { await api(`/tokens/${encodeURIComponent(tokDel.dataset.tokenDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "apply-fw-btn") {
      try { await api("/firewall/apply", "POST"); flash("Firewall rules applied to nftables."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "apply-sdn-btn") {
      try { await api("/sdn/apply", "POST"); flash("SDN VXLAN VNets applied."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "sync-cluster-btn") {
      try { const r = await api("/cluster/sync", "POST"); flash(`Cluster synced to ${r.synced || 0} peer(s).`); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "toggle-notes-preview-btn") {
      state.notesPreview = !state.notesPreview;
      renderMain();
      return true;
    }
    if (e.target.id === "save-notes-btn") {
      const txt = $("#scope-notes")?.value || "";
      const key = getNotesKey();
      localStorage.setItem(key, txt);
      try { await api("/notes", "PUT", { key, text: txt }); state.notes[key] = txt; state.notesPreview = true; flash("Notes saved to server."); renderMain(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "bm-toggle-all") {
      const boxes = [...document.querySelectorAll(".bm-check")];
      const allChecked = boxes.length && boxes.every((b) => b.checked);
      boxes.forEach((b) => { b.checked = !allChecked; });
      return true;
    }
    if (e.target.id === "corosync-init-btn") {
      try { await api("/cluster/corosync-init", "POST"); flash("Corosync configuration written & service restarted."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "acme-renew-btn") {
      flash("Requesting Let's Encrypt certificate via certbot...");
      try { const r = await api("/acme/renew", "POST"); flash(r.message || "ACME certificate renewed."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "webauthn-reg-btn") {
      if (!window.PublicKeyCredential || !navigator.credentials?.create) {
        await uiAlert("WebAuthn Unavailable", "Browser does not support WebAuthn on this origin (requires HTTPS or localhost).");
        return true;
      }
      const label = (await uiPrompt("Register Security Key", "Key label (e.g. YubiKey 5C)", "Security Key")) || "";
      if (!label.trim()) return true;
      try {
        const start = await api("/auth/webauthn/register/start", "POST");
        const opt = start.data;
        const cred = await navigator.credentials.create({
          publicKey: {
            challenge: b64uToBytes(opt.challenge),
            rp: opt.rp,
            user: { ...opt.user, id: b64uToBytes(opt.user.id) },
            pubKeyCredParams: opt.pubKeyCredParams,
            timeout: opt.timeout || 60000,
            attestation: "none",
          },
        });
        await api("/auth/webauthn/register/finish", "POST", {
          label: label.trim(),
          challenge: opt.challenge,
          clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
          attestationObject: bytesToB64u(cred.response.attestationObject),
        });
        flash(`Security key '${label.trim()}' registered.`);
        await refreshAll();
      } catch (err) {
        state.error = err.message || String(err);
        renderMain();
      }
      return true;
    }
    const waDel = e.target.closest("[data-webauthn-del]");
    if (waDel) {
      if (!(await uiConfirm("Remove Security Key", "Remove this WebAuthn security key?"))) return true;
      try {
        await api(`/auth/webauthn/credentials/${encodeURIComponent(waDel.dataset.webauthnDel)}`, "DELETE");
        flash("Security key removed.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const gotoFwVnet = e.target.closest("[data-goto-fw-vnet]");
    if (gotoFwVnet) {
      state.scopeType = "datacenter";
      state.tab = "firewall";
      state.fwSubTab = "vnet";
      state.fwVnet = gotoFwVnet.dataset.gotoFwVnet || "";
      renderContextNav();
      renderMain();
      return true;
    }
    const realmDel = e.target.closest("[data-realm-del]");
    if (realmDel) {
      try { await api(`/realms/${encodeURIComponent(realmDel.dataset.realmDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const aclDel = e.target.closest("[data-acl-del]");
    if (aclDel) {
      try { await api(`/acls/${aclDel.dataset.aclDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const zfsScrub = e.target.closest("[data-zfs-scrub]");
    if (zfsScrub) {
      try {
        const r = await api("/storage/zfs/scrub", "POST", { pool: zfsScrub.dataset.zfsScrub });
        flash(r.message || "ZFS scrub started."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const poolDel = e.target.closest("[data-pool-del]");
    if (poolDel && (await uiConfirmId(`Remove storage pool '${poolDel.dataset.poolDel}' from configuration?`, poolDel.dataset.poolDel, "Remove Storage", "Remove"))) {
      try { await api(`/storage/pools/${encodeURIComponent(poolDel.dataset.poolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const sdnDel = e.target.closest("[data-sdn-del]");
    if (sdnDel) {
      try { await api(`/sdn/${encodeURIComponent(sdnDel.dataset.sdnDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const repDel = e.target.closest("[data-rep-del]");
    if (repDel) {
      try { await api(`/replication/${repDel.dataset.repDel}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const poolEdit = e.target.closest("[data-pool-edit]");
    if (poolEdit) {
      const p = state.pools.find((x) => x.id === poolEdit.dataset.poolEdit);
      if (p) { state.editingPool = p; state.openDrawer = state.openDrawer === "edit-pool" ? "" : "edit-pool"; renderMain(); }
      return true;
    }
    const fwAliasDel = e.target.closest("[data-fwalias-del]");
    if (fwAliasDel) {
      try { await api(`/firewall/aliases/${encodeURIComponent(fwAliasDel.dataset.fwaliasDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const fwGroupDel = e.target.closest("[data-fwgroup-del]");
    if (fwGroupDel) {
      try { await api(`/firewall/groups/${encodeURIComponent(fwGroupDel.dataset.fwgroupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const fwIpsetDel = e.target.closest("[data-fwipset-del]");
    if (fwIpsetDel) {
      try { await api(`/firewall/ipsets/${encodeURIComponent(fwIpsetDel.dataset.fwipsetDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const haAffDel = e.target.closest("[data-haaff-del]");
    if (haAffDel) {
      try { await api(`/ha/affinity/${encodeURIComponent(haAffDel.dataset.haaffDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const grpDel = e.target.closest("[data-group-del]");
    if (grpDel) {
      try { await api(`/groups/${encodeURIComponent(grpDel.dataset.groupDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const mapDel = e.target.closest("[data-mapping-del]");
    if (mapDel) {
      try { await api(`/mappings/${encodeURIComponent(mapDel.dataset.mappingDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const cpuDel = e.target.closest("[data-cpumodel-del]");
    if (cpuDel) {
      try { await api(`/cluster/cpu-models/${encodeURIComponent(cpuDel.dataset.cpumodelDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const matcherTest = e.target.closest("[data-matcher-test]");
    if (matcherTest) {
      flash(`Testing matcher '${matcherTest.dataset.matcherTest}'...`);
      try {
        const r = await api("/notifications/test", "POST", { matcher: matcherTest.dataset.matcherTest });
        flash(`Matcher '${matcherTest.dataset.matcherTest}' delivered via: ${(r.delivered || []).join(", ")}`);
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const notifTargetTest = e.target.closest("[data-notif-test-target]");
    if (notifTargetTest) {
      const tgt = notifTargetTest.dataset.notifTestTarget;
      flash(`Testing notification target '${tgt}'...`);
      try {
        const r = await api("/notifications/test", "POST", { target: tgt });
        flash(`Test '${tgt}' delivered via: ${(r.delivered || []).join(", ")}`);
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "frr-refresh-btn") {
      try {
        const r = await api("/sdn/frr");
        state.frrConfig = r.data || null;
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "frr-copy-btn") {
      const txt = state.frrConfig?.config || "";
      navigator.clipboard?.writeText(txt).catch(() => {});
      flash(txt ? "FRR config copied." : "No FRR config to copy.");
      return true;
    }
    if (e.target.id === "sdn-frr-btn") {
      try {
        const r = await api("/sdn/frr");
        state.frrConfig = r.data || {};
        state.sdnSubTab = "frr";
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "frr-apply-btn") {
      try {
        const r = await api("/sdn/frr/apply", "POST", {});
        state.frrConfig = r.data || state.frrConfig;
        flash(r.message || "FRR applied.");
        renderMain();
      } catch (err) { await uiAlert("Apply FRR Failed", err.message); await refreshAll(); }
      return true;
    }
    if (e.target.id === "pbs-list-btn") {
      try {
        const r = await api("/backups/pbs-snapshots");
        state.pbsSnapshots = r.data || { installed: false, configured: false, snapshots: [] };
        renderMain();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const pbsRun = e.target.closest("[data-pbs-job-run]");
    if (pbsRun) {
      const id = pbsRun.dataset.pbsJobRun;
      try {
        const r = await api(`/backups/pbs-jobs/${encodeURIComponent(id)}/run`, "POST", {});
        flash(r.message || `PBS job ${id} triggered.`);
        await refreshAll();
      } catch (err) { state.error = err.message; await refreshAll(); }
      return true;
    }
    const pbsDel = e.target.closest("[data-pbs-job-del]");
    if (pbsDel) {
      const id = pbsDel.dataset.pbsJobDel;
      if (!(await uiConfirm("Delete PBS Job", `Delete PBS job #${id}?`))) return true;
      try {
        await api(`/backups/pbs-jobs/${encodeURIComponent(id)}`, "DELETE");
        flash(`PBS job #${id} deleted.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const esxiBrowse = e.target.closest("[data-esxi-browse]");
    if (esxiBrowse) {
      const name = esxiBrowse.dataset.esxiBrowse;
      try {
        const r = await api(`/esxi/sources/${encodeURIComponent(name)}/vms`);
        state.esxiSelectedSource = name;
        state.esxiVms = r.data || [];
        renderMain();
      } catch (err) { state.error = err.message; state.esxiVms = null; renderMain(); }
      return true;
    }
    const esxiDel = e.target.closest("[data-esxi-del]");
    if (esxiDel) {
      const name = esxiDel.dataset.esxiDel;
      if (!(await uiConfirm("Delete ESXi Source", `Delete ESXi source '${name}'?`))) return true;
      try {
        await api(`/esxi/sources/${encodeURIComponent(name)}`, "DELETE");
        if (state.esxiSelectedSource === name) { state.esxiSelectedSource = ""; state.esxiVms = null; }
        flash(`ESXi source '${name}' deleted.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const esxiImp = e.target.closest("[data-esxi-import-idx]");
    if (esxiImp) {
      const vm = (state.esxiVms || [])[Number(esxiImp.dataset.esxiImportIdx)];
      if (!vm || !state.esxiSelectedSource) return true;
      const storage = await uiPrompt("Import ESXi VM", `Target storage pool for '${vm.name}':`, "local");
      if (storage === null) return true;
      try {
        flash(`Importing ESXi VM '${vm.name}' (qemu-img convert)...`);
        const r = await api(`/esxi/sources/${encodeURIComponent(state.esxiSelectedSource)}/import`, "POST", {
          vmx_path: vm.vmx_path,
          disk_path: vm.disks?.[0] || null,
          name: vm.name,
          storage: storage.trim() || "local",
          cores: vm.vcpus,
          memory_mb: vm.memory_mb,
        });
        flash(`Imported ESXi VM '${vm.name}' as VM ${r.vmid}.`);
        await refreshAll();
      } catch (err) { await uiAlert("ESXi Import Failed", err.message); }
      return true;
    }
    if (e.target.id === "corosync-conf-btn") {
      try {
        const r = await api("/cluster/corosync-conf");
        const d = r.data || {};
        if ($("#cp-title")) $("#cp-title").textContent = `Corosync Configuration (${d.exists ? "live" : "preview"})`;
        if ($("#cp-body")) {
          const hdr = `Path: ${d.path || "/etc/corosync/corosync.conf"} | Present: ${d.exists ? "yes" : "no"}\n\n`;
          $("#cp-body").textContent = hdr + (d.conf || d.message || "(No cluster configured.)");
        }
        $("#config-preview-modal")?.showModal();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const gotoAcl = e.target.closest("[data-goto-acl]");
    if (gotoAcl) {
      state.scopeType = "datacenter";
      state.tab = "permissions";
      state.permSubTab = "acls";
      renderAll();
      const pInp = document.querySelector('#acl-form input[name="path"]');
      if (pInp) { pInp.value = gotoAcl.dataset.gotoAcl; pInp.focus(); }
      return true;
    }
    const sdnAlloc = e.target.closest("[data-sdn-alloc]");
    if (sdnAlloc) {
      const vnet = sdnAlloc.dataset.sdnAlloc;
      try {
        const r = await api("/sdn/ipam/allocate", "POST", { vnet });
        await uiAlert(`Next Free IP on '${vnet}': ${r.ip}`, "SDN IPAM Allocate");
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const matcherDel = e.target.closest("[data-matcher-del]");
    if (matcherDel) {
      const idx = Number(matcherDel.dataset.matcherDel);
      const n = state.notifications || {};
      const matchers = (n.matchers || []).filter((_, i) => i !== idx);
      try {
        await api("/notifications", "PUT", { ...n, matchers });
        flash("Notification matcher removed.");
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (e.target.id === "notif-test-btn") {
      flash("Sending test alert...");
      try {
        const r = await api("/notifications/test", "POST", {});
        flash(`Test alert delivered via: ${(r.delivered || []).join(", ")}`);
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const rpoolDel = e.target.closest("[data-rpool-del]");
    if (rpoolDel) {
      try { await api(`/resource-pools/${encodeURIComponent(rpoolDel.dataset.rpoolDel)}`, "DELETE"); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    const iscsiOut = e.target.closest("[data-iscsi-logout]");
    if (iscsiOut && (await uiConfirm("iSCSI Logout", "Logout of this iSCSI session?"))) {
      const [portal, iqn] = iscsiOut.dataset.iscsiLogout.split("|");
      try { await api("/storage/iscsi/logout", "POST", { portal, iqn }); flash("iSCSI session logged out."); await refreshAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
  return false;
}

export async function handleDcSubmit(e, formId, ctx) {
  const { refreshAll, renderMain, renderAll } = ctx;
  
  if (formId === "create-cluster-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/cluster/create", "POST", { cluster_name: String(fd.get("cluster_name")), endpoint: window.location.origin });
        flash("Cluster created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
    }
    if (formId === "cpu-model-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/cluster/cpu-models", "POST", {
          id: String(fd.get("id") || "").trim(),
          reported_model: String(fd.get("reported_model") || "host").trim(),
          flags: String(fd.get("flags") || "").trim(),
          phys_bits: String(fd.get("phys_bits") || "").trim(),
          comment: String(fd.get("comment") || "").trim(),
        });
        e.target.reset(); flash("Custom CPU model saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (formId === "fw-alias-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/firewall/aliases", "POST", { name: String(fd.get("name")), cidr: String(fd.get("cidr")), comment: String(fd.get("comment") || "") });
        e.target.reset(); flash("Firewall alias saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "zfs-create-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const devices = String(fd.get("devices") || "").split(",").map((s) => s.trim()).filter(Boolean);
      if (!(await uiConfirm("Create ZFS Pool", `WARNING: Creating ZFS pool will erase ${devices.join(", ")}. Continue?`))) return true;
      try {
        const r = await api("/storage/zfs", "POST", {
          name: String(fd.get("name")),
          raid_level: String(fd.get("raid_level") || "single"),
          ashift: Number(fd.get("ashift") || 12),
          compression: String(fd.get("compression") || "lz4"),
          checksum: String(fd.get("checksum") || "on"),
          devices,
        });
        e.target.reset(); flash(r.message || "ZFS pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "lvmthin-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dev = String(fd.get("device") || "");
      if (!(await uiConfirm("Create LVM-Thin Pool", `WARNING: Creating LVM-Thin pool will erase ${dev}. Continue?`))) return true;
      try {
        const r = await api("/storage/lvmthin", "POST", { name: String(fd.get("name")), device: dev });
        e.target.reset(); flash(r.message || "LVM-Thin pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "zfs-snap-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/storage/zfs/snapshots", "POST", { dataset: String(fd.get("dataset")), name: String(fd.get("name")) });
        e.target.reset(); flash(r.message || "ZFS snapshot created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "prune-run-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const dry_run = fd.get("dry_run") === "1";
      const storage = String(fd.get("storage") || "local");
      if (!dry_run && !(await uiConfirm(`Permanently delete unretained backups on '${storage}'?`, "Run Backup Prune"))) return true;
      try {
        const r = await api("/backups/prune", "POST", {
          storage,
          dry_run,
          keep_last: Number(fd.get("keep_last") || 0),
          keep_daily: Number(fd.get("keep_daily") || 0),
          keep_weekly: Number(fd.get("keep_weekly") || 0),
          keep_monthly: Number(fd.get("keep_monthly") || 0),
          keep_yearly: Number(fd.get("keep_yearly") || 0),
        });
        const pruned = r.pruned || [];
        const kept = r.kept || [];
        const outEl = $("#prune-run-result");
        const msg = `${dry_run ? "[Dry-Run] " : ""}Storage '${storage}': keep ${kept.length}, ${dry_run ? "would prune" : "pruned"} ${pruned.length}${pruned.length ? ` (${pruned.join(", ")})` : ""}.`;
        state.lastPruneResult = msg;
        if (outEl) outEl.textContent = msg;
        flash(msg);
        if (!dry_run) await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
          subject_template: String(fd.get("subject_template") || "").trim(),
          body_template: String(fd.get("body_template") || "").trim(),
          matchers: state.notifications?.matchers || [],
        });
        flash("Notification settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (formId === "notif-matcher-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const n = state.notifications || {};
      const matchers = [
        ...(n.matchers || []),
        {
          name: String(fd.get("name") || "").trim(),
          enabled: true,
          match_field: String(fd.get("match_field") || "").trim(),
          match_severity: String(fd.get("match_severity") || "").trim(),
          target: String(fd.get("target") || "all").trim(),
          comment: String(fd.get("comment") || "").trim(),
        },
      ];
      try {
        await api("/notifications", "PUT", { ...n, matchers });
        e.target.reset(); flash("Notification matcher added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
    }
    if (formId === "realm-sync-form") {
      e.preventDefault();
      const rname = e.target.dataset.realmName || "";
      const fd = new FormData(e.target);
      try {
        const res = await api(`/realms/${encodeURIComponent(rname)}/sync`, "POST", {
          dry_run: fd.get("dry_run") === "1",
          bind_dn: String(fd.get("bind_dn") || "") || null,
          bind_password: String(fd.get("bind_password") || "") || null,
        });
        const d = res.data || {};
        flash(`Realm '${rname}': found ${d.users_found || 0} user(s), added ${d.users_added || 0}, groups updated ${d.groups_updated || 0}${d.dry_run ? " (dry-run)" : ""}.`);
        await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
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
          ca_cert_path: String(fd.get("ca_cert_path") || "").trim() || null,
          tls_verify: fd.get("tls_verify") === "1",
        });
        e.target.reset(); flash("External auth realm added."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "sec-policy-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/security/policy", "PUT", { enforce_2fa: fd.get("enforce_2fa") === "1" });
        flash("Global 2FA security policy updated."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
          tls_verify: fd.get("tls_verify") === "1",
          ca_cert_path: String(fd.get("ca_cert_path") || "").trim(),
        });
        flash("Remote backup & encryption settings saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "iscsi-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/storage/iscsi", "POST", { portal: String(fd.get("portal")), iqn: String(fd.get("iqn") || "") || null });
        e.target.reset(); flash(r.message || "iSCSI target connected."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "ceph-pool-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const r = await api("/ceph/pools", "POST", { name: String(fd.get("name")), pg_num: Number(fd.get("pg_num") || 32), register_storage: true });
        e.target.reset(); flash(r.message || "Ceph pool created."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "smb-user-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/smb/users", "POST", { username: String(fd.get("username")), password: String(fd.get("password")) });
        state.openDrawer = ""; flash("SMB user saved."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
          bgp_asn: Number(fd.get("bgp_asn") || 0),
          evpn_peers: String(fd.get("evpn_peers") || "").trim(),
          snat: fd.get("snat") === "1",
        });
        e.target.reset(); flash("SDN VNet saved. Click 'Apply SDN' to activate."); await refreshAll();
      } catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
    if (formId === "tag-color-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const val = String(fd.get("tag_colors") || "").trim();
      localStorage.setItem("cero-tag-colors", val);
      try { await api("/notes", "PUT", { key: "cero-tag-colors", text: val }); state.notes["cero-tag-colors"] = val; flash("Tag colors updated."); renderAll(); }
      catch (err) { state.error = err.message; renderMain(); }
      return true;
      return true;
    }
    if (formId === "bulk-modal-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      const act = String(fd.get("action") || "start");
      const targetNode = String(fd.get("target_node") || "").trim();
      const selected = [...document.querySelectorAll(".bm-check:checked")].map((b) => b.value);
      if (!selected.length) return true;
      if (act === "migrate" && !targetNode) { await uiAlert("Target Required", "Specify Target Cluster Peer node."); return true; }
      $("#bulk-modal")?.close();
      const resModal = $("#bulk-results-modal");
      const bar = $("#brm-bar");
      const sum = $("#brm-summary");
      const tbody = $("#brm-tbody");
      if ($("#brm-title")) $("#brm-title").textContent = `Bulk ${act} Progress (${selected.length} guest${selected.length === 1 ? "" : "s"})`;
      if (bar) bar.style.width = "0%";
      if (sum) sum.textContent = `Running 0 / ${selected.length}...`;
      if (tbody) {
        tbody.innerHTML = selected.map((item, i) => `<tr id="brm-row-${i}"><td><code>${esc(item)}</code></td><td><span class="status-tag status-stopped">pending</span></td><td>-</td></tr>`).join("");
      }
      resModal?.showModal();
      let ok = 0;
      const errs = [];
      for (let i = 0; i < selected.length; i += 1) {
        const item = selected[i];
        const [kind, id] = item.split(":");
        const row = document.getElementById(`brm-row-${i}`);
        try {
          if (act === "backup") {
            const path = kind === "vm" ? `/vms/${id}/backup` : `/containers/${encodeURIComponent(id)}/backup`;
            await api(path, "POST");
          } else {
            const payload = {
              action: act,
              vms: kind === "vm" ? [Number(id)] : [],
              cts: kind === "ct" ? [id] : [],
              target_node: targetNode || null,
            };
            const r = await api("/cluster/bulk", "POST", payload);
            if ((r.errors || []).length) throw new Error(r.errors.join("; "));
          }
          ok += 1;
          if (row) row.innerHTML = `<td><code>${esc(item)}</code></td><td><span class="status-tag status-running">ok</span></td><td>Done</td>`;
        } catch (err) {
          const msg = err.message || "failed";
          errs.push(`${item}: ${msg}`);
          if (row) row.innerHTML = `<td><code>${esc(item)}</code></td><td><span class="status-tag status-stopped">error</span></td><td>${esc(msg)}</td>`;
        }
        if (bar) bar.style.width = `${Math.round(((i + 1) / selected.length) * 100)}%`;
        if (sum) sum.textContent = `Completed ${i + 1} / ${selected.length}: ${ok} ok, ${errs.length} failed`;
      }
      if (errs.length) state.error = `Bulk ${act}: ${ok} ok, ${errs.length} failed (${errs.join("; ")})`;
      flash(`Bulk ${act} finished: ${ok} ok${errs.length ? `, ${errs.length} failed` : ""}.`);
      await refreshAll();
      return true;
    }
    if (formId === "pbs-job-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/backups/pbs-jobs", "POST", {
          kind: String(fd.get("kind") || "verify"),
          repository: String(fd.get("repository") || "").trim() || null,
          namespace: String(fd.get("namespace") || "").trim() || null,
          source_repo: String(fd.get("source_repo") || "").trim() || null,
          interval_hours: Number(fd.get("interval_hours") || 24),
          keep_last: Number(fd.get("keep_last") || 5),
          keep_daily: Number(fd.get("keep_daily") || 0),
          keep_weekly: Number(fd.get("keep_weekly") || 0),
          keep_monthly: Number(fd.get("keep_monthly") || 0),
          enabled: fd.get("enabled") === "1",
        });
        e.target.closest("dialog")?.close();
        flash("PBS job created.");
        await refreshAll();
      } catch (err) { await uiAlert("Add PBS Job Failed", err.message); }
      return true;
    }
    if (formId === "esxi-src-form") {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await api("/esxi/sources", "POST", {
          name: String(fd.get("name") || "").trim(),
          host: String(fd.get("host") || "").trim(),
          port: Number(fd.get("port") || 443),
          username: String(fd.get("username") || "").trim(),
          password: String(fd.get("password") || ""),
          datastore_path: String(fd.get("datastore_path") || "").trim(),
          ca_cert_path: String(fd.get("ca_cert_path") || "").trim() || null,
          insecure_tls: fd.get("insecure_tls") === "1",
        });
        e.target.closest("dialog")?.close();
        flash("ESXi source saved.");
        await refreshAll();
      } catch (err) { await uiAlert("Save ESXi Source Failed", err.message); }
      return true;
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
      return true;
      return true;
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
      return true;
      return true;
    }
  return false;
}
