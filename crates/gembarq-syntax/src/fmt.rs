//! CST-driven canonical formatter for `.gembarq` (RFC-001 §7.2, D-02).
//!
//! Style rules:
//! - 2-space indentation, 100-column soft line width, LF (`\n`) line endings.
//! - One statement, field, or widget per line; no column alignment; max 1 consecutive blank line.
//! - Preserves all comments (`///`, `//`, `/* ... */`) in their exact relative order.
//! - Exposes [`format_node`] at a caller-supplied indentation level for surgical subtree formatting
//!   in `gembarq-edit` (PR-13).

use rowan::NodeOrToken;

use crate::{Parse, SyntaxError, SyntaxKind, SyntaxNode, SyntaxToken, parse};

/// Maximum preferred line width in Unicode scalar columns.
pub const MAX_LINE_WIDTH: usize = 100;

/// Longest value, with its quotes, that shares a line with others in a long list.
const SHORT_VALUE_WIDTH: usize = 16;
/// Number of spaces per indentation level.
pub const INDENT_WIDTH: usize = 2;

/// Formats a `.gembarq` source string into canonical form.
///
/// Returns `Err(errors)` if the source contains syntax errors so broken code is never mangled.
pub fn format_source(src: &str) -> Result<String, Vec<SyntaxError>> {
    let parsed = parse(src);
    format_parse(&parsed)
}

/// Formats an already-parsed [`Parse`] into canonical form, or returns its syntax errors.
pub fn format_parse(parsed: &Parse) -> Result<String, Vec<SyntaxError>> {
    if !parsed.is_ok() {
        return Err(parsed.errors().to_vec());
    }
    Ok(format_node(&parsed.syntax(), 0))
}

/// Formats a single CST node (or the whole `SOURCE_FILE`) starting at `base_indent` levels
/// (each level = 2 spaces). Leading indentation of the first line is NOT emitted for non-root
/// nodes so callers (`gembarq-edit`) can splice directly at an existing node range.
#[must_use]
pub fn format_node(node: &SyntaxNode, base_indent: usize) -> String {
    format_node_at(node, base_indent, base_indent * INDENT_WIDTH)
}

/// Like [`format_node`], but tells the formatter that the node's first line starts at column
/// `start_col` (Unicode scalars) so line-width decisions match the node's real position when it
/// is spliced back into a larger file (`gembarq-edit` subtree formatting).
#[must_use]
pub fn format_node_at(node: &SyntaxNode, base_indent: usize, start_col: usize) -> String {
    let mut f = Formatter::new(base_indent);
    if node.kind() != SyntaxKind::SOURCE_FILE {
        f.col_offset = start_col;
    }
    f.fmt_node(node);
    if node.kind() == SyntaxKind::SOURCE_FILE {
        while f.out.ends_with('\n') {
            f.out.pop();
        }
        if !f.out.is_empty() {
            f.out.push('\n');
        }
    }
    f.out
}

struct Formatter {
    out: String,
    indent: usize,
    /// When `true`, attempts single-line formatting and sets `flat_aborted` if a forced line break
    /// or line comment is encountered.
    flat_mode: bool,
    flat_aborted: bool,
    /// Column of the first output character (non-zero when formatting a spliced subtree).
    col_offset: usize,
}

impl Formatter {
    fn new(indent: usize) -> Self {
        Self {
            out: String::new(),
            indent,
            flat_mode: false,
            flat_aborted: false,
            col_offset: 0,
        }
    }

    fn current_col(&self) -> usize {
        match self.out.rfind('\n') {
            Some(idx) => self.out[idx + 1..].chars().count(),
            None => self.col_offset + self.out.chars().count(),
        }
    }

    fn push_str(&mut self, s: &str) {
        self.out.push_str(s);
    }

    fn push_char(&mut self, c: char) {
        self.out.push(c);
    }

    fn push_newline(&mut self) {
        if self.flat_mode {
            self.flat_aborted = true;
            return;
        }
        self.out.push('\n');
    }

    fn push_indent(&mut self) {
        for _ in 0..(self.indent * INDENT_WIDTH) {
            self.out.push(' ');
        }
    }

    fn push_indent_extra(&mut self, extra_spaces: usize) {
        self.push_indent();
        for _ in 0..extra_spaces {
            self.out.push(' ');
        }
    }

    fn try_flat(&self, node: &SyntaxNode) -> Option<String> {
        let mut sub = Formatter {
            out: String::new(),
            indent: self.indent,
            flat_mode: true,
            flat_aborted: false,
            col_offset: 0,
        };
        sub.fmt_node(node);
        if sub.flat_aborted || sub.out.contains('\n') {
            None
        } else {
            Some(sub.out)
        }
    }

    /// Emits any `DOC_COMMENT` tokens that sit directly at the start of an item node.
    fn emit_attached_docs(&mut self, node: &SyntaxNode) {
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::DOC_COMMENT => {
                    self.push_str(tok.text().trim_end());
                    self.push_newline();
                    self.push_indent();
                }
                NodeOrToken::Token(tok) if tok.kind().is_trivia() => {}
                _ => break,
            }
        }
    }

    /// Emits inline `BLOCK_COMMENT` tokens between structural children of a node.
    fn emit_inline_comments_between(&mut self, node: &SyntaxNode) -> Vec<SyntaxToken> {
        node.children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::LINE_COMMENT | SyntaxKind::BLOCK_COMMENT
                )
            })
            .collect()
    }

    fn fmt_node(&mut self, node: &SyntaxNode) {
        match node.kind() {
            SyntaxKind::SOURCE_FILE => self.fmt_source_file(node),
            SyntaxKind::APP_HEADER => self.fmt_app_header(node),
            SyntaxKind::META_BLOCK => self.fmt_braced_lines(node, false),
            SyntaxKind::META_ENTRY => self.fmt_kv_eq(node),

            SyntaxKind::ENUM_DECL => self.fmt_enum_decl(node),
            SyntaxKind::ENUM_VARIANT => self.fmt_enum_variant(node),
            SyntaxKind::LANGUAGE_DECL => self.fmt_language_decl(node),
            SyntaxKind::TEXT_ENTRY => self.fmt_text_entry(node),
            SyntaxKind::TYPE_DECL => self.fmt_type_decl(node),
            SyntaxKind::TYPE_REF => self.fmt_type_ref(node),
            SyntaxKind::TYPE_ARG_LIST => self.fmt_delim_list(node, "<", ">", false, false),
            SyntaxKind::RECORD_TYPE => self.fmt_delim_list(node, "{", "}", true, true),
            SyntaxKind::FIELD_TYPE => self.fmt_field_type(node),
            SyntaxKind::OPT_TYPE => self.fmt_opt_type(node),

            SyntaxKind::CONFIG_BLOCK => self.fmt_named_block(node, "config"),
            SyntaxKind::CONFIG_FIELD => self.fmt_config_field(node),
            SyntaxKind::GLOBAL_BLOCK => self.fmt_named_block(node, "global"),
            SyntaxKind::LOCAL_BLOCK => self.fmt_named_block(node, "local"),
            SyntaxKind::STATE_FIELD => self.fmt_state_field(node),
            SyntaxKind::WRITABLE_BY => self.fmt_writable_by(node),
            SyntaxKind::SCOPE_REF => self.fmt_scope_ref(node),

            SyntaxKind::API_DECL => self.fmt_api_decl(node),
            SyntaxKind::API_SETTING => self.fmt_kv_eq(node),
            SyntaxKind::ENDPOINT_DECL => self.fmt_endpoint_decl(node),
            SyntaxKind::PARAM_LIST => self.fmt_delim_list(node, "(", ")", false, false),
            SyntaxKind::PARAM => self.fmt_param(node),
            SyntaxKind::ENDPOINT_SETTINGS => self.fmt_endpoint_settings(node),

            SyntaxKind::BEHAVIORS_BLOCK => self.fmt_named_block(node, "behaviors"),
            SyntaxKind::BEHAVIOR_INST => self.fmt_behavior_inst(node),

            SyntaxKind::STATION_DECL => self.fmt_station_decl(node),
            SyntaxKind::TITLE_ITEM => self.fmt_title_item(node),
            SyntaxKind::LAYOUT_BLOCK => self.fmt_named_block(node, "layout"),
            SyntaxKind::WIDGET => self.fmt_widget(node),
            SyntaxKind::WIDGET_ID => self.fmt_widget_id(node),
            SyntaxKind::ARG_LIST => self.fmt_arg_list(node),
            SyntaxKind::ARG => self.fmt_kv_colon(node),
            SyntaxKind::WIDGET_CHILDREN => self.fmt_braced_lines(node, false),

            SyntaxKind::EVENTS_BLOCK => self.fmt_named_block(node, "events"),
            SyntaxKind::EVENT => self.fmt_event(node),
            SyntaxKind::EVENT_LABEL => self.fmt_event_label(node),
            SyntaxKind::TRIGGER => self.fmt_trigger(node),
            SyntaxKind::CHANGE_TRIGGER => self.fmt_change_trigger(node),
            SyntaxKind::BINDER_LIST => self.fmt_binder_list(node),
            SyntaxKind::POLICY => self.fmt_policy(node),
            SyntaxKind::POLICY_ARG_LIST => self.fmt_delim_list(node, "(", ")", false, false),
            SyntaxKind::POLICY_ARG => self.fmt_policy_arg(node),

            SyntaxKind::BLOCK => self.fmt_braced_lines(node, false),
            SyntaxKind::SUB_EVENT => self.fmt_sub_event(node),
            SyntaxKind::ELSE_BRANCH => self.fmt_else_branch(node),
            SyntaxKind::COND_LIST => self.fmt_cond_list(node),
            SyntaxKind::CONDITION => self.fmt_condition(node),

            SyntaxKind::SET_ACTION => self.fmt_set_action(node),
            SyntaxKind::RESET_ACTION => self.fmt_reset_action(node),
            SyntaxKind::LET_ACTION => self.fmt_let_action(node),
            SyntaxKind::GOTO_ACTION => self.fmt_goto_action(node),
            SyntaxKind::WAIT_ACTION => self.fmt_wait_action(node),
            SyntaxKind::STOP_ACTION => self.push_str("stop"),
            SyntaxKind::FOR_ACTION => self.fmt_for_action(node),
            SyntaxKind::MATCH_STMT => self.fmt_match_stmt(node),
            SyntaxKind::MATCH_STMT_ARM => self.fmt_match_stmt_arm(node),
            SyntaxKind::EXPR_ACTION => self.fmt_single_child(node),
            SyntaxKind::PLACE => self.fmt_joined_non_trivia(node),

            SyntaxKind::OR_PAT => self.fmt_or_pat(node),
            SyntaxKind::WILDCARD_PAT | SyntaxKind::IDENT_PAT => self.fmt_joined_non_trivia(node),
            SyntaxKind::LITERAL_PAT | SyntaxKind::RANGE_PAT => self.fmt_joined_non_trivia(node),
            SyntaxKind::VARIANT_PAT => self.fmt_variant_pat(node),
            SyntaxKind::PAT_ARG_LIST => self.fmt_delim_list(node, "(", ")", false, false),

            SyntaxKind::IF_EXPR => self.fmt_if_expr(node),
            SyntaxKind::MATCH_EXPR => self.fmt_match_expr(node),
            SyntaxKind::MATCH_EXPR_ARM => self.fmt_match_expr_arm(node),
            SyntaxKind::BINARY_EXPR => self.fmt_binary_expr(node),
            SyntaxKind::UNARY_EXPR => self.fmt_unary_expr(node),
            SyntaxKind::AWAIT_EXPR => self.fmt_await_expr(node),
            SyntaxKind::FIELD_EXPR => self.fmt_field_expr(node),
            SyntaxKind::CALL_EXPR => self.fmt_call_expr(node),
            SyntaxKind::CALL_ARG_LIST => self.fmt_call_args(node),
            SyntaxKind::INDEX_EXPR => self.fmt_index_expr(node),
            SyntaxKind::PAREN_EXPR => self.fmt_paren_expr(node),
            SyntaxKind::LITERAL_EXPR | SyntaxKind::IDENT_EXPR | SyntaxKind::SCOPE_EXPR => {
                self.fmt_joined_non_trivia(node);
            }
            SyntaxKind::LIST_LIT => self.fmt_delim_list(node, "[", "]", false, true),
            SyntaxKind::RECORD_LIT => self.fmt_delim_list(node, "{", "}", true, true),
            SyntaxKind::RECORD_ENTRY => self.fmt_kv_colon(node),
            SyntaxKind::STRING_LIT => self.fmt_string_lit(node),
            SyntaxKind::STRING_INTERP => self.fmt_string_interp(node),
            SyntaxKind::PATH => self.fmt_joined_non_trivia(node),

            SyntaxKind::ERROR => self.push_str(&node.text().to_string()),
            _ => self.push_str(&node.text().to_string()),
        }
    }

    // ---- Container / vertical block formatting ----

    fn fmt_source_file(&mut self, node: &SyntaxNode) {
        self.fmt_vertical_children(node, false);
    }

    /// Formats a sequence of vertical items and comments inside `SOURCE_FILE` or `{ ... }`,
    /// preserving 0-or-1 blank lines between items and keeping trailing end-of-line comments.
    fn fmt_vertical_children(&mut self, container: &SyntaxNode, skip_braces_and_header: bool) {
        let mut inside_body = !skip_braces_and_header;
        let mut pending_newlines: usize = 0;
        let mut has_emitted = false;

        for el in container.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) => {
                    if !inside_body {
                        if tok.kind() == SyntaxKind::L_BRACE {
                            inside_body = true;
                        }
                        continue;
                    }
                    match tok.kind() {
                        SyntaxKind::R_BRACE | SyntaxKind::SEMI => {}
                        SyntaxKind::NEWLINE => pending_newlines += 1,
                        SyntaxKind::WHITESPACE => {}
                        SyntaxKind::LINE_COMMENT
                        | SyntaxKind::DOC_COMMENT
                        | SyntaxKind::BLOCK_COMMENT => {
                            let text = tok.text().trim_end();
                            if has_emitted && pending_newlines == 0 {
                                self.push_char(' ');
                                self.push_str(text);
                            } else {
                                if has_emitted {
                                    if pending_newlines >= 2 {
                                        self.push_newline();
                                    }
                                    self.push_newline();
                                }
                                self.push_indent();
                                self.push_str(text);
                                has_emitted = true;
                            }
                            pending_newlines = 0;
                        }
                        _ => {}
                    }
                }
                NodeOrToken::Node(child) => {
                    if !inside_body {
                        continue;
                    }
                    if has_emitted {
                        if pending_newlines >= 2 {
                            self.push_newline();
                        }
                        self.push_newline();
                    }
                    self.push_indent();
                    self.fmt_node(&child);
                    has_emitted = true;
                    pending_newlines = 0;
                }
            }
        }
    }

    fn fmt_braced_lines(&mut self, node: &SyntaxNode, allow_single_inline: bool) {
        let has_children_or_comments = body_has_content(node);
        if !has_children_or_comments {
            self.push_str("{}");
            return;
        }
        if allow_single_inline && !has_any_comment_in_body(node) {
            let children: Vec<_> = node.children().collect();
            if children.len() == 1
                && let Some(flat_item) = self.try_flat(&children[0])
                && self.current_col() + flat_item.chars().count() + 4 <= MAX_LINE_WIDTH
            {
                self.push_str("{ ");
                self.push_str(&flat_item);
                self.push_str(" }");
                return;
            }
        }
        self.push_char('{');
        self.push_newline();
        self.indent += 1;
        self.fmt_vertical_children(node, true);
        self.indent -= 1;
        self.push_newline();
        self.push_indent();
        self.push_char('}');
    }

    fn fmt_named_block(&mut self, node: &SyntaxNode, kw: &str) {
        self.emit_attached_docs(node);
        self.push_str(kw);
        self.push_char(' ');
        self.fmt_braced_lines(node, false);
    }

    // ---- Top-level & declarations ----

    fn fmt_app_header(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("app ");
        let mut strings = node
            .children()
            .filter(|n| n.kind() == SyntaxKind::STRING_LIT);
        if let Some(name) = strings.next() {
            self.fmt_node(&name);
        }
        self.push_str(" version ");
        if let Some(ver) = strings.next() {
            self.fmt_node(&ver);
        }
        self.push_str(" start ");
        if let Some(start) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(start.text());
        }
        if let Some(meta) = find_child(node, SyntaxKind::META_BLOCK) {
            self.push_char(' ');
            self.fmt_node(&meta);
        }
    }

    fn fmt_enum_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("enum ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        self.push_char(' ');
        self.fmt_delim_list(node, "{", "}", true, true);
    }

    fn fmt_enum_variant(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        if let Some(wire) = find_child(node, SyntaxKind::STRING_LIT) {
            self.push_str(" = ");
            self.fmt_node(&wire);
        }
    }

    fn fmt_language_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("language ");
        let code = node
            .children_with_tokens()
            .filter_map(NodeOrToken::into_token)
            .filter(|t| t.kind().is_ident_like())
            .nth(1);
        if let Some(code) = code {
            self.push_str(code.text());
        }
        self.push_char(' ');
        self.fmt_braced_lines(node, false);
    }

    /// A long text puts its translation on the next line.
    fn fmt_text_entry(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let mut texts = node
            .children()
            .filter(|n| n.kind() == SyntaxKind::STRING_LIT);
        if let Some(text) = texts.next() {
            self.fmt_node(&text);
        }
        self.push_str(" =");
        if let Some(translation) = texts.next() {
            let flat = self.try_flat(&translation).unwrap_or_default();
            if self.current_col() + 1 + flat.chars().count() > MAX_LINE_WIDTH {
                self.push_newline();
                self.push_indent_extra(INDENT_WIDTH);
            } else {
                self.push_char(' ');
            }
            self.fmt_node(&translation);
        }
    }

    fn fmt_type_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("type ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        self.push_str(" = ");
        if let Some(ty) = node.children().next() {
            self.fmt_node(&ty);
        }
    }

    fn fmt_type_ref(&mut self, node: &SyntaxNode) {
        for child in node.children() {
            self.fmt_node(&child);
        }
    }

    fn fmt_field_type(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(name) = first_ident_like(node) {
            self.push_str(name.text());
        }
        if let Some(wire) = find_child(node, SyntaxKind::STRING_LIT) {
            self.push_str(" as ");
            self.fmt_node(&wire);
        }
        self.push_str(": ");
        if let Some(ty) = node.children().find(|n| n.kind() != SyntaxKind::STRING_LIT) {
            self.fmt_node(&ty);
        }
    }

    fn fmt_opt_type(&mut self, node: &SyntaxNode) {
        if let Some(inner) = node.children().next() {
            self.fmt_node(&inner);
        }
        self.push_char('?');
    }

    fn fmt_config_field(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(name) = first_ident_like(node) {
            self.push_str(name.text());
        }
        self.push_str(": ");
        let mut children = node.children();
        if let Some(ty) = children.next() {
            self.fmt_node(&ty);
        }
        if let Some(default_val) = children.next() {
            self.push_str(" = ");
            self.fmt_node(&default_val);
        }
    }

    fn fmt_state_field(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(name) = first_ident_like(node) {
            self.push_str(name.text());
        }
        self.push_str(": ");
        let mut children = node.children();
        if let Some(ty) = children.next() {
            self.fmt_node(&ty);
        }
        if let Some(init) = children.next() {
            self.push_str(" = ");
            self.fmt_node(&init);
        }
        if let Some(wb) = children.next() {
            self.push_char(' ');
            self.fmt_node(&wb);
        }
    }

    fn fmt_writable_by(&mut self, node: &SyntaxNode) {
        self.push_str("writable_by ");
        self.fmt_delim_list(node, "[", "]", false, false);
    }

    fn fmt_scope_ref(&mut self, node: &SyntaxNode) {
        self.fmt_joined_non_trivia(node);
    }

    fn fmt_api_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("api ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        self.push_char(' ');
        self.fmt_braced_lines(node, false);
    }

    fn fmt_kv_eq(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(key) = first_ident_like(node) {
            self.push_str(key.text());
        }
        self.push_str(" = ");
        if let Some(val) = node.children().next() {
            self.fmt_node(&val);
        }
    }

    fn fmt_kv_colon(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let mut saw_colon = false;
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::COLON => {
                    saw_colon = true;
                    self.push_str(": ");
                }
                NodeOrToken::Token(tok) if !saw_colon && tok.kind().is_ident_like() => {
                    self.push_str(tok.text());
                }
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::BLOCK_COMMENT => {
                    self.push_str(tok.text());
                    self.push_char(' ');
                }
                NodeOrToken::Node(child) => {
                    self.fmt_node(&child);
                }
                _ => {}
            }
        }
    }

    fn fmt_endpoint_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let idents: Vec<_> = node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|t| t.kind().is_ident_like())
            .collect();
        if let Some(method) = idents.first() {
            self.push_str(method.text());
            self.push_char(' ');
        }
        if let Some(name) = idents.get(1) {
            self.push_str(name.text());
        }
        if let Some(params) = find_child(node, SyntaxKind::PARAM_LIST) {
            self.fmt_node(&params);
        }
        if let Some(path_str) = find_child(node, SyntaxKind::STRING_LIT) {
            self.push_char(' ');
            self.fmt_node(&path_str);
        }
        if let Some(body_mode) = idents.get(2) {
            self.push_char(' ');
            self.push_str(body_mode.text());
        }
        self.push_str(" -> ");
        if let Some(resp_ty) = node.children().find(|n| {
            matches!(
                n.kind(),
                SyntaxKind::TYPE_REF | SyntaxKind::RECORD_TYPE | SyntaxKind::OPT_TYPE
            )
        }) {
            self.fmt_node(&resp_ty);
        }
        if let Some(settings) = find_child(node, SyntaxKind::ENDPOINT_SETTINGS) {
            self.push_char(' ');
            self.fmt_node(&settings);
        }
    }

    fn fmt_param(&mut self, node: &SyntaxNode) {
        let mut idents: Vec<_> = node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|t| t.kind().is_ident_like())
            .collect();
        // The `as` in front of a server name is written below.
        if find_child(node, SyntaxKind::STRING_LIT).is_some() {
            idents.pop();
        }
        if idents.len() >= 2 {
            self.push_str(idents[0].text());
            self.push_char(' ');
            self.push_str(idents[1].text());
        } else if let Some(name) = idents.first() {
            self.push_str(name.text());
        }
        if let Some(wire) = find_child(node, SyntaxKind::STRING_LIT) {
            self.push_str(" as ");
            self.fmt_node(&wire);
        }
        self.push_str(": ");
        if let Some(ty) = node.children().find(|n| n.kind() != SyntaxKind::STRING_LIT) {
            self.fmt_node(&ty);
        }
    }

    fn fmt_endpoint_settings(&mut self, node: &SyntaxNode) {
        self.fmt_braced_lines(node, true);
    }

    fn fmt_behavior_inst(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let idents: Vec<_> = node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|t| t.kind() == SyntaxKind::IDENT)
            .collect();
        if let Some(kind) = idents.first() {
            self.push_str(kind.text());
        }
        if let Some(name) = idents.get(1) {
            self.push_char(' ');
            self.push_str(name.text());
        }
        if let Some(props) = find_child(node, SyntaxKind::RECORD_LIT) {
            self.push_char(' ');
            self.fmt_node(&props);
        }
    }

    fn fmt_station_decl(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("station ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        self.push_char(' ');
        self.fmt_braced_lines(node, false);
    }

    fn fmt_title_item(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        self.push_str("title = ");
        if let Some(val) = node.children().next() {
            self.fmt_node(&val);
        }
    }

    fn fmt_widget(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        if let Some(kind) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(kind.text());
        }
        if let Some(id) = find_child(node, SyntaxKind::WIDGET_ID) {
            self.fmt_node(&id);
        }
        if let Some(args) = find_child(node, SyntaxKind::ARG_LIST) {
            self.fmt_node(&args);
        }
        if let Some(children) = find_child(node, SyntaxKind::WIDGET_CHILDREN) {
            self.push_char(' ');
            self.fmt_node(&children);
        }
    }

    fn fmt_widget_id(&mut self, node: &SyntaxNode) {
        self.push_char('#');
        if let Some(name) = first_ident_like(node) {
            self.push_str(name.text());
        }
    }

    /// Formats a widget `ARG_LIST` `(...)`, supporting both compact single-line, multiline with
    /// trailing comma, and "hugged last list/record" (`KeyValue(span: ..., items: [\n  ...\n])`).
    fn fmt_arg_list(&mut self, node: &SyntaxNode) {
        let items: Vec<_> = node.children().collect();
        if items.is_empty() && !has_any_comment_in_body(node) {
            self.push_str("()");
            return;
        }

        let has_trailing = has_trailing_comma(node);
        let has_line_cmt = has_line_comment_in_body(node);

        if !has_trailing && !has_line_cmt {
            // Try flat single-line first
            if let Some(flat) = self.try_flat_delim_items(&items, "(", ")", false)
                && self.current_col() + flat.chars().count() <= MAX_LINE_WIDTH
            {
                self.push_str(&flat);
                return;
            }

            // Try hugging a last argument whose value is itself a multiline ListLit or RecordLit
            if !self.flat_mode
                && let Some(last) = items.last()
                && let Some(last_val) = last.children().last()
                && matches!(
                    last_val.kind(),
                    SyntaxKind::LIST_LIT | SyntaxKind::RECORD_LIT
                )
                && (has_trailing_comma(&last_val)
                    || has_line_comment_in_body(&last_val)
                    || self
                        .try_flat(&last_val)
                        .is_none_or(|f| f.chars().count() > MAX_LINE_WIDTH))
            {
                let mut prefix = String::from("(");
                let mut prefix_ok = true;
                for arg in &items[..items.len() - 1] {
                    if let Some(f) = self.try_flat(arg) {
                        prefix.push_str(&f);
                        prefix.push_str(", ");
                    } else {
                        prefix_ok = false;
                        break;
                    }
                }
                if prefix_ok
                    && let Some(last_key) = first_ident_like(last)
                    && self.current_col() + prefix.chars().count() + last_key.text().len() + 3
                        <= MAX_LINE_WIDTH
                {
                    self.push_str(&prefix);
                    self.push_str(last_key.text());
                    self.push_str(": ");
                    self.fmt_node(&last_val);
                    self.push_char(')');
                    return;
                }
            }
        }

        self.fmt_delim_list_multiline(node, "(", ")", true);
    }

    // ---- Event sheets ----

    fn fmt_event(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);

        // Measure header without guard vs with guard so long `when` guards wrap cleanly (+4 spaces).
        let mut head = Formatter::new(self.indent);
        head.push_str("on ");
        if let Some(trig) = node
            .children()
            .find(|n| matches!(n.kind(), SyntaxKind::TRIGGER | SyntaxKind::CHANGE_TRIGGER))
        {
            head.fmt_node(&trig);
        }
        if let Some(label) = find_child(node, SyntaxKind::EVENT_LABEL) {
            head.push_char(' ');
            head.fmt_node(&label);
        }
        if let Some(policy) = find_child(node, SyntaxKind::POLICY) {
            head.push_char(' ');
            head.fmt_node(&policy);
        }

        let guard_str = find_child(node, SyntaxKind::COND_LIST).map(|g| {
            let mut gf = Formatter::new(self.indent);
            gf.fmt_node(&g);
            gf.out
        });

        self.push_str(&head.out);
        if let Some(g) = guard_str {
            let one_line_len = self.current_col() + " when ".len() + g.chars().count() + 2;
            if one_line_len <= MAX_LINE_WIDTH && !g.contains('\n') {
                self.push_str(" when ");
                self.push_str(&g);
            } else {
                self.push_newline();
                self.push_indent_extra(4);
                self.push_str("when ");
                self.push_str(&g);
            }
        }

        if let Some(body) = find_child(node, SyntaxKind::BLOCK) {
            self.push_char(' ');
            self.fmt_node(&body);
        }
    }

    fn fmt_event_label(&mut self, node: &SyntaxNode) {
        self.push_str("as ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
    }

    fn fmt_trigger(&mut self, node: &SyntaxNode) {
        for child in node.children() {
            self.fmt_node(&child);
        }
    }

    fn fmt_change_trigger(&mut self, node: &SyntaxNode) {
        self.push_str("change ");
        for child in node.children() {
            self.fmt_node(&child);
        }
    }

    fn fmt_binder_list(&mut self, node: &SyntaxNode) {
        self.push_char('(');
        let mut first = true;
        for tok in node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|t| t.kind() == SyntaxKind::IDENT)
        {
            if !first {
                self.push_str(", ");
            }
            first = false;
            self.push_str(tok.text());
        }
        self.push_char(')');
    }

    fn fmt_policy(&mut self, node: &SyntaxNode) {
        if let Some(kw) = node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::DROP_IF_BUSY_KW
                        | SyntaxKind::CANCEL_PREVIOUS_KW
                        | SyntaxKind::QUEUE_KW
                )
            })
        {
            self.push_str(kw.text());
        }
        if let Some(args) = find_child(node, SyntaxKind::POLICY_ARG_LIST) {
            self.fmt_node(&args);
        }
    }

    fn fmt_policy_arg(&mut self, node: &SyntaxNode) {
        if find_token(node, SyntaxKind::COLON).is_some() {
            self.fmt_kv_colon(node);
        } else if let Some(expr) = node.children().next() {
            self.fmt_node(&expr);
        } else {
            self.fmt_joined_non_trivia(node);
        }
    }

    fn fmt_sub_event(&mut self, node: &SyntaxNode) {
        self.push_str("when ");
        if let Some(conds) = find_child(node, SyntaxKind::COND_LIST) {
            self.fmt_node(&conds);
        }
        if let Some(body) = find_child(node, SyntaxKind::BLOCK) {
            self.push_char(' ');
            self.fmt_node(&body);
        }
        for br in node
            .children()
            .filter(|n| n.kind() == SyntaxKind::ELSE_BRANCH)
        {
            self.push_char(' ');
            self.fmt_node(&br);
        }
    }

    fn fmt_else_branch(&mut self, node: &SyntaxNode) {
        self.push_str("else ");
        if let Some(conds) = find_child(node, SyntaxKind::COND_LIST) {
            self.push_str("when ");
            self.fmt_node(&conds);
            self.push_char(' ');
        }
        if let Some(body) = find_child(node, SyntaxKind::BLOCK) {
            self.fmt_node(&body);
        }
    }

    fn fmt_cond_list(&mut self, node: &SyntaxNode) {
        for (i, cond) in node.children().enumerate() {
            if i > 0 {
                self.push_str(", ");
            }
            self.fmt_node(&cond);
        }
    }

    fn fmt_condition(&mut self, node: &SyntaxNode) {
        let mut children = node.children();
        if let Some(expr) = children.next() {
            self.fmt_node(&expr);
        }
        if let Some(pat) = children.next() {
            self.push_str(" is ");
            self.fmt_node(&pat);
        }
    }

    fn fmt_set_action(&mut self, node: &SyntaxNode) {
        self.push_str("set ");
        let mut children = node.children();
        if let Some(place) = children.next() {
            self.fmt_node(&place);
        }
        if let Some(op) = node
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .find(|t| {
                matches!(
                    t.kind(),
                    SyntaxKind::EQ | SyntaxKind::PLUS_EQ | SyntaxKind::MINUS_EQ
                )
            })
        {
            self.push_char(' ');
            self.push_str(op.text());
            self.push_char(' ');
        }
        if let Some(val) = children.next() {
            self.fmt_node(&val);
        }
    }

    fn fmt_reset_action(&mut self, node: &SyntaxNode) {
        self.push_str("reset ");
        if let Some(place) = node.children().next() {
            self.fmt_node(&place);
        }
    }

    fn fmt_let_action(&mut self, node: &SyntaxNode) {
        self.push_str("let ");
        if let Some(name) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(name.text());
        }
        let children: Vec<_> = node.children().collect();
        if find_token(node, SyntaxKind::COLON).is_some() && children.len() >= 2 {
            self.push_str(": ");
            self.fmt_node(&children[0]);
            self.push_str(" = ");
            self.fmt_node(&children[1]);
        } else if let Some(val) = children.first() {
            self.push_str(" = ");
            self.fmt_node(val);
        }
    }

    fn fmt_goto_action(&mut self, node: &SyntaxNode) {
        self.push_str("goto ");
        if let Some(target) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(target.text());
        }
    }

    fn fmt_wait_action(&mut self, node: &SyntaxNode) {
        self.push_str("wait ");
        if let Some(dur) = node.children().next() {
            self.fmt_node(&dur);
        }
    }

    fn fmt_for_action(&mut self, node: &SyntaxNode) {
        self.push_str("for ");
        if let Some(binder) = find_token(node, SyntaxKind::IDENT) {
            self.push_str(binder.text());
        }
        self.push_str(" in ");
        let mut children = node.children();
        if let Some(iter) = children.next() {
            self.fmt_node(&iter);
        }
        if let Some(body) = children.next() {
            self.push_char(' ');
            self.fmt_node(&body);
        }
    }

    fn fmt_match_stmt(&mut self, node: &SyntaxNode) {
        self.push_str("match ");
        if let Some(scrut) = node.children().next() {
            self.fmt_node(&scrut);
        }
        self.push_char(' ');
        self.fmt_braced_lines(node, false);
    }

    fn fmt_match_stmt_arm(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let mut children = node.children();
        if let Some(pat) = children.next() {
            self.fmt_node(&pat);
        }
        self.push_str(" => ");
        if let Some(body) = children.next() {
            self.fmt_node(&body);
        }
    }

    // ---- Patterns ----

    fn fmt_or_pat(&mut self, node: &SyntaxNode) {
        for (i, pat) in node.children().enumerate() {
            if i > 0 {
                self.push_str(" | ");
            }
            self.fmt_node(&pat);
        }
    }

    fn fmt_variant_pat(&mut self, node: &SyntaxNode) {
        for child in node.children() {
            self.fmt_node(&child);
        }
    }

    // ---- Expressions ----

    fn fmt_if_expr(&mut self, node: &SyntaxNode) {
        let mut children = node.children();
        self.push_str("if ");
        if let Some(c) = children.next() {
            self.fmt_node(&c);
        }
        self.push_str(" then ");
        if let Some(t) = children.next() {
            self.fmt_node(&t);
        }
        self.push_str(" else ");
        if let Some(e) = children.next() {
            self.fmt_node(&e);
        }
    }

    fn fmt_match_expr(&mut self, node: &SyntaxNode) {
        self.push_str("match ");
        if let Some(scrut) = node.children().next() {
            self.fmt_node(&scrut);
        }
        self.push_char(' ');
        self.fmt_delim_list_multiline(node, "{", "}", true);
    }

    fn fmt_match_expr_arm(&mut self, node: &SyntaxNode) {
        self.emit_attached_docs(node);
        let mut children = node.children();
        if let Some(pat) = children.next() {
            self.fmt_node(&pat);
        }
        self.push_str(" => ");
        if let Some(val) = children.next() {
            self.fmt_node(&val);
        }
    }

    fn fmt_binary_expr(&mut self, node: &SyntaxNode) {
        let mut saw_lhs = false;
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Node(child) => {
                    self.fmt_node(&child);
                    saw_lhs = true;
                }
                NodeOrToken::Token(tok) if !tok.kind().is_trivia() => {
                    if saw_lhs {
                        self.push_char(' ');
                    }
                    self.push_str(tok.text());
                    self.push_char(' ');
                }
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::BLOCK_COMMENT => {
                    self.push_str(tok.text());
                    self.push_char(' ');
                }
                _ => {}
            }
        }
    }

    fn fmt_unary_expr(&mut self, node: &SyntaxNode) {
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::NOT_KW => {
                    self.push_str("not ");
                }
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::MINUS => {
                    self.push_char('-');
                }
                NodeOrToken::Token(tok) if tok.kind() == SyntaxKind::BLOCK_COMMENT => {
                    self.push_str(tok.text());
                    self.push_char(' ');
                }
                NodeOrToken::Node(child) => self.fmt_node(&child),
                _ => {}
            }
        }
    }

    fn fmt_await_expr(&mut self, node: &SyntaxNode) {
        self.push_str("await ");
        for tok in self.emit_inline_comments_between(node) {
            self.push_str(tok.text());
            self.push_char(' ');
        }
        if let Some(inner) = node.children().next() {
            self.fmt_node(&inner);
        }
    }

    fn fmt_field_expr(&mut self, node: &SyntaxNode) {
        if let Some(base) = node.children().next() {
            self.fmt_node(&base);
        }
        self.push_char('.');
        if let Some(field) = first_ident_like(node) {
            self.push_str(field.text());
        }
    }

    fn fmt_call_expr(&mut self, node: &SyntaxNode) {
        for child in node.children() {
            self.fmt_node(&child);
        }
    }

    /// One record that is too long for the line shares it with its call: `store.add({` … `})`.
    fn fmt_call_args(&mut self, node: &SyntaxNode) {
        let items = delim_body_nodes(node, "(");
        if let [record] = items.as_slice()
            && record.kind() == SyntaxKind::RECORD_LIT
            && !has_any_comment_in_body(node)
            && (has_trailing_comma(record)
                || has_line_comment_in_body(record)
                || self
                    .try_flat(record)
                    .is_none_or(|f| self.current_col() + f.chars().count() + 2 > MAX_LINE_WIDTH))
        {
            self.push_char('(');
            self.fmt_delim_list_multiline(record, "{", "}", true);
            self.push_char(')');
            return;
        }
        self.fmt_delim_list(node, "(", ")", false, false);
    }

    fn fmt_index_expr(&mut self, node: &SyntaxNode) {
        let mut children = node.children();
        if let Some(base) = children.next() {
            self.fmt_node(&base);
        }
        self.push_char('[');
        if let Some(idx) = children.next() {
            self.fmt_node(&idx);
        }
        self.push_char(']');
    }

    fn fmt_paren_expr(&mut self, node: &SyntaxNode) {
        self.push_char('(');
        for tok in self.emit_inline_comments_between(node) {
            self.push_str(tok.text());
            self.push_char(' ');
        }
        if let Some(inner) = node.children().next() {
            self.fmt_node(&inner);
        }
        self.push_char(')');
    }

    fn fmt_string_lit(&mut self, node: &SyntaxNode) {
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) => self.push_str(tok.text()),
                NodeOrToken::Node(child) => self.fmt_node(&child),
            }
        }
    }

    fn fmt_string_interp(&mut self, node: &SyntaxNode) {
        self.push_char('{');
        if let Some(expr) = node.children().next() {
            self.fmt_node(&expr);
        }
        self.push_char('}');
    }

    // ---- Delimited comma-separated list formatting (flat vs multiline) ----

    fn fmt_delim_list(
        &mut self,
        node: &SyntaxNode,
        open: &str,
        close: &str,
        space_inside_flat: bool,
        trailing_comma_when_multiline: bool,
    ) {
        let items = delim_body_nodes(node, open);
        if items.is_empty() && !has_any_comment_in_body(node) {
            self.push_str(open);
            self.push_str(close);
            return;
        }

        let force_multiline = has_trailing_comma(node) || has_line_comment_in_body(node);
        if !force_multiline
            && let Some(flat) = self.try_flat_delim_items(&items, open, close, space_inside_flat)
            && self.current_col() + flat.chars().count() <= MAX_LINE_WIDTH
        {
            self.push_str(&flat);
            return;
        }

        if open == "[" && self.fmt_short_values(node, &items) {
            return;
        }
        self.fmt_delim_list_multiline(node, open, close, trailing_comma_when_multiline);
    }

    /// A list of short values that is too long for one line, such as the days of a month, fills its
    /// lines instead of taking one for each value (A-82). Returns `false` for any other list.
    fn fmt_short_values(&mut self, node: &SyntaxNode, items: &[SyntaxNode]) -> bool {
        let short: Option<Vec<String>> = items
            .iter()
            .map(|item| {
                matches!(
                    item.kind(),
                    SyntaxKind::LITERAL_EXPR | SyntaxKind::STRING_LIT
                )
                .then(|| self.try_flat(item))
                .flatten()
                .filter(|s| s.chars().count() <= SHORT_VALUE_WIDTH)
            })
            .collect();
        let Some(short) = short.filter(|_| !has_any_comment_in_body(node)) else {
            return false;
        };
        let flat = short.iter().map(|s| s.chars().count() + 2).sum::<usize>();
        // One that would fit on a line is spread out because its author put a comma at the end.
        if self.current_col() + flat <= MAX_LINE_WIDTH {
            return false;
        }
        self.push_char('[');
        self.indent += 1;
        let mut col = usize::MAX;
        for value in &short {
            let width = value.chars().count() + 1;
            if col.saturating_add(width + 1) > MAX_LINE_WIDTH {
                self.push_newline();
                self.push_indent();
            } else {
                self.push_char(' ');
            }
            self.push_str(value);
            self.push_char(',');
            col = self.current_col();
        }
        self.indent -= 1;
        self.push_newline();
        self.push_indent();
        self.push_char(']');
        true
    }

    fn try_flat_delim_items(
        &self,
        items: &[SyntaxNode],
        open: &str,
        close: &str,
        space_inside: bool,
    ) -> Option<String> {
        let mut s = String::new();
        s.push_str(open);
        if space_inside && !items.is_empty() {
            s.push(' ');
        }
        for (i, item) in items.iter().enumerate() {
            if i > 0 {
                s.push_str(", ");
            }
            s.push_str(&self.try_flat(item)?);
        }
        if space_inside && !items.is_empty() {
            s.push(' ');
        }
        s.push_str(close);
        Some(s)
    }

    fn fmt_delim_list_multiline(
        &mut self,
        node: &SyntaxNode,
        open: &str,
        close: &str,
        trailing_comma: bool,
    ) {
        self.push_str(open);
        self.push_newline();
        self.indent += 1;

        let open_kind = delim_kind(open);
        let close_kind = delim_kind(close);
        let mut inside = false;
        let mut pending_newlines: usize = 0;
        let mut has_emitted = false;
        let mut last_was_item = false;

        // Pre-count total items so we know when to suppress trailing comma if disabled.
        let total_items = delim_body_nodes(node, open).len();
        let mut item_idx = 0usize;

        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) => {
                    if !inside {
                        if tok.kind() == open_kind {
                            inside = true;
                        }
                        continue;
                    }
                    if tok.kind() == close_kind {
                        break;
                    }
                    match tok.kind() {
                        SyntaxKind::COMMA | SyntaxKind::WHITESPACE => {}
                        SyntaxKind::NEWLINE => pending_newlines += 1,
                        SyntaxKind::LINE_COMMENT
                        | SyntaxKind::DOC_COMMENT
                        | SyntaxKind::BLOCK_COMMENT => {
                            let text = tok.text().trim_end();
                            if has_emitted && pending_newlines == 0 && last_was_item {
                                self.push_char(' ');
                                self.push_str(text);
                            } else {
                                if has_emitted {
                                    if pending_newlines >= 2 {
                                        self.push_newline();
                                    }
                                    self.push_newline();
                                }
                                self.push_indent();
                                self.push_str(text);
                                has_emitted = true;
                            }
                            last_was_item = false;
                            pending_newlines = 0;
                        }
                        _ => {}
                    }
                }
                NodeOrToken::Node(child) => {
                    if !inside {
                        continue;
                    }
                    if has_emitted {
                        if pending_newlines >= 2 {
                            self.push_newline();
                        }
                        self.push_newline();
                    }
                    self.push_indent();
                    self.fmt_node(&child);
                    item_idx += 1;
                    if trailing_comma || item_idx < total_items {
                        self.push_char(',');
                    }
                    has_emitted = true;
                    last_was_item = true;
                    pending_newlines = 0;
                }
            }
        }

        self.indent -= 1;
        self.push_newline();
        self.push_indent();
        self.push_str(close);
    }

    // ---- Low-level token helpers ----

    fn fmt_single_child(&mut self, node: &SyntaxNode) {
        if let Some(child) = node.children().next() {
            self.fmt_node(&child);
        }
    }

    fn fmt_joined_non_trivia(&mut self, node: &SyntaxNode) {
        for el in node.children_with_tokens() {
            match el {
                NodeOrToken::Token(tok) if !tok.kind().is_trivia() => {
                    self.push_str(tok.text());
                }
                NodeOrToken::Node(child) => self.fmt_node(&child),
                _ => {}
            }
        }
    }
}

fn find_child(node: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxNode> {
    node.children().find(|n| n.kind() == kind)
}

fn find_token(node: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxToken> {
    node.children_with_tokens()
        .filter_map(|el| el.into_token())
        .find(|t| t.kind() == kind)
}

fn first_ident_like(node: &SyntaxNode) -> Option<SyntaxToken> {
    node.children_with_tokens()
        .filter_map(|el| el.into_token())
        .find(|t| t.kind().is_ident_like())
}

fn delim_kind(s: &str) -> SyntaxKind {
    match s {
        "{" => SyntaxKind::L_BRACE,
        "}" => SyntaxKind::R_BRACE,
        "(" => SyntaxKind::L_PAREN,
        ")" => SyntaxKind::R_PAREN,
        "[" => SyntaxKind::L_BRACKET,
        "]" => SyntaxKind::R_BRACKET,
        "<" => SyntaxKind::LT,
        ">" => SyntaxKind::GT,
        _ => SyntaxKind::EOF,
    }
}

fn delim_body_nodes(node: &SyntaxNode, open: &str) -> Vec<SyntaxNode> {
    let open_kind = delim_kind(open);
    let mut inside = false;
    let mut out = Vec::new();
    for el in node.children_with_tokens() {
        match el {
            NodeOrToken::Token(tok) if !inside && tok.kind() == open_kind => inside = true,
            NodeOrToken::Node(child) if inside => out.push(child),
            _ => {}
        }
    }
    out
}

fn body_has_content(node: &SyntaxNode) -> bool {
    let mut inside = false;
    for el in node.children_with_tokens() {
        match el {
            NodeOrToken::Token(tok) if !inside => {
                if tok.kind() == SyntaxKind::L_BRACE {
                    inside = true;
                }
            }
            NodeOrToken::Token(tok) => {
                if tok.kind() == SyntaxKind::R_BRACE {
                    break;
                }
                if matches!(
                    tok.kind(),
                    SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT | SyntaxKind::BLOCK_COMMENT
                ) {
                    return true;
                }
            }
            NodeOrToken::Node(_) if inside => return true,
            _ => {}
        }
    }
    false
}

fn has_any_comment_in_body(node: &SyntaxNode) -> bool {
    let mut inside = false;
    for el in node.children_with_tokens() {
        match el {
            NodeOrToken::Token(tok) if !inside => {
                if matches!(
                    tok.kind(),
                    SyntaxKind::L_BRACE
                        | SyntaxKind::L_PAREN
                        | SyntaxKind::L_BRACKET
                        | SyntaxKind::LT
                ) {
                    inside = true;
                }
            }
            NodeOrToken::Token(tok)
                if matches!(
                    tok.kind(),
                    SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT | SyntaxKind::BLOCK_COMMENT
                ) =>
            {
                return true;
            }
            _ => {}
        }
    }
    false
}

fn has_line_comment_in_body(node: &SyntaxNode) -> bool {
    let mut inside = false;
    for el in node.children_with_tokens() {
        match el {
            NodeOrToken::Token(tok) if !inside => {
                if matches!(
                    tok.kind(),
                    SyntaxKind::L_BRACE
                        | SyntaxKind::L_PAREN
                        | SyntaxKind::L_BRACKET
                        | SyntaxKind::LT
                ) {
                    inside = true;
                }
            }
            NodeOrToken::Token(tok)
                if matches!(
                    tok.kind(),
                    SyntaxKind::LINE_COMMENT | SyntaxKind::DOC_COMMENT
                ) =>
            {
                return true;
            }
            _ => {}
        }
    }
    false
}

fn has_trailing_comma(node: &SyntaxNode) -> bool {
    let mut last_meaningful: Option<SyntaxKind> = None;
    for el in node.children_with_tokens() {
        match el {
            NodeOrToken::Token(tok) if tok.kind().is_trivia() => {}
            NodeOrToken::Token(tok)
                if matches!(
                    tok.kind(),
                    SyntaxKind::R_BRACE
                        | SyntaxKind::R_PAREN
                        | SyntaxKind::R_BRACKET
                        | SyntaxKind::GT
                ) =>
            {
                return last_meaningful == Some(SyntaxKind::COMMA);
            }
            NodeOrToken::Token(tok) => last_meaningful = Some(tok.kind()),
            NodeOrToken::Node(n) => last_meaningful = Some(n.kind()),
        }
    }
    false
}
