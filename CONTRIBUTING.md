# Contributing to `gembarq`

This repository is built incrementally following [RFC-001](docs/rfc/RFC-001-GEMBARQ.md) and tracked PR by PR in [PROGRESS.md](docs/rfc/PROGRESS.md).

## Architectural Boundaries

1. **Compiler crates stay pure (`gembarq-syntax`, `gembarq-behaviors`, `gembarq-sema`, `gembarq-ir`, `gembarq-edit`):**
   no filesystem I/O, Tokio, or Tauri dependencies, so everything compiles cleanly to `wasm32-unknown-unknown`.
2. **Host logic stays Tauri-agnostic (`gembarq-host`):**
   `apps/*/src-tauri` crates are thin IPC adapters so host services are tested directly with `cargo test`.
3. **Runtime core stays framework-agnostic (`@gembarq/runtime-core`):**
   no DOM or Svelte imports; event sheet execution, concurrency policies, and station teardown run under Vitest with a virtual clock and `FakeHost`.
4. **Line endings:** `.gitattributes` enforces LF across all source and `.gembarq` files so builds produce identical IR digests on Windows and Linux.

## PR Definition of Done

Before opening or merging a PR (`pnpm run ci` runs the checks below that CI runs; see [AGENTS.md](AGENTS.md) for the workflow, also when working with an AI assistant):

- [ ] `cargo fmt --all -- --check`
- [ ] `cargo clippy --workspace --all-targets -- -D warnings`
- [ ] `cargo test --workspace`
- [ ] `pnpm -r typecheck && pnpm -r lint && pnpm -r test`
- [ ] CI green on both `ubuntu-22.04` and `windows-2022`
- [ ] New diagnostics include both failing and passing fixtures
- [ ] Public Rust and TS APIs have doc comments
- [ ] `docs/rfc/PROGRESS.md` is updated (status board, session log, handoff notes)
- [ ] If design details change during implementation, amend `docs/rfc/RFC-001-GEMBARQ.md` and log the amendment in `docs/rfc/PROGRESS.md` §4
