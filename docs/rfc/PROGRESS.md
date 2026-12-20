# `gembarq` — Execution Progress (RFC-001)

> Single source of truth for executing [RFC-001](./RFC-001-GEMBARQ.md) PR by PR across sessions.
> **Update this file in every PR** (status table + session log + handoff). Keep entries short and factual.

| Field | Value |
|---|---|
| RFC | [RFC-001-GEMBARQ.md](./RFC-001-GEMBARQ.md) |
| RFC status | Approved — §12 pinned to recommended defaults |
| Current milestone | U5 — Gembarq Studio (complete) |
| Current PR | PR-25 App logging (on `branch/vigilant-edison-jwug2t`) |
| Last updated | 2026-12-20 |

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
| D-18 | JCS + binary framing; confirm with CECI | PR-10 | 🟨 Re-check by CECI needed | User / 2026-12-16; CECI / 2026-12-17 | CECI verified the `gigiui-pkg-v1` golden vectors byte for byte (no clash with key file layout or package names; algorithm names capitalized, A-5). The rename to Gembarq (A-30) changed the magic to `GEMBARQ\0` and the context to `gembarq-pkg-v1`, so the regenerated vectors need CECI to verify them again |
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
| PR-05 | U2 | Type checker, exhaustiveness, API & lifecycle checks | ✅ | `main` (direct) | | ✅ | ✅ | PR-04 | Pushed to `origin/main` (`4b17355`) |
| PR-06 | U2 | IR lowering, schema, TS types, WASM facade | ✅ | `main` (direct) | | ✅ | ✅ | PR-05 | Pushed to `origin/main` (`704bc82`) |
| PR-07 | U3 | `runtime-core` engine | ✅ | `main` (direct) | | ✅ | ✅ | PR-06 | Pushed to `origin/main` (`057c785`) |
| PR-08 | U3 | Built-in behaviors (TS) | ✅ | `main` (direct) | | ✅ | ✅ | PR-07 | Pushed to `origin/main` (`39f936c`) |
| PR-09 | U3 | `runtime-svelte` renderer + mock engine | ✅ | `main` (direct) | | ✅ | ✅ | PR-08 | Pushed to `origin/main` (`63957ec`); follow-up fixes in review-fix PR (A-2–A-4) |
| PR-10 | U4 | `gembarq-pkg` + CLI signing | ✅ | `claude/project-thread-ctwnyz` | [#3](https://github.com/Sepiolina/gigi-ui/pull/3) | ✅ | ✅ | PR-06 | Merged (`eb1ffb3`); golden vectors verified by CECI (D-18); regenerated for A-30, re-check pending |
| PR-11 | U4 | `gembarq-host` services | ✅ | `claude/project-thread-ga91uf` | [#4](https://github.com/Sepiolina/gigi-ui/pull/4) | ✅ | ✅ | PR-01 | Merged (`2947423`); `examples/mock-server` (axum) added as workspace member |
| PR-12 | U4 | Gembarq Station (Tauri v2) | ✅ | `claude/project-thread-uy6uh8` | [#5](https://github.com/Sepiolina/gigi-ui/pull/5) | ✅ | ✅ | PR-09, PR-10, PR-11 | Merged (`ce6f214`); first pilotable release; manual checklist on station PCs still open |
| PR-13 | U5 | Edit engine | ✅ | `claude/project-thread-xg4j0t` | [#6](https://github.com/Sepiolina/gigi-ui/pull/6) | ✅ | ✅ | PR-03, PR-05 | Merged (`49c6ec1`); RFC A-13 – A-16 |
| PR-14 | U5 | Studio shell, text view, inspector | ✅ | `claude/project-thread-4o80ag` | [#7](https://github.com/Sepiolina/gigi-ui/pull/7) | ✅ | ✅ | PR-13, PR-09 | Merged (`e7f828b`); RFC A-17 – A-19 |
| PR-15 | U5 | Layout Canvas + Event Sheet editor | ✅ | `claude/project-thread-wxt3dv` | [#8](https://github.com/Sepiolina/gigi-ui/pull/8) | ✅ | ✅ | PR-14 | Merged (`cbdd68d`); RFC A-20 – A-22 |
| PR-16 | U5 | Live Preview, Mock Simulator, Publish | ✅ | `claude/project-thread-wxt3dv` | [#9](https://github.com/Sepiolina/gigi-ui/pull/9) | ✅ | ✅ | PR-15 | Merged (`b4f49cb`); RFC A-23 – A-26 |
| PR-17 | U5 | Studio panels and plain-language pickers | ✅ | `claude/project-thread-h49025` | [#10](https://github.com/Sepiolina/gigi-ui/pull/10) | ✅ | ✅ | PR-16 | Merged (`7f0ffe7`); follow-up outside the §13.6 plan; RFC A-27 – A-28 |
| PR-18 | Follow-up | Guided input (`InputFlow`) | ✅ | `branch/vigilant-edison-jwug2t` | [#12](https://github.com/Sepiolina/gigi-ui/pull/12) | ✅ | ✅ | PR-17 | Behavior, widget props, sema checks E2040 – W2045, runtime, renderer, Studio badges and pattern tester, `guided_entry` example; RFC A-31. Merged (`83ef1d5`) |
| PR-19 | Follow-up | Studio quick fixes | ✅ | `branch/vigilant-edison-jwug2t` | [#13](https://github.com/Sepiolina/gigi-ui/pull/13) | ✅ | ✅ | PR-18 | Undo everywhere, named trace with links, field form, Event Sheet tabs and plain words, canvas zoom, Design view first, unsaved-changes dialog, untruncated names; RFC A-32. Merged with #13 (`d165200`) |
| PR-20 | Follow-up | Studio project tools | ✅ | `branch/vigilant-edison-jwug2t` | [#13](https://github.com/Sepiolina/gigi-ui/pull/13) | ✅ | ✅ | PR-19 | New project folder ready for Git, welcome screen with examples and recent files, problems on canvas and Event Sheet rows with counts in the outline, crash-recovery drafts, pre-publish checklist, screen templates, setting help from descriptor `doc` and a shortcut sheet, compact density; RFC A-33. Merged with #13 (`d165200`) |
| PR-21 | Follow-up | Studio help, guides and signing setup | ✅ | `branch/vigilant-edison-jwug2t` | [#13](https://github.com/Sepiolina/gigi-ui/pull/13) | ✅ | ✅ | PR-20 | Help menu (F1), four step-by-step guides with self-ticking steps, signing setup that creates keys and writes station `trusted_keys.toml`, About; RFC A-34. Merged with #13 (`d165200`) |
| PR-22 | Follow-up | Diagrams and generated docs | ✅ | `branch/vigilant-edison-jwug2t` | [#13](https://github.com/Sepiolina/gigi-ui/pull/13) | ✅ | ✅ | PR-21 | Diagrams tab (app map, event flowcharts, swimlanes, state diagrams, field order) with folding, click-to-code, problem dots and SVG/PNG/Mermaid export; `///` descriptions with an Inspector field; `gembarq-c doc [--check]` and Help → Export docs; RFC A-35. Merged with #13 (`d165200`) |
| PR-23 | Follow-up | Readable errors and the helper | ✅ | `branch/vigilant-edison-jwug2t` | [#14](https://github.com/Sepiolina/gigi-ui/pull/14) | ✅ | ✅ | PR-22 | rustc-style reports, one message per parse problem, help lines and did-you-mean fix-its, E2002 – E2006, `gembarq-c explain` pages for every code, strict checks W5001 – W5005 (warnings; `--strict` and a Studio toggle make them errors), `check --format json`; Studio help lines, explain dialog and a one-event helper on a local model server, checked by the compiler with up to three answers; `gembarq-c corpus` training records; RFC A-36. In review as #14 Merged as #14 (`56cd647`). |
| PR-24 | Follow-up | Official diagram style | ✅ | `branch/vigilant-edison-jwug2t` | [#14](https://github.com/Sepiolina/gigi-ui/pull/14) | ✅ | ✅ | PR-23 | Modern / Official switch for diagrams and generated docs: classic flowcharts with one yes/no question per decision in plain words, Start/End terminators, loop boxes, Yes out of the bottom corner and No out of the right, square bends, black and white; `gembarq-c doc --style`; RFC A-37. Shares #14 with PR-23 Merged as #14 (`56cd647`). |
| PR-25 | Follow-up | App logging | 🟨 | `branch/vigilant-edison-jwug2t` | | ☐ | ☐ | PR-24 | `log.info/warn/error/debug("…")` (`Log` singleton); automatic lines for start, screens, events and API calls; `station.toml` `[log]` (level, folder, file size, files kept, text or JSON, per-category levels) with secrets redacted; `logLevels` in `BootInfo`; Studio Preview **Log** tab, picker entries, Event Sheet wording; MES REST example logs sign-in |

### Milestone summary

| Milestone | Goal | PRs | Status |
|---|---|---|---|
| U1 | Foundations & syntax | PR-01 – PR-03 | ✅ |
| U2 | Semantics & IR | PR-04 – PR-06 | ✅ |
| U3 | Runtime | PR-07 – PR-09 | ✅ |
| U4 | Packaging, trust & Station (first pilot) | PR-10 – PR-12 | ✅ (station-PC manual checklist open) |
| U5 | Gembarq Studio | PR-13 – PR-17 | ✅ |

---

## 3. Current PR Worksheet

> Copy this block when starting a PR; move the finished worksheet into §5 (Completed PR Records) when merged.

No PR is in progress. The last worksheet (PR-16) is summarized in §5.

---

## 4. RFC Amendments

Design changes discovered during implementation. Each needs a short rationale and must be reflected in the RFC text in the same PR.

| # | Date | PR | RFC section | Change | Rationale |
|---|---|---|---|---|---|
| A-1 | 2026-12-16 | PR-02 | §5.2, §5.4 | Add `"config"` to `Primary`; accept soft/member keywords (`ident_like`) after `.`, `#`, in trigger heads (`app.*`, `station.*`), and in `name:` / `name =` label positions | Required by both reference apps (`config.mes_base_url`, `DataTable#queue`, `Column(title: ...)`, `banner_reset.start()`/`.stop()`, `on station.exit`) without breaking reserved-keyword disambiguation |
| A-2 | 2026-12-17 | Review fixes | §6.1 | The JS runtime holds `Timestamp` as a canonical UTC RFC 3339 string (ms precision) instead of epoch ms. Wire decoding accepts RFC 3339 or integer epoch ms and normalizes; `format_time` renders in station local time | String interpolation has no type info in the IR, so an epoch-ms number would print as a raw integer; normalizing keeps ordering comparisons correct across sender offsets |
| A-3 | 2026-12-17 | Review fixes | §6.1, §7.1 | `bin_op` IR nodes carry `numeric: "int" \| "float" \| null` from the checked result type; runtime arithmetic switches on it | JS numbers cannot tell `Float` `2.0` from `Int` `2`; value inspection made `10.0 / 4.0` evaluate to `2` |
| A-4 | 2026-12-17 | Review fixes | §6.1, §6.5 | New `E2023`: `json_case` must be `snake`, `camel`, `pascal` or `kebab`; runtime implements `kebab` | `kebab` was specified but unimplemented, and typos silently fell back to snake_case on the wire |
| A-5 | 2026-12-17 | PR-10 | §2, §11.1, §11.3, §11.4 | Envelope context is `gigiui-pkg-v1` (was `ceci-artifact-v1`; now `gembarq-pkg-v1`, A-30); algorithm names are `Ed25519` / `ML-DSA-65` | CECI review (D-18): `ceci-artifact-v1` named a format that is not CECI's signing scheme |
| A-6 | 2026-12-17 | PR-11 | §3.2 | `ApiTransport` has `describe()` and one `send` that returns the response head plus a streaming body; `open_stream` is dropped | Downloads, size caps and SSE all read the same body stream, so a second method added nothing |
| A-7 | 2026-12-17 | PR-11 | §10.4 | Host wire shapes follow `@gembarq/host-bridge` (camelCase); `Bytes` responses are base64 strings; host-only `HttpError::Cancelled`; redirects are never followed | The TS bridge already defined these shapes in PR-07; a followed redirect could leave the allowlist |
| A-8 | 2026-12-17 | PR-11 | §4.3 | reqwest's rustls uses the aws-lc-rs provider (reqwest's default) | rustls 0.23.48 deprecated the `ring` provider (no post-quantum key exchange); aws-lc-rs also gives hybrid PQ TLS key exchange |
| A-9 | 2026-12-17 | PR-12 | §10.3, §10.5 | New commands `pkg_apply` (shut down, then `boot` again) and `drop_subscribe` (`Channel<DropEvent>`); drops are registered under the most recently opened open scope; `pkg_status` returns `PackageInfo` and sends `update_available` / `rejected` | Reload and OS drops need a webview-initiated hook; the host does not otherwise know which station scope is current |
| A-10 | 2026-12-17 | PR-12 | §10.2, §10.10 | Asset URLs are `gembarq-asset://localhost/<digest hex>/<path>` (`http://gembarq-asset.localhost/…` on Windows); the CSP lists both spellings for images, media and fonts | WebView2 maps custom schemes to `http://<scheme>.localhost`, so the digest cannot be the host name |
| A-11 | 2026-12-17 | PR-12 | §9.9 | Safe point = no busy handler, no request in flight and 30 s without key or pointer input, or a station switch; updates are verified without accepting before they are announced | "N seconds" was unspecified; accepting early would raise the anti-rollback mark for a package that never ran |
| A-12 | 2026-12-17 | PR-12 | §10.1 | Boot, `BootInfo`, drops, Save As and update checks live in `gembarq-host::station`, not in `src-tauri` | Keeps the Tauri crate under 500 lines and the logic testable with plain `cargo test` |
| A-13 | 2026-12-17 | PR-13 | §8.3 | Engine offsets follow an `OffsetEncoding`; the WASM `Engine` uses UTF-16 code units. `TextEdit` is `{ from, to, insert }`. `applyText` returns `TextResult` (snapshot or rejection); `format` takes an optional `Span` and returns edits only; `build` stays in `gembarq-wasm`. New reject reasons `text_has_errors` and `unknown_document`; accepted commands carry a `title` for the undo stack | JS strings and CodeMirror index by UTF-16, and byte offsets break on Thai text; CodeMirror's `ChangeSpec` shape avoids a conversion; `gembarq-edit` stays free of `gembarq-ir` |
| A-14 | 2026-12-17 | PR-13 | §8.3 | Path grammar fixed (`branch/k`, `arm/k`, `#id` absolute within a station); `move_node.index` counts siblings without the moved node; delete takes the comments directly above a node; `SymbolRef` is `{ at }` or `{ node }`; `set_prop` also covers behavior props and a station's `title`; `Snapshot` adds `viewVersion`, diagnostic `id`s for `apply_fixit`, and flat `[from, length, type, modifiers]` semantic tokens | The RFC left these open; they are needed for a deterministic contract and are now generated into TS |
| A-15 | 2026-12-17 | PR-13 | §7.2 | `gembarq-syntax` exports `format_node_at(node, indent, start_col)`; `format_node` passes `indent × 2` as the start column | Subtree formatting must make the same line-width decisions as a full `fmt`, which the property test checks |
| A-16 | 2026-12-17 | PR-13 | §4.2 | `gembarq-c` depends on `gembarq-edit` for `schema --edit-out`; edit types are generated into `@gembarq/ir-types/edit` | Same `schemars` → TS path as the IR (D-25), checked by the `codegen-drift` job |
| A-17 | 2026-12-17 | PR-14 | §8.1, §8.3 | `DocumentStore` applies text-view edits locally at once and sends every change to the worker in order against the engine's version; command and format edits (computed on the engine's text) are rebased over edits typed meanwhile. The undo stack lives in `DocumentStore` (CodeMirror's history is off): an undo step is one minimal edit back to the earlier text, for every origin | Typing must never wait for the worker, and both sides must hold the same text; one stack in the store makes visual undo equal text undo even when the change came from the Inspector |
| A-18 | 2026-12-17 | PR-14 | §4.2, §8.1, §8.4 | Studio files go through a `StudioHost` interface (Tauri, browser, memory). The desktop shell's `gembarq-studio` plugin saves with a BLAKE3 expected-hash check and an atomic rename, and watches the open file (OS events, polling fallback). A clean document reloads external edits as one undoable step; a dirty one shows Reload / Keep mine. `apps/studio-tauri` does not depend on `gembarq-host` | Saving over an edit Studio has not seen would lose work; Studio needs none of the Station host services, so the file logic stays in `src-tauri/src/files.rs` with plain `cargo test` |
| A-19 | 2026-12-17 | PR-14 | §4.1, §13.1 | `scripts/build-wasm.mjs` builds `gembarq-wasm` for Node (`target/wasm-pkg`) and the web (`target/wasm-web`, imported by the worker as `gembarq-wasm-web`); new CI job `studio` (Linux and Windows) runs the Studio Vitest suite against the engine and Playwright in browser dev mode; the Studio CSP allows `'wasm-unsafe-eval'` | The web job does not build Rust, so engine-backed tests skip there; WebView2 and WebKitGTK need `'wasm-unsafe-eval'` to compile WASM under a strict CSP |
| A-20 | 2026-12-18 | PR-15 | §8.1, §8.3 | New commands `replace_stmt` (statement in place, formatted at its indentation), `set_trigger`, `set_condition` (event guard, `when` / `else when` branch, match-arm pattern; `null` removes a guard or turns `else when` into `else`) and `add_branch` (`else when` before a trailing `else`, `else`, or a match arm). Header edits re-format the enclosing event, sub-event or arm | The Event Sheet must edit rows in place; insert + delete would be two undo steps and lose the row's position. Re-formatting the unit keeps a canonical file canonical when a guard wraps or unwraps (checked by the property test) |
| A-21 | 2026-12-18 | PR-15 | §8.1, §10.10 | The canvas renders the worker's last successful build with handler bodies and guards emptied and behaviors dropped; it maps IR widgets to view widgets by tree position and edits only while that IR matches the current text. `runtime-svelte` breakpoints are container queries on `.gembarq-root` (was viewport media queries); design mode shows `visible: false` widgets dimmed | No handler, timer, key listener or request may run in design mode; a scaled frame cannot change the viewport width; hidden widgets (error banners) must stay selectable. In Station the root fills the window, so layout is unchanged there |
| A-22 | 2026-12-18 | PR-15 | §8.1 | Span edits change the key that applies at the shown width (`sm` at 1024, `md` if written, `lg` from 1366) and collapse to one number when all agree. State-preview values are wire JSON kept in Studio memory per station, decoded with the field's IR type, never written to the source | Editing at one breakpoint must not change another; preview state is a design aid, not app data |
| A-23 | 2026-12-18 | PR-16 | §8.5 | `<app>.mocks.json` gains `config` (preview values for the `config` block; required keys without one get placeholders) and SSE scripts on a rule (`events: [{ data \| error, delay_ms }]`, `keep_open`). `files` values are the file text, not fixture paths. A stream with no rule opens and waits for injected events | Reference App 2 needs a log stream to reach its results; a preview must boot without a `station.toml`; inline text keeps the file self-contained |
| A-24 | 2026-12-18 | PR-16 | §8.5 | Preview runs in a same-origin iframe (`preview.html`) and talks to Studio only through `postMessage` (`load`, `command`, `stop` / `ready`, `trace`, `status`, `result`). Injections go to the runtime directly: scans to the first `KeyInput` with a `wedge` (station, then app), hotkeys to every `KeyInput` listing the key, drops to the station's first `FileDropZone`. The trace viewer merges the runtime trace with simulator activity (`mock:*`, `inject`) | The preview's key listeners, timers and theme CSS stay out of the IDE; injecting at the behavior keeps scans deterministic (no wedge timing) while real keyboard input in the frame still works |
| A-25 | 2026-12-18 | PR-16 | §8.5, §11.6 | Publish runs in the desktop host: compile → `build_package` → sign with a dev key from the user's key folder (or unsigned) → `<name>-<sequence>.gembarq.pkg`, written atomically. The sequence defaults to one more than the highest package of that name in the target; on the LAN share a lower or equal one is refused | Signing keys must not reach the webview; stations polling the share must never read a half-written file or be offered a rollback |
| A-26 | 2026-12-18 | PR-16 | §8.5 | "Live API (dev)" mode is deferred to a follow-up PR | It needs the Tauri host's HTTP transport and a non-production profile picker with its own review; the mock path covers the reference flows |
| A-27 | 2026-12-19 | PR-17 | §8.1 | Studio shell layout: an activity bar toggles the outline, Problems and the Inspector; the outline and Inspector collapse (Ctrl+B / Ctrl+Alt+B) and resize; Code, Problems and the preview Trace share one resizable bottom panel (Ctrl+J); **Design / Split / Code** view modes replace the Text toggle; a status bar shows file, saved state, error and warning counts, station and host; the preview's simulator panel can be hidden. The layout is saved per user in `localStorage` (`gembarq.studio.layout.v1`); anything missing or malformed falls back to the default | The visual panes and the code competed for one column; authors need to focus on one pane or see both, and the shape should survive a restart |
| A-28 | 2026-12-19 | PR-17 | §8.1 | Plain-language pickers (`studio-ide/src/model/catalog.ts`, `ui/Picker.svelte`): the widget palette shows icons, friendly names and one-line descriptions in groups (Show, Ask the operator, Arrange) with search, and a click inserts after the selection or into a selected container; Event Sheet **+ Event** / **+ Action** open searchable lists of the triggers and actions in scope, each producing source text for the existing commands (templates that need a value open the text field prefilled; "Write it as code instead" keeps text entry); the Inspector lists written, required and common props first and folds the rest under "More settings", with dropdowns for `Bool` and built-in enums (`Tone`, `Variant`, `Size`, `Cue`). Friendly words are UI only; the file format keeps its names | Authors who do not know the DSL vocabulary must be able to build stations; no new edit commands or language changes were needed |
| A-29 | 2026-12-20 | Studio redesign | §8.1 | Visual redesign of the Studio shell. One token set (surfaces, borders, text, accent, status colours, 4 px spacing, 28 px controls) with **light and dark themes**: the user picks light, dark or follow the OS (saved as `gembarq.studio.theme`). Layout / Events / Preview move from a tab row above the pane into the top bar as the primary navigation; file and edit actions become icon buttons with tooltips and shortcuts; Publish is the one primary button. Side panels get headers (title, collapse, hide); the outline gets icons per kind, counts and a filter; the canvas palette can be folded away (saved as `gembarq.studio.palette`); the activity bar gains a Code toggle. Studio's element styles skip `.gembarq-root`, so the canvas renders the app exactly as Station does | Too many equal-weight buttons and a tall pane-tab row left little room for the canvas; one accent and grouped actions make the main path obvious, and a light theme suits bright offices |
| A-30 | 2026-12-20 | Rename | all | Project renamed from `gigi-ui` to **Gembarq**: products Gembarq Studio and Gembarq Station; language files `.gembarq` (were `.gigiui`); compiler `gembarq-c`; crates `gembarq-*`; npm scope `@gembarq/*`; packages `.gembarq.pkg` with magic `GEMBARQ\0` (was `GIGIPKG\0`, same 8 bytes) and context `gembarq-pkg-v1` (was `gigiui-pkg-v1`), artifact type `gembarq.app-bundle`; Tauri plugins `gembarq-host` / `gembarq-studio`; asset scheme `gembarq-asset://`; station config `%ProgramData%\Gembarq\station.toml` and `/etc/gembarq/station.toml`; environment variables `GEMBARQ_*`; runtime CSS classes and variables `gembarq-*`; Studio settings keys `gembarq.studio.*`. Golden vectors, IR digests and snapshots regenerated. The separate GIGI backend keeps its name ("CECI/GIGI"). The GitHub repository is still named `gigi-ui` | Product rename. Not backward compatible: installed stations must move their config and environment variables, every app must be repacked as `.gembarq.pkg` (old packages fail the magic check), and CECI must verify the new vectors (D-18) |
| A-31 | 2026-12-20 | PR-18 | §5.5, §6.7, §9.11 | New station behavior `InputFlow@1` (`steps: List<Widget>`, `auto_advance`, `back_on_empty`, `reopen_done`; triggers `completed`, `step_changed(step)`; actions `next`, `back`, `restart`; expressions `step`, `done`). New widget props: `TextInput` `pattern`, `max_length`, `hint`, `auto_advance`, `keep_value`; `NumberInput` `hint`, `keep_value`; `Select` / `Toggle` `auto_advance`, `keep_value`. Type `Widget` (only for `steps`) and IR op `widget_ref`. Diagnostics E2040 – E2044, W2045; `pattern` is limited to a regex subset that means the same in Rust and JavaScript. Runtime rules: one active step, Backspace in an empty field goes back one step, a reopened step confirmed unchanged keeps later values, a changed one empties them except `keep_value`, auto-advance settles for 60 ms, hidden or disabled steps are skipped, initial focus goes to `autofocus` else the first flow | Operators on scanners and keypads need to be led through fields in a fixed order without a mouse; free fields and several flows per screen must still work. Additive: existing apps compile unchanged, IR digests of the reference apps are unchanged |
| A-32 | 2026-12-20 | PR-19 | §8.1, §8.5 | Studio quick fixes: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z work in every pane (text fields keep their own undo); first-run layout is Design view, and Preview opens the bottom panel on its Trace and restores it on leaving; canvas zoom (25–200%, Ctrl+wheel, Ctrl+= / − / 0, fit or 100%); Event Sheet tabs per sheet that follow the canvas station; plain-language action rows and policy names (source on hover); field form with a type dropdown, "Can be empty", a starting value that follows the type and plain `writable_by` wording; in-app Save / Don't save / Cancel before opening another file or closing the desktop window (`StudioApi.confirmClose`); trace trigger rows name locals and widgets (`change local.lot`, `badge.changed`) in `runtime-core` and link to their handler; file chip and outline show full, unquoted names | A review at 1366 × 768 found the canvas at 38%, undo that only worked in the code editor, numbered trace rows, a broken `writable_by` checkbox, and DSL words where authors expect plain ones. UI only: the file format and edit commands are unchanged; only the trace detail text of local-change and widget triggers changed |
| A-33 | 2026-12-20 | PR-20 | §8.1, §10.9 | Studio project tools: **New project…** creates a folder with the source, mocks, `.gitignore`, `.gitattributes` and `README.md` (`StudioHost.createProject`, Tauri command `create_project`, refuses a non-empty folder); welcome screen with New project / New app / Open, the three examples as unsaved copies, unsaved drafts and recent files; diagnostics placed on the innermost widget or Event Sheet row with a red dot, fix-its and "Show in code", and error counts per station in the outline; unsaved drafts in `localStorage` with Restore / Discard; Publish dialog checklist (no errors, version bumped, every endpoint mocked) and changes since the last publish; screen templates (sign-in with InputFlow, scan and confirm, list + detail); "?" help on each setting from a new optional descriptor prop field `doc`; Ctrl+/ shortcut sheet; compact density | New authors had only "Open…", no way to start a versionable project, and errors only in a list. Additive: descriptor `doc` is optional and does not change IR or digests; the file format and edit commands are unchanged |
| A-34 | 2026-12-20 | PR-21 | §8.1, §11.5 | Studio help: top-bar Help menu (F1) with guides, signing setup, shortcuts, examples and About; non-modal step-by-step guide panel whose steps offer a button and tick themselves off from the app's state (or by hand, kept as `gembarq.studio.guide:<id>`); signing setup in three steps (create or pick a key in the user key folder, write or extend a station `trusted_keys.toml` and copy the `station.toml` `[trust]` table, publish and troubleshoot), with CLI steps where keys cannot be managed; Publish links to it; `StudioHost` gains `keyFolder`, `createSigningKey`, `keyTrust`, `saveTrustFile` (Tauri commands of the same names) | Signing was a `gembarq-c keygen` hint and hand-written TOML; new authors had no path through Studio. Additive: key files are the same as `gembarq-c keygen` writes, and the package format is unchanged |
| A-35 | 2026-12-20 | PR-22 | §7.2, §8.1 | Diagrams and generated docs: `gembarq-edit` `FlowModel`, `diagram_index` / `diagram` / `collapse` / `mermaid` (app map, event flowchart, swimlane, state diagram, field order) and `docs`; WASM `flow`, `diagram_index`, `diagram`, `diagram_mermaid`, `docs`; `EditCommand::SetDoc`; Studio Diagrams tab (read-only, foldable, click to select, double-click to code, problem dots, export); Inspector Description; Publish checklist warns about missing descriptions; `gembarq-c doc [--out] [--mocks] [--check]`; Studio Help → Export docs (Tauri `write_docs`, `export_file`); project README links docs | Documenting a station by hand took long and went stale. Additive: `///` was already in the grammar; generated pages carry a marker so hand-written docs are never touched |
| A-36 | 2026-12-20 | PR-23 | §6 (new §6.8), §7.2, §8.1, §13.6 | Readable errors and a small-scope helper: report format with caret and help lines; keyword-aware parse messages and dropped follow-on errors; did-you-mean help and **Change to** fix-its for unknown names, enum variants and record fields; type-mismatch help; codes E2002 – E2006 split from E2001; explain page per code (`gembarq-c explain`, WASM `explain`, Studio dialog); strict checks W5001 – W5005 as warnings with `--strict` and a Studio toggle; `check --format json`; Studio helper that rewrites one event through a model server on this computer (desktop `helper_chat`, loopback only, no redirects or proxy), checking each answer with the compiler and sending errors back up to three answers, Apply as one undo step; `gembarq-c corpus` writes checked training records in the helper's chat format | Authors and small models both learn from the errors: one clear message with the fix is worth more than syntax changes. Strict checks are warnings so existing apps keep building. The language is unchanged; only diagnostic codes and messages moved, so snapshot tests were updated |
| A-37 | 2026-12-20 | PR-24 | §7.2, §8.1, §13.6 | Official diagram style: `DiagramStyle` (modern, official) for `diagram`, `diagram_mermaid` and `docs` (WASM `style`, `gembarq-c doc --style`); official event flowcharts with a Start terminator, one yes/no question per decision (guards, `when`/`if`, `match` as a chain of questions, call results as "Did X succeed?"), loop boxes with "Each item" / "No more items" / "Next item", End terminators; Studio switch kept per user, fixed ELK ports (in at the top middle, out at the bottom middle, Yes from the bottom corner, No from the right corner, back to a loop from the left), No branches placed right, square bends, classic symbols, black-and-white drawing and export; conditional sounds read as words | Many factories still review processes on classic yes/no flowcharts; giving every decision exactly two labelled exits from fixed corners makes the charts easy to read and to compare with the paper ones. The modern style stays the default |
| A-38 | 2026-12-20 | PR-25 | §5 (behaviors), §8.1, §10.2, §10.3, §10.11, §13.6 | App logging: `Log` singleton (`log.info/warn/error/debug(msg)`, app scope, no host capability) written to the trace as `log` events and to the station log; runtime `RuntimeLogger` with categories app, screen, event, api (bodies never logged; automatic lines stay out of the trace so golden traces are unchanged); `station.toml` `[log]` (`level`, `folder`, `max_file_mb`, `keep_files`, `format` text/json, `[log.categories]`) parsed strictly with the valid choices in errors, secret-looking fields redacted, Station `tauri-plugin-log` built from it; `BootInfo.logLevels`; IPC `log` fields `category`, `msg`; Studio Log tab |

---

## 5. Completed PR Records

### PR-01 — Monorepo scaffold & CI (completed locally 2026-12-16)
- Delivered: Cargo workspace (9 crates), pnpm workspace (8 packages), toolchain pins, CI matrix, reference apps, and fixture directories.
- Tests added: smoke tests across all 9 Rust crates + 8 TS packages, `wasm32-unknown-unknown` target check.
- Deviations from RFC: none.

### PR-02 — Lexer, lossless CST, resilient parser (completed locally 2026-12-16)
- Delivered: `SyntaxKind` + `GembarqLanguage` (`rowan`), modal lossless lexer with nested string interpolation, resilient recursive-descent + Pratt parser, `gembarq-c parse --dump-cst`.
- Tests added: 5 golden CST snapshots, both reference apps (LF + CRLF, 0 errors), 768 proptest cases (arbitrary Unicode, token soup, random mutations), 400-level deep nesting, CLI parse tests.
- Deviations from RFC: A-1 (added `"config"` to `Primary` and soft/member keyword positions).

### PR-03 — Typed AST + formatter (committed 2026-12-16, pushed `3226bba`)
- Delivered: `gembarq.ungram`, zero-cost typed AST views (`ast::*`), CST formatter (`format_source`/`format_node`), `gembarq-c fmt [--check]`, CI `examples` fmt job.
- Tests added: typed AST traversal tests, formatter idempotence/equivalence/comment-preservation & proptests, `01_messy.snap`, CLI fmt tests.
- Deviations from RFC: none.

### PR-04 — HIR, name resolution, isolation (merged 2026-12-17, commit `e135eec`)
- Delivered: `gembarq-behaviors` v1 JSON descriptors (8 behaviors + 22 widgets), `gembarq-sema` arena-allocated `HirApp`, two-pass name resolution (`E1001`–`E1005`), isolation rules R1–R6 (`E1101`–`E1106`), and `writable_by` write guards R7 (`E1201`–`E1202`).
- Tests added: 10 golden diagnostic snapshots (`pass_isolation`, `fail_e1101`–`fail_e1106`, `fail_e1201`–`fail_e1202`, `fail_e10xx_resolution`) and reference app resolution test.
- Deviations from RFC: none.

### PR-05 — Type checker, exhaustiveness, API & lifecycle checks (completed locally 2026-12-17)
- Delivered: `gembarq-sema` bidirectional type checker (`types.rs`, `typeck.rs`), Maranget pattern exhaustiveness & FixIts (`exhaustiveness.rs`), API endpoint checks (`E2020`–`E2028`/`W2026`), lifecycle/concurrency checks (`E4001`–`W4011`), `gembarq-c check [--deny-warnings]`, and CI `examples` check step.
- Tests added: 4 golden diagnostic snapshots (`fail_e2001_types`, `fail_e202x_api`, `fail_e3001_exhaustiveness`, `fail_e40xx_lifecycle`), FixIt re-check unit test, CLI check tests, and 0-error/0-warning verification on both reference apps.
- Deviations from RFC: none.

### PR-06 — IR lowering, schema, TS types, WASM facade (committed 2026-12-17, pushed `704bc82`)
- Delivered: `gembarq-ir` (`schema.rs`, RFC 8785 `jcs.rs` + BLAKE3, `lower.rs`), `gembarq-c build` & `schema`, `gembarq-wasm` (`wasm-bindgen` compiler exports, 370.3 KiB gz), `scripts/codegen-ir.mjs`, `@gembarq/ir-types` schema + descriptors + TS types, and CI `wasm`/`codegen-drift`/`examples` digest jobs.
- Tests added: golden IR snapshots + `digests.json` for both reference apps, CLI build/schema tests, Ajv schema validation, and Node Vitest WASM integration test.
- Deviations from RFC: none.

### PR-07 — `runtime-core` engine (committed 2026-12-17, pushed `057c785`)
- Delivered: `@gembarq/host-bridge` (`HostBridge`, `FakeHost`), `@gembarq/runtime-core` (`linkSignal`, `VirtualClock`, value/wire codec, expression evaluator, `TraceLog`, `GembarqRuntime` event-sheet interpreter, policies, `change` coalescing/cascade limit, 9-step station transition), and conformance runner.
- Tests added: 2 `host-bridge` tests, 4 `runtime-core` primitive tests, 3 JSON conformance fixtures, and 8 conformance scenarios covering `mes_station_rest` and all §9 invariants.
- Deviations from RFC: none.

### PR-08 — Built-in behaviors (TS) (completed locally 2026-12-17)
- Delivered: All 8 v1 TS behaviors (`Timer`, `KeyInput` with Thai-safe US `KeyboardEvent.code` wedge & hotkeys, `HttpStream`, `FilePicker`, `FileWatcher`, `HttpClient`, `AudioCue`, `Toast`), `checkDescriptorParity`, and `runBehaviorConformance` kit.
- Tests added: 12 behavior tests (parity, all-8 abort conformance, Thai prefix & timing wedge with retroactive input restore, and Ref App 1 & 2 E2E).
- Deviations from RFC: none.

### PR-09 — `runtime-svelte` renderer + mock engine (pushed 2026-12-17, commit `63957ec`)
- Delivered: `@gembarq/mock-sim` (`MockHost`, glob rules, live scenario switching, forced faults, ref `.mocks.json`), `@gembarq/runtime-svelte` (22 Svelte 5 widgets, themes, virtualized `DataTable`, `FileDropZone` hit-test, `DomKeyEventSource`, `ToastStack`, Vite playground).
- Tests added: 3 `mock-sim` tests, 6 `runtime-svelte` happy-dom tests (incl. 5,000-row `DataTable` and playground smoke test).
- Deviations from RFC: none.

### Review fixes after U3 (2026-12-17)
- Delivered: `bin_op.numeric` IR tag + runtime Int/Float arithmetic (A-3); `Timestamp` decode from RFC 3339 or epoch ms with UTC normalization, `format_time` in local time (A-2); `json_case` `kebab` + `E2023` (A-4); this file brought in line with `origin/main`.
- Tests added: IR numeric-tag unit test, runtime arithmetic / Timestamp / `format_time` / `json_case` tests, `E2023` cases in `fail_e202x_api`.
- Note: IR golden digests changed (new `numeric` field).

### PR-10 — `gembarq-pkg` + CLI signing (merged 2026-12-17)
- PR: [#3](https://github.com/Sepiolina/gigi-ui/pull/3) · Commit: `eb1ffb3`
- Delivered: binary framing with size limits, signed JCS manifest, deterministic tar payload, Ed25519 registry, `key_id`, key files and `trusted_keys.toml`, 8-step verifier with `DevUnsigned` / `DevKeyEd25519`, anti-rollback stores, `gembarq-c keygen/pack/sign/verify/inspect`, CI pack/verify step.
- Tests added: golden vector 1 (verified by CECI), tamper tests, CLI and reproducibility tests.
- Deviations from RFC: A-5.

### PR-11 — `gembarq-host` services (merged 2026-12-17)
- PR: [#4](https://github.com/Sepiolina/gigi-ui/pull/4) · Commit: `2947423`
- Delivered: `station.toml`, `ScopeRegistry`, allowlist, `DirectHttp`, HTTP engine, SSE, watcher, audio, package sources + last-known-good cache, `examples/mock-server`.
- Tests added: 21 unit + 25 integration tests against the mock server.
- Deviations from RFC: A-6 – A-8.

### PR-12 — Gembarq Station (Tauri v2) (merged 2026-12-17)
- PR: [#5](https://github.com/Sepiolina/gigi-ui/pull/5) · Commit: `ce6f214`
- Delivered: `gembarq-host::station` (boot, `BootInfo`, drops, Save As, update checks), `apps/station-tauri` (`gembarq-host` plugin with 17 commands and `Channel`s, dialogs, drag-and-drop, `gembarq-asset` scheme, kiosk, single instance, logging), `TauriHost`, Station frontend (boot/error screens, safe-point reload), CI `bundle` job.
- Tests added: host station tests, Tauri mock-runtime command tests, `TauriHost` mock tests, Station shell tests.
- Deviations from RFC: A-9 – A-12.
- Follow-ups: manual checklist on station PCs (both reference apps on Windows and Linux, 30-minute occluded timer soak, Thai input scan, WebView2-missing on Windows 10 LTSC).

### PR-13 — Edit engine (merged 2026-12-17)
- PR: [#6](https://github.com/Sepiolina/gigi-ui/pull/6) · Commit: `49c6ec1`
- Delivered: `gembarq-edit` (engine, 11 commands, semantic paths, fragment validation, scope-aware rename, view model, semantic tokens, range format), `gembarq-syntax::format_node_at`, WASM `Engine` with UTF-16 offsets, `edit.v1.schema.json` + `@gembarq/ir-types/edit`.
- Tests added: unit tests, command snapshots, property test over the fixture and both reference apps, WASM Node tests, Ajv schema validation.
- Deviations from RFC: A-13 – A-16.

### PR-14 — Studio shell, text view, inspector (merged 2026-12-18)
- PR: [#7](https://github.com/Sepiolina/gigi-ui/pull/7) · Commit: `e7f828b`
- Delivered: engine worker protocol, `DocumentStore` (ordered sends, rebased commands, one undo stack), CodeMirror 6 text view (semantic tokens, quick fixes, hover), project tree, Inspector, Studio shell, `StudioHost` (Tauri, browser, memory), `apps/studio-tauri` (`gembarq-studio` plugin), `scripts/build-wasm.mjs`, CI `studio` job.
- Tests added: `DocumentStore` (scripted and real engine), edit helpers, worker protocol, text view, models, shell; Rust `files.rs` and IPC tests; Playwright web mode.
- Deviations from RFC: A-17 – A-19.

### PR-15 — Layout Canvas + Event Sheet editor (merged 2026-12-18)
- PR: [#8](https://github.com/Sepiolina/gigi-ui/pull/8) · Commit: `cbdd68d`
- Delivered: `gembarq-edit` commands `replace_stmt`, `set_trigger`, `set_condition`, `add_branch`; container-query breakpoints and design-mode hidden widgets in `runtime-svelte`; Layout Canvas (palette, drag and drop, span resize, breakpoints, state preview) and Event Sheet; Studio Layout / Events tabs; `new_app` template.
- Tests added: command snapshots and property-test ops; canvas / sheet / state-preview models; Event Sheet and Layout Canvas components; Playwright golden-file test. A Windows CI run of the property test found an indentation bug under wrapped guards, fixed with a regression test.
- Deviations from RFC: A-20 – A-22.

### PR-16 — Live Preview, Mock Simulator, Publish (merged 2026-12-18)
- PR: [#9](https://github.com/Sepiolina/gigi-ui/pull/9) · Commit: `b4f49cb`
- Delivered: `mock-sim` SSE scripts, activity listener, `config` and scenario-file validation; `TraceLog.onRecord`; `PreviewSession`, `postMessage` frame channel, Preview tab, Simulator panel, Trace viewer, Scenario editor and Publish dialog in `studio-ide`; `apps/studio-tauri/preview.html`; `gembarq-studio` commands `read_companion`, `write_companion`, `signing_keys`, `pick_folder`, `publish`; scripted `Tools.log` stream in `tool_batch_processor.mocks.json`.
- Tests added: Vitest for `mock-sim` and `PreviewSession` on both reference IRs, frame channel, Simulator and Trace panes; Rust `publish.rs` and IPC tests; Playwright for both reference apps (forced 401, double scan dropped, F12 during submit, file pick → results, drop, Save As, scenario editor, Publish dialog).
- Deviations from RFC: A-23 – A-26.
- Follow-ups: "Live API (dev)" mode (A-26); publishing from browser dev mode.

### PR-17 — Studio panels and plain-language pickers (merged 2026-12-20)
- PR: [#10](https://github.com/Sepiolina/gigi-ui/pull/10) · Commit: `7f0ffe7`
- Delivered: activity bar, collapsible and resizable side panels, shared bottom panel (Code / Problems / Trace), Design / Split / Code view modes, status bar, hideable simulator panel, layout saved per user (`ui/layout.ts`); plain-language widget palette, trigger and action pickers, Inspector prop ordering with "More settings" and enum dropdowns (`model/catalog.ts`, `ui/Picker.svelte`).
- Tests added: `layout.test.ts` (parse, clamp, defaults), `catalog.test.ts` (widget info, trigger and action choices, templates), Studio shell tests (with a `localStorage` stub: Node 25+ has its own global, undefined without `--localstorage-file`, which hid happy-dom's on CI), Playwright updates in `studio.spec.ts` and `canvas-sheet.spec.ts`. Screenshots in `docs/screenshots/studio-panel-shell/` and `docs/screenshots/studio-picker/`.
- Deviations from RFC: A-27 – A-28 (recorded after merge).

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
| 2026-12-16 | PR-02 parser | PR-02 | Implemented lossless `rowan` CST lexer (nested string interpolation) + resilient parser for §5.4 grammar, `gembarq-c parse --dump-cst`, 5 golden snapshots, reference app tests, and `proptest` round-trip/mutation tests; logged RFC Amendment A-1 | Local checks green | Start PR-03 (Typed AST + formatter) |
| 2026-12-16 | PR-03 AST + fmt | PR-03 | Added `gembarq.ungram`, zero-cost typed AST views (`ast::*`), CST formatter (`format_source`/`format_node`), `gembarq-c fmt [--check]`, CI `examples` fmt check, and AST/fmt/proptest/CLI tests; formatted reference apps to 100-col canonical style | Local checks green (Milestone U1 done) | Start PR-04 (HIR, name resolution, isolation) |
| 2026-12-17 | PR-04 HIR + isolation | PR-04 | Pushed U1 (`3226bba`) to `origin/main`; implemented `gembarq-behaviors` v1 JSON descriptors (8 behaviors + 22 widgets), `gembarq-sema` HIR arenas, two-pass resolution, isolation rules R1–R6 (`E1101`–`E1106`), `writable_by` R7 (`E1201`–`E1202`), and 10 golden diagnostic snapshots; verified both reference apps resolve with 0 diagnostics | Local checks green | Start PR-05 (Type checker, exhaustiveness, API & lifecycle checks) |
| 2026-12-17 | CI checkout fix | — | Replaced `actions/checkout@v4` with a manual SHA-256-aware `git init --object-format=sha256` + fetch in all CI jobs (checkout failed with "couldn't find remote ref" on this SHA-256 repo) | Pending CI | Verify all jobs pass checkout |
| 2026-12-17 | PR-05 typeck + check | PR-05 | Implemented bidirectional type checker (`types.rs`, `typeck.rs`), Maranget match exhaustiveness + FixIts (`exhaustiveness.rs`), API checks (`E2020`–`E2028`/`W2026`), lifecycle/concurrency checks (`E4001`–`W4011`), `gembarq-c check [--deny-warnings]`, CI `examples` check step, 4 new diagnostic fixtures/snapshots, FixIt unit test, and CLI check tests | Local checks green (57 tests, 0 errors/warnings on reference apps) | Commit/push PR-05, then start PR-06 (IR lowering, schema, TS types, WASM facade) |
| 2026-12-17 | PR-06 IR + schema + WASM | PR-06 | Implemented `gembarq-ir` (`schema.rs`, RFC 8785 `jcs.rs` + BLAKE3, `lower.rs`), `gembarq-c build` & `schema`, `gembarq-wasm` (`wasm-bindgen` exports, 370.3 KiB gz), `scripts/codegen-ir.mjs` (`ir.v1.schema.json`, `descriptors.v1.json`, TS codegen), Ajv + Node WASM Vitest tests, golden IR snapshots & digests, and CI `wasm` / `codegen-drift` / `examples` digest jobs | Local checks green (71 Rust tests + all 8 TS packages + WASM Node tests; Milestone U2 complete locally) | Commit/push PR-05 & PR-06, then start Milestone U3 (PR-07 `runtime-core` engine) |
| 2026-12-17 | PR-07 runtime-core | PR-07 | Implemented `@gembarq/host-bridge` (`HostBridge`, `FakeHost`), `@gembarq/runtime-core` (`linkSignal`, `VirtualClock`, value/wire codec, expression evaluator, `TraceLog`, `BehaviorRegistry` + `Timer`, `GembarqRuntime` event-sheet interpreter, policies, `change` coalescing/cascade limit, 9-step station transition), conformance runner, and 8 conformance scenarios (incl. real `mes_station_rest` golden IR) | Local checks green (all 8 TS packages, 12 `runtime-core` + 2 `host-bridge` tests) | Start PR-08 (Built-in TS behaviors: `KeyInput` wedge/Thai layout, `HttpStream`, `FilePicker`, `FileWatcher`, parity & conformance kit) |
| 2026-12-17 | PR-08 behaviors (TS) | PR-08 | Implemented all 8 built-in v1 TS behaviors (`Timer`, `KeyInput` with US `KeyboardEvent.code` Thai-safe wedge + hotkeys, `HttpStream`, `FilePicker`, `FileWatcher`, `HttpClient`, `AudioCue`, `Toast`), `checkDescriptorParity`, `runBehaviorConformance` kit, Thai-layout wedge tests, and E2E tests for BOTH reference apps (`mes_station_rest` & `tool_batch_processor`) | Local checks green (all 8 TS packages, 24 `runtime-core` tests) | Start PR-09 (`@gembarq/runtime-svelte` renderer + `@gembarq/mock-sim`) |
| 2026-12-17 | PR-09 runtime-svelte + mock-sim | PR-09 | Implemented `@gembarq/mock-sim` (`MockHost`, glob rules, live scenario switching, forced faults, ref `.mocks.json` files) and `@gembarq/runtime-svelte` (22 Svelte 5 widgets with 1:1 descriptor parity, industrial dark/light themes, virtualized `DataTable`, `FileDropZone` DPI hit-testing, `DomKeyEventSource`, `ToastStack`, Vite playground, and `@testing-library/svelte` + `happy-dom` tests) | Local checks green (Milestone U3 complete locally) | Commit/push PR-08 & PR-09, then start Milestone U4 (PR-10 `gembarq-pkg` + CLI signing) |
| 2026-12-17 | Review of PR-05–PR-09 | — | Reviewed U2/U3 on `main`; fixed Float arithmetic (A-3), Timestamp handling (A-2), `json_case` kebab + `E2023` (A-4); synced status board with `origin/main` and CI | Local checks green; PR open | Merge review-fix PR, then start PR-10 |
| 2026-12-17 | PR-10 pkg + signing | PR-10 | Implemented `gembarq-pkg` (framing, manifest, deterministic tar, Ed25519 registry, keys, verifier, anti-rollback store), `gembarq-c keygen/pack/sign/verify/inspect`, golden vector 1, tamper and CLI tests, CI pack/verify step | Local checks green; PR open | Share golden vectors with CECI (D-18); then PR-11 (`gembarq-host` services) |
| 2026-12-17 | PR-10 CECI feedback | PR-10 | Renamed context to `gembarq-pkg-v1`, capitalized `Ed25519` / `ML-DSA-65`, regenerated golden vectors, recorded D-18 as confirmed (A-5) | Local checks green | Merge PR-10; send regenerated vectors to CECI for their test; then PR-11 |
| 2026-12-17 | PR-11 host services | PR-11 | Implemented `gembarq-host` (`station.toml`, `ScopeRegistry`, allowlist, `DirectHttp`, HTTP engine, SSE, watcher, audio, package sources + last-known-good cache) and `examples/mock-server`; 21 unit + 25 integration tests; CI clippy for `audio-rodio` and `--no-default-features`; RFC A-6 – A-8 | Local checks green (fmt, clippy, workspace tests, cargo deny); PR open | Merge PR-11, then PR-12 (`apps/station-tauri`) |
| 2026-12-17 | PR-12 Station | PR-12 | Added `gembarq-host::station` (boot, `BootInfo`, drops, Save As, update checks), `apps/station-tauri/src-tauri` (`gembarq-host` plugin, dialogs, drag-and-drop, asset scheme, kiosk, single instance, logging), `TauriHost`, Station frontend (boot/error screens, safe-point reload), CI `bundle` job; RFC A-9 – A-12 | Local checks green (fmt, clippy, workspace tests, web tests, local `.deb` + AppImage build); PR open | CI on both OSes, then the manual checklist on station PCs |
| 2026-12-17 | PR-13 edit engine | PR-13 | Marked PR-12 merged (#5); implemented `gembarq-edit` (engine, 11 commands, paths, fragment validation, symbol index + rename, view model, semantic tokens, range format), `format_node_at`, WASM `Engine` with UTF-16 offsets, `gembarq-c schema --edit-out`, generated `@gembarq/ir-types/edit`; command snapshots, property test on the fixture and both reference apps, WASM Node test; RFC A-13 – A-16 | Local checks green (fmt, clippy, workspace tests without the Tauri crate, web typecheck/lint/test, WASM build + Node test, codegen) ; PR open | CI on both OSes, then PR-14 (Studio shell, text view, inspector) |
| 2026-12-17 | PR-14 Studio shell | PR-14 | Marked PR-13 merged (#6); built `@gembarq/studio-ide` (worker protocol, `DocumentStore`, CodeMirror 6 text view, project tree, Inspector, Studio shell, `StudioHost`), `apps/studio-tauri` (`gembarq-studio` plugin, frontend, Playwright web-mode suite), `scripts/build-wasm.mjs`, CI `studio` job; RFC A-17 – A-19 | Local checks green (Rust, Vitest with and without WASM, Playwright) | Merge PR-14, then start PR-15 (Layout Canvas + Event Sheet editor) |
| 2026-12-18 | PR-15 Canvas + Event Sheet | PR-15 | Marked PR-14 merged (#7); `gembarq-edit` commands `replace_stmt` / `set_trigger` / `set_condition` / `add_branch` with snapshots and property-test ops; `runtime-svelte` container-query breakpoints and design-mode hidden widgets; Layout Canvas (design IR, palette, drag and drop, span resize, breakpoints, state preview) and Event Sheet in `studio-ide`; Studio Layout / Events tabs; `new_app` template; Vitest and Playwright golden-file test; RFC A-20 – A-22 | Local checks green (fmt, clippy, edit tests, web typecheck / lint / test with WASM, Playwright 5 / 5 repeats); CI green on Linux and Windows | Merge PR-15, then PR-16 (Live Preview, Mock Simulator, Publish) |
| 2026-12-18 | PR-16 Preview + Publish | PR-16 | Marked PR-15 merged (#8); `mock-sim` SSE scripts, activity, validation; `TraceLog.onRecord`; `PreviewSession`, iframe channel, Preview tab, Simulator panel, Trace viewer, Scenario editor, Publish dialog in `studio-ide`; `preview.html`; `gembarq-studio` publish / companion / key commands; Vitest, Rust and Playwright tests for both reference apps; RFC A-23 – A-26 | Local checks green (fmt, clippy, Rust tests incl. Tauri crate, web typecheck / lint / test with WASM, Playwright 4 / 4 repeats); CI green on Linux and Windows | Merge PR-16, then the next milestone |
| 2026-12-19 | PR-17 Studio UX | PR-17 | Panel shell (activity bar, collapsible / resizable panels, bottom panel, view modes, status bar, saved layout) and plain-language pickers (palette, + Event / + Action, Inspector ordering and dropdowns); `localStorage` stub for Node 26 CI | Merged as #10 (`7f0ffe7`) | Record in PROGRESS and RFC |
| 2026-12-20 | Docs sync | — | Marked PR-16 (#9) and PR-17 (#10) merged; moved the PR-16 worksheet to §5; logged A-27 – A-28 and reflected them in RFC §8.1 and §13.6 | Docs only | Pick the next item (see §7) |
| 2026-12-20 | Studio redesign | — | Token-based light / dark theme, top-bar navigation, icon set, panel headers, outline icons and filter, foldable palette, welcome screen, Inspector headers, restyled Event Sheet, Preview, Problems, Trace and dialogs; tests for the theme and the outline filter; screenshots in `docs/screenshots/studio-redesign/`; RFC A-29 | Vitest 72 / 72 with WASM, Playwright 11 / 11, lint clean | Review on a factory monitor (1366 × 768) |
| 2026-12-20 | Rename to Gembarq | — | Renamed every form of gigi-ui / gigiui / GIGI (this project) to Gembarq in code, files, folders and docs, keeping GitHub URLs and the GIGI backend; regenerated package vectors, IR digests and snapshots; RFC A-30 | cargo fmt / clippy / test (incl. Tauri crates), examples fmt / check / digests, pnpm typecheck / lint / test with WASM, Playwright 11 / 11 | CECI re-checks vectors; migrate pilot stations; rename the GitHub repository |
| 2026-12-20 | PR-18 InputFlow | PR-18 | `InputFlow` descriptor and widget props; `Ty::Widget`, `input_flow.rs` checks (E2040 – W2045) with fixtures; IR `widget_ref`; `InputFlowController` and engine focus / validity hooks; flow chips, hints, invalid shake and focus in `runtime-svelte`; Studio pattern presets, "Try a value" and canvas step badges; `examples/guided_entry.gembarq` (CI fmt / check / pack); Vitest and Playwright tests; RFC A-31 | See the PR-18 row | Review #12; try on a station with a real scanner |
| 2026-12-20 | PR-19 Studio quick fixes | PR-19 | Marked PR-18 merged (#12); undo shortcuts in every pane (`ui/keys.ts`); trace names in `runtime-core` and links (`model/trace-link.ts`); field form rewrite; Event Sheet tabs; `describeAction` / `policyWords`; canvas zoom (`stepZoom`); Design view default with Preview opening its Trace; `UnsavedDialog` and `confirmClose`; unquoted outline names; Vitest and Playwright (`quick-fixes.spec.ts`); screenshots in `docs/screenshots/studio-quick-fixes/`; RFC A-32 | See the PR-19 row | Open a GitHub PR when asked; then the next proposal batch (command palette, canvas keyboard, context menu) |
| 2026-12-20 | PR-20 Studio project tools | PR-20 | `model/project.ts` and `create_project` (Rust + hosts); `NewProjectDialog`; welcome screen and `ui/prefs.ts` (recent files, density); `model/problems.ts`, `ProblemDot`, canvas / sheet / outline badges; `ui/drafts.ts` and `DocumentStore.replaceText`; `model/publish-check.ts` in `PublishDialog`; `model/templates.ts` and `ScreenTemplatesDialog`; descriptor `doc` for every prop, `HelpTip`, `ShortcutsDialog`; compact density; Vitest, Playwright (`project-tools.spec.ts`), screenshots in `docs/screenshots/studio-project-tools/`; RFC A-33 | cargo fmt / clippy / test, codegen drift, example digests, pnpm typecheck / lint / test with WASM (Studio 124 / 124), Playwright 21 / 21 ×3 | Open a GitHub PR when asked |
| 2026-12-20 | PR-21 Help, guides, signing | PR-21 | `src-tauri/src/signing.rs` (create key, key trust, add to `trusted_keys.toml`) and four commands; host methods (memory, Tauri); `model/signing.ts`, `model/guides.ts`; `HelpMenu`, `GuidePanel`, `SigningDialog`, `AboutDialog`; Publish links; welcome "Learn step by step"; version in About from `package.json`; Vitest (`help.test.ts`, model tests), Playwright (`help-guides.spec.ts`), screenshots in `docs/screenshots/studio-help-guides/`; RFC A-34 | cargo fmt / clippy / test, pnpm typecheck / lint / test with WASM (Studio 136 / 136), Playwright 23 / 23 ×3 | Review #13 |
| 2026-12-20 | PR-22 Diagrams and docs | PR-22 | `gembarq-edit` `flow.rs`, `diagram.rs`, `docs.rs`, doc comments in the view, `set_doc`; WASM bindings; `gembarq-c doc` (`doc_cmd.rs`, `tests/cli_doc.rs`); Tauri `export_file`, `write_docs`; `model/diagram-layout.ts` (ELK, lanes, chain), `DiagramsPane`, `DiagramCanvas`, Inspector Description, publish-check docs item, Help → Export docs, project README; Vitest, Playwright (`diagrams.spec.ts`), screenshots in `docs/screenshots/studio-diagrams/`; RFC A-35 | cargo fmt / clippy / test, gembarq-c `doc` CLI tests, pnpm typecheck / lint / test with WASM (Studio 143 / 143), Playwright 27 / 27; WASM 2735 KiB raw / 650 KiB gzipped (over the soft 2048 KiB budget, as before) | Review #13 |
| 2026-12-20 | PR-23 Errors and helper | PR-23 | Marked PR-19 – PR-22 merged (#13, `d165200`); `gembarq-syntax` `report.rs` (primary errors, help) and keyword-aware messages; `gembarq-sema` new renderer, `dedupe`, `did_you_mean`, E2002 – E2006 retagging, `lint.rs` (W5001 – W5005, `apply_strict`), `explain.rs` + 56 pages; `gembarq-c` `json_report.rs`, `--strict`, `explain`, `corpus_cmd.rs`; `DiagnosticView.help`, WASM `explain`; Studio help lines, `ExplainDialog`, strict toggle, `model/helper.ts`, `HelperDialog`, host `chat` (memory, browser, Tauri `helper_chat`); Vitest, Playwright (`errors-helper.spec.ts`), screenshots in `docs/screenshots/studio-errors-helper/`; RFC A-36 | cargo fmt / clippy / test (229 passed), examples `check --deny-warnings --strict`, digests, corpus from `examples/` and fixtures (116 records); pnpm typecheck / lint / test with WASM (Studio 155 / 155), Playwright 30 / 30; WASM 2850 KiB raw / 686 KiB gzipped (over the soft 2048 KiB budget, as before; the explain pages add about 100 KiB) | Open a PR when asked |
| 2026-12-20 | PR-24 Official diagram style | PR-24 | Opened #14 for PR-23; `gembarq-edit` `DiagramStyle`, `diagram_in`, official event flowcharts and question wording, Mermaid neutral/step, `docs_in`; WASM `style` params; `gembarq-c doc --style`; conditional `audio.play` in words (Rust and `describeAction`); Studio style switch and pref, official ELK ports and hints, classic shapes, black-and-white canvas and export, legend; Vitest, Playwright, screenshots in `docs/screenshots/studio-official-diagrams/`; RFC A-37 | cargo fmt / clippy / test (234 passed); examples fmt, `check --deny-warnings --strict`, digests; pnpm typecheck / lint / test (Studio 159 / 159); Playwright 31 / 31; WASM 2877 KiB raw / 696 KiB gzipped (soft budget, as before) | Review #14 |
| 2026-12-20 | PR-25 App logging | PR-25 | Marked PR-23 / PR-24 merged (#14, `56cd647`) and restarted the branch from `origin/main`; `gembarq-host` `logging.rs` (`LogConfig`, `AppEntry`, redaction, `format_line`, `utc_timestamp`) and `[log]` in `StationConfig`; `Log.json` descriptor (Log@1 in `SUPPORTED_BEHAVIORS`); Station `log_plugin` and `log` command; `runtime-core` `logger.ts`, `behaviors/log.ts`, engine lines and `handlerEventName`; Studio `LogViewer.svelte`, `log-view.ts`, preview `log` messages, catalog, sheet template, helper sheet, `action_words`, swimlane lane; example and README | `cargo fmt --check`, clippy `-D warnings` (workspace, gembarq-host with `audio-rodio` and with no default features), `cargo test --workspace`, example `fmt --check` / `check --deny-warnings` and digests pass; `pnpm -r typecheck`, `lint`, `test` pass (ir-types 6, host-bridge 6, mock-sim 6, runtime-core 46, runtime-svelte 8, station-tauri 9, studio-ide 161, studio-tauri 6); Playwright 33/33; WASM 2879.5 KiB raw (soft budget warning as before) |

---

## 7. Handoff Notes (read first when resuming)

> Overwrite this section at the end of each session so the next session can start without re-reading everything.

- **Rename (A-30):** the project is Gembarq. Pilot stations installed before the rename need: `station.toml` moved to `%ProgramData%\Gembarq\` (Windows) or `/etc/gembarq/` (Linux), `GIGI_*` environment variables renamed to `GEMBARQ_*`, and every app repacked as `.gembarq.pkg`. CECI must re-verify the regenerated golden vectors (D-18). The GitHub repository is still `Sepiolina/gigi-ui`; links in this file use that name until it is renamed.
- **Studio quick fixes (A-32, PR-19):** shortcuts live in `studio-ide/src/ui/keys.ts`; trace links in `model/trace-link.ts`; action wording in `model/catalog.ts` (`describeAction`, `policyWords`); zoom steps in `model/canvas.ts`. Studio now opens in Design view, so end-to-end tests that need the code panel click **Split** first. The next proposed batch: command palette (Ctrl+K), canvas keyboard and right-click menu, breadcrumb, live preview without restart, (problems on the canvas and crash recovery are done in PR-20).
- **Studio project tools (A-33, PR-20):** project scaffolding is `studio-ide/src/model/project.ts` (pure) plus `StudioHost.createProject` (memory, browser with `showDirectoryPicker`, Tauri `create_project` in `apps/studio-tauri/src-tauri/src/files.rs`). Problem placement is `model/problems.ts`, shared through `ui/problems-ctx.ts`; drafts are `ui/drafts.ts`; the checklist is `model/publish-check.ts`; templates are `model/templates.ts` (each is checked to compile twice into the MES example). Prop help comes from `doc` in the descriptor JSON, so a new prop needs a `doc` line. Known gaps: a file opened with errors has no canvas dots until it compiles once; recent files only reopen in the desktop app (the browser cannot reopen a path).
- **Help, guides and signing (A-34, PR-21):** guides are data in `studio-ide/src/model/guides.ts` (steps with an optional `action` handled by `runGuideAction` in `Studio.svelte`, and an optional `done(ctx)` check); add a guide there and it appears in the Help menu and on the welcome screen. Signing helpers are `model/signing.ts` (TS text) and `apps/studio-tauri/src-tauri/src/signing.rs` (key files, same format as `gembarq-c keygen`). The station has no About screen showing the signing key; the guide points to the station log and `gembarq-c verify` instead.
- **Diagrams and docs (A-35, PR-22):** the model is `gembarq-edit/src/flow.rs` (CST → `FlowModel`), diagrams `diagram.rs` (one builder per kind, `collapse`, `mermaid`), pages `docs.rs` (`GENERATED_MARK`; the CLI in `gembarq-c/src/doc_cmd.rs` and Tauri `files.rs::write_docs` both keep hand-written files). Studio layout is `studio-ide/src/model/diagram-layout.ts` (`elkjs` loaded lazily; swimlanes and field orders use their own grid). To add a diagram kind: a builder plus an entry in `index` in `diagram.rs`, then a case in `layoutDiagram` if ELK is not right for it. Diagrams are read-only; editing from a diagram is a later step.
- **Errors and helper (A-36, PR-23):** report rendering is `gembarq-sema/src/diag.rs` (`render_report`, `did_you_mean`, `dedupe`); parse-error trimming `gembarq-syntax/src/report.rs`; name suggestions `lower.rs::suggest_names` (add a message prefix and its candidates there); strict checks `lint.rs`; explain pages `crates/gembarq-sema/explain/*.md`, one per `DiagnosticCode` (a test fails if one is missing or its example does not show the code). A new code needs: the enum entry and `ALL`, a page, and snapshot updates. The helper is `studio-ide/src/model/helper.ts` (prompt, `runHelper` loop, patching) and `ui/HelperDialog.svelte`; its language sheet is also in `gembarq-c/src/corpus_cmd.rs` (a Vitest keeps them equal; change both). To try it for real: `ollama serve` and `ollama pull qwen2.5-coder:3b` (or any model; set it in the dialog), then **Ask the helper…** on an event. Fine-tuning: `gembarq-c corpus --out corpus.jsonl examples/ <your apps>` gives `messages` records ready for chat fine-tuning; measure on the `eval` split with the compiler as the judge.
- **InputFlow (A-31, PR-18):** guided input lives in `runtime-core/src/behaviors/input-flow.ts` (`InputFlowController`, the rules) and `engine.ts` (`makeWidgetAccess`: availability, completeness, clearing, focus requests); the renderer reads `runtime.inputFlowStep(id)` and calls `inputFlowInput` / `inputFlowConfirm` / `inputFlowBackspace` / `inputFlowReopen`. Compile-time checks are in `gembarq-sema/src/input_flow.rs`. In DSL strings write pattern braces doubled (`"[0-9]{{8}}"`) and backslashes doubled (`"\\d"`). The demo is `examples/guided_entry.gembarq` (`/?example=guided_entry` in Studio).
- **Official diagrams (A-37, PR-24):** content is `gembarq-edit/src/diagram.rs` (`diagram_in`, `official_event_flow`, `official_steps` / `official_when` / `official_match`, wording in `question`, `arm_question`, `clause`); drawing is `studio-ide/src/model/diagram-layout.ts` (`officialPorts` gives each box fixed ports and column/row hints, `officialNodeSize`, `officialShapePath`, `diagramSvg` black on white) and the `.dg-svg.official` CSS. A Vitest checks on all three examples that no "No" branch goes left except back to a loop.
- **App logging (A-38, PR-25):** Station config and line format are `gembarq-host/src/logging.rs` (add a category to `CATEGORIES` and `runtime-core/src/logger.ts` `LOG_CATEGORIES` together; `webview_levels` leaves out `host`); the plugin is built in `station-tauri/src-tauri/src/lib.rs::log_plugin`, and the IPC `log` command in `commands.rs` turns fields into an `AppEntry`. The runtime writes lines from `engine.ts` (search `logger.log`); keep automatic lines out of `TraceLog` so golden traces do not move. Studio's tab is `ui/LogViewer.svelte`, fed by `preview/session.ts` `onLog` through the frame's `log` message.
- **Where we are:** U1–U5 are on `origin/main`, and follow-ups PR-18 (#12), PR-19 – PR-22 (#13, `d165200`) and PR-23 – PR-24 (#14, `56cd647`) are merged. PR-25 (A-38, app logging) is on `branch/vigilant-edison-jwug2t`, not yet in a GitHub PR. Open a GitHub PR per item so each one gets a review.
- **What is next:** the RFC plan (§13) ends at U5. Candidates: "Live API (dev)" mode (A-26), publishing from browser dev mode, the station-PC manual checklist from PR-12, and the open questions in §8. Deferred from PR-16: "Live API (dev)" mode (A-26). Preview code: `studio-ide/src/preview/session.ts` (runtime + `MockHost` + commands), `preview/frame.ts` (channel), `ui/PreviewPane.svelte`; the iframe page is `apps/studio-tauri/preview.html` + `src/preview.ts`. Publish: `apps/studio-tauri/src-tauri/src/publish.rs`.
- **Studio layout (PR-17):** panel state lives in `studio-ide/src/ui/layout.ts` (`localStorage` key `gembarq.studio.layout.v1`); picker wording lives in `model/catalog.ts` and is UI only. Tests that mount the shell need the `localStorage` stub on Node 25+.
- **Gotcha (PR-16):** start the runtime before mounting `GembarqApp` (it reads the entered station on mount). A leftover `vite preview` on port 1430 makes Playwright reuse a stale `dist/`; stop it before running the suite. Set `PR_SCREENSHOTS=<dir>` to write the PR screenshots from `e2e/preview.spec.ts` (2x).
- **External confirmations to track before later PRs (non-blocking for U1–U2):**
  - Ops (before PR-08): scanner models and prefix configuration feasibility (D-09).
  - CECI team (before PR-10): confirm JCS canonicalization, `key_id` format, base64url signature encoding, and ML-DSA context string against golden vectors (D-18).
  - IT (before PR-12): WebView2 provisioning on Windows 10 LTSC / air-gapped lines (D-12); Linux distro inventory (D-13).
- **Gotchas:**
  - This repo uses SHA-256 object IDs. `actions/checkout` does not support them, so CI clones manually; do not reintroduce `actions/checkout`.
  - `apps/station-tauri/src-tauri/build.rs` writes a placeholder `../dist/index.html` when the frontend is not built, so `cargo test --workspace` works without Node. `pnpm tauri build` overwrites it.
  - Linux builds of the workspace need `libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libasound2-dev`.
  - Studio needs the web WASM build: run `node scripts/build-wasm.mjs` before `pnpm --filter @gembarq/studio-app dev` or `build`. Engine-backed Vitest tests skip without `target/wasm-pkg` unless `REQUIRE_WASM=1`.
  - Browser dev mode: `http://localhost:1430/?example=mes_station_rest` opens a reference app in memory (`?example=new_app` opens a one-station template); `window.__gembarqStudio` exposes the `StudioApi` (browser mode only).
  - Playwright golden file: `UPDATE_GOLDEN=1 pnpm --filter @gembarq/studio-app e2e` rewrites `apps/studio-tauri/e2e/golden/scan_station.gembarq`; review the diff before committing it.
  - Local toolchain now has Rust `1.97.0` (`x86_64-pc-windows-msvc` + `wasm32-unknown-unknown`), Node `v26.8.1`, and `pnpm@10.12.4` installed globally.
- **Commands cheat-sheet:**
  ```text
  cargo fmt --all -- --check
  cargo clippy --workspace --all-targets -- -D warnings
  cargo test --workspace
  cargo check -p gembarq-wasm --target wasm32-unknown-unknown
  cargo run -p gembarq-c -- parse --dump-cst examples/mes_station_rest.gembarq
  cargo run -p gembarq-c -- fmt --check examples/mes_station_rest.gembarq examples/tool_batch_processor.gembarq
  cargo run -p gembarq-c -- check --deny-warnings examples/mes_station_rest.gembarq examples/tool_batch_processor.gembarq
  node scripts/check-example-digests.mjs
  pnpm --filter @gembarq/station-app tauri build
  node scripts/bundle-size-report.mjs target/release/bundle
  node scripts/codegen-ir.mjs
  node scripts/build-wasm.mjs
  cargo build -p gembarq-wasm --target wasm32-unknown-unknown --release
  wasm-bindgen --target nodejs --out-dir target/wasm-pkg target/wasm32-unknown-unknown/release/gembarq_wasm.wasm
  node scripts/check-wasm-size.mjs
  $env:REQUIRE_WASM="1"; pnpm --filter @gembarq/ir-types test
  pnpm -r typecheck
  pnpm -r lint
  pnpm -r test
  pnpm --filter @gembarq/studio-app dev
  pnpm --filter @gembarq/studio-app e2e
  pnpm --filter @gembarq/studio-app tauri dev
  ```

---

## 8. Open Questions & Parking Lot

| # | Question | Raised in | Owner | Status |
|---|---|---|---|---|
| Q-1 | `run <label>(args)` sub-routines for v1.1 (see D-29) | RFC §12 | | Open |
| Q-2 | Persist selected globals across package reloads (post-v1) | RFC §9.9 | | Open |
| Q-3 | Station guard narrowing (`station ShopFloor requires global.operator_id is Some(op)`) | RFC review | | Open |
| Q-4 | `gembarq.toml` project file for lint levels (e.g. escalate W4005) | RFC §12 D-08 | | Open |
