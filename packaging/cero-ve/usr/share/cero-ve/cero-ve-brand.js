/* Cero VE Lightweight Rebrand Overlay for Proxmox VE 9 (:8006)
 * Uses native proxmox-dark theme and debounced, non-intrusive DOM branding
 * so ExtJS login & summary rendering never stalls.
 */
(function () {
  // Default to PVE 9 native dark theme on first visit so icons/charts/login render cleanly
  if (!document.cookie.includes("PVEThemeCookie=")) {
    document.cookie = "PVEThemeCookie=proxmox-dark; path=/; max-age=31536000; SameSite=Lax";
  }

  let timer = null;

  function applyCeroBranding() {
    if (document.title && /Proxmox/i.test(document.title)) {
      document.title = document.title
        .replace(/Proxmox Virtual Environment/gi, "Cero VE")
        .replace(/Proxmox/gi, "Cero VE");
    }

    document.querySelectorAll('img[src*="proxmox_logo"], img[src*="logo-128"]').forEach((img) => {
      if (!img.dataset.ceroBranded) {
        img.src = "/pve2/images/cero-logo.png";
        img.alt = "Cero VE";
        img.style.height = "26px";
        img.style.width = "auto";
        img.dataset.ceroBranded = "1";
      }
    });

    // Only touch exact header/window title spans, never generic .x-component nodes
    document
      .querySelectorAll(".x-window-header-title-default > .x-title-text, #versioninfo")
      .forEach((el) => {
        if (el.textContent && /Proxmox|Virtual Environment/i.test(el.textContent)) {
          el.textContent = el.textContent
            .replace(/Proxmox VE Login/gi, "Cero VE Login")
            .replace(/Proxmox Virtual Environment/gi, "Cero VE")
            .replace(/Virtual Environment/gi, "Cero VE");
        }
      });

    // Hide Subscription menu entry in left tree
    document.querySelectorAll(".x-tree-node-text").forEach((span) => {
      if (span.textContent && span.textContent.trim() === "Subscription") {
        const row = span.closest("table.x-grid-item");
        if (row) row.classList.add("cero-hide-sub");
      }
    });
  }

  function scheduleBranding() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(applyCeroBranding, 250);
  }

  window.addEventListener("load", () => {
    setTimeout(applyCeroBranding, 400);
    setTimeout(applyCeroBranding, 1500);
  });
  window.addEventListener("hashchange", scheduleBranding);
  document.addEventListener("click", scheduleBranding, true);
})();
