//! Binary `.gembarq.pkg` framing (RFC-001 §11.2). All integers are little-endian.
//!
//! ```text
//! magic "GEMBARQ\0" | format_ver u16 | flags u16 | manifest_len u32 | manifest
//!                   | sigs_len u32 | signatures (JSON array) | payload_len u64 | payload
//! ```

use serde::{Deserialize, Serialize};

use crate::{FORMAT_VERSION, PKG_MAGIC};

/// One entry of the unsigned signature array (`[{ alg, key_id, sig }]`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignatureEntry {
    /// Algorithm identifier from the registry (`"Ed25519"`, later `"ML-DSA-65"`).
    pub alg: String,
    /// Signer key identifier, `<namespace>:<16 hex of blake3(public_key)>`.
    pub key_id: String,
    /// Unpadded base64url signature over the exact manifest bytes.
    pub sig: String,
}

/// Size limits enforced while parsing (§11.4 step 1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PackageLimits {
    /// Maximum manifest size in bytes.
    pub max_manifest: usize,
    /// Maximum signature-array size in bytes.
    pub max_signatures: usize,
    /// Maximum payload size in bytes.
    pub max_payload: u64,
}

impl Default for PackageLimits {
    fn default() -> Self {
        Self {
            max_manifest: 64 * 1024,
            max_signatures: 64 * 1024,
            max_payload: 256 * 1024 * 1024,
        }
    }
}

/// A parsed but **unverified** package file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageFile {
    /// Exact stored manifest bytes (the signed bytes).
    pub manifest: Vec<u8>,
    /// Unsigned signature entries.
    pub signatures: Vec<SignatureEntry>,
    /// Payload bytes (deterministic tar).
    pub payload: Vec<u8>,
}

/// Framing parse error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FramingError {
    /// File does not start with `GEMBARQ\0`.
    BadMagic,
    /// Unsupported `format_ver`.
    UnsupportedVersion(u16),
    /// Reserved `flags` field is not zero.
    NonZeroFlags(u16),
    /// A section is larger than its limit.
    TooLarge(&'static str),
    /// The file ended before a section was complete.
    Truncated(&'static str),
    /// Extra bytes after the payload.
    TrailingBytes,
    /// The signature section is not a JSON array of `{alg,key_id,sig}`.
    BadSignatures(String),
}

impl std::fmt::Display for FramingError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadMagic => write!(f, "not a .gembarq.pkg file (bad magic)"),
            Self::UnsupportedVersion(v) => write!(f, "unsupported package format version {v}"),
            Self::NonZeroFlags(v) => write!(f, "reserved flags field is {v:#06x}, expected 0"),
            Self::TooLarge(what) => write!(f, "{what} exceeds the size limit"),
            Self::Truncated(what) => write!(f, "file truncated in {what}"),
            Self::TrailingBytes => write!(f, "unexpected bytes after payload"),
            Self::BadSignatures(msg) => write!(f, "invalid signature section: {msg}"),
        }
    }
}

impl std::error::Error for FramingError {}

impl PackageFile {
    /// Serializes the package to its binary framing.
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        let sigs = signatures_json(&self.signatures);
        let mut out =
            Vec::with_capacity(32 + self.manifest.len() + sigs.len() + self.payload.len());
        out.extend_from_slice(PKG_MAGIC);
        out.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&len_u32(self.manifest.len()).to_le_bytes());
        out.extend_from_slice(&self.manifest);
        out.extend_from_slice(&len_u32(sigs.len()).to_le_bytes());
        out.extend_from_slice(&sigs);
        out.extend_from_slice(&(self.payload.len() as u64).to_le_bytes());
        out.extend_from_slice(&self.payload);
        out
    }

    /// Parses binary framing, enforcing `limits`. Does **not** verify anything.
    pub fn parse(bytes: &[u8], limits: &PackageLimits) -> Result<Self, FramingError> {
        let mut r = Reader { bytes, pos: 0 };
        if r.take(8, "header")? != PKG_MAGIC {
            return Err(FramingError::BadMagic);
        }
        let ver = u16::from_le_bytes(r.array("header")?);
        if ver != FORMAT_VERSION {
            return Err(FramingError::UnsupportedVersion(ver));
        }
        let flags = u16::from_le_bytes(r.array("header")?);
        if flags != 0 {
            return Err(FramingError::NonZeroFlags(flags));
        }
        let mlen = u32::from_le_bytes(r.array("manifest length")?) as usize;
        if mlen > limits.max_manifest {
            return Err(FramingError::TooLarge("manifest"));
        }
        let manifest = r.take(mlen, "manifest")?.to_vec();
        let slen = u32::from_le_bytes(r.array("signatures length")?) as usize;
        if slen > limits.max_signatures {
            return Err(FramingError::TooLarge("signatures"));
        }
        let sig_bytes = r.take(slen, "signatures")?;
        let signatures: Vec<SignatureEntry> = serde_json::from_slice(sig_bytes)
            .map_err(|e| FramingError::BadSignatures(e.to_string()))?;
        let plen = u64::from_le_bytes(r.array("payload length")?);
        if plen > limits.max_payload {
            return Err(FramingError::TooLarge("payload"));
        }
        let plen = usize::try_from(plen).map_err(|_| FramingError::TooLarge("payload"))?;
        let payload = r.take(plen, "payload")?.to_vec();
        if r.pos != bytes.len() {
            return Err(FramingError::TrailingBytes);
        }
        Ok(Self {
            manifest,
            signatures,
            payload,
        })
    }
}

/// Serializes the signature array as compact JSON with keys in a fixed order.
#[must_use]
pub fn signatures_json(sigs: &[SignatureEntry]) -> Vec<u8> {
    serde_json::to_vec(sigs).expect("signature entries serialize")
}

fn len_u32(n: usize) -> u32 {
    u32::try_from(n).expect("section larger than 4 GiB")
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize, what: &'static str) -> Result<&'a [u8], FramingError> {
        let end = self
            .pos
            .checked_add(n)
            .ok_or(FramingError::Truncated(what))?;
        let slice = self
            .bytes
            .get(self.pos..end)
            .ok_or(FramingError::Truncated(what))?;
        self.pos = end;
        Ok(slice)
    }

    fn array<const N: usize>(&mut self, what: &'static str) -> Result<[u8; N], FramingError> {
        let s = self.take(N, what)?;
        Ok(s.try_into().expect("slice length checked"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> PackageFile {
        PackageFile {
            manifest: br#"{"a":1}"#.to_vec(),
            signatures: vec![SignatureEntry {
                alg: "Ed25519".into(),
                key_id: "dev:0011223344556677".into(),
                sig: "AA".into(),
            }],
            payload: b"payload".to_vec(),
        }
    }

    #[test]
    fn round_trips() {
        let pkg = sample();
        let bytes = pkg.to_bytes();
        assert_eq!(&bytes[..8], PKG_MAGIC);
        assert_eq!(
            PackageFile::parse(&bytes, &PackageLimits::default()),
            Ok(pkg)
        );
    }

    #[test]
    fn rejects_bad_framing() {
        let bytes = sample().to_bytes();
        let limits = PackageLimits::default();
        let mut bad = bytes.clone();
        bad[0] = b'X';
        assert_eq!(
            PackageFile::parse(&bad, &limits),
            Err(FramingError::BadMagic)
        );
        let mut bad = bytes.clone();
        bad[8] = 2;
        assert_eq!(
            PackageFile::parse(&bad, &limits),
            Err(FramingError::UnsupportedVersion(2))
        );
        let mut bad = bytes.clone();
        bad[10] = 1;
        assert_eq!(
            PackageFile::parse(&bad, &limits),
            Err(FramingError::NonZeroFlags(1))
        );
        assert!(matches!(
            PackageFile::parse(&bytes[..bytes.len() - 1], &limits),
            Err(FramingError::Truncated("payload"))
        ));
        let mut bad = bytes.clone();
        bad.push(0);
        assert_eq!(
            PackageFile::parse(&bad, &limits),
            Err(FramingError::TrailingBytes)
        );
        let tiny = PackageLimits {
            max_payload: 3,
            ..limits
        };
        assert_eq!(
            PackageFile::parse(&bytes, &tiny),
            Err(FramingError::TooLarge("payload"))
        );
        let tiny = PackageLimits {
            max_manifest: 3,
            ..limits
        };
        assert_eq!(
            PackageFile::parse(&bytes, &tiny),
            Err(FramingError::TooLarge("manifest"))
        );
    }
}
