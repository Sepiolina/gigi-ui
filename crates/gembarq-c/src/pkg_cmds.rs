//! `keygen`, `pack`, `sign`, `verify` and `inspect` subcommands (RFC-001 §11, PR-10).

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use gembarq_pkg::keys::{DevKeyPair, TrustedKeys, default_key_dir, is_valid_namespace};
use gembarq_pkg::manifest::{PackOptions, build_package, is_valid_name, sign_package};
use gembarq_pkg::rollback::{FileSequenceStore, MemorySequenceStore, SequenceStore};
use gembarq_pkg::verify::{
    DevKeyEd25519, TrustLevel, TrustVerifier, VerifyOptions, accept, verify,
};
use gembarq_pkg::{PackageFile, PackageLimits, tar, time};

/// Parsed `--flag value` / `--switch` / positional arguments.
struct Args {
    cmd: &'static str,
    values: BTreeMap<String, Vec<String>>,
    switches: Vec<String>,
    positional: Vec<String>,
}

impl Args {
    fn parse(
        cmd: &'static str,
        raw: &[String],
        value_flags: &[&str],
        switch_flags: &[&str],
    ) -> Result<Self, ExitCode> {
        let mut args = Self {
            cmd,
            values: BTreeMap::new(),
            switches: Vec::new(),
            positional: Vec::new(),
        };
        let mut i = 0;
        while i < raw.len() {
            let a = raw[i].as_str();
            if value_flags.contains(&a) {
                let Some(v) = raw.get(i + 1) else {
                    return Err(usage_err(cmd, &format!("`{a}` needs a value")));
                };
                args.values
                    .entry(a.to_string())
                    .or_default()
                    .push(v.clone());
                i += 2;
            } else if switch_flags.contains(&a) {
                args.switches.push(a.to_string());
                i += 1;
            } else if a.starts_with('-') {
                return Err(usage_err(cmd, &format!("unknown option `{a}`")));
            } else {
                args.positional.push(a.to_string());
                i += 1;
            }
        }
        Ok(args)
    }

    fn one(&self, flag: &str) -> Option<&str> {
        self.values
            .get(flag)
            .and_then(|v| v.last())
            .map(String::as_str)
    }

    fn all(&self, flag: &str) -> &[String] {
        self.values.get(flag).map(Vec::as_slice).unwrap_or_default()
    }

    fn has(&self, flag: &str) -> bool {
        self.switches.iter().any(|s| s == flag)
    }

    fn single_input(&self) -> Result<&str, ExitCode> {
        match self.positional.as_slice() {
            [one] => Ok(one),
            [] => Err(usage_err(self.cmd, "missing input file")),
            _ => Err(usage_err(self.cmd, "expected a single input file")),
        }
    }
}

fn usage_err(cmd: &str, msg: &str) -> ExitCode {
    eprintln!("gembarq-c {cmd}: {msg}\n{}", super::usage());
    ExitCode::from(2)
}

fn fail(cmd: &str, msg: impl std::fmt::Display) -> ExitCode {
    eprintln!("gembarq-c {cmd}: {msg}");
    ExitCode::from(1)
}

fn read_key(cmd: &str, path: &str) -> Result<DevKeyPair, ExitCode> {
    let text = fs::read_to_string(path)
        .map_err(|e| fail(cmd, format!("cannot read key `{path}`: {e}")))?;
    DevKeyPair::from_json(&text).map_err(|e| fail(cmd, format!("`{path}`: {e}")))
}

fn read_package(
    cmd: &str,
    path: &str,
    limits: &PackageLimits,
) -> Result<(Vec<u8>, PackageFile), ExitCode> {
    let bytes = fs::read(path).map_err(|e| fail(cmd, format!("cannot read `{path}`: {e}")))?;
    let pkg =
        PackageFile::parse(&bytes, limits).map_err(|e| fail(cmd, format!("`{path}`: {e}")))?;
    Ok((bytes, pkg))
}

fn write_file(cmd: &str, path: &Path, bytes: &[u8]) -> Result<(), ExitCode> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)
            .map_err(|e| fail(cmd, format!("cannot create `{}`: {e}", parent.display())))?;
    }
    fs::write(path, bytes).map_err(|e| fail(cmd, format!("cannot write `{}`: {e}", path.display())))
}

/// `gembarq-c keygen [--namespace dev] [--name dev] [--out-dir <dir>] [--force]`
pub fn cmd_keygen(raw: &[String]) -> ExitCode {
    let args = match Args::parse(
        "keygen",
        raw,
        &["--namespace", "--name", "--out-dir"],
        &["--force"],
    ) {
        Ok(a) => a,
        Err(code) => return code,
    };
    if !args.positional.is_empty() {
        return usage_err("keygen", "unexpected positional argument");
    }
    let ns = args.one("--namespace").unwrap_or("dev");
    if !is_valid_namespace(ns) {
        return usage_err("keygen", "namespace must match [a-z0-9-]+");
    }
    let name = args.one("--name").unwrap_or(ns);
    if !is_valid_name(name) {
        return usage_err("keygen", "key name must match [a-z0-9][a-z0-9._-]*");
    }
    let dir = match args
        .one("--out-dir")
        .map(PathBuf::from)
        .or_else(default_key_dir)
    {
        Some(d) => d,
        None => {
            return fail(
                "keygen",
                "cannot find the user profile directory; pass --out-dir",
            );
        }
    };
    let secret_path = dir.join(format!("{name}.ed25519"));
    let public_path = dir.join(format!("{name}.trusted_keys.toml"));
    if secret_path.exists() && !args.has("--force") {
        return fail(
            "keygen",
            format!(
                "`{}` already exists (use --force to replace)",
                secret_path.display()
            ),
        );
    }
    let kp = match DevKeyPair::generate(ns) {
        Ok(k) => k,
        Err(e) => return fail("keygen", e),
    };
    if let Err(code) = write_secret(&secret_path, kp.to_json().as_bytes()) {
        return code;
    }
    let trusted = TrustedKeys {
        keys: vec![kp.trusted_key()],
    }
    .to_toml();
    if let Err(code) = write_file("keygen", &public_path, trusted.as_bytes()) {
        return code;
    }
    println!("key_id  {}", kp.key_id);
    println!("secret  {}", secret_path.display());
    println!(
        "public  {}  (add to the Station's trusted_keys.toml)",
        public_path.display()
    );
    ExitCode::SUCCESS
}

fn write_secret(path: &Path, bytes: &[u8]) -> Result<(), ExitCode> {
    write_file("keygen", path, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            fail(
                "keygen",
                format!("cannot restrict `{}`: {e}", path.display()),
            )
        })?;
    }
    Ok(())
}

/// `gembarq-c pack --sequence <n> [...] <file.gembarq>`
pub fn cmd_pack(raw: &[String]) -> ExitCode {
    let args = match Args::parse(
        "pack",
        raw,
        &[
            "--sequence",
            "--name",
            "--out",
            "--created-at",
            "--expires-at",
            "--assets",
            "--key",
        ],
        &["--no-source", "--deny-warnings"],
    ) {
        Ok(a) => a,
        Err(code) => return code,
    };
    let input = match args.single_input() {
        Ok(p) => p.to_string(),
        Err(code) => return code,
    };
    let Some(sequence) = args.one("--sequence") else {
        return usage_err(
            "pack",
            "`--sequence <n>` is required (monotonic per package name, anti-rollback)",
        );
    };
    let Ok(sequence) = sequence.parse::<u64>() else {
        return usage_err("pack", "`--sequence` must be a non-negative integer");
    };
    let src = match fs::read_to_string(&input) {
        Ok(s) => s,
        Err(e) => return fail("pack", format!("cannot read `{input}`: {e}")),
    };
    let res = gembarq_ir::compile(&src, &input);
    for err in &res.syntax_errors {
        let start: u32 = err.range.start().into();
        eprintln!("{input}:{start}: error: {}", err.message);
    }
    if !res.diagnostics.is_empty() {
        eprintln!(
            "=== {input} ===\n{}",
            gembarq_sema::render_diagnostics(&src, &res.diagnostics)
        );
    }
    let has_warnings = res
        .diagnostics
        .iter()
        .any(|d| d.severity == gembarq_sema::Severity::Warning);
    let (Some(ir), Some(canonical)) = (res.ir.as_ref(), res.canonical_json.as_deref()) else {
        return ExitCode::from(1);
    };
    if args.has("--deny-warnings") && has_warnings {
        return ExitCode::from(1);
    }

    let file_name = Path::new(&input)
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("app.gembarq");
    let stem = Path::new(&input)
        .file_stem()
        .and_then(|f| f.to_str())
        .unwrap_or("app");
    let name = args.one("--name").unwrap_or(stem).to_string();
    let mut assets = BTreeMap::new();
    if let Some(dir) = args.one("--assets")
        && let Err(e) = collect_assets(Path::new(dir), Path::new(dir), &mut assets)
    {
        return fail("pack", format!("cannot read assets `{dir}`: {e}"));
    }
    let opts = PackOptions {
        name: name.clone(),
        sequence,
        created_at: args
            .one("--created-at")
            .map_or_else(|| time::format_rfc3339(time::now_unix()), str::to_string),
        expires_at: args.one("--expires-at").map(str::to_string),
        compiler_version: env!("CARGO_PKG_VERSION").to_string(),
        source: (!args.has("--no-source")).then(|| (file_name.to_string(), src.clone())),
        assets,
    };
    let (manifest, mut pkg) = match build_package(ir, canonical, &opts) {
        Ok(p) => p,
        Err(e) => return fail("pack", e),
    };
    for key_path in args.all("--key") {
        let key = match read_key("pack", key_path) {
            Ok(k) => k,
            Err(code) => return code,
        };
        if let Err(e) = sign_package(&mut pkg, &key) {
            return fail("pack", e);
        }
    }
    let out = args.one("--out").map_or_else(
        || PathBuf::from(format!("{name}.gembarq.pkg")),
        PathBuf::from,
    );
    if let Err(code) = write_file("pack", &out, &pkg.to_bytes()) {
        return code;
    }
    println!(
        "packed {} {} sequence={} payload={} signatures={} -> {}",
        manifest.name,
        manifest.version,
        manifest.sequence,
        manifest.payload.digest,
        pkg.signatures.len(),
        out.display()
    );
    ExitCode::SUCCESS
}

fn collect_assets(
    root: &Path,
    dir: &Path,
    out: &mut BTreeMap<String, Vec<u8>>,
) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_assets(root, &path, out)?;
        } else {
            let rel = path.strip_prefix(root).expect("walked under root");
            let rel: Vec<String> = rel
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect();
            out.insert(rel.join("/"), fs::read(&path)?);
        }
    }
    Ok(())
}

/// `gembarq-c sign --key <file> [--key <file>...] [--out <path>] <pkg>`
pub fn cmd_sign(raw: &[String]) -> ExitCode {
    let args = match Args::parse("sign", raw, &["--key", "--out"], &[]) {
        Ok(a) => a,
        Err(code) => return code,
    };
    let input = match args.single_input() {
        Ok(p) => p.to_string(),
        Err(code) => return code,
    };
    if args.all("--key").is_empty() {
        return usage_err("sign", "at least one `--key <file>` is required");
    }
    let (_, mut pkg) = match read_package("sign", &input, &PackageLimits::default()) {
        Ok(p) => p,
        Err(code) => return code,
    };
    for key_path in args.all("--key") {
        let key = match read_key("sign", key_path) {
            Ok(k) => k,
            Err(code) => return code,
        };
        if let Err(e) = sign_package(&mut pkg, &key) {
            return fail("sign", e);
        }
        println!("signed with {}", key.key_id);
    }
    let out = PathBuf::from(args.one("--out").unwrap_or(&input));
    match write_file("sign", &out, &pkg.to_bytes()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(code) => code,
    }
}

/// `gembarq-c verify (--trusted-keys <toml> | --dev-unsigned) [...] <pkg>`
pub fn cmd_verify(raw: &[String]) -> ExitCode {
    let args = match Args::parse(
        "verify",
        raw,
        &[
            "--trusted-keys",
            "--sequence-store",
            "--max-payload",
            "--now",
        ],
        &["--dev-unsigned", "--allow-downgrade", "--record"],
    ) {
        Ok(a) => a,
        Err(code) => return code,
    };
    let input = match args.single_input() {
        Ok(p) => p.to_string(),
        Err(code) => return code,
    };
    let policy: Box<dyn TrustVerifier> =
        match (args.one("--trusted-keys"), args.has("--dev-unsigned")) {
            (Some(_), true) => {
                return usage_err("verify", "use either --trusted-keys or --dev-unsigned");
            }
            (None, false) => {
                return usage_err("verify", "pass --trusted-keys <toml> or --dev-unsigned");
            }
            (Some(path), false) => {
                let text = match fs::read_to_string(path) {
                    Ok(t) => t,
                    Err(e) => return fail("verify", format!("cannot read `{path}`: {e}")),
                };
                match TrustedKeys::from_toml(&text) {
                    Ok(k) => Box::new(DevKeyEd25519::new(k)),
                    Err(e) => return fail("verify", e),
                }
            }
            (None, true) => match dev_unsigned() {
                Ok(p) => p,
                Err(code) => return code,
            },
        };
    let mut opts = VerifyOptions {
        allow_downgrade: args.has("--allow-downgrade"),
        ..VerifyOptions::default()
    };
    if let Some(max) = args.one("--max-payload") {
        match max.parse() {
            Ok(n) => opts.limits.max_payload = n,
            Err(_) => return usage_err("verify", "`--max-payload` must be a byte count"),
        }
    }
    if let Some(now) = args.one("--now") {
        match time::parse_rfc3339(now) {
            Some(n) => opts.now_unix = n,
            None => return usage_err("verify", "`--now` must be RFC 3339 UTC"),
        }
    }
    let mut store: Box<dyn SequenceStore> = match args.one("--sequence-store") {
        Some(path) => Box::new(FileSequenceStore::new(path)),
        None => Box::new(MemorySequenceStore::default()),
    };
    let bytes = match fs::read(&input) {
        Ok(b) => b,
        Err(e) => return fail("verify", format!("cannot read `{input}`: {e}")),
    };
    let verified = match verify(&bytes, policy.as_ref(), store.as_ref(), &opts) {
        Ok(v) => v,
        Err(e) => return fail("verify", format!("REJECTED `{input}`: {e}")),
    };
    if args.has("--record") {
        if args.one("--sequence-store").is_none() {
            return usage_err("verify", "--record needs --sequence-store <file>");
        }
        if let Err(e) = accept(store.as_mut(), &verified) {
            return fail("verify", e);
        }
    }
    let trust = match verified.trust_level {
        TrustLevel::DevUnsigned => "UNSIGNED DEV PACKAGE".to_string(),
        TrustLevel::DevSigned => {
            let ids: Vec<&str> = verified
                .valid_signatures
                .iter()
                .map(|s| s.key_id.as_str())
                .collect();
            format!("DEV-SIGNED · key {}", ids.join(", "))
        }
    };
    let m = &verified.manifest;
    println!(
        "OK {} {} sequence={} [{trust}]",
        m.name, m.version, m.sequence
    );
    ExitCode::SUCCESS
}

#[cfg(feature = "dev-unsigned")]
fn dev_unsigned() -> Result<Box<dyn TrustVerifier>, ExitCode> {
    match gembarq_pkg::DevUnsigned::new() {
        Ok(p) => Ok(Box::new(p)),
        Err(e) => Err(fail("verify", e)),
    }
}

#[cfg(not(feature = "dev-unsigned"))]
fn dev_unsigned() -> Result<Box<dyn TrustVerifier>, ExitCode> {
    Err(fail(
        "verify",
        "this build does not include the DevUnsigned policy",
    ))
}

/// `gembarq-c inspect [--json] <pkg>` (framing only; nothing is verified).
pub fn cmd_inspect(raw: &[String]) -> ExitCode {
    let args = match Args::parse("inspect", raw, &[], &["--json"]) {
        Ok(a) => a,
        Err(code) => return code,
    };
    let input = match args.single_input() {
        Ok(p) => p.to_string(),
        Err(code) => return code,
    };
    let (bytes, pkg) = match read_package("inspect", &input, &PackageLimits::default()) {
        Ok(p) => p,
        Err(code) => return code,
    };
    let manifest: serde_json::Value =
        serde_json::from_slice(&pkg.manifest).unwrap_or(serde_json::Value::Null);
    let entries: Vec<serde_json::Value> = match tar::read(&pkg.payload) {
        Ok(e) => e
            .iter()
            .map(|(p, d)| serde_json::json!({ "path": p, "size": d.len() }))
            .collect(),
        Err(e) => vec![serde_json::json!({ "error": e.to_string() })],
    };
    if args.has("--json") {
        let doc = serde_json::json!({
            "verified": false,
            "file_size": bytes.len(),
            "manifest": manifest,
            "signatures": pkg.signatures.iter().map(|s| serde_json::json!({ "alg": s.alg, "key_id": s.key_id })).collect::<Vec<_>>(),
            "payload_entries": entries,
        });
        println!("{}", serde_json::to_string_pretty(&doc).expect("json"));
        return ExitCode::SUCCESS;
    }
    println!(
        "{input} ({} bytes) — NOT VERIFIED, use `gembarq-c verify`",
        bytes.len()
    );
    println!("\nmanifest ({} bytes):", pkg.manifest.len());
    println!("{}", serde_json::to_string_pretty(&manifest).expect("json"));
    println!("\nsignatures ({}):", pkg.signatures.len());
    for s in &pkg.signatures {
        println!("  {} {}", s.alg, s.key_id);
    }
    println!("\npayload ({} bytes):", pkg.payload.len());
    for e in &entries {
        match (e.get("path"), e.get("size")) {
            (Some(p), Some(n)) => println!("  {:>8}  {}", n, p.as_str().unwrap_or_default()),
            _ => println!("  {e}"),
        }
    }
    ExitCode::SUCCESS
}
