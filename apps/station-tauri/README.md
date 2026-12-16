# GIGI Station (`apps/station-tauri`)

Desktop client runtime for executing verified `.gigiui.pkg` applications on factory workstations.

- Frontend entry stub is scaffolded in **PR-01**.
- Thin Tauri v2 Rust adapter (`src-tauri`, delegating to `crates/gigiui-host`) and installer bundles are added in **PR-12** ([RFC-001 §10](../../docs/rfc/RFC-001-GIGI-UI.md#10-station-host-tauri-v2-ipc-behaviors--plugins)).
