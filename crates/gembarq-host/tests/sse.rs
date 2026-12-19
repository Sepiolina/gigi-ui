//! `HttpStream` SSE against `examples/mock-server`: reconnect with `Last-Event-ID`.

mod common;

use std::collections::BTreeMap;
use std::time::Duration;

use common::{Collector, harness};
use gembarq_host::http::AuthSpec;
use gembarq_host::{HttpError, SseEvent, SseOptions, SseSpec};
use serde_json::json;

fn spec(stream_id: u64, path: &str, query: &[(&str, &str)]) -> SseSpec {
    SseSpec {
        stream_id,
        scope_id: "app".into(),
        epoch: 0,
        api: "Mock".into(),
        endpoint: "events".into(),
        path: path.into(),
        query: query
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect::<BTreeMap<_, _>>(),
        headers: BTreeMap::new(),
        auth: AuthSpec::None,
    }
}

fn messages(evs: &[SseEvent]) -> Vec<u64> {
    evs.iter()
        .filter_map(|e| match e {
            SseEvent::Message { data, .. } => data["n"].as_u64(),
            _ => None,
        })
        .collect()
}

#[tokio::test]
async fn reconnects_with_last_event_id() {
    let h = harness().await;
    let c = Collector::<SseEvent>::default();
    h.engine
        .sse_open(
            spec(1, "/sse", &[("drop_after", "2")]),
            c.sink(),
            SseOptions::default(),
        )
        .unwrap();
    // The server sends `retry: 50` and closes after two events, so reconnects are quick.
    c.wait_for(10, "six messages", |e| messages(e).len() >= 6)
        .await;
    assert_eq!(&messages(&c.items())[..6], &[1, 2, 3, 4, 5, 6]);
    let ids = h.server.state.sse_last_ids();
    assert_eq!(ids[0], None);
    assert_eq!(ids[1].as_deref(), Some("2"));
    assert_eq!(ids[2].as_deref(), Some("4"));
    let items = c.items();
    assert_eq!(items[0], SseEvent::Open);
    assert!(
        items.iter().any(|e| matches!(
            e,
            SseEvent::Error {
                error: HttpError::Network { .. }
            }
        )),
        "a dropped connection is reported"
    );
    assert_eq!(
        serde_json::to_value(&items[1]).unwrap(),
        json!({ "kind": "message", "data": { "n": 1 }, "id": "1" })
    );

    assert_eq!(h.engine.stream_count(), 1);
    h.engine.sse_close(1);
    c.wait_for(5, "closed", |e| e.last() == Some(&SseEvent::Closed))
        .await;
    assert_eq!(h.engine.stream_count(), 0);
    let n = c.items().len();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(c.items().len(), n, "nothing after Closed");
}

#[tokio::test]
async fn client_errors_stop_the_stream() {
    let h = harness().await;
    let c = Collector::<SseEvent>::default();
    h.engine
        .sse_open(spec(2, "/status/404", &[]), c.sink(), SseOptions::default())
        .unwrap();
    c.wait_for(5, "closed", |e| e.last() == Some(&SseEvent::Closed))
        .await;
    assert_eq!(
        c.items(),
        vec![
            SseEvent::Error {
                error: HttpError::Status {
                    code: 404,
                    body: String::new()
                }
            },
            SseEvent::Closed
        ]
    );
}

#[tokio::test]
async fn scope_close_ends_the_stream_and_denials_spawn_nothing() {
    let h = harness().await;
    h.scopes.open("station:Main", Some("app")).unwrap();
    let c = Collector::<SseEvent>::default();
    let mut s = spec(3, "/sse", &[("drop_after", "1000"), ("interval_ms", "20")]);
    s.scope_id = "station:Main".into();
    h.engine
        .sse_open(s, c.sink(), SseOptions::default())
        .unwrap();
    c.wait_for(5, "first message", |e| !messages(e).is_empty())
        .await;
    h.scopes.close("station:Main");
    c.wait_for(5, "closed", |e| e.last() == Some(&SseEvent::Closed))
        .await;

    let denied = h
        .engine
        .sse_open(spec(4, "/../pkg", &[]), c.sink(), SseOptions::default());
    assert!(matches!(denied, Err(HttpError::Denied { .. })));
    assert_eq!(h.engine.stream_count(), 0);
}
