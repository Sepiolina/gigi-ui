//! Command tests on Tauri's mock runtime: the real ACL from `capabilities/` and the real
//! `gembarq-studio` plugin, driven through IPC requests.

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{Manager as _, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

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

/// A-56: the file goes over as raw bytes, its names percent-encoded in headers.
#[test]
fn adds_and_reads_files_of_the_assets_folder() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("app.gembarq");
    let (_app, w) = app(None);
    let request = |cmd: &str, body: InvokeBody, headers: &[(&str, String)]| {
        let mut h = tauri::http::HeaderMap::new();
        for (k, v) in headers {
            h.insert(
                tauri::http::HeaderName::from_bytes(k.as_bytes()).unwrap(),
                v.parse().unwrap(),
            );
        }
        get_ipc_response(
            &w,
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
                body,
                headers: h,
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
    };
    let encoded: String = source
        .to_str()
        .unwrap()
        .bytes()
        .map(|b| format!("%{b:02X}"))
        .collect();
    let headers = [("x-source", encoded), ("x-path", "a%20100.pdf".to_string())];
    let pdf = InvokeBody::Raw(b"%PDF-1.7".to_vec());
    request("add_asset", pdf.clone(), &headers).unwrap();
    assert!(request("add_asset", pdf.clone(), &headers).is_err());
    assert!(request("add_asset", pdf, &headers[..1]).is_err());
    assert_eq!(
        std::fs::read(dir.path().join("assets/a 100.pdf")).unwrap(),
        b"%PDF-1.7"
    );
    assert_eq!(
        call(&w, "list_assets", json!({ "sourcePath": source })).unwrap(),
        json!([{ "path": "a 100.pdf", "size": 8 }])
    );
    let args = json!({ "sourcePath": source, "path": "a 100.pdf" });
    match request("read_asset", InvokeBody::Json(args), &[]).unwrap() {
        InvokeResponseBody::Raw(b) => assert_eq!(b, b"%PDF-1.7"),
        InvokeResponseBody::Json(j) => panic!("expected raw bytes, got {j}"),
    }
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

/// A-71: Studio opens and closes the window an app plays in; that window itself may do nothing.
#[test]
fn plays_an_app_in_a_window_without_permissions() {
    let (app, w) = app(None);
    let open = json!({
        "req": { "id": "a1", "title": "Line 7", "width": 1024, "height": 768, "onTop": false },
        "onClosed": "__CHANNEL__:7",
    });
    call(&w, "play_open", open.clone()).unwrap();
    let play = app.get_webview_window("play-a1").expect("window");
    assert!(
        play.url()
            .unwrap()
            .as_str()
            .ends_with("preview.html?play=a1")
    );
    for (cmd, body) in [
        ("open_path", json!({ "path": "/etc/hostname" })),
        ("play_open", open),
    ] {
        assert!(call(&play, cmd, body).is_err(), "{cmd}");
    }
    call(
        &w,
        "play_resize",
        json!({ "id": "a1", "width": 800, "height": 600 }),
    )
    .unwrap();
    call(&w, "play_focus", json!({ "id": "a1" })).unwrap();
    call(
        &w,
        "play_close",
        json!({ "id": "a1", "width": 1024, "height": 768 }),
    )
    .unwrap();
    assert!(
        call(&w, "play_open", json!({ "req": { "id": "a&b", "title": "", "width": 1, "height": 1, "onTop": false }, "onClosed": "__CHANNEL__:8" }))
            .is_err()
    );
}

/// A-77: the page can only ask; without a release that was found there is nothing to do.
#[test]
fn updates_start_with_a_release_that_was_found() {
    let (_app, w) = app(None);
    let none = json!({ "kind": "nothing" });
    let fetch = json!({ "onProgress": "__CHANNEL__:9" });
    assert_eq!(call(&w, "update_fetch", fetch), Err(none.clone()));
    assert_eq!(call(&w, "update_install", json!({})), Err(none.clone()));
    assert_eq!(call(&w, "update_page", json!({})), Err(none));
    call(&w, "update_stop", json!({})).unwrap();
}
