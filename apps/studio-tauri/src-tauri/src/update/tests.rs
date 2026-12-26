//! Updates against a pretend GitHub on this computer (A-77).

use std::collections::HashMap;
use std::io::{BufRead as _, BufReader, Write as _};
use std::net::TcpListener;
use std::sync::Arc;

use super::*;

const SETUP: &str = "Gembarq-Studio_1.1.0_x64-setup.exe";

/// Answers each path with a status and a body; everything else is 404.
struct Pretend {
    base: String,
    asked: Arc<Mutex<Vec<String>>>,
}

impl Pretend {
    fn start(answers: Vec<(&str, u16, Vec<u8>)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let answers: HashMap<String, (u16, Vec<u8>)> = answers
            .into_iter()
            .map(|(p, status, body)| (p.to_owned(), (status, body)))
            .collect();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&asked);
        std::thread::spawn(move || {
            for mut conn in listener.incoming().flatten() {
                let mut head = String::new();
                let mut lines = BufReader::new(conn.try_clone().unwrap());
                while lines.read_line(&mut head).unwrap_or(0) > 2 {}
                let path = head.split(' ').nth(1).unwrap_or_default().to_owned();
                log.lock().unwrap().push(head);
                let missing = (404, Vec::new());
                let (status, body) = answers.get(&path).unwrap_or(&missing);
                let _ = write!(
                    conn,
                    "HTTP/1.1 {status} x\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = conn.write_all(body);
            }
        });
        Self { base, asked }
    }

    fn source(&self) -> Source {
        Source::pretend(&self.base)
    }
}

fn latest(tag: &str, files: &[(&str, usize)]) -> Vec<u8> {
    let assets: Vec<_> = files
        .iter()
        .map(|(name, size)| serde_json::json!({ "name": name, "size": size, "browser_download_url": "http://evil.example/x" }))
        .collect();
    serde_json::json!({ "tag_name": tag, "body": "## What's new\n- Faster", "published_at": "2027-01-02T03:04:05Z", "assets": assets, "more": 1 })
        .to_string()
        .into_bytes()
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn v(s: &str) -> Version {
    Version::parse(s).unwrap()
}

/// A release 1.1.0 whose setup file is `body`, with `sums` as its list of checksums.
fn release(body: &[u8], sums: String) -> Pretend {
    let answer = latest("v1.1.0", &[(SETUP, body.len()), (SUMS, sums.len())]);
    Pretend::start(vec![
        ("/latest", 200, answer),
        (
            "/download/v1.1.0/Gembarq-Studio_1.1.0_x64-setup.exe",
            200,
            body.to_vec(),
        ),
        ("/download/v1.1.0/SHA256SUMS.txt", 200, sums.into_bytes()),
    ])
}

fn state(from: &Pretend, installed: Installed, dir: &Path) -> UpdateState {
    UpdateState::new(
        from.source(),
        v("1.0.0"),
        Some(installed),
        dir.to_path_buf(),
    )
}

#[test]
fn asks_the_repository_that_cargo_toml_names() {
    let s = Source::github();
    assert_eq!(
        s.latest,
        "https://api.github.com/repos/Sepiolina/gigi-ui/releases/latest"
    );
    assert_eq!(
        s.download,
        "https://github.com/Sepiolina/gigi-ui/releases/download"
    );
    assert!(s.https_only);
}

#[test]
fn a_preview_is_older_than_its_release() {
    assert!(version_of("v1.1.0-preview.2").unwrap() < v("1.1.0"));
    assert!(version_of("v1.1.0-preview.2").unwrap() > v("1.0.9"));
    assert!(this_version() >= v("0.1.0"));
}

#[test]
fn picks_the_file_that_fits_how_studio_was_installed() {
    let files = [
        "Gembarq-Instancer_1.1.0_x64-setup.exe",
        "Gembarq-Studio_1.1.0_x64-setup.exe",
        "Gembarq-Studio_1.1.0_x64_en-US.msi",
        "Gembarq-Studio_1.1.0_amd64.deb",
        "Gembarq-Studio_1.1.0_amd64.AppImage",
        SUMS,
    ]
    .map(|n| (n, 5));
    let pick = |files: &[(&str, usize)], how: Option<Installed>| {
        let answer = serde_json::from_slice(&latest("v1.1.0", files)).unwrap();
        let found = newer(answer, &v("1.0.0"), how.as_ref()).unwrap().unwrap();
        found.file.map(|(name, _)| name)
    };
    let image = Installed::AppImage("/x".into());
    for (how, name) in [
        (Installed::Setup, files[1].0),
        (Installed::Msi, files[2].0),
        (Installed::Deb, files[3].0),
        (image, files[4].0),
    ] {
        assert_eq!(pick(&files, Some(how)).as_deref(), Some(name));
    }
    // Built from source, no checksums, or no such file: the release is told, not fetched.
    assert_eq!(pick(&files, None), None);
    assert_eq!(pick(&files[..5], Some(Installed::Setup)), None);
    assert_eq!(pick(&files[2..], Some(Installed::Setup)), None);
    let odd = [("Gembarq-Studio_/../a_x64-setup.exe", 5), (SUMS, 5)];
    assert_eq!(pick(&odd, Some(Installed::Setup)), None);
}

#[tokio::test]
async fn tells_a_newer_release_and_nothing_else() {
    for (status, body, current, want) in [
        (200, latest("v1.1.0", &[]), "1.0.0", Ok(Some("1.1.0"))),
        (200, latest("v1.1.0", &[]), "1.1.0", Ok(None)),
        (200, latest("v1.1.0", &[]), "1.2.0", Ok(None)),
        (
            200,
            latest("v1.1.0", &[]),
            "1.1.0-preview.3",
            Ok(Some("1.1.0")),
        ),
        (404, vec![], "1.0.0", Ok(None)),
        (403, vec![], "1.0.0", Err(UpdateError::Busy)),
        (429, vec![], "1.0.0", Err(UpdateError::Busy)),
        (500, vec![], "1.0.0", Err(answer(500))),
        (200, latest("nightly", &[]), "1.0.0", Err(answer("nightly"))),
    ] {
        let hub = Pretend::start(vec![("/latest", status, body)]);
        let found = check(&hub.source(), &v(current), None).await;
        let found = found.map(|r| r.map(|r| r.version.to_string()));
        assert_eq!(found, want.map(|o| o.map(str::to_owned)));
        let asked = hub.asked.lock().unwrap().join("").to_lowercase();
        assert!(asked.contains("user-agent: gembarq-studio\r\n"), "{asked}");
    }
    let page = Pretend::start(vec![("/latest", 200, b"<html>Sign in</html>".to_vec())]);
    assert!(matches!(
        check(&page.source(), &v("1.0.0"), None).await,
        Err(UpdateError::Answer { .. })
    ));
    let nobody = Source::pretend("http://127.0.0.1:1");
    assert_eq!(
        check(&nobody, &v("1.0.0"), None).await,
        Err(UpdateError::Offline)
    );
}

#[tokio::test]
async fn fetches_checks_and_cleans_up() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path().join("updates");
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("Gembarq-Studio_1.0.5_x64-setup.exe"), "old").unwrap();
    let body = vec![7; 300_000];
    let hub = release(
        &body,
        format!("{}  other\n{}  {SETUP}\n", hex(b""), hex(&body)),
    );
    let s = state(&hub, Installed::Setup, &dir);

    assert_eq!(s.fetch(|_| ()).await, Err(UpdateError::Nothing));
    assert_eq!(s.page(), None);
    let offer = s.check().await.unwrap().unwrap();
    assert_eq!(offer.version, "1.1.0");
    assert_eq!(offer.size, Some(300_000));
    assert!(offer.notes.contains("Faster"));
    assert_eq!(s.page(), Some(format!("{}/tag/v1.1.0", hub.base)));

    let mut last = 0;
    s.fetch(|n| last = n).await.unwrap();
    assert_eq!(last, 300_000);
    let names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|f| f.unwrap().file_name())
        .collect();
    assert_eq!(names, [SETUP]);
    // Asking or fetching again does not load the same file twice.
    s.check().await.unwrap();
    let before = hub.asked.lock().unwrap().len();
    s.fetch(|_| ()).await.unwrap();
    assert_eq!(hub.asked.lock().unwrap().len(), before);
    // A file that changed while it waited is not started.
    std::fs::write(dir.join(SETUP), "changed").unwrap();
    assert_eq!(s.install(), Err(UpdateError::Damaged));
    clean(&dir);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
}

#[tokio::test]
async fn keeps_nothing_that_is_not_the_published_file() {
    let good = b"installer".as_slice();
    for (body, sums) in [
        (good, format!("{}  {SETUP}", hex(b"another"))),
        (good, format!("{}  other", hex(good))),
        (good, format!("zz  {SETUP}")),
        (good, String::new()),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let hub = release(body, sums);
        let s = state(&hub, Installed::Setup, dir.path());
        s.check().await.unwrap();
        assert_eq!(s.fetch(|_| ()).await, Err(UpdateError::Damaged));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
        assert_eq!(s.install(), Err(UpdateError::Nothing));
    }
}

#[tokio::test]
async fn stops_when_the_author_says_so() {
    let dir = tempfile::tempdir().unwrap();
    let body = vec![1; 3_000_000];
    let hub = release(&body, format!("{}  {SETUP}", hex(&body)));
    let s = state(&hub, Installed::Setup, dir.path());
    s.check().await.unwrap();
    assert_eq!(s.fetch(|_| s.stop()).await, Err(UpdateError::Stopped));
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    // The next try starts afresh.
    s.fetch(|_| ()).await.unwrap();
}

#[test]
fn starts_each_installer_its_own_way() {
    let file = Path::new("/tmp/My Files/new");
    let line = |how: &Installed| {
        let (program, args) = installer(how, file).unwrap();
        let program = program.file_name().unwrap().to_owned();
        std::iter::once(program)
            .chain(args)
            .map(|a| a.into_string().unwrap())
            .collect::<Vec<_>>()
            .join("|")
    };
    assert_eq!(line(&Installed::Setup), "new|/P|/R|/UPDATE");
    assert!(line(&Installed::Msi).starts_with("msiexec.exe|/i|/tmp/My Files/new|/passive"));
    assert_eq!(
        line(&Installed::Deb),
        "pkexec|apt-get|install|-y|/tmp/My Files/new"
    );
}

#[cfg(unix)]
#[test]
fn replaces_an_appimage_in_one_step() {
    use std::os::unix::fs::PermissionsExt as _;
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("Gembarq.AppImage");
    let path = dir.path().join("new");
    std::fs::write(&target, "old").unwrap();
    std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(&path, "new one").unwrap();
    let file = Fetched {
        sha256: sha256_of(&path).unwrap(),
        path,
    };
    assert_eq!(
        install(&Installed::AppImage(target.clone()), &file),
        Ok(Then::Restart)
    );
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "new one");
    let mode = std::fs::metadata(&target).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o755);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);

    let gone = Installed::AppImage(dir.path().join("gone/x.AppImage"));
    assert!(matches!(
        install(&gone, &file),
        Err(UpdateError::Install { .. })
    ));
}
