//! Bidirectional type checker, API declaration validator (`E2020`–`E2029`, `W2026`, `W2057`),
//! match exhaustiveness driver (`E3001`, `W3002`), and lifecycle/concurrency lints (`E4001`–`W4011`)
//! (RFC-001 §6.1, §6.4, §6.5, §6.6).

use std::collections::{BTreeMap, HashMap};

use gembarq_behaviors::{ActionDescriptor, DescriptorRegistry};
use gembarq_syntax::TextRange;

use crate::diag::{Diagnostic, DiagnosticCode};
use crate::exhaustiveness;
use crate::hir::*;
use crate::types::{
    BuiltinEnumKind, MAX_SAFE_INT, MIN_SAFE_INT, Ty, is_assignable, parse_descriptor_ty,
    resolve_type_ref, unify_types,
};

/// Type-checking output attached to [`crate::SemaResult`] for downstream IR lowering (PR-06).
#[derive(Debug, Clone, Default)]
pub struct TypeTable {
    /// Resolved semantic type of each `config` slot.
    pub config_tys: Vec<Ty>,
    /// Resolved semantic type of each `global` slot.
    pub global_tys: Vec<Ty>,
    /// Resolved semantic type of each `local` slot.
    pub local_tys: Vec<Ty>,
    /// Resolved parameter types of each endpoint.
    pub endpoint_param_tys: Vec<Vec<Ty>>,
    /// Resolved response type of each endpoint (the `T` inside `Result<T, HttpError>`).
    pub endpoint_response_tys: Vec<Ty>,
    /// Whether each endpoint is considered idempotent (for retries and `W4005`).
    pub endpoint_idempotent: Vec<bool>,
    /// Resolved semantic type of each lowered HIR expression.
    pub expr_tys: HashMap<ExprId, Ty>,
}

/// Accepted `api.json_case` values (RFC-001 §6.1 JSON wire mapping).
const JSON_CASES: [&str; 4] = ["snake", "camel", "pascal", "kebab"];

#[derive(Debug, Clone)]
struct CheckCtx {
    allow_await: bool,
    allow_impure: bool,
    in_station_exit: bool,
    in_cancel_previous: bool,
    row_ty: Option<Ty>,
}

impl CheckCtx {
    fn pure_reactive() -> Self {
        Self {
            allow_await: false,
            allow_impure: false,
            in_station_exit: false,
            in_cancel_previous: false,
            row_ty: None,
        }
    }

    fn action(in_station_exit: bool, in_cancel_previous: bool) -> Self {
        Self {
            allow_await: !in_station_exit,
            allow_impure: true,
            in_station_exit,
            in_cancel_previous,
            row_ty: None,
        }
    }
}

pub(crate) fn check(
    hir: &HirApp,
    registry: &'static DescriptorRegistry,
    diagnostics: &mut Vec<Diagnostic>,
) -> TypeTable {
    let mut checker = TypeChecker {
        hir,
        registry,
        diagnostics,
        table: TypeTable::default(),
        stream_item_tys: HashMap::new(),
        store_row_tys: HashMap::new(),
        store_files: HashMap::new(),
        widget_row_tys: HashMap::new(),
        locals_env: Vec::new(),
    };
    checker.run();
    checker.table
}

struct TypeChecker<'a> {
    hir: &'a HirApp,
    registry: &'static DescriptorRegistry,
    diagnostics: &'a mut Vec<Diagnostic>,
    table: TypeTable,
    /// `HttpStream` behavior instance → SSE endpoint's item type.
    stream_item_tys: HashMap<(WriterScope, BehaviorId), Ty>,
    /// `RecordStore` instance → record type of its `rows` list (A-44).
    store_row_tys: HashMap<(WriterScope, BehaviorId), Ty>,
    /// `RecordStore.file` name → first record type seen for it (A-44).
    store_files: HashMap<String, Ty>,
    /// Row-providing widget (`DataTable`, `LogView`) → inferred row element type.
    widget_row_tys: HashMap<WidgetId, Ty>,
    /// Active lexical variable type bindings (`let`, `for`, binders, pattern bindings).
    locals_env: Vec<HashMap<String, Ty>>,
}

impl<'a> TypeChecker<'a> {
    fn run(&mut self) {
        // 1. Resolve declared types & check W2030 (Json), E2011 (Result in state), E2012 (File in global)
        self.check_type_decls();
        self.check_config_decls();
        self.check_global_decls();
        self.check_api_decls();
        self.check_local_decls();

        // 2. Check behaviors (app + stations), resolve HttpStream item types, check W4011
        self.check_behaviors();

        // 3. Check station titles and layouts (widget props, row scope typing)
        self.check_stations_layout();

        // 3b. InputFlow steps and input patterns (E2040–W2045, A-31)
        self.diagnostics.extend(crate::input_flow::check(self.hir));

        // 4. Check event handlers (app + stations)
        for (hid, _) in self.hir.app_handlers.iter() {
            self.check_handler(WriterScope::App, hid);
        }
        for (st_id, st) in self.hir.stations.iter() {
            for &hid in &st.handlers {
                self.check_handler(WriterScope::Station(st_id), hid);
            }
        }
    }

    // ---- Declarations ----

    fn warn_if_json(&mut self, ty: &Ty, range: TextRange, context: &str) {
        if ty.contains_json() {
            self.diagnostics.push(Diagnostic::warning(
                DiagnosticCode::W2030,
                range,
                format!(
                    "'{context}' uses read-only 'Json' escape-hatch type; prefer a typed record"
                ),
            ));
        }
    }

    fn check_type_decls(&mut self) {
        for (_, tdef) in self.hir.types.iter() {
            let ty = resolve_type_ref(self.hir, &tdef.ty);
            self.warn_if_json(&ty, tdef.range, &format!("type {}", tdef.name));
        }
    }

    fn check_config_decls(&mut self) {
        for (_, cdef) in self.hir.configs.iter() {
            let ty = resolve_type_ref(self.hir, &cdef.ty);
            self.warn_if_json(&ty, cdef.range, &format!("config.{}", cdef.name));
            if let Some(def_expr) = cdef.default_expr {
                let actual = self.check_expr(def_expr, Some(&ty), &CheckCtx::pure_reactive());
                self.expect_assignable(&actual, &ty, self.hir.exprs[def_expr].range);
            }
            self.table.config_tys.push(ty);
        }
    }

    fn check_global_decls(&mut self) {
        // First resolve all global types so initializers/APIs can reference them.
        for (_, gdef) in self.hir.globals.iter() {
            let ty = resolve_type_ref(self.hir, &gdef.ty);
            if ty.contains_result() {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2011,
                    gdef.range,
                    format!(
                        "'global.{}' cannot store a 'Result' type; handle results where they are produced",
                        gdef.name
                    ),
                ));
            }
            if ty.contains_file() {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2012,
                    gdef.range,
                    format!(
                        "'global.{}' cannot store 'File' values; file handles are station-scoped",
                        gdef.name
                    ),
                ));
            }
            self.warn_if_json(&ty, gdef.range, &format!("global.{}", gdef.name));
            self.table.global_tys.push(ty);
        }

        // Now check global initializer expressions
        for (slot, gdef) in self.hir.globals.iter() {
            if let Some(init) = gdef.init {
                let expected = self.table.global_tys[slot.as_usize()].clone();
                let actual = self.check_expr(init, Some(&expected), &CheckCtx::pure_reactive());
                self.expect_assignable(&actual, &expected, self.hir.exprs[init].range);
            }
        }
    }

    fn check_local_decls(&mut self) {
        for (_, ldef) in self.hir.locals.iter() {
            let ty = resolve_type_ref(self.hir, &ldef.ty);
            if ty.contains_result() {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2011,
                    ldef.range,
                    format!(
                        "'local.{}' cannot store a 'Result' type; handle results where they are produced",
                        ldef.name
                    ),
                ));
            }
            self.warn_if_json(&ty, ldef.range, &format!("local.{}", ldef.name));
            self.table.local_tys.push(ty);
        }

        for (slot, ldef) in self.hir.locals.iter() {
            if let Some(init) = ldef.init {
                let expected = self.table.local_tys[slot.as_usize()].clone();
                let actual = self.check_expr(init, Some(&expected), &CheckCtx::pure_reactive());
                self.expect_assignable(&actual, &expected, self.hir.exprs[init].range);
            }
        }
    }

    // ---- API checks (E2020–E2029, W2026, W2057) ----

    fn check_api_decls(&mut self) {
        // Pre-populate endpoint type tables
        for (_, ep) in self.hir.endpoints.iter() {
            let ptys: Vec<Ty> = ep
                .params
                .iter()
                .map(|(_, _, ty_ref, prange)| {
                    let t = resolve_type_ref(self.hir, ty_ref);
                    self.warn_if_json(&t, *prange, &format!("endpoint {}", ep.name));
                    t
                })
                .collect();
            let resp_ty = resolve_type_ref(self.hir, &ep.response_ty);
            if resp_ty.contains_result() {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2028,
                    ep.range,
                    format!(
                        "endpoint '{}' response type cannot be 'Result'; endpoints already return Result<T, HttpError>",
                        ep.name
                    ),
                ));
            }
            self.warn_if_json(&resp_ty, ep.range, &format!("endpoint {}", ep.name));

            let mut idempotent = matches!(ep.method.as_str(), "GET" | "PUT" | "DELETE" | "SSE");
            for (k, eid, _) in &ep.settings {
                if k == "idempotent"
                    && let ExprKind::Literal(lit) = &self.hir.exprs[*eid].kind
                {
                    if lit == "true" {
                        idempotent = true;
                    } else if lit == "false" {
                        idempotent = false;
                    }
                }
            }

            self.table.endpoint_param_tys.push(ptys);
            self.table.endpoint_response_tys.push(resp_ty);
            self.table.endpoint_idempotent.push(idempotent);
        }

        // Validate API settings & endpoint signatures
        for (_, api) in self.hir.apis.iter() {
            for (key, eid, srange) in &api.settings {
                self.check_api_setting(key, *eid, *srange);
            }

            for &ep_id in &api.endpoints {
                self.check_endpoint(ep_id);
            }
        }
    }

    fn check_api_setting(&mut self, key: &str, eid: ExprId, srange: TextRange) {
        let ctx = CheckCtx::pure_reactive();
        match key {
            "base_url" => {
                let expr = &self.hir.exprs[eid];
                let valid_static = match &expr.kind {
                    ExprKind::StringLit { interps, .. } => interps.is_empty(),
                    ExprKind::ConfigField(_) => true,
                    _ => false,
                };
                if !valid_static {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2024,
                        expr.range,
                        "'base_url' must be a plain string literal or 'config.*' so the host can allowlist it statically",
                    ));
                }
                let ty = self.check_expr(eid, Some(&Ty::String), &ctx);
                self.expect_assignable(&ty, &Ty::String, expr.range);
            }
            "auth" => {
                let expr = &self.hir.exprs[eid];
                match &expr.kind {
                    ExprKind::Literal(l) if l == "none" => {
                        self.table.expr_tys.insert(eid, Ty::Auth);
                    }
                    ExprKind::Call { callee, args } => {
                        if let ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(fname)) =
                            &self.hir.exprs[*callee].kind
                        {
                            match fname.as_str() {
                                "profile" => {
                                    if args.len() != 1
                                        || !matches!(
                                            &self.hir.exprs[args[0]].kind,
                                            ExprKind::StringLit { interps, .. } if interps.is_empty()
                                        )
                                    {
                                        self.diagnostics.push(Diagnostic::error(
                                            DiagnosticCode::E2025,
                                            expr.range,
                                            "'profile(...)' requires a single plain string literal profile name",
                                        ));
                                    } else {
                                        self.check_expr(args[0], Some(&Ty::String), &ctx);
                                    }
                                    self.table.expr_tys.insert(eid, Ty::Auth);
                                    return;
                                }
                                "bearer" => {
                                    if args.len() != 1 {
                                        self.diagnostics.push(Diagnostic::error(
                                            DiagnosticCode::E2025,
                                            expr.range,
                                            "'bearer(...)' requires a single String token expression",
                                        ));
                                    } else {
                                        let arg_ty =
                                            self.check_expr(args[0], Some(&Ty::String), &ctx);
                                        self.expect_assignable(
                                            &arg_ty,
                                            &Ty::String,
                                            self.hir.exprs[args[0]].range,
                                        );
                                    }
                                    self.diagnostics.push(Diagnostic::warning(
                                        DiagnosticCode::W2026,
                                        expr.range,
                                        "prefer 'auth = profile(\"...\")' over in-DSL 'bearer(...)' so credentials stay in the host",
                                    ));
                                    self.table.expr_tys.insert(eid, Ty::Auth);
                                    return;
                                }
                                _ => {}
                            }
                        }
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2025,
                            expr.range,
                            "'auth' must be 'none', 'profile(\"name\")', or 'bearer(expr)'",
                        ));
                    }
                    _ => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2025,
                            expr.range,
                            "'auth' must be 'none', 'profile(\"name\")', or 'bearer(expr)'",
                        ));
                    }
                }
            }
            "timeout" => {
                let ty = self.check_expr(eid, Some(&Ty::Duration), &ctx);
                self.expect_assignable(&ty, &Ty::Duration, self.hir.exprs[eid].range);
            }
            "retry" => {
                let expected = parse_descriptor_ty("{ max: Int, backoff: Duration }");
                let ty = self.check_expr(eid, Some(&expected), &ctx);
                self.expect_assignable(&ty, &expected, self.hir.exprs[eid].range);
            }
            "headers" => {
                let expected = Ty::Map(Box::new(Ty::String));
                let ty = self.check_expr(eid, Some(&expected), &ctx);
                self.expect_assignable(&ty, &expected, self.hir.exprs[eid].range);
            }
            "max_response" => {
                let ty = self.check_expr(eid, Some(&Ty::Int), &ctx);
                self.expect_assignable(&ty, &Ty::Int, self.hir.exprs[eid].range);
            }
            "json_case" => {
                let ty = self.check_expr(eid, Some(&Ty::String), &ctx);
                self.expect_assignable(&ty, &Ty::String, self.hir.exprs[eid].range);
                let valid = matches!(
                    &self.hir.exprs[eid].kind,
                    ExprKind::StringLit { raw, parts, .. }
                        if !parts.iter().any(|p| matches!(p, StringPartHir::Expr(_)))
                            && JSON_CASES.contains(&raw.as_str())
                );
                if !valid && ty != Ty::Error {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2023,
                        self.hir.exprs[eid].range,
                        "'json_case' must be one of \"snake\", \"camel\", \"pascal\" or \"kebab\"",
                    ));
                }
            }
            "idempotent" | "omit_none" => {
                let ty = self.check_expr(eid, Some(&Ty::Bool), &ctx);
                self.expect_assignable(&ty, &Ty::Bool, self.hir.exprs[eid].range);
            }
            _ => {
                let _ = srange;
                self.check_expr(eid, None, &ctx);
            }
        }
    }

    /// E2061: `ok_when = { field: "return_message", text: "save success" }` (A-82) names a text
    /// field of the answer and what it says when all went well.
    fn check_ok_when(&mut self, ep_id: EndpointId, value: ExprId) {
        let hir = self.hir;
        let expr = &hir.exprs[value];
        let mut wrong = |range: TextRange, message: String, help: String| {
            self.diagnostics
                .push(Diagnostic::error(DiagnosticCode::E2061, range, message).with_help(help));
        };
        let written = |name: &str| match &expr.kind {
            ExprKind::Record(fields) => {
                fields.iter().find(|(n, _)| n == name).and_then(|(_, e)| {
                    match &hir.exprs[*e].kind {
                        ExprKind::StringLit { raw, interps, .. } if interps.is_empty() => {
                            Some((raw.as_str(), hir.exprs[*e].range))
                        }
                        _ => None,
                    }
                })
            }
            _ => None,
        };
        let (Some((field, at)), Some(_)) = (written("field"), written("text")) else {
            return wrong(
                expr.range,
                "'ok_when' needs the name of a field and the text it has when all went well"
                    .to_string(),
                "Write `ok_when = { field: \"return_message\", text: \"save success\" }`."
                    .to_string(),
            );
        };
        let answer = &self.table.endpoint_response_tys[ep_id.as_usize()];
        let texts: Vec<&str> = match answer {
            Ty::Record(fields) => fields
                .iter()
                .filter(|(_, t)| matches!(unwrap_opt(Some(t)), Some(Ty::String)))
                .map(|(n, _)| n.as_str())
                .collect(),
            _ => Vec::new(),
        };
        if !texts.contains(&field) && !matches!(answer, Ty::Error) {
            wrong(
                at,
                format!("the answer has no text field '{field}'"),
                if texts.is_empty() {
                    "`ok_when` is for an answer that is a record with a text in it.".to_string()
                } else {
                    format!("Its text fields are: {}.", texts.join(", "))
                },
            );
        }
    }

    /// E2029: `as "…"` where the server sees no name, or a header the app cannot send.
    fn check_wire_name(
        &mut self,
        ep: &EndpointDef,
        kind: Option<&str>,
        pname: &str,
        wire: Option<&str>,
        in_path: bool,
        range: TextRange,
    ) {
        let mut wrong = |message: String, help: &str| {
            self.diagnostics
                .push(Diagnostic::error(DiagnosticCode::E2029, range, message).with_help(help));
        };
        let json = ep.body_mode.as_deref().unwrap_or("json") == "json";
        let reads = matches!(ep.method.as_str(), "GET" | "DELETE" | "SSE");
        if wire.is_some() && in_path {
            return wrong(
                format!("'{pname}' is part of the path, so the server never sees a name for it"),
                "leave out `as \"…\"`",
            );
        }
        if wire.is_some() && (kind == Some("body") || (kind.is_none() && !reads)) && json {
            return wrong(
                format!("'{pname}' is the whole body, so the server never sees a name for it"),
                "leave out `as \"…\"`; the fields of its record can have server names",
            );
        }
        if wire.is_some_and(|w| w.trim().is_empty()) {
            return wrong(
                format!("the server name of '{pname}' is empty"),
                "write the name from the server's documentation, or leave out `as \"…\"`",
            );
        }
        if kind != Some("header") {
            return;
        }
        let name = wire.unwrap_or(pname);
        if !is_header_name(name) {
            wrong(
                format!("\"{name}\" is not a header name"),
                "a header name has letters, digits and dashes, such as \"If-Match\"",
            );
        } else if matches!(
            name.to_ascii_lowercase().as_str(),
            "authorization" | "cookie" | "proxy-authorization"
        ) {
            wrong(
                format!("an app cannot send the '{name}' header itself"),
                "sign in with `auth = profile(\"name\")`; the key stays on the client PC",
            );
        } else if matches!(
            name.to_ascii_lowercase().as_str(),
            "host" | "content-length" | "content-type" | "transfer-encoding" | "connection"
        ) {
            wrong(
                format!("the '{name}' header is worked out from the request"),
                "leave this parameter out",
            );
        }
    }

    /// W2057: an address or a header holds one plain value (or a list of them).
    fn warn_if_not_plain(&mut self, pname: &str, ty: &Ty, kind: &str, range: TextRange) {
        let what = match plain_part(ty) {
            Ty::Record(_) => "a record",
            Ty::Map(_) => "a map",
            Ty::File => "a file",
            Ty::Bytes => "bytes",
            Ty::List(_) => "a list of lists",
            _ => return,
        };
        let place = match kind {
            "query" => "after ? in the address",
            "header" => "in a header",
            _ => "in the path",
        };
        self.diagnostics.push(
            Diagnostic::warning(
                DiagnosticCode::W2057,
                range,
                format!("'{pname}' is {what}, which cannot be sent {place}"),
            )
            .with_help("send its fields as separate parameters, or put it in the body"),
        );
    }

    fn check_endpoint(&mut self, ep_id: EndpointId) {
        let ep = &self.hir.endpoints[ep_id];
        let placeholders = extract_path_placeholders(&ep.path);
        let param_tys = self.table.endpoint_param_tys[ep_id.as_usize()].clone();

        for (key, value, _) in &ep.settings {
            if key == "ok_when" {
                self.check_ok_when(ep_id, *value);
            }
        }

        // E2020: every {placeholder} has a parameter
        for ph in &placeholders {
            if !ep.params.iter().any(|(_, pname, _, _)| pname == ph) {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2020,
                    ep.range,
                    format!(
                        "endpoint '{}' path placeholder '{{{ph}}}' has no matching parameter",
                        ep.name
                    ),
                ));
            }
        }

        let is_read_method = matches!(ep.method.as_str(), "GET" | "DELETE" | "SSE");
        let effective_mode =
            ep.body_mode
                .as_deref()
                .unwrap_or(if is_read_method { "none" } else { "json" });

        // E2022: GET / DELETE / SSE may not declare a body mode
        if is_read_method && ep.body_mode.is_some() {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2022,
                ep.range,
                format!(
                    "{} endpoint '{}' cannot declare a request body mode",
                    ep.method, ep.name
                ),
            ));
        }

        let mut body_candidates = 0usize;
        let mut part_or_file_count = 0usize;

        for (i, (explicit_kind, pname, _, prange)) in ep.params.iter().enumerate() {
            let pty = &param_tys[i];
            let in_path = placeholders.iter().any(|ph| ph == pname);

            let wire = ep.param_wires.get(i).and_then(Option::as_deref);
            self.check_wire_name(ep, explicit_kind.as_deref(), pname, wire, in_path, *prange);

            // E2020: explicit `path` param must appear in path template
            if explicit_kind.as_deref() == Some("path") && !in_path {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2020,
                    *prange,
                    format!(
                        "'path' parameter '{pname}' does not match any '{{{pname}}}' placeholder in '{}'",
                        ep.path
                    ),
                ));
                continue;
            }

            // E2021: path placeholder annotated with non-path kind
            if in_path {
                if let Some(k) = explicit_kind.as_deref()
                    && k != "path"
                {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2021,
                        *prange,
                        format!(
                            "parameter '{pname}' matches path placeholder '{{{pname}}}' and cannot be annotated as '{k}'"
                        ),
                    ));
                }
                self.warn_if_not_plain(pname, pty, "path", *prange);
                continue;
            }

            let kind = match explicit_kind.as_deref() {
                Some(k) => k,
                None if is_read_method => "query",
                None if matches!(effective_mode, "multipart" | "form") => "part",
                None => "body",
            };

            if matches!(kind, "query" | "header") {
                self.warn_if_not_plain(pname, pty, kind, *prange);
            }

            if is_read_method && matches!(kind, "body" | "part") {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2022,
                    *prange,
                    format!(
                        "{} endpoint '{}' cannot have a '{kind}' parameter",
                        ep.method, ep.name
                    ),
                ));
            }

            if effective_mode == "json" && pty.contains_file() {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2022,
                    *prange,
                    format!(
                        "json endpoint '{}' cannot accept File parameter '{pname}'; use 'multipart'",
                        ep.name
                    ),
                ));
            }

            if kind == "body" {
                body_candidates += 1;
            }
            if kind == "part" || pty.contains_file() {
                part_or_file_count += 1;
            }
        }

        // E2021: json endpoint with > 1 body parameter is ambiguous
        if effective_mode == "json" && body_candidates > 1 {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2021,
                ep.range,
                format!(
                    "endpoint '{}' has {body_candidates} body parameters; annotate query/header/body parameter kinds explicitly",
                    ep.name
                ),
            ));
        }

        // E2022: multipart requires at least one part / File parameter
        if effective_mode == "multipart" && part_or_file_count == 0 {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2022,
                ep.range,
                format!(
                    "multipart endpoint '{}' must declare at least one 'part' or 'File' parameter",
                    ep.name
                ),
            ));
        }

        // Check per-endpoint setting overrides
        for (k, eid, srange) in &ep.settings {
            self.check_api_setting(k, *eid, *srange);
        }
    }

    // ---- Behaviors (props + HttpStream.source + W4011) ----

    fn check_behaviors(&mut self) {
        let mut app_wedges: Vec<TextRange> = Vec::new();
        for (bid, bdef) in self.hir.app_behaviors.iter() {
            if bdef.kind == "KeyInput" && bdef.props.iter().any(|(k, _, _)| k == "wedge") {
                app_wedges.push(bdef.range);
            }
            self.check_behavior_def(WriterScope::App, bid, bdef);
        }
        if app_wedges.len() > 1 {
            for &r in &app_wedges[1..] {
                self.diagnostics.push(Diagnostic::warning(
                    DiagnosticCode::W4011,
                    r,
                    "more than one wedge-enabled 'KeyInput' is active in app scope",
                ));
            }
        }

        for (st_id, st) in self.hir.stations.iter() {
            let mut station_wedges: Vec<TextRange> = Vec::new();
            for &bid in &st.behaviors {
                let bdef = &self.hir.station_behaviors[bid];
                if bdef.kind == "KeyInput" && bdef.props.iter().any(|(k, _, _)| k == "wedge") {
                    station_wedges.push(bdef.range);
                }
                self.check_behavior_def(WriterScope::Station(st_id), bid, bdef);
            }
            if !station_wedges.is_empty() && (!app_wedges.is_empty() || station_wedges.len() > 1) {
                let warn_from = if app_wedges.is_empty() { 1 } else { 0 };
                for &r in &station_wedges[warn_from..] {
                    self.diagnostics.push(Diagnostic::warning(
                        DiagnosticCode::W4011,
                        r,
                        format!(
                            "more than one wedge-enabled 'KeyInput' can be active simultaneously in station '{}'",
                            st.name
                        ),
                    ));
                }
            }
        }
    }

    fn check_behavior_def(&mut self, owner: WriterScope, bid: BehaviorId, bdef: &BehaviorDef) {
        let ctx = CheckCtx::pure_reactive();
        let desc = self.registry.behavior(&bdef.kind);

        if bdef.kind == "RecordStore" {
            self.check_record_store(owner, bid, bdef);
            return;
        }
        if bdef.kind == "CsvReader" {
            self.check_csv_reader(bdef);
            return;
        }
        if bdef.kind == "Folder" {
            self.check_folder_name(bdef);
        }

        for (pname, eid, prange) in &bdef.props {
            // Special handling for HttpStream.source (must reference an SSE endpoint)
            if bdef.kind == "HttpStream" && pname == "source" {
                let expr = &self.hir.exprs[*eid];
                if let ExprKind::Field { base, field } = &expr.kind
                    && let ExprKind::Symbol(ResolvedSymbol::Api(api_id)) =
                        &self.hir.exprs[*base].kind
                    && let Some(ep_id) = self.find_endpoint(*api_id, field)
                {
                    let ep = &self.hir.endpoints[ep_id];
                    if ep.method == "SSE" {
                        let item_ty = self.table.endpoint_response_tys[ep_id.as_usize()].clone();
                        self.stream_item_tys.insert((owner, bid), item_ty);
                        self.table.expr_tys.insert(*eid, Ty::SseEndpoint(ep_id));
                    } else {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2027,
                            *prange,
                            format!(
                                "'HttpStream.source' must reference an 'SSE' endpoint, found {} '{}.{}'",
                                ep.method, self.hir.apis[*api_id].name, ep.name
                            ),
                        ));
                    }
                    continue;
                }
                let ty = self.check_expr(*eid, None, &ctx);
                if !matches!(ty, Ty::SseEndpoint(_) | Ty::Error) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2027,
                        *prange,
                        "'HttpStream.source' must reference an 'SSE' endpoint",
                    ));
                }
                continue;
            }

            let expected = desc
                .and_then(|d| d.props.get(pname))
                .map(|p| parse_descriptor_ty(&p.ty));
            let actual = self.check_expr(*eid, expected.as_ref(), &ctx);
            if let Some(exp) = expected {
                self.expect_assignable(&actual, &exp, self.hir.exprs[*eid].range);
            }
        }
    }

    /// `RecordStore` (A-44): `file` is a plain name, `rows` is a state list of records whose
    /// element type becomes the store's `Row`, and stores sharing a file keep the same fields.
    fn check_record_store(&mut self, owner: WriterScope, bid: BehaviorId, bdef: &BehaviorDef) {
        let ctx = CheckCtx::pure_reactive();
        let mut file_name: Option<String> = None;
        let mut row_ty: Option<Ty> = None;
        for (pname, eid, prange) in &bdef.props {
            match pname.as_str() {
                "file" => {
                    let ty = self.check_expr(*eid, Some(&Ty::String), &ctx);
                    self.expect_assignable(&ty, &Ty::String, self.hir.exprs[*eid].range);
                    match &self.hir.exprs[*eid].kind {
                        ExprKind::StringLit { raw, interps, .. }
                            if interps.is_empty() && is_plain_store_name(raw) =>
                        {
                            file_name = Some(raw.clone());
                        }
                        ExprKind::StringLit { interps, .. } if !interps.is_empty() => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2050,
                                *prange,
                                "'file' must be fixed text without '{…}', so the records always go to the same file",
                            ));
                        }
                        ExprKind::StringLit { .. } => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2050,
                                *prange,
                                "'file' must be a plain name of letters, digits, '-' and '_', such as \"torque_checks\"",
                            ));
                        }
                        _ => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2050,
                                *prange,
                                "'file' must be a name in quotes, such as \"torque_checks\"",
                            ));
                        }
                    }
                }
                "rows" => {
                    let ty = self.check_expr(*eid, None, &ctx);
                    let is_place = self.is_state_place(*eid);
                    let elem = match &ty {
                        Ty::List(elem) if matches!(**elem, Ty::Record(_)) => Some((**elem).clone()),
                        Ty::Error => Some(Ty::Error),
                        _ => None,
                    };
                    match (is_place, elem) {
                        (true, Some(elem)) => row_ty = Some(elem),
                        (false, _) => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2050,
                                *prange,
                                "'rows' must be a 'local' or 'global' field that holds a list of records, such as local.records",
                            ));
                        }
                        (true, None) => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2050,
                                *prange,
                                format!(
                                    "'rows' must hold a list of records (List<{{ ... }}>), found '{}'",
                                    ty.display(self.hir)
                                ),
                            ));
                        }
                    }
                }
                "show" => {
                    let ty = self.check_expr(*eid, Some(&Ty::Int), &ctx);
                    self.expect_assignable(&ty, &Ty::Int, self.hir.exprs[*eid].range);
                }
                _ => {
                    self.check_expr(*eid, None, &ctx);
                }
            }
        }
        let Some(row) = row_ty else {
            return;
        };
        if let Some(file) = file_name
            && !matches!(row, Ty::Error)
        {
            match self.store_files.get(&file) {
                Some(first) if first != &row => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2050,
                        bdef.range,
                        format!(
                            "another record store already keeps \"{file}\" with different fields; use another 'file' name or the same record type"
                        ),
                    ));
                }
                Some(_) => {}
                None => {
                    self.store_files.insert(file, row.clone());
                }
            }
        }
        self.store_row_tys.insert((owner, bid), row);
    }

    /// `Folder.folder` (A-60): a plain name, so every client PC can say where that folder is.
    fn check_folder_name(&mut self, bdef: &BehaviorDef) {
        let Some((_, eid, prange)) = bdef.props.iter().find(|(n, _, _)| n == "folder") else {
            return;
        };
        if let ExprKind::StringLit { raw, interps, .. } = &self.hir.exprs[*eid].kind
            && interps.is_empty()
            && is_plain_store_name(raw)
        {
            return;
        }
        self.diagnostics.push(
            Diagnostic::error(
                DiagnosticCode::E2053,
                *prange,
                "'folder' must be a plain name in quotes, such as \"tester_logs\"",
            )
            .with_help(
                "It is a name, not a path. Each client PC says where the folder is, under [folders] in instancer.toml.",
            ),
        );
    }

    /// `CsvReader` (A-60): `rows` is a state list of records whose fields a cell can fill.
    fn check_csv_reader(&mut self, bdef: &BehaviorDef) {
        let ctx = CheckCtx::pure_reactive();
        for (pname, eid, prange) in &bdef.props {
            if pname != "rows" {
                let expected = self
                    .registry
                    .behavior(&bdef.kind)
                    .and_then(|d| d.props.get(pname))
                    .map(|p| parse_descriptor_ty(&p.ty));
                let ty = self.check_expr(*eid, expected.as_ref(), &ctx);
                if let Some(exp) = expected {
                    self.expect_assignable(&ty, &exp, self.hir.exprs[*eid].range);
                }
                continue;
            }
            let ty = self.check_expr(*eid, None, &ctx);
            let message = match &ty {
                Ty::Error => continue,
                _ if !self.is_state_place(*eid) => {
                    "'rows' must be a 'local' or 'global' field that holds a list of records, such as local.results".to_string()
                }
                Ty::List(elem) => match &**elem {
                    Ty::Record(fields) => {
                        match fields.iter().find(|(_, t)| !fits_in_a_cell(t)) {
                            None => continue,
                            Some((name, t)) => format!(
                                "the field '{name}' cannot come from a column: a cell is text, a number, yes or no, a time or one word of an enum, not '{}'",
                                t.display(self.hir)
                            ),
                        }
                    }
                    Ty::Error => continue,
                    _ => format!(
                        "'rows' must hold a list of records (List<{{ ... }}>), found '{}'",
                        ty.display(self.hir)
                    ),
                },
                _ => format!(
                    "'rows' must hold a list of records (List<{{ ... }}>), found '{}'",
                    ty.display(self.hir)
                ),
            };
            self.diagnostics
                .push(Diagnostic::error(DiagnosticCode::E2053, *prange, message));
        }
    }

    /// Whether `eid` is a writable state place (`local.x`, `global.x`, or a field path under one).
    fn is_state_place(&self, eid: ExprId) -> bool {
        let mut cur = eid;
        loop {
            match &self.hir.exprs[cur].kind {
                ExprKind::LocalField(_) | ExprKind::GlobalField(_) => return true,
                ExprKind::Field { base, .. } => cur = *base,
                _ => return false,
            }
        }
    }

    // ---- Station titles & layouts ----

    fn check_stations_layout(&mut self) {
        for (_, st) in self.hir.stations.iter() {
            if let Some(title_expr) = st.title {
                let ty = self.check_expr(title_expr, Some(&Ty::String), &CheckCtx::pure_reactive());
                self.expect_assignable(&ty, &Ty::String, self.hir.exprs[title_expr].range);
            }
            for &wid in &st.root_widgets {
                self.check_widget(wid, None);
            }
        }
    }

    fn check_widget(&mut self, wid: WidgetId, parent_row_ty: Option<&Ty>) {
        let w = &self.hir.widgets[wid];
        let desc = self.registry.widget(&w.kind);
        let provides_row = desc.is_some_and(|d| d.provides_row);

        // First infer row type from `rows:` if this widget provides a row scope (`DataTable`/`LogView`).
        let mut own_row_ty: Option<Ty> = None;
        if provides_row && let Some((_, rows_eid, _)) = w.args.iter().find(|(n, _, _)| n == "rows")
        {
            let mut rows_ctx = CheckCtx::pure_reactive();
            rows_ctx.row_ty = parent_row_ty.cloned();
            let rows_ty = self.check_expr(*rows_eid, None, &rows_ctx);
            match rows_ty {
                Ty::List(elem) => {
                    own_row_ty = Some((*elem).clone());
                }
                Ty::Error => {
                    own_row_ty = Some(Ty::Error);
                }
                other => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2001,
                        self.hir.exprs[*rows_eid].range,
                        format!(
                            "'rows' expects a List<T>, found '{}'",
                            other.display(self.hir)
                        ),
                    ));
                    own_row_ty = Some(Ty::Error);
                }
            }
            if let Some(ref rt) = own_row_ty {
                self.widget_row_tys.insert(wid, rt.clone());
            }
        }

        // Check all remaining props
        for (pname, eid, _) in &w.args {
            if provides_row && pname == "rows" {
                continue;
            }
            let mut ctx = CheckCtx::pure_reactive();
            ctx.row_ty = if provides_row {
                own_row_ty.clone().or_else(|| parent_row_ty.cloned())
            } else {
                parent_row_ty.cloned()
            };

            let expected = self
                .registry
                .widget_prop(&w.kind, pname)
                .map(|p| parse_descriptor_ty(&p.ty));
            let actual = self.check_expr(*eid, expected.as_ref(), &ctx);
            if let Some(exp) = expected {
                self.expect_assignable(&actual, &exp, self.hir.exprs[*eid].range);
            }
        }

        let child_row_ty = if provides_row {
            own_row_ty.as_ref().or(parent_row_ty)
        } else {
            parent_row_ty
        };
        for &cwid in &w.children {
            self.check_widget(cwid, child_row_ty);
        }
    }

    // ---- Event handlers & statements ----

    fn check_handler(&mut self, owner: WriterScope, hid: HandlerId) {
        let handler = match owner {
            WriterScope::App => &self.hir.app_handlers[hid],
            WriterScope::Station(_) => &self.hir.station_handlers[hid],
        };

        // 1. Trigger binder count & types (E4008 — skip if trigger itself failed resolution)
        let expected_binder_tys =
            self.trigger_binder_types(&handler.trigger, handler.trigger_range);
        if !matches!(handler.trigger, TriggerTarget::Error)
            && handler.binders.len() > expected_binder_tys.len()
        {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E4008,
                handler.trigger_range,
                format!(
                    "trigger provides at most {} binder(s), but {} were specified",
                    expected_binder_tys.len(),
                    handler.binders.len()
                ),
            ));
        }

        // 2. Policy checks (W4009 + policy args)
        if handler.policy_kind == "queue" && self.is_timer_tick(&handler.trigger) {
            self.diagnostics.push(Diagnostic::warning(
                DiagnosticCode::W4009,
                handler.policy_range.unwrap_or(handler.range),
                "'queue' policy on 'Timer.tick' risks unbounded backlog; prefer 'drop_if_busy'",
            ));
        }
        let guard_ctx = CheckCtx::pure_reactive();
        for (arg_name, eid, _) in &handler.policy_args {
            let expected = if arg_name.as_deref() == Some("feedback") {
                Some(Ty::BuiltinEnum(BuiltinEnumKind::Cue))
            } else {
                None
            };
            let actual = self.check_expr(*eid, expected.as_ref(), &guard_ctx);
            if let Some(exp) = expected {
                self.expect_assignable(&actual, &exp, self.hir.exprs[*eid].range);
            }
        }

        // 3. Push handler scope with typed binders
        self.push_scope();
        for (i, (bname, _)) in handler.binders.iter().enumerate() {
            let bty = expected_binder_tys.get(i).cloned().unwrap_or(Ty::Error);
            self.bind_var(bname.clone(), bty);
        }

        // 4. Guards (no await allowed; narrowing `is Pattern` binds typed vars for body)
        for cond in &handler.guards {
            self.check_condition(cond, &guard_ctx);
        }

        // 5. Body statements
        let is_station_exit =
            matches!(&handler.trigger, TriggerTarget::StationLifecycle(e) if e == "exit");
        let is_cancel_previous = handler.policy_kind == "cancel_previous";
        let body_ctx = CheckCtx::action(is_station_exit, is_cancel_previous);
        self.check_stmt_list(&handler.body, &body_ctx);

        self.pop_scope();
    }

    fn is_timer_tick(&self, trigger: &TriggerTarget) -> bool {
        match trigger {
            TriggerTarget::AppBehavior { behavior, event } => {
                event == "tick" && self.hir.app_behaviors[*behavior].kind == "Timer"
            }
            TriggerTarget::StationBehavior { behavior, event } => {
                event == "tick" && self.hir.station_behaviors[*behavior].kind == "Timer"
            }
            _ => false,
        }
    }

    fn trigger_binder_types(&mut self, trigger: &TriggerTarget, range: TextRange) -> Vec<Ty> {
        match trigger {
            TriggerTarget::AppLifecycle(ev) => match ev.as_str() {
                "start" => vec![],
                "error" => {
                    let mut fields = BTreeMap::new();
                    fields.insert("message".to_string(), Ty::String);
                    vec![Ty::Record(fields)]
                }
                other => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4008,
                        range,
                        format!("unknown app lifecycle trigger 'app.{other}'"),
                    ));
                    vec![]
                }
            },
            TriggerTarget::StationLifecycle(ev) => match ev.as_str() {
                "enter" | "exit" => vec![],
                other => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4008,
                        range,
                        format!("unknown station lifecycle trigger 'station.{other}'"),
                    ));
                    vec![]
                }
            },
            TriggerTarget::Change(place) => {
                let ty = self.place_type(place, range);
                vec![ty.clone(), ty]
            }
            TriggerTarget::AppBehavior { behavior, event } => {
                let kind = &self.hir.app_behaviors[*behavior].kind;
                self.behavior_trigger_binders(WriterScope::App, *behavior, kind, event, range)
            }
            TriggerTarget::StationBehavior { behavior, event } => {
                let bdef = &self.hir.station_behaviors[*behavior];
                self.behavior_trigger_binders(bdef.owner, *behavior, &bdef.kind, event, range)
            }
            TriggerTarget::Widget { widget, event } => {
                let w = &self.hir.widgets[*widget];
                if let Some(desc) = self.registry.widget(&w.kind) {
                    if let Some(tdesc) = desc.triggers.get(event) {
                        return tdesc
                            .binders
                            .iter()
                            .map(|b| {
                                if b.ty == "Row" {
                                    self.widget_row_tys
                                        .get(widget)
                                        .cloned()
                                        .unwrap_or(Ty::Error)
                                } else {
                                    parse_descriptor_ty(&b.ty)
                                }
                            })
                            .collect();
                    }
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4008,
                        range,
                        format!("widget '{}' has no trigger '{event}'", w.kind),
                    ));
                }
                vec![]
            }
            TriggerTarget::Error => vec![],
        }
    }

    fn behavior_trigger_binders(
        &mut self,
        owner: WriterScope,
        bid: BehaviorId,
        kind: &str,
        event: &str,
        range: TextRange,
    ) -> Vec<Ty> {
        if let Some(desc) = self.registry.behavior(kind) {
            if let Some(tdesc) = desc.triggers.get(event) {
                return tdesc
                    .binders
                    .iter()
                    .map(|b| {
                        if b.ty == "StreamItem" {
                            self.stream_item_tys
                                .get(&(owner, bid))
                                .cloned()
                                .unwrap_or(Ty::Error)
                        } else {
                            parse_descriptor_ty(&b.ty)
                        }
                    })
                    .collect();
            }
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E4008,
                range,
                format!("behavior '{kind}' has no trigger '{event}'"),
            ));
        }
        vec![]
    }

    fn check_condition(&mut self, cond: &ConditionHir, ctx: &CheckCtx) {
        let mut cond_ctx = ctx.clone();
        cond_ctx.allow_await = false;
        if let Some(pat) = cond.pattern {
            let scrut_ty = self.check_expr(cond.expr, None, &cond_ctx);
            self.bind_pattern(pat, &scrut_ty);
        } else {
            let ty = self.check_expr(cond.expr, Some(&Ty::Bool), &cond_ctx);
            self.expect_assignable(&ty, &Ty::Bool, self.hir.exprs[cond.expr].range);
        }
    }

    fn check_stmt_list(&mut self, stmts: &[StmtId], ctx: &CheckCtx) {
        self.push_scope();
        let mut terminated = false;
        for &sid in stmts {
            let stmt = &self.hir.stmts[sid];
            if terminated {
                self.diagnostics.push(Diagnostic::warning(
                    DiagnosticCode::W4004,
                    stmt.range,
                    "unreachable statement after 'goto' or 'stop'",
                ));
                // Report once per unreachable tail? Checking once per statement makes each clear.
            }
            let ends_here = self.check_stmt(sid, ctx);
            if ends_here {
                terminated = true;
            }
        }
        self.pop_scope();
    }

    /// Type-checks a statement and returns `true` if it unconditionally terminates the current run.
    fn check_stmt(&mut self, sid: StmtId, ctx: &CheckCtx) -> bool {
        let stmt = &self.hir.stmts[sid];
        match &stmt.kind {
            StmtKind::SubEvent { branches } => {
                for br in branches {
                    self.push_scope();
                    if let Some(conds) = &br.conditions {
                        for c in conds {
                            self.check_condition(c, ctx);
                        }
                    }
                    self.check_stmt_list(&br.body, ctx);
                    self.pop_scope();
                }
                false
            }
            StmtKind::Set { place, op, value } => {
                let place_ty = self.place_type(place, stmt.range);
                match op.as_str() {
                    "=" => {
                        let val_ty = self.check_expr(*value, Some(&place_ty), ctx);
                        self.expect_assignable(&val_ty, &place_ty, self.hir.exprs[*value].range);
                    }
                    "+=" => {
                        let val_ty = self.check_expr(*value, Some(&place_ty), ctx);
                        let valid = matches!(
                            (&place_ty, &val_ty),
                            (Ty::Error, _)
                                | (_, Ty::Error)
                                | (Ty::Int, Ty::Int)
                                | (Ty::Float, Ty::Int | Ty::Float)
                                | (Ty::String, Ty::String)
                                | (Ty::Duration, Ty::Duration)
                        ) || matches!((&place_ty, &val_ty), (Ty::List(_), Ty::List(_)) if is_assignable(&val_ty, &place_ty));
                        if !valid {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2004,
                                stmt.range,
                                format!(
                                    "operator '+=' cannot be applied to '{}' and '{}'",
                                    place_ty.display(self.hir),
                                    val_ty.display(self.hir)
                                ),
                            ));
                        }
                    }
                    "-=" => {
                        let val_ty = self.check_expr(*value, Some(&place_ty), ctx);
                        let valid = matches!(
                            (&place_ty, &val_ty),
                            (Ty::Error, _)
                                | (_, Ty::Error)
                                | (Ty::Int, Ty::Int)
                                | (Ty::Float, Ty::Int | Ty::Float)
                                | (Ty::Duration, Ty::Duration)
                        );
                        if !valid {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2004,
                                stmt.range,
                                format!(
                                    "operator '-=' cannot be applied to '{}' and '{}'",
                                    place_ty.display(self.hir),
                                    val_ty.display(self.hir)
                                ),
                            ));
                        }
                    }
                    _ => {}
                }
                false
            }
            StmtKind::Reset { place } => {
                self.place_type(place, stmt.range);
                false
            }
            StmtKind::Let { name, ty, value } => {
                let declared = ty.as_ref().map(|tr| resolve_type_ref(self.hir, tr));
                let val_ty = self.check_expr(*value, declared.as_ref(), ctx);
                let final_ty = if let Some(exp) = declared {
                    self.expect_assignable(&val_ty, &exp, self.hir.exprs[*value].range);
                    exp
                } else {
                    val_ty
                };
                if !name.is_empty() {
                    self.bind_var(name.clone(), final_ty);
                }
                false
            }
            StmtKind::Goto { .. } => {
                if ctx.in_station_exit {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4002,
                        stmt.range,
                        "'goto' is forbidden inside 'station.exit'",
                    ));
                }
                true
            }
            StmtKind::Wait(dur_eid) => {
                if ctx.in_station_exit {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4001,
                        stmt.range,
                        "'wait' is forbidden in 'station.exit' (exit handlers must be synchronous)",
                    ));
                }
                let ty = self.check_expr(*dur_eid, Some(&Ty::Duration), ctx);
                self.expect_assignable(&ty, &Ty::Duration, self.hir.exprs[*dur_eid].range);
                false
            }
            StmtKind::Stop => true,
            StmtKind::For {
                binder,
                iterable,
                body,
            } => {
                let iter_ty = self.check_expr(*iterable, None, ctx);
                let elem_ty = match iter_ty {
                    Ty::List(inner) => (*inner).clone(),
                    Ty::Error => Ty::Error,
                    other => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2001,
                            self.hir.exprs[*iterable].range,
                            format!(
                                "'for' expects a List<T>, found '{}'",
                                other.display(self.hir)
                            ),
                        ));
                        Ty::Error
                    }
                };
                self.push_scope();
                if !binder.is_empty() {
                    self.bind_var(binder.clone(), elem_ty);
                }
                self.check_stmt_list(body, ctx);
                self.pop_scope();
                false
            }
            StmtKind::Match { scrutinee, arms } => {
                let scrut_ty = self.check_expr(*scrutinee, None, ctx);
                let pat_ids: Vec<PatId> = arms.iter().map(|(p, _)| *p).collect();
                let buttons = self.check_alert_answers(*scrutinee, &pat_ids);
                exhaustiveness::check_match(
                    self.hir,
                    &scrut_ty,
                    buttons.as_deref(),
                    &pat_ids,
                    stmt.range,
                    false,
                    self.diagnostics,
                );
                for (pat_id, arm_stmts) in arms {
                    self.push_scope();
                    self.bind_pattern(*pat_id, &scrut_ty);
                    self.check_stmt_list(arm_stmts, ctx);
                    self.pop_scope();
                }
                false
            }
            StmtKind::Expr(eid) => {
                let ty = self.check_expr(*eid, None, ctx);
                // A file or a record that cannot be saved says so by itself, and the event stops
                // there (A-82). What a server says is the app's to handle.
                if matches!(&ty, Ty::Result { err, .. } if **err != Ty::BuiltinEnum(BuiltinEnumKind::FileError))
                {
                    self.diagnostics.push(Diagnostic::warning(
                        DiagnosticCode::W4006,
                        stmt.range,
                        "unused 'Result' value; handle Ok/Err with 'match'",
                    ));
                }
                false
            }
        }
    }

    fn place_type(&mut self, place: &PlaceTarget, range: TextRange) -> Ty {
        let (mut cur_ty, fields) = match place {
            PlaceTarget::Global { slot, fields } => {
                (self.table.global_tys[slot.as_usize()].clone(), fields)
            }
            PlaceTarget::Local { slot, fields } => {
                (self.table.local_tys[slot.as_usize()].clone(), fields)
            }
            PlaceTarget::Error => return Ty::Error,
        };
        for f in fields {
            cur_ty = match cur_ty {
                Ty::Record(map) => match map.get(f) {
                    Some(ft) => ft.clone(),
                    None => {
                        let help =
                            match crate::diag::did_you_mean(f, map.keys().map(String::as_str)) {
                                Some(best) => format!("Did you mean `.{best}`?"),
                                None => {
                                    let known: Vec<&str> = map.keys().map(String::as_str).collect();
                                    format!("Its fields are: {}.", known.join(", "))
                                }
                            };
                        self.diagnostics.push(
                            Diagnostic::error(
                                DiagnosticCode::E2002,
                                range,
                                format!("record has no field '{f}'"),
                            )
                            .with_help(help),
                        );
                        return Ty::Error;
                    }
                },
                Ty::Error => return Ty::Error,
                other => {
                    let mut d = Diagnostic::error(
                        DiagnosticCode::E2002,
                        range,
                        format!("type '{}' has no field '{f}'", other.display(self.hir)),
                    );
                    if matches!(other, Ty::Opt(_)) {
                        d = d.with_help(
                            "It can be empty. Set the whole record instead, or `match` it first.",
                        );
                    }
                    self.diagnostics.push(d);
                    return Ty::Error;
                }
            };
        }
        cur_ty
    }

    // ---- Bidirectional expression checking ----

    fn check_expr(&mut self, eid: ExprId, expected: Option<&Ty>, ctx: &CheckCtx) -> Ty {
        let ty = self.check_expr_inner(eid, expected, ctx);
        self.table.expr_tys.insert(eid, ty.clone());
        ty
    }

    fn check_expr_inner(&mut self, eid: ExprId, expected: Option<&Ty>, ctx: &CheckCtx) -> Ty {
        let expr = &self.hir.exprs[eid];
        let range = expr.range;
        match &expr.kind {
            ExprKind::Literal(raw) => match raw.as_str() {
                "true" | "false" => Ty::Bool,
                "none" => {
                    if let Some(Ty::Opt(inner)) = expected {
                        Ty::Opt(inner.clone())
                    } else {
                        Ty::NoneLit
                    }
                }
                s if s.ends_with("ms")
                    || s.ends_with('s')
                    || s.ends_with('m')
                    || s.ends_with('h') =>
                {
                    Ty::Duration
                }
                s if !s.starts_with("0x")
                    && !s.starts_with("0X")
                    && (s.contains('.') || s.contains('e') || s.contains('E')) =>
                {
                    Ty::Float
                }
                s => {
                    if let Some(val) = parse_int_literal(s) {
                        if !(MIN_SAFE_INT..=MAX_SAFE_INT).contains(&val) {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2006,
                                range,
                                format!(
                                    "integer literal '{s}' exceeds 53-bit safe integer range (±(2^53 - 1))"
                                ),
                            ));
                        }
                    } else {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2006,
                            range,
                            format!("integer literal '{s}' exceeds 53-bit safe integer range"),
                        ));
                    }
                    Ty::Int
                }
            },
            ExprKind::StringLit { interps, .. } => {
                for &ie in interps {
                    self.check_expr(ie, None, ctx);
                }
                Ty::String
            }
            ExprKind::ConfigField(slot) => self.table.config_tys[slot.as_usize()].clone(),
            ExprKind::GlobalField(slot) => self.table.global_tys[slot.as_usize()].clone(),
            ExprKind::LocalField(slot) => self.table.local_tys[slot.as_usize()].clone(),
            ExprKind::ScopeRoot(_) | ExprKind::Error => Ty::Error,
            ExprKind::Symbol(sym) => match sym {
                ResolvedSymbol::LocalBinding(name) => self.lookup_var(name).unwrap_or(Ty::Error),
                ResolvedSymbol::Row => ctx.row_ty.clone().unwrap_or(Ty::Error),
                ResolvedSymbol::Enum(id) => Ty::Enum(*id),
                ResolvedSymbol::BuiltinEnum(name) => {
                    BuiltinEnumKind::from_name(name).map_or(Ty::Error, Ty::BuiltinEnum)
                }
                // A named widget is a value only where a descriptor expects `Widget`.
                ResolvedSymbol::Widget(_) if matches!(unwrap_opt(expected), Some(Ty::Widget)) => {
                    Ty::Widget
                }
                // So is a behavior, where a descriptor expects `Behavior<Kind>` (A-60).
                ResolvedSymbol::AppBehavior(bid)
                    if matches!(unwrap_opt(expected), Some(Ty::Behavior(_))) =>
                {
                    Ty::Behavior(self.hir.app_behaviors[*bid].kind.clone())
                }
                ResolvedSymbol::StationBehavior(bid)
                    if matches!(unwrap_opt(expected), Some(Ty::Behavior(_))) =>
                {
                    Ty::Behavior(self.hir.station_behaviors[*bid].kind.clone())
                }
                ResolvedSymbol::Error => Ty::Error,
                other => {
                    self.not_a_value(other, range);
                    Ty::Error
                }
            },
            ExprKind::Field { base, field } => self.check_field_expr(*base, field, range, ctx),
            ExprKind::Call { callee, args } => {
                self.check_call_expr(*callee, args, range, false, ctx)
            }
            ExprKind::Await(inner) => {
                if ctx.in_station_exit {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4001,
                        range,
                        "'await' is forbidden in 'station.exit' (exit handlers must be synchronous)",
                    ));
                } else if !ctx.allow_await {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E4007,
                        range,
                        "'await' is only allowed inside event actions",
                    ));
                }
                match &self.hir.exprs[*inner].kind {
                    ExprKind::Call { callee, args } => {
                        let ty = self.check_call_expr(*callee, args, range, true, ctx);
                        self.table.expr_tys.insert(*inner, ty.clone());
                        ty
                    }
                    _ => {
                        let inner_ty = self.check_expr(*inner, None, ctx);
                        if !matches!(inner_ty, Ty::Error) {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2005,
                                range,
                                "'await' requires an async endpoint or behavior action call",
                            ));
                        }
                        Ty::Error
                    }
                }
            }
            ExprKind::Index { base, index } => {
                let base_ty = self.check_expr(*base, None, ctx);
                match base_ty {
                    Ty::List(elem) => {
                        let idx_ty = self.check_expr(*index, Some(&Ty::Int), ctx);
                        self.expect_assignable(&idx_ty, &Ty::Int, self.hir.exprs[*index].range);
                        match *elem {
                            Ty::Opt(_) => *elem,
                            other => Ty::Opt(Box::new(other)),
                        }
                    }
                    Ty::Map(val) => {
                        let idx_ty = self.check_expr(*index, Some(&Ty::String), ctx);
                        self.expect_assignable(&idx_ty, &Ty::String, self.hir.exprs[*index].range);
                        match *val {
                            Ty::Opt(_) => *val,
                            other => Ty::Opt(Box::new(other)),
                        }
                    }
                    Ty::Json => {
                        self.check_expr(*index, None, ctx);
                        Ty::Opt(Box::new(Ty::Json))
                    }
                    Ty::Error => {
                        self.check_expr(*index, None, ctx);
                        Ty::Error
                    }
                    other => {
                        self.check_expr(*index, None, ctx);
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2004,
                            range,
                            format!("cannot index into type '{}'", other.display(self.hir)),
                        ));
                        Ty::Error
                    }
                }
            }
            ExprKind::Unary { op, expr: inner } => match op.as_str() {
                "not" => {
                    let t = self.check_expr(*inner, Some(&Ty::Bool), ctx);
                    self.expect_assignable(&t, &Ty::Bool, self.hir.exprs[*inner].range);
                    Ty::Bool
                }
                "-" => {
                    let t = self.check_expr(*inner, expected, ctx);
                    match t {
                        Ty::Int => Ty::Int,
                        Ty::Float => Ty::Float,
                        Ty::Error => Ty::Error,
                        other => {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2004,
                                range,
                                format!(
                                    "unary '-' cannot be applied to '{}'",
                                    other.display(self.hir)
                                ),
                            ));
                            Ty::Error
                        }
                    }
                }
                _ => Ty::Error,
            },
            ExprKind::Binary { lhs, op, rhs } => self.check_binary(*lhs, op, *rhs, range, ctx),
            ExprKind::If {
                cond,
                then_branch,
                else_branch,
            } => {
                let cty = self.check_expr(*cond, Some(&Ty::Bool), ctx);
                self.expect_assignable(&cty, &Ty::Bool, self.hir.exprs[*cond].range);
                let tty = self.check_expr(*then_branch, expected, ctx);
                let ety = self.check_expr(*else_branch, expected.or(Some(&tty)), ctx);
                if let Some(u) = unify_types(&tty, &ety) {
                    u
                } else {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2001,
                        range,
                        format!(
                            "'if' branches have incompatible types: '{}' and '{}'",
                            tty.display(self.hir),
                            ety.display(self.hir)
                        ),
                    ));
                    Ty::Error
                }
            }
            ExprKind::Match { scrutinee, arms } => {
                let scrut_ty = self.check_expr(*scrutinee, None, ctx);
                let pat_ids: Vec<PatId> = arms.iter().map(|(p, _)| *p).collect();
                let buttons = self.check_alert_answers(*scrutinee, &pat_ids);
                exhaustiveness::check_match(
                    self.hir,
                    &scrut_ty,
                    buttons.as_deref(),
                    &pat_ids,
                    range,
                    true,
                    self.diagnostics,
                );
                let mut result_ty: Option<Ty> = None;
                for (pat_id, val_eid) in arms {
                    self.push_scope();
                    self.bind_pattern(*pat_id, &scrut_ty);
                    let arm_ty = self.check_expr(*val_eid, expected.or(result_ty.as_ref()), ctx);
                    self.pop_scope();
                    if let Some(prev) = &result_ty {
                        if let Some(u) = unify_types(prev, &arm_ty) {
                            result_ty = Some(u);
                        } else {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2001,
                                self.hir.exprs[*val_eid].range,
                                format!(
                                    "match arm type '{}' does not match previous arm type '{}'",
                                    arm_ty.display(self.hir),
                                    prev.display(self.hir)
                                ),
                            ));
                        }
                    } else {
                        result_ty = Some(arm_ty);
                    }
                }
                result_ty.unwrap_or(Ty::Unit)
            }
            ExprKind::List(elems) => {
                let exp_elem = match unwrap_opt(expected) {
                    Some(Ty::List(inner)) => Some(inner.as_ref()),
                    _ => None,
                };
                if elems.is_empty() {
                    return Ty::List(Box::new(exp_elem.cloned().unwrap_or(Ty::Error)));
                }
                let mut elem_ty: Option<Ty> = exp_elem.cloned();
                for &el in elems {
                    let t = self.check_expr(el, elem_ty.as_ref(), ctx);
                    if let Some(ref cur) = elem_ty {
                        if !is_assignable(&t, cur) {
                            if let Some(u) = unify_types(cur, &t) {
                                elem_ty = Some(u);
                            } else {
                                self.expect_assignable(&t, cur, self.hir.exprs[el].range);
                            }
                        }
                    } else {
                        elem_ty = Some(t);
                    }
                }
                Ty::List(Box::new(elem_ty.unwrap_or(Ty::Error)))
            }
            ExprKind::Record(entries) => {
                let unwrapped = unwrap_opt(expected);
                match unwrapped {
                    Some(Ty::Map(val_exp)) => {
                        for (_, val_eid) in entries {
                            let vt = self.check_expr(*val_eid, Some(val_exp), ctx);
                            self.expect_assignable(&vt, val_exp, self.hir.exprs[*val_eid].range);
                        }
                        Ty::Map(val_exp.clone())
                    }
                    Some(Ty::Record(exp_fields)) => {
                        let mut actual = BTreeMap::new();
                        for (k, val_eid) in entries {
                            let fexp = exp_fields.get(k);
                            let vt = self.check_expr(*val_eid, fexp, ctx);
                            actual.insert(k.clone(), vt);
                        }
                        Ty::Record(actual)
                    }
                    Some(Ty::Span) => {
                        let mut actual = BTreeMap::new();
                        for (k, val_eid) in entries {
                            let vt = self.check_expr(*val_eid, Some(&Ty::Int), ctx);
                            actual.insert(k.clone(), vt);
                        }
                        Ty::Record(actual)
                    }
                    _ => {
                        let mut actual = BTreeMap::new();
                        for (k, val_eid) in entries {
                            let vt = self.check_expr(*val_eid, None, ctx);
                            actual.insert(k.clone(), vt);
                        }
                        Ty::Record(actual)
                    }
                }
            }
        }
    }

    fn check_field_expr(
        &mut self,
        base_id: ExprId,
        field: &str,
        range: TextRange,
        ctx: &CheckCtx,
    ) -> Ty {
        // Check special symbol receivers first (Enum.Variant, Api.endpoint, EventLabel.busy, Behavior.expr)
        match &self.hir.exprs[base_id].kind {
            ExprKind::Symbol(ResolvedSymbol::Enum(enum_id)) => {
                return Ty::Enum(*enum_id);
            }
            ExprKind::Symbol(ResolvedSymbol::BuiltinEnum(ename)) => {
                if let Some(kind) = BuiltinEnumKind::from_name(ename) {
                    if !kind.has_variant(field) {
                        let mut d = Diagnostic::error(
                            DiagnosticCode::E2002,
                            range,
                            format!("unknown variant '{field}' on built-in enum '{ename}'"),
                        );
                        let names = kind.variants();
                        if let Some(best) =
                            crate::diag::did_you_mean(field, names.iter().map(|(n, _)| *n))
                        {
                            d = d.with_help(format!("Did you mean `{ename}.{best}`?"));
                        }
                        self.diagnostics.push(d);
                    }
                    return Ty::BuiltinEnum(kind);
                }
                return Ty::Error;
            }
            ExprKind::Symbol(ResolvedSymbol::Api(api_id)) => {
                if let Some(ep_id) = self.find_endpoint(*api_id, field)
                    && self.hir.endpoints[ep_id].method == "SSE"
                {
                    return Ty::SseEndpoint(ep_id);
                }
                return Ty::Error;
            }
            ExprKind::Symbol(ResolvedSymbol::EventLabel(_, _)) => {
                if field == "busy" {
                    return Ty::Bool;
                }
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2002,
                    range,
                    format!("event label only exposes '.busy', not '.{field}'"),
                ));
                return Ty::Error;
            }
            ExprKind::Symbol(ResolvedSymbol::AppBehavior(bid)) => {
                let kind = &self.hir.app_behaviors[*bid].kind;
                return self.behavior_expr_ty(kind, field, range);
            }
            ExprKind::Symbol(ResolvedSymbol::StationBehavior(bid)) => {
                let kind = &self.hir.station_behaviors[*bid].kind;
                return self.behavior_expr_ty(kind, field, range);
            }
            ExprKind::Symbol(ResolvedSymbol::Widget(wid)) => {
                let desc = self.registry.widget(&self.hir.widgets[*wid].kind);
                if let Some(e) = desc.and_then(|d| d.expressions.get(field)) {
                    return parse_descriptor_ty(&e.ty);
                }
                self.widget_has_no(*wid, field, false, range);
                return Ty::Error;
            }
            ExprKind::Symbol(ResolvedSymbol::Singleton(name)) => {
                self.diagnostics.push(
                    Diagnostic::error(
                        DiagnosticCode::E2002,
                        range,
                        format!("'{name}.{field}' is something to do, not a value"),
                    )
                    .with_help(format!(
                        "Write what to say in brackets: `{name}.{field}(…)`."
                    )),
                );
                return Ty::Error;
            }
            _ => {}
        }

        let base_ty = self.check_expr(base_id, None, ctx);
        match base_ty {
            Ty::Record(fields) => {
                if let Some(fty) = fields.get(field) {
                    fty.clone()
                } else {
                    let mut d = Diagnostic::error(
                        DiagnosticCode::E2002,
                        range,
                        format!("record has no field '{field}'"),
                    );
                    if let Some(best) =
                        crate::diag::did_you_mean(field, fields.keys().map(String::as_str))
                    {
                        d = d.with_help(format!("Did you mean `.{best}`?"));
                    } else {
                        let known: Vec<&str> = fields.keys().map(String::as_str).collect();
                        d = d.with_help(format!("Its fields are: {}.", known.join(", ")));
                    }
                    self.diagnostics.push(d);
                    Ty::Error
                }
            }
            Ty::BuiltinEnum(k) if k.has_message_field() && field == "message" => Ty::String,
            Ty::File => match field {
                "name" => Ty::String,
                "size" => Ty::Int,
                "mime" => Ty::Opt(Box::new(Ty::String)),
                "modified" => Ty::Opt(Box::new(Ty::Timestamp)),
                "folder" => Ty::String,
                _ => {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2002,
                        range,
                        format!("'File' has no field '{field}'"),
                    ));
                    Ty::Error
                }
            },
            Ty::Error => Ty::Error,
            other => {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2002,
                    range,
                    format!("type '{}' has no field '{field}'", other.display(self.hir)),
                ));
                Ty::Error
            }
        }
    }

    /// A name that cannot stand where a value is wanted, such as `now` without its brackets.
    fn not_a_value(&mut self, sym: &ResolvedSymbol, range: TextRange) {
        let (what, help) = match sym {
            ResolvedSymbol::BuiltinFunction(name) => (
                format!("'{name}' is a function"),
                format!("Call it with brackets: `{name}(…)`."),
            ),
            ResolvedSymbol::BuiltinConstructor(name) => (
                format!("'{name}' needs a value"),
                format!("Write it in brackets: `{name}(…)`."),
            ),
            ResolvedSymbol::Widget(wid) => {
                let w = &self.hir.widgets[*wid];
                (
                    format!(
                        "'{}' is a {} on the screen",
                        w.id.as_deref().unwrap_or(""),
                        w.kind
                    ),
                    "Use the value it is bound to, such as `local.name`.".to_string(),
                )
            }
            ResolvedSymbol::EventLabel(..) => (
                "this is the name of an event".to_string(),
                "Events only have `.busy`.".to_string(),
            ),
            ResolvedSymbol::AppBehavior(bid) => self.behavior_words(&self.hir.app_behaviors[*bid]),
            ResolvedSymbol::StationBehavior(bid) => {
                self.behavior_words(&self.hir.station_behaviors[*bid])
            }
            ResolvedSymbol::Singleton(name) => (
                format!("'{name}' is something to use"),
                format!("Say what it should do, such as `{name}.…(…)`."),
            ),
            ResolvedSymbol::Api(_) => (
                "this is the name of a server".to_string(),
                "Name one of its requests: `await Api.request(…)`.".to_string(),
            ),
            _ => return,
        };
        self.diagnostics.push(
            Diagnostic::error(DiagnosticCode::E2001, range, format!("{what}, not a value"))
                .with_help(help),
        );
    }

    fn behavior_words(&self, b: &BehaviorDef) -> (String, String) {
        let known: Vec<String> = self
            .registry
            .behavior(&b.kind)
            .map(|d| d.expressions.keys())
            .into_iter()
            .flatten()
            .map(|e| format!("`{}.{e}`", b.name))
            .collect();
        (
            format!("'{}' is a {}", b.name, b.kind),
            if known.is_empty() {
                "It has no values to read.".to_string()
            } else {
                format!("It has these values: {}.", known.join(", "))
            },
        )
    }

    fn widget_has_no(&mut self, wid: WidgetId, field: &str, called: bool, range: TextRange) {
        let w = &self.hir.widgets[wid];
        let kind = &w.kind;
        let desc = self.registry.widget(kind);
        let name = w.id.as_deref().unwrap_or("name");
        let can_do = desc.is_some_and(|d| d.actions.contains_key(field));
        let listed: Vec<String> = match desc {
            Some(d) if called => {
                let call = |(a, d): (&String, &ActionDescriptor)| {
                    let inside = if d.args.is_empty() { "" } else { "…" };
                    format!("`{name}.{a}({inside})`")
                };
                d.actions.iter().map(call).collect()
            }
            Some(d) => {
                let read = |e: &String| format!("`{name}.{e}`");
                d.expressions.keys().map(read).collect()
            }
            None => Vec::new(),
        };
        let help = match listed.as_slice() {
            _ if !called && can_do => {
                format!("This is something to do: write `{name}.{field}()` in an event.")
            }
            all if called && !all.is_empty() => format!("What it can do: {}.", all.join(", ")),
            all if !all.is_empty() => format!("What can be read of it: {}.", all.join(", ")),
            _ => "Widgets show values and start events. Change the value the widget shows, such as `local.name`.".to_string(),
        };
        self.diagnostics.push(
            Diagnostic::error(
                DiagnosticCode::E2002,
                range,
                format!("a {kind} has no '{field}' to use here"),
            )
            .with_help(help),
        );
    }

    fn behavior_expr_ty(&mut self, kind: &str, field: &str, range: TextRange) -> Ty {
        if let Some(desc) = self.registry.behavior(kind) {
            if let Some(expr_desc) = desc.expressions.get(field) {
                return parse_descriptor_ty(&expr_desc.ty);
            }
            let mut d = Diagnostic::error(
                DiagnosticCode::E2002,
                range,
                format!("behavior '{kind}' has no readable property '{field}'"),
            );
            if desc.actions.contains_key(field) {
                d = d.with_help(format!("`{field}` is an action: write `{field}(…)`."));
            }
            self.diagnostics.push(d);
        }
        Ty::Error
    }

    fn check_call_expr(
        &mut self,
        callee_id: ExprId,
        args: &[ExprId],
        range: TextRange,
        is_awaited: bool,
        ctx: &CheckCtx,
    ) -> Ty {
        match &self.hir.exprs[callee_id].kind {
            // 1. Built-in functions: `len`, `trim`, `format_time`, `now`, ...
            ExprKind::Symbol(ResolvedSymbol::BuiltinFunction(fname)) => {
                if is_awaited {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2005,
                        range,
                        format!("built-in function '{fname}' is synchronous and cannot be awaited"),
                    ));
                }
                self.check_builtin_call(fname, args, range, ctx)
            }
            // 2. Built-in constructors (`Some(x)`, `Ok(x)`, `Err(e)`)
            ExprKind::Symbol(ResolvedSymbol::BuiltinConstructor(cname)) => {
                if is_awaited {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2005,
                        range,
                        format!("constructor '{cname}' cannot be awaited"),
                    ));
                }
                let arg_tys: Vec<Ty> = args
                    .iter()
                    .map(|&a| self.check_expr(a, None, ctx))
                    .collect();
                match cname.as_str() {
                    "Some" if arg_tys.len() == 1 => Ty::Opt(Box::new(arg_tys[0].clone())),
                    "Ok" if arg_tys.len() == 1 => Ty::Result {
                        ok: Box::new(arg_tys[0].clone()),
                        err: Box::new(Ty::Error),
                    },
                    "Err" if arg_tys.len() == 1 => Ty::Result {
                        ok: Box::new(Ty::Error),
                        err: Box::new(arg_tys[0].clone()),
                    },
                    _ => Ty::Error,
                }
            }
            // 3. Method / endpoint call (`Api.endpoint(...)`, `behavior.action(...)`, `singleton.action(...)`, `json.get(...)`)
            ExprKind::Field { base, field } => {
                let base_id = *base;
                let method_name = field.clone();
                match &self.hir.exprs[base_id].kind {
                    // API endpoint call: `Mes.scan(req)`
                    ExprKind::Symbol(ResolvedSymbol::Api(api_id)) => {
                        let Some(ep_id) = self.find_endpoint(*api_id, &method_name) else {
                            for &a in args {
                                self.check_expr(a, None, ctx);
                            }
                            return Ty::Error;
                        };
                        let ep = &self.hir.endpoints[ep_id];
                        // E2027: SSE endpoints cannot be called directly
                        if ep.method == "SSE" {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2027,
                                range,
                                format!(
                                    "SSE endpoint '{}.{}' can only be used via 'HttpStream.source', not called directly",
                                    self.hir.apis[*api_id].name, ep.name
                                ),
                            ));
                            for &a in args {
                                self.check_expr(a, None, ctx);
                            }
                            return Ty::Error;
                        }
                        if !is_awaited {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2005,
                                range,
                                format!(
                                    "HTTP endpoint '{}.{}' is async and must be called with 'await'",
                                    self.hir.apis[*api_id].name, ep.name
                                ),
                            ));
                        }
                        // W4005: cancel_previous + non-idempotent endpoint
                        if ctx.in_cancel_previous
                            && !self.table.endpoint_idempotent[ep_id.as_usize()]
                        {
                            self.diagnostics.push(Diagnostic::warning(
                                DiagnosticCode::W4005,
                                range,
                                format!(
                                    "'cancel_previous' handler calls non-idempotent endpoint '{}.{}' ({}); cancelling the client will not undo server side effects",
                                    self.hir.apis[*api_id].name, ep.name, ep.method
                                ),
                            ));
                        }
                        let ptys = self.table.endpoint_param_tys[ep_id.as_usize()].clone();
                        if args.len() != ptys.len() {
                            self.diagnostics.push(Diagnostic::error(
                                DiagnosticCode::E2003,
                                range,
                                format!(
                                    "endpoint '{}.{}' expects {} argument(s), got {}",
                                    self.hir.apis[*api_id].name,
                                    ep.name,
                                    ptys.len(),
                                    args.len()
                                ),
                            ));
                        }
                        for (i, &a) in args.iter().enumerate() {
                            let exp = ptys.get(i);
                            let aty = self.check_expr(a, exp, ctx);
                            if let Some(e) = exp {
                                self.expect_assignable(&aty, e, self.hir.exprs[a].range);
                            }
                        }
                        let resp_ty = self.table.endpoint_response_tys[ep_id.as_usize()].clone();
                        Ty::Result {
                            ok: Box::new(resp_ty),
                            err: Box::new(Ty::BuiltinEnum(BuiltinEnumKind::HttpError)),
                        }
                    }
                    // App / station / singleton behavior actions
                    ExprKind::Symbol(ResolvedSymbol::AppBehavior(bid)) => {
                        let kind = self.hir.app_behaviors[*bid].kind.clone();
                        let row = self.store_row_tys.get(&(WriterScope::App, *bid)).cloned();
                        self.check_behavior_action(
                            ActionOwner {
                                kind: &kind,
                                row_ty: row.as_ref(),
                            },
                            &method_name,
                            args,
                            range,
                            is_awaited,
                            ctx,
                        )
                    }
                    ExprKind::Symbol(ResolvedSymbol::StationBehavior(bid)) => {
                        let kind = self.hir.station_behaviors[*bid].kind.clone();
                        let owner = self.hir.station_behaviors[*bid].owner;
                        let row = self.store_row_tys.get(&(owner, *bid)).cloned();
                        self.check_behavior_action(
                            ActionOwner {
                                kind: &kind,
                                row_ty: row.as_ref(),
                            },
                            &method_name,
                            args,
                            range,
                            is_awaited,
                            ctx,
                        )
                    }
                    ExprKind::Symbol(ResolvedSymbol::Singleton(sname)) => {
                        let kind = self
                            .registry
                            .singleton(sname)
                            .map(|d| d.kind.clone())
                            .unwrap_or_default();
                        self.check_behavior_action(
                            ActionOwner {
                                kind: &kind,
                                row_ty: None,
                            },
                            &method_name,
                            args,
                            range,
                            is_awaited,
                            ctx,
                        )
                    }
                    ExprKind::Symbol(ResolvedSymbol::Widget(wid)) => {
                        let kind = &self.hir.widgets[*wid].kind;
                        let desc = self.registry.widget(kind);
                        if let Some(act) = desc.and_then(|d| d.actions.get(&method_name)) {
                            let name = format!("{kind}.{method_name}");
                            return self
                                .check_action(&name, act, None, args, range, is_awaited, ctx);
                        }
                        self.widget_has_no(*wid, &method_name, true, range);
                        for &a in args {
                            self.check_expr(a, None, ctx);
                        }
                        Ty::Error
                    }
                    _ => {
                        // Value method calls (e.g. `Json.get`, `Json.as_string`)
                        let base_ty = self.check_expr(base_id, None, ctx);
                        if matches!(base_ty, Ty::Json) {
                            self.check_json_method(&method_name, args, range, ctx)
                        } else {
                            for &a in args {
                                self.check_expr(a, None, ctx);
                            }
                            if !matches!(base_ty, Ty::Error) {
                                self.diagnostics.push(Diagnostic::error(
                                    DiagnosticCode::E2002,
                                    range,
                                    format!(
                                        "type '{}' has no method '{method_name}'",
                                        base_ty.display(self.hir)
                                    ),
                                ));
                            }
                            Ty::Error
                        }
                    }
                }
            }
            _ => {
                self.check_expr(callee_id, None, ctx);
                for &a in args {
                    self.check_expr(a, None, ctx);
                }
                Ty::Error
            }
        }
    }

    fn check_behavior_action(
        &mut self,
        owner: ActionOwner<'_>,
        action_name: &str,
        args: &[ExprId],
        range: TextRange,
        is_awaited: bool,
        ctx: &CheckCtx,
    ) -> Ty {
        let ActionOwner { kind, row_ty } = owner;
        let Some(desc) = self.registry.behavior(kind) else {
            for &a in args {
                self.check_expr(a, None, ctx);
            }
            return Ty::Error;
        };
        let Some(act) = desc.actions.get(action_name) else {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2002,
                range,
                format!("behavior '{kind}' has no action '{action_name}'"),
            ));
            for &a in args {
                self.check_expr(a, None, ctx);
            }
            return Ty::Error;
        };
        let name = format!("{kind}.{action_name}");
        let ty = self.check_action(&name, act, row_ty, args, range, is_awaited, ctx);
        match (name.as_str(), args) {
            ("Alert.ask", [_, _, list, ..]) => self.check_alert_buttons(*list),
            ("Alert.choose", [_, _, list, ..]) => self.check_alert_options(*list),
            ("Alert.unlock", [_, _, list, ..]) => self.check_alert_codes(*list),
            ("RecordStore.find", [field, ..]) => self.check_find_field(*field, row_ty),
            _ => {}
        }
        ty
    }

    /// One call of an action of a behavior or of a widget (A-81). `name` is `Kind.action`.
    #[allow(clippy::too_many_arguments)]
    fn check_action(
        &mut self,
        name: &str,
        act: &ActionDescriptor,
        row_ty: Option<&Ty>,
        args: &[ExprId],
        range: TextRange,
        is_awaited: bool,
        ctx: &CheckCtx,
    ) -> Ty {
        if act.is_async && !is_awaited {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2005,
                range,
                format!("action '{name}' is async and must be called with 'await'"),
            ));
        } else if !act.is_async && is_awaited {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2005,
                range,
                format!("action '{name}' is synchronous and cannot be awaited"),
            ));
        }

        if ctx.in_cancel_previous && act.is_async && !act.idempotent {
            self.diagnostics.push(Diagnostic::warning(
                DiagnosticCode::W4005,
                range,
                format!("'cancel_previous' handler calls non-idempotent action '{name}'"),
            ));
        }

        let most = act.args.len();
        let least = act.args.iter().filter(|a| !a.optional).count();
        if !act.variadic && !(least..=most).contains(&args.len()) {
            let expected = if least == most {
                most.to_string()
            } else {
                format!("{least} to {most}")
            };
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2003,
                range,
                format!(
                    "action '{name}' expects {expected} argument(s), got {}",
                    args.len()
                ),
            ));
        }

        // `Row` in a descriptor is the record type of this instance's `rows` (A-44).
        let resolve = |raw: &str| match (raw.trim(), row_ty) {
            ("Row", Some(row)) => row.clone(),
            ("Row?", Some(row)) => Ty::Opt(Box::new(row.clone())),
            _ => parse_descriptor_ty(raw),
        };
        for (i, &a) in args.iter().enumerate() {
            let exp = act.args.get(i).map(|p| resolve(&p.ty));
            let aty = self.check_expr(a, exp.as_ref(), ctx);
            if let Some(e) = exp {
                self.expect_assignable(&aty, &e, self.hir.exprs[a].range);
            }
        }

        resolve(&act.return_ty)
    }

    /// `alert.choose` (A-81): a list written in place must hold something to choose.
    fn check_alert_options(&mut self, list: ExprId) {
        let expr = &self.hir.exprs[list];
        if matches!(&expr.kind, ExprKind::List(items) if items.is_empty()) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2051,
                expr.range,
                "there is nothing to choose; write the options as a list, such as [\"Line 1\", \"Line 2\"]",
            ));
        }
    }

    /// `store.find("serial", …)` (A-82): the first text is the name of a field of the records.
    fn check_find_field(&mut self, field: ExprId, row_ty: Option<&Ty>) {
        let Some(Ty::Record(fields)) = row_ty else {
            return;
        };
        let expr = &self.hir.exprs[field];
        let problem = match &expr.kind {
            ExprKind::StringLit { raw, interps, .. } if interps.is_empty() => {
                if fields.contains_key(raw) {
                    return;
                }
                format!("the records have no field '{raw}'")
            }
            _ => {
                "write the name of a field of the records in quotes, such as \"serial\"".to_string()
            }
        };
        let names: Vec<&str> = fields.keys().map(String::as_str).collect();
        self.diagnostics.push(
            Diagnostic::error(DiagnosticCode::E2050, expr.range, problem)
                .with_help(format!("Its fields are: {}.", names.join(", "))),
        );
    }

    /// `alert.ask` (A-54): one to three different buttons with fixed text, so the compiler can
    /// tell whether every button has an answer.
    fn check_alert_buttons(&mut self, list: ExprId) {
        let expr = &self.hir.exprs[list];
        let ExprKind::List(items) = &expr.kind else {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2051,
                expr.range,
                "write the buttons here as a list, such as [\"Yes\", \"No\"]",
            ));
            return;
        };
        if items.is_empty() || items.len() > 3 {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2051,
                expr.range,
                format!("an alert has one to three buttons, found {}", items.len()),
            ));
        }
        let mut seen: Vec<&str> = Vec::new();
        for &item in items {
            let button = &self.hir.exprs[item];
            let problem = match &button.kind {
                ExprKind::StringLit { interps, .. } if !interps.is_empty() => {
                    "a button needs fixed text without '{…}'; put values in the message".to_string()
                }
                ExprKind::StringLit { raw, .. } if raw.trim().is_empty() => {
                    "a button needs a text".to_string()
                }
                ExprKind::StringLit { raw, .. } if seen.contains(&raw.as_str()) => {
                    format!("two buttons say \"{raw}\"; give each its own text")
                }
                ExprKind::StringLit { raw, .. } => {
                    seen.push(raw);
                    continue;
                }
                _ => "a button needs its text in quotes, such as \"Yes\"".to_string(),
            };
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2051,
                button.range,
                problem,
            ));
        }
    }

    /// `alert.unlock` (A-54): a list written in place must hold a code, or nothing opens it.
    fn check_alert_codes(&mut self, list: ExprId) {
        let expr = &self.hir.exprs[list];
        let ExprKind::List(items) = &expr.kind else {
            return;
        };
        let blank = |&e: &ExprId| matches!(&self.hir.exprs[e].kind, ExprKind::StringLit { raw, interps, .. } if interps.is_empty() && raw.trim().is_empty());
        if items.iter().all(blank) {
            self.diagnostics.push(Diagnostic::error(
                DiagnosticCode::E2051,
                expr.range,
                "this alert needs at least one code that opens it, such as [config.leader_code]",
            ));
        }
    }

    /// The buttons of `await alert.ask(…)`, if that is what a `match` looks at. Rows for a button
    /// the alert does not have are reported (A-54).
    fn check_alert_answers(&mut self, scrutinee: ExprId, arms: &[PatId]) -> Option<Vec<String>> {
        let hir = self.hir;
        let ExprKind::Await(call) = &hir.exprs[scrutinee].kind else {
            return None;
        };
        let ExprKind::Call { callee, args } = &hir.exprs[*call].kind else {
            return None;
        };
        let ExprKind::Field { base, field } = &hir.exprs[*callee].kind else {
            return None;
        };
        if field != "ask"
            || !matches!(&hir.exprs[*base].kind, ExprKind::Symbol(ResolvedSymbol::Singleton(s)) if s == "alert")
        {
            return None;
        }
        let ExprKind::List(items) = &hir.exprs[*args.get(2)?].kind else {
            return None;
        };
        let buttons: Vec<String> = items
            .iter()
            .filter_map(|&i| match &hir.exprs[i].kind {
                ExprKind::StringLit { raw, interps, .. } if interps.is_empty() => Some(raw.clone()),
                _ => None,
            })
            .collect();
        // Wrong buttons are reported at the buttons; the rows cannot be judged then.
        if buttons.is_empty() || buttons.len() != items.len() {
            return None;
        }
        let mut pats: Vec<PatId> = arms.to_vec();
        while let Some(p) = pats.pop() {
            match &hir.pats[p].kind {
                PatKind::Or(subs) => pats.extend(subs),
                PatKind::Literal(raw) => {
                    let text =
                        &raw[raw.len().min(1)..raw.len().saturating_sub(1).max(raw.len().min(1))];
                    if raw.starts_with('"') && !buttons.iter().any(|b| b == text) {
                        let names: Vec<String> =
                            buttons.iter().map(|b| format!("\"{b}\"")).collect();
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2051,
                            hir.pats[p].range,
                            format!("no button says {raw}; the buttons are {}", names.join(", ")),
                        ));
                    }
                }
                _ => {}
            }
        }
        Some(buttons)
    }

    fn check_builtin_call(
        &mut self,
        fname: &str,
        args: &[ExprId],
        range: TextRange,
        ctx: &CheckCtx,
    ) -> Ty {
        match fname {
            "now" => {
                if !ctx.allow_impure {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2013,
                        range,
                        "'now()' is impure and is only allowed in event actions, not reactive props or initializers",
                    ));
                }
                if !args.is_empty() {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        range,
                        "'now()' takes 0 arguments",
                    ));
                }
                Ty::Timestamp
            }
            "len" => {
                if args.len() != 1 {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        range,
                        "'len' expects 1 argument",
                    ));
                    return Ty::Int;
                }
                let aty = self.check_expr(args[0], None, ctx);
                if !matches!(aty, Ty::List(_) | Ty::Map(_) | Ty::String | Ty::Error) {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        self.hir.exprs[args[0]].range,
                        format!(
                            "'len' expects List, Map, or String, found '{}'",
                            aty.display(self.hir)
                        ),
                    ));
                }
                Ty::Int
            }
            "abs" => {
                if args.len() != 1 {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        range,
                        "'abs' expects 1 numeric argument",
                    ));
                    return Ty::Error;
                }
                let aty = self.check_expr(args[0], None, ctx);
                match aty {
                    Ty::Int => Ty::Int,
                    Ty::Float => Ty::Float,
                    Ty::Error => Ty::Error,
                    other => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2003,
                            self.hir.exprs[args[0]].range,
                            format!(
                                "'abs' expects Int or Float, found '{}'",
                                other.display(self.hir)
                            ),
                        ));
                        Ty::Error
                    }
                }
            }
            "min" | "max" => {
                if args.len() != 2 {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        range,
                        format!("'{fname}' expects 2 numeric arguments"),
                    ));
                    return Ty::Error;
                }
                let t0 = self.check_expr(args[0], None, ctx);
                let t1 = self.check_expr(args[1], Some(&t0), ctx);
                match (&t0, &t1) {
                    (Ty::Int, Ty::Int) => Ty::Int,
                    (Ty::Float, Ty::Float | Ty::Int) | (Ty::Int, Ty::Float) => Ty::Float,
                    (Ty::Error, _) | (_, Ty::Error) => Ty::Error,
                    _ => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2003,
                            range,
                            format!("'{fname}' expects numeric arguments"),
                        ));
                        Ty::Error
                    }
                }
            }
            "profile" | "bearer" => {
                for &a in args {
                    self.check_expr(a, Some(&Ty::String), ctx);
                }
                Ty::Auth
            }
            _ if self.registry.function(fname).is_some() => {
                self.check_listed_call(fname, args, range, ctx)
            }
            _ => {
                for &a in args {
                    self.check_expr(a, None, ctx);
                }
                Ty::Error
            }
        }
    }

    /// A function whose types stand in `functions.json` (A-62). What a pattern says is checked in
    /// `patterns.rs`.
    fn check_listed_call(
        &mut self,
        fname: &str,
        args: &[ExprId],
        range: TextRange,
        ctx: &CheckCtx,
    ) -> Ty {
        let Some(f) = self.registry.function(fname) else {
            return Ty::Error;
        };
        if args.len() != f.args.len() {
            let names: Vec<&str> = f.args.iter().map(|a| a.name.as_str()).collect();
            let (count, list, found) = (names.len(), names.join(", "), args.len());
            // Two whole sentences, because Studio translates them.
            let message = if count == 1 {
                format!("'{fname}' takes 1 value: {fname}({list}), found {found}")
            } else {
                format!("'{fname}' takes {count} values: {fname}({list}), found {found}")
            };
            self.diagnostics
                .push(Diagnostic::error(DiagnosticCode::E2003, range, message));
        }
        // What the items of the list in front are, for `has(list, item)` (A-82).
        let mut item = None;
        for (i, &a) in args.iter().enumerate() {
            let want = f.args.get(i).map(|p| match p.ty.as_str() {
                "Pattern" => Ty::String,
                "List" => Ty::List(Box::new(Ty::Error)),
                "Item" => item.take().unwrap_or(Ty::Error),
                ty => parse_descriptor_ty(ty),
            });
            let aty = self.check_expr(a, want.as_ref(), ctx);
            if f.args.get(i).is_some_and(|p| p.ty == "List") {
                match &aty {
                    Ty::List(of) => item = Some((**of).clone()),
                    Ty::Error => {}
                    other => {
                        let mut d = Diagnostic::error(
                            DiagnosticCode::E2003,
                            self.hir.exprs[a].range,
                            format!(
                                "'{fname}' looks in a list, found {}",
                                plain_ty(other, self.hir)
                            ),
                        );
                        if matches!(other, Ty::String) {
                            d = d.with_help(
                                "To look for words in a text, write `contains(text, part)`.",
                            );
                        }
                        self.diagnostics.push(d);
                    }
                }
                continue;
            }
            if let Some(want) = want {
                self.expect_assignable(&aty, &want, self.hir.exprs[a].range);
            }
        }
        parse_descriptor_ty(&f.return_ty)
    }

    fn check_json_method(
        &mut self,
        method: &str,
        args: &[ExprId],
        range: TextRange,
        ctx: &CheckCtx,
    ) -> Ty {
        match method {
            "get" => {
                if args.len() != 1 {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2003,
                        range,
                        "'Json.get' expects 1 String key argument",
                    ));
                } else {
                    let kt = self.check_expr(args[0], Some(&Ty::String), ctx);
                    self.expect_assignable(&kt, &Ty::String, self.hir.exprs[args[0]].range);
                }
                Ty::Opt(Box::new(Ty::Json))
            }
            "as_string" => Ty::Opt(Box::new(Ty::String)),
            "as_int" => Ty::Opt(Box::new(Ty::Int)),
            "as_float" => Ty::Opt(Box::new(Ty::Float)),
            "as_bool" => Ty::Opt(Box::new(Ty::Bool)),
            _ => {
                self.diagnostics.push(Diagnostic::error(
                    DiagnosticCode::E2002,
                    range,
                    format!("'Json' has no method '{method}'"),
                ));
                Ty::Error
            }
        }
    }

    fn check_binary(
        &mut self,
        lhs_id: ExprId,
        op: &str,
        rhs_id: ExprId,
        range: TextRange,
        ctx: &CheckCtx,
    ) -> Ty {
        match op {
            "or" | "and" => {
                let l = self.check_expr(lhs_id, Some(&Ty::Bool), ctx);
                self.expect_assignable(&l, &Ty::Bool, self.hir.exprs[lhs_id].range);
                let r = self.check_expr(rhs_id, Some(&Ty::Bool), ctx);
                self.expect_assignable(&r, &Ty::Bool, self.hir.exprs[rhs_id].range);
                Ty::Bool
            }
            "==" | "!=" => {
                let l = self.check_expr(lhs_id, None, ctx);
                let r = self.check_expr(rhs_id, Some(&l), ctx);
                if unify_types(&l, &r).is_none() {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2004,
                        range,
                        format!(
                            "cannot compare '{}' and '{}' with '{op}'",
                            l.display(self.hir),
                            r.display(self.hir)
                        ),
                    ));
                }
                Ty::Bool
            }
            "<" | "<=" | ">" | ">=" => {
                let l = self.check_expr(lhs_id, None, ctx);
                let r = self.check_expr(rhs_id, Some(&l), ctx);
                let ok = matches!(
                    (&l, &r),
                    (Ty::Error, _)
                        | (_, Ty::Error)
                        | (Ty::Int | Ty::Float, Ty::Int | Ty::Float)
                        | (Ty::Duration, Ty::Duration)
                        | (Ty::Timestamp, Ty::Timestamp)
                        | (Ty::String, Ty::String)
                );
                if !ok {
                    self.diagnostics.push(Diagnostic::error(
                        DiagnosticCode::E2004,
                        range,
                        format!(
                            "cannot order '{}' and '{}' with '{op}'",
                            l.display(self.hir),
                            r.display(self.hir)
                        ),
                    ));
                }
                Ty::Bool
            }
            "??" => {
                let l = self.check_expr(lhs_id, None, ctx);
                match l {
                    Ty::Opt(inner) => {
                        let r = self.check_expr(rhs_id, Some(&inner), ctx);
                        if matches!(r, Ty::Opt(_) | Ty::NoneLit) {
                            if let Some(u) = unify_types(&Ty::Opt(inner.clone()), &r) {
                                u
                            } else {
                                self.expect_assignable(&r, &inner, self.hir.exprs[rhs_id].range);
                                *inner
                            }
                        } else {
                            self.expect_assignable(&r, &inner, self.hir.exprs[rhs_id].range);
                            *inner
                        }
                    }
                    Ty::NoneLit => self.check_expr(rhs_id, None, ctx),
                    Ty::Error => {
                        self.check_expr(rhs_id, None, ctx);
                        Ty::Error
                    }
                    other => {
                        self.check_expr(rhs_id, None, ctx);
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2004,
                            self.hir.exprs[lhs_id].range,
                            format!(
                                "'??' requires an optional left operand, found '{}'",
                                other.display(self.hir)
                            ),
                        ));
                        other
                    }
                }
            }
            "+" | "-" | "*" | "/" | "%" => {
                let l = self.check_expr(lhs_id, None, ctx);
                let r = self.check_expr(rhs_id, Some(&l), ctx);
                match (&l, &r) {
                    (Ty::Error, _) | (_, Ty::Error) => Ty::Error,
                    (Ty::Int, Ty::Int) => Ty::Int,
                    (Ty::Float, Ty::Int | Ty::Float) | (Ty::Int, Ty::Float) => Ty::Float,
                    (Ty::Duration, Ty::Duration) if matches!(op, "+" | "-") => Ty::Duration,
                    (Ty::String, Ty::String) if op == "+" => Ty::String,
                    _ => {
                        self.diagnostics.push(Diagnostic::error(
                            DiagnosticCode::E2004,
                            range,
                            format!(
                                "operator '{op}' cannot be applied to '{}' and '{}'",
                                l.display(self.hir),
                                r.display(self.hir)
                            ),
                        ));
                        Ty::Error
                    }
                }
            }
            _ => Ty::Error,
        }
    }

    // ---- Pattern typing & variable binding ----

    fn bind_pattern(&mut self, pat_id: PatId, expected_ty: &Ty) {
        let pat = &self.hir.pats[pat_id];
        match &pat.kind {
            PatKind::Wildcard | PatKind::Error | PatKind::Literal(_) | PatKind::Range { .. } => {}
            PatKind::Bind(name) => {
                if !name.is_empty() {
                    self.bind_var(name.clone(), expected_ty.clone());
                }
            }
            PatKind::BuiltinUnitVariant(_) => {}
            PatKind::Or(subs) => {
                for &s in subs {
                    self.bind_pattern(s, expected_ty);
                }
            }
            PatKind::Variant { path, args } => {
                let vname = path.last().map(String::as_str).unwrap_or("");
                match expected_ty {
                    Ty::Opt(inner) if vname == "Some" => {
                        if let Some(&a) = args.first() {
                            self.bind_pattern(a, inner);
                        }
                    }
                    Ty::Result { ok, .. } if vname == "Ok" => {
                        if let Some(&a) = args.first() {
                            self.bind_pattern(a, ok);
                        }
                    }
                    Ty::Result { err, .. } if vname == "Err" => {
                        if let Some(&a) = args.first() {
                            self.bind_pattern(a, err);
                        }
                    }
                    Ty::BuiltinEnum(kind) => {
                        if let Some((_, payload_tys)) =
                            kind.variants().into_iter().find(|(n, _)| *n == vname)
                        {
                            for (i, &a) in args.iter().enumerate() {
                                let pty = payload_tys.get(i).cloned().unwrap_or(Ty::Error);
                                self.bind_pattern(a, &pty);
                            }
                        }
                    }
                    _ => {
                        for &a in args {
                            self.bind_pattern(a, &Ty::Error);
                        }
                    }
                }
            }
        }
    }

    // ---- Helpers ----

    fn expect_assignable(&mut self, actual: &Ty, expected: &Ty, range: TextRange) {
        if !is_assignable(actual, expected) {
            let mut d = Diagnostic::error(
                DiagnosticCode::E2001,
                range,
                format!(
                    "type mismatch: expected {}, found {}",
                    plain_ty(expected, self.hir),
                    plain_ty(actual, self.hir)
                ),
            );
            if let Some(help) = mismatch_help(actual, expected, self.hir) {
                d = d.with_help(help);
            }
            self.diagnostics.push(d);
        }
    }

    fn find_endpoint(&self, api_id: ApiId, name: &str) -> Option<EndpointId> {
        self.hir.apis[api_id]
            .endpoints
            .iter()
            .copied()
            .find(|&ep_id| self.hir.endpoints[ep_id].name == name)
    }

    fn push_scope(&mut self) {
        self.locals_env.push(HashMap::new());
    }

    fn pop_scope(&mut self) {
        self.locals_env.pop();
    }

    fn bind_var(&mut self, name: String, ty: Ty) {
        if let Some(top) = self.locals_env.last_mut() {
            top.insert(name, ty);
        }
    }

    fn lookup_var(&self, name: &str) -> Option<Ty> {
        self.locals_env
            .iter()
            .rev()
            .find_map(|scope| scope.get(name).cloned())
    }
}

fn unwrap_opt(ty: Option<&Ty>) -> Option<&Ty> {
    match ty {
        Some(Ty::Opt(inner)) => Some(inner.as_ref()),
        other => other,
    }
}

fn parse_int_literal(raw: &str) -> Option<i64> {
    let cleaned = raw.replace('_', "");
    let parsed: i128 = if let Some(hex) = cleaned
        .strip_prefix("0x")
        .or_else(|| cleaned.strip_prefix("0X"))
    {
        i128::from_str_radix(hex, 16).ok()?
    } else {
        cleaned.parse::<i128>().ok()?
    };
    i64::try_from(parsed).ok()
}

/// Letters, digits and the marks HTTP allows in a header name.
fn is_header_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

/// What one sent value is: the item of a list, without `?`.
fn plain_part(ty: &Ty) -> &Ty {
    fn some(ty: &Ty) -> &Ty {
        if let Ty::Opt(t) = ty { some(t) } else { ty }
    }
    match some(ty) {
        Ty::List(t) => some(t),
        t => t,
    }
}

fn extract_path_placeholders(path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = path;
    while let Some(open) = rest.find('{') {
        let after = &rest[open + 1..];
        if let Some(close) = after.find('}') {
            let name = &after[..close];
            if !name.is_empty() {
                out.push(name.to_string());
            }
            rest = &after[close + 1..];
        } else {
            break;
        }
    }
    out
}

/// A type name with a plain gloss for the basic types: `'Int' (a whole number)` (A-36).
fn plain_ty(t: &Ty, hir: &HirApp) -> String {
    let gloss = match t {
        Ty::Int => Some("a whole number"),
        Ty::Float => Some("a number"),
        Ty::String => Some("text"),
        Ty::Bool => Some("true or false"),
        Ty::Duration => Some("a length of time"),
        Ty::Timestamp => Some("a point in time"),
        Ty::Opt(_) => Some("can be empty"),
        Ty::NoneLit => Some("empty"),
        Ty::List(_) => Some("a list"),
        Ty::Result { .. } => Some("the result of a call that can fail"),
        _ => None,
    };
    let name = if matches!(t, Ty::NoneLit) {
        "none".to_string()
    } else {
        t.display(hir)
    };
    match gloss {
        Some(g) => format!("'{name}' ({g})"),
        None => format!("'{name}'"),
    }
}

/// What to do about a type mismatch, for the common cases (A-36).
fn mismatch_help(actual: &Ty, expected: &Ty, hir: &HirApp) -> Option<String> {
    let number = |t: &Ty| matches!(t, Ty::Int | Ty::Float);
    Some(match (actual, expected) {
        (Ty::NoneLit, _) => format!(
            "`none` only fits values that can be empty. Use a real value, or change the type to `{}?`.",
            expected.display(hir)
        ),
        (Ty::Opt(inner), e) if is_assignable(inner, e) => "This value can be empty (`none`). Give a fallback with `value ?? default`, or `match` on `Some(x)` and `none`.".to_string(),
        (Ty::Result { .. }, _) => "This call can fail. Handle both outcomes: `match await Api.call(…) { Ok(v) => …, Err(e) => … }`.".to_string(),
        (Ty::String, e) if number(e) => "Text and numbers don't mix. If this is a number, remove the quotes.".to_string(),
        (a, Ty::String) if number(a) || matches!(a, Ty::Bool | Ty::Timestamp | Ty::Duration | Ty::Enum(_)) => {
            "Turn the value into text with interpolation, for example `\"{local.count}\"`.".to_string()
        }
        (Ty::Float, Ty::Int) => "Use `round(x)` or `trunc(x)` to get a whole number.".to_string(),
        (_, Ty::Bool) => "A condition needs true or false. Compare the value, for example `local.count > 0` or `local.code != \"\"`.".to_string(),
        (Ty::String, Ty::Enum(_)) => format!(
            "Use one of the enum's values, for example `{}.<Value>`, not text.",
            expected.display(hir)
        ),
        _ => return None,
    })
}

/// The behavior an action is called on: its kind and, for a `RecordStore`, the row type that
/// stands in for `Row` in the action's signature.
#[derive(Clone, Copy)]
struct ActionOwner<'a> {
    kind: &'a str,
    row_ty: Option<&'a Ty>,
}

/// Whether the text of one CSV cell can become a value of this type.
fn fits_in_a_cell(ty: &Ty) -> bool {
    match ty {
        Ty::Opt(inner) => fits_in_a_cell(inner),
        Ty::String | Ty::Int | Ty::Float | Ty::Bool | Ty::Timestamp | Ty::Enum(_) | Ty::Error => {
            true
        }
        _ => false,
    }
}

/// `RecordStore.file` and `Folder.folder` names: 1–64 letters, digits, `-` and `_` (A-44). The station uses the
/// name as a file name, so nothing that could leave the records folder is allowed.
fn is_plain_store_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}
