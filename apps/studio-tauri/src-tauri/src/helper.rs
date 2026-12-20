//! The A-36 helper's link to a model server. Studio's page cannot reach the network (its CSP
//! allows only IPC), so the chat request goes through here, and only to a server on this
//! computer: the author's code never leaves the machine.

use std::net::IpAddr;
use std::time::Duration;

/// Longest answer Studio waits for: small local models on a factory PC can be slow.
const TIMEOUT: Duration = Duration::from_secs(120);

/// The `/chat/completions` address for `base` if it is an http(s) URL on this computer.
///
/// # Errors
/// A plain sentence when the URL is not valid or names another computer.
pub fn loopback_endpoint(base: &str) -> Result<String, String> {
    let refuse = || {
        "The helper only talks to a model server on this computer (localhost or 127.0.0.1)."
            .to_owned()
    };
    let url = reqwest::Url::parse(base).map_err(|_| format!("'{base}' is not a valid address."))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(refuse());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(refuse());
    }
    let local = match url.host() {
        Some(url::Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => IpAddr::V4(ip).is_loopback(),
        Some(url::Host::Ipv6(ip)) => IpAddr::V6(ip).is_loopback(),
        None => false,
    };
    if !local {
        return Err(refuse());
    }
    Ok(format!("{}/chat/completions", base.trim_end_matches('/')))
}

/// Posts `body` (an OpenAI-compatible chat request) and returns the response body.
///
/// # Errors
/// A plain sentence: refused address, no server, or the server's status and message.
pub async fn chat(url: &str, body: String) -> Result<String, String> {
    let endpoint = loopback_endpoint(url)?;
    // No redirects and no proxy: either could carry the request to another computer.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .post(&endpoint)
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "The model server took too long to answer.".to_owned()
            } else {
                format!("No model server is answering at {url}. Is it running?")
            }
        })?;
    let status = res.status();
    let text = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let short: String = text.chars().take(200).collect();
        return Err(format!(
            "The model server answered {}: {short}",
            status.as_u16()
        ));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::loopback_endpoint;

    #[test]
    fn only_this_computer() {
        assert_eq!(
            loopback_endpoint("http://localhost:11434/v1/").unwrap(),
            "http://localhost:11434/v1/chat/completions"
        );
        assert!(loopback_endpoint("http://127.0.0.1:8080/v1").is_ok());
        assert!(loopback_endpoint("http://127.4.5.6/v1").is_ok());
        assert!(loopback_endpoint("http://[::1]:8080/v1").is_ok());
        for bad in [
            "http://example.com/v1",
            "http://192.168.1.5:11434/v1",
            "http://localhost.example.com/v1",
            "http://user@localhost/v1",
            "file:///etc/passwd",
            "ftp://localhost/",
            "not a url",
        ] {
            assert!(loopback_endpoint(bad).is_err(), "{bad}");
        }
    }
}
