# `gigi-ui` — Execution Progress (RFC-001)

> Single source of truth for executing [RFC-001](./RFC-001-GIGI-UI.md) PR by PR across sessions.
> **Update this file in every PR** (status table + session log + handoff). Keep entries short and factual.

| Field | Value |
|---|---|
| RFC | [RFC-001-GIGI-UI.md](./RFC-001-GIGI-UI.md) |
| RFC status | Approved — §12 pinned to recommended defaults |
| Current milestone | U2 — Semantics & IR |
| Current PR | PR-05 — Type checker, exhaustiveness, API & lifecycle checks (`🟦 In review` — local checks green) |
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
| PR-05 | U2 | Type checker, exhaustiveness, API & lifecycle checks | 🟦 | `u2/pr-05-typeck` | | ☐ | ✅ (local) | PR-04 | Bidirectional typeck, Maranget exhaustiveness + FixIts, API `E2020`–`E2028`/`W2026`, lifecycle `E4001`–`W4011`, `gigiui-c check` |
| PR-06 | U2 | IR lowering, schema, TS types, WASM facade | ⬜ | `u2/pr-06-ir` | | ☐ | ☐ | PR-05 | |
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
| U2 | Semantics & IR | PR-04 – PR-06 | 🟨 |
| U3 | Runtime | PR-07 – PR-09 | ⬜ |
| U4 | Packaging, trust & Station (first pilot) | PR-10 – PR-12 | ⬜ |
| U5 | GIGI Studio | PR-13 – PR-16 | ⬜ |

---

## 3. Current PR Worksheet

> Copy this block when starting a PR; move the finished worksheet into §5 (Completed PR Records) when merged.

### PR-05 — Type checker, exhaustiveness, API & lifecycle checks

- **Branch:** `u2/pr-05-typeck`
- **RFC sections implemented:** §6.1 (type system & bidirectional inference), §6.4 (Maranget exhaustiveness & reachability + FixIts), §6.5 (API & endpoint validation), §6.6 (lifecycle & concurrency checks), §13.3 (PR-05)
- **Decisions relied on:** D-05 (`station.exit` sync-only), D-08 (`cancel_previous` + non-idempotent = warning), D-22 (read-only `Json` escape hatch + `W2030`), D-24 (`Int` = 53-bit safe integer), D-26 (forbid `File` in `global`), D-29 (no user functions/lambdas in v1)
- **Scope (in):**
  - [x] `gigiui-sema::types`: canonical `Ty`, built-in enums (`HttpError`, `FileError`, `SaveOutcome`, `Key`, `Cue`, `Tone`, `Variant`, `Size`), 53-bit safe integer bounds (`±(2^53 - 1)`), assignability, and descriptor type parsing
  - [x] `gigiui-sema::exhaustiveness`: Maranget pattern-usefulness matrix (`W3002` unreachable arms, `E3001` non-exhaustive matches with concrete witnesses + machine-applicable `FixIt` inserting missing arms)
  - [x] `gigiui-sema::typeck`: bidirectional type checking, state/purity checks (`E2001`, `E2011`–`E2013`, `W2030`), API endpoint checks (`E2020`–`E2028`, `W2026`), behavior & widget checks (`HttpStream.source`, `DataTable`/`LogView` row inference, `W4011` overlapping wedge `KeyInput`), and handler/lifecycle checks (`E4001`–`W4010`)
  - [x] `gigiui-c check [--deny-warnings] <file-or-dir...>` CLI subcommand + CI `examples` job enforcement
  - [x] 4 new golden diagnostic fixtures/snapshots (`fail_e2001_types`, `fail_e202x_api`, `fail_e3001_exhaustiveness`, `fail_e40xx_lifecycle`), FixIt unit test, CLI check tests, and both reference apps passing with 0 errors and 0 warnings
- **Scope (out / deferred):**
  - IR lowering, `schemars` JSON Schema, TS types, and `gigiui-wasm` compilation facade → PR-06
- **Test plan:**
  - [x] `cargo fmt --all -- --check` (Windows local)
  - [x] `cargo clippy --workspace --all-targets -- -D warnings` (Windows local)
  - [x] `cargo test --workspace` (Windows local: 57 tests pass across all 9 crates, incl. 16 sema tests & 14 golden diagnostic snapshots)
  - [x] `cargo check -p gigiui-wasm --target wasm32-unknown-unknown` (Windows local)
  - [x] `cargo run -p gigiui-c -- check --deny-warnings examples/mes_station_rest.gigiui examples/tool_batch_processor.gigiui` (Windows local: 0 errors, 0 warnings)
  - [ ] CI matrix (`ubuntu-22.04` and `windows-2022`) on GitHub Actions
- **Definition of Done:**
  - [ ] CI green on `ubuntu-22.04` and `windows-2022` (pending push/PR)
  - [x] Every new diagnostic code (`E2001`, `E2011`–`E2013`, `E2020`–`E2028`, `W2026`, `W2030`, `E3001`, `W3002`, `E4001`–`W4011`) has fixtures + golden snapshots
  - [x] Exhaustiveness FixIt verified to produce exhaustive re-checked source
  - [x] Both reference apps (`mes_station_rest.gigiui`, `tool_batch_processor.gigiui`) pass `gigiui-c check --deny-warnings` with 0 errors and 0 warnings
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

---

## 7. Handoff Notes (read first when resuming)

> Overwrite this section at the end of each session so the next session can start without re-reading everything.

- **Where we are:** Milestone **U1 (PR-01–PR-03)** and **PR-04** (`e135eec`) are merged on `origin/main`. **PR-05 (Type checker, exhaustiveness, API & lifecycle checks + `gigiui-c check`)** is complete locally and passing all Rust, clippy, WASM, snapshot, and CLI checks (57 tests; both reference apps pass `gigiui-c check --deny-warnings` with 0 errors and 0 warnings).
- **What is next:** Start **PR-06 (IR lowering, schema, TS types, WASM facade)** on branch `u2/pr-06-ir` (`gigiui-ir` lowering + `schemars` JSON Schema generation, TS type codegen for `packages/ir-schema`, `gigiui-wasm` `check()`/`compile()`/`format()` exports, and `gigiui-c build --emit-ir` / schema drift check).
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
