//! HIR + [`TypeTable`] → versioned [`IrApp`] lowering (RFC-001 §7.1).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt;

use gembarq_behaviors::DescriptorRegistry;
use gembarq_sema::hir::*;
use gembarq_sema::{SemaResult, Ty, TypeTable};
use gembarq_syntax::TextRange;

use crate::IR_VERSION;
use crate::schema::*;

/// Host capability for requests that only an Instancer from A-64 on sends rightly: server names of
/// parameters, lists after `?`, and leaving out empty fields.
const REST_CAPABILITY: &str = "rest";

/// Host capability for apps in several languages: an older Instancer would show only the first (A-68).
const LANGUAGES_CAPABILITY: &str = "languages";
/// Widget actions, locked values and answers that say no (A-82).
const BLOCKS_CAPABILITY: &str = "blocks";

/// Error returned when HIR cannot be lowered to IR.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LowerError {
    /// Semantic analysis produced one or more error diagnostics.
    HasSemanticErrors(usize),
    /// Application header is missing a valid `start` station.
    MissingStartStation,
    /// Unexpected internal invariant violation during lowering.
    Internal(String),
}

impl fmt::Display for LowerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HasSemanticErrors(n) => {
                write!(f, "cannot lower to IR: {n} semantic error(s) present")
            }
            Self::MissingStartStation => write!(f, "cannot lower to IR: missing start station"),
            Self::Internal(msg) => write!(f, "internal IR lowering error: {msg}"),
        }
    }
}

impl std::error::Error for LowerError {}

/// Lowers a type-checked [`SemaResult`] into a deterministic [`IrApp`].
pub fn lower(
    sema: &SemaResult,
    source_file: &str,
    registry: &'static DescriptorRegistry,
) -> Result<IrApp, LowerError> {
    let err_count = sema.error_count();
    if err_count > 0 {
        return Err(LowerError::HasSemanticErrors(err_count));
    }
    let Some(start_station_id) = sema.hir.start_station else {
        return Err(LowerError::MissingStartStation);
    };

    let mut ctx = LowerCtx::new(&sema.hir, &sema.types, registry);
    ctx.build_index_maps();

    let languages = ctx.lower_languages();
    let config = ctx.lower_configs();
    let types = ctx.lower_types();
    let enums = ctx.lower_enums();
    let globals = ctx.lower_globals();
    let apis = ctx.lower_apis();
    let app_scope = ctx.lower_app_scope();
    let stations = ctx.lower_stations();

    let requires = IrRequires {
        behaviors: ctx.req_behaviors.into_iter().collect(),
        host_capabilities: ctx.req_caps.into_iter().collect(),
    };

    Ok(IrApp {
        ir_version: IR_VERSION,
        app: IrAppMeta {
            name: sema.hir.name.clone(),
            version: sema.hir.version.clone(),
            lang: sema.hir.lang,
            theme: sema.hir.theme.clone(),
            color: sema.hir.color.clone(),
            corners: sema.hir.corners.clone(),
            window: sema.hir.window.clone(),
            language: sema.hir.language.clone(),
            start_station: start_station_id.into_raw(),
        },
        requires,
        languages,
        config,
        types,
        enums,
        globals,
        apis,
        app_scope,
        stations,
        source_map: IrSourceMap {
            file: normalize_source_file(source_file),
        },
    })
}

fn normalize_source_file(path: &str) -> String {
    path.replace('\\', "/")
}

struct LowerCtx<'a> {
    hir: &'a HirApp,
    types: &'a TypeTable,
    registry: &'static DescriptorRegistry,

    station_local_idx: HashMap<LocalSlot, u32>,
    app_behavior_idx: HashMap<BehaviorId, u32>,
    station_behavior_idx: HashMap<BehaviorId, u32>,
    station_widget_idx: HashMap<WidgetId, u32>,
    app_handler_idx: HashMap<HandlerId, u32>,
    station_handler_idx: HashMap<HandlerId, u32>,
    endpoint_coords: HashMap<EndpointId, (u32, u32)>,
    enum_by_name: HashMap<String, u32>,

    /// Keys of the texts with values that have a translation.
    translated: BTreeSet<String>,

    req_behaviors: BTreeSet<String>,
    req_caps: BTreeSet<String>,
}

impl<'a> LowerCtx<'a> {
    fn new(hir: &'a HirApp, types: &'a TypeTable, registry: &'static DescriptorRegistry) -> Self {
        Self {
            hir,
            types,
            registry,
            station_local_idx: HashMap::new(),
            app_behavior_idx: HashMap::new(),
            station_behavior_idx: HashMap::new(),
            station_widget_idx: HashMap::new(),
            app_handler_idx: HashMap::new(),
            station_handler_idx: HashMap::new(),
            endpoint_coords: HashMap::new(),
            enum_by_name: HashMap::new(),
            translated: BTreeSet::new(),
            req_behaviors: BTreeSet::new(),
            req_caps: BTreeSet::new(),
        }
    }

    fn build_index_maps(&mut self) {
        for (eid, edef) in self.hir.enums.iter() {
            self.enum_by_name.insert(edef.name.clone(), eid.into_raw());
        }
        for (aid, api) in self.hir.apis.iter() {
            for (local_idx, &ep_id) in api.endpoints.iter().enumerate() {
                self.endpoint_coords
                    .insert(ep_id, (aid.into_raw(), local_idx as u32));
            }
        }
        for (idx, (bid, _)) in self.hir.app_behaviors.iter().enumerate() {
            self.app_behavior_idx.insert(bid, idx as u32);
        }
        for (idx, (hid, _)) in self.hir.app_handlers.iter().enumerate() {
            self.app_handler_idx.insert(hid, idx as u32);
        }
        for (_, st) in self.hir.stations.iter() {
            for (idx, &slot) in st.locals.iter().enumerate() {
                self.station_local_idx.insert(slot, idx as u32);
            }
            for (idx, &bid) in st.behaviors.iter().enumerate() {
                self.station_behavior_idx.insert(bid, idx as u32);
            }
            let mut next_widget: u32 = 0;
            for &root in &st.root_widgets {
                self.assign_widget_ids(root, &mut next_widget);
            }
            for (idx, &hid) in st.handlers.iter().enumerate() {
                self.station_handler_idx.insert(hid, idx as u32);
            }
        }
    }

    fn assign_widget_ids(&mut self, wid: WidgetId, next_id: &mut u32) {
        let id = *next_id;
        *next_id += 1;
        self.station_widget_idx.insert(wid, id);
        for &child in &self.hir.widgets[wid].children {
            self.assign_widget_ids(child, next_id);
        }
    }

    fn record_behavior_requirement(&mut self, kind: &str) {
        if let Some(desc) = self.registry.behavior(kind) {
            self.req_behaviors
                .insert(format!("{}@{}", desc.kind, desc.version));
            for cap in &desc.host_capabilities {
                self.req_caps.insert(cap.clone());
            }
        }
    }

    /// Capabilities that only some parts of a behavior ask for (A-76).
    fn record_part(&mut self, needs: Option<&String>) {
        if let Some(cap) = needs {
            self.req_caps.insert(cap.clone());
        }
    }

    fn record_action(&mut self, kind: &str, action: &str, args: usize) {
        if let Some(a) = self
            .registry
            .behavior(kind)
            .and_then(|d| d.actions.get(action))
        {
            self.record_part(a.needs.as_ref());
            for arg in a.args.iter().take(args) {
                self.record_part(arg.needs.as_ref());
            }
        }
    }

    fn record_expression(&mut self, kind: &str, prop: &str) {
        if let Some(e) = self
            .registry
            .behavior(kind)
            .and_then(|d| d.expressions.get(prop))
        {
            self.record_part(e.needs.as_ref());
        }
    }

    fn record_event(&mut self, kind: &str, event: &str) {
        if let Some(t) = self
            .registry
            .behavior(kind)
            .and_then(|d| d.triggers.get(event))
        {
            self.record_part(t.needs.as_ref());
        }
    }

    fn record_singleton_requirement(&mut self, singleton: &str) {
        if let Some(desc) = self.registry.singleton(singleton) {
            self.req_behaviors
                .insert(format!("{}@{}", desc.kind, desc.version));
            for cap in &desc.host_capabilities {
                self.req_caps.insert(cap.clone());
            }
        }
    }

    fn lower_languages(&mut self) -> Vec<IrLanguage> {
        if !self.hir.languages.is_empty() {
            self.req_caps.insert(LANGUAGES_CAPABILITY.into());
        }
        let mut out = Vec::new();
        for l in &self.hir.languages {
            let mut texts = BTreeMap::new();
            let mut templates = BTreeMap::new();
            // One without a translation yet is shown as the app has it.
            for t in l.texts.iter().filter(|t| !t.is_empty()) {
                if t.values > 0 {
                    let parts = t.parts.iter().map(|p| match p {
                        TextPart::Lit(text) => IrTextPart::Lit { text: text.clone() },
                        TextPart::Value(n) => IrTextPart::Value {
                            index: *n as u32 - 1,
                        },
                    });
                    self.translated.insert(t.key.clone());
                    templates.insert(t.key.clone(), parts.collect());
                } else if let [TextPart::Lit(text)] = t.parts.as_slice() {
                    texts.insert(t.text.clone(), text.clone());
                }
            }
            out.push(IrLanguage {
                code: l.code.clone(),
                texts,
                templates,
            });
        }
        out
    }

    fn lower_configs(&mut self) -> Vec<IrConfigField> {
        self.hir
            .configs
            .iter()
            .enumerate()
            .map(|(idx, (_, cfg))| IrConfigField {
                slot: idx as u32,
                key: cfg.name.clone(),
                ty: self.lower_type_ref(&cfg.ty),
                default: cfg.default_expr.map(|eid| self.lower_expr(eid)),
            })
            .collect()
    }

    fn lower_types(&mut self) -> Vec<IrTypeDecl> {
        self.hir
            .types
            .iter()
            .map(|(tid, tdef)| IrTypeDecl {
                id: tid.into_raw(),
                name: tdef.name.clone(),
                ty: self.lower_type_ref(&tdef.ty),
            })
            .collect()
    }

    fn lower_enums(&mut self) -> Vec<IrEnumDecl> {
        self.hir
            .enums
            .iter()
            .map(|(eid, edef)| IrEnumDecl {
                id: eid.into_raw(),
                name: edef.name.clone(),
                variants: edef
                    .variants
                    .iter()
                    .map(|(name, wire, _)| IrEnumVariant {
                        name: name.clone(),
                        wire: wire.clone().unwrap_or_else(|| name.clone()),
                    })
                    .collect(),
            })
            .collect()
    }

    fn lower_globals(&mut self) -> Vec<IrGlobalSlot> {
        self.hir
            .globals
            .iter()
            .map(|(slot, gdef)| IrGlobalSlot {
                slot: slot.into_raw(),
                name: gdef.name.clone(),
                ty: self.lower_type_ref(&gdef.ty),
                init: gdef
                    .init
                    .map(|eid| self.lower_expr(eid))
                    .unwrap_or(IrExpr::Null),
                writable_by: gdef
                    .writable_by
                    .as_ref()
                    .map(|scopes| scopes.iter().map(|s| lower_scope_ref(*s)).collect()),
            })
            .collect()
    }

    fn lower_apis(&mut self) -> Vec<IrApi> {
        if !self.hir.apis.is_empty() {
            self.record_behavior_requirement("HttpClient");
        }
        let mut out = Vec::with_capacity(self.hir.apis.len());
        for (aid, api) in self.hir.apis.iter() {
            let mut base_url = IrBaseUrl::Literal {
                value: String::new(),
            };
            let mut auth = IrAuth::None;
            let mut timeout_ms: u64 = 10_000;
            let mut retry: Option<IrRetry> = None;
            let mut headers: BTreeMap<String, IrExpr> = BTreeMap::new();
            let mut max_response_bytes: Option<u64> = None;
            let mut json_case: Option<String> = None;
            let mut omit_none = false;

            for (key, eid, _) in &api.settings {
                match key.as_str() {
                    "base_url" => {
                        base_url = match &self.hir.exprs[*eid].kind {
                            ExprKind::ConfigField(slot) => IrBaseUrl::Config {
                                slot: slot.into_raw(),
                                key: self.hir.configs[*slot].name.clone(),
                            },
                            ExprKind::StringLit { raw, .. } => {
                                IrBaseUrl::Literal { value: raw.clone() }
                            }
                            _ => IrBaseUrl::Literal {
                                value: String::new(),
                            },
                        };
                    }
                    "auth" => {
                        auth = self.lower_auth_expr(*eid);
                    }
                    "timeout" => {
                        if let Some(ms) = self.eval_duration_ms(*eid) {
                            timeout_ms = ms;
                        }
                    }
                    "retry" => {
                        retry = self.lower_retry_expr(*eid);
                    }
                    "headers" => {
                        if let ExprKind::Record(entries) = &self.hir.exprs[*eid].kind {
                            for (hk, hv) in entries {
                                headers.insert(hk.clone(), self.lower_expr(*hv));
                            }
                        }
                    }
                    "max_response" => {
                        if let ExprKind::Literal(lit) = &self.hir.exprs[*eid].kind
                            && let Some(n) = parse_int_literal(lit)
                            && n >= 0
                        {
                            max_response_bytes = Some(n as u64);
                        }
                    }
                    "omit_none" => omit_none = self.is_true(*eid),
                    "json_case" => {
                        if let ExprKind::StringLit { raw, .. } = &self.hir.exprs[*eid].kind {
                            json_case = Some(raw.clone());
                        }
                    }
                    _ => {}
                }
            }

            let mut endpoints = Vec::with_capacity(api.endpoints.len());
            for (local_id, &ep_id) in api.endpoints.iter().enumerate() {
                endpoints.push(self.lower_endpoint(ep_id, local_id as u32, omit_none));
            }

            out.push(IrApi {
                id: aid.into_raw(),
                name: api.name.clone(),
                base_url,
                auth,
                timeout_ms,
                retry,
                headers,
                max_response_bytes,
                json_case,
                endpoints,
            });
        }
        out
    }

    fn lower_auth_expr(&mut self, eid: ExprId) -> IrAuth {
        match &self.hir.exprs[eid].kind {
            ExprKind::Literal(s) if s == "none" => IrAuth::None,
            ExprKind::Call { callee, args } => {
                if let ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(fname)) =
                    &self.hir.exprs[*callee].kind
                {
                    match fname.as_str() {
                        "profile" => {
                            if let Some(&arg0) = args.first()
                                && let ExprKind::StringLit { raw, .. } = &self.hir.exprs[arg0].kind
                            {
                                return IrAuth::Profile { name: raw.clone() };
                            }
                        }
                        "bearer" => {
                            if let Some(&arg0) = args.first() {
                                return IrAuth::Bearer {
                                    expr: self.lower_expr(arg0),
                                };
                            }
                        }
                        _ => {}
                    }
                }
                IrAuth::None
            }
            _ => IrAuth::None,
        }
    }

    fn lower_retry_expr(&self, eid: ExprId) -> Option<IrRetry> {
        let ExprKind::Record(fields) = &self.hir.exprs[eid].kind else {
            return None;
        };
        let mut max = 0u32;
        let mut backoff_ms = 250u64;
        for (k, v) in fields {
            match k.as_str() {
                "max" => {
                    if let ExprKind::Literal(lit) = &self.hir.exprs[*v].kind
                        && let Some(n) = parse_int_literal(lit)
                        && n >= 0
                    {
                        max = n as u32;
                    }
                }
                "backoff" => {
                    if let Some(ms) = self.eval_duration_ms(*v) {
                        backoff_ms = ms;
                    }
                }
                _ => {}
            }
        }
        Some(IrRetry { max, backoff_ms })
    }

    fn is_true(&self, eid: ExprId) -> bool {
        matches!(&self.hir.exprs[eid].kind, ExprKind::Literal(lit) if lit == "true")
    }

    fn lower_endpoint(
        &mut self,
        ep_id: EndpointId,
        local_id: u32,
        api_omits_none: bool,
    ) -> IrEndpoint {
        let ep = &self.hir.endpoints[ep_id];
        let path_segments = parse_path_segments(&ep.path);
        let placeholder_names: BTreeSet<String> = path_segments
            .iter()
            .filter_map(|seg| match seg {
                IrPathSegment::Param { name } => Some(name.clone()),
                IrPathSegment::Lit { .. } => None,
            })
            .collect();

        let body_mode = ep.body_mode.clone().or_else(|| {
            if matches!(ep.method.as_str(), "POST" | "PUT" | "PATCH") {
                Some("json".to_string())
            } else {
                None
            }
        });
        let is_multipart = body_mode.as_deref() == Some("multipart");
        let supports_body = matches!(ep.method.as_str(), "POST" | "PUT" | "PATCH");

        let mut timeout_ms = None;
        let mut retry = None;
        let mut omit_none = api_omits_none;
        let mut ok_when = None;
        for (k, v, _) in &ep.settings {
            match k.as_str() {
                "timeout" => timeout_ms = self.eval_duration_ms(*v),
                "retry" => retry = self.lower_retry_expr(*v),
                "omit_none" => omit_none = self.is_true(*v),
                "ok_when" => ok_when = self.lower_ok_when(*v),
                _ => {}
            }
        }
        if ok_when.is_some() {
            self.req_caps.insert(BLOCKS_CAPABILITY.to_string());
        }

        let mut params = Vec::with_capacity(ep.params.len());
        let mut wires = ep.param_wires.iter();
        for (explicit_kind, pname, pty, _) in &ep.params {
            let wire = wires.next().cloned().flatten().filter(|w| w != pname);
            let kind = match explicit_kind.as_deref() {
                Some("path") => IrParamKind::Path,
                Some("query") => IrParamKind::Query,
                Some("header") => IrParamKind::Header,
                Some("body") => IrParamKind::Body,
                Some("part") => IrParamKind::Part,
                _ => {
                    if placeholder_names.contains(pname) {
                        IrParamKind::Path
                    } else if is_multipart {
                        IrParamKind::Part
                    } else if supports_body {
                        IrParamKind::Body
                    } else {
                        IrParamKind::Query
                    }
                }
            };
            let ty = self.lower_type_ref(pty);
            // An Instancer from before A-64 would send these wrongly, so it must refuse the app.
            let list = kind == IrParamKind::Query && is_list(&ty);
            if wire.is_some() || list {
                self.req_caps.insert(REST_CAPABILITY.to_string());
            }
            params.push(IrEndpointParam {
                name: pname.clone(),
                kind,
                wire,
                ty,
            });
        }
        if omit_none {
            self.req_caps.insert(REST_CAPABILITY.to_string());
        }

        let idempotent = self
            .types
            .endpoint_idempotent
            .get(ep_id.into_raw() as usize)
            .copied()
            .unwrap_or(matches!(
                ep.method.as_str(),
                "GET" | "PUT" | "DELETE" | "SSE"
            ));

        IrEndpoint {
            id: local_id,
            name: ep.name.clone(),
            method: ep.method.clone(),
            path: path_segments,
            body_mode,
            idempotent,
            timeout_ms,
            retry,
            omit_none,
            ok_when,
            params,
            response: self.lower_type_ref(&ep.response_ty),
        }
    }

    fn lower_ok_when(&self, e: ExprId) -> Option<IrOkWhen> {
        let ExprKind::Record(fields) = &self.hir.exprs[e].kind else {
            return None;
        };
        let text = |name: &str| {
            let (_, v) = fields.iter().find(|(n, _)| n == name)?;
            match &self.hir.exprs[*v].kind {
                ExprKind::StringLit { raw, .. } => Some(raw.clone()),
                _ => None,
            }
        };
        Some(IrOkWhen {
            field: text("field")?,
            text: text("text")?,
        })
    }

    fn lower_app_scope(&mut self) -> IrAppScope {
        let behaviors = self
            .hir
            .app_behaviors
            .iter()
            .enumerate()
            .map(|(idx, (_, bdef))| self.lower_behavior(idx as u32, bdef))
            .collect();
        let handlers = self
            .hir
            .app_handlers
            .iter()
            .enumerate()
            .map(|(idx, (_, hdef))| self.lower_handler(idx as u32, hdef))
            .collect();
        IrAppScope {
            behaviors,
            handlers,
        }
    }

    fn lower_stations(&mut self) -> Vec<IrStation> {
        let mut out = Vec::with_capacity(self.hir.stations.len());
        for (sid, st) in self.hir.stations.iter() {
            let title = st.title.map(|eid| self.lower_expr(eid));
            let locals = st
                .locals
                .iter()
                .enumerate()
                .map(|(idx, &slot)| {
                    let ldef = &self.hir.locals[slot];
                    IrLocalSlot {
                        slot: idx as u32,
                        name: ldef.name.clone(),
                        ty: self.lower_type_ref(&ldef.ty),
                        init: ldef
                            .init
                            .map(|eid| self.lower_expr(eid))
                            .unwrap_or(IrExpr::Null),
                    }
                })
                .collect();
            let behaviors = st
                .behaviors
                .iter()
                .enumerate()
                .map(|(idx, &bid)| {
                    self.lower_behavior(idx as u32, &self.hir.station_behaviors[bid])
                })
                .collect();
            let layout = st
                .root_widgets
                .iter()
                .map(|&wid| self.lower_widget(wid))
                .collect();
            let handlers = st
                .handlers
                .iter()
                .enumerate()
                .map(|(idx, &hid)| self.lower_handler(idx as u32, &self.hir.station_handlers[hid]))
                .collect();
            out.push(IrStation {
                id: sid.into_raw(),
                name: st.name.clone(),
                title,
                locals,
                behaviors,
                layout,
                handlers,
            });
        }
        out
    }

    fn lower_behavior(&mut self, id: u32, bdef: &BehaviorDef) -> IrBehavior {
        self.record_behavior_requirement(&bdef.kind);
        let mut props = BTreeMap::new();
        let mut binds = BTreeMap::new();
        for (k, eid, _) in &bdef.props {
            let prop = self
                .registry
                .behavior(&bdef.kind)
                .and_then(|d| d.props.get(k));
            self.record_part(prop.and_then(|p| p.needs.as_ref()));
            let writes = prop.is_some_and(|p| p.writes);
            if writes && let Some(place) = self.expr_to_place(*eid) {
                binds.insert(k.clone(), place);
            } else {
                props.insert(k.clone(), self.lower_expr(*eid));
            }
        }
        IrBehavior {
            id,
            kind: bdef.kind.clone(),
            name: bdef.name.clone(),
            props,
            binds,
            src: span(bdef.range),
        }
    }

    fn lower_widget(&mut self, wid: WidgetId) -> IrWidget {
        let wdef = &self.hir.widgets[wid];
        let id = self.station_widget_idx[&wid];
        if let Some(desc) = self.registry.widget(&wdef.kind) {
            self.req_caps.extend(desc.host_capabilities.iter().cloned());
        }
        let mut props = BTreeMap::new();
        let mut binds = BTreeMap::new();
        for (k, eid, _) in &wdef.args {
            let prop = self.registry.widget_prop(&wdef.kind, k);
            self.record_part(prop.and_then(|p| p.needs.as_ref()));
            let is_write_bind = prop.is_some_and(|p| p.writes);
            if is_write_bind && let Some(place) = self.expr_to_place(*eid) {
                binds.insert(k.clone(), place);
            } else {
                props.insert(k.clone(), self.lower_expr(*eid));
            }
        }
        let children = wdef
            .children
            .iter()
            .map(|&cid| self.lower_widget(cid))
            .collect();
        IrWidget {
            id,
            kind: wdef.kind.clone(),
            name: wdef.id.clone(),
            props,
            binds,
            children,
            src: span(wdef.range),
        }
    }

    fn expr_to_place(&self, eid: ExprId) -> Option<IrPlace> {
        let mut fields = Vec::new();
        let mut cur = eid;
        loop {
            match &self.hir.exprs[cur].kind {
                ExprKind::GlobalField(slot) => {
                    fields.reverse();
                    return Some(IrPlace::Global {
                        slot: slot.into_raw(),
                        fields,
                    });
                }
                ExprKind::LocalField(slot) => {
                    fields.reverse();
                    return Some(IrPlace::Local {
                        slot: self.station_local_idx[slot],
                        fields,
                    });
                }
                ExprKind::Field { base, field } => {
                    fields.push(field.clone());
                    cur = *base;
                }
                _ => return None,
            }
        }
    }

    fn lower_handler(&mut self, id: u32, hdef: &HandlerDef) -> IrHandler {
        let trigger = match &hdef.trigger {
            TriggerTarget::AppLifecycle(ev) => IrTrigger::AppLifecycle { event: ev.clone() },
            TriggerTarget::StationLifecycle(ev) => {
                IrTrigger::StationLifecycle { event: ev.clone() }
            }
            TriggerTarget::Change(place) => IrTrigger::Change {
                place: self.lower_place(place),
            },
            TriggerTarget::AppBehavior { behavior, event } => {
                self.record_event(&self.hir.app_behaviors[*behavior].kind, event);
                IrTrigger::AppBehavior {
                    behavior: self.app_behavior_idx[behavior],
                    event: event.clone(),
                }
            }
            TriggerTarget::StationBehavior { behavior, event } => {
                self.record_event(&self.hir.station_behaviors[*behavior].kind, event);
                IrTrigger::StationBehavior {
                    behavior: self.station_behavior_idx[behavior],
                    event: event.clone(),
                }
            }
            TriggerTarget::Widget { widget, event } => IrTrigger::Widget {
                widget: self.station_widget_idx[widget],
                event: event.clone(),
            },
            TriggerTarget::Error => IrTrigger::AppLifecycle {
                event: "error".to_string(),
            },
        };

        let policy = self.lower_policy(hdef);
        let guard = hdef
            .guards
            .iter()
            .map(|c| self.lower_condition(c))
            .collect();
        let body = hdef.body.iter().map(|&sid| self.lower_stmt(sid)).collect();

        IrHandler {
            id,
            label: hdef.label.clone(),
            trigger,
            binders: hdef.binders.iter().map(|(n, _)| n.clone()).collect(),
            policy,
            guard,
            body,
            src: span(hdef.range),
        }
    }

    fn lower_policy(&mut self, hdef: &HandlerDef) -> IrPolicy {
        match hdef.policy_kind.as_str() {
            "cancel_previous" => IrPolicy::CancelPrevious,
            "queue" => {
                let mut max = 16u32;
                let mut overflow = "drop_newest".to_string();
                for (name, eid, _) in &hdef.policy_args {
                    match name.as_deref() {
                        Some("max") | None => {
                            if let ExprKind::Literal(lit) = &self.hir.exprs[*eid].kind
                                && let Some(n) = parse_int_literal(lit)
                                && n > 0
                            {
                                max = n as u32;
                            } else if let ExprKind::Symbol(ResolvedSymbol::LocalBinding(s)) =
                                &self.hir.exprs[*eid].kind
                            {
                                overflow = s.clone();
                            }
                        }
                        Some("overflow") => {
                            if let ExprKind::StringLit { raw, .. } = &self.hir.exprs[*eid].kind {
                                overflow = raw.clone();
                            } else if let ExprKind::Symbol(ResolvedSymbol::LocalBinding(s)) =
                                &self.hir.exprs[*eid].kind
                            {
                                overflow = s.clone();
                            }
                        }
                        _ => {}
                    }
                }
                IrPolicy::Queue { max, overflow }
            }
            _ => {
                let mut feedback = None;
                for (name, eid, _) in &hdef.policy_args {
                    if matches!(name.as_deref(), Some("feedback") | None) {
                        feedback = Some(self.lower_expr(*eid));
                    }
                }
                if feedback.is_some() {
                    self.record_singleton_requirement("audio");
                }
                IrPolicy::DropIfBusy { feedback }
            }
        }
    }

    fn lower_condition(&mut self, cond: &ConditionHir) -> IrCondition {
        IrCondition {
            expr: self.lower_expr(cond.expr),
            pattern: cond.pattern.map(|pid| self.lower_pattern(pid)),
        }
    }

    fn lower_place(&self, place: &PlaceTarget) -> IrPlace {
        match place {
            PlaceTarget::Global { slot, fields } => IrPlace::Global {
                slot: slot.into_raw(),
                fields: fields.clone(),
            },
            PlaceTarget::Local { slot, fields } => IrPlace::Local {
                slot: self.station_local_idx[slot],
                fields: fields.clone(),
            },
            PlaceTarget::Error => IrPlace::Global {
                slot: 0,
                fields: Vec::new(),
            },
        }
    }

    fn lower_stmt(&mut self, sid: StmtId) -> IrAction {
        let stmt = &self.hir.stmts[sid];
        let src = span(stmt.range);
        match &stmt.kind {
            StmtKind::Set { place, op, value } => IrAction::Set {
                place: self.lower_place(place),
                op: op.clone(),
                value: self.lower_expr(*value),
                src,
            },
            StmtKind::Reset { place } => IrAction::Reset {
                place: self.lower_place(place),
                src,
            },
            StmtKind::Let { name, value, .. } => IrAction::Let {
                name: name.clone(),
                value: self.lower_expr(*value),
                src,
            },
            StmtKind::Goto { target } => IrAction::Goto {
                station: target.map_or(0, |s| s.into_raw()),
                src,
            },
            StmtKind::Wait(dur) => IrAction::Wait {
                duration: self.lower_expr(*dur),
                src,
            },
            StmtKind::Stop => IrAction::Stop { src },
            StmtKind::For {
                binder,
                iterable,
                body,
            } => IrAction::For {
                binder: binder.clone(),
                iterable: self.lower_expr(*iterable),
                body: body.iter().map(|&s| self.lower_stmt(s)).collect(),
                src,
            },
            StmtKind::SubEvent { branches } => IrAction::When {
                branches: branches
                    .iter()
                    .map(|br| IrWhenBranch {
                        conditions: br
                            .conditions
                            .as_ref()
                            .map(|cs| cs.iter().map(|c| self.lower_condition(c)).collect()),
                        body: br.body.iter().map(|&s| self.lower_stmt(s)).collect(),
                    })
                    .collect(),
                src,
            },
            StmtKind::Match { scrutinee, arms } => IrAction::Match {
                scrutinee: self.lower_expr(*scrutinee),
                arms: arms
                    .iter()
                    .map(|(pat, body)| IrMatchActionArm {
                        pat: self.lower_pattern(*pat),
                        body: body.iter().map(|&s| self.lower_stmt(s)).collect(),
                    })
                    .collect(),
                src,
            },
            StmtKind::Expr(eid) => self.lower_expr_stmt(*eid, src),
        }
    }

    fn lower_expr_stmt(&mut self, eid: ExprId, src: SrcSpan) -> IrAction {
        match &self.hir.exprs[eid].kind {
            ExprKind::Await(inner) => match self.lower_await_call(*inner) {
                IrExpr::AwaitEndpoint {
                    api,
                    endpoint,
                    args,
                } => IrAction::AwaitEndpoint {
                    api,
                    endpoint,
                    args,
                    src,
                },
                IrExpr::AwaitBehavior {
                    scope,
                    behavior,
                    action,
                    args,
                } => {
                    // It tells the operator by itself when it fails (A-82).
                    if matches!(self.types.expr_tys.get(&eid), Some(Ty::Result { .. })) {
                        self.req_caps.insert(BLOCKS_CAPABILITY.to_string());
                    }
                    IrAction::AwaitBehavior {
                        scope,
                        behavior,
                        action,
                        args,
                        src,
                    }
                }
                IrExpr::AwaitSingleton {
                    singleton,
                    action,
                    args,
                } => IrAction::AwaitSingleton {
                    singleton,
                    action,
                    args,
                    src,
                },
                other => IrAction::Expr { expr: other, src },
            },
            ExprKind::Call { callee, args } => {
                if let ExprKind::Field { base, field } = &self.hir.exprs[*callee].kind {
                    let lowered_args: Vec<IrExpr> =
                        args.iter().map(|&a| self.lower_expr(a)).collect();
                    match &self.hir.exprs[*base].kind {
                        ExprKind::Symbol(ResolvedSymbol::AppBehavior(bid)) => {
                            self.record_action(
                                &self.hir.app_behaviors[*bid].kind,
                                field,
                                lowered_args.len(),
                            );
                            return IrAction::CallBehavior {
                                scope: IrBehaviorScope::App,
                                behavior: self.app_behavior_idx[bid],
                                action: field.clone(),
                                args: lowered_args,
                                src,
                            };
                        }
                        ExprKind::Symbol(ResolvedSymbol::StationBehavior(bid)) => {
                            self.record_action(
                                &self.hir.station_behaviors[*bid].kind,
                                field,
                                lowered_args.len(),
                            );
                            return IrAction::CallBehavior {
                                scope: IrBehaviorScope::Station,
                                behavior: self.station_behavior_idx[bid],
                                action: field.clone(),
                                args: lowered_args,
                                src,
                            };
                        }
                        ExprKind::Symbol(ResolvedSymbol::Singleton(name)) => {
                            self.record_singleton_requirement(name);
                            return IrAction::CallSingleton {
                                singleton: name.clone(),
                                action: field.clone(),
                                args: lowered_args,
                                src,
                            };
                        }
                        ExprKind::Symbol(ResolvedSymbol::Widget(wid)) => {
                            let act = self
                                .registry
                                .widget(&self.hir.widgets[*wid].kind)
                                .and_then(|d| d.actions.get(field));
                            self.record_part(act.and_then(|a| a.needs.as_ref()));
                            return IrAction::CallWidget {
                                widget: self.station_widget_idx[wid],
                                action: field.clone(),
                                args: lowered_args,
                                src,
                            };
                        }
                        _ => {}
                    }
                }
                IrAction::Expr {
                    expr: self.lower_expr(eid),
                    src,
                }
            }
            _ => IrAction::Expr {
                expr: self.lower_expr(eid),
                src,
            },
        }
    }

    fn lower_await_call(&mut self, inner: ExprId) -> IrExpr {
        if let ExprKind::Call { callee, args } = &self.hir.exprs[inner].kind
            && let ExprKind::Field { base, field } = &self.hir.exprs[*callee].kind
        {
            let lowered_args: Vec<IrExpr> = args.iter().map(|&a| self.lower_expr(a)).collect();
            match &self.hir.exprs[*base].kind {
                ExprKind::Symbol(ResolvedSymbol::Api(api_id)) => {
                    if let Some(&ep_id) = self.hir.apis[*api_id]
                        .endpoints
                        .iter()
                        .find(|&&e| self.hir.endpoints[e].name == *field)
                    {
                        let (api, endpoint) = self.endpoint_coords[&ep_id];
                        return IrExpr::AwaitEndpoint {
                            api,
                            endpoint,
                            args: lowered_args,
                        };
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::AppBehavior(bid)) => {
                    self.record_action(
                        &self.hir.app_behaviors[*bid].kind,
                        field,
                        lowered_args.len(),
                    );
                    return IrExpr::AwaitBehavior {
                        scope: IrBehaviorScope::App,
                        behavior: self.app_behavior_idx[bid],
                        action: field.clone(),
                        args: lowered_args,
                    };
                }
                ExprKind::Symbol(ResolvedSymbol::StationBehavior(bid)) => {
                    self.record_action(
                        &self.hir.station_behaviors[*bid].kind,
                        field,
                        lowered_args.len(),
                    );
                    return IrExpr::AwaitBehavior {
                        scope: IrBehaviorScope::Station,
                        behavior: self.station_behavior_idx[bid],
                        action: field.clone(),
                        args: lowered_args,
                    };
                }
                ExprKind::Symbol(ResolvedSymbol::Singleton(name)) => {
                    self.record_singleton_requirement(name);
                    if let Some(kind) = self.registry.singleton(name).map(|d| d.kind.clone()) {
                        self.record_action(&kind, field, lowered_args.len());
                    }
                    return IrExpr::AwaitSingleton {
                        singleton: name.clone(),
                        action: field.clone(),
                        args: lowered_args,
                    };
                }
                _ => {}
            }
        }
        self.lower_expr(inner)
    }

    fn lower_expr(&mut self, eid: ExprId) -> IrExpr {
        match &self.hir.exprs[eid].kind {
            ExprKind::Literal(raw) => lower_scalar_literal(raw),
            ExprKind::StringLit {
                raw, key, parts, ..
            } => {
                let has_interp = parts.iter().any(|p| matches!(p, StringPartHir::Expr(_)));
                if !has_interp {
                    IrExpr::String { value: raw.clone() }
                } else {
                    IrExpr::Interp {
                        parts: parts
                            .iter()
                            .map(|p| match p {
                                StringPartHir::Lit(text) => {
                                    IrInterpPart::Lit { text: text.clone() }
                                }
                                StringPartHir::Expr(expr) => IrInterpPart::Expr {
                                    expr: self.lower_expr(*expr),
                                },
                            })
                            .collect(),
                        key: self.translated.get(key).cloned(),
                    }
                }
            }
            ExprKind::ConfigField(slot) => IrExpr::Config {
                slot: slot.into_raw(),
                key: self.hir.configs[*slot].name.clone(),
            },
            ExprKind::GlobalField(slot) => IrExpr::Global {
                slot: slot.into_raw(),
            },
            ExprKind::LocalField(slot) => IrExpr::Local {
                slot: self.station_local_idx[slot],
            },
            ExprKind::Symbol(sym) => match sym {
                ResolvedSymbol::LocalBinding(name) => IrExpr::Binder { name: name.clone() },
                ResolvedSymbol::Row => IrExpr::Row,
                ResolvedSymbol::BuiltinConstructor(ctor) => IrExpr::Construct {
                    ctor: ctor.clone(),
                    args: Vec::new(),
                },
                ResolvedSymbol::Widget(wid) => match self.station_widget_idx.get(wid) {
                    Some(&widget) => IrExpr::WidgetRef { widget },
                    None => IrExpr::Null,
                },
                ResolvedSymbol::AppBehavior(bid) => IrExpr::BehaviorRef {
                    scope: IrBehaviorScope::App,
                    behavior: self.app_behavior_idx[bid],
                },
                ResolvedSymbol::StationBehavior(bid) => IrExpr::BehaviorRef {
                    scope: IrBehaviorScope::Station,
                    behavior: self.station_behavior_idx[bid],
                },
                _ => IrExpr::Null,
            },
            ExprKind::Field { base, field } => match &self.hir.exprs[*base].kind {
                ExprKind::Symbol(ResolvedSymbol::Enum(enum_id)) => {
                    let variant = self.hir.enums[*enum_id]
                        .variants
                        .iter()
                        .position(|(vname, _, _)| vname == field)
                        .unwrap_or(0) as u32;
                    IrExpr::Variant {
                        enum_id: enum_id.into_raw(),
                        variant,
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::BuiltinEnum(enum_name)) => {
                    IrExpr::BuiltinVariant {
                        enum_name: enum_name.clone(),
                        variant: field.clone(),
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::Api(api_id)) => {
                    if let Some(&ep_id) = self.hir.apis[*api_id]
                        .endpoints
                        .iter()
                        .find(|&&e| self.hir.endpoints[e].name == *field)
                    {
                        let (api, endpoint) = self.endpoint_coords[&ep_id];
                        return IrExpr::SseEndpoint { api, endpoint };
                    }
                    IrExpr::Null
                }
                ExprKind::Symbol(ResolvedSymbol::AppBehavior(bid)) => {
                    self.record_expression(&self.hir.app_behaviors[*bid].kind, field);
                    IrExpr::BehaviorExpr {
                        scope: IrBehaviorScope::App,
                        behavior: self.app_behavior_idx[bid],
                        prop: field.clone(),
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::StationBehavior(bid)) => {
                    self.record_expression(&self.hir.station_behaviors[*bid].kind, field);
                    IrExpr::BehaviorExpr {
                        scope: IrBehaviorScope::Station,
                        behavior: self.station_behavior_idx[bid],
                        prop: field.clone(),
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::Widget(wid)) => {
                    let expr = self
                        .registry
                        .widget(&self.hir.widgets[*wid].kind)
                        .and_then(|d| d.expressions.get(field));
                    self.record_part(expr.and_then(|e| e.needs.as_ref()));
                    IrExpr::WidgetExpr {
                        widget: self.station_widget_idx[wid],
                        prop: field.clone(),
                    }
                }
                ExprKind::Symbol(ResolvedSymbol::EventLabel(scope, hid)) => {
                    let handler = match scope {
                        WriterScope::App => self.app_handler_idx[hid],
                        WriterScope::Station(_) => self.station_handler_idx[hid],
                    };
                    IrExpr::LabelBusy {
                        scope: lower_scope_ref(*scope),
                        handler,
                    }
                }
                _ => IrExpr::Field {
                    base: Box::new(self.lower_expr(*base)),
                    field: field.clone(),
                },
            },
            ExprKind::Call { callee, args } => {
                let lowered_args: Vec<IrExpr> = args.iter().map(|&a| self.lower_expr(a)).collect();
                match &self.hir.exprs[*callee].kind {
                    ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(name)) => {
                        if let Some(f) = self.registry.function(name) {
                            self.req_caps.extend(f.host_capabilities.iter().cloned());
                        }
                        IrExpr::CallBuiltin {
                            name: name.clone(),
                            args: lowered_args,
                        }
                    }
                    ExprKind::Symbol(ResolvedSymbol::BuiltinConstructor(ctor)) => {
                        IrExpr::Construct {
                            ctor: ctor.clone(),
                            args: lowered_args,
                        }
                    }
                    ExprKind::Field { base, field } => {
                        // Read-only method-style calls on Json/List/String if any; lower as builtin
                        // with receiver prepended (e.g. `json.get("k")` -> `CallBuiltin("json.get", [json, "k"])`).
                        let mut all_args = Vec::with_capacity(lowered_args.len() + 1);
                        all_args.push(self.lower_expr(*base));
                        all_args.extend(lowered_args);
                        let prefix = match self.types.expr_tys.get(base) {
                            Some(Ty::Json) => "json",
                            _ => "method",
                        };
                        IrExpr::CallBuiltin {
                            name: format!("{prefix}.{field}"),
                            args: all_args,
                        }
                    }
                    _ => IrExpr::Null,
                }
            }
            ExprKind::Index { base, index } => IrExpr::Index {
                base: Box::new(self.lower_expr(*base)),
                index: Box::new(self.lower_expr(*index)),
            },
            ExprKind::Unary { op, expr } => IrExpr::UnOp {
                operator: op.clone(),
                expr: Box::new(self.lower_expr(*expr)),
            },
            ExprKind::Binary { lhs, op, rhs } => {
                if op == "??" {
                    IrExpr::Coalesce {
                        lhs: Box::new(self.lower_expr(*lhs)),
                        rhs: Box::new(self.lower_expr(*rhs)),
                    }
                } else {
                    let numeric = if matches!(op.as_str(), "+" | "-" | "*" | "/" | "%") {
                        match self.types.expr_tys.get(&eid) {
                            Some(Ty::Int) => Some(IrNumericKind::Int),
                            Some(Ty::Float) => Some(IrNumericKind::Float),
                            _ => None,
                        }
                    } else {
                        None
                    };
                    IrExpr::BinOp {
                        operator: op.clone(),
                        lhs: Box::new(self.lower_expr(*lhs)),
                        rhs: Box::new(self.lower_expr(*rhs)),
                        numeric,
                    }
                }
            }
            ExprKind::Await(inner) => self.lower_await_call(*inner),
            ExprKind::If {
                cond,
                then_branch,
                else_branch,
            } => IrExpr::If {
                cond: Box::new(self.lower_expr(*cond)),
                then_expr: Box::new(self.lower_expr(*then_branch)),
                else_expr: Box::new(self.lower_expr(*else_branch)),
            },
            ExprKind::Match { scrutinee, arms } => IrExpr::Match {
                scrutinee: Box::new(self.lower_expr(*scrutinee)),
                arms: arms
                    .iter()
                    .map(|(pat, val)| IrMatchExprArm {
                        pat: self.lower_pattern(*pat),
                        value: self.lower_expr(*val),
                    })
                    .collect(),
            },
            ExprKind::List(items) => IrExpr::List {
                items: items.iter().map(|&i| self.lower_expr(i)).collect(),
            },
            ExprKind::Record(entries) => {
                let mut fields = BTreeMap::new();
                for (k, v) in entries {
                    fields.insert(k.clone(), self.lower_expr(*v));
                }
                IrExpr::Record { fields }
            }
            ExprKind::ScopeRoot(_) | ExprKind::Error => IrExpr::Null,
        }
    }

    fn lower_pattern(&self, pid: PatId) -> IrPattern {
        match &self.hir.pats[pid].kind {
            PatKind::Wildcard | PatKind::Error => IrPattern::Wildcard,
            PatKind::Bind(name) => IrPattern::Bind { name: name.clone() },
            PatKind::Literal(raw) => lower_pattern_literal(raw),
            PatKind::Range {
                start,
                end,
                inclusive,
            } => IrPattern::Range {
                start: parse_int_literal(start).unwrap_or(0),
                end: parse_int_literal(end).unwrap_or(0),
                inclusive: *inclusive,
            },
            PatKind::Or(pats) => IrPattern::Or {
                patterns: pats.iter().map(|&p| self.lower_pattern(p)).collect(),
            },
            PatKind::BuiltinUnitVariant(name) => IrPattern::Construct {
                ctor: name.clone(),
                args: Vec::new(),
            },
            PatKind::Variant { path, args } => {
                if path.len() == 2 {
                    let type_name = &path[0];
                    let variant_name = &path[1];
                    if let Some(&enum_id) = self.enum_by_name.get(type_name) {
                        let eid = gembarq_sema::arena::Idx::from_raw(enum_id);
                        let variant = self.hir.enums[eid]
                            .variants
                            .iter()
                            .position(|(vn, _, _)| vn == variant_name)
                            .unwrap_or(0) as u32;
                        return IrPattern::Variant { enum_id, variant };
                    }
                    return IrPattern::BuiltinVariant {
                        enum_name: type_name.clone(),
                        variant: variant_name.clone(),
                    };
                }
                let ctor = path.last().cloned().unwrap_or_default();
                IrPattern::Construct {
                    ctor,
                    args: args.iter().map(|&a| self.lower_pattern(a)).collect(),
                }
            }
        }
    }

    fn lower_type_ref(&self, tr: &TypeRefHir) -> IrTy {
        match tr {
            TypeRefHir::Builtin { name, args, .. } => match name.as_str() {
                "Unit" => IrTy::Unit,
                "Bool" => IrTy::Bool,
                "Int" => IrTy::Int,
                "Float" => IrTy::Float,
                "String" => IrTy::String,
                "Duration" => IrTy::Duration,
                "Timestamp" => IrTy::Timestamp,
                "Bytes" => IrTy::Bytes,
                "File" => IrTy::File,
                "Json" => IrTy::Json,
                "List" => IrTy::List {
                    of: Box::new(
                        args.first()
                            .map(|a| self.lower_type_ref(a))
                            .unwrap_or(IrTy::Unit),
                    ),
                },
                "Map" => IrTy::Map {
                    key: Box::new(
                        args.first()
                            .map(|a| self.lower_type_ref(a))
                            .unwrap_or(IrTy::String),
                    ),
                    value: Box::new(
                        args.get(1)
                            .map(|a| self.lower_type_ref(a))
                            .unwrap_or(IrTy::Unit),
                    ),
                },
                "Result" => IrTy::Result {
                    ok: Box::new(
                        args.first()
                            .map(|a| self.lower_type_ref(a))
                            .unwrap_or(IrTy::Unit),
                    ),
                    err: Box::new(args.get(1).map(|a| self.lower_type_ref(a)).unwrap_or(
                        IrTy::BuiltinEnum {
                            name: "HttpError".to_string(),
                        },
                    )),
                },
                other => IrTy::BuiltinEnum {
                    name: other.to_string(),
                },
            },
            TypeRefHir::Enum(eid, _) => IrTy::Enum { id: eid.into_raw() },
            TypeRefHir::Alias(tid, _) => IrTy::TypeRef { id: tid.into_raw() },
            TypeRefHir::Record(fields, _) => IrTy::Record {
                fields: fields
                    .iter()
                    .map(|(name, wire, fty, _)| IrRecordField {
                        name: name.clone(),
                        wire: wire.clone().unwrap_or_else(|| name.clone()),
                        ty: self.lower_type_ref(fty),
                    })
                    .collect(),
            },
            TypeRefHir::Optional(inner, _) => IrTy::Opt {
                of: Box::new(self.lower_type_ref(inner)),
            },
            TypeRefHir::Error(_) => IrTy::Unit,
        }
    }

    fn eval_duration_ms(&self, eid: ExprId) -> Option<u64> {
        if let ExprKind::Literal(raw) = &self.hir.exprs[eid].kind {
            gembarq_sema::parse_duration_ms(raw)
        } else {
            None
        }
    }
}

fn span(r: TextRange) -> SrcSpan {
    [u32::from(r.start()), u32::from(r.end())]
}

fn lower_scope_ref(scope: WriterScope) -> IrScopeRef {
    match scope {
        WriterScope::App => IrScopeRef::App,
        WriterScope::Station(sid) => IrScopeRef::Station {
            station: sid.into_raw(),
        },
    }
}

fn lower_scalar_literal(raw: &str) -> IrExpr {
    if raw == "none" {
        return IrExpr::Null;
    }
    if raw == "true" {
        return IrExpr::Bool { value: true };
    }
    if raw == "false" {
        return IrExpr::Bool { value: false };
    }
    if let Some(ms) = gembarq_sema::parse_duration_ms(raw) {
        return IrExpr::DurationMs { ms };
    }
    if let Some(i) = parse_int_literal(raw) {
        return IrExpr::Int { value: i };
    }
    if let Ok(f) = raw.replace('_', "").parse::<f64>() {
        return IrExpr::Float { value: f };
    }
    IrExpr::String {
        value: raw.to_string(),
    }
}

fn lower_pattern_literal(raw: &str) -> IrPattern {
    if raw == "none" {
        return IrPattern::Null;
    }
    if raw == "true" {
        return IrPattern::Bool { value: true };
    }
    if raw == "false" {
        return IrPattern::Bool { value: false };
    }
    if let Some(stripped) = raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        return IrPattern::String {
            value: stripped.to_string(),
        };
    }
    if let Some(i) = parse_int_literal(raw) {
        return IrPattern::Int { value: i };
    }
    if let Ok(f) = raw.replace('_', "").parse::<f64>() {
        return IrPattern::Float { value: f };
    }
    IrPattern::String {
        value: raw.to_string(),
    }
}

/// Parses a decimal or `0x`-prefixed `.gembarq` integer literal (with optional leading `-` and `_`).
pub(crate) fn parse_int_literal(raw: &str) -> Option<i64> {
    let cleaned = raw.replace('_', "");
    let (neg, body) = match cleaned.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, cleaned.as_str()),
    };
    let mag = if let Some(hex) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
        i64::from_str_radix(hex, 16).ok()?
    } else {
        body.parse::<i64>().ok()?
    };
    if neg { mag.checked_neg() } else { Some(mag) }
}

/// Parses an endpoint URL path template (`"/lines/{line}/items"`) into ordered segments.
fn is_list(ty: &IrTy) -> bool {
    match ty {
        IrTy::List { .. } => true,
        IrTy::Opt { of } => is_list(of),
        _ => false,
    }
}

fn parse_path_segments(path: &str) -> Vec<IrPathSegment> {
    let mut out = Vec::new();
    let mut lit = String::new();
    let mut chars = path.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '{' {
            if !lit.is_empty() {
                out.push(IrPathSegment::Lit {
                    text: std::mem::take(&mut lit),
                });
            }
            let mut param = String::new();
            for pc in chars.by_ref() {
                if pc == '}' {
                    break;
                }
                param.push(pc);
            }
            if !param.is_empty() {
                out.push(IrPathSegment::Param { name: param });
            }
        } else {
            lit.push(c);
        }
    }
    if !lit.is_empty() {
        out.push(IrPathSegment::Lit { text: lit });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_path_segments() {
        let segs = parse_path_segments("/lines/{line}/items/{id}");
        assert_eq!(
            segs,
            vec![
                IrPathSegment::Lit {
                    text: "/lines/".to_string()
                },
                IrPathSegment::Param {
                    name: "line".to_string()
                },
                IrPathSegment::Lit {
                    text: "/items/".to_string()
                },
                IrPathSegment::Param {
                    name: "id".to_string()
                },
            ]
        );
    }
}
