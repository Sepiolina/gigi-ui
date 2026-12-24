//! Network allowlist and safe URL joining (RFC-001 §10.2 step 4, §10.4).
//!
//! The webview only names an API (`"Mes"`) and a relative path. The base URL comes from the
//! signed manifest plus `instancer.toml`; the joined URL must stay under that base.

use std::collections::BTreeMap;

use gembarq_pkg::manifest::{Manifest, ManifestBaseUrl};
use url::Url;

use crate::config::InstancerConfig;
use crate::http::SentFields;

/// A request URL that is not allowed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Denied(pub String);

impl std::fmt::Display for Denied {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

/// Declared APIs and their resolved base URLs.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NetworkPolicy {
    apis: BTreeMap<String, Url>,
}

impl NetworkPolicy {
    /// Builds the policy from `(api name, base URL)` pairs.
    pub fn new<I, N, U>(apis: I) -> Result<Self, String>
    where
        I: IntoIterator<Item = (N, U)>,
        N: Into<String>,
        U: AsRef<str>,
    {
        let mut out = BTreeMap::new();
        for (name, url) in apis {
            let name = name.into();
            let base = parse_base(url.as_ref()).map_err(|e| format!("API `{name}`: {e}"))?;
            out.insert(name, base);
        }
        Ok(Self { apis: out })
    }

    /// Builds the allowlist from the manifest's declared APIs, resolving `{"config": key}` base
    /// URLs from `instancer.toml` `[config]`. A missing key is a boot error.
    pub fn from_manifest(manifest: &Manifest, config: &InstancerConfig) -> Result<Self, String> {
        let mut pairs = Vec::new();
        for api in &manifest.network.apis {
            let url = match &api.base_url {
                ManifestBaseUrl::Literal(u) => u.clone(),
                ManifestBaseUrl::Config(key) => config.config_string(key).ok_or_else(|| {
                    format!(
                        "API `{}` needs config key `{key}`, which instancer.toml does not set",
                        api.name
                    )
                })?,
            };
            pairs.push((api.name.clone(), url));
        }
        Self::new(pairs)
    }

    /// Base URL of a declared API.
    #[must_use]
    pub fn base(&self, api: &str) -> Option<&Url> {
        self.apis.get(api)
    }

    /// Joins `path` (and `query`) onto the API's base URL. Rejects undeclared APIs, absolute URLs,
    /// `//`, backslashes, dot segments (also percent-encoded), and any result that leaves the
    /// base's scheme, host, port or path prefix.
    pub fn resolve(&self, api: &str, path: &str, query: &SentFields) -> Result<Url, Denied> {
        let base = self
            .apis
            .get(api)
            .ok_or_else(|| Denied(format!("API `{api}` is not declared by the package")))?;
        check_relative_path(path)?;
        let base_path = base.path().trim_end_matches('/');
        let rel = path.strip_prefix('/').unwrap_or(path);
        let joined_path = if rel.is_empty() {
            format!("{base_path}/")
        } else {
            format!("{base_path}/{rel}")
        };
        let mut url = base.clone();
        url.set_path(&joined_path);
        url.set_query(None);
        // A list that is empty adds nothing, and `?` alone should not appear.
        if query.values().any(|v| !v.values().is_empty()) {
            let mut q = url.query_pairs_mut();
            for (k, v) in query {
                for v in v.values() {
                    q.append_pair(k, v);
                }
            }
        }
        self.check_allowed(&url)?;
        Ok(url)
    }

    /// The allowlist check on a final URL: scheme, host and port equal a declared base and the
    /// path is under its path prefix (segment boundary).
    pub fn check_allowed(&self, url: &Url) -> Result<(), Denied> {
        let ok = self.apis.values().any(|base| {
            base.scheme() == url.scheme()
                && base.host_str() == url.host_str()
                && base.port_or_known_default() == url.port_or_known_default()
                && url.username().is_empty()
                && url.password().is_none()
                && under_prefix(base.path(), url.path())
        });
        if ok {
            Ok(())
        } else {
            Err(Denied(format!("`{url}` is not in the network allowlist")))
        }
    }
}

fn parse_base(text: &str) -> Result<Url, String> {
    let url = Url::parse(text).map_err(|e| format!("invalid base URL `{text}`: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("base URL `{text}` must be http or https"));
    }
    if url.host_str().is_none() {
        return Err(format!("base URL `{text}` has no host"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(format!("base URL `{text}` must not contain credentials"));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(format!(
            "base URL `{text}` must not have a query or fragment"
        ));
    }
    Ok(url)
}

fn under_prefix(base_path: &str, path: &str) -> bool {
    let prefix = base_path.trim_end_matches('/');
    prefix.is_empty()
        || path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.starts_with('/'))
}

fn check_relative_path(path: &str) -> Result<(), Denied> {
    let deny = |why: &str| Err(Denied(format!("path `{path}` rejected: {why}")));
    if path.contains("://") || path.contains(':') && !path.starts_with('/') {
        return deny("absolute URLs are not allowed");
    }
    if path.starts_with("//") || path.contains("//") {
        return deny("`//` is not allowed");
    }
    if path.contains('\\') {
        return deny("backslashes are not allowed");
    }
    if path.contains(['?', '#']) {
        return deny("query and fragment must be passed separately");
    }
    if path.chars().any(char::is_control) {
        return deny("control characters are not allowed");
    }
    for seg in path.split('/') {
        let decoded = seg.to_ascii_lowercase().replace("%2e", ".");
        if decoded == "." || decoded == ".." {
            return deny("dot segments are not allowed");
        }
        if seg.to_ascii_lowercase().contains("%2f") || seg.to_ascii_lowercase().contains("%5c") {
            return deny("encoded path separators are not allowed");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy() -> NetworkPolicy {
        NetworkPolicy::new([
            ("Mes", "http://mes.local:8080/api/v1"),
            ("Root", "https://tools.local"),
        ])
        .unwrap()
    }

    #[test]
    fn joins_under_base() {
        let p = policy();
        let mut q = BTreeMap::new();
        q.insert("station".to_string(), "ST 07".into());
        assert_eq!(
            p.resolve("Mes", "/scans", &q).unwrap().as_str(),
            "http://mes.local:8080/api/v1/scans?station=ST+07"
        );
        assert_eq!(
            p.resolve("Mes", "orders/SN-1%2Fx", &BTreeMap::new())
                .unwrap_err()
                .0,
            "path `orders/SN-1%2Fx` rejected: encoded path separators are not allowed"
        );
        assert_eq!(
            p.resolve("Root", "/", &BTreeMap::new()).unwrap().as_str(),
            "https://tools.local/"
        );
    }

    #[test]
    fn rejects_escapes() {
        let p = policy();
        let q = BTreeMap::new();
        for bad in [
            "http://evil.local/x",
            "//evil.local/x",
            "/a//b",
            "/../admin",
            "/a/%2e%2E/admin",
            "/a/./b",
            "\\evil",
            "/a?x=1",
            "/a#f",
            "javascript:alert(1)",
            "/a\nb",
        ] {
            assert!(p.resolve("Mes", bad, &q).is_err(), "{bad}");
        }
        assert!(p.resolve("Other", "/x", &q).is_err());
    }

    #[test]
    fn allowlist_checks_prefix_on_segment_boundary() {
        let p = policy();
        for (url, ok) in [
            ("http://mes.local:8080/api/v1/scans", true),
            ("http://mes.local:8080/api/v1", true),
            ("http://mes.local:8080/api/v10/scans", false),
            ("http://mes.local:8081/api/v1/scans", false),
            ("https://mes.local:8080/api/v1/scans", false),
            ("http://user@mes.local:8080/api/v1/scans", false),
            ("https://tools.local:443/anything", true),
        ] {
            assert_eq!(
                p.check_allowed(&Url::parse(url).unwrap()).is_ok(),
                ok,
                "{url}"
            );
        }
    }

    #[test]
    fn rejects_bad_bases() {
        for bad in ["ftp://x", "http://u:p@x", "http://x/?q", "not a url"] {
            assert!(NetworkPolicy::new([("A", bad)]).is_err(), "{bad}");
        }
    }
}
