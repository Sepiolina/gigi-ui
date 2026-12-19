//! Built-in types, sum/enum types, constructors, and standard functions known to `gembarq-sema`.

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

/// Built-in pure and helper functions available in expressions / API settings.
pub const BUILTIN_FUNCTIONS: &[&str] = &[
    "len",
    "trim",
    "lower",
    "upper",
    "contains",
    "starts_with",
    "ends_with",
    "format_time",
    "round",
    "trunc",
    "abs",
    "min",
    "max",
    "now",
    "profile",
    "bearer",
];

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
    BUILTIN_FUNCTIONS.contains(&name)
}
