# GIGI Studio (`apps/studio-tauri`)

Desktop shell for the GIGI Studio IDE (`@gigiui/studio-ide`, [RFC-001 §8](../../docs/rfc/RFC-001-GIGI-UI.md#8-gigi-studio--visual--text-bi-directional-sync)).
The same frontend also runs in a plain browser (dev mode, D-01).

- `src/` — frontend entry: picks the host (Tauri, browser or memory), starts the engine worker
  (`gigiui-wasm` web build) and mounts `Studio`.
- `src-tauri/` — Tauri v2 app with the internal `gigi-studio` plugin: native Open / Save As
  dialogs, saves with a BLAKE3 conflict check and atomic rename, and a watcher that reports
  edits made outside Studio (`src/files.rs`).
- `e2e/` — Playwright suite in browser dev mode.

## Running

```text
node scripts/build-wasm.mjs                       # once, and after compiler changes
pnpm --filter @gigiui/studio-app dev              # browser dev mode on http://localhost:1430
                                                  #   ?example=mes_station_rest opens a reference app in memory
pnpm --filter @gigiui/studio-app tauri dev        # desktop shell
pnpm --filter @gigiui/studio-app tauri build      # installers (after build-wasm)
pnpm --filter @gigiui/studio-app e2e              # Playwright (PW_CHROMIUM_PATH=… to use a local Chromium)
```

`gigi-studio path/to/app.gigiui` opens a file at start.
