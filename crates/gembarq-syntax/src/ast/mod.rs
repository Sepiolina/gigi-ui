//! Zero-cost typed AST views over the lossless `rowan` CST (RFC-001 §7).
//!
//! Every AST type wraps a [`SyntaxNode`] directly without allocating or copying, so callers can
//! traverse typed structure (`SourceFile`, `StationDecl`, `Event`, `Expr`, …) while retaining
//! exact byte spans and trivia access via [`AstNode::syntax`].

mod nodes;

use std::marker::PhantomData;

use rowan::SyntaxNodeChildren;

use crate::{GembarqLanguage, SyntaxKind, SyntaxNode, SyntaxToken};

pub use nodes::*;

/// Common trait implemented by every typed AST node wrapper over [`SyntaxNode`].
pub trait AstNode: Sized {
    /// Returns `true` if a node of `kind` can be cast into `Self`.
    fn can_cast(kind: SyntaxKind) -> bool;

    /// Attempts to cast a generic [`SyntaxNode`] into `Self`.
    fn cast(syntax: SyntaxNode) -> Option<Self>;

    /// Returns a reference to the underlying lossless [`SyntaxNode`].
    fn syntax(&self) -> &SyntaxNode;

    /// Returns any `///` documentation comment tokens directly attached to this node.
    fn doc_comments(&self) -> Vec<SyntaxToken> {
        self.syntax()
            .children_with_tokens()
            .filter_map(|el| el.into_token())
            .filter(|tok| tok.kind() == SyntaxKind::DOC_COMMENT)
            .collect()
    }
}

/// Iterator over typed child AST nodes of type `N`.
#[derive(Debug, Clone)]
pub struct AstChildren<N> {
    inner: SyntaxNodeChildren<GembarqLanguage>,
    _marker: PhantomData<N>,
}

impl<N> AstChildren<N> {
    pub(crate) fn new(parent: &SyntaxNode) -> Self {
        Self {
            inner: parent.children(),
            _marker: PhantomData,
        }
    }
}

impl<N: AstNode> Iterator for AstChildren<N> {
    type Item = N;

    fn next(&mut self) -> Option<Self::Item> {
        self.inner.find_map(N::cast)
    }
}

/// Low-level helper functions for implementing typed accessors.
pub(crate) mod support {
    use super::*;

    pub(crate) fn child<N: AstNode>(parent: &SyntaxNode) -> Option<N> {
        parent.children().find_map(N::cast)
    }

    pub(crate) fn children<N: AstNode>(parent: &SyntaxNode) -> AstChildren<N> {
        AstChildren::new(parent)
    }

    pub(crate) fn token(parent: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxToken> {
        parent
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|it| it.kind() == kind)
    }

    pub(crate) fn nth_token(
        parent: &SyntaxNode,
        kind: SyntaxKind,
        n: usize,
    ) -> Option<SyntaxToken> {
        parent
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|it| it.kind() == kind)
            .nth(n)
    }

    pub(crate) fn first_ident_like(parent: &SyntaxNode) -> Option<SyntaxToken> {
        parent
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .find(|it| it.kind().is_ident_like())
    }

    pub(crate) fn nth_ident_like(parent: &SyntaxNode, n: usize) -> Option<SyntaxToken> {
        parent
            .children_with_tokens()
            .filter_map(|it| it.into_token())
            .filter(|it| it.kind().is_ident_like())
            .nth(n)
    }
}
