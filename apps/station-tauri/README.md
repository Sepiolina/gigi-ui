# Gembarq Station (`apps/station-tauri`)

Desktop runtime that runs verified `.gembarq.pkg` apps on factory PCs ([RFC-001 §10](../../docs/rfc/RFC-001-GEMBARQ.md#10-station-host-tauri-v2-ipc-behaviors--plugins)).

- `src-tauri/` (`gembarq-station` crate): a thin Tauri v2 shell. It registers one internal plugin, `gembarq-host`, whose commands forward to `gembarq-host` (`StationHost`). It adds the native Open/Save dialogs, OS drag-and-drop, the `gembarq-asset` URI scheme, kiosk mode, single instance and the rotating station log.
- `src/`: the webview. `Station.svelte` boots through `TauriHost` (`@gembarq/host-bridge`), shows the error screen or runs the app with `GembarqApp` (`@gembarq/runtime-svelte`), and applies package updates at a safe point.
- `capabilities/main.json` grants the window `gembarq-host:default` and nothing else: no `fs`, `shell`, `http` or `dialog` permissions.

## Try it locally

```sh
# 1. Build and pack a reference app (unsigned dev package).
cargo run -p gembarq-c -- pack --sequence 1 --out /tmp/gembarq/mes_station_rest.gembarq.pkg examples/mes_station_rest.gembarq

# 2. Start the mock REST server.
cargo run -p gembarq-mock-server -- 8080

# 3. Point the Station at a station.toml and run it.
GEMBARQ_STATION_TOML=/tmp/gembarq/station.toml pnpm --filter @gembarq/station-app tauri dev
```

A minimal `station.toml` for that setup:

```toml
station_id = "DEV-01"

[package]
source    = "local_file"
path      = "mes_station_rest.gembarq.pkg"
cache_dir = "cache"

[trust]
mode = "dev_unsigned"        # shows the UNSIGNED DEV PACKAGE pill; refused when GEMBARQ_ENV=production

[config]
mes_base_url  = "http://127.0.0.1:8080/api"
refresh_every = "5s"

[profiles.mes]
headers = { "X-Api-Key" = "dev" }
```

Relative paths are resolved against the folder of `station.toml`. Without `GEMBARQ_STATION_TOML` the Station reads `%ProgramData%\Gembarq\station.toml` (Windows) or `/etc/gembarq/station.toml` (Linux).

## Build installers

```sh
pnpm --filter @gembarq/station-app tauri build     # NSIS + MSI on Windows, .deb + AppImage on Linux
node scripts/bundle-size-report.mjs target/release/bundle
```

- Windows installers do not bundle WebView2 (`webviewInstallMode: skip`, D-12). IT pre-provisions the Evergreen runtime; without it the Station shows an error dialog.
- The `.deb` depends on `libwebkit2gtk-4.1-0`, ALSA and `fonts-thai-tlwg` (D-13).
- Build without the `dev-unsigned` feature (`cargo build -p gembarq-station --no-default-features`) for locked-down lines (D-27).

## Tests

- `cargo test -p gembarq-station`: commands on Tauri's mock runtime with the real ACL.
- `cargo test -p gembarq-host --test station`: boot, drops, Save As, assets and updates.
- `pnpm --filter @gembarq/station-app test` and `pnpm --filter @gembarq/host-bridge test`: shell and `TauriHost`.
