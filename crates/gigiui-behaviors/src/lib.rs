//! Built-in behavior and widget descriptors for `gigi-ui`.
//!
//! Populated in PR-04 with the canonical v1 descriptor JSON set (RFC-001 §5.5, §10.9).

/// Built-in v1 behavior kinds defined by RFC-001.
pub const BUILTIN_BEHAVIORS: &[&str] = &[
    "HttpClient",
    "HttpStream",
    "Timer",
    "FilePicker",
    "FileWatcher",
    "KeyInput",
    "AudioCue",
    "Toast",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_v1_builtin_behaviors() {
        assert!(BUILTIN_BEHAVIORS.contains(&"HttpClient"));
        assert!(BUILTIN_BEHAVIORS.contains(&"Timer"));
        assert!(BUILTIN_BEHAVIORS.contains(&"KeyInput"));
        assert_eq!(BUILTIN_BEHAVIORS.len(), 8);
    }
}
