# `gigi-ui` — Execution Progress (RFC-001)

> Single source of truth for executing [RFC-001](./RFC-001-GIGI-UI.md) PR by PR across sessions.
> **Update this file in every PR** (status table + session log + handoff). Keep entries short and factual.

| Field | Value |
|---|---|
| RFC | [RFC-001-GIGI-UI.md](./RFC-001-GIGI-UI.md) |
| RFC status | Approved — §12 pinned to recommended defaults (ready for PR-01) |
| Current milestone | — (ready to start U1) |
| Current PR | — (next: PR-01) |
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
| PR-01 | U1 | Monorepo scaffold & CI | ⬜ | `u1/pr-01-scaffold` | | ☐ | ☐ | — | |
| PR-02 | U1 | Lexer, lossless CST, resilient parser | ⬜ | `u1/pr-02-parser` | | ☐ | ☐ | PR-01 | |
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
| U1 | Foundations & syntax | PR-01 – PR-03 | ⬜ |
| U2 | Semantics & IR | PR-04 – PR-06 | ⬜ |
| U3 | Runtime | PR-07 – PR-09 | ⬜ |
| U4 | Packaging, trust & Station (first pilot) | PR-10 – PR-12 | ⬜ |
| U5 | GIGI Studio | PR-13 – PR-16 | ⬜ |

---

## 3. Current PR Worksheet

> Copy this block when starting a PR; move the finished worksheet into §5 (Completed PR Records) when merged.

### PR-XX — `<title>`

- **Branch:** `uX/pr-XX-<slug>`
- **RFC sections implemented:** §…
- **Decisions relied on:** D-…
- **Scope (in):**
  - [ ] …
- **Scope (out / deferred):**
  - …
- **Test plan:**
  - [ ] `cargo test --workspace` (Linux)
  - [ ] `cargo test --workspace` (Windows)
  - [ ] `pnpm -r test` (Linux)
  - [ ] `pnpm -r test` (Windows)
  - [ ] New fixtures / snapshots: …
  - [ ] Conformance scenarios: …
- **Definition of Done:**
  - [ ] CI green on `ubuntu-22.04` and `windows-2022`
  - [ ] New behavior covered by tests (snapshot / unit / conformance)
  - [ ] Every new diagnostic code has a failing and a passing fixture
  - [ ] Public APIs documented
  - [ ] No `TODO` without a linked follow-up issue
  - [ ] RFC amended if the design changed (see §4)
  - [ ] This file updated (status board, session log, handoff)

---

## 4. RFC Amendments

Design changes discovered during implementation. Each needs a short rationale and must be reflected in the RFC text in the same PR.

| # | Date | PR | RFC section | Change | Rationale |
|---|---|---|---|---|---|
| A-1 | | | | | |

---

## 5. Completed PR Records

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

---

## 7. Handoff Notes (read first when resuming)

> Overwrite this section at the end of each session so the next session can start without re-reading everything.

- **Where we are:** RFC-001 approved; all 29 §12 decisions (`D-01`–`D-29`) pinned to recommended defaults. No implementation code yet.
- **What is next:** Start **PR-01 (Monorepo scaffold & CI)** on branch `u1/pr-01-scaffold`.
- **External confirmations to track before later PRs (non-blocking for U1–U2):**
  - Ops (before PR-08): scanner models and prefix configuration feasibility (D-09).
  - CECI team (before PR-10): confirm JCS canonicalization, `key_id` format, base64url signature encoding, and ML-DSA context string against golden vectors (D-18).
  - IT (before PR-12): WebView2 provisioning on Windows 10 LTSC / air-gapped lines (D-12); Linux distro inventory (D-13).
- **Gotchas:**
  - pnpm is not installed locally and Corepack is not bundled with Node ≥ 25 → install pnpm via `npm i -g pnpm@<pin>`.
  - Local toolchain: Rust 1.97.0, Node v26.8.1.
- **Commands cheat-sheet:** *(fill in after PR-01)*
  ```text
  cargo test --workspace
  pnpm -r test
  cargo run -p gigiui-c -- check examples/mes_station_rest.gigiui
  ```

---

## 8. Open Questions & Parking Lot

| # | Question | Raised in | Owner | Status |
|---|---|---|---|---|
| Q-1 | `run <label>(args)` sub-routines for v1.1 (see D-29) | RFC §12 | | Open |
| Q-2 | Persist selected globals across package reloads (post-v1) | RFC §9.9 | | Open |
| Q-3 | Station guard narrowing (`station ShopFloor requires global.operator_id is Some(op)`) | RFC review | | Open |
| Q-4 | `gigiui.toml` project file for lint levels (e.g. escalate W4005) | RFC §12 D-08 | | Open |
