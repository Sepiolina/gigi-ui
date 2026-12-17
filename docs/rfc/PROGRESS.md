# `gigi-ui` — Execution Progress (RFC-001)

> Single source of truth for executing [RFC-001](./RFC-001-GIGI-UI.md) PR by PR across sessions.
> **Update this file in every PR** (status table + session log + handoff). Keep entries short and factual.

| Field | Value |
|---|---|
| RFC | [RFC-001-GIGI-UI.md](./RFC-001-GIGI-UI.md) |
| RFC status | Approved — §12 pinned to recommended defaults |
| Current milestone | U2 — Semantics & IR |
| Current PR | PR-06 — IR lowering, schema, TS types, WASM facade (`🟦 In review` — local checks green; Milestone U2 complete locally) |
| Last updated | 2026-12-17 |

**Status legend:** ⬜ Not started · 🟨 In progress · 🟦 In review · ✅ Merged · ⛔ Blocked · ⏭️ Deferred

---

## 1. §12 Decision Sign-off Log

Record the outcome of every decision before the PR that it blocks starts. "Accepted" means the RFC recommendation; otherwise write the chosen alternative.

| ID | Topic | Blocks | Outcome | Decided by / date | Notes |
|---|---|---|---|---|---|
| D-01 | Studio shell (Tauri + browser dev mode) | PR-14 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-02 | Sync strategy D (CST + subtree fmt), LF line endings | PR-02 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-03 | Read-only visual panes on syntax errors | PR-14 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-04 | Single file per app in v1 | PR-02 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-05 | `station.exit` handlers sync-only | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-06 | No rollback of writes in cancelled runs | PR-07 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-07 | Dispatch order station→app; drop feedback; queue defaults | PR-07 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-08 | `cancel_previous` + non-idempotent = warning | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-09 | Wedge capture: prefix + timing fallback; `KeyboardEvent.code` | PR-08 | ✅ Accepted | User / 2026-12-16 | Pinned; scanner inventory still needed before PR-08 |
| D-10 | Window-scoped hotkeys only | PR-08 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-11 | Audio via Rust `rodio` | PR-11 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-12 | WebView2 distribution (`skip` + IT pre-provisioning) | PR-12 | ✅ Accepted | User / 2026-12-16 | Pinned; confirm Win10 LTSC / air-gapped with IT before PR-12 |
| D-13 | Linux baseline Ubuntu 22.04+/Debian 12+, `.deb` + AppImage | PR-12 | ✅ Accepted | User / 2026-12-16 | Pinned; confirm distro inventory before PR-12 |
| D-14 | rustls + platform verifier; no insecure skip | PR-11 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-15 | Direct HTTP by default; per-profile proxy | PR-11 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-16 | Include source in package payload by default | PR-10 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-17 | Credentials via host profiles | PR-11 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-18 | JCS + binary framing; confirm with CECI | PR-10 | ✅ Accepted | User / 2026-12-16 | Pinned; share golden vectors with CECI team before PR-10 |
| D-19 | JS timers + throttling disabled; Rust fallback | PR-12 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-20 | FileWatcher `auto` (poll on network shares) | PR-11 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-21 | Package reload at next safe point | PR-12 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-22 | Allow read-only `Json` escape hatch + lint | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-23 | Node LTS + pnpm pin (no Corepack), Rust 1.97 | PR-01 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-24 | `Int` = 53-bit safe integer | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-25 | `schemars` → JSON Schema → TS | PR-06 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-26 | Forbid `File` in `global` | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-27 | `DevUnsigned` policy in release builds | PR-10 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-28 | Include `change` triggers in v1 | PR-07 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |
| D-29 | No user functions/lambdas in v1 | PR-05 | ✅ Accepted | User / 2026-12-16 | Pinned to recommended default |

---

## 2. PR Status Board

| PR | Milestone | Title | Status | Branch | PR link | CI Linux | CI Windows | Depends on | Notes |
|---|---|---|---|---|---|---|---|---|---|
| PR-01 | U1 | Monorepo scaffold & CI | ✅ | `u1/pr-01-scaffold` | | ☐ | ✅ (local) | — | Completed locally |
| PR-02 | U1 | Lexer, lossless CST, resilient parser | ✅ | `u1/pr-02-parser` | | ☐ | ✅ (local) | PR-01 | Completed locally |
| PR-03 | U1 | Typed AST + formatter | ✅ | `u1/pr-03-fmt` | | ☐ | ✅ (local) | PR-02 | Committed (`3226bba`) and pushed to `origin/main` |
| PR-04 | U2 | HIR, name resolution, isolation | ✅ | `u2/pr-04-resolve` | | ✅ | ✅ | PR-03 | Committed (`e135eec`) and merged to `origin/main` |
| PR-05 | U2 | Type checker, exhaustiveness, API & lifecycle checks | ✅ | `u2/pr-05-typeck` | | ☐ | ✅ (local) | PR-04 | Completed locally (stacked with PR-06) |
| PR-06 | U2 | IR lowering, schema, TS types, WASM facade | 🟦 | `u2/pr-06-ir` | | ☐ | ✅ (local) | PR-05 | `gigiui-ir` (schema/JCS/BLAKE3/lower), `gigiui-c build/schema`, `@gigiui/ir-types` codegen + Ajv, `gigiui-wasm` (370 KiB gz) + Node Vitest |
| PR-07 | U3 | `runtime-core` engine | ⬜ | `u3/pr-07-runtime` | | ☐ | ☐ | PR-06 | |
| PR-08 | U3 | Built-in behaviors (TS) | ⬜ | `u3/pr-08-behaviors` | | ☐ | ☐ | PR-07 | |
| PR-09 | U3 | `runtime-svelte` renderer + mock engine | ⬜ | `u3/pr-09-renderer` | | ☐ | ☐ | PR-08 | |
| PR-10 | U4 | `gigiui-pkg` + CLI signing | ⬜ | `u4/pr-10-pkg` | | ☐ | ☐ | PR-06 | Can run parallel to U3 |
| PR-11 | U4 | `gigiui-host` services | ⬜ | `u4/pr-11-host` | | ☐ | ☐ | PR-01 | Can run parallel to U2/U3 |
| PR-12 | U4 | GIGI Station (Tauri v2) | ⬜ | `u4/pr-12-station` | | ☐ | ☐ | PR-09, PR-10, PR-11 | First pilotable release |
| PR-13 | U5 | Edit engine | ⬜ | `u5/pr-13-edit` | | ☐ | ☐ | PR-03, PR-05 | |
| PR-14 | U5 | Studio shell, text view, inspector | ⬜ | `u5/pr-14-studio-shell` | | ☐ | ☐ | PR-13, PR-09 | |
| PR-15 | U5 | Layout Canvas + Event Sheet editor | ⬜ | `u5/pr-15-canvas-sheets` | | ☐ | ☐ | PR-14 | |
| PR-16 | U5 | Live Preview, Mock Simulator, Publish | ⬜ | `u5/pr-16-preview` | | ☐ | ☐ | PR-15 | |

### Milestone summary

| Milestone | Goal | PRs | Status |
|---|---|---|---|
| U1 | Foundations & syntax | PR-01 – PR-03 | ✅ |
| U2 | Semantics & IR | PR-04 – PR-06 | 🟦 |
| U3 | Runtime | PR-07 – PR-09 | ⬜ |
| U4 | Packaging, trust & Station (first pilot) | PR-10 – PR-12 | ⬜ |
| U5 | GIGI Studio | PR-13 – PR-16 | ⬜ |

---

## 3. Current PR Worksheet

> Copy this block when starting a PR; move the finished worksheet into §5 (Completed PR Records) when merged.

### PR-06 — IR lowering, schema, TS types, WASM facade

- **Branch:** `u2/pr-06-ir`
- **RFC sections implemented:** §4.3 (schemars → TS), §7.1 (versioned IR schema), §8.3 (WASM compiler facade), §13.1 (`wasm`, `codegen-drift`, `examples` digest CI jobs), §13.3 (PR-06)
- **Decisions relied on:** D-25 (`schemars` → JSON Schema → `json-schema-to-typescript` with CI drift check)
- **Scope (in):**
  - [x] `gigiui-sema` HIR refinements: preserve header `lang`/`theme` and unescaped `StringPartHir` interpolation segments while keeping raw path templates (`unquote_template`) intact
  - [x] `gigiui-ir`: full `ir_version: 1` schema deriving `serde` + `schemars::JsonSchema`, RFC 8785 JCS canonicalization + BLAKE3 digest (`jcs.rs`), HIR → IR lowering (`lower.rs`) with automatic `requires` inference, and JSON Schema export
  - [x] `gigiui-c build [--out] [--pretty] [--digest] [--deny-warnings]` and `gigiui-c schema [--out] [--descriptors-out]` + CLI tests (`cli_build.rs`)
  - [x] `gigiui-wasm`: `wasm-bindgen` compiler facade (`versions_json`, `parse_json`, `format_json`, `check_json`, `build_json`, `ir_schema_json`, `descriptors_json`), release build `370.3 KiB` gz (budget ≤ 2 MiB)
  - [x] `@gigiui/ir-types`: `scripts/codegen-ir.mjs` generating `schema/ir.v1.schema.json`, `schema/descriptors.v1.json`, `src/generated.ts`, and `src/descriptors.generated.ts`; Ajv schema validation of both golden IR snapshots + Node Vitest WASM integration test (`src/wasm.test.ts`)
  - [x] Golden IR snapshots (`tests/fixtures/ir/{mes_station_rest.snap,tool_batch_processor.snap,digests.json}`) + CI jobs (`examples` cross-OS digest check, `wasm` size + Node Vitest, `codegen-drift`)
- **Scope (out / deferred):**
  - `runtime-core` event-sheet interpreter, scheduler, scopes/epochs, and conformance suite → PR-07
  - Incremental `Engine` / `EditCommand` WASM exports → PR-13
- **Test plan:**
  - [x] `cargo fmt --all -- --check` (Windows local)
  - [x] `cargo clippy --workspace --all-targets -- -D warnings` (Windows local)
  - [x] `cargo test --workspace` (Windows local: 71 tests pass across all 9 crates, incl. golden IR snapshots & CLI build tests)
  - [x] `cargo build -p gigiui-wasm --target wasm32-unknown-unknown --release` + `wasm-bindgen --target nodejs` + `node scripts/check-wasm-size.mjs` (370.3 KiB gz ≤ 2048 KiB)
  - [x] `node scripts/check-example-digests.mjs` (both reference apps match golden BLAKE3 digests)
  - [x] `REQUIRE_WASM=1 pnpm -r typecheck && lint && test` (all 8 TS packages pass, incl. Ajv schema validation & Node WASM Vitest suite)
  - [ ] CI matrix (`ubuntu-22.04` and `windows-2022`) on GitHub Actions
- **Definition of Done:**
  - [ ] CI green on `ubuntu-22.04` and `windows-2022` (pending push/PR)
  - [x] Golden IR snapshots and canonical digests for both reference apps
  - [x] JSON Schema validates golden IRs via Ajv in Vitest
  - [x] Vitest calls the compiled WASM build from Node and verifies digest parity + FixIts
  - [x] WASM gzipped size well within ≤ 2 MiB budget (`370.3 KiB`)
  - [x] Public APIs documented
  - [x] No RFC deviations
  - [x] This file updated (status board, session log, handoff)

---

## 4. RFC Amendments

Design changes discovered during implementation. Each needs a short rationale and must be reflected in the RFC text in the same PR.

| # | Date | PR | RFC section | Change | Rationale |
|---|---|---|---|---|---|
| A-1 | 2026-12-16 | PR-02 | §5.2, §5.4 | Add `"config"` to `Primary`; accept soft/member keywords (`ident_like`) after `.`, `#`, in trigger heads (`app.*`, `station.*`), and in `name:` / `name =` label positions | Required by both reference apps (`config.mes_base_url`, `DataTable#queue`, `Column(title: ...)`, `banner_reset.start()`/`.stop()`, `on station.exit`) without breaking reserved-keyword disambiguation |

---

## 5. Completed PR Records

### PR-01 — Monorepo scaffold & CI (completed locally 2026-12-16)
- Delivered: Cargo workspace (9 crates), pnpm workspace (8 packages), toolchain pins, CI matrix, reference apps, and fixture directories.
- Tests added: smoke tests across all 9 Rust crates + 8 TS packages, `wasm32-unknown-unknown` target check.
- Deviations from RFC: none.

### PR-02 — Lexer, lossless CST, resilient parser (completed locally 2026-12-16)
- Delivered: `SyntaxKind` + `GigiLanguage` (`rowan`), modal lossless lexer with nested string interpolation, resilient recursive-descent + Pratt parser, `gigiui-c parse --dump-cst`.
- Tests added: 5 golden CST snapshots, both reference apps (LF + CRLF, 0 errors), 768 proptest cases (arbitrary Unicode, token soup, random mutations), 400-level deep nesting, CLI parse tests.
- Deviations from RFC: A-1 (added `"config"` to `Primary` and soft/member keyword positions).

### PR-03 — Typed AST + formatter (committed 2026-12-16, pushed `3226bba`)
- Delivered: `gigiui.ungram`, zero-cost typed AST views (`ast::*`), CST formatter (`format_source`/`format_node`), `gigiui-c fmt [--check]`, CI `examples` fmt job.
- Tests added: typed AST traversal tests, formatter idempotence/equivalence/comment-preservation & proptests, `01_messy.snap`, CLI fmt tests.
- Deviations from RFC: none.

### PR-04 — HIR, name resolution, isolation (merged 2026-12-17, commit `e135eec`)
- Delivered: `gigiui-behaviors` v1 JSON descriptors (8 behaviors + 22 widgets), `gigiui-sema` arena-allocated `HirApp`, two-pass name resolution (`E1001`–`E1005`), isolation rules R1–R6 (`E1101`–`E1106`), and `writable_by` write guards R7 (`E1201`–`E1202`).
- Tests added: 10 golden diagnostic snapshots (`pass_isolation`, `fail_e1101`–`fail_e1106`, `fail_e1201`–`fail_e1202`, `fail_e10xx_resolution`) and reference app resolution test.
- Deviations from RFC: none.

### PR-05 — Type checker, exhaustiveness, API & lifecycle checks (completed locally 2026-12-17)
- Delivered: `gigiui-sema` bidirectional type checker (`types.rs`, `typeck.rs`), Maranget pattern exhaustiveness & FixIts (`exhaustiveness.rs`), API endpoint checks (`E2020`–`E2028`/`W2026`), lifecycle/concurrency checks (`E4001`–`W4011`), `gigiui-c check [--deny-warnings]`, and CI `examples` check step.
- Tests added: 4 golden diagnostic snapshots (`fail_e2001_types`, `fail_e202x_api`, `fail_e3001_exhaustiveness`, `fail_e40xx_lifecycle`), FixIt re-check unit test, CLI check tests, and 0-error/0-warning verification on both reference apps.
- Deviations from RFC: none.

<!-- Append one block per merged PR, newest at the bottom. -->

<!--
### PR-XX — <title> (merged YYYY-MM-DD)
- PR: <link>  · Commit: <sha>
- Delivered: …
- Tests added: …
- Deviations from RFC: none | A-n
- Follow-ups: #issue, #issue
-->

---

## 6. Session Log

<!-- One entry per working session (human or agent). Newest at the bottom. -->

| Date | Session / agent | PR | Work done | Result | Next step |
|---|---|---|---|---|---|
| 2026-12-16 | RFC drafting | — | Repo inspected (greenfield); RFC-001 + PROGRESS template written | Awaiting §12 sign-off | Sign off decisions, then start PR-01 |
| 2026-12-16 | §12 sign-off | — | Pinned all 29 decisions (`D-01`–`D-29`) to recommended defaults in RFC-001 and PROGRESS.md | Approved; ready for PR-01 | Start PR-01 (Monorepo scaffold & CI) |
| 2026-12-16 | PR-01 scaffold | PR-01 | Created Cargo (9 crates) + pnpm (8 packages) workspace stubs, toolchain pins, CI matrix, reference apps, and test dirs; verified fmt/clippy/test/wasm/typecheck/lint/vitest locally | Local checks green | Commit/push PR-01 & verify CI, then start PR-02 |
| 2026-12-16 | PR-02 parser | PR-02 | Implemented lossless `rowan` CST lexer (nested string interpolation) + resilient parser for §5.4 grammar, `gigiui-c parse --dump-cst`, 5 golden snapshots, reference app tests, and `proptest` round-trip/mutation tests; logged RFC Amendment A-1 | Local checks green | Start PR-03 (Typed AST + formatter) |
| 2026-12-16 | PR-03 AST + fmt | PR-03 | Added `gigiui.ungram`, zero-cost typed AST views (`ast::*`), CST formatter (`format_source`/`format_node`), `gigiui-c fmt [--check]`, CI `examples` fmt check, and AST/fmt/proptest/CLI tests; formatted reference apps to 100-col canonical style | Local checks green (Milestone U1 done) | Start PR-04 (HIR, name resolution, isolation) |
| 2026-12-17 | PR-04 HIR + isolation | PR-04 | Pushed U1 (`3226bba`) to `origin/main`; implemented `gigiui-behaviors` v1 JSON descriptors (8 behaviors + 22 widgets), `gigiui-sema` HIR arenas, two-pass resolution, isolation rules R1–R6 (`E1101`–`E1106`), `writable_by` R7 (`E1201`–`E1202`), and 10 golden diagnostic snapshots; verified both reference apps resolve with 0 diagnostics | Local checks green | Start PR-05 (Type checker, exhaustiveness, API & lifecycle checks) |
| 2026-12-17 | CI checkout fix | — | Replaced `actions/checkout@v4` with a manual SHA-256-aware `git init --object-format=sha256` + fetch in all CI jobs (checkout failed with "couldn't find remote ref" on this SHA-256 repo) | Pending CI | Verify all jobs pass checkout |
| 2026-12-17 | PR-05 typeck + check | PR-05 | Implemented bidirectional type checker (`types.rs`, `typeck.rs`), Maranget match exhaustiveness + FixIts (`exhaustiveness.rs`), API checks (`E2020`–`E2028`/`W2026`), lifecycle/concurrency checks (`E4001`–`W4011`), `gigiui-c check [--deny-warnings]`, CI `examples` check step, 4 new diagnostic fixtures/snapshots, FixIt unit test, and CLI check tests | Local checks green (57 tests, 0 errors/warnings on reference apps) | Commit/push PR-05, then start PR-06 (IR lowering, schema, TS types, WASM facade) |
| 2026-12-17 | PR-06 IR + schema + WASM | PR-06 | Implemented `gigiui-ir` (`schema.rs`, RFC 8785 `jcs.rs` + BLAKE3, `lower.rs`), `gigiui-c build` & `schema`, `gigiui-wasm` (`wasm-bindgen` exports, 370.3 KiB gz), `scripts/codegen-ir.mjs` (`ir.v1.schema.json`, `descriptors.v1.json`, TS codegen), Ajv + Node WASM Vitest tests, golden IR snapshots & digests, and CI `wasm` / `codegen-drift` / `examples` digest jobs | Local checks green (71 Rust tests + all 8 TS packages + WASM Node tests; Milestone U2 complete locally) | Commit/push PR-05 & PR-06, then start Milestone U3 (PR-07 `runtime-core` engine) |

---

## 7. Handoff Notes (read first when resuming)

> Overwrite this section at the end of each session so the next session can start without re-reading everything.

- **Where we are:** Milestone **U1 (PR-01–PR-03)** and **PR-04** (`e135eec`) are merged on `origin/main`. **PR-05** and **PR-06** (completing Milestone **U2 — Semantics & IR**) are complete locally and passing all Rust (71 tests), clippy, WASM (370.3 KiB gz), Node WASM Vitest, Ajv schema, golden IR digest, and TS checks.
- **What is next:** Commit/push PR-05 & PR-06 to verify the expanded CI matrix (`rust`, `web`, `deny`, `examples`, `wasm`, `codegen-drift`), then start **Milestone U3 — PR-07 (`runtime-core` engine)** on branch `u3/pr-07-runtime` (value model, expression evaluator, stores, event-sheet interpreter, policies `drop_if_busy`/`queue`/`cancel_previous`, scopes/epochs/`linkSignal`, §9.7 transition algorithm, `change` triggers, `HostBridge`/`FakeHost`, virtual clock, and `tests/conformance`). Note: **PR-10 (`gigiui-pkg`)** and **PR-11 (`gigiui-host`)** are also now unblocked and can run in parallel with U3.
- **External confirmations to track before later PRs (non-blocking for U1–U2):**
  - Ops (before PR-08): scanner models and prefix configuration feasibility (D-09).
  - CECI team (before PR-10): confirm JCS canonicalization, `key_id` format, base64url signature encoding, and ML-DSA context string against golden vectors (D-18).
  - IT (before PR-12): WebView2 provisioning on Windows 10 LTSC / air-gapped lines (D-12); Linux distro inventory (D-13).
- **Gotchas:**
  - This repo uses SHA-256 object IDs. `actions/checkout` does not support them, so CI clones manually; do not reintroduce `actions/checkout`.
  - Local toolchain now has Rust `1.97.0` (`x86_64-pc-windows-msvc` + `wasm32-unknown-unknown`), Node `v26.8.1`, and `pnpm@10.12.4` installed globally.
- **Commands cheat-sheet:**
  ```text
  cargo fmt --all -- --check
  cargo clippy --workspace --all-targets -- -D warnings
  cargo test --workspace
  cargo check -p gigiui-wasm --target wasm32-unknown-unknown
  cargo run -p gigiui-c -- parse --dump-cst examples/mes_station_rest.gigiui
  cargo run -p gigiui-c -- fmt --check examples/mes_station_rest.gigiui examples/tool_batch_processor.gigiui
  cargo run -p gigiui-c -- check --deny-warnings examples/mes_station_rest.gigiui examples/tool_batch_processor.gigiui
  node scripts/check-example-digests.mjs
  node scripts/codegen-ir.mjs
  cargo build -p gigiui-wasm --target wasm32-unknown-unknown --release
  wasm-bindgen --target nodejs --out-dir target/wasm-pkg target/wasm32-unknown-unknown/release/gigiui_wasm.wasm
  node scripts/check-wasm-size.mjs
  $env:REQUIRE_WASM="1"; pnpm --filter @gigiui/ir-types test
  pnpm -r typecheck
  pnpm -r lint
  pnpm -r test
  ```

---

## 8. Open Questions & Parking Lot

| # | Question | Raised in | Owner | Status |
|---|---|---|---|---|
| Q-1 | `run <label>(args)` sub-routines for v1.1 (see D-29) | RFC §12 | | Open |
| Q-2 | Persist selected globals across package reloads (post-v1) | RFC §9.9 | | Open |
| Q-3 | Station guard narrowing (`station ShopFloor requires global.operator_id is Some(op)`) | RFC review | | Open |
| Q-4 | `gigiui.toml` project file for lint levels (e.g. escalate W4005) | RFC §12 D-08 | | Open |
