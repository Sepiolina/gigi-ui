//! CST/AST → HIR lowering, two-pass scope & name resolution, and RFC-001 §6.3 isolation checks
//! (rules R1–R7 → `E1101`–`E1106`, `E1201`–`E1202`).

use std::collections::{BTreeMap, HashMap};

use gembarq_behaviors::{BehaviorScope, DescriptorRegistry};
use gembarq_syntax::ast::{self, AstNode, Expr, Item, Pattern, StationItem, Stmt, TypeExpr};
use gembarq_syntax::{SyntaxKind, TextRange};

use crate::builtins;
use crate::diag::{Diagnostic, DiagnosticCode};
use crate::hir::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WriteSite {
    Mutation,
    TwoWayBind,
}

#[derive(Debug, Clone, Copy)]
struct LowerEnv {
    owner: WriterScope,
    init_mode: InitMode,
    in_row_scope: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InitMode {
    Normal,
    GlobalInit(GlobalSlot),
    LocalInit {
        station: StationId,
        slot: LocalSlot,
        ordinal: usize,
    },
}

/// Per-station symbol index built in Pass 1 for fast lookups and R2 cross-station diagnostics.
#[derive(Debug, Default)]
struct StationIndex {
    locals: HashMap<String, LocalSlot>,
    behaviors: HashMap<String, BehaviorId>,
    widgets: HashMap<String, WidgetId>,
    labels: HashMap<String, HandlerId>,
}

pub(crate) struct Lowerer {
    registry: &'static DescriptorRegistry,
    pub(crate) hir: HirApp,
    pub(crate) diagnostics: Vec<Diagnostic>,

    // App-scope symbol tables
    configs: HashMap<String, ConfigSlot>,
    enums: HashMap<String, EnumId>,
    types: HashMap<String, TypeId>,
    globals: HashMap<String, GlobalSlot>,
    apis: HashMap<String, ApiId>,
    api_endpoints: HashMap<(ApiId, String), EndpointId>,
    app_behaviors: HashMap<String, BehaviorId>,
    app_labels: HashMap<String, HandlerId>,
    stations: HashMap<String, StationId>,

    // Station-private symbol tables (keyed by StationId)
    station_indices: HashMap<StationId, StationIndex>,

    // Reverse index for R2 / R6 diagnostics: symbol name -> [(owning station, kind label, decl range)]
    station_symbol_owners: HashMap<String, Vec<(StationId, &'static str, TextRange)>>,

    // Active lexical binding stack (trigger binders, guard `is`, `let`, `for`, `match` arm bindings)
    lexical_scopes: Vec<Vec<String>>,
}

impl Lowerer {
    pub(crate) fn new(registry: &'static DescriptorRegistry) -> Self {
        Self {
            registry,
            hir: HirApp::new(),
            diagnostics: Vec::new(),
            configs: HashMap::new(),
            enums: HashMap::new(),
            types: HashMap::new(),
            globals: HashMap::new(),
            apis: HashMap::new(),
            api_endpoints: HashMap::new(),
            app_behaviors: HashMap::new(),
            app_labels: HashMap::new(),
            stations: HashMap::new(),
            station_indices: HashMap::new(),
            station_symbol_owners: HashMap::new(),
            lexical_scopes: Vec::new(),
        }
    }

    pub(crate) fn lower_file(&mut self, file: &ast::SourceFile) {
        // ---- Pass 1: Collect all declarations and build symbol tables ----
        if let Some(header) = file.app_header() {
            if let Some(name) = header.name() {
                self.hir.name = unquote_plain(&name);
            }
            if let Some(ver) = header.version() {
                self.hir.version = unquote_plain(&ver);
            }
            if let Some(meta) = header.meta_block() {
                for entry in meta.entries() {
                    let Some(key) = entry.key() else { continue };
                    let Some(val) = entry.value() else { continue };
                    match key.text() {
                        "lang" => {
                            if let Expr::Literal(lit) = val
                                && let Some(tok) = lit.token()
                                && let Ok(v) = tok.text().replace('_', "").parse::<u32>()
                            {
                                self.hir.lang = v;
                            }
                        }
                        "theme" => {
                            if let Expr::String(s) = val {
                                let name = unquote_plain(&s);
                                self.check_theme(&name, s.syntax().text_range());
                                self.hir.theme = Some(name);
                            }
                        }
                        "color" => {
                            if let Expr::String(s) = val {
                                let color = unquote_plain(&s);
                                if gembarq_behaviors::is_color(&color) {
                                    self.hir.color = Some(color);
                                } else {
                                    self.wrong_look(
                                        "color",
                                        &color,
                                        s.syntax().text_range(),
                                        crate::settings::COLOR_HELP.to_string(),
                                    );
                                }
                            }
                        }
                        "corners" => {
                            let known = self.registry.corners().iter().map(|c| c.id.clone());
                            let known: Vec<String> = known.collect();
                            if let Some(id) = self.known_look("corners", val, &known) {
                                self.hir.corners = Some(id);
                            }
                        }
                        "window" => {
                            let known = self.registry.windows().iter().map(|w| w.id.clone());
                            let known: Vec<String> = known.collect();
                            if let Some(id) = self.known_look("window", val, &known) {
                                self.hir.window = Some(id);
                            }
                        }
                        "language" => {
                            if let Expr::String(s) = val {
                                let code = unquote_plain(&s);
                                self.check_language(&code, s.syntax().text_range());
                                self.hir.language = Some(code);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        // First collect stations/types/enums/configs/globals/apis/app behaviors & labels
        let mut station_asts: Vec<(StationId, ast::StationDecl)> = Vec::new();
        let mut type_asts: Vec<(TypeId, ast::TypeDecl)> = Vec::new();
        let mut config_asts: Vec<(ConfigSlot, ast::ConfigField)> = Vec::new();
        let mut global_asts: Vec<(GlobalSlot, ast::StateField)> = Vec::new();
        let mut api_asts: Vec<(ApiId, ast::ApiDecl)> = Vec::new();
        let mut app_behavior_asts: Vec<(BehaviorId, ast::BehaviorInst)> = Vec::new();
        let mut app_event_asts: Vec<(HandlerId, ast::Event)> = Vec::new();

        for item in file.items() {
            match item {
                Item::EnumDecl(e) => self.collect_enum(&e),
                Item::LanguageDecl(l) => self.collect_language(&l),
                Item::TypeDecl(t) => {
                    if let Some(id) = self.collect_type_decl(&t) {
                        type_asts.push((id, t));
                    }
                }
                Item::ConfigBlock(c) => {
                    for f in c.fields() {
                        if let Some(slot) = self.collect_config_field(&f) {
                            config_asts.push((slot, f));
                        }
                    }
                }
                Item::GlobalBlock(g) => {
                    for f in g.fields() {
                        if let Some(slot) = self.collect_global_field(&f) {
                            global_asts.push((slot, f));
                        }
                    }
                }
                Item::ApiDecl(a) => {
                    if let Some(id) = self.collect_api(&a) {
                        api_asts.push((id, a));
                    }
                }
                Item::BehaviorsBlock(b) => {
                    for inst in b.instances() {
                        if let Some(id) = self.collect_behavior(&inst, WriterScope::App) {
                            app_behavior_asts.push((id, inst));
                        }
                    }
                }
                Item::EventsBlock(ev) => {
                    for handler in ev.events() {
                        let id = self.collect_handler_shell(&handler, WriterScope::App);
                        app_event_asts.push((id, handler));
                    }
                }
                Item::StationDecl(s) => {
                    if let Some(id) = self.collect_station(&s) {
                        station_asts.push((id, s));
                    }
                }
            }
        }

        // Collect per-station private declarations (locals, behaviors, widget #ids, event labels)
        let mut station_work: Vec<StationWork> = Vec::new();
        for (station_id, station_ast) in station_asts {
            let work = self.collect_station_members(station_id, &station_ast);
            station_work.push(work);
        }

        // ---- Pass 2: Resolve all references & enforce isolation rules R1–R7 ----

        // 2a. Start station
        if let Some(header) = file.app_header()
            && let Some(start_tok) = header.start_station()
        {
            if let Some(&id) = self.stations.get(start_tok.text()) {
                self.hir.start_station = Some(id);
            } else {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1001,
                    start_tok.text_range(),
                    format!("unknown start station '{}'", start_tok.text()),
                ));
            }
        }

        // 2b. Type aliases
        for (id, decl) in type_asts {
            if let Some(ty) = decl.ty() {
                let lowered = self.lower_type_expr(&ty);
                self.hir.types[id].ty = lowered;
            }
        }

        // 2c. Config fields
        for (slot, field) in config_asts {
            if let Some(ty) = field.ty() {
                self.hir.configs[slot].ty = self.lower_type_expr(&ty);
            }
            if let Some(def) = field.default_value() {
                let env = LowerEnv {
                    owner: WriterScope::App,
                    init_mode: InitMode::Normal,
                    in_row_scope: false,
                };
                let expr_id = self.lower_expr(&def, env);
                self.hir.configs[slot].default_expr = Some(expr_id);
            }
        }

        // 2d. Global fields (types, writable_by, R5 E1104 initializers)
        for (slot, field) in global_asts {
            if let Some(ty) = field.ty() {
                self.hir.globals[slot].ty = self.lower_type_expr(&ty);
            }
            if let Some(wb) = field.writable_by() {
                let mut scopes = Vec::new();
                for sref in wb.scopes() {
                    if sref.is_app() {
                        scopes.push(WriterScope::App);
                    } else if let Some(st_tok) = sref.station_name() {
                        if let Some(&st_id) = self.stations.get(st_tok.text()) {
                            scopes.push(WriterScope::Station(st_id));
                        } else {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E1001,
                                st_tok.text_range(),
                                format!("unknown station '{}' in 'writable_by'", st_tok.text()),
                            ));
                        }
                    }
                }
                self.hir.globals[slot].writable_by = Some(scopes);
            }
            if let Some(init) = field.init() {
                let env = LowerEnv {
                    owner: WriterScope::App,
                    init_mode: InitMode::GlobalInit(slot),
                    in_row_scope: false,
                };
                let expr_id = self.lower_expr(&init, env);
                self.hir.globals[slot].init = Some(expr_id);
            }
        }

        // 2e. APIs (settings + endpoints)
        for (api_id, api_ast) in api_asts {
            self.lower_api_body(api_id, &api_ast);
        }

        // 2f. App-scope behaviors
        for (bhv_id, inst_ast) in app_behavior_asts {
            self.lower_behavior_props(bhv_id, &inst_ast, WriterScope::App);
        }

        // 2g. App-scope event handlers
        for (handler_id, event_ast) in app_event_asts {
            self.lower_handler_body(handler_id, &event_ast, WriterScope::App);
        }

        // 2h. Stations (title, local initializers, behaviors, layout widgets, event handlers)
        for work in station_work {
            self.lower_station_body(work);
        }

        // 3. "Did you mean …?" on unknown names (A-36).
        self.suggest_names(&file.syntax().to_string());
    }

    /// A header setting that takes one of a few words, such as `corners = "soft"`.
    fn known_look(&mut self, name: &str, value: Expr, known: &[String]) -> Option<String> {
        let Expr::String(s) = value else { return None };
        let id = unquote_plain(&s);
        if known.contains(&id) {
            return Some(id);
        }
        let known: Vec<String> = known.iter().map(|k| format!("\"{k}\"")).collect();
        let help = format!("Use one of {}.", known.join(", "));
        self.wrong_look(name, &id, s.syntax().text_range(), help);
        None
    }

    /// Warns about a main colour or corners that the app cannot use (`W2054`, A-70); it keeps
    /// those of its theme.
    fn wrong_look(&mut self, name: &str, value: &str, range: TextRange, help: String) {
        self.diagnostics.push(
            Diagnostic::warning(
                DiagnosticCode::W2054,
                range,
                format!("`{name}` does not take \"{value}\""),
            )
            .with_help(help),
        );
    }

    /// Warns about a look that does not exist (`W2052`, A-55): the app would run with the
    /// standard one.
    fn check_theme(&mut self, name: &str, range: TextRange) {
        let themes = gembarq_behaviors::DescriptorRegistry::builtin().themes();
        if themes.iter().any(|t| t.id == name) {
            return;
        }
        let ids = || themes.iter().map(|t| t.id.as_str());
        let mut d = Diagnostic::warning(
            DiagnosticCode::W2052,
            range,
            format!("there is no theme called `{name}`"),
        )
        .with_help(format!(
            "the app will use the standard look. Choose one of: {}",
            ids().collect::<Vec<_>>().join(", ")
        ));
        if let Some(close) = crate::diag::did_you_mean(name, ids()) {
            d = d.with_fixit(
                format!("Use the theme `{close}`"),
                range,
                format!("\"{close}\""),
            );
        }
        self.diagnostics.push(d);
    }

    /// Adds a "did you mean" help line, and a quick fix when the error points at the name, to
    /// unknown-name errors. Candidates come from the symbol tables, chosen by the message.
    fn suggest_names(&mut self, src: &str) {
        let quoted = |m: &str| -> Vec<String> {
            m.split('\'')
                .skip(1)
                .step_by(2)
                .map(str::to_string)
                .collect()
        };

        let mut diags = std::mem::take(&mut self.diagnostics);
        for d in &mut diags {
            if !matches!(d.code, DiagnosticCode::E1001 | DiagnosticCode::E4003) || d.help.is_some()
            {
                continue;
            }
            let q = quoted(&d.message);
            let Some(name) = q.first().cloned() else {
                continue;
            };
            let m = d.message.as_str();
            let station = |n: Option<&String>| {
                n.and_then(|n| self.stations.get(n))
                    .and_then(|id| self.station_indices.get(id))
            };
            let candidates: Vec<String> = if m.starts_with("unknown start station")
                || m.starts_with("unknown station")
            {
                names_of(&self.stations)
            } else if m.starts_with("unknown global field") {
                names_of(&self.globals)
            } else if m.starts_with("unknown config field") {
                names_of(&self.configs)
            } else if m.starts_with("unknown local field") {
                station(q.get(1))
                    .map(|i| names_of(&i.locals))
                    .unwrap_or_default()
            } else if m.starts_with("unknown type") {
                let mut v = names_of(&self.types);
                v.extend(names_of(&self.enums));
                v.extend(
                    builtins::BUILTIN_TYPES
                        .iter()
                        .chain(builtins::BUILTIN_ENUMS)
                        .map(|s| (*s).to_string()),
                );
                v
            } else if m.starts_with("unknown behavior kind") {
                self.registry.behaviors().map(|b| b.kind.clone()).collect()
            } else if m.starts_with("unknown widget kind") {
                self.registry.widgets().map(|w| w.kind.clone()).collect()
            } else if m.starts_with("unknown variant") {
                let e = q.get(1).and_then(|e| self.enums.get(e));
                e.map(|&id| {
                    self.hir.enums[id]
                        .variants
                        .iter()
                        .map(|v| v.0.clone())
                        .collect()
                })
                .unwrap_or_default()
            } else if m.starts_with("unknown endpoint") {
                let api = q.get(1).and_then(|a| self.apis.get(a)).copied();
                self.api_endpoints
                    .keys()
                    .filter(|(a, _)| Some(*a) == api)
                    .map(|(_, n)| n.clone())
                    .collect()
            } else if m.starts_with("unknown enum") || m.starts_with("unknown pattern constructor")
            {
                let mut v = names_of(&self.enums);
                v.extend(builtins::BUILTIN_ENUMS.iter().map(|s| (*s).to_string()));
                v
            } else if m.starts_with("unresolved identifier")
                || m.starts_with("unknown trigger target")
            {
                let mut v: Vec<String> = ["local", "global", "config", "station"]
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect();
                v.extend(names_of(&self.enums));
                v.extend(names_of(&self.apis));
                v.extend(names_of(&self.app_behaviors));
                for i in self.station_indices.values() {
                    v.extend(names_of(&i.behaviors));
                    v.extend(names_of(&i.widgets));
                    v.extend(names_of(&i.labels));
                }
                v.extend(builtins::builtin_functions().map(str::to_string));
                v
            } else {
                continue;
            };
            if let Some(best) =
                crate::diag::did_you_mean(&name, candidates.iter().map(String::as_str))
            {
                let best = best.to_string();
                d.help = Some(format!("Did you mean `{best}`?"));
                let at = usize::from(d.range.start())..usize::from(d.range.end());
                if src.get(at) == Some(name.as_str()) {
                    d.fixits.push(crate::diag::FixIt {
                        title: format!("Change to '{best}'"),
                        range: d.range,
                        replacement: best,
                    });
                }
            }
        }
        self.diagnostics = diags;
    }

    // ---- Pass 1 helpers ----

    /// A type of the app must not hide one of Gembarq's: the built-in one would win, and the fields
    /// of the app's own would seem to be missing.
    fn built_in_name(&mut self, name: &str, range: TextRange) {
        if builtins::is_builtin_type(name) {
            self.diagnostics.push(
                Diagnostic::error(
                    DiagnosticCode::E1002,
                    range,
                    format!("'{name}' is a type that comes with Gembarq"),
                )
                .with_help(format!("Choose another name, such as `{name}Info`.")),
            );
        }
    }

    fn collect_enum(&mut self, e: &ast::EnumDecl) {
        let Some(name_tok) = e.name() else { return };
        let name = name_tok.text().to_string();
        let range = e.syntax().text_range();
        self.built_in_name(&name, name_tok.text_range());
        if self.enums.contains_key(&name) || self.types.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate type or enum declaration '{name}'"),
            ));
            return;
        }
        let mut seen = HashMap::new();
        let mut variants = Vec::new();
        for v in e.variants() {
            if let Some(vtok) = v.name() {
                let vname = vtok.text().to_string();
                let vrange = v.syntax().text_range();
                if seen.insert(vname.clone(), vrange).is_some() {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1002,
                        vtok.text_range(),
                        format!("duplicate variant '{vname}' in enum '{name}'"),
                    ));
                }
                let wire = v.wire_value().map(|s| unquote_plain(&s));
                variants.push((vname, wire, vrange));
            }
        }
        let id = self.hir.enums.alloc(EnumDef {
            name: name.clone(),
            variants,
            range,
        });
        self.enums.insert(name, id);
    }

    /// `language th { "text" = "translation" }` (A-68).
    fn collect_language(&mut self, l: &ast::LanguageDecl) {
        let Some(tok) = l.code() else { return };
        let code = tok.text().replace('_', "-");
        self.check_language(&code, tok.text_range());
        let texts = l.entries().filter_map(|e| text_def(&e)).collect();
        self.hir.languages.push(LanguageDef {
            code,
            code_range: tok.text_range(),
            texts,
        });
    }

    fn check_language(&mut self, code: &str, range: TextRange) {
        let mut parts = code.split('-');
        let base = parts.next().unwrap_or_default();
        let ok = (2..=3).contains(&base.len())
            && base.chars().all(|c| c.is_ascii_lowercase())
            && parts.all(|p| {
                (2..=8).contains(&p.len()) && p.chars().all(|c| c.is_ascii_alphanumeric())
            });
        if !ok {
            self.diagnostics.push(
                Diagnostic::error(
                    DiagnosticCode::E2058,
                    range,
                    format!("`{code}` is not the code of a language"),
                )
                .with_help("Use the short code: `th` for Thai, `de` for German, `my` for Burmese, `pt_BR` for the Portuguese of Brazil."),
            );
        }
    }

    fn collect_type_decl(&mut self, t: &ast::TypeDecl) -> Option<TypeId> {
        let name_tok = t.name()?;
        let name = name_tok.text().to_string();
        let range = t.syntax().text_range();
        self.built_in_name(&name, name_tok.text_range());
        if self.types.contains_key(&name) || self.enums.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate type or enum declaration '{name}'"),
            ));
            return None;
        }
        let id = self.hir.types.alloc(TypeDef {
            name: name.clone(),
            ty: TypeRefHir::Error(range),
            range,
        });
        self.types.insert(name, id);
        Some(id)
    }

    fn collect_config_field(&mut self, f: &ast::ConfigField) -> Option<ConfigSlot> {
        let name_tok = f.name()?;
        let name = name_tok.text().to_string();
        let range = f.syntax().text_range();
        if self.configs.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate config field '{name}'"),
            ));
            return None;
        }
        let slot = self.hir.configs.alloc(ConfigDef {
            name: name.clone(),
            ty: TypeRefHir::Error(range),
            default_expr: None,
            range,
        });
        self.configs.insert(name, slot);
        Some(slot)
    }

    fn collect_global_field(&mut self, f: &ast::StateField) -> Option<GlobalSlot> {
        let name_tok = f.name()?;
        let name = name_tok.text().to_string();
        let range = f.syntax().text_range();
        if self.globals.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate global field '{name}'"),
            ));
            return None;
        }
        let slot = self.hir.globals.alloc(GlobalDef {
            name: name.clone(),
            ty: TypeRefHir::Error(range),
            init: None,
            writable_by: None,
            range,
        });
        self.globals.insert(name, slot);
        Some(slot)
    }

    fn collect_api(&mut self, a: &ast::ApiDecl) -> Option<ApiId> {
        let name_tok = a.name()?;
        let name = name_tok.text().to_string();
        let range = a.syntax().text_range();
        if self.apis.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate api declaration '{name}'"),
            ));
            return None;
        }
        let api_id = self.hir.apis.alloc(ApiDef {
            name: name.clone(),
            settings: Vec::new(),
            endpoints: Vec::new(),
            range,
        });
        self.apis.insert(name, api_id);

        for ep in a.endpoints() {
            if let Some(ep_name_tok) = ep.name() {
                let ep_name = ep_name_tok.text().to_string();
                let ep_range = ep.syntax().text_range();
                if self.api_endpoints.contains_key(&(api_id, ep_name.clone())) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1002,
                        ep_name_tok.text_range(),
                        format!(
                            "duplicate endpoint '{ep_name}' in api '{}'",
                            self.hir.apis[api_id].name
                        ),
                    ));
                    continue;
                }
                let method = ep
                    .method()
                    .map(|t| t.text().to_string())
                    .unwrap_or_default();
                let path = ep.path().map(|s| unquote_template(&s)).unwrap_or_default();
                let body_mode = ep.body_mode().map(|t| t.text().to_string());
                let ep_id = self.hir.endpoints.alloc(EndpointDef {
                    api: api_id,
                    method,
                    name: ep_name.clone(),
                    params: Vec::new(),
                    param_wires: Vec::new(),
                    path,
                    body_mode,
                    response_ty: TypeRefHir::Error(ep_range),
                    settings: Vec::new(),
                    range: ep_range,
                });
                self.api_endpoints.insert((api_id, ep_name), ep_id);
                self.hir.apis[api_id].endpoints.push(ep_id);
            }
        }

        Some(api_id)
    }

    fn collect_behavior(
        &mut self,
        inst: &ast::BehaviorInst,
        owner: WriterScope,
    ) -> Option<BehaviorId> {
        let kind_tok = inst.kind()?;
        let name_tok = inst.name()?;
        let kind = kind_tok.text().to_string();
        let name = name_tok.text().to_string();
        let range = inst.syntax().text_range();

        let required_scope = match owner {
            WriterScope::App => BehaviorScope::App,
            WriterScope::Station(_) => BehaviorScope::Station,
        };
        if let Some(desc) = self.registry.behavior(&kind) {
            if !desc.allows_scope(required_scope) {
                let scope_label = match required_scope {
                    BehaviorScope::App => "app scope",
                    BehaviorScope::Station => "station scope",
                };
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1003,
                    kind_tok.text_range(),
                    format!("behavior '{kind}' is not allowed in {scope_label}"),
                ));
            }
        } else {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1001,
                kind_tok.text_range(),
                format!("unknown behavior kind '{kind}'"),
            ));
        }

        let def = BehaviorDef {
            kind,
            name: name.clone(),
            owner,
            props: Vec::new(),
            range,
        };

        match owner {
            WriterScope::App => {
                if self.app_behaviors.contains_key(&name) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1002,
                        name_tok.text_range(),
                        format!("duplicate app-scope behavior '{name}'"),
                    ));
                    return None;
                }
                let id = self.hir.app_behaviors.alloc(def);
                self.app_behaviors.insert(name, id);
                Some(id)
            }
            WriterScope::Station(st_id) => {
                let idx = self.station_indices.entry(st_id).or_default();
                if idx.behaviors.contains_key(&name) || idx.widgets.contains_key(&name) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1002,
                        name_tok.text_range(),
                        format!(
                            "duplicate behavior or widget name '{name}' in station '{}'",
                            self.hir.stations[st_id].name
                        ),
                    ));
                    return None;
                }
                let id = self.hir.station_behaviors.alloc(def);
                idx.behaviors.insert(name.clone(), id);
                self.hir.stations[st_id].behaviors.push(id);
                self.station_symbol_owners
                    .entry(name)
                    .or_default()
                    .push((st_id, "behavior", range));
                Some(id)
            }
        }
    }

    fn collect_handler_shell(&mut self, event: &ast::Event, owner: WriterScope) -> HandlerId {
        let range = event.syntax().text_range();
        let label = event
            .label()
            .and_then(|l| l.name())
            .map(|t| (t.text().to_string(), t.text_range()));
        let policy_kind = event
            .policy()
            .and_then(|p| p.kind_token())
            .map_or_else(|| "drop_if_busy".to_string(), |t| t.text().to_string());

        let policy_range = event.policy().map(|p| p.syntax().text_range());
        let trigger_range = event.trigger().map_or(range, |t| t.syntax().text_range());

        let def = HandlerDef {
            owner,
            label: label.as_ref().map(|(n, _)| n.clone()),
            trigger: TriggerTarget::Error,
            trigger_range,
            binders: Vec::new(),
            policy_kind,
            policy_range,
            policy_args: Vec::new(),
            guards: Vec::new(),
            body: Vec::new(),
            range,
        };

        match owner {
            WriterScope::App => {
                let id = self.hir.app_handlers.alloc(def);
                if let Some((lname, lrange)) = label
                    && self.app_labels.insert(lname.clone(), id).is_some()
                {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4010,
                        lrange,
                        format!("duplicate app-scope event label '{lname}'"),
                    ));
                }
                id
            }
            WriterScope::Station(st_id) => {
                let id = self.hir.station_handlers.alloc(def);
                self.hir.stations[st_id].handlers.push(id);
                if let Some((lname, lrange)) = label {
                    let idx = self.station_indices.entry(st_id).or_default();
                    if idx.labels.insert(lname.clone(), id).is_some() {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E4010,
                            lrange,
                            format!(
                                "duplicate event label '{lname}' in station '{}'",
                                self.hir.stations[st_id].name
                            ),
                        ));
                    } else {
                        self.hir.stations[st_id]
                            .label_by_name
                            .insert(lname.clone(), id);
                        self.station_symbol_owners.entry(lname).or_default().push((
                            st_id,
                            "event label",
                            lrange,
                        ));
                    }
                }
                id
            }
        }
    }

    fn collect_station(&mut self, s: &ast::StationDecl) -> Option<StationId> {
        let name_tok = s.name()?;
        let name = name_tok.text().to_string();
        let range = s.syntax().text_range();
        if self.stations.contains_key(&name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1002,
                name_tok.text_range(),
                format!("duplicate station '{name}'"),
            ));
            return None;
        }
        let id = self.hir.stations.alloc(StationDef {
            name: name.clone(),
            title: None,
            locals: Vec::new(),
            behaviors: Vec::new(),
            root_widgets: Vec::new(),
            widget_by_id: BTreeMap::new(),
            handlers: Vec::new(),
            label_by_name: BTreeMap::new(),
            range,
        });
        self.stations.insert(name, id);
        self.station_indices.insert(id, StationIndex::default());
        Some(id)
    }

    fn collect_station_members(
        &mut self,
        station_id: StationId,
        station: &ast::StationDecl,
    ) -> StationWork {
        let mut work = StationWork {
            station_id,
            title_expr: None,
            locals: Vec::new(),
            behaviors: Vec::new(),
            root_widget_asts: Vec::new(),
            handlers: Vec::new(),
        };

        for item in station.items() {
            match item {
                StationItem::Title(t) => {
                    work.title_expr = t.value();
                }
                StationItem::LocalBlock(lb) => {
                    for f in lb.fields() {
                        if let Some(wb) = f.writable_by() {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E1004,
                                wb.syntax().text_range(),
                                "'writable_by' is only allowed on 'global' fields, not 'local'",
                            ));
                        }
                        if let Some(name_tok) = f.name() {
                            let fname = name_tok.text().to_string();
                            let frange = f.syntax().text_range();
                            let idx = self.station_indices.entry(station_id).or_default();
                            if idx.locals.contains_key(&fname) {
                                self.diagnostics.push(Diagnostic::error(
                                    DiagnosticCode::E1002,
                                    name_tok.text_range(),
                                    format!(
                                        "duplicate local field '{fname}' in station '{}'",
                                        self.hir.stations[station_id].name
                                    ),
                                ));
                                continue;
                            }
                            let ordinal = self.hir.stations[station_id].locals.len();
                            let slot = self.hir.locals.alloc(LocalDef {
                                station: station_id,
                                ordinal,
                                name: fname.clone(),
                                ty: TypeRefHir::Error(frange),
                                init: None,
                                range: frange,
                            });
                            idx.locals.insert(fname, slot);
                            self.hir.stations[station_id].locals.push(slot);
                            work.locals.push((slot, ordinal, f));
                        }
                    }
                }
                StationItem::BehaviorsBlock(bb) => {
                    for inst in bb.instances() {
                        if let Some(id) =
                            self.collect_behavior(&inst, WriterScope::Station(station_id))
                        {
                            work.behaviors.push((id, inst));
                        }
                    }
                }
                StationItem::LayoutBlock(layout) => {
                    for w in layout.widgets() {
                        let wid = self.collect_widget_tree(station_id, &w);
                        self.hir.stations[station_id].root_widgets.push(wid);
                        work.root_widget_asts.push((wid, w));
                    }
                }
                StationItem::EventsBlock(ev) => {
                    for handler in ev.events() {
                        let id =
                            self.collect_handler_shell(&handler, WriterScope::Station(station_id));
                        work.handlers.push((id, handler));
                    }
                }
            }
        }
        work
    }

    fn collect_widget_tree(&mut self, station_id: StationId, w: &ast::Widget) -> WidgetId {
        let range = w.syntax().text_range();
        let kind_tok = w.kind();
        let kind = kind_tok
            .as_ref()
            .map(|t| t.text().to_string())
            .unwrap_or_default();

        if let Some(kt) = &kind_tok
            && self.registry.widget(kt.text()).is_none()
        {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1001,
                kt.text_range(),
                format!("unknown widget kind '{}'", kt.text()),
            ));
        }

        let id_tok = w.id().and_then(|i| i.name());
        let id_str = id_tok.as_ref().map(|t| t.text().to_string());

        let wid = self.hir.widgets.alloc(WidgetDef {
            station: station_id,
            kind,
            id: id_str.clone(),
            args: Vec::new(),
            children: Vec::new(),
            range,
        });

        if let (Some(name), Some(tok)) = (id_str, id_tok) {
            let idx = self.station_indices.entry(station_id).or_default();
            if idx.widgets.contains_key(&name) || idx.behaviors.contains_key(&name) {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1002,
                    tok.text_range(),
                    format!(
                        "duplicate widget id '#{name}' in station '{}'",
                        self.hir.stations[station_id].name
                    ),
                ));
            } else {
                idx.widgets.insert(name.clone(), wid);
                self.hir.stations[station_id]
                    .widget_by_id
                    .insert(name.clone(), wid);
                self.station_symbol_owners.entry(name).or_default().push((
                    station_id,
                    "widget",
                    tok.text_range(),
                ));
            }
        }

        if let Some(ch_block) = w.children_block() {
            let mut child_ids = Vec::new();
            for cw in ch_block.widgets() {
                child_ids.push(self.collect_widget_tree(station_id, &cw));
            }
            self.hir.widgets[wid].children = child_ids;
        }

        wid
    }

    // ---- Pass 2 helpers ----

    fn lower_type_expr(&mut self, ty: &TypeExpr) -> TypeRefHir {
        let range = ty.syntax().text_range();
        match ty {
            TypeExpr::OptType(opt) => {
                let inner = opt
                    .inner()
                    .map_or(TypeRefHir::Error(range), |i| self.lower_type_expr(&i));
                TypeRefHir::Optional(Box::new(inner), range)
            }
            TypeExpr::RecordType(rec) => {
                let mut fields = Vec::new();
                for f in rec.fields() {
                    let fname = f.name().map(|t| t.text().to_string()).unwrap_or_default();
                    let wire = f.wire_name().map(|s| unquote_plain(&s));
                    let fty = f
                        .ty()
                        .map_or(TypeRefHir::Error(f.syntax().text_range()), |t| {
                            self.lower_type_expr(&t)
                        });
                    fields.push((fname, wire, fty, f.syntax().text_range()));
                }
                TypeRefHir::Record(fields, range)
            }
            TypeExpr::TypeRef(tr) => {
                let Some(path) = tr.path() else {
                    return TypeRefHir::Error(range);
                };
                let segs = path.segments();
                let Some(first) = segs.first() else {
                    return TypeRefHir::Error(range);
                };
                let name = first.text();
                let args: Vec<TypeRefHir> = tr
                    .type_arg_list()
                    .map(|l| l.args().map(|a| self.lower_type_expr(&a)).collect())
                    .unwrap_or_default();

                if builtins::is_builtin_type(name) {
                    TypeRefHir::Builtin {
                        name: name.to_string(),
                        args,
                        range,
                    }
                } else if let Some(&enum_id) = self.enums.get(name) {
                    TypeRefHir::Enum(enum_id, range)
                } else if let Some(&type_id) = self.types.get(name) {
                    TypeRefHir::Alias(type_id, range)
                } else {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        first.text_range(),
                        format!("unknown type '{name}'"),
                    ));
                    TypeRefHir::Error(range)
                }
            }
        }
    }

    fn lower_api_body(&mut self, api_id: ApiId, api: &ast::ApiDecl) {
        let env = LowerEnv {
            owner: WriterScope::App,
            init_mode: InitMode::Normal,
            in_row_scope: false,
        };
        for setting in api.settings() {
            if let (Some(k), Some(v)) = (setting.key(), setting.value()) {
                let expr_id = self.lower_expr(&v, env);
                self.hir.apis[api_id].settings.push((
                    k.text().to_string(),
                    expr_id,
                    setting.syntax().text_range(),
                ));
            }
        }
        for ep in api.endpoints() {
            let Some(ep_name_tok) = ep.name() else {
                continue;
            };
            let Some(&ep_id) = self
                .api_endpoints
                .get(&(api_id, ep_name_tok.text().to_string()))
            else {
                continue;
            };
            let mut params = Vec::new();
            let mut wires = Vec::new();
            if let Some(plist) = ep.param_list() {
                for p in plist.params() {
                    let pkind = p.kind().map(|t| t.text().to_string());
                    let pname = p.name().map(|t| t.text().to_string()).unwrap_or_default();
                    let pty = p
                        .ty()
                        .map_or(TypeRefHir::Error(p.syntax().text_range()), |t| {
                            self.lower_type_expr(&t)
                        });
                    params.push((pkind, pname, pty, p.syntax().text_range()));
                    wires.push(p.wire_name().map(|s| unquote_plain(&s)));
                }
            }
            self.hir.endpoints[ep_id].params = params;
            self.hir.endpoints[ep_id].param_wires = wires;
            if let Some(resp) = ep.response_ty() {
                self.hir.endpoints[ep_id].response_ty = self.lower_type_expr(&resp);
            }
            if let Some(settings) = ep.settings() {
                for s in settings.settings() {
                    if let (Some(k), Some(v)) = (s.key(), s.value()) {
                        let expr_id = self.lower_expr(&v, env);
                        self.hir.endpoints[ep_id].settings.push((
                            k.text().to_string(),
                            expr_id,
                            s.syntax().text_range(),
                        ));
                    }
                }
            }
        }
    }

    fn repeated_setting(&mut self, name: &str, range: TextRange) {
        self.diagnostics.push(
            Diagnostic::error(
                DiagnosticCode::E1002,
                range,
                format!("`{name}` is set twice here"),
            )
            .with_help("Keep one of them."),
        );
    }

    fn lower_behavior_props(
        &mut self,
        bhv_id: BehaviorId,
        inst: &ast::BehaviorInst,
        owner: WriterScope,
    ) {
        let kind = match owner {
            WriterScope::App => self.hir.app_behaviors[bhv_id].kind.clone(),
            WriterScope::Station(_) => self.hir.station_behaviors[bhv_id].kind.clone(),
        };
        let env = LowerEnv {
            owner,
            init_mode: InitMode::Normal,
            in_row_scope: false,
        };
        let mut lowered_props = Vec::new();
        if let Some(rec) = inst.props() {
            for entry in rec.entries() {
                let pname = entry
                    .key_ident()
                    .map(|t| t.text().to_string())
                    .or_else(|| entry.key_string().map(|s| unquote_plain(&s)))
                    .unwrap_or_default();
                if let Some(val) = entry.value() {
                    let expr_id = self.lower_expr(&val, env);
                    let erange = entry.syntax().text_range();
                    if !pname.is_empty() && lowered_props.iter().any(|(n, _, _)| *n == pname) {
                        self.repeated_setting(&pname, erange);
                    }
                    // Check descriptor-declared `writes` behavior props against R7
                    if let Some(desc) = self.registry.behavior(&kind)
                        && desc.props.get(&pname).is_some_and(|p| p.writes)
                        && let Some(slot) = self.extract_root_global_slot(expr_id)
                    {
                        self.check_global_write(slot, owner, WriteSite::Mutation, erange);
                    }
                    lowered_props.push((pname, expr_id, erange));
                }
            }
        }
        match owner {
            WriterScope::App => self.hir.app_behaviors[bhv_id].props = lowered_props,
            WriterScope::Station(_) => self.hir.station_behaviors[bhv_id].props = lowered_props,
        }
    }

    fn lower_station_body(&mut self, work: StationWork) {
        let station_id = work.station_id;
        let owner = WriterScope::Station(station_id);

        // Title
        if let Some(title_expr) = work.title_expr {
            let env = LowerEnv {
                owner,
                init_mode: InitMode::Normal,
                in_row_scope: false,
            };
            let eid = self.lower_expr(&title_expr, env);
            self.hir.stations[station_id].title = Some(eid);
        }

        // Locals (types + R5 E1105 declaration-order initializers)
        for (slot, ordinal, field_ast) in work.locals {
            if let Some(ty) = field_ast.ty() {
                self.hir.locals[slot].ty = self.lower_type_expr(&ty);
            }
            if let Some(init) = field_ast.init() {
                let env = LowerEnv {
                    owner,
                    init_mode: InitMode::LocalInit {
                        station: station_id,
                        slot,
                        ordinal,
                    },
                    in_row_scope: false,
                };
                let eid = self.lower_expr(&init, env);
                self.hir.locals[slot].init = Some(eid);
            }
        }

        // Station behaviors
        for (bhv_id, inst_ast) in work.behaviors {
            self.lower_behavior_props(bhv_id, &inst_ast, owner);
        }

        // Layout widgets (checks two-way `bind:` R7 E1202 & `row` scope)
        for (wid, w_ast) in work.root_widget_asts {
            self.lower_widget_args_and_children(wid, &w_ast, station_id, false);
        }

        // Station event handlers
        for (hid, ev_ast) in work.handlers {
            self.lower_handler_body(hid, &ev_ast, owner);
        }
    }

    fn lower_widget_args_and_children(
        &mut self,
        wid: WidgetId,
        w_ast: &ast::Widget,
        station_id: StationId,
        parent_in_row_scope: bool,
    ) {
        let kind = self.hir.widgets[wid].kind.clone();
        let provides_row = self.registry.widget(&kind).is_some_and(|d| d.provides_row);

        let mut args_out = Vec::new();
        if let Some(arg_list) = w_ast.arg_list() {
            for arg in arg_list.args() {
                let pname = arg.name().map(|t| t.text().to_string()).unwrap_or_default();
                let arange = arg.syntax().text_range();
                if !pname.is_empty() && args_out.iter().any(|(n, _, _)| *n == pname) {
                    self.repeated_setting(&pname, arange);
                }
                if let Some(val) = arg.value() {
                    // For row-providing widgets (e.g. LogView), `rows:` itself is in station scope,
                    // while sibling props (`time: row.ts`, `text: row.text`) have `row` in scope.
                    let in_row = parent_in_row_scope || (provides_row && pname != "rows");
                    let env = LowerEnv {
                        owner: WriterScope::Station(station_id),
                        init_mode: InitMode::Normal,
                        in_row_scope: in_row,
                    };
                    let expr_id = self.lower_expr(&val, env);

                    // R7 (E1202): two-way `bind:` (or any widget prop with `writes: true`)
                    if self
                        .registry
                        .widget_prop(&kind, &pname)
                        .is_some_and(|p| p.writes)
                        && let Some(global_slot) = self.extract_root_global_slot(expr_id)
                    {
                        self.check_global_write(
                            global_slot,
                            WriterScope::Station(station_id),
                            WriteSite::TwoWayBind,
                            arange,
                        );
                    }

                    args_out.push((pname, expr_id, arange));
                }
            }
        }
        self.hir.widgets[wid].args = args_out;

        // Recurse into children (children of DataTable inherit `in_row_scope = true`)
        let child_in_row = parent_in_row_scope || provides_row;
        let child_ids = self.hir.widgets[wid].children.clone();
        if let Some(ch_block) = w_ast.children_block() {
            for (cwid, cw_ast) in child_ids.into_iter().zip(ch_block.widgets()) {
                self.lower_widget_args_and_children(cwid, &cw_ast, station_id, child_in_row);
            }
        }
    }

    fn lower_handler_body(
        &mut self,
        handler_id: HandlerId,
        event: &ast::Event,
        owner: WriterScope,
    ) {
        let env = LowerEnv {
            owner,
            init_mode: InitMode::Normal,
            in_row_scope: false,
        };

        // 1. Trigger & binders
        let (trigger, binders) = match event.trigger() {
            Some(ast::EventTrigger::Trigger(t)) => self.resolve_path_trigger(&t, owner),
            Some(ast::EventTrigger::Change(c)) => self.resolve_change_trigger(&c, owner),
            None => (TriggerTarget::Error, Vec::new()),
        };

        // 2. Policy args (resolve expressions like `feedback: Cue.Warn`)
        let mut policy_args = Vec::new();
        if let Some(pol) = event.policy()
            && let Some(arg_list) = pol.arg_list()
        {
            for parg in arg_list.args() {
                if let Some(e) = parg.value_expr() {
                    let eid = self.lower_expr(&e, env);
                    let name = parg.name().map(|t| t.text().to_string());
                    policy_args.push((name, eid, parg.syntax().text_range()));
                }
            }
        }

        // 3. Push handler lexical scope with trigger binders
        self.push_scope();
        for (bname, _) in &binders {
            self.bind_local(bname.clone());
        }

        // 4. Guards (narrowing `is Pattern` binds names for subsequent guards & handler body)
        let mut guards = Vec::new();
        if let Some(cond_list) = event.guard() {
            guards = self.lower_cond_list(&cond_list, env);
        }

        // 5. Body statements
        let body = event
            .body()
            .map(|b| self.lower_block_stmts(&b, env))
            .unwrap_or_default();

        self.pop_scope();

        let target = match owner {
            WriterScope::App => &mut self.hir.app_handlers[handler_id],
            WriterScope::Station(_) => &mut self.hir.station_handlers[handler_id],
        };
        target.trigger = trigger;
        target.binders = binders;
        target.policy_args = policy_args;
        target.guards = guards;
        target.body = body;
    }

    fn resolve_path_trigger(
        &mut self,
        trig: &ast::Trigger,
        owner: WriterScope,
    ) -> (TriggerTarget, Vec<(String, TextRange)>) {
        let binders = trig
            .binder_list()
            .map(|bl| {
                bl.binders()
                    .into_iter()
                    .map(|t| (t.text().to_string(), t.text_range()))
                    .collect()
            })
            .unwrap_or_default();

        let Some(path) = trig.path() else {
            return (TriggerTarget::Error, binders);
        };
        let segs = path.segments();
        let Some(head) = segs.first() else {
            return (TriggerTarget::Error, binders);
        };
        let event_name = segs.get(1).map(|t| t.text()).unwrap_or("");
        let head_text = head.text();

        // Lifecycle triggers: `app.*` and `station.*`
        if head.kind() == SyntaxKind::APP_KW {
            if matches!(owner, WriterScope::Station(_)) {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1106,
                    path.syntax().text_range(),
                    format!(
                        "station handler cannot subscribe to app lifecycle trigger 'app.{event_name}'"
                    ),
                ));
                return (TriggerTarget::Error, binders);
            }
            return (TriggerTarget::AppLifecycle(event_name.to_string()), binders);
        }

        if head.kind() == SyntaxKind::STATION_KW {
            if owner == WriterScope::App {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1106,
                    path.syntax().text_range(),
                    format!(
                        "app-scope handler cannot subscribe to station lifecycle trigger 'station.{event_name}'"
                    ),
                ));
                return (TriggerTarget::Error, binders);
            }
            return (
                TriggerTarget::StationLifecycle(event_name.to_string()),
                binders,
            );
        }

        // R3: `OtherStation.widget.click`
        if self.stations.contains_key(head_text) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1103,
                path.syntax().text_range(),
                format!(
                    "cross-station reference to station '{head_text}' is forbidden; share data through a 'global' field"
                ),
            ));
            return (TriggerTarget::Error, binders);
        }

        match owner {
            WriterScope::App => {
                if let Some(&bhv_id) = self.app_behaviors.get(head_text) {
                    return (
                        TriggerTarget::AppBehavior {
                            behavior: bhv_id,
                            event: event_name.to_string(),
                        },
                        binders,
                    );
                }
                // R6: app-scope handler referencing a station-scoped behavior or widget
                if let Some(owners) = self.station_symbol_owners.get(head_text)
                    && let Some(&(st_id, kind_label, decl_range)) = owners.first()
                {
                    let st_name = self.hir.stations[st_id].name.clone();
                    self.diagnostics.push(
                        Diagnostic::error(
                            DiagnosticCode::E1106,
                            head.text_range(),
                            format!(
                                "app-scope handler cannot subscribe to station-scoped {kind_label} '{head_text}' (from station '{st_name}')"
                            ),
                        )
                        .with_label(decl_range, format!("declared here in station '{st_name}'")),
                    );
                    return (TriggerTarget::Error, binders);
                }
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1001,
                    head.text_range(),
                    format!("unknown trigger target '{head_text}' in app scope"),
                ));
                (TriggerTarget::Error, binders)
            }
            WriterScope::Station(st_id) => {
                if let Some(idx) = self.station_indices.get(&st_id) {
                    if let Some(&bhv_id) = idx.behaviors.get(head_text) {
                        return (
                            TriggerTarget::StationBehavior {
                                behavior: bhv_id,
                                event: event_name.to_string(),
                            },
                            binders,
                        );
                    }
                    if let Some(&wid) = idx.widgets.get(head_text) {
                        return (
                            TriggerTarget::Widget {
                                widget: wid,
                                event: event_name.to_string(),
                            },
                            binders,
                        );
                    }
                }
                // Station handlers MAY subscribe to app-scope behaviors (R6)
                if let Some(&bhv_id) = self.app_behaviors.get(head_text) {
                    return (
                        TriggerTarget::AppBehavior {
                            behavior: bhv_id,
                            event: event_name.to_string(),
                        },
                        binders,
                    );
                }
                // R2: check if it belongs to another station
                if self.report_if_other_station_symbol(head_text, st_id, head.text_range()) {
                    return (TriggerTarget::Error, binders);
                }
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E1001,
                    head.text_range(),
                    format!("unknown trigger target '{head_text}'"),
                ));
                (TriggerTarget::Error, binders)
            }
        }
    }

    fn resolve_change_trigger(
        &mut self,
        change: &ast::ChangeTrigger,
        owner: WriterScope,
    ) -> (TriggerTarget, Vec<(String, TextRange)>) {
        let binders = change
            .binder_list()
            .map(|bl| {
                bl.binders()
                    .into_iter()
                    .map(|t| (t.text().to_string(), t.text_range()))
                    .collect()
            })
            .unwrap_or_default();
        let target = change
            .place()
            .map_or(PlaceTarget::Error, |p| self.resolve_place(&p, owner, false));
        (TriggerTarget::Change(target), binders)
    }

    // ---- Statements & places ----

    fn lower_block_stmts(&mut self, block: &ast::Block, env: LowerEnv) -> Vec<StmtId> {
        self.push_scope();
        let mut out = Vec::new();
        for stmt in block.stmts() {
            let sid = self.lower_stmt(&stmt, env);
            out.push(sid);
        }
        self.pop_scope();
        out
    }

    fn lower_opt_expr(
        &mut self,
        expr: Option<Expr>,
        fallback_range: TextRange,
        env: LowerEnv,
    ) -> ExprId {
        match expr {
            Some(e) => self.lower_expr(&e, env),
            None => self.hir.exprs.alloc(ExprHir {
                kind: ExprKind::Error,
                range: fallback_range,
            }),
        }
    }

    fn lower_opt_pat(&mut self, pat: Option<Pattern>, fallback_range: TextRange) -> PatId {
        match pat {
            Some(p) => self.lower_pattern(&p),
            None => self.hir.pats.alloc(PatHir {
                kind: PatKind::Error,
                range: fallback_range,
            }),
        }
    }

    fn lower_cond_list(&mut self, conds: &ast::CondList, env: LowerEnv) -> Vec<ConditionHir> {
        let mut out = Vec::new();
        for c in conds.conditions() {
            let expr = self.lower_opt_expr(c.expr(), c.syntax().text_range(), env);
            let pattern = c.pattern().map(|p| self.lower_pattern(&p));
            out.push(ConditionHir { expr, pattern });
        }
        out
    }

    fn lower_stmt(&mut self, stmt: &Stmt, env: LowerEnv) -> StmtId {
        let range = stmt.syntax().text_range();
        let kind = match stmt {
            Stmt::SubEvent(se) => {
                let mut branches = Vec::new();
                self.push_scope();
                let conds = se
                    .cond_list()
                    .map(|cl| self.lower_cond_list(&cl, env))
                    .unwrap_or_default();
                let body = se
                    .body()
                    .map(|b| self.lower_block_stmts(&b, env))
                    .unwrap_or_default();
                self.pop_scope();
                branches.push(SubEventBranch {
                    conditions: Some(conds),
                    body,
                });

                for eb in se.else_branches() {
                    self.push_scope();
                    let eb_conds = eb.cond_list().map(|cl| self.lower_cond_list(&cl, env));
                    let eb_body = eb
                        .body()
                        .map(|b| self.lower_block_stmts(&b, env))
                        .unwrap_or_default();
                    self.pop_scope();
                    branches.push(SubEventBranch {
                        conditions: eb_conds,
                        body: eb_body,
                    });
                }
                StmtKind::SubEvent { branches }
            }
            Stmt::Set(s) => {
                let place = s.place().map_or(PlaceTarget::Error, |p| {
                    self.resolve_place(&p, env.owner, true)
                });
                let op = s
                    .op_token()
                    .map_or_else(|| "=".to_string(), |t| t.text().to_string());
                let value = self.lower_opt_expr(s.value(), range, env);
                StmtKind::Set { place, op, value }
            }
            Stmt::Reset(r) => {
                let place = r.place().map_or(PlaceTarget::Error, |p| {
                    self.resolve_place(&p, env.owner, true)
                });
                StmtKind::Reset { place }
            }
            Stmt::Let(l) => {
                let ty = l.ty().map(|t| self.lower_type_expr(&t));
                let value = self.lower_opt_expr(l.value(), range, env);
                let name = l.name().map(|t| t.text().to_string()).unwrap_or_default();
                if !name.is_empty() {
                    self.bind_local(name.clone());
                }
                StmtKind::Let { name, ty, value }
            }
            Stmt::Goto(g) => {
                let target = g.target().and_then(|tok| {
                    if let Some(&id) = self.stations.get(tok.text()) {
                        Some(id)
                    } else {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E4003,
                            tok.text_range(),
                            format!("unknown station '{}' in 'goto'", tok.text()),
                        ));
                        None
                    }
                });
                StmtKind::Goto { target }
            }
            Stmt::Wait(w) => {
                let dur = self.lower_opt_expr(w.duration(), range, env);
                StmtKind::Wait(dur)
            }
            Stmt::Stop(_) => StmtKind::Stop,
            Stmt::For(f) => {
                let iterable = self.lower_opt_expr(f.iterable(), range, env);
                let binder = f.binder().map(|t| t.text().to_string()).unwrap_or_default();
                self.push_scope();
                if !binder.is_empty() {
                    self.bind_local(binder.clone());
                }
                let body = f
                    .body()
                    .map(|b| self.lower_block_stmts(&b, env))
                    .unwrap_or_default();
                self.pop_scope();
                StmtKind::For {
                    binder,
                    iterable,
                    body,
                }
            }
            Stmt::Match(m) => {
                let scrutinee = self.lower_opt_expr(m.scrutinee(), range, env);
                let mut arms = Vec::new();
                for arm in m.arms() {
                    self.push_scope();
                    let pat = self.lower_opt_pat(arm.pattern(), arm.syntax().text_range());
                    let stmts = if let Some(b) = arm.block() {
                        self.lower_block_stmts(&b, env)
                    } else if let Some(st) = arm.stmt() {
                        vec![self.lower_stmt(&st, env)]
                    } else {
                        Vec::new()
                    };
                    self.pop_scope();
                    arms.push((pat, stmts));
                }
                StmtKind::Match { scrutinee, arms }
            }
            Stmt::Expr(e) => {
                let eid = self.lower_opt_expr(e.expr(), range, env);
                StmtKind::Expr(eid)
            }
        };
        self.hir.stmts.alloc(StmtHir { kind, range })
    }

    fn resolve_place(
        &mut self,
        place: &ast::Place,
        owner: WriterScope,
        is_write: bool,
    ) -> PlaceTarget {
        let Some(scope_tok) = place.scope_token() else {
            return PlaceTarget::Error;
        };
        let segs = place.segments();
        let Some(first_field) = segs.first() else {
            return PlaceTarget::Error;
        };
        let rest: Vec<String> = segs.iter().skip(1).map(|t| t.text().to_string()).collect();

        match scope_tok.kind() {
            SyntaxKind::GLOBAL_KW => {
                if let Some(&slot) = self.globals.get(first_field.text()) {
                    if is_write {
                        self.check_global_write(
                            slot,
                            owner,
                            WriteSite::Mutation,
                            place.syntax().text_range(),
                        );
                    }
                    PlaceTarget::Global { slot, fields: rest }
                } else {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        first_field.text_range(),
                        format!("unknown global field '{}'", first_field.text()),
                    ));
                    PlaceTarget::Error
                }
            }
            SyntaxKind::LOCAL_KW => match owner {
                WriterScope::App => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1101,
                        scope_tok.text_range(),
                        "'local' is not available in app scope",
                    ));
                    PlaceTarget::Error
                }
                WriterScope::Station(st_id) => {
                    if let Some(&slot) = self
                        .station_indices
                        .get(&st_id)
                        .and_then(|idx| idx.locals.get(first_field.text()))
                    {
                        PlaceTarget::Local { slot, fields: rest }
                    } else {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1001,
                            first_field.text_range(),
                            format!(
                                "unknown local field '{}' in station '{}'",
                                first_field.text(),
                                self.hir.stations[st_id].name
                            ),
                        ));
                        PlaceTarget::Error
                    }
                }
            },
            _ => PlaceTarget::Error,
        }
    }

    // ---- Expressions & patterns ----

    fn lower_expr(&mut self, expr: &Expr, env: LowerEnv) -> ExprId {
        let range = expr.syntax().text_range();
        let kind = match expr {
            Expr::Literal(l) => {
                ExprKind::Literal(l.token().map(|t| t.text().to_string()).unwrap_or_default())
            }
            Expr::String(s) => {
                let mut parts = Vec::new();
                let mut interps = Vec::new();
                for part in s.parts() {
                    match part {
                        ast::StringPart::Text(tok) => {
                            let text = unescape_string_segment(tok.text());
                            if !text.is_empty() {
                                parts.push(StringPartHir::Lit(text));
                            }
                        }
                        ast::StringPart::Interp(interp) => {
                            if let Some(inner) = interp.expr() {
                                let eid = self.lower_expr(&inner, env);
                                interps.push(eid);
                                parts.push(StringPartHir::Expr(eid));
                            }
                        }
                    }
                }
                ExprKind::StringLit {
                    raw: unquote_plain(s),
                    key: s.text_key(),
                    parts,
                    interps,
                }
            }
            Expr::Scope(s) => {
                let text = s.token().map(|t| t.text().to_string()).unwrap_or_default();
                if text == "local" && env.owner == WriterScope::App {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1101,
                        range,
                        "'local' is not available in app scope",
                    ));
                    ExprKind::Error
                } else {
                    ExprKind::ScopeRoot(text)
                }
            }
            Expr::Ident(id) => {
                let Some(tok) = id.name() else {
                    return self.hir.exprs.alloc(ExprHir {
                        kind: ExprKind::Error,
                        range,
                    });
                };
                let sym = self.resolve_ident(tok.text(), tok.text_range(), env);
                // R5 (E1104): bare identifiers in global initializers cannot reference runtime symbols
                if let InitMode::GlobalInit(gslot) = env.init_mode
                    && !matches!(
                        sym,
                        ResolvedSymbol::Enum(_)
                            | ResolvedSymbol::BuiltinEnum(_)
                            | ResolvedSymbol::BuiltinConstructor(_)
                            | ResolvedSymbol::Error
                    )
                {
                    let gname = self.hir.globals[gslot].name.clone();
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1104,
                        tok.text_range(),
                        format!(
                            "global initializer for '{gname}' may only reference literals and 'config.*'"
                        ),
                    ));
                }
                ExprKind::Symbol(sym)
            }
            Expr::Field(f) => return self.lower_field_expr(f, env),
            Expr::Call(c) => {
                let mut callee_env = env;
                if let InitMode::GlobalInit(gslot) = env.init_mode {
                    let gname = self.hir.globals[gslot].name.clone();
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1104,
                        range,
                        format!(
                            "global initializer for '{gname}' may only reference literals and 'config.*'"
                        ),
                    ));
                    callee_env.init_mode = InitMode::Normal;
                }
                let callee = self.lower_opt_expr(c.callee(), range, callee_env);
                // A widget or an event called `find` has nothing to call either.
                if let ExprKind::Symbol(ResolvedSymbol::Widget(_) | ResolvedSymbol::EventLabel(..)) =
                    self.hir.exprs[callee].kind
                    && let Some(Expr::Ident(id)) = c.callee()
                    && let Some(tok) = id.name()
                    && builtins::is_builtin_function(tok.text())
                {
                    self.hir.exprs[callee].kind =
                        ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(tok.text().to_string()));
                }
                let args = c
                    .arg_list()
                    .map(|al| al.args().map(|a| self.lower_expr(&a, env)).collect())
                    .unwrap_or_default();
                ExprKind::Call { callee, args }
            }
            Expr::Index(ix) => {
                let base = self.lower_opt_expr(ix.base(), range, env);
                let index = self.lower_opt_expr(ix.index(), range, env);
                ExprKind::Index { base, index }
            }
            Expr::Paren(p) => {
                if let Some(inner) = p.expr() {
                    return self.lower_expr(&inner, env);
                }
                ExprKind::Error
            }
            Expr::Binary(b) => {
                let lhs = self.lower_opt_expr(b.lhs(), range, env);
                let rhs = self.lower_opt_expr(b.rhs(), range, env);
                let op = b
                    .op_token()
                    .map(|t| t.text().to_string())
                    .unwrap_or_default();
                ExprKind::Binary { lhs, op, rhs }
            }
            Expr::Unary(u) => {
                let op = u
                    .op_token()
                    .map(|t| t.text().to_string())
                    .unwrap_or_default();
                let inner = self.lower_opt_expr(u.expr(), range, env);
                ExprKind::Unary { op, expr: inner }
            }
            Expr::Await(a) => {
                let inner = self.lower_opt_expr(a.expr(), range, env);
                ExprKind::Await(inner)
            }
            Expr::If(i) => {
                let cond = self.lower_opt_expr(i.cond(), range, env);
                let then_branch = self.lower_opt_expr(i.then_branch(), range, env);
                let else_branch = self.lower_opt_expr(i.else_branch(), range, env);
                ExprKind::If {
                    cond,
                    then_branch,
                    else_branch,
                }
            }
            Expr::Match(m) => {
                let scrutinee = self.lower_opt_expr(m.scrutinee(), range, env);
                let mut arms = Vec::new();
                for arm in m.arms() {
                    self.push_scope();
                    let arm_range = arm.syntax().text_range();
                    let pat = self.lower_opt_pat(arm.pattern(), arm_range);
                    let val = self.lower_opt_expr(arm.value(), arm_range, env);
                    self.pop_scope();
                    arms.push((pat, val));
                }
                ExprKind::Match { scrutinee, arms }
            }
            Expr::List(l) => {
                let elems = l.elements().map(|e| self.lower_expr(&e, env)).collect();
                ExprKind::List(elems)
            }
            Expr::Record(r) => {
                let mut entries = Vec::new();
                for entry in r.entries() {
                    let key = entry
                        .key_ident()
                        .map(|t| t.text().to_string())
                        .or_else(|| entry.key_string().map(|s| unquote_plain(&s)))
                        .unwrap_or_default();
                    if let Some(val) = entry.value() {
                        let vid = self.lower_expr(&val, env);
                        entries.push((key, vid));
                    }
                }
                ExprKind::Record(entries)
            }
        };
        self.hir.exprs.alloc(ExprHir { kind, range })
    }

    fn lower_field_expr(&mut self, f: &ast::FieldExpr, env: LowerEnv) -> ExprId {
        let range = f.syntax().text_range();
        let Some(base_ast) = f.base() else {
            return self.hir.exprs.alloc(ExprHir {
                kind: ExprKind::Error,
                range,
            });
        };
        let Some(field_tok) = f.field() else {
            let base = self.lower_expr(&base_ast, env);
            return self.hir.exprs.alloc(ExprHir {
                kind: ExprKind::Field {
                    base,
                    field: String::new(),
                },
                range,
            });
        };
        let field_name = field_tok.text();

        // Direct scope root access: `config.x`, `global.x`, `local.x`
        if let Expr::Scope(scope) = &base_ast
            && let Some(scope_tok) = scope.token()
        {
            match scope_tok.kind() {
                SyntaxKind::CONFIG_KW => {
                    if let Some(&slot) = self.configs.get(field_name) {
                        return self.hir.exprs.alloc(ExprHir {
                            kind: ExprKind::ConfigField(slot),
                            range,
                        });
                    }
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        field_tok.text_range(),
                        format!("unknown config field '{field_name}'"),
                    ));
                    return self.hir.exprs.alloc(ExprHir {
                        kind: ExprKind::Error,
                        range,
                    });
                }
                SyntaxKind::GLOBAL_KW => {
                    if let InitMode::GlobalInit(gslot) = env.init_mode {
                        let gname = self.hir.globals[gslot].name.clone();
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1104,
                            range,
                            format!(
                                "global initializer for '{gname}' may only reference literals and 'config.*', not 'global.{field_name}'"
                            ),
                        ));
                        return self.hir.exprs.alloc(ExprHir {
                            kind: ExprKind::Error,
                            range,
                        });
                    }
                    if let Some(&slot) = self.globals.get(field_name) {
                        return self.hir.exprs.alloc(ExprHir {
                            kind: ExprKind::GlobalField(slot),
                            range,
                        });
                    }
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        field_tok.text_range(),
                        format!("unknown global field '{field_name}'"),
                    ));
                    return self.hir.exprs.alloc(ExprHir {
                        kind: ExprKind::Error,
                        range,
                    });
                }
                SyntaxKind::LOCAL_KW => match env.owner {
                    WriterScope::App => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1101,
                            scope_tok.text_range(),
                            "'local' is not available in app scope",
                        ));
                        return self.hir.exprs.alloc(ExprHir {
                            kind: ExprKind::Error,
                            range,
                        });
                    }
                    WriterScope::Station(st_id) => {
                        if let Some(&slot) = self
                            .station_indices
                            .get(&st_id)
                            .and_then(|idx| idx.locals.get(field_name))
                        {
                            // R5 (E1105): local initializer may only reference earlier locals
                            if let InitMode::LocalInit {
                                slot: cur_slot,
                                ordinal: cur_ord,
                                ..
                            } = env.init_mode
                                && self.hir.locals[slot].ordinal >= cur_ord
                            {
                                let cur_name = self.hir.locals[cur_slot].name.clone();
                                self.diagnostics.push(
                                    Diagnostic::error(
                                        DiagnosticCode::E1105,
                                        range,
                                        format!(
                                            "local initializer for '{cur_name}' cannot reference 'local.{field_name}' declared at or after it"
                                        ),
                                    )
                                    .with_label(
                                        self.hir.locals[slot].range,
                                        format!("'local.{field_name}' declared here"),
                                    ),
                                );
                            }
                            return self.hir.exprs.alloc(ExprHir {
                                kind: ExprKind::LocalField(slot),
                                range,
                            });
                        }
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1001,
                            field_tok.text_range(),
                            format!(
                                "unknown local field '{field_name}' in station '{}'",
                                self.hir.stations[st_id].name
                            ),
                        ));
                        return self.hir.exprs.alloc(ExprHir {
                            kind: ExprKind::Error,
                            range,
                        });
                    }
                },
                _ => {}
            }
        }

        // R3 (E1103): `OtherStation.badge` or `OtherStation.local.x`
        if let Expr::Ident(ident) = &base_ast
            && let Some(tok) = ident.name()
            && !self.is_bound_lexically(tok.text())
            && self.stations.contains_key(tok.text())
        {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1103,
                range,
                format!(
                    "cross-station reference to station '{}' is forbidden; share data through a 'global' field",
                    tok.text()
                ),
            ));
            return self.hir.exprs.alloc(ExprHir {
                kind: ExprKind::Error,
                range,
            });
        }

        let base = self.lower_expr(&base_ast, env);
        // A widget or an event called `toast` has nothing to call, so `toast.success(…)` still means
        // the built-in.
        if field_name != "busy"
            && let Expr::Ident(id) = &base_ast
            && let Some(tok) = id.name()
            && matches!(
                self.hir.exprs[base].kind,
                ExprKind::Symbol(ResolvedSymbol::Widget(_) | ResolvedSymbol::EventLabel(..))
            )
            && self.registry.singleton(tok.text()).is_some()
        {
            self.hir.exprs[base].kind =
                ExprKind::Symbol(ResolvedSymbol::Singleton(tok.text().to_string()));
        }

        // Validate user enum variant names & API endpoint names when statically known
        match &self.hir.exprs[base].kind {
            ExprKind::Symbol(ResolvedSymbol::Enum(enum_id)) => {
                let enum_def = &self.hir.enums[*enum_id];
                if !enum_def.variants.iter().any(|(v, _, _)| v == field_name) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        field_tok.text_range(),
                        format!("unknown variant '{field_name}' on enum '{}'", enum_def.name),
                    ));
                }
            }
            ExprKind::Symbol(ResolvedSymbol::Api(api_id)) => {
                let api_id = *api_id;
                if !self
                    .api_endpoints
                    .contains_key(&(api_id, field_name.to_string()))
                {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E1001,
                        field_tok.text_range(),
                        format!(
                            "unknown endpoint '{field_name}' on api '{}'",
                            self.hir.apis[api_id].name
                        ),
                    ));
                }
            }
            _ => {}
        }

        self.hir.exprs.alloc(ExprHir {
            kind: ExprKind::Field {
                base,
                field: field_name.to_string(),
            },
            range,
        })
    }

    fn resolve_ident(&mut self, name: &str, range: TextRange, env: LowerEnv) -> ResolvedSymbol {
        // 1. Handler lexical scope (binders, let, for, match/is bindings)
        if self.is_bound_lexically(name) {
            return ResolvedSymbol::LocalBinding(name.to_string());
        }

        // 2. Row scope (`row` inside DataTable / LogView)
        if name == "row" {
            if env.in_row_scope {
                return ResolvedSymbol::Row;
            }
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1005,
                range,
                "'row' is only available inside DataTable/LogView row expressions",
            ));
            return ResolvedSymbol::Error;
        }

        // 3. Own station scope (behaviors, widgets, event labels)
        if let WriterScope::Station(st_id) = env.owner
            && let Some(idx) = self.station_indices.get(&st_id)
        {
            if let Some(&bhv_id) = idx.behaviors.get(name) {
                return ResolvedSymbol::StationBehavior(bhv_id);
            }
            if let Some(&wid) = idx.widgets.get(name) {
                return ResolvedSymbol::Widget(wid);
            }
            if let Some(&hid) = idx.labels.get(name) {
                return ResolvedSymbol::EventLabel(env.owner, hid);
            }
        }

        // 4. App scope (enums, apis, app behaviors, app event labels, singletons, builtins)
        if let Some(&eid) = self.enums.get(name) {
            return ResolvedSymbol::Enum(eid);
        }
        if let Some(&aid) = self.apis.get(name) {
            return ResolvedSymbol::Api(aid);
        }
        if let Some(&bid) = self.app_behaviors.get(name) {
            return ResolvedSymbol::AppBehavior(bid);
        }
        if let Some(&hid) = self.app_labels.get(name) {
            return ResolvedSymbol::EventLabel(WriterScope::App, hid);
        }
        if self.registry.singleton(name).is_some() {
            return ResolvedSymbol::Singleton(name.to_string());
        }
        if builtins::is_builtin_enum(name) {
            return ResolvedSymbol::BuiltinEnum(name.to_string());
        }
        if builtins::is_builtin_constructor(name) {
            return ResolvedSymbol::BuiltinConstructor(name.to_string());
        }
        if builtins::is_builtin_function(name) {
            return ResolvedSymbol::BuiltinFunction(name.to_string());
        }

        // 5. R3 (E1103): referencing a station name as an expression
        if self.stations.contains_key(name) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E1103,
                range,
                format!(
                    "cross-station reference to station '{name}' is forbidden; share data through a 'global' field"
                ),
            ));
            return ResolvedSymbol::Error;
        }

        // 6. R2 (E1102): name belongs to another station's private namespace
        match env.owner {
            WriterScope::Station(st_id) => {
                if self.report_if_other_station_symbol(name, st_id, range) {
                    return ResolvedSymbol::Error;
                }
            }
            WriterScope::App => {
                if let Some(owners) = self.station_symbol_owners.get(name)
                    && let Some(&(other_st, kind_label, decl_range)) = owners.first()
                {
                    let other_name = self.hir.stations[other_st].name.clone();
                    self.diagnostics.push(
                        Diagnostic::error(
                            DiagnosticCode::E1102,
                            range,
                            format!(
                                "{kind_label} '{name}' belongs to station '{other_name}'; share data through a 'global' field"
                            ),
                        )
                        .with_label(decl_range, format!("declared here in station '{other_name}'")),
                    );
                    return ResolvedSymbol::Error;
                }
            }
        }

        // 7. Generic unresolved identifier
        self.diagnostics.push(Diagnostic::error(
            DiagnosticCode::E1001,
            range,
            format!("unresolved identifier '{name}'"),
        ));
        ResolvedSymbol::Error
    }

    fn lower_pattern(&mut self, pat: &Pattern) -> PatId {
        let range = pat.syntax().text_range();
        let kind = match pat {
            Pattern::Wildcard(_) => PatKind::Wildcard,
            Pattern::Literal(l) => {
                let raw = l.syntax().text().to_string();
                // Text compares by what it says, so `\"` and `{{` read as in any other string.
                PatKind::Literal(
                    match raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
                        Some(inner) => format!("\"{}\"", unescape_string_segment(inner)),
                        None => raw,
                    },
                )
            }
            Pattern::Range(r) => PatKind::Range {
                start: r
                    .start_token()
                    .map(|t| t.text().to_string())
                    .unwrap_or_default(),
                end: r
                    .end_token()
                    .map(|t| t.text().to_string())
                    .unwrap_or_default(),
                inclusive: r.is_inclusive(),
            },
            Pattern::Or(o) => {
                let sub = o.pats().map(|p| self.lower_pattern(&p)).collect();
                PatKind::Or(sub)
            }
            Pattern::Variant(v) => {
                let segs: Vec<(String, TextRange)> = v
                    .path()
                    .map(|p| {
                        p.segments()
                            .into_iter()
                            .map(|t| (t.text().to_string(), t.text_range()))
                            .collect()
                    })
                    .unwrap_or_default();

                if let Some((head, head_range)) = segs.first() {
                    if segs.len() == 1 {
                        if !builtins::is_builtin_constructor(head) {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E1001,
                                *head_range,
                                format!("unknown pattern constructor '{head}'"),
                            ));
                        }
                    } else if self.stations.contains_key(head) {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1103,
                            range,
                            format!(
                                "cross-station reference to station '{head}' is forbidden; share data through a 'global' field"
                            ),
                        ));
                    } else if let Some(&eid) = self.enums.get(head) {
                        let var_name = &segs[1].0;
                        let enum_def = &self.hir.enums[eid];
                        if !enum_def.variants.iter().any(|(vn, _, _)| vn == var_name) {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E1001,
                                segs[1].1,
                                format!("unknown variant '{var_name}' on enum '{}'", enum_def.name),
                            ));
                        }
                    } else if !builtins::is_builtin_enum(head) {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E1001,
                            *head_range,
                            format!("unknown enum '{head}' in pattern"),
                        ));
                    }
                }

                let args = v
                    .arg_list()
                    .map(|al| al.args().map(|a| self.lower_pattern(&a)).collect())
                    .unwrap_or_default();
                PatKind::Variant {
                    path: segs.into_iter().map(|(s, _)| s).collect(),
                    args,
                }
            }
            Pattern::Ident(id) => {
                let name = id.name().map(|t| t.text().to_string()).unwrap_or_default();
                if builtins::is_builtin_unit_variant(&name) {
                    PatKind::BuiltinUnitVariant(name)
                } else {
                    if !name.is_empty() {
                        self.bind_local(name.clone());
                    }
                    PatKind::Bind(name)
                }
            }
        };
        self.hir.pats.alloc(PatHir { kind, range })
    }

    // ---- Isolation & write-guard helpers ----

    fn report_if_other_station_symbol(
        &mut self,
        name: &str,
        current_station: StationId,
        use_range: TextRange,
    ) -> bool {
        if let Some(owners) = self.station_symbol_owners.get(name)
            && let Some(&(other_st, kind_label, decl_range)) =
                owners.iter().find(|(st, _, _)| *st != current_station)
        {
            let other_name = self.hir.stations[other_st].name.clone();
            self.diagnostics.push(
                Diagnostic::error(
                    DiagnosticCode::E1102,
                    use_range,
                    format!(
                        "{kind_label} '{name}' belongs to station '{other_name}'; share data through a 'global' field"
                    ),
                )
                .with_label(decl_range, format!("declared here in station '{other_name}'")),
            );
            return true;
        }
        false
    }

    fn extract_root_global_slot(&self, mut expr_id: ExprId) -> Option<GlobalSlot> {
        loop {
            match &self.hir.exprs[expr_id].kind {
                ExprKind::GlobalField(slot) => return Some(*slot),
                ExprKind::Field { base, .. } => expr_id = *base,
                _ => return None,
            }
        }
    }

    fn check_global_write(
        &mut self,
        slot: GlobalSlot,
        owner: WriterScope,
        site: WriteSite,
        range: TextRange,
    ) {
        let global = &self.hir.globals[slot];
        let Some(allowed) = &global.writable_by else {
            return;
        };
        if allowed.contains(&owner) {
            return;
        }
        let gname = global.name.clone();
        let decl_range = global.range;
        let allowed_list = allowed
            .iter()
            .map(|s| self.hir.scope_display(*s))
            .collect::<Vec<_>>()
            .join(", ");
        let owner_desc = match owner {
            WriterScope::App => "'@app'".to_string(),
            WriterScope::Station(st_id) => format!("station '{}'", self.hir.stations[st_id].name),
        };

        let diag = match site {
            WriteSite::Mutation => Diagnostic::error(
                DiagnosticCode::E1201,
                range,
                format!("'global.{gname}' is writable only by [{allowed_list}]; this write is in {owner_desc}"),
            ),
            WriteSite::TwoWayBind => Diagnostic::error(
                DiagnosticCode::E1202,
                range,
                format!("two-way bind to 'global.{gname}' is not allowed in {owner_desc}; writable only by [{allowed_list}]"),
            ),
        }
        .with_label(decl_range, format!("'global.{gname}' declared here"));

        self.diagnostics.push(diag);
    }

    // ---- Lexical scope stack ----

    fn push_scope(&mut self) {
        self.lexical_scopes.push(Vec::new());
    }

    fn pop_scope(&mut self) {
        self.lexical_scopes.pop();
    }

    fn bind_local(&mut self, name: String) {
        if let Some(top) = self.lexical_scopes.last_mut() {
            top.push(name);
        }
    }

    fn is_bound_lexically(&self, name: &str) -> bool {
        self.lexical_scopes
            .iter()
            .rev()
            .any(|scope| scope.iter().any(|n| n == name))
    }
}

struct StationWork {
    station_id: StationId,
    title_expr: Option<Expr>,
    locals: Vec<(LocalSlot, usize, ast::StateField)>,
    behaviors: Vec<(BehaviorId, ast::BehaviorInst)>,
    root_widget_asts: Vec<(WidgetId, ast::Widget)>,
    handlers: Vec<(HandlerId, ast::Event)>,
}

fn unquote_template(s: &ast::StringLit) -> String {
    let raw = s.syntax().text().to_string();
    raw.strip_prefix('"')
        .and_then(|r| r.strip_suffix('"'))
        .unwrap_or(&raw)
        .to_string()
}

/// One translation; `None` while its line is not complete.
fn text_def(e: &ast::TextEntry) -> Option<TextDef> {
    let text = e.text()?;
    let translation = e.translation()?;
    let mut values = 0;
    let mut wrong_value = None;
    let mut wrong = |at: TextRange| {
        wrong_value.get_or_insert(at);
    };
    for part in text.parts() {
        if let ast::StringPart::Interp(i) = part {
            values += 1;
            // The values of a text are numbered in its own order.
            if i.number() != Some(values) {
                wrong(i.syntax().text_range());
            }
        }
    }
    let mut parts = Vec::new();
    for part in translation.parts() {
        match part {
            ast::StringPart::Text(t) => {
                let text = unescape_string_segment(t.text());
                if !text.is_empty() {
                    parts.push(TextPart::Lit(text));
                }
            }
            ast::StringPart::Interp(i) => match i.number() {
                Some(n) if n <= values => parts.push(TextPart::Value(n)),
                _ => wrong(i.syntax().text_range()),
            },
        }
    }
    Some(TextDef {
        key: text.text_key(),
        text: unquote_plain(&text),
        values,
        parts,
        wrong_value,
        range: e.syntax().text_range(),
    })
}

fn unquote_plain(s: &ast::StringLit) -> String {
    let mut out = String::new();
    for part in s.parts() {
        if let ast::StringPart::Text(tok) = part {
            out.push_str(&unescape_string_segment(tok.text()));
        }
    }
    out
}

fn unescape_string_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some('"') => out.push('"'),
                Some('\\') => out.push('\\'),
                Some('u') if chars.peek() == Some(&'{') => {
                    chars.next();
                    let mut hex = String::new();
                    while let Some(&hc) = chars.peek() {
                        chars.next();
                        if hc == '}' {
                            break;
                        }
                        hex.push(hc);
                    }
                    if let Ok(code) = u32::from_str_radix(&hex, 16)
                        && let Some(ch) = char::from_u32(code)
                    {
                        out.push(ch);
                    }
                }
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            },
            '{' if chars.peek() == Some(&'{') => {
                chars.next();
                out.push('{');
            }
            '}' if chars.peek() == Some(&'}') => {
                chars.next();
                out.push('}');
            }
            other => out.push(other),
        }
    }
    out
}

fn names_of<V>(m: &HashMap<String, V>) -> Vec<String> {
    m.keys().cloned().collect()
}
