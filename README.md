# Gembarq

A Construct-3-inspired visual IDE (**Gembarq Studio**), typed `.gembarq` DSL compiler (**`gembarq-c`**), and Tauri v2 desktop client runtime (**Gembarq Instancer**) for REST-first Manufacturing Execution System (MES) apps and internal engineering tools.

> Formerly `gigi-ui` (GIGI Studio, `gigiui-c`, GIGI Station). The project was renamed to Gembarq on 2026-12-20; see RFC amendment A-30 for what changed for installed PCs.

See **[RFC-001](docs/rfc/RFC-001-GEMBARQ.md)** for the full architecture and **[PROGRESS.md](docs/rfc/PROGRESS.md)** for the milestone & PR tracker.

**Download:** installers for Gembarq Studio and Gembarq Instancer (Windows `.exe`/`.msi`, Linux `.deb`/AppImage) and the `gembarq-c` compiler are on the [Releases](https://github.com/Sepiolina/gigi-ui/releases) page. Studio updates itself from the latest release (**Help → Look for updates…**); pre-releases are only on that page. [docs/releases](docs/releases/README.md) says how to make a release. The installers are not code-signed yet.

**Working with AI coding assistants** (Codex, Antigravity, Claude Code, Cursor, Copilot, Gemini CLI, …):

- To change Gembarq itself, the assistant reads **[AGENTS.md](AGENTS.md)**. `CLAUDE.md`, `GEMINI.md` and `.github/copilot-instructions.md` point to it.
- To **write a Gembarq app**, use **[templates/project/AGENTS.md](templates/project/AGENTS.md)**: the work loop with `gembarq-c check` and `explain`, the language rules models get wrong, and a complete example that is compiled in CI. Studio's **New project…** adds it, with `CLAUDE.md` and `GEMINI.md`, when you tick **Add files for AI coding assistants** (off by default). For an existing app, copy it next to the `.gembarq` file.
- Studio shows nothing about AI by default. To turn on its optional helper (Help → About), or to train a small model for it, see **[docs/ai-helper.md](docs/ai-helper.md)**.

## Monorepo Layout

- `crates/` — Rust workspace:
  - `gembarq-syntax` — lexer, `rowan`-based lossless CST, resilient parser, AST views, formatter
  - `gembarq-behaviors` — built-in behavior and widget descriptors
  - `gembarq-sema` — HIR, name resolution, `local`/`global` isolation, `writable_by`, type checking, exhaustiveness
  - `gembarq-ir` — versioned IR schema and HIR → IR lowering
  - `gembarq-edit` — lossless visual-to-text CST edit engine
  - `gembarq-pkg` — `.gembarq.pkg` envelope (`gembarq-pkg-v1`), JCS, `blake3`, Ed25519, `TrustVerifier`
  - `gembarq-host` — Tauri-agnostic host services (`ApiTransport`, `PackageSource`, HTTP, files, watcher, audio, `ScopeRegistry`)
  - `gembarq-c` — CLI binary (`check`, `fmt`, `build`, `explain`, `doc`, `corpus`, `schema`, `pack`, `sign`, `verify`, `keygen`, `inspect`)
  - `gembarq-wasm` — WASM facade for Gembarq Studio
- `apps/test-runner` — `gembarq-test`, the command that runs the tests of an app ([docs/app-tests.md](docs/app-tests.md))
- `packages/` — TypeScript & Svelte 5 packages (`@gembarq/ir-types`, `@gembarq/host-bridge`, `@gembarq/runtime-core`, `@gembarq/runtime-svelte`, `@gembarq/mock-sim`, `@gembarq/studio-ide`)
- `apps/` — Desktop shells (`instancer-tauri`, `studio-tauri`; Rust `src-tauri` added in PR-12 / PR-14)
- `examples/` — Reference `.gembarq` applications ([MES station](examples/mes_station_rest.gembarq), [Work orders](examples/rest_orders.gembarq) on a normal REST server, [Batch processor](examples/tool_batch_processor.gembarq), [Guided entry](examples/guided_entry.gembarq) with `InputFlow`, [Torque log](examples/torque_log.gembarq) with records saved on the client PC, [Batch record](examples/batch_record.gembarq) with locked values, a list to choose from and a report, [Packing alerts](examples/packing_alerts.gembarq) with popups, [Log files](examples/log_files.gembarq) read from a folder on the client PC, [Report reader](examples/report_reader.gembarq) with text patterns, [Shared results](examples/shared_results.gembarq) that wait on the PC while the network is down, [Work instructions](examples/work_instructions/work_instructions.gembarq) with PDFs, [Count boxes](examples/count_boxes.gembarq) in English and Thai, [Part picker](examples/part_picker/part_picker.gembarq) with picture buttons)
- `tests/` — Shared parser/formatter/sema/IR golden fixtures and runtime conformance scenarios

## Local Prerequisites

- **Rust** `1.97.0` (`rustup` reads `rust-toolchain.toml` automatically, including `rustfmt`, `clippy`, and `wasm32-unknown-unknown`)
- **Node.js** `26.8.1` (see `.node-version` / `.nvmrc`)
- **pnpm** `10.12.4` — Corepack is not bundled with Node ≥ 25, so install pnpm directly:
  ```sh
  npm install -g pnpm@10.12.4
  ```

## Common Commands

Run these from the repository root after `pnpm install`.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Builds the WASM engine if the Rust sources changed, starts Studio at http://localhost:1430, and rebuilds the engine whenever you change a compiler crate. `--no-watch` turns the rebuilding off. |
| `pnpm wasm` | Builds the WASM engine (`target/wasm-pkg` for Node tests, `target/wasm-web` for Studio) and records the hash of the Rust sources it was built from. |
| `pnpm e2e` | Rebuilds the engine if needed and runs Studio's Playwright suite. |
| `pnpm goldens` | Rewrites every golden file from the current code: generated TypeScript, compiler snapshots and the reference-app digests. Add `--pkg` for the package vectors and `--e2e` for the Playwright golden. It ends with the list of files that changed, for you to review. |
| `pnpm run ci` | Runs what CI runs, read from `.github/workflows/ci.yml`. Pick jobs with `pnpm run ci -- rust web`, and see them with `pnpm run ci -- --list`. (Plain `pnpm ci` is a pnpm command of its own, so `run` is needed.) |
| `pnpm test`, `pnpm lint`, `pnpm typecheck` | The TypeScript checks for every package. |
| `pnpm codegen:ir` | Regenerates the IR schema, descriptors, edit types and the helper's language sheet for TypeScript. |

When a test says *"The WASM build in target/wasm-pkg is older than crates/…; run `pnpm wasm`"*, the Rust code changed after the last engine build.

Rust only:

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## The `gembarq-c` compiler

```sh
cargo run -p gembarq-c -- check examples/guided_entry.gembarq        # errors and warnings; --strict makes warnings errors
cargo run -p gembarq-c -- explain E2001                              # what a diagnostic means and how to fix it
cargo run -p gembarq-c -- doc --out docs-out examples/mes_station_rest.gembarq   # app documentation with diagrams
cargo run -p gembarq-c -- corpus --out corpus.jsonl examples/                     # training data for the small helper model
cargo run -p gembarq-c -- build --pretty examples/guided_entry.gembarq            # the IR Studio and Gembarq Instancer run
```

`gembarq-c --help` lists every command and option.

## One place for each fact

- **Built-in behaviors and widgets:** one JSON file per behavior in `crates/gembarq-behaviors/descriptors/behaviors/`, plus `widgets.json`. Adding a behavior is adding a file; the compiler, the tests and Studio follow. Each kind's plain-word noun (`Select` → "list") is in its descriptor, and the wording of each trigger is in `trigger-words.json`.
- **The helper's language sheet:** `crates/gembarq-c/src/language-sheet.txt`, used by `gembarq-c corpus` and copied into Studio by `pnpm codegen:ir`. The `codegen-drift` CI job fails if the copy is out of date.
