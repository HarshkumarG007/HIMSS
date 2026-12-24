# HIMSS Desktop Thin Client (Tauri 2 — Windows & macOS, ADR-033)

> **Scaffold Only:** This directory contains the hardened Tauri 2 configuration for a
> **zero-PHI thin client** connecting strictly over HTTPS to the facility's authoritative LAN
> server (`HIMSS_LAN_HOST`, default `himss.lan`). It does **not** bundle a local database or
> store patient records on disk.

## Build Prerequisites (Out-of-Band)

- Rust toolchain (`rustup`), Tauri CLI (`cargo install tauri-cli --version ^2`), WebView2 (Windows)
  or Xcode Command Line Tools (macOS).
- Production distribution **requires** Windows Authenticode / EV code signing and Apple Developer
  ID signing + notarization before installing on hospital endpoints.
- Install the hospital's internal Caddy root certificate (`root.crt`) into the OS trust store so
  WebView enforces strict TLS without disabling certificate verification.
