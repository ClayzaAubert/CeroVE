import { api, esc, formatBytes, formatDateTime, formatTabTitle, ico, pct, peerFallbackRow, renderObjectAclSection, renderTableFilter, state, storageQS } from "./core.js";

export function renderStorageView(t, host, toolbar) {
  let heading = `${state.scopeType.toUpperCase()} - ${state.tab}`;
  let html = "";
  if (state.scopeType === "peerstorage") {
    const [pNode, poolId = "local"] = String(state.scopeId).split("::");
    const peer = (state.clusterPeers || []).find((p) => p.name === pNode);
    const pool = (peer?.pools || []).find((p) => p.id === poolId) || { id: poolId, kind: "dir", target: "/var/lib/cero-ve", mountpoint: "/var/lib/cero-ve", content: "images, isos, backups, templates", used_bytes: 0, total_bytes: 0 };
    const pd = state.peerDetail;
    const pSt = `?storage=${encodeURIComponent(pool.id)}`;
    heading = `Storage '${pool.id}' (${pNode}) - ${formatTabTitle(state.tab)}`;
    if (state.tab === "cttemplates") {
      const locals = (pd?.local || []).filter((lt) => {
        const lq = (state.tplLocalSearch || "").toLowerCase();
        return !lq || (lt.name || "").toLowerCase().includes(lq) || (lt.volid || "").toLowerCase().includes(lq);
      });
      html = `<section class="panel"><div class="panel-head"><h2>CT Templates on '${esc(pool.id)}' (${esc(pNode)})</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button>
          <button type="button" class="btn-primary btn-sm" id="open-ct-tpl-modal" data-tpl-peer="${esc(pNode)}" data-tpl-storage="${esc(pool.id)}">Templates</button>
          <input id="ct-local-tpl-search" type="search" value="${esc(state.tplLocalSearch || "")}" placeholder="Search" aria-label="Filter local CT templates" style="min-height:28px;padding:0 8px;width:170px;" />
        </div></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/storage/lxc-templates/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload CT Template to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".xz,.gz,.zst,.tar,.tgz" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Date</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
        <tbody>${locals.map((lt) => `<tr><td><code>${esc(lt.volid || `${pool.id}:vztmpl/${lt.name}`)}</code></td><td>${lt.modified ? formatDateTime(lt.modified) : "-"}</td><td><code>${esc(lt.format)}</code></td><td>${formatBytes(lt.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-peer-node="${esc(pNode)}" data-peer-method="DELETE" data-peer-path="/api/v1/storage/lxc-templates/${encodeURIComponent(lt.name)}${pSt}">Remove</button></td></tr>`).join("") || peerFallbackRow(5, `No CT templates on '${esc(pNode)}:${esc(pool.id)}'. Click <strong>Templates</strong> to download.`)}</tbody></table></div></section>`;
    } else if (state.tab === "vmdisks" || state.tab === "ctvolumes") {
      const vols = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>${state.tab === "vmdisks" ? "VM Disks" : "CT Volumes"} on '${esc(pool.id)}' (${esc(pNode)})</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th></tr></thead><tbody>
        ${vols.map((v) => `<tr><td><code>${esc(v.filename)}</code></td><td>${v.owner ? `<strong>${esc(v.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td><td><code>${esc(v.format || "-")}</code></td><td>${formatBytes(v.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(4, `No volume files reported on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "isos") {
      const isos = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images on '${esc(pool.id)}' (${esc(pNode)})</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/storage/isos/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".iso,.img" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody>
        ${isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(2, `No ISOs on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      const baks = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>Backups on '${esc(pool.id)}' (${esc(pNode)})</h2><button type="button" class="btn-secondary btn-sm" data-toggle-drawer="peer-upload">Upload</button></div>
        ${state.openDrawer === "peer-upload" ? `<form id="peer-upload-form" data-peer-node="${esc(pNode)}" data-peer-path="/api/v1/backups/upload${pSt}" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload Backup to ${esc(pNode)}:${esc(pool.id)}</label><input name="file" type="file" accept=".zst,.gz,.xz,.tar,.tgz,.lzo,.vma,.enc" required /></div><button type="submit" id="peer-upload-btn" class="btn-primary">Upload</button></form><div id="peer-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="peer-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="peer-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Archive</th><th>Size</th><th>Notes</th><th>Action</th></tr></thead><tbody>
        ${baks.map((b) => `<tr><td><code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes || 0)}</td><td>${esc(b.notes || "-")}</td><td><a class="btn-secondary btn-xs" href="/api/v1/cluster/proxy-download?node=${encodeURIComponent(pNode)}&path=${encodeURIComponent(`/api/v1/backups/${encodeURIComponent(b.name)}/download${pSt}`)}" download>Download</a></td></tr>`).join("") || peerFallbackRow(4, `No backups on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else if (state.tab === "snippets") {
      const snips = Array.isArray(pd) ? pd : [];
      html = `<section class="panel"><div class="panel-head"><h2>Snippets on '${esc(pool.id)}' (${esc(pNode)})</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Size</th></tr></thead><tbody>
        ${snips.map((s) => `<tr><td><code>${esc(s.name)}</code></td><td>${formatBytes(s.size_bytes || 0)}</td></tr>`).join("") || peerFallbackRow(2, `No snippets on '${esc(pNode)}:${esc(pool.id)}'.`)}
        </tbody></table></div></section>`;
    } else {
      const poolUsed = pool.used_bytes || 0;
      const poolTotal = pool.total_bytes || 0;
      const diskPct = pct(poolUsed, poolTotal);
      html = `<section class="panel"><div class="panel-head"><h2>Storage '${esc(pool.id)}' on '${esc(pNode)}' Summary</h2><span class="status-tag status-running">${esc(pool.kind)}</span></div>
        <div class="spec-grid" style="margin-bottom:12px;">
          <table class="kv-table"><tbody>
            <tr><td>Storage ID</td><td><strong>${esc(pool.id)}</strong></td></tr>
            <tr><td>Node</td><td><strong>${esc(pNode)}</strong></td></tr>
            <tr><td>Type</td><td><code>${esc(pool.kind)}</code></td></tr>
            <tr><td>Content</td><td>${esc(pool.content)}</td></tr>
          </tbody></table>
          <table class="kv-table"><tbody>
            <tr><td>Target / Export</td><td><code>${esc(pool.target)}</code></td></tr>
            <tr><td>Mountpoint</td><td><code>${esc(pool.mountpoint)}</code></td></tr>
            <tr><td>Usage</td><td>${formatBytes(poolUsed)} / ${formatBytes(poolTotal)} (${diskPct}%)</td></tr>
          </tbody></table>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></section>`;
    }
  } else {
    const pool = state.pools.find((p) => p.id === state.scopeId) || { id: state.scopeId || "local", kind: "dir", target: "/var/lib/cero-ve", mountpoint: "/var/lib/cero-ve", content: "images, isos, backups, templates" };
    heading = `Storage '${pool.id}' - ${formatTabTitle(state.tab)}`;
    if (state.tab === "vmdisks") {
      const diskRows = [];
      for (const v of state.vms) {
        if ((v.storage || "local") === pool.id) {
          diskRows.push(`<tr><td><code>${esc(v.volume_uri || `${pool.id}:vm-${v.id}.qcow2`)}</code></td><td><strong>${v.id} (${esc(v.name)})</strong></td><td><code>${v.volume_uri ? (v.volume_uri.startsWith("rbd:") ? "rbd" : "raw/block") : "qcow2"}</code></td><td>${v.disk_gb} GiB</td><td><code>${esc(v.disk_bus)}0</code></td></tr>`);
        }
        (v.extra_disks || []).forEach((sz, idx) => {
          const em = (v.extra_disk_meta || [])[idx] || {};
          const est = em.storage || v.storage || "local";
          const ebus = em.bus || "virtio";
          if (est === pool.id) {
            diskRows.push(`<tr><td><code>${esc(est)}:vm-${v.id}-disk-${idx + 1}.qcow2</code></td><td><strong>${v.id} (${esc(v.name)})</strong></td><td><code>qcow2</code></td><td>${sz} GiB</td><td><code>${esc(ebus)}${idx + 1}</code></td></tr>`);
          }
        });
      }
      const volRows = (state.poolVolumes || [])
        .filter((vol) => vol.format === "qcow2" || /\.(qcow2|vmdk|img)$/i.test(vol.filename || ""))
        .map((vol) => `<tr>
          <td><code>${esc(vol.filename)}</code></td>
          <td>${vol.owner ? `<strong>${esc(vol.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td>
          <td><code>${esc(vol.format || "qcow2")}</code></td>
          <td>${formatBytes(vol.size_bytes || 0)}</td>
          <td>${vol.owner ? `<span class="muted-text">In use</span>` : `<button type="button" class="btn-danger btn-xs" data-vol-del="${esc(vol.filename)}" data-storage="${esc(pool.id)}">Remove</button>`}</td>
        </tr>`).join("");
      html = `<section class="panel"><div class="panel-head"><h2>VM Disks on '${esc(pool.id)}'</h2>${renderTableFilter("tbl-vmdisks", "Filter VM disks...")}</div>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-vmdisks" data-sort-col-idx="0">Volume</th><th class="sortable-th" data-sort-tbody="tbl-vmdisks" data-sort-col-idx="1">VM</th><th class="sortable-th" data-sort-tbody="tbl-vmdisks" data-sort-col-idx="2">Format</th><th class="sortable-th" data-sort-tbody="tbl-vmdisks" data-sort-col-idx="3">Size</th><th class="sortable-th" data-sort-tbody="tbl-vmdisks" data-sort-col-idx="4">Bus</th></tr></thead><tbody id="tbl-vmdisks">
          ${diskRows.join("") || `<tr><td colspan="5">No attached VM disks stored on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div>
        <div class="panel-head" style="margin-top:12px"><h3>Volume Files on '${esc(pool.id)}'</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th><th>Action</th></tr></thead><tbody>
          ${volRows || `<tr><td colspan="5">No VM disk files found in pool directory.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "ctvolumes") {
      const poolCts = state.containers.filter((c) => (c.rootfs_path || "").startsWith(pool.mountpoint) || (pool.id === "local" && (c.rootfs_path || "").startsWith("/var/lib/")));
      const ctMpRows = [];
      for (const c of state.containers) {
        (c.mounts || []).forEach((mp, idx) => {
          const line = String(mp || "");
          if (line.includes(pool.mountpoint) || (pool.id === "local" && !line.includes("/mnt/"))) {
            ctMpRows.push(`<tr><td><strong>${esc(c.name)}</strong> (mp${idx})</td><td><code>${esc(line)}</code></td><td><code>mountpoint</code></td><td>-</td></tr>`);
          }
        });
        (c.mp_volumes || []).forEach((row) => {
          const [mpId, rawPath, mpDst, gb] = String(row || "").split("|");
          if (rawPath && (rawPath.startsWith(pool.mountpoint) || (pool.id === "local" && rawPath.startsWith("/var/lib/")))) {
            ctMpRows.push(`<tr><td><strong>${esc(c.name)}</strong> (${esc(mpId)})</td><td><code>${esc(rawPath)} -> /${esc(mpDst)}</code></td><td><code>raw</code></td><td>${gb || 0} GiB</td></tr>`);
          }
        });
      }
      const rawVolRows = (state.poolVolumes || [])
        .filter((vol) => vol.format === "raw" || /\.raw$/i.test(vol.filename || ""))
        .map((vol) => `<tr>
          <td><code>${esc(vol.filename)}</code></td>
          <td>${vol.owner ? `<strong>${esc(vol.owner)}</strong>` : `<span class="badge warn">orphan</span>`}</td>
          <td><code>${esc(vol.format || "raw")}</code></td>
          <td>${formatBytes(vol.size_bytes || 0)}</td>
          <td>${vol.owner ? `<span class="muted-text">In use</span>` : `<button type="button" class="btn-danger btn-xs" data-vol-del="${esc(vol.filename)}" data-storage="${esc(pool.id)}">Remove</button>`}</td>
        </tr>`).join("");
      html = `<section class="panel"><div class="panel-head"><h2>CT Volumes on '${esc(pool.id)}'</h2>${renderTableFilter("tbl-ctvols", "Filter CT volumes...")}</div>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-ctvols" data-sort-col-idx="0">Container</th><th class="sortable-th" data-sort-tbody="tbl-ctvols" data-sort-col-idx="1">Rootfs / Volume</th><th class="sortable-th" data-sort-tbody="tbl-ctvols" data-sort-col-idx="2">Format</th><th class="sortable-th" data-sort-tbody="tbl-ctvols" data-sort-col-idx="3">Size / Used</th></tr></thead><tbody id="tbl-ctvols">
          ${poolCts.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td><code>${esc(c.rootfs_path)}</code></td><td><code>${(c.rootfs_path || "").endsWith(".raw") ? "raw (loop)" : "dir"}</code></td><td>${formatBytes(c.disk_used_bytes || 0)} / ${c.disk_total_bytes ? formatBytes(c.disk_total_bytes) : "-"}</td></tr>`).join("")}${ctMpRows.join("")}${!poolCts.length && !ctMpRows.length ? `<tr><td colspan="4">No CT volumes stored on '${esc(pool.id)}'.</td></tr>` : ""}
        </tbody></table></div>
        <div class="panel-head" style="margin-top:12px"><h3>Raw Volume Files on '${esc(pool.id)}'</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Owner</th><th>Format</th><th>Size</th><th>Action</th></tr></thead><tbody>
          ${rawVolRows || `<tr><td colspan="5">No raw CT volume files found in pool directory.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "snippets") {
      html = `<section class="panel"><div class="panel-head"><h2>Snippets on '${esc(pool.id)}'</h2></div>
        <form id="snippet-form" data-storage="${esc(pool.id)}" class="field-row" style="margin-bottom:12px;align-items:end;">
          <div class="field-group" style="margin:0;"><label>Filename</label><input name="name" placeholder="hookscript.sh or cloud-init.yml" required /></div>
          <div class="field-group" style="margin:0;flex:1;"><label>Content</label><textarea name="content" rows="3" placeholder="#!/bin/bash&#10;# hookscript or cloud-init user-data snippet" required style="font-family:monospace;"></textarea></div>
          <button class="btn-primary" type="submit">Save Snippet</button>
        </form>
        <div class="table-wrap"><table><thead><tr><th>Filename</th><th>Size</th><th>Actions</th></tr></thead><tbody>
          ${(state.snippets || []).map((s) => `<tr>
            <td><code>${esc(s.name)}</code></td>
            <td>${formatBytes(s.size_bytes || 0)}</td>
            <td style="white-space:nowrap;">
              <button type="button" class="btn-secondary btn-xs" data-snippet-view="${esc(s.name)}" data-storage="${esc(pool.id)}">View</button>
              <button type="button" class="btn-danger btn-xs" data-snippet-del="${esc(s.name)}" data-storage="${esc(pool.id)}">Remove</button>
            </td>
          </tr>`).join("") || `<tr><td colspan="3">No snippets on '${esc(pool.id)}'.</td></tr>`}
        </tbody></table></div></section>`;
    } else if (state.tab === "isos") {
      html = `<section class="panel"><div class="panel-head"><h2>ISO Images</h2>${renderTableFilter("tbl-isos", "Filter ISOs...")}</div>
        <form id="upload-iso-form" class="field-row" style="margin-bottom:10px;align-items:end;"><div class="field-group" style="margin:0;"><label>Upload ISO</label><input id="iso-file" name="file" type="file" accept=".iso,.img" required /></div><button type="submit" class="btn-primary" id="upload-iso-btn">Upload</button></form>
        <div id="upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div class="progress-fill" id="upload-bar-fill" style="width:0%"></div></div><span id="upload-bar-pct" class="muted">0%</span></div>
        <form id="download-iso-form" class="field-row" style="margin-bottom:12px;align-items:end;"><div class="field-group" style="margin:0;"><label>Download from URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="ubuntu.iso" /></div><button type="submit" class="btn-secondary">Download</button></form>
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-isos" data-sort-col-idx="0">Name</th><th class="sortable-th" data-sort-tbody="tbl-isos" data-sort-col-idx="1">Size</th><th>Action</th></tr></thead><tbody id="tbl-isos">${state.isos.map((i) => `<tr><td><code>${esc(i.name)}</code></td><td>${formatBytes(i.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-iso-del="${esc(i.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="3">No ISOs.</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "cttemplates") {
      const lq = (state.tplLocalSearch || "").toLowerCase();
      const filteredLocal = (state.localTemplates || []).filter((lt) => !lq || (lt.name || "").toLowerCase().includes(lq) || (lt.volid || "").toLowerCase().includes(lq));
      html = `<section class="panel"><div class="panel-head"><h2>CT Templates</h2>
        <div class="action-row">
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-upload">Upload</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-url">Download from URL</button>
          <button type="button" class="btn-primary btn-sm" id="open-ct-tpl-modal">Templates</button>
          <button type="button" class="btn-secondary btn-sm" data-toggle-drawer="tpl-oci">Pull OCI Image</button>
          <input id="ct-local-tpl-search" type="search" value="${esc(state.tplLocalSearch || "")}" placeholder="Search" aria-label="Filter local CT templates" style="min-height:28px;padding:0 8px;width:170px;" />
        </div></div>
        ${state.openDrawer === "tpl-upload" ? `<form id="upload-tpl-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload CT Template (.tar.xz / .tar.gz / .tar.zst)</label><input id="tpl-file" name="file" type="file" accept=".xz,.gz,.zst,.tar,.tgz" required /></div><button type="submit" id="upload-tpl-btn" class="btn-primary">Upload</button></form><div id="tpl-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="tpl-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="tpl-upload-bar-pct" class="muted">0%</span></div>` : ""}
        ${state.openDrawer === "tpl-url" ? `<form id="download-tpl-url-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Template URL</label><input name="url" type="url" required placeholder="https://..." /></div><div class="field-group" style="margin:0;"><label>Filename</label><input name="filename" required placeholder="debian-13-amd64.tar.xz" /></div><button type="submit" class="btn-primary">Download</button></form>` : ""}
        ${state.openDrawer === "tpl-oci" ? `<form id="pull-oci-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;flex:1;"><label>OCI Image Reference (docker.io / ghcr.io)</label><input name="image_ref" required placeholder="docker.io/library/alpine:latest" /></div><div class="field-group" style="margin:0;"><label>Filename (opt.)</label><input name="filename" placeholder="oci-alpine-latest.tar.gz" /></div><button type="submit" class="btn-primary">Pull OCI Image</button></form>` : ""}
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Date</th><th>Format</th><th>Size</th><th>Action</th></tr></thead>
        <tbody>${filteredLocal.map((lt) => `<tr><td><code>${esc(lt.volid || `${pool.id}:vztmpl/${lt.name}`)}</code></td><td>${lt.modified ? formatDateTime(lt.modified) : "-"}</td><td><code>${esc(lt.format)}</code></td><td>${formatBytes(lt.size_bytes)}</td><td><button type="button" class="btn-danger btn-xs" data-local-tpl-del="${esc(lt.name)}">Remove</button></td></tr>`).join("") || `<tr><td colspan="5">${lq ? "No matching CT templates." : `No CT templates downloaded yet. Click <strong>Templates</strong> to browse 130+ OS &amp; TurnKey images.`}</td></tr>`}</tbody></table></div></section>`;
    } else if (state.tab === "backups") {
      html = `<section class="panel"><div class="panel-head"><h2>All Backups (Restore / File-Level Restore / Encrypt / Remote Sync)</h2><div class="action-row">${renderTableFilter("tbl-backups", "Filter backups...")}<button type="button" class="btn-primary btn-xs" data-toggle-drawer="bak-upload">Upload Backup</button></div></div>
        ${state.openDrawer === "bak-upload" ? `<form id="upload-bak-form" class="drawer-form field-row" style="align-items:end;"><div class="field-group" style="margin:0;"><label>Upload Backup (.tar.zst / .vma.zst / .vma / .enc - Proxmox VM &amp; LXC + Cero VE)</label><input id="bak-file" name="file" type="file" accept=".zst,.gz,.xz,.tar,.tgz,.lzo,.vma,.enc" required /></div><button type="submit" id="upload-bak-btn" class="btn-primary">Upload</button></form><div id="bak-upload-bar-wrap" hidden style="margin:8px 0;"><div class="progress-bar"><div id="bak-upload-bar-fill" class="progress-fill" style="width:0%"></div></div><span id="bak-upload-bar-pct" class="muted">0%</span></div>` : ""}
        <div class="table-wrap"><table><thead><tr><th class="sortable-th" data-sort-tbody="tbl-backups" data-sort-col-idx="0">Archive</th><th class="sortable-th" data-sort-tbody="tbl-backups" data-sort-col-idx="1">Size</th><th class="sortable-th" data-sort-tbody="tbl-backups" data-sort-col-idx="2">Notes</th><th>Actions</th></tr></thead><tbody id="tbl-backups">${state.backups.map((b) => `<tr><td>${b.protected ? `${ico("lock", "ico-sm")} ` : ""}<code>${esc(b.name)}</code></td><td>${formatBytes(b.size_bytes)}</td><td>${esc(b.notes || "-")}</td><td><div class="action-row"><button type="button" class="btn-primary btn-xs" data-bak-restore="${esc(b.name)}">Restore</button><button type="button" class="btn-secondary btn-xs" data-bak-config="${esc(b.name)}">Show Config</button><button type="button" class="btn-secondary btn-xs" data-bak-verify="${esc(b.name)}">Verify</button><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(b.name)}/download${storageQS()}" download>Download</a><button type="button" class="btn-secondary btn-xs" data-bak-lock="${esc(b.name)}|${b.protected ? "0" : "1"}">${b.protected ? "Unlock" : "Lock"}</button><button type="button" class="btn-secondary btn-xs" data-bak-note="${esc(b.name)}">Note</button>${b.name.endsWith(".tar.zst") || b.name.endsWith(".tar.gz") ? `<button type="button" class="btn-secondary btn-xs" data-bak-files="${esc(b.name)}">File Restore</button>` : ""}${b.name.endsWith(".enc") ? "" : `<button type="button" class="btn-secondary btn-xs" data-bak-enc="${esc(b.name)}">Encrypt</button>`}<button type="button" class="btn-secondary btn-xs" data-bak-sync="${esc(b.name)}">Sync Remote</button>${b.protected ? "" : `<button type="button" class="btn-danger btn-xs" data-bak-del="${esc(b.name)}">Remove</button>`}</div></td></tr>`).join("") || `<tr><td colspan="4">No backups. Upload a <code>.tar.zst</code> / <code>vzdump-*.vma.zst</code> / <code>vzdump-lxc-*.tar.zst</code> archive or run a backup from a VM/CT.</td></tr>`}</tbody></table></div></section>
        ${state.backupFileArchive ? `<section class="panel"><div class="panel-head"><h2>File-Level Restore: <code>${esc(state.backupFileArchive)}</code></h2><button type="button" class="btn-secondary btn-xs" id="close-bak-files">Close</button></div>
          <div class="table-wrap" style="max-height:300px;overflow:auto;"><table><thead><tr><th>File Path inside Archive</th><th>Action</th></tr></thead><tbody>${(state.backupFiles || []).map((fp) => `<tr><td><code>${esc(fp)}</code></td><td><a class="btn-secondary btn-xs" href="/api/v1/backups/${encodeURIComponent(state.backupFileArchive)}/download-file?path=${encodeURIComponent(fp)}${storageQS() ? `&storage=${encodeURIComponent(state.scopeId)}` : ""}" download>Download</a></td></tr>`).join("") || `<tr><td colspan="2">No files listed.</td></tr>`}</tbody></table></div></section>` : ""}`;
    } else if (state.tab === "permissions") {
      html = renderObjectAclSection(`/storage/${pool.id}`, `Storage '${pool.id}' Permissions`);
    } else {
      const poolUsed = pool.total_bytes ? pool.used_bytes : (t?.disk_used_bytes || 0);
      const poolTotal = pool.total_bytes ? pool.total_bytes : (t?.disk_total_bytes || 0);
      const diskPct = pct(poolUsed, poolTotal);
      html = `<section class="panel"><div class="panel-head"><h2>Storage '${esc(pool.id)}' Summary</h2><span class="status-tag status-running">${esc(pool.kind)}</span></div>
        <div class="spec-grid" style="margin-bottom:12px;">
          <table class="kv-table"><tbody>
            <tr><td>Storage ID</td><td><strong>${esc(pool.id)}</strong></td></tr>
            <tr><td>Type</td><td><code>${esc(pool.kind)}</code></td></tr>
            <tr><td>Content</td><td>${esc(pool.content)}</td></tr>
          </tbody></table>
          <table class="kv-table"><tbody>
            <tr><td>Target / Export</td><td><code>${esc(pool.target)}</code></td></tr>
            <tr><td>Mountpoint</td><td><code>${esc(pool.mountpoint)}</code></td></tr>
            <tr><td>Usage</td><td>${formatBytes(poolUsed)} / ${formatBytes(poolTotal)} (${diskPct}%)</td></tr>
          </tbody></table>
        </div>
        <div class="bar"><div class="bar-fill" style="width:${diskPct}%"></div></div></section>`;
    }
  }

  return { html, heading };
}
