//! Typed AST view tests over both reference apps and `gembarq.ungram` parity check.

use std::fs;
use std::path::PathBuf;

use gembarq_syntax::ast::{self, AstNode, Item, StationItem, Stmt};
use gembarq_syntax::parse;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .parent()
        .expect("repo root")
        .to_path_buf()
}

#[test]
fn typed_ast_walks_mes_station_rest() {
    let src = fs::read_to_string(repo_root().join("examples/mes_station_rest.gembarq"))
        .expect("read example")
        .replace("\r\n", "\n");
    let parsed = parse(&src);
    assert!(parsed.is_ok());

    let file = parsed.tree();
    let header = file.app_header().expect("app header");
    assert_eq!(header.doc_comments().len(), 3);
    assert_eq!(header.start_station().unwrap().text(), "Login");
    assert_eq!(header.meta_block().unwrap().entries().count(), 2);

    let mut enums = Vec::new();
    let mut types = Vec::new();
    let mut globals = Vec::new();
    let mut apis = Vec::new();
    let mut stations = Vec::new();

    for item in file.items() {
        match item {
            Item::EnumDecl(e) => enums.push(e.name().unwrap().text().to_string()),
            Item::TypeDecl(t) => types.push(t.name().unwrap().text().to_string()),
            Item::GlobalBlock(g) => {
                for f in g.fields() {
                    let writers: Vec<String> = f
                        .writable_by()
                        .unwrap()
                        .scopes()
                        .map(|s| {
                            if s.is_app() {
                                "@app".to_string()
                            } else {
                                s.station_name().unwrap().text().to_string()
                            }
                        })
                        .collect();
                    globals.push((f.name().unwrap().text().to_string(), writers));
                }
            }
            Item::ApiDecl(a) => {
                let eps: Vec<String> = a
                    .endpoints()
                    .map(|ep| {
                        format!(
                            "{} {}",
                            ep.method().unwrap().text(),
                            ep.name().unwrap().text()
                        )
                    })
                    .collect();
                apis.push((a.name().unwrap().text().to_string(), eps));
            }
            Item::StationDecl(s) => stations.push(s),
            _ => {}
        }
    }

    assert_eq!(enums, vec!["Phase", "ItemStatus"]);
    assert_eq!(
        types,
        vec![
            "WorkItem",
            "LoginRequest",
            "Session",
            "ScanRequest",
            "ScanResult"
        ]
    );
    assert_eq!(
        globals,
        vec![
            (
                "operator_id".to_string(),
                vec!["Login".to_string(), "@app".to_string()]
            ),
            (
                "operator_name".to_string(),
                vec!["Login".to_string(), "@app".to_string()]
            ),
            ("line_id".to_string(), vec!["Login".to_string()]),
            ("scans_today".to_string(), vec!["ShopFloor".to_string()]),
        ]
    );
    assert_eq!(
        apis,
        vec![(
            "Mes".to_string(),
            vec![
                "POST login".to_string(),
                "GET items".to_string(),
                "POST scan".to_string(),
            ]
        )]
    );

    let station_names: Vec<String> = stations
        .iter()
        .map(|s| s.name().unwrap().text().to_string())
        .collect();
    assert_eq!(station_names, vec!["Login", "ShopFloor"]);

    // Verify ShopFloor widget #queue and event count via typed AST
    let shop = &stations[1];
    let mut widget_ids = Vec::new();
    let mut event_count = 0usize;
    for item in shop.items() {
        match item {
            StationItem::LayoutBlock(layout) => {
                for w in layout.widgets() {
                    if let Some(ch) = w.children_block() {
                        for child in ch.widgets() {
                            if let Some(id) = child.id() {
                                widget_ids.push(id.name().unwrap().text().to_string());
                            }
                        }
                    }
                }
            }
            StationItem::EventsBlock(ev) => {
                event_count = ev.events().count();
            }
            _ => {}
        }
    }
    assert_eq!(widget_ids, vec!["banner", "queue"]);
    assert_eq!(event_count, 5);
}

#[test]
fn typed_ast_walks_tool_batch_processor() {
    let src = fs::read_to_string(repo_root().join("examples/tool_batch_processor.gembarq"))
        .expect("read example")
        .replace("\r\n", "\n");
    let parsed = parse(&src);
    assert!(parsed.is_ok());

    let file = parsed.tree();
    let mut has_for_stmt = false;
    let mut multipart_count = 0usize;

    for item in file.items() {
        match item {
            Item::ApiDecl(api) => {
                for ep in api.endpoints() {
                    if ep.body_mode().is_some_and(|m| m.text() == "multipart") {
                        multipart_count += 1;
                    }
                }
            }
            Item::StationDecl(st) => {
                for sitem in st.items() {
                    if let StationItem::EventsBlock(ev) = sitem {
                        for e in ev.events() {
                            if let Some(body) = e.body() {
                                for stmt in body.stmts() {
                                    if let Stmt::Match(m) = stmt {
                                        for arm in m.arms() {
                                            if let Some(b) = arm.block()
                                                && b.stmts().any(|st| matches!(st, Stmt::For(_)))
                                            {
                                                has_for_stmt = true;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    assert_eq!(multipart_count, 1);
    assert!(has_for_stmt);
}

#[test]
fn ungrammar_file_declares_core_ast_rules() {
    let ungram_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("gembarq.ungram");
    let text = fs::read_to_string(&ungram_path).expect("read gembarq.ungram");
    for rule in [
        "SourceFile =",
        "AppHeader =",
        "EnumDecl =",
        "TypeDecl =",
        "GlobalBlock =",
        "LocalBlock =",
        "WritableBy =",
        "ApiDecl =",
        "EndpointDecl =",
        "BehaviorsBlock =",
        "StationDecl =",
        "LayoutBlock =",
        "Widget =",
        "EventsBlock =",
        "Event =",
        "SubEvent =",
        "MatchStmt =",
        "MatchExpr =",
        "StringLit =",
        "StringInterp =",
    ] {
        assert!(text.contains(rule), "gembarq.ungram missing `{rule}`");
    }

    // Spot-check AstNode::cast for StringLit parts
    let parsed =
        parse("app \"A\" version \"1\" start M\nstation M { local { s: String = \"hi {1}\" } }\n");
    let lit = parsed
        .syntax()
        .descendants()
        .find_map(ast::StringLit::cast)
        .unwrap();
    assert!(lit.is_plain());
}
