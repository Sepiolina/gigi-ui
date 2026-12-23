//! `FileWatcher` host part: stability, patterns, modes and scope teardown (RFC-001 §10.6).

mod common;

use std::collections::BTreeMap;
use std::io::Write;
use std::sync::Arc;
use std::time::Duration;

use common::Collector;
use gembarq_host::{ScopeRegistry, WatchEvent, WatchMode, WatchService, WatchSpec};

fn setup() -> (tempfile::TempDir, Arc<ScopeRegistry>, WatchService) {
    let temp = tempfile::tempdir().unwrap();
    let inbox = temp.path().join("inbox");
    std::fs::create_dir_all(&inbox).unwrap();
    let scopes = Arc::new(ScopeRegistry::new(temp.path().join("scopes")));
    scopes.open("app", None).unwrap();
    let mut allowed = BTreeMap::new();
    allowed.insert("drop_dir".to_string(), inbox);
    let svc = WatchService::new(scopes.clone(), allowed, Duration::from_millis(50));
    (temp, scopes, svc)
}

fn spec(id: u64, mode: WatchMode, pattern: Option<&str>, stable_ms: u64) -> WatchSpec {
    WatchSpec {
        watch_id: id,
        scope_id: "app".into(),
        epoch: 0,
        watch_key: "drop_dir".into(),
        pattern: pattern.map(str::to_string),
        stable_ms,
        mode,
    }
}

fn ready_names(evs: &[WatchEvent]) -> Vec<String> {
    evs.iter()
        .filter_map(|e| match e {
            WatchEvent::FileReady { file } => Some(file.name.clone()),
            WatchEvent::Error { .. } => None,
        })
        .collect()
}

async fn reports_stable_files(mode: WatchMode) {
    let (temp, scopes, svc) = setup();
    let inbox = temp.path().join("inbox");
    std::fs::write(inbox.join("old.csv"), "already here").unwrap();
    let c = Collector::<WatchEvent>::default();
    let effective = svc
        .start(spec(1, mode, Some("*.csv"), 300), c.sink())
        .unwrap();
    assert_ne!(effective, WatchMode::Auto);

    // A file that keeps growing is not reported until it stops changing.
    let mut f = std::fs::File::create(inbox.join("batch.csv")).unwrap();
    std::fs::write(inbox.join("ignored.tmp"), "x").unwrap();
    for _ in 0..6 {
        f.write_all(b"row\n").unwrap();
        f.flush().unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !ready_names(&c.items()).contains(&"batch.csv".to_string()),
            "reported while still being written"
        );
    }
    drop(f);
    c.wait_for(5, "batch.csv", |e| {
        ready_names(e).contains(&"batch.csv".to_string())
    })
    .await;
    let names = ready_names(&c.items());
    assert!(names.contains(&"old.csv".to_string()));
    assert!(!names.contains(&"ignored.tmp".to_string()));
    let ready = c
        .items()
        .into_iter()
        .find_map(|e| match e {
            WatchEvent::FileReady { file } if file.name == "batch.csv" => Some(file),
            _ => None,
        })
        .unwrap();
    assert_eq!(ready.size, 24);
    assert_eq!(
        scopes
            .read_text(&ready.id, 100, None)
            .await
            .unwrap()
            .lines()
            .count(),
        6
    );

    // Each file version is reported once.
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(ready_names(&c.items()).len(), 2);

    // Stop: later files are not reported.
    svc.stop(1);
    tokio::time::sleep(Duration::from_millis(100)).await;
    std::fs::write(inbox.join("late.csv"), "x").unwrap();
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert!(!ready_names(&c.items()).contains(&"late.csv".to_string()));
}

#[tokio::test]
async fn poll_mode_reports_stable_files() {
    reports_stable_files(WatchMode::Poll).await;
}

#[tokio::test]
async fn native_mode_reports_stable_files() {
    reports_stable_files(WatchMode::Native).await;
}

#[tokio::test]
async fn auto_mode_on_local_disk_is_native() {
    let (_temp, _scopes, svc) = setup();
    let c = Collector::<WatchEvent>::default();
    assert_eq!(
        svc.start(spec(1, WatchMode::Auto, None, 100), c.sink())
            .unwrap(),
        WatchMode::Native
    );
}

#[tokio::test]
async fn scope_close_stops_watching_and_unknown_keys_are_refused() {
    let (temp, scopes, svc) = setup();
    let c = Collector::<WatchEvent>::default();
    let mut s = spec(1, WatchMode::Poll, None, 50);
    s.watch_key = "c_drive".into();
    assert!(svc.start(s, c.sink()).is_err());

    scopes.open("station:Main", Some("app")).unwrap();
    let mut s = spec(2, WatchMode::Poll, None, 50);
    s.scope_id = "station:Main".into();
    svc.start(s, c.sink()).unwrap();
    std::fs::write(temp.path().join("inbox/a.txt"), "a").unwrap();
    c.wait_for(5, "a.txt", |e| ready_names(e) == ["a.txt"])
        .await;
    let id = match &c.items()[0] {
        WatchEvent::FileReady { file } => file.id.clone(),
        WatchEvent::Error { .. } => unreachable!(),
    };
    scopes.close("station:Main");
    assert!(scopes.file_path(&id).is_err(), "handles die with the scope");
    std::fs::write(temp.path().join("inbox/b.txt"), "b").unwrap();
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert_eq!(ready_names(&c.items()), ["a.txt"]);
}

#[tokio::test]
async fn missing_folder_is_an_error_event_then_recovers() {
    let (temp, _scopes, svc) = setup();
    let inbox = temp.path().join("inbox");
    std::fs::remove_dir_all(&inbox).unwrap();
    let c = Collector::<WatchEvent>::default();
    svc.start(spec(1, WatchMode::Poll, None, 50), c.sink())
        .unwrap();
    c.wait_for(5, "error", |e| {
        e.iter().any(|x| matches!(x, WatchEvent::Error { .. }))
    })
    .await;
    std::fs::create_dir_all(&inbox).unwrap();
    std::fs::write(inbox.join("back.txt"), "x").unwrap();
    c.wait_for(5, "back.txt", |e| ready_names(e) == ["back.txt"])
        .await;
    let errors = c
        .items()
        .iter()
        .filter(|x| matches!(x, WatchEvent::Error { .. }))
        .count();
    assert_eq!(errors, 1, "the same error is reported once");
}
