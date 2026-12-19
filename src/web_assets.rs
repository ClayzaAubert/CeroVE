/// Embedded static web UI assets shared by `cero-proxy` and `cero-daemon`.
/// Returns `(content_type, bytes, immutable_cache)`.
pub fn lookup(path: &str) -> Option<(&'static str, &'static [u8], bool)> {
    match path {
        "/" | "/index.html" => Some(("text/html; charset=utf-8", include_bytes!("assets/index.html"), false)),
        "/assets/app.css" => Some(("text/css; charset=utf-8", include_bytes!("assets/app.css"), false)),
        "/assets/app.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/app.js"), false)),
        "/assets/ui/core.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/core.js"), false)),
        "/assets/ui/charts.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/charts.js"), false)),
        "/assets/ui/console.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/console.js"), false)),
        "/assets/ui/tree.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/tree.js"), false)),
        "/assets/ui/views_dc.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/views_dc.js"), false)),
        "/assets/ui/views_node.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/views_node.js"), false)),
        "/assets/ui/views_vm.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/views_vm.js"), false)),
        "/assets/ui/views_ct.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/views_ct.js"), false)),
        "/assets/ui/views_storage.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/views_storage.js"), false)),
        "/assets/ui/row_editor.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/row_editor.js"), false)),
        "/assets/ui/wizards.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/wizards.js"), false)),
        "/assets/ui/events_dc.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/events_dc.js"), false)),
        "/assets/ui/events_node.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/events_node.js"), false)),
        "/assets/ui/events_guest.js" => Some(("application/javascript; charset=utf-8", include_bytes!("assets/ui/events_guest.js"), false)),
        "/assets/logo.png" => Some(("image/png", include_bytes!("assets/logo.png"), true)),
        "/assets/open-sans-latin.woff2" => Some(("font/woff2", include_bytes!("assets/open-sans-latin.woff2"), true)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::lookup;

    #[test]
    fn embedded_web_assets_resolve() {
        let js_paths = [
            "/assets/app.js",
            "/assets/ui/core.js",
            "/assets/ui/charts.js",
            "/assets/ui/console.js",
            "/assets/ui/tree.js",
            "/assets/ui/views_dc.js",
            "/assets/ui/views_node.js",
            "/assets/ui/views_vm.js",
            "/assets/ui/views_ct.js",
            "/assets/ui/views_storage.js",
            "/assets/ui/row_editor.js",
            "/assets/ui/wizards.js",
            "/assets/ui/events_dc.js",
            "/assets/ui/events_node.js",
            "/assets/ui/events_guest.js",
        ];
        for p in js_paths {
            let (ct, body, imm) = lookup(p).expect("missing js asset");
            assert_eq!(ct, "application/javascript; charset=utf-8");
            assert!(!body.is_empty());
            assert!(!imm);
        }
        assert!(!lookup("/").unwrap().1.is_empty());
        assert!(!lookup("/assets/app.css").unwrap().1.is_empty());
        assert!(lookup("/assets/logo.png").unwrap().2);
        assert!(lookup("/assets/open-sans-latin.woff2").unwrap().2);
        assert!(lookup("/assets/nonexistent.js").is_none());
    }
}
