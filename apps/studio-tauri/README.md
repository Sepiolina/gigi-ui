# Gembarq Studio (`apps/studio-tauri`)

Desktop shell for the Gembarq Studio IDE (`@gembarq/studio-ide`, [RFC-001 §8](../../docs/rfc/RFC-001-GEMBARQ.md#8-gembarq-studio--visual--text-bi-directional-sync)).
The same frontend also runs in a plain browser (dev mode, D-01).

- `src/` — frontend entry: picks the host (Tauri, browser or memory), starts the engine worker
  (`gembarq-wasm` web build) and mounts `Studio`.
- `src-tauri/` — Tauri v2 app with the internal `gembarq-studio` plugin: native Open / Save As
  dialogs, saves with a BLAKE3 conflict check and atomic rename, and a watcher that reports
  edits made outside Studio (`src/files.rs`).
- `src/templates/new_app.gembarq` — one-station template (`?example=new_app`).
- `preview.html` + `src/preview.ts` — the Live Preview page Studio loads in an iframe (RFC-001 §8.5).
- `src-tauri/src/testserver.rs` — requests to real test servers (RFC-001 §8.5, A-52): Test request and
  Live mode. The addresses and keys are in `test-servers.json` in the user's Gembarq folder.
- `src-tauri/src/update.rs` — updates of Studio from the latest GitHub release (RFC-001 §8.1, A-77).
- `src-tauri/src/publish.rs` — Publish: build + pack + sign → folder or LAN share.
- `e2e/` — Playwright suite in browser dev mode. `canvas-sheet.spec.ts` builds a scan station
  with the Layout Canvas, Inspector and Event Sheet only and compares the text with
  `e2e/golden/scan_station.gembarq` (`UPDATE_GOLDEN=1`, or `pnpm goldens --e2e` from the root, rewrites it).

## Running

From the repository root, `pnpm dev` does the first two steps below and rebuilds the engine
when the Rust code changes; `pnpm e2e` runs the Playwright suite.

```text
node scripts/build-wasm.mjs                       # once, and after compiler changes (pnpm wasm)
pnpm --filter @gembarq/studio-app dev              # browser dev mode on http://localhost:1430
                                                  #   ?example=mes_station_rest opens a reference app in memory
                                                  #   ?example=new_app opens a one-station template
pnpm --filter @gembarq/studio-app tauri dev        # desktop shell
pnpm --filter @gembarq/studio-app tauri build      # installers (after build-wasm)
pnpm --filter @gembarq/studio-app e2e              # Playwright (PW_CHROMIUM_PATH=… to use a local Chromium)
```

`gembarq-studio path/to/app.gembarq` opens a file at start.
