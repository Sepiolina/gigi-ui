# Gembarq

A Construct-3-inspired visual IDE (**Gembarq Studio**), typed `.gembarq` DSL compiler (**`gembarq-c`**), and Tauri v2 desktop client runtime (**Gembarq Station**) for REST-first Manufacturing Execution System (MES) apps and internal engineering tools.

> Formerly `gigi-ui` (GIGI Studio, `gigiui-c`, GIGI Station). The project was renamed to Gembarq on 2026-12-20; see RFC amendment A-30 for what changed for installed stations.

See **[RFC-001](docs/rfc/RFC-001-GEMBARQ.md)** for the full architecture and **[PROGRESS.md](docs/rfc/PROGRESS.md)** for the milestone & PR tracker.

## Monorepo Layout

- `crates/` — Rust workspace:
  - `gembarq-syntax` — lexer, `rowan`-based lossless CST, resilient parser, AST views, formatter
  - `gembarq-behaviors` — built-in behavior and widget descriptors
  - `gembarq-sema` — HIR, name resolution, `local`/`global` isolation, `writable_by`, type checking, exhaustiveness
  - `gembarq-ir` — versioned IR schema and HIR → IR lowering
  - `gembarq-edit` — lossless visual-to-text CST edit engine
  - `gembarq-pkg` — `.gembarq.pkg` envelope (`gembarq-pkg-v1`), JCS, `blake3`, Ed25519, `TrustVerifier`
  - `gembarq-host` — Tauri-agnostic host services (`ApiTransport`, `PackageSource`, HTTP, files, watcher, audio, `ScopeRegistry`)
  - `gembarq-c` — CLI binary (`check`, `fmt`, `build`, `pack`, `sign`, `verify`, `keygen`, `inspect`)
  - `gembarq-wasm` — WASM facade for Gembarq Studio
- `packages/` — TypeScript & Svelte 5 packages (`@gembarq/ir-types`, `@gembarq/host-bridge`, `@gembarq/runtime-core`, `@gembarq/runtime-svelte`, `@gembarq/mock-sim`, `@gembarq/studio-ide`)
- `apps/` — Desktop shells (`station-tauri`, `studio-tauri`; Rust `src-tauri` added in PR-12 / PR-14)
- `examples/` — Reference `.gembarq` applications ([MES station](examples/mes_station_rest.gembarq), [Batch processor](examples/tool_batch_processor.gembarq))
- `tests/` — Shared parser/formatter/sema/IR golden fixtures and runtime conformance scenarios

## Local Prerequisites

- **Rust** `1.97.0` (`rustup` reads `rust-toolchain.toml` automatically, including `rustfmt`, `clippy`, and `wasm32-unknown-unknown`)
- **Node.js** `26.8.1` (see `.node-version` / `.nvmrc`)
- **pnpm** `10.12.4` — Corepack is not bundled with Node ≥ 25, so install pnpm directly:
  ```sh
  npm install -g pnpm@10.12.4
  ```

## Common Commands

```sh
# Rust checks
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Frontend / TS checks
pnpm install
pnpm -r typecheck
pnpm -r lint
pnpm -r test
```
