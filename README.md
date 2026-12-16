# `gigi-ui`

A Construct-3-inspired visual IDE (**GIGI Studio**), typed `.gigiui` DSL compiler (**`gigiui-c`**), and Tauri v2 desktop client runtime (**GIGI Station**) for REST-first Manufacturing Execution System (MES) apps and internal engineering tools.

See **[RFC-001](docs/rfc/RFC-001-GIGI-UI.md)** for the full architecture and **[PROGRESS.md](docs/rfc/PROGRESS.md)** for the milestone & PR tracker.

## Monorepo Layout

- `crates/` — Rust workspace:
  - `gigiui-syntax` — lexer, `rowan`-based lossless CST, resilient parser, AST views, formatter
  - `gigiui-behaviors` — built-in behavior and widget descriptors
  - `gigiui-sema` — HIR, name resolution, `local`/`global` isolation, `writable_by`, type checking, exhaustiveness
  - `gigiui-ir` — versioned IR schema and HIR → IR lowering
  - `gigiui-edit` — lossless visual-to-text CST edit engine
  - `gigiui-pkg` — `.gigiui.pkg` envelope (`ceci-artifact-v1`), JCS, `blake3`, Ed25519, `TrustVerifier`
  - `gigiui-host` — Tauri-agnostic host services (`ApiTransport`, `PackageSource`, HTTP, files, watcher, audio, `ScopeRegistry`)
  - `gigiui-c` — CLI binary (`check`, `fmt`, `build`, `pack`, `sign`, `verify`, `keygen`, `inspect`)
  - `gigiui-wasm` — WASM facade for GIGI Studio
- `packages/` — TypeScript & Svelte 5 packages (`@gigiui/ir-types`, `@gigiui/host-bridge`, `@gigiui/runtime-core`, `@gigiui/runtime-svelte`, `@gigiui/mock-sim`, `@gigiui/studio-ide`)
- `apps/` — Desktop shells (`station-tauri`, `studio-tauri`; Rust `src-tauri` added in PR-12 / PR-14)
- `examples/` — Reference `.gigiui` applications ([MES station](examples/mes_station_rest.gigiui), [Batch processor](examples/tool_batch_processor.gigiui))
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
