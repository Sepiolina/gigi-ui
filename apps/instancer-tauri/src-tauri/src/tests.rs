//! Command tests on Tauri's mock runtime (RFC-001 §13.5): the real ACL from `capabilities/` and
//! the real `gembarq-host` plugin, driven through IPC requests.

use std::sync::Arc;
use std::time::Duration;

use gembarq_host::instancer::BootOptions;
use gembarq_host::{HttpLimits, InstancerHost, NullSink};
use serde_json::{Value, json};
use tauri::Manager;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};

fn app(
    config_path: std::path::PathBuf,
    temp: &std::path::Path,
) -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let host = Arc::new(InstancerHost::new(BootOptions {
        config_path,
        gembarq_env: None,
        temp_root: temp.join("tmp"),
        audio: Arc::new(NullSink::default()),
        limits: HttpLimits::default(),
        watch_poll: Duration::from_millis(50),
    }));
    let app = mock_builder()
        .plugin(crate::plugin(host))
        .build(tauri::generate_context!())
        .expect("mock app");
    let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
        .build()
        .expect("main window");
    (app, window)
}

fn call(window: &WebviewWindow<MockRuntime>, cmd: &str, body: Value) -> Result<Value, Value> {
    respond(window, cmd, body).map(|b| match b {
        InvokeResponseBody::Json(s) => serde_json::from_str(&s).unwrap(),
        InvokeResponseBody::Raw(r) => serde_json::from_slice(&r).unwrap_or(Value::Null),
    })
}

/// A command that answers with raw bytes.
fn call_raw(window: &WebviewWindow<MockRuntime>, cmd: &str, body: Value) -> Vec<u8> {
    match respond(window, cmd, body).unwrap() {
        InvokeResponseBody::Raw(r) => r,
        InvokeResponseBody::Json(s) => panic!("not raw: {s}"),
    }
}

fn respond(
    window: &WebviewWindow<MockRuntime>,
    cmd: &str,
    body: Value,
) -> Result<InvokeResponseBody, Value> {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: format!("plugin:gembarq-host|{cmd}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            // The app's own origin: WebView2 serves it as `http://tauri.localhost`.
            url: if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            }
            .parse()
            .unwrap(),
            body: InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
}

/// The log goes where `[log] folder` says, and the error screen can say where that is (A-75).
#[test]
fn log_files_go_to_the_chosen_folder_and_the_webview_knows_it() {
    let temp = tempfile::tempdir().unwrap();
    let logs = temp.path().join("share").join("LINE01");
    let (app, window) = app(temp.path().join("missing.toml"), temp.path());
    let nas = temp.path().join("nas");
    std::fs::create_dir(&nas).unwrap();
    let config = gembarq_host::logging::LogConfig {
        folder: Some(logs.clone()),
        send: Some(gembarq_host::logging::LogSend {
            root: nas.clone(),
            into: vec!["LINE01".into()],
            prefix: String::new(),
            new_folder: Default::default(),
        }),
        ..Default::default()
    };
    let place = crate::start_logging(app.handle(), &config, &temp.path().join("outbox"));
    assert_eq!(place.folder.as_deref(), Some(logs.as_path()));
    assert_eq!(place.problem, None);
    app.state::<Arc<InstancerHost>>().set_log_place(place);

    let err = call(&window, "boot", json!({})).unwrap_err();
    assert_eq!(err["logFolder"], logs.display().to_string());
    assert!(err.get("logProblem").is_none(), "{err}");
    log::logger().flush();
    let text = std::fs::read_to_string(logs.join("instancer.log")).unwrap();
    assert!(text.contains("boot failed"), "{text}");
    // Another folder gets the same lines a little later (A-76).
    let sent = || {
        let file = std::fs::read_dir(nas.join("LINE01"))
            .ok()?
            .flatten()
            .next()?;
        std::fs::read_to_string(file.path()).ok()
    };
    let start = std::time::Instant::now();
    while !sent().is_some_and(|t| t.contains("boot failed")) {
        assert!(start.elapsed() < std::time::Duration::from_secs(30));
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

#[test]
fn boot_error_reaches_the_webview() {
    let temp = tempfile::tempdir().unwrap();
    let (_app, window) = app(temp.path().join("missing.toml"), temp.path());
    let err = call(&window, "boot", json!({})).unwrap_err();
    assert_eq!(err["stage"], "config", "{err}");
    assert!(
        err["configPath"]
            .as_str()
            .unwrap()
            .ends_with("missing.toml")
    );

    // Commands before a successful boot are refused, not panics.
    let err = call(
        &window,
        "scope_open",
        json!({ "scopeId": "app", "parent": null }),
    )
    .unwrap_err();
    assert!(err.as_str().unwrap().contains("has not started"), "{err}");
}

#[test]
fn unknown_commands_are_rejected() {
    let temp = tempfile::tempdir().unwrap();
    let (_app, window) = app(temp.path().join("missing.toml"), temp.path());
    assert!(call(&window, "fs_read", json!({})).is_err());
}

#[test]
fn assets_base_matches_the_platform_scheme() {
    let base = crate::commands::assets_base("blake3:abcd");
    if cfg!(windows) {
        assert_eq!(base, "http://gembarq-asset.localhost/abcd/");
    } else {
        assert_eq!(base, "gembarq-asset://localhost/abcd/");
    }
}

/// Packs Reference App 1's golden IR as an unsigned dev package.
fn reference_package() -> Vec<u8> {
    let snap = include_str!("../../../../tests/fixtures/ir/mes_station_rest.snap");
    let ir_json = &snap[snap.find("\n{").expect("snapshot body") + 1..];
    let ir: gembarq_ir::IrApp = serde_json::from_str(ir_json).expect("golden IR");
    let canonical = gembarq_ir::to_jcs(&ir).expect("jcs");
    let opts = gembarq_pkg::PackOptions {
        name: "mes_station_rest".into(),
        sequence: 1,
        created_at: "2026-12-17T00:00:00Z".into(),
        expires_at: None,
        compiler_version: gembarq_host::instancer::RUNTIME_VERSION.into(),
        source: None,
        assets: [("img/logo.png".to_string(), b"png".to_vec())].into(),
    };
    gembarq_pkg::build_package(&ir, &canonical, &opts)
        .expect("package")
        .1
        .to_bytes()
}

#[test]
fn boots_reference_app_and_runs_commands() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let server = rt.block_on(gembarq_mock_server::spawn());
    let temp = tempfile::tempdir().unwrap();
    std::fs::write(temp.path().join("app.gembarq.pkg"), reference_package()).unwrap();
    std::fs::create_dir_all(temp.path().join("inbox")).unwrap();
    std::fs::write(
        temp.path().join("instancer.toml"),
        format!(
            r#"instancer_id = "LINE01-ST07"

[package]
source = "local_file"
path = "app.gembarq.pkg"
cache_dir = "cache"

[trust]
mode = "dev_unsigned"

[config]
mes_base_url = "{}/api"

[profiles.mes]
headers = {{ "X-Api-Key" = "k" }}

[watch]
allowed_dirs = {{ drop_dir = "inbox" }}

[records]
dir = "records"

[outbox]
dir = "outbox"

[folders]
logs = {{ path = "logs", choose = false }}
archive = {{ path = "archive", write = true }}

[log]
level = "warn"

[log.categories]
api = "debug"
"#,
            server.url()
        ),
    )
    .unwrap();
    for dir in ["logs", "archive"] {
        std::fs::create_dir_all(temp.path().join(dir)).unwrap();
    }
    std::fs::write(temp.path().join("logs/run.csv"), b"12 \xB0C").unwrap();
    std::fs::write(temp.path().join("logs/notes.txt"), "x").unwrap();
    let (_app, window) = app(temp.path().join("instancer.toml"), temp.path());

    let info = call(&window, "boot", json!({})).unwrap();
    assert_eq!(info["trust"]["level"], "dev_unsigned");
    assert_eq!(info["package"]["name"], "mes_station_rest");
    assert_eq!(info["ir"]["app"]["name"], "MES Station (REST)");
    // A-38: the app gets the levels of its log categories.
    assert_eq!(info["logLevels"]["app"], "warn");
    assert_eq!(info["logLevels"]["api"], "debug");
    assert!(info["logLevels"].get("host").is_none());
    let base = info["assetsBase"].as_str().unwrap();
    assert!(
        base.contains(
            info["package"]["digest"]
                .as_str()
                .unwrap()
                .trim_start_matches("blake3:")
        )
    );

    call(
        &window,
        "scope_open",
        json!({ "scopeId": "app", "parent": null }),
    )
    .unwrap();
    call(
        &window,
        "scope_open",
        json!({ "scopeId": "station:Scan#1", "parent": "app" }),
    )
    .unwrap();
    let res = call(
        &window,
        "http_request",
        json!({ "spec": {
            "reqId": 1, "scopeId": "station:Scan#1", "api": "Mes", "endpoint": "echo",
            "method": "POST", "path": "/echo", "body": { "kind": "json", "value": { "serial": "SN-1" } },
            "responseKind": "json", "auth": { "kind": "profile", "name": "mes" }
        }}),
    )
    .unwrap();
    assert_eq!(res["ok"], true, "{res}");
    assert_eq!(res["status"], 200);

    let denied = call(
        &window,
        "http_request",
        json!({ "spec": {
            "reqId": 2, "scopeId": "station:Scan#1", "api": "Mes", "endpoint": "x",
            "method": "GET", "path": "http://evil.example/", "body": { "kind": "none" },
            "responseKind": "json", "auth": { "kind": "none" }
        }}),
    )
    .unwrap();
    assert_eq!(denied["error"]["tag"], "Denied", "{denied}");

    // Streaming commands spawn on Tauri's runtime and report problems on their channel.
    call(
        &window,
        "watch_start",
        json!({ "spec": { "watchId": 1, "scopeId": "app", "watchKey": "drop_dir", "stableMs": 100 },
                "onEvent": "__CHANNEL__:7" }),
    )
    .unwrap();
    call(&window, "watch_stop", json!({ "watchId": 1 })).unwrap();
    call(
        &window,
        "sse_open",
        json!({ "spec": { "streamId": 1, "scopeId": "app", "api": "Mes", "endpoint": "sse",
                          "path": "/sse", "auth": { "kind": "none" } },
                "onEvent": "__CHANNEL__:8" }),
    )
    .unwrap();
    call(&window, "sse_close", json!({ "streamId": 1 })).unwrap();
    let pkg = call(
        &window,
        "pkg_status",
        json!({ "onUpdate": "__CHANNEL__:9" }),
    )
    .unwrap();
    assert_eq!(pkg["sequence"], 1);

    call(&window, "audio_play", json!({ "cue": "pass" })).unwrap();
    assert!(call(&window, "audio_play", json!({ "cue": "siren" })).is_err());
    assert!(
        call(
            &window,
            "file_read_text",
            json!({ "fileId": "f-x", "maxBytes": 10 })
        )
        .is_err()
    );
    call(
        &window,
        "log",
        json!({ "level": "info", "fields": { "msg": "hello", "category": "api", "token": "t" } }),
    )
    .unwrap();

    // Records (A-44): saved under `[records] dir`, read back newest first, exported as a file.
    let count = call(
        &window,
        "records_append",
        json!({ "file": "checks", "row": { "serial": "SN-1" } }),
    )
    .unwrap();
    assert_eq!(count, 1);
    call(
        &window,
        "records_append",
        json!({ "file": "checks", "row": { "serial": "SN-2" } }),
    )
    .unwrap();
    let page = call(
        &window,
        "records_load",
        json!({ "spec": { "scopeId": "app", "epoch": 0, "file": "checks", "limit": 1 } }),
    )
    .unwrap();
    assert_eq!(page["count"], 2);
    assert_eq!(page["rows"], json!([{ "serial": "SN-2" }]));
    let all = call(&window, "records_read_all", json!({ "file": "checks" })).unwrap();
    assert_eq!(all, json!([{ "serial": "SN-1" }, { "serial": "SN-2" }]));
    assert!(
        call(
            &window,
            "records_append",
            json!({ "file": "../escape", "row": {} })
        )
        .is_err()
    );
    let records_dir = temp.path().join("records");
    let app_dirs: Vec<_> = std::fs::read_dir(&records_dir).unwrap().flatten().collect();
    assert_eq!(app_dirs.len(), 1, "one folder per app");
    assert!(app_dirs[0].path().join("checks.jsonl").is_file());
    let handle = call(
        &window,
        "file_create_text",
        json!({ "spec": { "scopeId": "app", "epoch": 0, "name": "../checks.csv", "text": "a,b\r\n" } }),
    )
    .unwrap();
    assert_eq!(handle["name"], "checks.csv");
    let text = call(
        &window,
        "file_read_text",
        json!({ "fileId": handle["id"], "maxBytes": 100 }),
    )
    .unwrap();
    assert_eq!(text, "a,b\r\n");

    // Folders (A-60): listed by name, read by handle, copied where `write` is on.
    let spec =
        json!({ "scopeId": "app", "epoch": 0, "folder": "logs", "pattern": "*.csv", "limit": 10 });
    let page = call(&window, "folder_list", json!({ "spec": spec })).unwrap();
    assert_eq!(
        (&page["total"], &page["canChoose"]),
        (&json!(1), &json!(false))
    );
    let log = &page["files"][0];
    assert_eq!(log["name"], "run.csv");
    assert!(log["modified"].is_number());
    let text = call(
        &window,
        "file_read_text",
        json!({ "fileId": log["id"], "maxBytes": 100, "oldPage": "windows-1252" }),
    )
    .unwrap();
    assert_eq!(text, "12 °C");
    let save = |folder: &str| {
        let spec = json!({ "folder": folder, "fileId": log["id"], "name": "run.csv" });
        call(&window, "folder_save", json!({ "spec": spec }))
    };
    assert_eq!(
        save("archive").unwrap(),
        json!({ "name": "run.csv", "waiting": 0 })
    );
    assert_eq!(save("archive").unwrap()["name"], "run (2).csv");
    assert!(save("logs").is_err(), "no write = true");
    // A folder that is away (A-76): the app is told, and what it keeps arrives later.
    let archive = json!({ "folder": "archive" });
    let state = call(&window, "folder_check", archive.clone()).unwrap();
    assert_eq!(state, json!({ "reachable": true, "waiting": 0 }));
    let made = call(
        &window,
        "folder_make",
        json!({ "folder": "archive", "name": "2026/OK" }),
    );
    assert_eq!(made.unwrap(), "2026/OK");
    let (there, gone) = (temp.path().join("archive"), temp.path().join("unplugged"));
    std::fs::rename(&there, &gone).unwrap();
    let state = call(&window, "folder_check", archive.clone()).unwrap();
    assert_eq!(state["reachable"], false);
    let spec = json!({ "folder": "archive", "line": "SN-1,OK", "name": "day.csv", "into": "2026", "keep": true });
    let kept = call(&window, "folder_save", json!({ "spec": spec })).unwrap();
    assert_eq!(kept, json!({ "name": "2026/day.csv", "waiting": 1 }));
    std::fs::rename(&gone, &there).unwrap();
    let start = std::time::Instant::now();
    while call(&window, "folder_check", archive.clone()).unwrap()["waiting"] != 0 {
        assert!(start.elapsed() < std::time::Duration::from_secs(30));
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    let text = std::fs::read_to_string(there.join("2026/day.csv")).unwrap();
    assert_eq!(text, "SN-1,OK\n");
    // The PC forbids another folder, so no dialog opens.
    assert!(call(&window, "folder_choose", json!({ "folder": "logs" })).is_err());
    call(&window, "folder_default", json!({ "folder": "logs" })).unwrap();

    // Documents (A-56): opened by name, read as raw bytes.
    let doc = call(
        &window,
        "document_open",
        json!({ "source": { "kind": "asset", "path": "img/logo.png" } }),
    )
    .unwrap();
    assert_eq!(doc["size"], 3);
    let piece = json!({ "id": doc["id"], "offset": 1, "length": 9 });
    assert_eq!(call_raw(&window, "document_read", piece), b"ng");
    assert!(
        call(
            &window,
            "document_open",
            json!({ "source": { "kind": "file", "fileId": "f-x" } })
        )
        .is_err()
    );
    call(&window, "scope_close", json!({ "scopeId": "app" })).unwrap();

    // Reload, then boot again.
    call(&window, "pkg_apply", json!({})).unwrap();
    assert!(
        call(
            &window,
            "scope_open",
            json!({ "scopeId": "app", "parent": null })
        )
        .is_err()
    );
    let again = call(&window, "boot", json!({})).unwrap();
    assert_eq!(again["package"]["sequence"], 1);
    drop(rt);
}
