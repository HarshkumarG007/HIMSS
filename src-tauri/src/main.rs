#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! HospitalOS — DEMO Hardened Tauri 2 Thin Client (unsigned; unvalidated; ADR-033).
//!
//! Security boundaries:
//!  - Zero local database or PHI storage on the endpoint.
//!  - Navigation strictly restricted to the configured HTTPS hospital LAN hostname (port 443, no userinfo).
//!  - `withGlobalTauri = false` and least-privilege `core:default` capabilities only.
//!  - `on_navigation` and `on_new_window` attached to `WebviewWindowBuilder` (Tauri v2 API).

use tauri::{webview::NewWindowResponse, WebviewUrl, WebviewWindowBuilder};
use url::Url;

const DEFAULT_ALLOWED_HOST: &str = "himss.lan";
const WINDOW_TITLE: &str = "HospitalOS — DEMO (Unvalidated Thin Client)";

fn is_valid_hostname(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 || host.starts_with('.') || host.ends_with('.') {
        return false;
    }
    host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

fn is_allowed_navigation(target: &Url, allowed_host: &str) -> bool {
    if target.scheme() != "https" {
        return false;
    }
    if !target.username().is_empty() || target.password().is_some() {
        return false;
    }
    if let Some(port) = target.port() {
        if port != 443 {
            return false;
        }
    }
    matches!(target.host_str(), Some(h) if h.eq_ignore_ascii_case(allowed_host))
}

fn main() {
    let allowed_host = std::env::var("HIMSS_LAN_HOST")
        .unwrap_or_else(|_| DEFAULT_ALLOWED_HOST.to_string())
        .trim()
        .to_ascii_lowercase();
    assert!(
        is_valid_hostname(&allowed_host),
        "HIMSS_LAN_HOST must be a bare DNS hostname"
    );
    let start_url = Url::parse(&format!("https://{allowed_host}/dashboard"))
        .expect("Valid HIMSS_LAN_HOST required");

    let nav_host = allowed_host.clone();
    tauri::Builder::default()
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(start_url.clone()))
                .title(WINDOW_TITLE)
                .inner_size(1280.0, 840.0)
                .min_inner_size(900.0, 640.0)
                .on_navigation(move |nav_url| is_allowed_navigation(nav_url, &nav_host))
                .on_new_window(|_url, _features| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running HospitalOS DEMO thin-client application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_bare_rfc1123_hostnames() {
        assert!(is_valid_hostname(DEFAULT_ALLOWED_HOST));
        assert!(is_valid_hostname("himss.lan"));
        assert!(is_valid_hostname("opd-1.hospital.internal"));
        assert!(!is_valid_hostname(""));
        assert!(!is_valid_hostname(".himss.lan"));
        assert!(!is_valid_hostname("himss.lan."));
        assert!(!is_valid_hostname("-himss.lan"));
        assert!(!is_valid_hostname("himss-.lan"));
        assert!(!is_valid_hostname("https://himss.lan"));
        assert!(!is_valid_hostname("himss.lan:443"));
        assert!(!is_valid_hostname("himss lan"));
        assert!(!is_valid_hostname(&"a".repeat(64)));
        assert!(!is_valid_hostname(&format!("{}.lan", "a".repeat(251))));
    }

    #[test]
    fn enforces_https_port_443_bare_host_navigation_allowlist() {
        let ok = Url::parse("https://himss.lan/dashboard").unwrap();
        assert!(is_allowed_navigation(&ok, "himss.lan"));
        let ok_case_port = Url::parse("https://HIMSS.LAN:443/patients").unwrap();
        assert!(is_allowed_navigation(&ok_case_port, "himss.lan"));

        for blocked in [
            "http://himss.lan/dashboard",
            "https://himss.lan:8443/dashboard",
            "https://user:pass@himss.lan/dashboard",
            "https://user@himss.lan/dashboard",
            "https://evil.example/dashboard",
            "https://himss.lan.evil.example/dashboard",
            "javascript:alert(1)",
            "file:///etc/passwd",
        ] {
            let parsed = Url::parse(blocked).unwrap();
            assert!(!is_allowed_navigation(&parsed, "himss.lan"), "expected blocked: {blocked}");
        }
    }

    #[test]
    fn enforces_neutral_demo_window_title_and_clean_utf8() {
        assert!(WINDOW_TITLE.contains("HospitalOS"));
        assert!(WINDOW_TITLE.contains("DEMO"));
        assert!(WINDOW_TITLE.contains("Unvalidated"));
        assert!(!WINDOW_TITLE.to_ascii_lowercase().contains("himss"));
        assert!(!WINDOW_TITLE.contains('\u{00e2}'));
        assert!(WINDOW_TITLE.contains('\u{2014}'));
    }
}
