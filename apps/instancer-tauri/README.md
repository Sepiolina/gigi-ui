# Gembarq Instancer (`apps/instancer-tauri`)

Desktop runtime that runs verified `.gembarq.pkg` apps on factory PCs ([RFC-001 §10](../../docs/rfc/RFC-001-GEMBARQ.md#10-instancer-host-tauri-v2-ipc-behaviors--plugins)).

- `src-tauri/` (`gembarq-instancer` crate): a thin Tauri v2 shell. It registers one internal plugin, `gembarq-host`, whose commands forward to `gembarq-host` (`InstancerHost`). It adds the native Open/Save dialogs, OS drag-and-drop, the `gembarq-asset` URI scheme, kiosk mode, single instance and the rotating instancer log.
- `src/`: the webview. `Instancer.svelte` boots through `TauriHost` (`@gembarq/host-bridge`), shows the error screen or runs the app with `GembarqApp` (`@gembarq/runtime-svelte`), and applies package updates at a safe point.
- `capabilities/main.json` grants the window `gembarq-host:default` and nothing else: no `fs`, `shell`, `http` or `dialog` permissions.

## Try it locally

```sh
# 1. Build and pack a reference app (unsigned dev package).
cargo run -p gembarq-c -- pack --sequence 1 --out /tmp/gembarq/mes_station_rest.gembarq.pkg examples/mes_station_rest.gembarq

# 2. Start the mock REST server.
cargo run -p gembarq-mock-server -- 8080

# 3. Point the Instancer at a instancer.toml and run it.
GEMBARQ_INSTANCER_TOML=/tmp/gembarq/instancer.toml pnpm --filter @gembarq/instancer-app tauri dev
```

A minimal `instancer.toml` for that setup:

```toml
instancer_id = "DEV-01"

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

A profile signs in with `headers`, with `bearer = "env:MES_TOKEN"`, or with a user name and password: `basic = { user = "station-7", password = "env:MES_PASSWORD" }` (A-64; not together with `bearer`). `env:NAME` reads an environment variable of the PC and `file:PATH` a file.

Relative paths are resolved against the folder of `instancer.toml`. Without `GEMBARQ_INSTANCER_TOML` the Instancer reads `%ProgramData%\Gembarq\instancer.toml` (Windows) or `/etc/gembarq/instancer.toml` (Linux).

## Language

`language = "th"` at the top of `instancer.toml` sets the language that operators see first. An app needs translations for its own texts; Gembarq's own ("Browse…", "Hold for 3 seconds") come in English and Thai. Without the line, an app starts in the language it is written in. Operators can change it on a screen that has a `LanguagePicker`.

## Logs

The Instancer writes one rotating log, `instancer.log`, with its own lines and the app's: the author's `log.info("…")` lines (category `app`), app start and screens (`screen`), events that ran, were ignored while busy or failed (`event`) and API calls with endpoint, status and time (`api`; never request or response bodies). Fields whose name looks secret (`password`, `token`, `api_key`, `authorization`, …) are written as `[redacted]`. Settings live in `instancer.toml`, all optional. Studio writes these lines for you: **Help → Where logs go…**, or the same button in the Timeline.

```toml
[log]
level       = "info"         # off | error | warn | info | debug | trace (default info)
folder      = 'D:\Gembarq\logs' # {instancer_id} in it is this PC's ID; default: %LOCALAPPDATA%\com.gembarq.instancer\logs, ~/.local/share/com.gembarq.instancer/logs
max_file_mb = 10             # rotate at this size (1–1024)
keep_files  = 10             # rotated files kept besides the current one (1–1000)
format      = "text"         # text | json (one object per line, for log collectors)

[log.categories]             # per category, overriding `level`
api   = "debug"
event = "warn"

[log.send]                   # also send the lines to a shared folder
to         = '\\nas01\gembarq\logs'
prefix     = "{instancer_id}_" # in front of every file name
new_folder = "month"         # none | day | month | year (default none)

[outbox]                     # where files and log lines wait while their folder is away
dir    = 'D:\Gembarq\outbox' # default: %ProgramData%\Gembarq\outbox, /var/lib/gembarq/outbox
max_mb = 1024
```

A text line reads `2026-12-20T14:55:01.123Z INFO  [api] Mes.login answered 200 in 42 ms api=Mes app="MES Station (REST)" endpoint=login event=login method=POST ms=42 screen=Login status=200`. The levels are sent to the app at boot, so lines a level would drop never cross the IPC boundary. A broken `[log]` section stops the boot like any other config error; logging itself falls back to the defaults so the error is logged. Studio's Preview shows the same lines in its **Timeline**.

**Sending the log to a share.** With `[log.send]` the PC keeps its own `instancer.log` and also adds the lines to `<to>\2026-12\LINE01-ST07_instancer_2026-12-26.log`, a file per day. Folders and files go by the time in the lines, which is UTC. `{instancer_id}` must be in `to` or `prefix` when PCs share a folder, because two PCs must never write the same file. While the share is away the lines wait in the outbox, also after a restart; when it is full, the oldest log lines go first. This is the better choice for a network: `folder` below is chosen once, at the start.

**Files that wait.** An app's `Folder` with `when_away: "keep"` uses the same outbox. The Instancer tries again every 10 seconds, oldest first, and says in the log when files start to wait and when they were sent.

- The folder itself must exist: a PC never makes it, because a missing one means that the share is away. On Linux an unmounted share still leaves an empty folder, so point at a folder *inside* the share (`/mnt/nas/gembarq`).
- If the PC loses power while it sends, a line or file can arrive twice. It is never lost.
- When the outbox is full, an app's save fails and the app is told. Nothing that waits is thrown away for it.
- Two Instancers on one PC need an `[outbox] dir` each if their folders differ.

**A log folder on the network.** Write `folder = '\\nas01\gembarq\logs\{instancer_id}'`: each PC then has its own folder on the share, and the same lines suit every PC. Two PCs must never write the same file. A character of the ID that a folder name cannot have becomes `_`.

**When the folder cannot be used** (the network is down, the drive is missing, no right to write), the Instancer still starts. It logs to the usual folder and the first line says why; if that one fails too, it runs without log files. The folder in use shows when you point at the PC's ID in the window's bar, and on the error screen. The folder is chosen when the Instancer starts, so restart it once the share is back.

## Build installers

```sh
pnpm --filter @gembarq/instancer-app tauri build     # NSIS + MSI on Windows, .deb + AppImage on Linux
node scripts/bundle-size-report.mjs target/release/bundle
```

- Windows installers do not bundle WebView2 (`webviewInstallMode: skip`, D-12). IT pre-provisions the Evergreen runtime; without it the Instancer shows an error dialog.
- The `.deb` depends on `libwebkit2gtk-4.1-0`, ALSA and `fonts-thai-tlwg` (D-13).
- Build without the `dev-unsigned` feature (`cargo build -p gembarq-instancer --no-default-features`) for locked-down lines (D-27).

## Tests

- `cargo test -p gembarq-instancer`: commands on Tauri's mock runtime with the real ACL.
- `cargo test -p gembarq-host --test instancer`: boot, drops, Save As, assets and updates.
- `pnpm --filter @gembarq/instancer-app test` and `pnpm --filter @gembarq/host-bridge test`: shell and `TauriHost`.
