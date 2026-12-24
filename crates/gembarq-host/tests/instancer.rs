//! Instancer boot, OS drops, Save As, assets and package updates (RFC-001 §10.2, §10.5, §9.9).

mod common;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use common::{Collector, package_with, test_key};
use gembarq_host::instancer::{
    BootOptions, BootStage, DocumentSource, InstancerHost, PkgUpdate, SUPPORTED_BEHAVIORS,
    SUPPORTED_CAPABILITIES, SUPPORTED_IR_VERSION, SaveOutcome,
};
use gembarq_host::{HttpLimits, NullSink};
use gembarq_pkg::TrustedKeys;

const IR: &str = r#"{"ir_version":1,"config":[
  {"slot":0,"key":"mes_base_url","ty":{"k":"string"},"default":null},
  {"slot":1,"key":"refresh_every","ty":{"k":"duration"},"default":{"op":"lit"}}
]}"#;

fn entries(marker: &str) -> BTreeMap<String, Vec<u8>> {
    let mut e = BTreeMap::new();
    e.insert("ir.json".to_string(), IR.as_bytes().to_vec());
    e.insert(
        "assets/img/logo.png".to_string(),
        marker.as_bytes().to_vec(),
    );
    e
}

fn pkg(sequence: u64) -> Vec<u8> {
    package_with(sequence, &entries(&format!("v{sequence}")), |m| {
        m.requires.behaviors = vec!["HttpClient@1".into(), "Timer@1".into()];
        m.requires.host_capabilities = vec!["http".into()];
    })
}

/// A station folder: `instancer.toml`, keystore, `pkgs/` (LAN folder) and `drop/`.
fn instancer_dir(extra: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let tk = TrustedKeys {
        keys: vec![test_key().trusted_key()],
    };
    std::fs::write(dir.path().join("trusted_keys.toml"), tk.to_toml()).unwrap();
    std::fs::create_dir_all(dir.path().join("pkgs")).unwrap();
    std::fs::create_dir_all(dir.path().join("drop")).unwrap();
    let text = format!(
        r#"instancer_id = "LINE01-ST07"
kiosk = true

[package]
source = "lan_folder"
path = "pkgs"
poll = "50ms"
cache_dir = "cache"

[trust]
mode = "dev_key"
keystore = "trusted_keys.toml"

[config]
mes_base_url = "http://mes.local:8080/api"
refresh_every = "5s"

[profiles.mes]
headers = {{ "X-Api-Key" = "abc" }}
{extra}"#
    );
    std::fs::write(dir.path().join("instancer.toml"), text).unwrap();
    dir
}

fn host(dir: &Path) -> InstancerHost {
    InstancerHost::new(BootOptions {
        config_path: dir.join("instancer.toml"),
        gembarq_env: None,
        temp_root: dir.join("tmp"),
        audio: Arc::new(NullSink::default()),
        limits: HttpLimits::default(),
        watch_poll: Duration::from_millis(50),
    })
}

#[test]
fn instancer_lists_match_the_compiler() {
    assert_eq!(SUPPORTED_IR_VERSION, gembarq_ir::IR_VERSION);
    let registry = gembarq_behaviors::DescriptorRegistry::builtin();
    let mut kinds: Vec<String> = registry
        .behaviors()
        .map(|d| format!("{}@{}", d.kind, d.version))
        .collect();
    kinds.sort();
    assert_eq!(kinds, SUPPORTED_BEHAVIORS.to_vec());
    for d in registry.behaviors() {
        for cap in &d.host_capabilities {
            assert!(SUPPORTED_CAPABILITIES.contains(&cap.as_str()), "{cap}");
        }
    }
    for cap in registry
        .functions()
        .iter()
        .flat_map(|f| &f.host_capabilities)
    {
        assert!(SUPPORTED_CAPABILITIES.contains(&cap.as_str()), "{cap}");
    }
}

#[tokio::test]
async fn boots_and_reports_boot_info() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), pkg(3)).unwrap();
    let host = host(dir.path());
    let st = host.boot().await.unwrap();
    let info = st.info();
    assert_eq!(info.instancer_id, "LINE01-ST07");
    assert!(info.kiosk);
    assert_eq!(info.trust.level, "dev_signed");
    assert_eq!(info.trust.key_ids, vec![test_key().key_id]);
    assert_eq!(info.package.sequence, 3);
    assert_eq!(info.package.source_kind, "lan_folder");
    assert!(info.package.cache_reason.is_none());
    assert_eq!(info.ir["ir_version"], 1);
    assert_eq!(info.config_view["refresh_every"], "5s");
    let wire = serde_json::to_value(info).unwrap();
    assert!(wire.get("configView").is_some() && wire.get("assetsBase").is_some());

    // Second call returns the same instance.
    assert!(Arc::ptr_eq(&st, &host.boot().await.unwrap()));

    // Source gone: boots from the last-known-good cache.
    std::fs::remove_file(dir.path().join("pkgs/app.gembarq.pkg")).unwrap();
    host.reload().await;
    let st = host.boot().await.unwrap();
    assert_eq!(st.info().package.sequence, 3);
    assert!(st.info().package.cache_reason.is_some());
}

#[tokio::test]
async fn boot_errors_name_the_stage() {
    let dir = tempfile::tempdir().unwrap();
    let err = host(dir.path()).boot().await.unwrap_err();
    assert_eq!(err.stage, BootStage::Config);
    assert!(err.instancer_id.is_none());

    let dir = instancer_dir("");
    let err = host(dir.path()).boot().await.unwrap_err();
    assert_eq!(err.stage, BootStage::Package);
    assert_eq!(err.instancer_id.as_deref(), Some("LINE01-ST07"));

    // Unsupported behavior and capability, missing profile and config key.
    let bad = package_with(1, &entries("x"), |m| {
        m.requires.behaviors = vec!["SerialPort@1".into()];
        m.requires.host_capabilities = vec!["serial".into()];
        m.requires.profiles = vec!["erp".into()];
    });
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), bad).unwrap();
    let toml = std::fs::read_to_string(dir.path().join("instancer.toml")).unwrap();
    std::fs::write(
        dir.path().join("instancer.toml"),
        toml.replace("mes_base_url = \"http://mes.local:8080/api\"\n", ""),
    )
    .unwrap();
    let err = host(dir.path()).boot().await.unwrap_err();
    assert_eq!(err.stage, BootStage::Requirements);
    for want in ["SerialPort@1", "serial", "[profiles.erp]", "mes_base_url"] {
        assert!(err.message.contains(want), "{want}: {}", err.message);
    }
    assert!(!err.message.contains("refresh_every"), "{}", err.message);

    // Runtime range.
    let future = package_with(1, &entries("x"), |m| {
        m.requires.runtime = ">=9.0.0".into();
    });
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), future).unwrap();
    let err = host(dir.path()).boot().await.unwrap_err();
    assert_eq!(err.stage, BootStage::Requirements);
    assert!(err.message.contains(">=9.0.0"), "{}", err.message);
    let wire = serde_json::to_value(&err).unwrap();
    assert_eq!(wire["stage"], "requirements");
    assert_eq!(wire["instancerId"], "LINE01-ST07");
}

#[tokio::test]
async fn os_drops_go_to_the_current_station_scope() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), pkg(1)).unwrap();
    let st = host(dir.path()).boot().await.unwrap();
    let file: PathBuf = dir.path().join("drop/report.csv");
    std::fs::write(&file, "a,b\n1,2\n").unwrap();
    let folder = dir.path().join("drop");

    assert!(st.os_drop(1.0, 2.0, std::slice::from_ref(&file)).is_none());
    st.scope_open("app", None).unwrap();
    st.scope_open("station:Main#1", Some("app")).unwrap();
    let ev = st
        .os_drop(10.0, 20.0, &[folder.clone(), file.clone()])
        .unwrap();
    assert_eq!((ev.x, ev.y), (10.0, 20.0));
    assert_eq!(ev.files.len(), 1, "directories are skipped");
    assert_eq!(ev.files[0].name, "report.csv");
    assert_eq!(
        st.scopes.file_scope(&ev.files[0].id).unwrap(),
        "station:Main#1"
    );
    assert_eq!(
        st.scopes
            .read_text(&ev.files[0].id, 1024, None)
            .await
            .unwrap(),
        "a,b\n1,2\n"
    );

    // Leaving the station forgets its handles; the next station gets new drops.
    st.scope_close("station:Main#1");
    assert!(st.scopes.file_path(&ev.files[0].id).is_err());
    assert_eq!(st.drop_scope().as_deref(), Some("app"));
    st.scope_open("station:Done#2", Some("app")).unwrap();
    let ev = st.os_drop(0.0, 0.0, std::slice::from_ref(&file)).unwrap();
    assert_eq!(
        st.scopes.file_scope(&ev.files[0].id).unwrap(),
        "station:Done#2"
    );
    assert!(st.os_drop(0.0, 0.0, &[folder]).is_none(), "only folders");

    st.shutdown();
    assert!(st.drop_scope().is_none());
}

#[tokio::test]
async fn save_as_copies_the_handle_file() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), pkg(1)).unwrap();
    let st = host(dir.path()).boot().await.unwrap();
    st.scope_open("app", None).unwrap();
    let src = dir.path().join("drop/result.csv");
    std::fs::write(&src, "ok").unwrap();
    let h = st
        .register_paths("app", std::slice::from_ref(&src))
        .unwrap()
        .remove(0);

    assert_eq!(st.save_as_source("app", &h.id).unwrap(), "result.csv");
    assert!(st.save_as_source("nope", &h.id).is_err());
    assert!(st.save_as_source("app", "f-unknown").is_err());
    assert!(st.register_paths("nope", &[src]).is_err());

    let dest = dir.path().join("out.csv");
    let outcome = st.save_copy(&h.id, &dest).await.unwrap();
    assert_eq!(
        outcome,
        SaveOutcome::Saved {
            name: "out.csv".into()
        }
    );
    assert_eq!(std::fs::read_to_string(&dest).unwrap(), "ok");
    assert_eq!(
        serde_json::to_value(SaveOutcome::Cancelled).unwrap(),
        serde_json::json!({ "tag": "Cancelled" })
    );
}

#[tokio::test]
async fn assets_need_the_running_digest() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), pkg(1)).unwrap();
    let st = host(dir.path()).boot().await.unwrap();
    let digest = st
        .info()
        .package
        .digest
        .trim_start_matches("blake3:")
        .to_string();
    let (bytes, mime) = st.asset(&format!("/{digest}/img/logo.png")).unwrap();
    assert_eq!((bytes, mime), (&b"v1"[..], "image/png"));
    assert!(
        st.asset(&format!("{}/img/logo.png", "0".repeat(64)))
            .is_none()
    );
    assert!(st.asset(&format!("{digest}/img/../img/logo.png")).is_none());
    assert!(st.asset(&format!("{digest}/missing.png")).is_none());
    assert!(st.asset(&format!("{digest}/../ir.json")).is_none());
}

/// A-56: a viewer reads a packed document or a file handle piece by piece.
#[tokio::test]
async fn documents_are_read_in_pieces() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/app.gembarq.pkg"), pkg(1)).unwrap();
    let st = host(dir.path()).boot().await.unwrap();
    let asset = |path: &str| DocumentSource::Asset { path: path.into() };
    let doc = st.document_open(&asset("img/logo.png")).await.unwrap();
    assert_eq!((doc.name.as_str(), doc.size), ("logo.png", 2));
    assert_eq!(st.document_read(&doc.id, 1, 100).await.unwrap(), b"1");
    assert!(st.document_read(&doc.id, 9, 1).await.unwrap().is_empty());
    assert_eq!(st.document_read(&doc.id, 0, u64::MAX).await.unwrap(), b"v1");
    for bad in ["missing.pdf", "../ir.json", "img/../img/logo.png", ""] {
        assert!(st.document_open(&asset(bad)).await.is_err(), "{bad}");
    }
    assert!(st.document_read("asset:../ir.json", 0, 9).await.is_err());

    st.scopes.open("app", None).unwrap();
    let path = dir.path().join("wi.pdf");
    std::fs::write(&path, b"%PDF-1.7 body").unwrap();
    let handle = st.register_paths("app", &[path]).unwrap().remove(0);
    let doc = st
        .document_open(&DocumentSource::File {
            file_id: handle.id.clone(),
        })
        .await
        .unwrap();
    assert_eq!((doc.name.as_str(), doc.size), ("wi.pdf", 13));
    assert_eq!(st.document_read(&doc.id, 9, 4).await.unwrap(), b"body");
    // The handle goes with its scope.
    st.scopes.close("app");
    assert!(st.document_read(&doc.id, 0, 1).await.is_err());
    assert_eq!(
        serde_json::from_str::<DocumentSource>(r#"{"kind":"file","fileId":"f-1"}"#).unwrap(),
        DocumentSource::File {
            file_id: "f-1".into()
        }
    );
}

#[tokio::test]
async fn announces_newer_packages_and_reloads() {
    let dir = instancer_dir("");
    std::fs::write(dir.path().join("pkgs/a.gembarq.pkg"), pkg(1)).unwrap();
    let host = host(dir.path());
    let st = host.boot().await.unwrap();
    let seen: Collector<PkgUpdate> = Collector::default();
    st.watch_updates(seen.sink());

    // A newer package appears in the LAN folder.
    std::fs::write(dir.path().join("pkgs/b.gembarq.pkg"), pkg(2)).unwrap();
    seen.wait_for(10, "update notice", |v| {
        v.contains(&PkgUpdate::UpdateAvailable {
            version: "0.1.0".into(),
            sequence: 2,
        })
    })
    .await;

    // The webview applies it at a safe point: reload, then boot again.
    st.scope_open("app", None).unwrap();
    host.reload().await;
    assert!(!st.scopes.is_open("app"), "reload closes every scope");
    assert!(host.current().is_none());
    let st2 = host.boot().await.unwrap();
    assert_eq!(st2.info().package.sequence, 2);
    let wire = serde_json::to_value(PkgUpdate::Rejected {
        message: "x".into(),
    })
    .unwrap();
    assert_eq!(wire["kind"], "rejected");
}
