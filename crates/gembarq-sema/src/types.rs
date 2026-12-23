//! Canonical semantic type representation (`Ty`), built-in sum/enum definitions,
//! structural assignability, and descriptor type parsing (RFC-001 §6.1, D-22, D-24, D-26).

use std::collections::BTreeMap;

use crate::hir::{EndpointId, EnumId, HirApp, TypeId, TypeRefHir};

/// Maximum safe integer magnitude representable accurately in JSON/JavaScript (2^53 - 1, D-24).
pub const MAX_SAFE_INT: i64 = (1i64 << 53) - 1;
/// Minimum safe integer representable accurately in JSON/JavaScript (-(2^53 - 1), D-24).
pub const MIN_SAFE_INT: i64 = -MAX_SAFE_INT;

/// Built-in enum and algebraic sum types (RFC-001 §6.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum BuiltinEnumKind {
    /// `HttpError = Status(Int, String) | Timeout | Network(String) | Decode(String) | Denied(String)`
    HttpError,
    /// `FileError = NotFound(String) | Permission(String) | Io(String) | TooLarge(String)`
    FileError,
    /// `SaveOutcome = Saved(String) | Cancelled`
    SaveOutcome,
    /// Keyboard & wedge keys (`F1`..`F12`, `Enter`, `Escape`, `Tab`, …).
    Key,
    /// Audio cues (`Pass`, `Fail`, `Warn`, `Info`).
    Cue,
    /// UI tones (`Neutral`, `Info`, `Success`, `Warn`, `Danger`).
    Tone,
    /// Button variants (`Primary`, `Secondary`, `Ghost`, `Danger`).
    Variant,
    /// UI sizes (`Small`, `Medium`, `Large`, `Giant`).
    Size,
}

impl BuiltinEnumKind {
    /// Parses a built-in enum name.
    #[must_use]
    pub fn from_name(name: &str) -> Option<Self> {
        match name {
            "HttpError" => Some(Self::HttpError),
            "FileError" => Some(Self::FileError),
            "SaveOutcome" => Some(Self::SaveOutcome),
            "Key" => Some(Self::Key),
            "Cue" => Some(Self::Cue),
            "Tone" => Some(Self::Tone),
            "Variant" => Some(Self::Variant),
            "Size" => Some(Self::Size),
            _ => None,
        }
    }

    /// Canonical display name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::HttpError => "HttpError",
            Self::FileError => "FileError",
            Self::SaveOutcome => "SaveOutcome",
            Self::Key => "Key",
            Self::Cue => "Cue",
            Self::Tone => "Tone",
            Self::Variant => "Variant",
            Self::Size => "Size",
        }
    }

    /// Returns `(variant_name, payload_types)` for every variant of this built-in sum/enum type.
    #[must_use]
    pub fn variants(self) -> Vec<(&'static str, Vec<Ty>)> {
        match self {
            Self::HttpError => vec![
                ("Status", vec![Ty::Int, Ty::String]),
                ("Timeout", vec![]),
                ("Network", vec![Ty::String]),
                ("Decode", vec![Ty::String]),
                ("Denied", vec![Ty::String]),
            ],
            Self::FileError => vec![
                ("NotFound", vec![Ty::String]),
                ("Permission", vec![Ty::String]),
                ("Io", vec![Ty::String]),
                ("TooLarge", vec![Ty::String]),
            ],
            Self::SaveOutcome => vec![("Saved", vec![Ty::String]), ("Cancelled", vec![])],
            Self::Cue => vec![
                ("Pass", vec![]),
                ("Fail", vec![]),
                ("Warn", vec![]),
                ("Info", vec![]),
            ],
            Self::Tone => vec![
                ("Neutral", vec![]),
                ("Info", vec![]),
                ("Success", vec![]),
                ("Warn", vec![]),
                ("Danger", vec![]),
                ("Teal", vec![]),
                ("Violet", vec![]),
                ("Pink", vec![]),
                ("Orange", vec![]),
            ],
            Self::Variant => vec![
                ("Primary", vec![]),
                ("Secondary", vec![]),
                ("Ghost", vec![]),
                ("Danger", vec![]),
            ],
            Self::Size => vec![
                ("Small", vec![]),
                ("Medium", vec![]),
                ("Large", vec![]),
                ("Giant", vec![]),
            ],
            Self::Key => vec![
                ("F1", vec![]),
                ("F2", vec![]),
                ("F3", vec![]),
                ("F4", vec![]),
                ("F5", vec![]),
                ("F6", vec![]),
                ("F7", vec![]),
                ("F8", vec![]),
                ("F9", vec![]),
                ("F10", vec![]),
                ("F11", vec![]),
                ("F12", vec![]),
                ("Enter", vec![]),
                ("Escape", vec![]),
                ("Tab", vec![]),
                ("Space", vec![]),
                ("Backspace", vec![]),
                ("Up", vec![]),
                ("Down", vec![]),
                ("Left", vec![]),
                ("Right", vec![]),
            ],
        }
    }

    /// Returns `true` if `variant` is a valid variant of this built-in enum.
    #[must_use]
    pub fn has_variant(self, variant: &str) -> bool {
        self.variants().iter().any(|(name, _)| *name == variant)
    }

    /// Returns `true` if this built-in error type exposes `.message: String`.
    #[must_use]
    pub const fn has_message_field(self) -> bool {
        matches!(self, Self::HttpError | Self::FileError)
    }
}

/// Resolved semantic type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ty {
    /// `Bool`
    Bool,
    /// `Int` (53-bit safe integer, D-24)
    Int,
    /// `Float`
    Float,
    /// `String`
    String,
    /// `Duration`
    Duration,
    /// `Timestamp`
    Timestamp,
    /// `Bytes`
    Bytes,
    /// `Unit`
    Unit,
    /// Opaque scope-owned `File` handle (forbidden in `global`, D-26).
    File,
    /// Read-only `Json` escape hatch (D-22).
    Json,
    /// User-declared nominal `enum`.
    Enum(EnumId),
    /// Built-in enum or sum type.
    BuiltinEnum(BuiltinEnumKind),
    /// Optional `T?`.
    Opt(Box<Ty>),
    /// Bare `none` literal (assignable to any `T?` or `Auth`).
    NoneLit,
    /// `List<T>`.
    List(Box<Ty>),
    /// `Map<T>` (string keys).
    Map(Box<Ty>),
    /// Structural record `{ field: Ty, ... }`.
    Record(BTreeMap<String, Ty>),
    /// `Result<Ok, Err>`.
    Result {
        /// Success type.
        ok: Box<Ty>,
        /// Error type.
        err: Box<Ty>,
    },
    /// Reference to an SSE endpoint (valid only in `HttpStream { source: Api.sse }`).
    SseEndpoint(EndpointId),
    /// API auth configuration value (`none`, `profile("...")`, `bearer(...)`).
    Auth,
    /// Widget layout span (`Int` or `{ sm?: Int, md?: Int, lg?: Int }`).
    Span,
    /// Reference to a named widget of the enclosing station (valid only where a descriptor
    /// expects `Widget`, e.g. `InputFlow { steps: [badge, line] }`).
    Widget,
    /// Reference to a behavior of this kind (valid only where a descriptor expects
    /// `Behavior<Kind>`, e.g. `FileList(folder: logs)`, A-60).
    Behavior(String),
    /// Type error / unresolved placeholder (suppresses cascading diagnostics).
    Error,
}

impl Ty {
    /// Returns `true` if this type or any nested component is [`Ty::File`].
    #[must_use]
    pub fn contains_file(&self) -> bool {
        match self {
            Self::File => true,
            Self::Opt(t) | Self::List(t) | Self::Map(t) => t.contains_file(),
            Self::Record(fields) => fields.values().any(Self::contains_file),
            Self::Result { ok, err } => ok.contains_file() || err.contains_file(),
            _ => false,
        }
    }

    /// Returns `true` if this type or any nested component is [`Ty::Result`].
    #[must_use]
    pub fn contains_result(&self) -> bool {
        match self {
            Self::Result { .. } => true,
            Self::Opt(t) | Self::List(t) | Self::Map(t) => t.contains_result(),
            Self::Record(fields) => fields.values().any(Self::contains_result),
            _ => false,
        }
    }

    /// Returns `true` if this type or any nested component is [`Ty::Json`].
    #[must_use]
    pub fn contains_json(&self) -> bool {
        match self {
            Self::Json => true,
            Self::Opt(t) | Self::List(t) | Self::Map(t) => t.contains_json(),
            Self::Record(fields) => fields.values().any(Self::contains_json),
            Self::Result { ok, err } => ok.contains_json() || err.contains_json(),
            _ => false,
        }
    }

    /// Formats the type in human-readable `.gembarq` syntax for diagnostics.
    #[must_use]
    pub fn display(&self, hir: &HirApp) -> String {
        match self {
            Self::Bool => "Bool".to_string(),
            Self::Int => "Int".to_string(),
            Self::Float => "Float".to_string(),
            Self::String => "String".to_string(),
            Self::Duration => "Duration".to_string(),
            Self::Timestamp => "Timestamp".to_string(),
            Self::Bytes => "Bytes".to_string(),
            Self::Unit => "Unit".to_string(),
            Self::File => "File".to_string(),
            Self::Json => "Json".to_string(),
            Self::Enum(id) => hir.enums[*id].name.clone(),
            Self::BuiltinEnum(k) => k.as_str().to_string(),
            Self::Opt(inner) => format!("{}?", inner.display(hir)),
            Self::NoneLit => "none".to_string(),
            Self::List(inner) => format!("List<{}>", inner.display(hir)),
            Self::Map(inner) => format!("Map<{}>", inner.display(hir)),
            Self::Record(fields) => {
                let parts: Vec<String> = fields
                    .iter()
                    .map(|(k, v)| format!("{k}: {}", v.display(hir)))
                    .collect();
                format!("{{ {} }}", parts.join(", "))
            }
            Self::Result { ok, err } => {
                format!("Result<{}, {}>", ok.display(hir), err.display(hir))
            }
            Self::SseEndpoint(_) => "SseEndpoint".to_string(),
            Self::Auth => "Auth".to_string(),
            Self::Span => "Int | { sm?: Int, md?: Int, lg?: Int }".to_string(),
            Self::Widget => "Widget".to_string(),
            Self::Behavior(kind) => kind.clone(),
            Self::Error => "<error>".to_string(),
        }
    }
}

/// Resolves a [`TypeRefHir`] into a canonical [`Ty`], expanding user type aliases (with cycle guard).
pub fn resolve_type_ref(hir: &HirApp, ty_ref: &TypeRefHir) -> Ty {
    resolve_type_ref_inner(hir, ty_ref, &mut Vec::new())
}

fn resolve_type_ref_inner(hir: &HirApp, ty_ref: &TypeRefHir, visiting: &mut Vec<TypeId>) -> Ty {
    match ty_ref {
        TypeRefHir::Error(_) => Ty::Error,
        TypeRefHir::Optional(inner, _) => {
            let t = resolve_type_ref_inner(hir, inner, visiting);
            match t {
                Ty::Opt(_) => t,
                other => Ty::Opt(Box::new(other)),
            }
        }
        TypeRefHir::Enum(id, _) => Ty::Enum(*id),
        TypeRefHir::Alias(id, _) => {
            if visiting.contains(id) {
                return Ty::Error;
            }
            visiting.push(*id);
            let resolved = resolve_type_ref_inner(hir, &hir.types[*id].ty, visiting);
            visiting.pop();
            resolved
        }
        TypeRefHir::Record(fields, _) => {
            let mut map = BTreeMap::new();
            for (name, _, fty, _) in fields {
                map.insert(name.clone(), resolve_type_ref_inner(hir, fty, visiting));
            }
            Ty::Record(map)
        }
        TypeRefHir::Builtin { name, args, .. } => match name.as_str() {
            "Bool" => Ty::Bool,
            "Int" => Ty::Int,
            "Float" => Ty::Float,
            "String" => Ty::String,
            "Duration" => Ty::Duration,
            "Timestamp" => Ty::Timestamp,
            "Bytes" => Ty::Bytes,
            "Unit" => Ty::Unit,
            "File" => Ty::File,
            "Json" => Ty::Json,
            "List" => {
                let elem = args
                    .first()
                    .map_or(Ty::Error, |a| resolve_type_ref_inner(hir, a, visiting));
                Ty::List(Box::new(elem))
            }
            "Map" => {
                let val = args
                    .first()
                    .map_or(Ty::Error, |a| resolve_type_ref_inner(hir, a, visiting));
                Ty::Map(Box::new(val))
            }
            "Result" => {
                let ok = args
                    .first()
                    .map_or(Ty::Error, |a| resolve_type_ref_inner(hir, a, visiting));
                let err = args
                    .get(1)
                    .map_or(Ty::Error, |a| resolve_type_ref_inner(hir, a, visiting));
                Ty::Result {
                    ok: Box::new(ok),
                    err: Box::new(err),
                }
            }
            other => BuiltinEnumKind::from_name(other).map_or(Ty::Error, Ty::BuiltinEnum),
        },
    }
}

/// Checks whether a value of type `actual` is assignable to a target expecting `expected`
/// according to RFC-001 §6.1 rules (`T` → `T?`, `Int` → `Float`, structural records, `none` → `T?`).
#[must_use]
pub fn is_assignable(actual: &Ty, expected: &Ty) -> bool {
    if matches!(actual, Ty::Error) || matches!(expected, Ty::Error) {
        return true;
    }
    if actual == expected {
        return true;
    }
    match (actual, expected) {
        // Int widens implicitly to Float (§6.1)
        (Ty::Int, Ty::Float) => true,
        // `none` lifts to any optional or Auth
        (Ty::NoneLit, Ty::Opt(_) | Ty::Auth) => true,
        // T lifts implicitly to T? (§6.1)
        (Ty::Opt(a), Ty::Opt(e)) => is_assignable(a, e),
        (a, Ty::Opt(e)) => is_assignable(a, e),
        // Collections
        (Ty::List(a), Ty::List(e)) => is_assignable(a, e),
        (Ty::Map(a), Ty::Map(e)) => is_assignable(a, e),
        // Empty record literal `{}` is assignable to Map<T>
        (Ty::Record(fields), Ty::Map(e)) => fields.values().all(|v| is_assignable(v, e)),
        // Structural records: required fields must be present & assignable; optional expected fields may be omitted
        (Ty::Record(act), Ty::Record(exp)) => {
            for (k, exp_ty) in exp {
                match act.get(k) {
                    Some(act_ty) => {
                        if !is_assignable(act_ty, exp_ty) {
                            return false;
                        }
                    }
                    None => {
                        if !matches!(exp_ty, Ty::Opt(_)) {
                            return false;
                        }
                    }
                }
            }
            // Reject unknown extra fields
            act.keys().all(|k| exp.contains_key(k))
        }
        (
            Ty::Result {
                ok: a_ok,
                err: a_err,
            },
            Ty::Result {
                ok: e_ok,
                err: e_err,
            },
        ) => is_assignable(a_ok, e_ok) && is_assignable(a_err, e_err),
        // Widget Span: Int or { sm?: Int, md?: Int, lg?: Int }
        (Ty::Int, Ty::Span) => true,
        (Ty::Record(fields), Ty::Span) => fields
            .iter()
            .all(|(k, v)| matches!(k.as_str(), "sm" | "md" | "lg") && is_assignable(v, &Ty::Int)),
        _ => false,
    }
}

/// Computes the least upper bound of two branch types (for `if/then/else` and `match` arms).
#[must_use]
pub fn unify_types(a: &Ty, b: &Ty) -> Option<Ty> {
    if matches!(a, Ty::Error) {
        return Some(b.clone());
    }
    if matches!(b, Ty::Error) {
        return Some(a.clone());
    }
    if a == b {
        return Some(a.clone());
    }
    if is_assignable(a, b) {
        return Some(b.clone());
    }
    if is_assignable(b, a) {
        return Some(a.clone());
    }
    match (a, b) {
        (Ty::NoneLit, other) | (other, Ty::NoneLit) => match other {
            Ty::Opt(_) => Some(other.clone()),
            _ => Some(Ty::Opt(Box::new(other.clone()))),
        },
        _ => None,
    }
}

/// Parses a descriptor type string (from `gembarq-behaviors` JSON) into a [`Ty`].
#[must_use]
pub fn parse_descriptor_ty(raw: &str) -> Ty {
    let s = raw.trim();
    if let Some(inner) = s.strip_suffix('?') {
        return Ty::Opt(Box::new(parse_descriptor_ty(inner)));
    }
    if s.starts_with("List<") && s.ends_with('>') {
        return Ty::List(Box::new(parse_descriptor_ty(&s[5..s.len() - 1])));
    }
    if s.starts_with("Map<") && s.ends_with('>') {
        return Ty::Map(Box::new(parse_descriptor_ty(&s[4..s.len() - 1])));
    }
    if let Some(kind) = s
        .strip_prefix("Behavior<")
        .and_then(|k| k.strip_suffix('>'))
    {
        return Ty::Behavior(kind.trim().to_string());
    }
    if s.starts_with("Result<") && s.ends_with('>') {
        let inner = &s[7..s.len() - 1];
        if let Some((ok, err)) = split_top_level_comma(inner) {
            return Ty::Result {
                ok: Box::new(parse_descriptor_ty(ok)),
                err: Box::new(parse_descriptor_ty(err)),
            };
        }
    }
    if s.starts_with('{') && s.ends_with('}') {
        let inner = s[1..s.len() - 1].trim();
        let mut fields = BTreeMap::new();
        for part in split_top_level_commas(inner) {
            if let Some((k, v)) = part.split_once(':') {
                fields.insert(k.trim().to_string(), parse_descriptor_ty(v));
            }
        }
        return Ty::Record(fields);
    }
    match s {
        "Bool" => Ty::Bool,
        "Int" => Ty::Int,
        "Float" => Ty::Float,
        "String" => Ty::String,
        "Duration" => Ty::Duration,
        "Timestamp" => Ty::Timestamp,
        "Bytes" => Ty::Bytes,
        "Unit" => Ty::Unit,
        "File" => Ty::File,
        "Json" => Ty::Json,
        "Auth" => Ty::Auth,
        "Span" => Ty::Span,
        "Widget" => Ty::Widget,
        // Generic placeholders in descriptors (`Row`, `StreamItem`, `SseEndpoint`)
        "Row" | "StreamItem" | "SseEndpoint" => Ty::Error,
        other => BuiltinEnumKind::from_name(other).map_or(Ty::Error, Ty::BuiltinEnum),
    }
}

fn split_top_level_comma(s: &str) -> Option<(&str, &str)> {
    let mut depth = 0usize;
    for (i, ch) in s.char_indices() {
        match ch {
            '<' | '{' | '[' | '(' => depth += 1,
            '>' | '}' | ']' | ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => return Some((&s[..i], &s[i + 1..])),
            _ => {}
        }
    }
    None
}

fn split_top_level_commas(s: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (i, ch) in s.char_indices() {
        match ch {
            '<' | '{' | '[' | '(' => depth += 1,
            '>' | '}' | ']' | ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                let seg = s[start..i].trim();
                if !seg.is_empty() {
                    parts.push(seg);
                }
                start = i + 1;
            }
            _ => {}
        }
    }
    let tail = s[start..].trim();
    if !tail.is_empty() {
        parts.push(tail);
    }
    parts
}
