//! `PackageSource` implementations and the last-known-good cache (RFC-001 §11.6).

mod common;

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use common::{marker, package, test_key};
use futures_util::StreamExt;
use gembarq_host::config::{InstancerConfig, TrustConfig, TrustMode};
use gembarq_host::package::{SourceError, source_from_config, verifier_from_config};
use gembarq_host::{
    DirectHttp, LanFolder, LoadOrigin, LocalFile, NetworkPolicy, PackageCache, PackageSource,
    StaticHttp,
};
use gembarq_pkg::{TrustedKeys, VerifyOptions};

fn keystore(dir: &std::path::Path) -> std::path::PathBuf {
    let path = dir.join("trusted_keys.toml");
    let tk = TrustedKeys {
        keys: vec![test_key().trusted_key()],
    };
    std::fs::write(&path, tk.to_toml()).unwrap();
    path
}

fn dev_key_verifier(dir: &std::path::Path) -> gembarq_host::package::SharedVerifier {
    verifier_from_config(
        &TrustConfig {
            mode: TrustMode::DevKey,
            keys: vec![],
            keystore: Some(keystore(dir)),
        },
        None,
    )
    .unwrap()
}

#[tokio::test]
async fn lan_folder_picks_highest_sequence_and_skips_partial_copies() {
    let temp = tempfile::tempdir().unwrap();
    let share = temp.path().join("share");
    std::fs::create_dir_all(&share).unwrap();
    std::fs::write(share.join("a.gembarq.pkg"), package(3, "three")).unwrap();
    std::fs::write(share.join("b.gembarq.pkg"), package(5, "five")).unwrap();
    let partial = package(9, "nine");
    std::fs::write(share.join("c.gembarq.pkg"), &partial[..partial.len() / 2]).unwrap();
    std::fs::write(share.join("notes.txt"), "x").unwrap();

    let source = LanFolder::new(&share, Some(Duration::from_millis(50)));
    let raw = source.fetch("ST07").await.unwrap();
    assert!(raw.origin.ends_with("b.gembarq.pkg"), "{}", raw.origin);

    let cache = PackageCache::new(temp.path().join("cache"));
    let verifier = dev_key_verifier(temp.path());
    let loaded = cache
        .load(
            &source,
            verifier.as_ref(),
            "ST07",
            &VerifyOptions::default(),
        )
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "five");
    assert!(matches!(loaded.origin, LoadOrigin::Source(_)));
    assert!(cache.package_path().exists());

    // The copy finishes: an update is announced and the next load takes sequence 9.
    let mut updates = source.updates("ST07").unwrap();
    tokio::time::sleep(Duration::from_millis(120)).await;
    std::fs::write(share.join("c.gembarq.pkg"), &partial).unwrap();
    let notice = tokio::time::timeout(Duration::from_secs(5), updates.next())
        .await
        .unwrap()
        .unwrap();
    assert!(notice.origin.ends_with("c.gembarq.pkg"));
    let loaded = cache
        .load(
            &source,
            verifier.as_ref(),
            "ST07",
            &VerifyOptions::default(),
        )
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "nine");
}

#[tokio::test]
async fn falls_back_to_last_known_good_and_refuses_rollback() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("app.gembarq.pkg");
    std::fs::write(&file, package(7, "seven")).unwrap();
    let source = LocalFile::new(&file);
    let cache = PackageCache::new(temp.path().join("cache"));
    let verifier = dev_key_verifier(temp.path());
    let opts = VerifyOptions::default();
    cache
        .load(&source, verifier.as_ref(), "ST07", &opts)
        .await
        .unwrap();

    // Source offline → boot from cache.
    std::fs::remove_file(&file).unwrap();
    let loaded = cache
        .load(&source, verifier.as_ref(), "ST07", &opts)
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "seven");
    assert!(
        matches!(&loaded.origin, LoadOrigin::Cache { reason } if reason.contains("no package found"))
    );

    // Older package on the source → rejected (anti-rollback), cache used.
    std::fs::write(&file, package(6, "six")).unwrap();
    let loaded = cache
        .load(&source, verifier.as_ref(), "ST07", &opts)
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "seven");
    assert!(matches!(&loaded.origin, LoadOrigin::Cache { reason } if reason.contains("downgrade")));

    // Tampered package → rejected, cache used.
    let mut bad = package(8, "eight");
    let last = bad.len() - 1;
    bad[last] ^= 1;
    std::fs::write(&file, bad).unwrap();
    let loaded = cache
        .load(&source, verifier.as_ref(), "ST07", &opts)
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "seven");

    // No cache either → a load error that names both failures.
    let empty = PackageCache::new(temp.path().join("empty-cache"));
    std::fs::remove_file(&file).unwrap();
    let err = empty
        .load(&source, verifier.as_ref(), "ST07", &opts)
        .await
        .unwrap_err();
    assert!(err.to_string().contains("last-known-good cache"), "{err}");
}

#[tokio::test]
async fn static_http_uses_etag_and_announces_updates() {
    let server = gembarq_mock_server::spawn().await;
    server.state.set_package("v1", package(1, "one"));
    let transport = Arc::new(DirectHttp::new(&BTreeMap::new()).unwrap());
    let url = url::Url::parse(&format!("{}/pkg/app.gembarq.pkg", server.url())).unwrap();
    let source = StaticHttp::new(url, None, Some(Duration::from_millis(50)), transport);
    let first = source.fetch("ST07").await.unwrap();
    let second = source.fetch("ST07").await.unwrap();
    assert_eq!(first.bytes, second.bytes);
    assert_eq!(server.state.package_gets(), 1, "second fetch was a 304");

    let mut updates = source.updates("ST07").unwrap();
    server.state.set_package("v2", package(2, "two"));
    tokio::time::timeout(Duration::from_secs(5), updates.next())
        .await
        .unwrap()
        .unwrap();
    let temp = tempfile::tempdir().unwrap();
    let cache = PackageCache::new(temp.path().join("cache"));
    let loaded = cache
        .load(
            &source,
            dev_key_verifier(temp.path()).as_ref(),
            "ST07",
            &VerifyOptions::default(),
        )
        .await
        .unwrap();
    assert_eq!(marker(&loaded.package), "two");
}

#[tokio::test]
async fn sources_and_allowlist_from_instancer_toml() {
    let temp = tempfile::tempdir().unwrap();
    keystore(temp.path());
    std::fs::create_dir_all(temp.path().join("pkgs")).unwrap();
    std::fs::write(temp.path().join("pkgs/app.gembarq.pkg"), package(4, "four")).unwrap();
    let text = r#"
instancer_id = "LINE01-ST07"

[package]
source = "lan_folder"
path = "pkgs"
cache_dir = "cache"

[trust]
mode = "dev_key"
keystore = "trusted_keys.toml"

[config]
mes_base_url = "http://mes.local:8080/api"

[profiles.mes]
headers = { "X-Api-Key" = "env:GEMBARQ_MES_KEY" }
"#;
    let cfg = InstancerConfig::parse(text, temp.path()).unwrap();
    let transport = Arc::new(DirectHttp::new(&cfg.profiles).unwrap());
    let source = source_from_config(&cfg.package, transport).unwrap();
    assert_eq!(source.describe().kind, "lan_folder");
    let verifier = verifier_from_config(&cfg.trust, None).unwrap();
    let loaded = PackageCache::new(&cfg.package.cache_dir)
        .load(
            source.as_ref(),
            verifier.as_ref(),
            &cfg.instancer_id,
            &VerifyOptions::default(),
        )
        .await
        .unwrap();
    let policy = NetworkPolicy::from_manifest(&loaded.package.manifest, &cfg).unwrap();
    assert_eq!(
        policy.base("Mes").unwrap().as_str(),
        "http://mes.local:8080/api"
    );

    // Missing config key for a declared API is a boot error.
    let mut no_url = cfg.clone();
    no_url.config.clear();
    let err = NetworkPolicy::from_manifest(&loaded.package.manifest, &no_url).unwrap_err();
    assert!(err.contains("mes_base_url"), "{err}");
}

#[test]
fn trust_config_errors() {
    let temp = tempfile::tempdir().unwrap();
    let ks = keystore(temp.path());
    let only_other = TrustConfig {
        mode: TrustMode::DevKey,
        keys: vec!["dev:0000000000000000".into()],
        keystore: Some(ks),
    };
    assert!(verifier_from_config(&only_other, None).is_err());
    let unsigned = TrustConfig {
        mode: TrustMode::DevUnsigned,
        keys: vec![],
        keystore: None,
    };
    assert!(verifier_from_config(&unsigned, Some("production")).is_err());
    assert!(verifier_from_config(&unsigned, None).is_ok());
}

#[tokio::test]
async fn local_file_errors() {
    let missing = LocalFile::new("/definitely/not/here.gembarq.pkg");
    assert!(matches!(
        missing.fetch("x").await,
        Err(SourceError::NotFound(_))
    ));
    assert!(missing.updates("x").is_none());
}
