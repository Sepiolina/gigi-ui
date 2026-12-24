//! Built-in types, sum/enum types, constructors, and standard functions known to `gembarq-sema`.

use gembarq_behaviors::DescriptorRegistry;

/// Built-in primitive, opaque, and container type names (RFC-001 §6.1).
pub const BUILTIN_TYPES: &[&str] = &[
    "Bool",
    "Int",
    "Float",
    "String",
    "Duration",
    "Timestamp",
    "Bytes",
    "Unit",
    "File",
    "Json",
    "List",
    "Map",
    "Result",
];

/// Built-in sum/enum types whose variants may be referenced qualified (`Tone.Success`, `Key.F12`, …).
pub const BUILTIN_ENUMS: &[&str] = &[
    "HttpError",
    "FileError",
    "SaveOutcome",
    "Key",
    "Cue",
    "Tone",
    "Variant",
    "Size",
];

/// Built-in constructor names usable unqualified in expressions and patterns (`Ok`, `Err`, `Some`, …).
pub const BUILTIN_CONSTRUCTORS: &[&str] = &[
    "Some",
    "None",
    "Ok",
    "Err",
    "Status",
    "Timeout",
    "Network",
    "Decode",
    "Denied",
    "Saved",
    "Cancelled",
];

/// Built-in unit constructors (zero-arg variants that do NOT introduce a variable binding in patterns).
pub const BUILTIN_UNIT_VARIANTS: &[&str] = &["None", "Timeout", "Cancelled"];

/// Helpers of `api` settings, which are not functions an expression calls elsewhere.
const API_HELPERS: &[&str] = &["profile", "bearer"];

/// Names of the functions available in expressions (`functions.json` in `gembarq-behaviors`) and
/// of the helpers of `api` settings.
pub fn builtin_functions() -> impl Iterator<Item = &'static str> {
    DescriptorRegistry::builtin()
        .functions()
        .iter()
        .map(|f| f.name.as_str())
        .chain(API_HELPERS.iter().copied())
}

/// Returns `true` if `name` is a built-in type or built-in enum/sum type.
#[must_use]
pub fn is_builtin_type(name: &str) -> bool {
    BUILTIN_TYPES.contains(&name) || BUILTIN_ENUMS.contains(&name)
}

/// Returns `true` if `name` is a built-in enum/sum type.
#[must_use]
pub fn is_builtin_enum(name: &str) -> bool {
    BUILTIN_ENUMS.contains(&name)
}

/// Returns `true` if `name` is a built-in constructor (`Ok`, `Err`, `Some`, `Status`, …).
#[must_use]
pub fn is_builtin_constructor(name: &str) -> bool {
    BUILTIN_CONSTRUCTORS.contains(&name)
}

/// Returns `true` if `name` is a built-in unit variant in pattern position (`None`, `Timeout`, `Cancelled`).
#[must_use]
pub fn is_builtin_unit_variant(name: &str) -> bool {
    BUILTIN_UNIT_VARIANTS.contains(&name)
}

/// Returns `true` if `name` is a built-in function (`len`, `trim`, `format_time`, `profile`, …).
#[must_use]
pub fn is_builtin_function(name: &str) -> bool {
    builtin_functions().any(|f| f == name)
}
