# `gigi-ui` — Execution Progress (RFC-001)

> Single source of truth for executing [RFC-001](./RFC-001-GIGI-UI.md) PR by PR across sessions.
> **Update this file in every PR** (status table + session log + handoff). Keep entries short and factual.

| Field | Value |
|---|---|
| RFC | [RFC-001-GIGI-UI.md](./RFC-001-GIGI-UI.md) |
| RFC status | Approved — §12 pinned to recommended defaults |
| Current milestone | U1 — Foundations & syntax |
| Current PR | PR-02 — Lexer, lossless CST, resilient parser (`🟦 In review` — local checks green) |
| Last updated | 2026-12-16 |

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
| PR-02 | U1 | Lexer, lossless CST, resilient parser | 🟦 | `u1/pr-02-parser` | | ☐ | ✅ (local) | PR-01 | Lossless `rowan` CST, nested interp, snapshots + proptest green |
| PR-03 | U1 | Typed AST + formatter | ⬜ | `u1/pr-03-fmt` | | ☐ | ☐ | PR-02 | |
| PR-04 | U2 | HIR, name resolution, isolation | ⬜ | `u2/pr-04-resolve` | | ☐ | ☐ | PR-03 | |
| PR-05 | U2 | Type checker, exhaustiveness, API & lifecycle checks | ⬜ | `u2/pr-05-typeck` | | ☐ | ☐ | PR-04 | |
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
| U1 | Foundations & syntax | PR-01 – PR-03 | 🟨 |
| U2 | Semantics & IR | PR-04 – PR-06 | ⬜ |
| U3 | Runtime | PR-07 – PR-09 | ⬜ |
| U4 | Packaging, trust & Station (first pilot) | PR-10 – PR-12 | ⬜ |
| U5 | GIGI Studio | PR-13 – PR-16 | ⬜ |

---

## 3. Current PR Worksheet

> Copy this block when starting a PR; move the finished worksheet into §5 (Completed PR Records) when merged.

### PR-02 — Lexer, lossless CST, resilient parser

- **Branch:** `u1/pr-02-parser`
- **RFC sections implemented:** §5.2, §5.3, §5.4, §7 (CST layer), §13.2 (PR-02)
- **Decisions relied on:** D-02 (lossless `rowan` CST, CRLF accepted), D-04 (single-file `.gigiui`)
- **Scope (in):**
  - [x] `gigiui-syntax`: `SyntaxKind` + `GigiLanguage` (`rowan` 0.16, zero `unsafe`)
  - [x] Modal lossless lexer (`Normal` + `InString` stack) supporting nested string interpolations, UTF-8 (Thai), escaped braces `{{`/`}}`, `///`/`//`/`/* /* */ */` comments, compound durations (`1h2m30s500ms`), hex/float/range disambiguation, and CRLF/LF trivia
  - [x] Resilient recursive-descent + Pratt parser covering the full §5.4 grammar, §5.3 newline statement termination rule, tight node spans, `DOC_COMMENT` attachment, recursion guard, and guaranteed-progress error recovery
  - [x] `gigiui-c parse [--dump-cst] <file.gigiui>` CLI subcommand
  - [x] Golden CST snapshots (`tests/fixtures/parse/01_minimal..05_error_recovery`), reference app tests (LF + CRLF, 0 errors), and `proptest` round-trip / random mutation / deep-nesting suites
- **Scope (out / deferred):**
  - Typed AST views (`ungrammar`) & CST formatter (`gigiui-c fmt`) → PR-03
- **Test plan:**
  - [x] `cargo fmt --all -- --check` (Windows local)
  - [x] `cargo clippy --workspace --all-targets -- -D warnings` (Windows local)
  - [x] `cargo test --workspace` (Windows local: 24 tests incl. 768 proptest cases, 5 golden snapshots, both reference apps, CLI integration)
  - [x] `cargo check -p gigiui-wasm --target wasm32-unknown-unknown` (Windows local)
  - [x] `pnpm -r typecheck && pnpm -r lint && pnpm -r test` (Windows local)
  - [ ] CI matrix (`ubuntu-22.04` and `windows-2022`) on GitHub Actions
- **Definition of Done:**
  - [ ] CI green on `ubuntu-22.04` and `windows-2022` (pending push/PR)
  - [x] Lossless round-trip (`print(parse(x)) == x`) verified on all fixtures, examples, and random mutations
  - [x] Both reference apps (`mes_station_rest.gigiui`, `tool_batch_processor.gigiui`) parse with 0 errors
  - [x] Public APIs documented
  - [x] RFC amended (`A-1` in §4 below and RFC §5.2/§5.4)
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

---

## 7. Handoff Notes (read first when resuming)

> Overwrite this section at the end of each session so the next session can start without re-reading everything.

- **Where we are:** PR-01 (scaffold) and PR-02 (lexer, lossless `rowan` CST, resilient parser, `gigiui-c parse --dump-cst`, golden snapshots, `proptest` round-trip/mutation tests) are complete and passing all local checks. Working tree is uncommitted.
- **What is next:** Start **PR-03 (Typed AST + formatter)** on branch `u1/pr-03-fmt` (`ungrammar` typed AST views, CST pretty-printer preserving comments, `gigiui-c fmt [--check]`).
- **External confirmations to track before later PRs (non-blocking for U1–U2):**
  - Ops (before PR-08): scanner models and prefix configuration feasibility (D-09).
  - CECI team (before PR-10): confirm JCS canonicalization, `key_id` format, base64url signature encoding, and ML-DSA context string against golden vectors (D-18).
  - IT (before PR-12): WebView2 provisioning on Windows 10 LTSC / air-gapped lines (D-12); Linux distro inventory (D-13).
- **Gotchas:**
  - Local toolchain now has Rust `1.97.0` (`x86_64-pc-windows-msvc` + `wasm32-unknown-unknown`), Node `v26.8.1`, and `pnpm@10.12.4` installed globally.
- **Commands cheat-sheet:**
  ```text
  cargo fmt --all -- --check
  cargo clippy --workspace --all-targets -- -D warnings
  cargo test --workspace
  cargo check -p gigiui-wasm --target wasm32-unknown-unknown
  cargo run -p gigiui-c -- parse --dump-cst examples/mes_station_rest.gigiui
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
