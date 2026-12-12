/* Cero VE Runtime Rebrand Overlay for Proxmox VE 9 Web UI (:8006) */
(function () {
  function applyCeroBranding() {
    if (document.title && document.title.includes("Proxmox")) {
      document.title = document.title.replace(/Proxmox Virtual Environment/gi, "Cero VE").replace(/Proxmox/gi, "Cero VE");
    }

    // Replace Proxmox logo images with CeroSphere mark
    document.querySelectorAll('img[src*="proxmox_logo"], img[src*="logo-128"]').forEach((img) => {
      if (!img.dataset.ceroBranded) {
        img.src = "/pve2/images/cero-logo.png";
        img.alt = "Cero VE";
        img.style.height = "26px";
        img.style.width = "auto";
        img.dataset.ceroBranded = "1";
      }
    });

    // Replace visible Proxmox brand text in headers/login dialogs
    document
      .querySelectorAll(".x-title-text, .x-toolbar-text, .x-component, .x-window-header-title-default")
      .forEach((el) => {
        if (el.children.length === 0 && el.textContent) {
          if (/Proxmox Virtual Environment/i.test(el.textContent)) {
            el.textContent = el.textContent.replace(/Proxmox Virtual Environment/gi, "Cero VE");
          } else if (/^Virtual Environment\s*/i.test(el.textContent.trim())) {
            el.textContent = el.textContent.replace(/Virtual Environment/i, "Cero VE");
          } else if (/Proxmox VE Login/i.test(el.textContent)) {
            el.textContent = "Cero VE Login";
          }
        }
      });

    // Hide Subscription entries in navigation trees
    document.querySelectorAll(".x-grid-item").forEach((row) => {
      const text = (row.textContent || "").trim();
      if (text === "Subscription") {
        row.classList.add("cero-hide-sub");
      }
    });
  }

  const observer = new MutationObserver(() => applyCeroBranding());
  window.addEventListener("DOMContentLoaded", () => {
    applyCeroBranding();
    observer.observe(document.body, { childList: true, subtree: true });
  });
  setInterval(applyCeroBranding, 2000);
})();
