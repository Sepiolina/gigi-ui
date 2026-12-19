//! Deterministic ustar payload (RFC-001 §11.3): entries sorted by path, `mtime = 0`,
//! `uid = gid = 0`, mode `0644`, regular files only, no extended headers.

use std::collections::BTreeMap;

const BLOCK: usize = 512;

/// Payload tar error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TarError {
    /// Path is empty, absolute, contains `..`/`\`, or does not fit a ustar header.
    BadPath(String),
    /// Same path appears twice.
    DuplicatePath(String),
    /// Header checksum, magic, type or size field is invalid.
    BadHeader(String),
    /// Archive ended early.
    Truncated,
}

impl std::fmt::Display for TarError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadPath(p) => write!(f, "invalid payload path `{p}`"),
            Self::DuplicatePath(p) => write!(f, "duplicate payload path `{p}`"),
            Self::BadHeader(m) => write!(f, "invalid tar header: {m}"),
            Self::Truncated => write!(f, "payload tar is truncated"),
        }
    }
}

impl std::error::Error for TarError {}

/// Validates a payload path: relative, `/`-separated, no empty, `.` or `..` segments.
pub fn validate_path(path: &str) -> Result<(), TarError> {
    let bad = path.is_empty()
        || path.starts_with('/')
        || path.contains('\\')
        || path.contains('\0')
        || path
            .split('/')
            .any(|seg| seg.is_empty() || seg == "." || seg == "..");
    if bad {
        Err(TarError::BadPath(path.to_string()))
    } else {
        Ok(())
    }
}

/// Writes `entries` as a deterministic tar. Paths are sorted bytewise.
pub fn write(entries: &BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>, TarError> {
    let mut out = Vec::new();
    for (path, data) in entries {
        validate_path(path)?;
        let (prefix, name) = split_path(path)?;
        let mut h = [0u8; BLOCK];
        h[..name.len()].copy_from_slice(name.as_bytes());
        put_octal(&mut h[100..108], 0o644);
        put_octal(&mut h[108..116], 0);
        put_octal(&mut h[116..124], 0);
        put_octal(&mut h[124..136], data.len() as u64);
        put_octal(&mut h[136..148], 0);
        h[156] = b'0';
        h[257..263].copy_from_slice(b"ustar\0");
        h[263..265].copy_from_slice(b"00");
        put_octal(&mut h[329..337], 0);
        put_octal(&mut h[337..345], 0);
        h[345..345 + prefix.len()].copy_from_slice(prefix.as_bytes());
        h[148..156].fill(b' ');
        let sum: u64 = h.iter().map(|&b| u64::from(b)).sum();
        put_octal(&mut h[148..155], sum);
        h[155] = b' ';
        out.extend_from_slice(&h);
        out.extend_from_slice(data);
        out.resize(out.len().next_multiple_of(BLOCK), 0);
    }
    out.resize(out.len() + 2 * BLOCK, 0);
    Ok(out)
}

/// Reads a tar produced by [`write`] (or any plain ustar with regular files only).
pub fn read(bytes: &[u8]) -> Result<BTreeMap<String, Vec<u8>>, TarError> {
    let mut entries = BTreeMap::new();
    let mut pos = 0;
    loop {
        let h = bytes.get(pos..pos + BLOCK).ok_or(TarError::Truncated)?;
        if h.iter().all(|&b| b == 0) {
            return Ok(entries);
        }
        let stored = parse_octal(&h[148..156]).ok_or_else(|| bad("checksum field"))?;
        let sum: u64 = h
            .iter()
            .enumerate()
            .map(|(i, &b)| {
                if (148..156).contains(&i) {
                    u64::from(b' ')
                } else {
                    u64::from(b)
                }
            })
            .sum();
        if sum != stored {
            return Err(bad("checksum mismatch"));
        }
        if &h[257..263] != b"ustar\0" {
            return Err(bad("not a ustar header"));
        }
        if h[156] != b'0' && h[156] != 0 {
            return Err(bad("only regular files are allowed"));
        }
        let name = cstr(&h[..100])?;
        let prefix = cstr(&h[345..500])?;
        let path = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        validate_path(&path)?;
        let size = parse_octal(&h[124..136]).ok_or_else(|| bad("size field"))?;
        let size = usize::try_from(size).map_err(|_| bad("size field"))?;
        pos += BLOCK;
        let data = bytes.get(pos..pos.checked_add(size).ok_or(TarError::Truncated)?);
        let data = data.ok_or(TarError::Truncated)?.to_vec();
        pos += size.next_multiple_of(BLOCK);
        if entries.insert(path.clone(), data).is_some() {
            return Err(TarError::DuplicatePath(path));
        }
    }
}

fn bad(msg: &str) -> TarError {
    TarError::BadHeader(msg.to_string())
}

fn split_path(path: &str) -> Result<(&str, &str), TarError> {
    if path.len() <= 100 {
        return Ok(("", path));
    }
    for (i, _) in path.match_indices('/') {
        let (prefix, name) = (&path[..i], &path[i + 1..]);
        if prefix.len() <= 155 && name.len() <= 100 {
            return Ok((prefix, name));
        }
    }
    Err(TarError::BadPath(path.to_string()))
}

fn put_octal(field: &mut [u8], value: u64) {
    let width = field.len() - 1;
    let text = format!("{value:0width$o}");
    field[..width].copy_from_slice(text.as_bytes());
    field[width] = 0;
}

fn parse_octal(field: &[u8]) -> Option<u64> {
    let text: String = field
        .iter()
        .take_while(|&&b| b != 0)
        .map(|&b| b as char)
        .collect();
    let text = text.trim();
    if text.is_empty() {
        Some(0)
    } else {
        u64::from_str_radix(text, 8).ok()
    }
}

fn cstr(field: &[u8]) -> Result<String, TarError> {
    let end = field.iter().position(|&b| b == 0).unwrap_or(field.len());
    String::from_utf8(field[..end].to_vec()).map_err(|_| bad("path is not UTF-8"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> BTreeMap<String, Vec<u8>> {
        let mut m = BTreeMap::new();
        m.insert("ir.json".to_string(), b"{}".to_vec());
        m.insert("source/app.gembarq".to_string(), b"app".to_vec());
        m.insert(
            format!("assets/{}/{}.wav", "d".repeat(80), "f".repeat(60)),
            vec![1; 700],
        );
        m
    }

    #[test]
    fn round_trips_and_is_deterministic() {
        let bytes = write(&sample()).unwrap();
        assert_eq!(bytes.len() % BLOCK, 0);
        assert_eq!(write(&sample()).unwrap(), bytes);
        assert_eq!(read(&bytes).unwrap(), sample());
    }

    #[test]
    fn rejects_bad_paths_and_corruption() {
        for p in ["", "/abs", "a/../b", "a//b", "a\\b", "./a"] {
            let mut m = BTreeMap::new();
            m.insert(p.to_string(), vec![]);
            assert!(matches!(write(&m), Err(TarError::BadPath(_))), "{p}");
        }
        let mut bytes = write(&sample()).unwrap();
        bytes[0] ^= 1;
        assert_eq!(read(&bytes), Err(bad("checksum mismatch")));
        let bytes = write(&sample()).unwrap();
        assert_eq!(read(&bytes[..600]), Err(TarError::Truncated));
    }
}
