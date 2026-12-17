//! RFC 8785 JSON Canonicalization Scheme (JCS) serialization and BLAKE3 digesting.
//!
//! Guarantees bit-identical canonical JSON across Linux, Windows, and WebAssembly:
//! - No insignificant whitespace.
//! - Object keys sorted by UTF-16 code unit order (RFC 8785 §3.2.3).
//! - String escaping per RFC 8785 §3.2.2.2.
//! - Finite numbers only (`NaN` / `±Infinity` rejected); `-0.0` normalized to `0`.

use std::fmt;

use serde::Serialize;
use serde_json::Value;

/// Error returned when a value cannot be serialized to RFC 8785 canonical JSON.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JcsError {
    /// Underlying `serde_json` serialization error.
    Serde(String),
    /// Non-finite floating-point value (`NaN` or `±Infinity`).
    NonFiniteNumber,
}

impl fmt::Display for JcsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Serde(msg) => write!(f, "JSON serialization error: {msg}"),
            Self::NonFiniteNumber => {
                write!(f, "non-finite floating-point number is not valid JSON")
            }
        }
    }
}

impl std::error::Error for JcsError {}

/// Serializes any [`Serialize`] value to RFC 8785 canonical JSON (JCS).
pub fn to_jcs<T: Serialize>(value: &T) -> Result<String, JcsError> {
    let val = serde_json::to_value(value).map_err(|e| JcsError::Serde(e.to_string()))?;
    to_jcs_value(&val)
}

/// Serializes a [`serde_json::Value`] to RFC 8785 canonical JSON (JCS).
pub fn to_jcs_value(value: &Value) -> Result<String, JcsError> {
    let mut out = String::new();
    write_value(value, &mut out)?;
    Ok(out)
}

/// Computes the canonical `blake3:<64-lowercase-hex>` digest of `bytes`.
#[must_use]
pub fn blake3_digest(bytes: &[u8]) -> String {
    let hash = blake3::hash(bytes);
    format!("blake3:{}", hash.to_hex())
}

fn write_value(value: &Value, out: &mut String) -> Result<(), JcsError> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Number(num) => write_number(num, out)?,
        Value::String(s) => write_string(s, out),
        Value::Array(items) => {
            out.push('[');
            for (idx, item) in items.iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_value(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut entries: Vec<(&String, &Value)> = map.iter().collect();
            // RFC 8785 §3.2.3: sort property names by UTF-16 code unit sequence.
            entries.sort_by(|(a, _), (b, _)| cmp_utf16(a, b));
            out.push('{');
            for (idx, (k, v)) in entries.into_iter().enumerate() {
                if idx > 0 {
                    out.push(',');
                }
                write_string(k, out);
                out.push(':');
                write_value(v, out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn cmp_utf16(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn write_string(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\x08' => out.push_str("\\b"),
            '\x0c' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write as _;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_number(num: &serde_json::Number, out: &mut String) -> Result<(), JcsError> {
    if let Some(i) = num.as_i64() {
        use std::fmt::Write as _;
        let _ = write!(out, "{i}");
        return Ok(());
    }
    if let Some(u) = num.as_u64() {
        use std::fmt::Write as _;
        let _ = write!(out, "{u}");
        return Ok(());
    }
    let Some(f) = num.as_f64() else {
        return Err(JcsError::NonFiniteNumber);
    };
    if !f.is_finite() {
        return Err(JcsError::NonFiniteNumber);
    }
    if f == 0.0 {
        out.push('0');
        return Ok(());
    }
    // ES6 Number::toString / RFC 8785 §3.2.2.3: exact integer values in safe range have no `.0`.
    const MAX_SAFE_F64: f64 = 9_007_199_254_740_991.0;
    if f.fract() == 0.0 && f.abs() <= MAX_SAFE_F64 {
        use std::fmt::Write as _;
        let _ = write!(out, "{}", f as i64);
        return Ok(());
    }
    // Format using Rust's shortest round-trip representation, normalized to ES6 syntax:
    // - Values in [1e-6, 1e21) use fixed-point decimal notation without trailing `.0`.
    // - Values outside that range use `e+N` / `e-N` (explicit `+`, no leading zeros on exponent).
    format_es6_float(f, out);
    Ok(())
}

fn format_es6_float(f: f64, out: &mut String) {
    let abs = f.abs();
    if !(1e-6..1e21).contains(&abs) {
        // Scientific notation in Rust's `{:e}` omits `+` on positive exponents; ES6 requires `e+`.
        let raw = format!("{f:e}");
        if let Some((mantissa, exp)) = raw.split_once('e') {
            out.push_str(mantissa);
            out.push('e');
            if !exp.starts_with('-') && !exp.starts_with('+') {
                out.push('+');
            }
            out.push_str(exp);
        } else {
            out.push_str(&raw);
        }
    } else {
        let raw = format!("{f}");
        if let Some(stripped) = raw.strip_suffix(".0") {
            out.push_str(stripped);
        } else {
            out.push_str(&raw);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sorts_keys_by_utf16_code_unit_order() {
        // RFC 8785 §3.2.3 sorting example:
        // U+1F600 (surrogate pair 0xD83D 0xDE00) sorts BEFORE U+E000 (0xE000) in UTF-16,
        // even though U+1F600 > U+E000 in UTF-8 / Unicode scalar value order.
        let val = json!({
            "\u{E000}": 1,
            "\u{1F600}": 2,
            "b": 3,
            "a": 4,
        });
        let jcs = to_jcs_value(&val).unwrap();
        assert_eq!(jcs, "{\"a\":4,\"b\":3,\"\u{1F600}\":2,\"\u{E000}\":1}");
    }

    #[test]
    fn normalizes_numbers_and_escapes_strings() {
        let val = json!({
            "neg_zero": -0.0,
            "whole_float": 42.0,
            "frac": 0.25,
            "big": 1e25,
            "small": 1e-7,
            "str": "a\nb\tc\"d\\e\x01",
        });
        let jcs = to_jcs_value(&val).unwrap();
        assert_eq!(
            jcs,
            r#"{"big":1e+25,"frac":0.25,"neg_zero":0,"small":1e-7,"str":"a\nb\tc\"d\\e\u0001","whole_float":42}"#
        );
    }

    #[test]
    fn blake3_digest_has_expected_prefix_and_length() {
        let d = blake3_digest(b"{}");
        assert!(d.starts_with("blake3:"));
        assert_eq!(d.len(), "blake3:".len() + 64);
    }
}
