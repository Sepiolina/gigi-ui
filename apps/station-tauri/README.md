# GIGI Station (`apps/station-tauri`)

Desktop runtime that runs verified `.gigiui.pkg` apps on factory PCs ([RFC-001 §10](../../docs/rfc/RFC-001-GIGI-UI.md#10-station-host-tauri-v2-ipc-behaviors--plugins)).

- `src-tauri/` (`gigi-station` crate): a thin Tauri v2 shell. It registers one internal plugin, `gigi-host`, whose commands forward to `gigiui-host` (`StationHost`). It adds the native Open/Save dialogs, OS drag-and-drop, the `gigi-asset` URI scheme, kiosk mode, single instance and the rotating station log.
- `src/`: the webview. `Station.svelte` boots through `TauriHost` (`@gigiui/host-bridge`), shows the error screen or runs the app with `GigiApp` (`@gigiui/runtime-svelte`), and applies package updates at a safe point.
- `capabilities/main.json` grants the window `gigi-host:default` and nothing else: no `fs`, `shell`, `http` or `dialog` permissions.

## Try it locally

```sh
# 1. Build and pack a reference app (unsigned dev package).
cargo run -p gigiui-c -- pack --sequence 1 --out /tmp/gigi/mes_station_rest.gigiui.pkg examples/mes_station_rest.gigiui

# 2. Start the mock REST server.
cargo run -p gigiui-mock-server -- 8080

# 3. Point the Station at a station.toml and run it.
GIGI_STATION_TOML=/tmp/gigi/station.toml pnpm --filter @gigiui/station-app tauri dev
```

A minimal `station.toml` for that setup:

```toml
station_id = "DEV-01"

[package]
source    = "local_file"
path      = "mes_station_rest.gigiui.pkg"
cache_dir = "cache"

[trust]
mode = "dev_unsigned"        # shows the UNSIGNED DEV PACKAGE pill; refused when GIGI_ENV=production

[config]
mes_base_url  = "http://127.0.0.1:8080/api"
refresh_every = "5s"

[profiles.mes]
headers = { "X-Api-Key" = "dev" }
```

Relative paths are resolved against the folder of `station.toml`. Without `GIGI_STATION_TOML` the Station reads `%ProgramData%\GIGI\station.toml` (Windows) or `/etc/gigi/station.toml` (Linux).

## Build installers

```sh
pnpm --filter @gigiui/station-app tauri build     # NSIS + MSI on Windows, .deb + AppImage on Linux
node scripts/bundle-size-report.mjs target/release/bundle
```

- Windows installers do not bundle WebView2 (`webviewInstallMode: skip`, D-12). IT pre-provisions the Evergreen runtime; without it the Station shows an error dialog.
- The `.deb` depends on `libwebkit2gtk-4.1-0`, ALSA and `fonts-thai-tlwg` (D-13).
- Build without the `dev-unsigned` feature (`cargo build -p gigi-station --no-default-features`) for locked-down lines (D-27).

## Tests

- `cargo test -p gigi-station`: commands on Tauri's mock runtime with the real ACL.
- `cargo test -p gigiui-host --test station`: boot, drops, Save As, assets and updates.
- `pnpm --filter @gigiui/station-app test` and `pnpm --filter @gigiui/host-bridge test`: shell and `TauriHost`.
