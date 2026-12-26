//! Updates of Gembarq Studio (A-77): asks GitHub for the latest release, fetches the installer
//! that fits how this Studio was installed, checks it and starts it.
//!
//! The page only says "check", "fetch" and "install"; it never names an address, a file or a
//! version, because its text can come from a release's notes. Everything it is told comes from
//! [`UpdateState`]. Nothing about the author, the PC or the open app is sent: GitHub sees a plain
//! `GET` and the name "gembarq-studio".

use std::ffi::OsString;
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use tokio_util::sync::CancellationToken;

/// Checksums of every file of a release, written by `.github/workflows/release.yml`.
pub const SUMS: &str = "SHA256SUMS.txt";
/// How Studio's files in a release start.
const PREFIX: &str = "Gembarq-Studio_";
/// An answer to "which release is the latest" is a few kilobytes.
const MAX_ANSWER: u64 = 2 * 1024 * 1024;
/// Installers are 10 to 90 MB; more than this is not one of ours.
const MAX_FILE: u64 = 1024 * 1024 * 1024;

/// Why an update did not work. The page has the words for each (`model/updates.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UpdateError {
    /// GitHub could not be reached.
    Offline,
    /// GitHub answers only so many questions an hour from one address.
    Busy,
    /// GitHub answered something else than expected.
    Answer {
        /// What it was.
        detail: String,
    },
    /// The file is not the one that was published.
    Damaged,
    /// The author stopped it.
    Stopped,
    /// The file could not be written.
    Disk {
        /// The system's reason.
        detail: String,
    },
    /// The installer did not start or did not finish.
    Install {
        /// The system's reason.
        detail: String,
    },
    /// There is nothing to fetch or install (any more): check again.
    Nothing,
}

type Result<T> = std::result::Result<T, UpdateError>;

fn disk(e: std::io::Error) -> UpdateError {
    UpdateError::Disk {
        detail: e.to_string(),
    }
}

fn answer(detail: impl std::fmt::Display) -> UpdateError {
    UpdateError::Answer {
        detail: detail.to_string(),
    }
}

/// How this Studio was installed, which decides the file it needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Installed {
    /// `…-setup.exe`, for one user.
    Setup,
    /// `….msi`, for every user of the PC; Windows asks for an administrator.
    Msi,
    /// The one file it runs from.
    AppImage(PathBuf),
    /// The system's package; it asks for an administrator.
    Deb,
}

impl Installed {
    /// How the running program was installed; `None` for one that was built from source.
    #[must_use]
    pub fn now(appimage: Option<OsString>) -> Option<Self> {
        use tauri::utils::config::BundleType;
        match tauri::utils::platform::bundle_type()? {
            BundleType::Nsis => Some(Self::Setup),
            BundleType::Msi => Some(Self::Msi),
            BundleType::Deb => Some(Self::Deb),
            BundleType::AppImage => appimage.map(|p| Self::AppImage(p.into())),
            _ => None,
        }
    }

    fn ending(&self) -> &'static str {
        match self {
            Self::Setup => "_x64-setup.exe",
            Self::Msi => "_x64_en-US.msi",
            Self::AppImage(_) => "_amd64.AppImage",
            Self::Deb => "_amd64.deb",
        }
    }
}

/// Where releases are.
#[derive(Debug, Clone)]
pub struct Source {
    /// Answers with the latest release (GitHub's REST API). Pre-releases are never the latest.
    pub latest: String,
    /// Files of a release are at `<download>/<tag>/<name>`.
    pub download: String,
    /// The page of a release is at `<page>/<tag>`.
    pub page: String,
    https_only: bool,
}

impl Source {
    /// Gembarq's repository on GitHub, as `Cargo.toml` names it.
    #[must_use]
    pub fn github() -> Self {
        let repo = env!("CARGO_PKG_REPOSITORY");
        let api = repo.replacen("https://github.com/", "https://api.github.com/repos/", 1);
        Self {
            latest: format!("{api}/releases/latest"),
            download: format!("{repo}/releases/download"),
            page: format!("{repo}/releases/tag"),
            https_only: true,
        }
    }

    /// A pretend GitHub at `base`, for tests.
    #[must_use]
    pub fn pretend(base: &str) -> Self {
        Self {
            latest: format!("{base}/latest"),
            download: format!("{base}/download"),
            page: format!("{base}/tag"),
            https_only: false,
        }
    }
}

/// The version of this Studio. A release build carries its tag, so that a pre-release
/// (`v1.1.0-preview.1`) knows that 1.1.0 is newer.
#[must_use]
pub fn this_version() -> Version {
    option_env!("GEMBARQ_RELEASE")
        .and_then(version_of)
        .or_else(|| version_of(env!("CARGO_PKG_VERSION")))
        .unwrap_or(Version::new(0, 0, 0))
}

fn version_of(tag: &str) -> Option<Version> {
    Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()
}

/// The parts of GitHub's answer that are used.
#[derive(Deserialize)]
struct Answer {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
}

/// A newer release.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    /// Its version.
    pub version: Version,
    /// Its tag, `v` and the version.
    pub tag: String,
    /// What is new, as written on GitHub (Markdown).
    pub notes: String,
    /// When it came out (RFC 3339).
    pub published: Option<String>,
    /// The file for this Studio and its size; `None` if it must be fetched by hand.
    pub file: Option<(String, u64)>,
}

/// What the page is told about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    /// `1.1.0`.
    pub version: String,
    /// What is new (Markdown).
    pub notes: String,
    /// When it came out.
    pub published: Option<String>,
    /// Bytes to fetch; `None` when Studio cannot install it by itself.
    pub size: Option<u64>,
}

impl From<&Release> for Offer {
    fn from(r: &Release) -> Self {
        Self {
            version: r.version.to_string(),
            notes: r.notes.clone(),
            published: r.published.clone(),
            size: r.file.as_ref().map(|(_, size)| *size),
        }
    }
}

/// A checked installer on this PC.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fetched {
    /// Where it is.
    pub path: PathBuf,
    /// Its published checksum; looked at once more before it runs.
    pub sha256: [u8; 32],
}

/// What Studio must do after [`install`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Then {
    /// Close: the installer waits for that, and starts the new Studio.
    Close,
    /// Start again: the new Studio is in place.
    Restart,
}

fn client(source: &Source) -> Result<reqwest::Client> {
    // Unlike an app's requests, this follows redirects (GitHub keeps files elsewhere) and uses the
    // system's proxy, as the author's browser does.
    reqwest::Client::builder()
        .https_only(source.https_only)
        .redirect(reqwest::redirect::Policy::limited(5))
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .user_agent("gembarq-studio")
        .build()
        .map_err(answer)
}

fn offline(e: reqwest::Error) -> UpdateError {
    if e.is_decode() || e.is_redirect() || e.is_builder() {
        answer(e.without_url())
    } else {
        UpdateError::Offline
    }
}

fn status(res: reqwest::Response) -> Result<reqwest::Response> {
    match res.status().as_u16() {
        200 => Ok(res),
        403 | 429 => Err(UpdateError::Busy),
        code => Err(answer(code)),
    }
}

async fn small(res: reqwest::Response) -> Result<Vec<u8>> {
    let mut res = res;
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(offline)? {
        out.extend_from_slice(&chunk);
        if out.len() as u64 > MAX_ANSWER {
            return Err(answer("too long"));
        }
    }
    Ok(out)
}

/// The latest release if it is newer than `current`.
///
/// # Errors
/// GitHub could not be asked, or did not answer as expected.
pub async fn check(
    source: &Source,
    current: &Version,
    installed: Option<&Installed>,
) -> Result<Option<Release>> {
    let res = client(source)?
        .get(&source.latest)
        .header("accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(offline)?;
    // No release yet that is not a pre-release.
    if res.status().as_u16() == 404 {
        return Ok(None);
    }
    let found: Answer = serde_json::from_slice(&small(status(res)?).await?).map_err(answer)?;
    newer(found, current, installed)
}

fn newer(
    found: Answer,
    current: &Version,
    installed: Option<&Installed>,
) -> Result<Option<Release>> {
    let version = version_of(&found.tag_name).ok_or_else(|| answer(&found.tag_name))?;
    if version <= *current {
        return Ok(None);
    }
    // Without the checksums nothing can be checked, so nothing is fetched.
    let has_sums = found.assets.iter().any(|a| a.name == SUMS);
    let file = installed.filter(|_| has_sums).and_then(|i| {
        found
            .assets
            .iter()
            .find(|a| {
                a.name.starts_with(PREFIX)
                    && a.name.ends_with(i.ending())
                    && a.name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            })
            .map(|a| (a.name.clone(), a.size))
    });
    Ok(Some(Release {
        version,
        tag: found.tag_name,
        notes: found.body.unwrap_or_default(),
        published: found.published_at,
        file,
    }))
}

/// The checksum of `name` in the text of `SHA256SUMS.txt` (`<hex>  <name>` lines).
fn sum_of(sums: &str, name: &str) -> Option<[u8; 32]> {
    let hex = sums.lines().find_map(|line| {
        let (hex, file) = line.split_once(char::is_whitespace)?;
        (file.trim_start().trim_start_matches('*') == name).then_some(hex)
    })?;
    if hex.len() != 64 || !hex.is_ascii() {
        return None;
    }
    let mut out = [0; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}

/// Fetches the release's file into `dir` and checks it. `progress` gets the bytes so far.
/// Older files in `dir` go away first: the folder holds nothing else.
///
/// # Errors
/// The file did not arrive, is not the published one, or could not be written. Nothing that could
/// be started is left behind then.
pub async fn fetch(
    source: &Source,
    release: &Release,
    dir: &Path,
    cancel: &CancellationToken,
    mut progress: impl FnMut(u64),
) -> Result<Fetched> {
    let Some((name, size)) = &release.file else {
        return Err(UpdateError::Nothing);
    };
    if *size > MAX_FILE {
        return Err(answer(format!("{size} bytes")));
    }
    prepare(dir).map_err(disk)?;
    let part = dir.join(format!("{name}.part"));
    let work = async {
        let http = client(source)?;
        let base = format!("{}/{}", source.download, release.tag);
        let get = |name: &str| http.get(format!("{base}/{name}")).send();
        let sums = small(status(get(SUMS).await.map_err(offline)?)?).await?;
        let sha256 = sum_of(&String::from_utf8_lossy(&sums), name).ok_or(UpdateError::Damaged)?;

        let mut res = status(get(name).await.map_err(offline)?)?;
        let mut out = std::fs::File::create(&part).map_err(disk)?;
        let (mut hash, mut done) = (Sha256::new(), 0);
        while let Some(chunk) = res.chunk().await.map_err(offline)? {
            done += chunk.len() as u64;
            if done > *size {
                return Err(UpdateError::Damaged);
            }
            hash.update(&chunk);
            out.write_all(&chunk).map_err(disk)?;
            progress(done);
        }
        out.sync_all().map_err(disk)?;
        if done != *size || hash.finalize()[..] != sha256 {
            return Err(UpdateError::Damaged);
        }
        Ok(sha256)
    };
    let sha256 = tokio::select! {
        biased;
        () = cancel.cancelled() => Err(UpdateError::Stopped),
        r = work => r,
    };
    let path = dir.join(name);
    match sha256.and_then(|s| std::fs::rename(&part, &path).map(|()| s).map_err(disk)) {
        Ok(sha256) => Ok(Fetched { path, sha256 }),
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

/// Makes `dir`, for this user only, and removes installers of earlier updates.
fn prepare(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    clean(dir);
    Ok(())
}

/// Removes fetched installers; they are of no use after the update.
pub fn clean(dir: &Path) {
    let Ok(files) = std::fs::read_dir(dir) else {
        return;
    };
    for f in files.flatten() {
        if f.file_name().to_string_lossy().starts_with(PREFIX) {
            let _ = std::fs::remove_file(f.path());
        }
    }
}

/// The program and arguments that install `file`; `None` when Studio replaces its own file.
fn installer(installed: &Installed, file: &Path) -> Option<(PathBuf, Vec<OsString>)> {
    let args = |list: &[&str]| list.iter().map(OsString::from).collect::<Vec<_>>();
    match installed {
        // Shows its progress, asks nothing, and starts Studio again.
        Installed::Setup => Some((file.into(), args(&["/P", "/R", "/UPDATE"]))),
        Installed::Msi => {
            let windows = std::env::var_os("SYSTEMROOT").unwrap_or_else(|| "C:\\Windows".into());
            let mut all = vec!["/i".into(), file.into()];
            all.extend(args(&["/passive", "/promptrestart", "AUTOLAUNCHAPP=True"]));
            Some((
                Path::new(&windows).join("System32").join("msiexec.exe"),
                all,
            ))
        }
        Installed::Deb => {
            let mut all = args(&["apt-get", "install", "-y"]);
            all.push(file.into());
            Some(("pkexec".into(), all))
        }
        Installed::AppImage(_) => None,
    }
}

/// Installs a fetched file, after one more look at its checksum.
///
/// # Errors
/// The file changed, or the installer did not start or was refused. The Studio that runs is
/// untouched then.
pub fn install(installed: &Installed, file: &Fetched) -> Result<Then> {
    if sha256_of(&file.path).map_err(disk)? != file.sha256 {
        return Err(UpdateError::Damaged);
    }
    let failed = |detail: String| UpdateError::Install { detail };
    if let Installed::AppImage(target) = installed {
        replace(target, &file.path).map_err(|e| failed(e.to_string()))?;
        return Ok(Then::Restart);
    }
    let Some((program, args)) = installer(installed, &file.path) else {
        return Err(UpdateError::Nothing);
    };
    let mut command = std::process::Command::new(&program);
    command.args(args).stdin(std::process::Stdio::null());
    let started = |e: std::io::Error| failed(format!("{}: {e}", program.display()));
    if *installed == Installed::Deb {
        // Linux keeps the files of a running program, so this one waits for the end.
        let end = command.status().map_err(started)?;
        return match end.code() {
            Some(0) => Ok(Then::Restart),
            // The author closed the question for the administrator's password.
            Some(126) => Err(UpdateError::Stopped),
            _ => Err(failed(format!("apt-get: {end}"))),
        };
    }
    command.spawn().map_err(started)?;
    Ok(Then::Close)
}

fn sha256_of(path: &Path) -> std::io::Result<[u8; 32]> {
    let mut file = std::fs::File::open(path)?;
    let (mut hash, mut buf) = (Sha256::new(), vec![0; 64 * 1024]);
    loop {
        match file.read(&mut buf)? {
            0 => break,
            n => hash.update(&buf[..n]),
        }
    }
    let mut out = [0; 32];
    out.copy_from_slice(&hash.finalize());
    Ok(out)
}

/// Puts `new` in the place of `target` in one step, so that there is always a whole program there.
fn replace(target: &Path, new: &Path) -> std::io::Result<()> {
    let mut beside = target.as_os_str().to_owned();
    beside.push(".new");
    let beside = PathBuf::from(beside);
    let done = (|| {
        std::fs::copy(new, &beside)?;
        std::fs::set_permissions(&beside, std::fs::metadata(target)?.permissions())?;
        std::fs::File::open(&beside)?.sync_all()?;
        std::fs::rename(&beside, target)
    })();
    if done.is_err() {
        let _ = std::fs::remove_file(&beside);
    }
    done
}

/// What was found and fetched, between the page's calls.
pub struct UpdateState {
    /// Where releases are.
    pub source: Source,
    current: Version,
    installed: Option<Installed>,
    dir: PathBuf,
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    release: Option<Release>,
    fetched: Option<Fetched>,
    cancel: CancellationToken,
}

impl UpdateState {
    /// For a Studio of version `current`, installed as `installed`, that keeps files in `dir`.
    #[must_use]
    pub fn new(
        source: Source,
        current: Version,
        installed: Option<Installed>,
        dir: PathBuf,
    ) -> Self {
        Self {
            source,
            current,
            installed,
            dir,
            inner: Mutex::default(),
        }
    }

    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Asks for a newer release and remembers it.
    ///
    /// # Errors
    /// See [`check`].
    pub async fn check(&self) -> Result<Option<Offer>> {
        let found = check(&self.source, &self.current, self.installed.as_ref()).await?;
        let offer = found.as_ref().map(Offer::from);
        let mut inner = self.inner();
        if inner.release != found {
            inner.fetched = None;
        }
        inner.release = found;
        Ok(offer)
    }

    /// Fetches the release that was found, unless that was done already.
    ///
    /// # Errors
    /// See [`fetch`].
    pub async fn fetch(&self, progress: impl FnMut(u64)) -> Result<()> {
        let (release, cancel) = {
            let mut inner = self.inner();
            if inner.fetched.is_some() {
                return Ok(());
            }
            inner.cancel.cancel();
            inner.cancel = CancellationToken::new();
            let release = inner.release.clone().ok_or(UpdateError::Nothing)?;
            (release, inner.cancel.clone())
        };
        let fetched = fetch(&self.source, &release, &self.dir, &cancel, progress).await?;
        self.inner().fetched = Some(fetched);
        Ok(())
    }

    /// Stops [`UpdateState::fetch`].
    pub fn stop(&self) {
        self.inner().cancel.cancel();
    }

    /// Starts the installer.
    ///
    /// # Errors
    /// See [`install`].
    pub fn install(&self) -> Result<Then> {
        let fetched = self.inner().fetched.clone().ok_or(UpdateError::Nothing)?;
        let installed = self.installed.as_ref().ok_or(UpdateError::Nothing)?;
        let then = install(installed, &fetched);
        if then == Err(UpdateError::Damaged) {
            self.inner().fetched = None;
        }
        then
    }

    /// The page of the release that was found.
    #[must_use]
    pub fn page(&self) -> Option<String> {
        let inner = self.inner();
        let release = inner.release.as_ref()?;
        Some(format!("{}/{}", self.source.page, release.tag))
    }
}

#[cfg(test)]
mod tests;
