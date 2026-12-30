//! Built-in behavior and widget descriptors for `gembarq` (RFC-001 §5.5, §10.9).
//!
//! These embedded JSON descriptors are the single source of truth for both the compiler
//! (`gembarq-sema`) and the TypeScript runtime registry (parity-checked in PR-08).

use std::collections::BTreeMap;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

// `BUILTIN_BEHAVIORS` and the embedded descriptors, generated from
// `descriptors/behaviors/*.json` by `build.rs`.
include!(concat!(env!("OUT_DIR"), "/behaviors.rs"));

const RAW_WIDGETS: &str = include_str!("../descriptors/widgets.json");

const RAW_TRIGGER_WORDS: &str = include_str!("../descriptors/trigger-words.json");

const RAW_FUNCTIONS: &str = include_str!("../descriptors/functions.json");

const RAW_THEMES: &str = include_str!("../descriptors/themes.json");
const RAW_ICONS: &str = include_str!("../descriptors/icons.json");

/// The look of an app that names no theme (or one this version does not know).
pub const DEFAULT_THEME: &str = "industrial-dark";

/// Scope in which a behavior may be instantiated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BehaviorScope {
    /// Application-level (`behaviors {}` at top level).
    App,
    /// Station-level (`behaviors {}` inside a `station`).
    Station,
}

/// Property descriptor shared by behaviors and widgets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PropDescriptor {
    /// Type signature string (e.g. `"String"`, `"Duration?"`, `"List<Key>"`).
    pub ty: String,
    /// Whether this property must be provided when instantiating.
    #[serde(default)]
    pub required: bool,
    /// Optional default literal value.
    #[serde(default)]
    pub default: Option<serde_json::Value>,
    /// Whether this property performs two-way writes back to a bound state place (`bind:`).
    #[serde(default)]
    pub writes: bool,
    /// The texts this setting takes, when it is not free text. Others get a warning (W2054).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<String>,
    /// What a text must look like, when it is not free text (W2054, A-70).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<PropFormat>,
    /// Smallest number that makes sense; milliseconds for a `Duration` (W2054).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min: Option<i64>,
    /// Largest number that makes sense; milliseconds for a `Duration` (W2054).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<i64>,
    /// Operators read this text, so it can be translated (A-68).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shown: bool,
    /// Host capability that only an app which uses this asks for, so an older Instancer still runs
    /// the others (A-76).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<String>,
    /// One-line help Studio shows next to the setting (A-33). Not used by the compiler.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doc: Option<String>,
}

/// What a `String` setting holds (A-70). Studio picks its control from this.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PropFormat {
    /// A colour of the author's own, as `#rrggbb`.
    Color,
    /// The name of a built-in drawing from `icons.json`.
    Icon,
    /// The file name of a picture in the app's `assets` folder.
    Picture,
    /// The file name of a PDF in the app's `assets` folder.
    Pdf,
}

/// A drawing that comes with Gembarq (A-70): lines on a 24 by 24 grid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IconDescriptor {
    /// Name written in the app file.
    pub name: String,
    /// The `d` of an SVG path, drawn with a line and not filled.
    pub path: String,
    /// More words that find it in Studio.
    pub words: String,
}

#[derive(Debug, Deserialize)]
struct IconCatalogFile {
    #[allow(dead_code)]
    version: u32,
    icons: Vec<IconDescriptor>,
}

/// One answer for `corners = "…"` in the app header, and for `corners:` of a widget (A-70).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CornerDescriptor {
    /// Name written in the app file.
    pub id: String,
    /// Corner radius in pixels.
    pub radius: u32,
}

/// One answer for `window = "…"` in the app header: how the app's window opens (A-80).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowDescriptor {
    /// Name written in the app file.
    pub id: String,
    /// Name Studio shows.
    pub label: String,
    /// One line on what it does.
    pub doc: String,
}

/// Whether `text` is a colour as authors write it: `#rrggbb` (A-70).
#[must_use]
pub fn is_color(text: &str) -> bool {
    text.strip_prefix('#')
        .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Single binder parameter delivered by a trigger or action.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParamDescriptor {
    /// Parameter / binder name.
    pub name: String,
    /// Type signature string.
    pub ty: String,
    /// May be left out of a call (A-54). Only the last arguments of an action can be.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub optional: bool,
    /// Operators read this text, so it can be translated (A-68).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shown: bool,
    /// Host capability that only an app which uses this asks for, so an older Instancer still runs
    /// the others (A-76).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<String>,
}

/// Trigger descriptor for a behavior or widget.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TriggerDescriptor {
    /// Ordered binder parameters passed into `on target.event(a, b)`.
    #[serde(default)]
    pub binders: Vec<ParamDescriptor>,
    /// Host capability that only an app which uses this asks for, so an older Instancer still runs
    /// the others (A-76).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<String>,
}

/// Action method descriptor on a behavior.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActionDescriptor {
    /// Ordered arguments.
    #[serde(default)]
    pub args: Vec<ParamDescriptor>,
    /// Whether the action accepts endpoint-dependent variadic arguments (e.g. `HttpStream.open`).
    #[serde(default)]
    pub variadic: bool,
    /// Return type signature string.
    pub return_ty: String,
    /// Whether calling this action requires `await`.
    #[serde(rename = "async", default)]
    pub is_async: bool,
    /// Whether cancelling an in-flight call is safe without server side effects.
    #[serde(default = "default_true")]
    pub idempotent: bool,
    /// Host capability that only an app which uses this asks for, so an older Instancer still runs
    /// the others (A-76).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<String>,
}

fn default_true() -> bool {
    true
}

/// Read-only expression property exposed on a behavior instance (e.g. `refresh.running`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExprDescriptor {
    /// Type signature string.
    pub ty: String,
    /// Host capability that only an app which uses this asks for, so an older Instancer still runs
    /// the others (A-76).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needs: Option<String>,
}

/// How authors name things of a kind in plain words (A-42): `Select` is a `list`, so
/// `shift` becomes `the shift list` in the Event Sheet and in compiler messages.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NounDescriptor {
    /// The word added after the name (`button`, `field`, `drop zone`).
    pub word: String,
    /// Last words of a name that already say it, so none is added (`input` for `field`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<String>,
}

/// Full compiler/runtime contract for a single behavior kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BehaviorDescriptor {
    /// Behavior kind name (`Timer`, `KeyInput`, …).
    pub kind: String,
    /// Descriptor contract version.
    pub version: u32,
    /// Optional singleton instance name exposed in app scope (`audio`, `toast`, `alert`).
    #[serde(default)]
    pub singleton: Option<String>,
    /// Scopes where this behavior may be instantiated.
    pub scopes: Vec<BehaviorScope>,
    /// Configurable properties.
    #[serde(default)]
    pub props: BTreeMap<String, PropDescriptor>,
    /// Emitted event triggers.
    #[serde(default)]
    pub triggers: BTreeMap<String, TriggerDescriptor>,
    /// Callable actions.
    #[serde(default)]
    pub actions: BTreeMap<String, ActionDescriptor>,
    /// Readable reactive expressions.
    #[serde(default)]
    pub expressions: BTreeMap<String, ExprDescriptor>,
    /// Required host capabilities (`http`, `dialog`, `watch`, `audio`).
    #[serde(default)]
    pub host_capabilities: Vec<String>,
    /// Plain-word noun for things of this kind (A-42). Not used by the compiler's checks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub noun: Option<NounDescriptor>,
}

impl BehaviorDescriptor {
    /// Returns `true` if this behavior can be declared in `scope`.
    #[must_use]
    pub fn allows_scope(&self, scope: BehaviorScope) -> bool {
        self.scopes.contains(&scope)
    }
}

/// Full compiler/runtime contract for a single widget kind.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WidgetDescriptor {
    /// Widget kind name (`Grid`, `Button`, `DataTable`, …).
    pub kind: String,
    /// Whether the widget may hold `{ ChildWidget... }` children.
    #[serde(default)]
    pub container: bool,
    /// Whether this widget introduces an implicit `row` binding for its props and children.
    #[serde(default)]
    pub provides_row: bool,
    /// Widget-specific properties (merged with `common_props` in [`DescriptorRegistry`]).
    #[serde(default)]
    pub props: BTreeMap<String, PropDescriptor>,
    /// Emitted widget triggers (`click`, `submit`, `changed`, `row_selected`, `dropped`).
    #[serde(default)]
    pub triggers: BTreeMap<String, TriggerDescriptor>,
    /// What an event can tell this widget to do (A-81), such as `open()` of a `Popup`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub actions: BTreeMap<String, ActionDescriptor>,
    /// What can be read of it (A-82), such as `locked` of a `LockPanel`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub expressions: BTreeMap<String, ExprDescriptor>,
    /// Plain-word noun for widgets of this kind (A-42).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub noun: Option<NounDescriptor>,
    /// What the Instancer must be able to do for this widget (A-56). One that cannot refuses the
    /// package instead of leaving a gap on the screen.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub host_capabilities: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct WidgetCatalogFile {
    #[allow(dead_code)]
    version: u32,
    common_props: BTreeMap<String, PropDescriptor>,
    #[serde(default)]
    common_actions: BTreeMap<String, ActionDescriptor>,
    #[serde(default)]
    common_expressions: BTreeMap<String, ExprDescriptor>,
    widgets: Vec<WidgetDescriptor>,
}

/// Whether a theme is dark or light; it decides which set of tone colours goes with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeScheme {
    /// Light text on a dark background.
    Dark,
    /// Dark text on a light background.
    Light,
}

/// How a theme draws things: shapes, lines and lettering (A-59). The renderer's `styles.css` has one
/// part for each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeStyle {
    /// Outlined boxes and filled buttons.
    Standard,
    /// Raised buttons, sunken fields and title bars, like the computers of the nineties.
    Retro,
    /// Typewriter letters and thin lines, like an old control terminal.
    Terminal,
    /// No boxes: thin lines and space.
    Minimal,
    /// Solid bars, thick lines and bold letters, like the signs in a station.
    Sign,
}

/// The four colours of one `Tone` (A-55), as `#rrggbb`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToneColors {
    /// Soft background of a banner, badge or panel.
    pub bg: String,
    /// Its edge; also the colour of toned text and icons.
    pub border: String,
    /// Text on `bg`.
    pub text: String,
    /// Strong fill of a button or a progress bar, under white text.
    pub solid: String,
}

/// A look an app can choose with `theme = "…"` (A-55).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemeDescriptor {
    /// Name written in the app file.
    pub id: String,
    /// Name Studio shows.
    pub label: String,
    /// One line on when to use it.
    pub doc: String,
    /// Dark or light.
    pub scheme: ThemeScheme,
    /// Shapes, lines and lettering (A-59).
    pub style: ThemeStyle,
    /// Corner radius of panels, fields and buttons, in pixels.
    pub radius: u32,
    /// Colours by part (`bg`, `surface`, `primary`, …) as `#rrggbb`.
    pub colors: BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct ThemeCatalogFile {
    #[allow(dead_code)]
    version: u32,
    tones: BTreeMap<ThemeScheme, BTreeMap<String, ToneColors>>,
    corners: Vec<CornerDescriptor>,
    windows: Vec<WindowDescriptor>,
    themes: Vec<ThemeDescriptor>,
}

/// One argument of a function (A-62).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FunctionParam {
    /// Name shown to authors.
    pub name: String,
    /// Type signature string. `Pattern` is a text pattern written in place, `Any` a text, list
    /// or map, and `Number` an `Int` or `Float`.
    pub ty: String,
    /// What Studio writes when the function is picked, as `.gembarq` source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sample: Option<String>,
}

/// How a call reads in plain words; `{0}` is the first argument (A-62).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FunctionWords {
    /// A yes-or-no function as a statement: `{0} contains {1}`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub says: Option<String>,
    /// The same as a question: `does {0} contain {1}`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asks: Option<String>,
    /// Any other function as a thing: `the part of {0} that fits {1}`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub names: Option<String>,
}

/// A function that expressions can call (A-62): `len`, `contains`, `find`, …
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FunctionDescriptor {
    /// Name written in the app file.
    pub name: String,
    /// Ordered arguments.
    pub args: Vec<FunctionParam>,
    /// Type signature string of the answer.
    pub return_ty: String,
    /// One line of help.
    pub doc: String,
    /// The call in plain words, for functions that conditions use.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<FunctionWords>,
    /// What the Instancer must be able to do for it; empty for functions every version knows.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub host_capabilities: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct FunctionCatalogFile {
    functions: Vec<FunctionDescriptor>,
}

/// Serializable snapshot of the full built-in descriptor registry (exported to TS and WASM).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DescriptorCatalog {
    /// Behavior descriptors keyed by behavior kind name.
    pub behaviors: BTreeMap<String, BehaviorDescriptor>,
    /// Singleton name → behavior kind mapping (`audio` → `AudioCue`, `toast` → `Toast`).
    pub singletons: BTreeMap<String, String>,
    /// Common properties shared by all widgets.
    pub common_widget_props: BTreeMap<String, PropDescriptor>,
    /// Widget descriptors keyed by widget kind name.
    pub widgets: BTreeMap<String, WidgetDescriptor>,
    /// A widget or behavior trigger in plain words, keyed by trigger name (A-42):
    /// `click` → `When {name} is pressed`, where `{name}` is the thing's noun.
    pub trigger_words: BTreeMap<String, String>,
    /// Functions that expressions can call, in the order Studio lists them (A-62).
    pub functions: Vec<FunctionDescriptor>,
    /// Looks an app can choose, in the order Studio shows them (A-55).
    pub themes: Vec<ThemeDescriptor>,
    /// Tone colours for dark and for light themes, keyed by lower-case tone name (A-55).
    pub tones: BTreeMap<ThemeScheme, BTreeMap<String, ToneColors>>,
    /// How round corners can be (A-70).
    pub corners: Vec<CornerDescriptor>,
    /// How the window of an app can open (A-80).
    pub windows: Vec<WindowDescriptor>,
    /// Built-in drawings, in the order Studio shows them (A-70).
    pub icons: Vec<IconDescriptor>,
}

/// Immutable registry of all built-in behaviors, singletons, and widgets.
#[derive(Debug, Clone)]
pub struct DescriptorRegistry {
    behaviors: BTreeMap<String, BehaviorDescriptor>,
    singletons: BTreeMap<String, String>,
    widgets: BTreeMap<String, WidgetDescriptor>,
    common_widget_props: BTreeMap<String, PropDescriptor>,
    trigger_words: BTreeMap<String, String>,
    functions: Vec<FunctionDescriptor>,
    themes: Vec<ThemeDescriptor>,
    tones: BTreeMap<ThemeScheme, BTreeMap<String, ToneColors>>,
    corners: Vec<CornerDescriptor>,
    windows: Vec<WindowDescriptor>,
    icons: Vec<IconDescriptor>,
}

impl DescriptorRegistry {
    /// Returns the shared process-wide registry of built-in v1 descriptors.
    #[must_use]
    pub fn builtin() -> &'static Self {
        static REGISTRY: OnceLock<DescriptorRegistry> = OnceLock::new();
        REGISTRY.get_or_init(Self::load_builtin)
    }

    fn load_builtin() -> Self {
        let mut behaviors = BTreeMap::new();
        let mut singletons = BTreeMap::new();
        for raw in RAW_BEHAVIORS {
            let desc: BehaviorDescriptor =
                serde_json::from_str(raw).expect("valid embedded behavior descriptor JSON");
            if let Some(ref singleton) = desc.singleton {
                singletons.insert(singleton.clone(), desc.kind.clone());
            }
            let prev = behaviors.insert(desc.kind.clone(), desc);
            assert!(prev.is_none(), "duplicate embedded behavior descriptor");
        }

        let catalog: WidgetCatalogFile =
            serde_json::from_str(RAW_WIDGETS).expect("valid embedded widgets.json");
        let mut widgets = BTreeMap::new();
        for mut w in catalog.widgets {
            // Popups open/close via their own actions; structural children cannot be toggled directly.
            if !matches!(w.kind.as_str(), "Popup" | "Column" | "Tab" | "Spacer") {
                for (name, action) in &catalog.common_actions {
                    w.actions
                        .entry(name.clone())
                        .or_insert_with(|| action.clone());
                }
                for (name, expr) in &catalog.common_expressions {
                    w.expressions
                        .entry(name.clone())
                        .or_insert_with(|| expr.clone());
                }
            }
            let prev = widgets.insert(w.kind.clone(), w);
            assert!(prev.is_none(), "duplicate embedded widget descriptor");
        }

        let looks: ThemeCatalogFile =
            serde_json::from_str(RAW_THEMES).expect("valid embedded themes.json");

        Self {
            behaviors,
            singletons,
            widgets,
            common_widget_props: catalog.common_props,
            trigger_words: serde_json::from_str(RAW_TRIGGER_WORDS)
                .expect("valid embedded trigger-words.json"),
            functions: serde_json::from_str::<FunctionCatalogFile>(RAW_FUNCTIONS)
                .expect("valid embedded functions.json")
                .functions,
            themes: looks.themes,
            tones: looks.tones,
            corners: looks.corners,
            windows: looks.windows,
            icons: serde_json::from_str::<IconCatalogFile>(RAW_ICONS)
                .expect("valid embedded icons.json")
                .icons,
        }
    }

    /// Looks up a behavior descriptor by kind name (`Timer`, `KeyInput`, …).
    #[must_use]
    pub fn behavior(&self, kind: &str) -> Option<&BehaviorDescriptor> {
        self.behaviors.get(kind)
    }

    /// Looks up a singleton behavior (`audio` → `AudioCue`, `toast` → `Toast`).
    #[must_use]
    pub fn singleton(&self, name: &str) -> Option<&BehaviorDescriptor> {
        let kind = self.singletons.get(name)?;
        self.behaviors.get(kind)
    }

    /// Iterates over all registered behaviors.
    pub fn behaviors(&self) -> impl Iterator<Item = &BehaviorDescriptor> {
        self.behaviors.values()
    }

    /// Looks up a widget descriptor by kind name (`Grid`, `Button`, `DataTable`, …).
    #[must_use]
    pub fn widget(&self, kind: &str) -> Option<&WidgetDescriptor> {
        self.widgets.get(kind)
    }

    /// Looks up a property on a widget, falling back to the common widget properties.
    #[must_use]
    pub fn widget_prop(&self, widget_kind: &str, prop_name: &str) -> Option<&PropDescriptor> {
        let w = self.widgets.get(widget_kind)?;
        w.props
            .get(prop_name)
            .or_else(|| self.common_widget_props.get(prop_name))
    }

    /// The plain-word noun for a widget or behavior kind (`Select` → `list`), if it has one.
    #[must_use]
    pub fn noun(&self, kind: &str) -> Option<&NounDescriptor> {
        self.widgets
            .get(kind)
            .and_then(|w| w.noun.as_ref())
            .or_else(|| self.behaviors.get(kind).and_then(|b| b.noun.as_ref()))
    }

    /// Iterates over all registered widgets.
    pub fn widgets(&self) -> impl Iterator<Item = &WidgetDescriptor> {
        self.widgets.values()
    }

    /// Exports a deterministic, serializable snapshot of all behaviors, singletons, and widgets.
    #[must_use]
    pub fn to_catalog(&self) -> DescriptorCatalog {
        DescriptorCatalog {
            behaviors: self.behaviors.clone(),
            singletons: self.singletons.clone(),
            common_widget_props: self.common_widget_props.clone(),
            widgets: self.widgets.clone(),
            trigger_words: self.trigger_words.clone(),
            functions: self.functions.clone(),
            themes: self.themes.clone(),
            tones: self.tones.clone(),
            corners: self.corners.clone(),
            windows: self.windows.clone(),
            icons: self.icons.clone(),
        }
    }

    /// Functions that expressions can call, in the order Studio lists them (A-62).
    #[must_use]
    pub fn functions(&self) -> &[FunctionDescriptor] {
        &self.functions
    }

    /// Looks up a function by name (`len`, `find`, …).
    #[must_use]
    pub fn function(&self, name: &str) -> Option<&FunctionDescriptor> {
        self.functions.iter().find(|f| f.name == name)
    }

    /// Built-in drawings, in the order Studio shows them (A-70).
    #[must_use]
    pub fn icons(&self) -> &[IconDescriptor] {
        &self.icons
    }

    /// How the window of an app can open (A-80).
    #[must_use]
    pub fn windows(&self) -> &[WindowDescriptor] {
        &self.windows
    }

    /// How round corners can be (A-70).
    #[must_use]
    pub fn corners(&self) -> &[CornerDescriptor] {
        &self.corners
    }

    /// The looks an app can choose, in the order Studio shows them (A-55).
    #[must_use]
    pub fn themes(&self) -> &[ThemeDescriptor] {
        &self.themes
    }

    /// Tone colours for dark and for light themes (A-55).
    #[must_use]
    pub fn tones(&self) -> &BTreeMap<ThemeScheme, BTreeMap<String, ToneColors>> {
        &self.tones
    }

    /// How a trigger reads in words, with `{name}` where the thing's noun goes:
    /// `click` → `When {name} is pressed`.
    #[must_use]
    pub fn trigger_words(&self, trigger: &str) -> Option<&str> {
        self.trigger_words.get(trigger).map(String::as_str)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_v1_builtin_behaviors() {
        let reg = DescriptorRegistry::builtin();
        for kind in BUILTIN_BEHAVIORS {
            assert!(
                reg.behavior(kind).is_some(),
                "missing descriptor for built-in behavior `{kind}`"
            );
        }
        assert_eq!(reg.behaviors().count(), BUILTIN_BEHAVIORS.len());
        // The file name is the kind: `Timer.json` describes `Timer`.
        let kinds: Vec<&str> = reg.behaviors().map(|b| b.kind.as_str()).collect();
        let mut listed = BUILTIN_BEHAVIORS.to_vec();
        listed.sort_unstable();
        let mut found = kinds.clone();
        found.sort_unstable();
        assert_eq!(found, listed);
    }

    #[test]
    fn every_trigger_has_words() {
        let reg = DescriptorRegistry::builtin();
        let behaviors = reg.behaviors().flat_map(|b| b.triggers.keys());
        let widgets = reg.widgets().flat_map(|w| w.triggers.keys());
        for trigger in behaviors.chain(widgets) {
            assert!(
                reg.trigger_words(trigger).is_some(),
                "add `{trigger}` to descriptors/trigger-words.json"
            );
        }
    }

    #[test]
    fn functions_are_complete() {
        let reg = DescriptorRegistry::builtin();
        for f in reg.functions() {
            assert_eq!(reg.function(&f.name), Some(f), "{} is listed twice", f.name);
            assert!(f.doc.ends_with('.'), "{}: the help is a sentence", f.name);
            let words = f.words.clone().unwrap_or_default();
            // A condition needs both forms; anything else is a thing.
            let yes_no = f.return_ty == "Bool";
            assert_eq!(words.says.is_some(), yes_no, "{}", f.name);
            assert_eq!(words.asks.is_some(), yes_no, "{}", f.name);
            for w in [words.says, words.asks, words.names].into_iter().flatten() {
                for i in 0..f.args.len() {
                    assert!(w.contains(&format!("{{{i}}}")), "{}: {w}", f.name);
                }
            }
        }
    }

    #[test]
    fn exposes_singletons_and_scope_constraints() {
        let reg = DescriptorRegistry::builtin();
        assert_eq!(reg.singleton("audio").unwrap().kind, "AudioCue");
        assert_eq!(reg.singleton("toast").unwrap().kind, "Toast");
        assert_eq!(reg.singleton("log").unwrap().kind, "Log");

        let picker = reg.behavior("FilePicker").unwrap();
        assert!(!picker.allows_scope(BehaviorScope::App));
        assert!(picker.allows_scope(BehaviorScope::Station));

        let timer = reg.behavior("Timer").unwrap();
        assert!(timer.allows_scope(BehaviorScope::App));
        assert!(timer.allows_scope(BehaviorScope::Station));
    }

    #[test]
    fn widget_descriptors_mark_two_way_binds_and_row_providers() {
        let reg = DescriptorRegistry::builtin();
        for kind in ["TextInput", "NumberInput", "Select", "Toggle"] {
            let bind = reg.widget_prop(kind, "bind").unwrap();
            assert!(bind.writes, "{kind}.bind must be marked writes=true");
        }
        assert!(reg.widget("DataTable").unwrap().provides_row);
        assert!(reg.widget("LogView").unwrap().provides_row);
        assert!(!reg.widget("Grid").unwrap().provides_row);
        assert!(reg.widget_prop("Button", "span").is_some());
        assert!(reg.widget_prop("Button", "visible").is_some());
        for kind in ["Button", "Panel"] {
            let w = reg.widget(kind).unwrap();
            for action in ["show", "hide", "toggle"] {
                assert!(
                    w.actions.contains_key(action),
                    "{kind} must support {action}()"
                );
            }
            assert!(
                w.expressions.contains_key("shown"),
                "{kind} must expose .shown"
            );
        }
        for kind in ["Popup", "Column", "Tab", "Spacer"] {
            let w = reg.widget(kind).unwrap();
            for action in ["show", "hide", "toggle"] {
                assert!(
                    !w.actions.contains_key(action),
                    "{kind} must not expose {action}()"
                );
            }
            assert!(
                !w.expressions.contains_key("shown"),
                "{kind} must not expose .shown"
            );
        }
    }

    /// WCAG contrast ratio of two `#rrggbb` colours.
    fn contrast(a: &str, b: &str) -> f64 {
        let lum = |hex: &str| {
            assert!(
                hex.len() == 7 && hex.starts_with('#'),
                "{hex} is not #rrggbb"
            );
            let part = |i: usize| {
                let c = f64::from(u8::from_str_radix(&hex[i..i + 2], 16).unwrap()) / 255.0;
                if c <= 0.03928 {
                    c / 12.92
                } else {
                    ((c + 0.055) / 1.055).powf(2.4)
                }
            };
            0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5)
        };
        let (a, b) = (lum(a) + 0.05, lum(b) + 0.05);
        if a > b { a / b } else { b / a }
    }

    #[test]
    fn icons_and_corners_are_named_once_and_used_by_widgets() {
        let reg = DescriptorRegistry::builtin();
        let mut names: Vec<&str> = reg.icons().iter().map(|i| i.name.as_str()).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), reg.icons().len(), "icon names are unique");
        assert!(reg.icons().iter().all(|i| !i.path.is_empty()));
        let corners: Vec<&str> = reg.corners().iter().map(|c| c.id.as_str()).collect();
        for w in reg.widgets() {
            if let Some(p) = w.props.get("corners") {
                assert_eq!(p.values, corners, "{}", w.kind);
            }
        }
    }

    #[test]
    fn a_color_has_six_hex_digits() {
        assert!(is_color("#e4002b") && is_color("#FFFFFF"));
        for no in ["red", "#fff", "#e4002g", "e4002b", "#e4002b00", ""] {
            assert!(!is_color(no), "{no}");
        }
    }

    #[test]
    fn every_theme_is_complete_and_readable() {
        let reg = DescriptorRegistry::builtin();
        assert!(reg.themes().iter().any(|t| t.id == DEFAULT_THEME));
        let mut ids: Vec<&str> = reg.themes().iter().map(|t| t.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), reg.themes().len(), "theme names are unique");
        let parts: Vec<&String> = reg.themes()[0].colors.keys().collect();
        for t in reg.themes() {
            assert_eq!(t.colors.keys().collect::<Vec<_>>(), parts, "{}", t.id);
            for (text, under) in [
                ("text", "bg"),
                ("text", "surface"),
                ("text", "surface-alt"),
                ("text-muted", "bg"),
                ("text-muted", "surface"),
                ("text-muted", "surface-alt"),
                ("primary-text", "primary"),
                ("secondary-text", "secondary"),
                // The bars of the signs style wear the colour of the lines.
                (
                    "primary-text",
                    if t.style == ThemeStyle::Sign {
                        "border"
                    } else {
                        "primary"
                    },
                ),
            ] {
                let c = contrast(&t.colors[text], &t.colors[under]);
                assert!(c >= 4.5, "{}: {text} on {under} is only {c:.2}", t.id);
            }
            // Toned text and icons sit on the app's own surfaces.
            for (name, tone) in &reg.tones()[&t.scheme] {
                if name == "neutral" {
                    continue;
                }
                let c = contrast(&tone.border, &t.colors["surface"]);
                assert!(c >= 4.0, "{}: {name} text is only {c:.2}", t.id);
                // Headings and texts also stand on the page itself; retro takes the darker shade.
                let ink = if t.style == ThemeStyle::Retro {
                    &tone.text
                } else {
                    &tone.border
                };
                let c = contrast(ink, &t.colors["bg"]);
                assert!(c >= 4.0, "{}: {name} on the page is only {c:.2}", t.id);
            }
        }
        for (scheme, tones) in reg.tones() {
            for (name, t) in tones {
                let c = contrast(&t.text, &t.bg);
                assert!(c >= 4.5, "{scheme:?} {name}: text is only {c:.2}");
                let c = contrast("#ffffff", &t.solid);
                assert!(c >= 4.5, "{scheme:?} {name}: white on solid is only {c:.2}");
            }
        }
    }
}
