//! Command tests on Tauri's mock runtime: the real ACL from `capabilities/` and the real
//! `gembarq-studio` plugin, driven through IPC requests.

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};

fn app(
    initial: Option<std::path::PathBuf>,
) -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let app = mock_builder()
        .plugin(crate::plugin(initial))
        .build(tauri::generate_context!())
        .expect("mock app");
    let window = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
        .build()
        .expect("main window");
    (app, window)
}

fn call(window: &WebviewWindow<MockRuntime>, cmd: &str, body: Value) -> Result<Value, Value> {
    get_ipc_response(
        window,
        InvokeRequest {
            cmd: format!("plugin:gembarq-studio|{cmd}"),
            callback: CallbackFn(0),
            error: CallbackFn(1),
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
    .map(|b| match b {
        InvokeResponseBody::Json(s) => serde_json::from_str(&s).unwrap(),
        InvokeResponseBody::Raw(r) => serde_json::from_slice(&r).unwrap_or(Value::Null),
    })
}

#[test]
fn opens_the_command_line_file_once_and_saves_with_conflict_checks() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.gembarq");
    std::fs::write(&path, "app \"A\" version \"1\" start S\n").unwrap();
    let (_app, w) = app(Some(path.clone()));

    let opened = call(&w, "initial_file", json!({})).unwrap();
    assert_eq!(opened["name"], "app.gembarq");
    assert_eq!(opened["text"], "app \"A\" version \"1\" start S\n");
    let hash = opened["hash"].as_str().unwrap().to_string();
    assert_eq!(call(&w, "initial_file", json!({})).unwrap(), Value::Null);

    let saved = call(
        &w,
        "save",
        json!({ "path": path, "text": "app \"B\" version \"1\" start S\n", "expectedHash": hash }),
    )
    .unwrap();
    assert_eq!(saved["ok"], true);

    std::fs::write(&path, "external\n").unwrap();
    let conflict = call(
        &w,
        "save",
        json!({ "path": path, "text": "mine\n", "expectedHash": saved["hash"] }),
    )
    .unwrap();
    assert_eq!(
        conflict,
        json!({ "ok": false, "conflict": true, "diskText": "external\n", "diskHash": crate::files::hash(b"external\n") })
    );
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "external\n");

    let reopened = call(&w, "open_path", json!({ "path": path })).unwrap();
    assert_eq!(reopened["text"], "external\n");
    assert!(
        call(
            &w,
            "open_path",
            json!({ "path": dir.path().join("missing.gembarq") })
        )
        .is_err()
    );
    call(&w, "unwatch", json!({})).unwrap();
}

#[test]
fn reads_the_initial_path_from_arguments() {
    let args = ["gembarq-studio", "--verbose", "app.gembarq"].map(String::from);
    assert_eq!(crate::initial_path(args), Some("app.gembarq".into()));
    assert_eq!(crate::initial_path(["gembarq-studio".to_string()]), None);
}

#[test]
fn scenario_files_and_publish_go_through_the_plugin() {
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("line.gembarq");
    let (_app, w) = app(None);

    let args = json!({ "sourcePath": src, "fileName": "line.mocks.json" });
    assert_eq!(
        call(&w, "read_companion", args.clone()).unwrap(),
        Value::Null
    );
    let saved = call(
        &w,
        "write_companion",
        json!({ "sourcePath": src, "fileName": "line.mocks.json", "text": "{\"scenarios\":{}}" }),
    )
    .unwrap();
    assert_eq!(saved["ok"], true);
    assert_eq!(
        call(&w, "read_companion", args).unwrap(),
        json!("{\"scenarios\":{}}")
    );
    assert!(
        call(
            &w,
            "read_companion",
            json!({ "sourcePath": src, "fileName": "../etc.mocks.json" })
        )
        .is_err()
    );
    assert!(call(&w, "signing_keys", json!({})).unwrap().is_array());

    let res = call(
        &w,
        "publish",
        json!({ "req": {
            "source": include_str!("../../../../examples/tool_batch_processor.gembarq"),
            "sourceName": "tool_batch_processor.gembarq",
            "name": "batch",
            "target": { "kind": "folder", "dir": dir.path() },
            "sequence": null,
            "key": null,
            "includeSource": false,
        } }),
    )
    .unwrap();
    assert_eq!(res["ok"], true, "{res}");
    assert_eq!(res["sequence"], 1);
    assert_eq!(res["keyId"], Value::Null);
    assert!(dir.path().join("batch-1.gembarq.pkg").is_file());
}
