//! HttpClient engine against `examples/mock-server` (RFC-001 §10.4, §13.5 PR-11).

mod common;

use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use common::{get, harness, harness_with};
use gembarq_host::HttpError;
use gembarq_host::http::{
    AuthSpec, HttpBodySpec, MultipartSpec, ResponseKind, RetrySpec, SentValue, result_to_wire,
};
use serde_json::json;

fn denied(r: &gembarq_host::HttpResult) -> bool {
    matches!(r, Err(HttpError::Denied { .. }))
}

#[tokio::test]
async fn json_round_trip_with_profile_and_query() {
    let h = harness().await;
    let mut spec = get(1, "/echo");
    spec.method = "POST".into();
    spec.query.insert("station".into(), "ST 07".into());
    spec.headers.insert("X-Trace".into(), "t1".into());
    spec.body = HttpBodySpec::Json {
        value: json!({ "serial": "SN-1", "qty": 2 }),
    };
    spec.auth = AuthSpec::Profile { name: "mes".into() };
    let ok = h.engine.request(spec).await.unwrap();
    assert_eq!(ok.status, 200);
    assert_eq!(ok.body["method"], "POST");
    assert_eq!(ok.body["path"], "/api/echo");
    assert_eq!(ok.body["query"], "station=ST+07");
    assert_eq!(
        ok.body["headers"]["x-api-key"], "k-123",
        "secret from file: reference"
    );
    assert_eq!(ok.body["headers"]["x-trace"], "t1");
    assert_eq!(ok.body["body"], json!({ "serial": "SN-1", "qty": 2 }));
    assert_eq!(h.engine.inflight_count(), 0);

    let mut spec = get(2, "/echo");
    spec.auth = AuthSpec::Bearer {
        token: "abc".into(),
    };
    let ok = h.engine.request(spec).await.unwrap();
    assert_eq!(ok.body["headers"]["authorization"], "Bearer abc");
    assert!(ok.body["headers"].get("x-api-key").is_none());
}

#[tokio::test]
async fn lists_forms_and_a_user_name_with_password() {
    let h = harness().await;
    let mut spec = get(1, "/echo");
    spec.method = "POST".into();
    spec.query = BTreeMap::from([
        (
            "status".into(),
            SentValue::Many(vec!["open".into(), "on hold".into()]),
        ),
        ("tag".into(), SentValue::Many(vec![])),
        ("page[size]".into(), "8".into()),
    ]);
    spec.headers.insert("If-Match".into(), "\"3\"".into());
    spec.body = HttpBodySpec::Form {
        fields: BTreeMap::from([
            ("lot".into(), "A&B".into()),
            ("step".into(), SentValue::Many(vec!["1".into(), "2".into()])),
        ]),
    };
    spec.auth = AuthSpec::Profile {
        name: "with_basic".into(),
    };
    let ok = h.engine.request(spec).await.unwrap();
    assert_eq!(
        ok.body["query"],
        "page%5Bsize%5D=8&status=open&status=on+hold"
    );
    assert_eq!(ok.body["body"], "lot=A%26B&step=1&step=2");
    assert_eq!(ok.body["headers"]["if-match"], "\"3\"");
    // station-7:k-123, the password read from its file.
    assert_eq!(
        ok.body["headers"]["authorization"],
        "Basic c3RhdGlvbi03OmstMTIz"
    );

    // A list with nothing in it leaves no `?` behind.
    let mut spec = get(2, "/echo");
    spec.query.insert("tag".into(), SentValue::Many(vec![]));
    let ok = h.engine.request(spec).await.unwrap();
    assert_eq!(ok.body["query"], json!(null));
}

/// The requests of `examples/rest_orders.gembarq`, as the runtime sends them.
#[tokio::test]
async fn a_normal_rest_resource_from_list_to_delete() {
    let h = harness().await;
    let call = |id: u64, method: &str, path: &str, body: Option<serde_json::Value>| {
        let mut s = get(id, path);
        s.method = method.into();
        if let Some(value) = body {
            s.body = HttpBodySpec::Json { value };
        }
        s
    };
    let status = |r: gembarq_host::HttpResult| match r {
        Err(HttpError::Status { code, body }) => (code, body),
        r => panic!("expected a refusal, got {r:?}"),
    };

    let mut list = get(1, "/orders");
    list.query = BTreeMap::from([
        (
            "status".into(),
            SentValue::Many(vec!["open".into(), "hold".into()]),
        ),
        ("page".into(), "1".into()),
        ("pageSize".into(), "1".into()),
    ]);
    let page = h.engine.request(list).await.unwrap().body;
    assert_eq!(page["total"], 2);
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["items"][0]["id"], "WO-1003");

    let new = json!({ "partNo": "PCB-300", "quantity": 5, "note": "Rush" });
    let made = h
        .engine
        .request(call(2, "POST", "/orders", Some(new)))
        .await
        .unwrap();
    assert_eq!((made.status, &made.body["id"]), (201, &json!("WO-1004")));

    let mut change = call(
        3,
        "PATCH",
        "/orders/WO-1004",
        Some(json!({ "status": "done" })),
    );
    change.headers.insert("If-Match".into(), "1".into());
    let changed = h.engine.request(change.clone()).await.unwrap().body;
    assert_eq!(changed["version"], 2);
    assert_eq!(changed["note"], "Rush", "what was not sent stays");
    let (code, body) = status(h.engine.request(change).await);
    assert_eq!(code, 412);
    assert!(body.contains("Somebody else changed this"), "{body}");

    let bad = json!({ "partNo": "PCB-300", "quantity": 0 });
    let refused = h
        .engine
        .request(call(4, "POST", "/orders", Some(bad)))
        .await;
    assert_eq!(status(refused).0, 422);

    let mut delete = call(5, "DELETE", "/orders/WO-1004", None);
    delete.response_kind = ResponseKind::Unit;
    assert_eq!(h.engine.request(delete).await.unwrap().status, 204);
    let gone = h.engine.request(get(6, "/orders/WO-1004")).await;
    assert_eq!(status(gone).0, 404);
}

#[tokio::test]
async fn allowlist_and_validation_denials() {
    let h = harness().await;
    let mut cases = Vec::new();
    for path in [
        "/../pkg/app.gembarq.pkg",
        "http://127.0.0.1:1/x",
        "//evil/x",
        "/a%2f..%2fb",
    ] {
        cases.push(get(1, path));
    }
    let mut undeclared = get(1, "/echo");
    undeclared.api = "Other".into();
    cases.push(undeclared);
    let mut unknown_profile = get(1, "/echo");
    unknown_profile.auth = AuthSpec::Profile { name: "erp".into() };
    cases.push(unknown_profile);
    for header in [
        "Host",
        "Authorization",
        "Content-Length",
        "Cookie",
        "Proxy-Foo",
    ] {
        let mut s = get(1, "/echo");
        s.headers.insert(header.into(), "x".into());
        cases.push(s);
    }
    let mut injection = get(1, "/echo");
    injection
        .headers
        .insert("X-A".into(), "a\r\nHost: evil".into());
    cases.push(injection);
    let mut method = get(1, "/echo");
    method.method = "CONNECT".into();
    cases.push(method);
    let mut closed_scope = get(1, "/echo");
    closed_scope.scope_id = "never-opened".into();
    cases.push(closed_scope);

    for spec in cases {
        let what = format!(
            "{} {} {:?} {:?}",
            spec.api, spec.path, spec.headers, spec.auth
        );
        let r = h.engine.request(spec).await;
        assert!(denied(&r), "{what}: {r:?}");
    }
    assert_eq!(h.server.state.count("any"), 0);
}

#[tokio::test]
async fn redirects_are_not_followed() {
    let h = harness().await;
    let r = h.engine.request(get(1, "/redirect")).await;
    assert!(
        matches!(r, Err(HttpError::Status { code: 302, .. })),
        "{r:?}"
    );
}

#[tokio::test]
async fn retries_only_idempotent_requests() {
    let h = harness().await;
    let retry = Some(RetrySpec {
        max: 3,
        backoff_ms: 5,
    });

    // GET: two 503s, then success on the third attempt.
    let mut s = get(1, "/flaky/get");
    s.query.insert("fail".into(), "2".into());
    s.retry = retry;
    let ok = h.engine.request(s).await.unwrap();
    assert_eq!(ok.body["attempt"], 3);
    assert_eq!(h.server.state.count("get"), 3);

    // POST (not idempotent): no retry even with a retry policy.
    let mut s = get(2, "/flaky/post");
    s.method = "POST".into();
    s.query.insert("fail".into(), "2".into());
    s.retry = retry;
    let r = h.engine.request(s).await;
    assert!(
        matches!(r, Err(HttpError::Status { code: 503, ref body }) if body == "failure 1"),
        "{r:?}"
    );
    assert_eq!(h.server.state.count("post"), 1);

    // POST declared `idempotent = true`: retried.
    let mut s = get(3, "/flaky/idem");
    s.method = "POST".into();
    s.idempotent = true;
    s.query.insert("fail".into(), "1".into());
    s.query.insert("status".into(), "504".into());
    s.retry = retry;
    assert_eq!(h.engine.request(s).await.unwrap().body["attempt"], 2);

    // 500 is not retryable; neither is 4xx.
    for (key, status) in [("e500", "500"), ("e404", "404")] {
        let mut s = get(4, &format!("/flaky/{key}"));
        s.query.insert("fail".into(), "5".into());
        s.query.insert("status".into(), status.into());
        s.retry = retry;
        assert!(h.engine.request(s).await.is_err());
        assert_eq!(h.server.state.count(key), 1, "{key}");
    }

    // Retries give up after `max`.
    let mut s = get(5, "/flaky/always");
    s.query.insert("fail".into(), "100".into());
    s.retry = Some(RetrySpec {
        max: 2,
        backoff_ms: 1,
    });
    assert!(h.engine.request(s).await.is_err());
    assert_eq!(h.server.state.count("always"), 3);
}

#[tokio::test]
async fn timeout_is_reported() {
    let h = harness().await;
    let mut s = get(1, "/slow");
    s.query.insert("ms".into(), "3000".into());
    s.timeout_ms = 100;
    let t = Instant::now();
    assert_eq!(h.engine.request(s).await, Err(HttpError::Timeout));
    assert!(t.elapsed() < Duration::from_secs(2));
}

/// The in-flight request future was dropped: either the engine dropped the transport's `send`
/// future, or the transport saw the cancellation and dropped its HTTP future itself (both race on
/// the same token). Whether the server then notices the closed connection depends on hyper and
/// the OS, so that is not asserted.
fn assert_send_dropped(h: &common::Harness) {
    let p = &h.probe;
    assert_eq!(
        p.dropped.load(Ordering::SeqCst) + p.cancelled.load(Ordering::SeqCst),
        1
    );
    assert_eq!(p.completed.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn cancellation_drops_the_in_flight_request() {
    let h = harness().await;
    let mut s = get(42, "/slow");
    s.query.insert("ms".into(), "10000".into());
    s.timeout_ms = 30_000;
    let engine = h.engine.clone();
    let task = tokio::spawn(async move { engine.request(s).await });
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(h.engine.inflight_count(), 1);
    let t = Instant::now();
    h.engine.cancel(42);
    assert_eq!(task.await.unwrap(), Err(HttpError::Cancelled));
    assert!(t.elapsed() < Duration::from_secs(1));
    assert_eq!(h.engine.inflight_count(), 0);
    assert_send_dropped(&h);
    assert_eq!(h.server.state.slow_completed.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn scope_close_cancels_requests_of_child_scopes() {
    let h = harness().await;
    h.scopes.open("station:Main", Some("app")).unwrap();
    let mut s = get(7, "/slow");
    s.scope_id = "station:Main".into();
    s.query.insert("ms".into(), "10000".into());
    let engine = h.engine.clone();
    let task = tokio::spawn(async move { engine.request(s).await });
    tokio::time::sleep(Duration::from_millis(150)).await;
    h.scopes.close("station:Main");
    assert_eq!(task.await.unwrap(), Err(HttpError::Cancelled));
    assert_send_dropped(&h);
}

#[tokio::test]
async fn multipart_streams_files_from_handles() {
    let h = harness().await;
    let a = h.temp.path().join("result.csv");
    std::fs::write(&a, vec![b'a'; 300_000]).unwrap();
    let b = h.temp.path().join("photo.png");
    std::fs::write(&b, [1u8, 2, 3]).unwrap();
    let ha = h.scopes.register_file("app", &a, None).unwrap();
    let hb = h.scopes.register_file("app", &b, None).unwrap();
    let mut s = get(1, "/upload");
    s.method = "POST".into();
    s.body = HttpBodySpec::Multipart {
        parts: vec![
            MultipartSpec::Json {
                name: "meta".into(),
                value: json!({ "lot": "L1" }),
            },
            MultipartSpec::Text {
                name: "note".into(),
                value: "First \"run\"".into(),
            },
            MultipartSpec::File {
                name: "file".into(),
                file_id: ha.id.clone(),
            },
            MultipartSpec::Files {
                name: "images".into(),
                file_ids: vec![hb.id.clone()],
            },
        ],
    };
    let ok = h.engine.request(s).await.unwrap();
    assert_eq!(
        ok.body,
        json!([
            { "name": "meta", "file_name": null, "content_type": "application/json", "size": 12, "text": "{\"lot\":\"L1\"}" },
            { "name": "note", "file_name": null, "content_type": null, "size": 11, "text": "First \"run\"" },
            { "name": "file", "file_name": "result.csv", "content_type": "text/csv", "size": 300000, "text": null },
            { "name": "images", "file_name": "photo.png", "content_type": "image/png", "size": 3, "text": null }
        ])
    );

    let mut s = get(2, "/upload");
    s.method = "POST".into();
    s.body = HttpBodySpec::Multipart {
        parts: vec![MultipartSpec::File {
            name: "file".into(),
            file_id: "f-unknown".into(),
        }],
    };
    assert!(denied(&h.engine.request(s).await));
}

#[tokio::test]
async fn downloads_go_to_scope_temp_dir_and_are_deleted_on_close() {
    let h = harness().await;
    h.scopes.open("run:1", Some("app")).unwrap();
    let mut s = get(9, "/download/report%20A.csv");
    s.scope_id = "run:1".into();
    s.response_kind = ResponseKind::File;
    let ok = h.engine.request(s).await.unwrap();
    assert_eq!(ok.body["name"], "report A.csv");
    assert_eq!(ok.body["mime"], "text/csv");
    let id = ok.body["id"].as_str().unwrap().to_string();
    let (path, handle) = h.scopes.file_path(&id).unwrap();
    assert!(path.starts_with(h.temp.path().join("scopes")));
    assert_eq!(handle.size, ok.body["size"].as_u64().unwrap());
    let text = h.scopes.read_text(&id, 1024, None).await.unwrap();
    assert!(text.starts_with("serial,result\n"));

    h.scopes.close("run:1");
    assert!(!path.exists(), "scope_close deletes downloaded files");
    assert!(h.scopes.file_path(&id).is_err());
}

#[tokio::test]
async fn response_kinds_and_size_caps() {
    let h = harness_with(gembarq_host::HttpLimits {
        max_json_bytes: 1000,
        max_bytes: 1000,
        ..Default::default()
    })
    .await;
    let mut s = get(1, "/big");
    s.query.insert("bytes".into(), "2000".into());
    s.response_kind = ResponseKind::Bytes;
    assert!(matches!(
        h.engine.request(s).await,
        Err(HttpError::Decode { .. })
    ));

    let mut s = get(2, "/big");
    s.query.insert("bytes".into(), "3".into());
    s.response_kind = ResponseKind::Bytes;
    assert_eq!(h.engine.request(s).await.unwrap().body, json!("eHh4"));

    let mut s = get(3, "/big");
    s.query.insert("bytes".into(), "3".into());
    s.response_kind = ResponseKind::Json;
    assert!(matches!(
        h.engine.request(s).await,
        Err(HttpError::Decode { .. })
    ));

    let mut s = get(4, "/echo");
    s.response_kind = ResponseKind::Unit;
    assert_eq!(h.engine.request(s).await.unwrap().body, json!(null));

    let r = h.engine.request(get(5, "/status/404")).await;
    assert_eq!(
        result_to_wire(&r),
        json!({ "ok": false, "error": { "tag": "Status", "code": 404, "body": "status 404" } })
    );
}

#[tokio::test]
async fn network_errors_are_reported() {
    let h = harness().await;
    // A port with no listener.
    let dead = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = dead.local_addr().unwrap().port();
    drop(dead);
    let policy =
        gembarq_host::NetworkPolicy::new([("Dead", format!("http://127.0.0.1:{port}/api"))])
            .unwrap();
    let engine = gembarq_host::HttpEngine::new(
        policy,
        std::sync::Arc::new(gembarq_host::DirectHttp::new(&BTreeMap::new()).unwrap()),
        h.scopes.clone(),
        Default::default(),
        Default::default(),
    );
    let mut s = get(1, "/x");
    s.api = "Dead".into();
    let r = engine.request(s).await;
    assert!(matches!(r, Err(HttpError::Network { .. })), "{r:?}");
}
