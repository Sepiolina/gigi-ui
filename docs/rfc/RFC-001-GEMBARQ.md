# RFC-001 — `gembarq`: Gembarq Studio, `gembarq-c` and Gembarq Instancer

| Field | Value |
|---|---|
| Status | **Approved — §12 decisions pinned to recommended defaults (2026-12-16)** |
| Created | 2026-12-16 |
| Scope | Architecture, language, runtime, host, packaging and delivery plan for `gembarq` v1 |
| Supersedes | — |
| Renamed | 2026-12-20: `gigi-ui` → Gembarq (A-30). The `GIGI` named below is the separate backend runtime. |
| Related (future) | `GIGI` backend runtime, `CECI` Zero-Trust control plane |

> **Repository state at time of writing:** greenfield. `d:\GitHub\forth-ems\gigi-ui` is an empty Git repo (`main`, no commits).
> Local toolchain detected: Rust 1.97.0 / Cargo 1.97.0, Node v26.8.1, npm 11.19.0, Git 2.55. **pnpm is not installed** (see D-23).

---

## Table of Contents

1. [Summary & Goals](#1-summary--goals)
2. [Non-Goals & Constraints](#2-non-goals--constraints)
3. [System Architecture & the Three Seams](#3-system-architecture--the-three-seams)
4. [Monorepo Layout & Toolchain](#4-monorepo-layout--toolchain)
5. [The `.gembarq` Language: Lexical Structure & EBNF](#5-the-gembarq-language-lexical-structure--ebnf)
6. [Type System, Static Semantics & Isolation Checks](#6-type-system-static-semantics--isolation-checks)
7. [Compiler Pipeline: CST → AST → HIR → IR](#7-compiler-pipeline-cst--ast--hir--ir)
8. [Gembarq Studio & Visual ↔ Text Bi-Directional Sync](#8-gembarq-studio--visual--text-bi-directional-sync)
9. [Event Sheet Runtime Semantics](#9-event-sheet-runtime-semantics)
10. [Instancer Host: Tauri v2 IPC, Behaviors & Plugins](#10-instancer-host-tauri-v2-ipc-behaviors--plugins)
11. [`.gembarq.pkg` Envelope, Trust & Package Sources](#11-gembarqpkg-envelope-trust--package-sources)
12. [Decisions Needed](#12-decisions-needed)
13. [Incremental PR Breakdown (Milestones U1–U5)](#13-incremental-pr-breakdown-milestones-u1u5)
- [Appendix A — Reference App 1: `mes_station_rest.gembarq`](#appendix-a--reference-app-1-mes_station_restgembarq)
- [Appendix B — Reference App 2: `tool_batch_processor.gembarq`](#appendix-b--reference-app-2-tool_batch_processorgembarq)
- [Appendix C — Glossary](#appendix-c--glossary)

---

## 1. Summary & Goals

`gembarq` is three products sharing one language and one runtime:

| Product | What it is | Tech |
|---|---|---|
| **Gembarq Studio** | Construct-3-style visual IDE: Layout Canvas, Behaviors & Data Inspector, Event Sheet editor, synced text view, Live Preview with a REST Mock Simulator. | Svelte 5 + TS, compiler via WASM, desktop shell via Tauri v2 |
| **`gembarq-c`** | Lossless parser, formatter, type checker, isolation verifier, IR lowerer, packager/signer for the `.gembarq` DSL. | Rust (CLI + library + WASM) |
| **Gembarq Instancer** | Thin desktop client installed once on each client PC: it loads a verified `.gembarq.pkg`, runs an instance of the app by interpreting its IR, and talks to REST APIs via the Rust host. Called Gembarq Station before A-46; "station" now means only a screen of an app. | Tauri v2 (Rust) + Svelte 5 renderer |

### 1.1 Goals (v1)

- **G1 — Replace Tkinter/PySide6 tools:** forms, tables, dashboards, file upload/download, USB-wedge scanning and hotkeys for REST-driven MES and engineering tools across ~770 workstations.
- **G2 — Deterministic, safe-by-construction apps:** typed DSL; compile-time `local`/`global` isolation, `writable_by` guards, enum/Result exhaustiveness; per-trigger concurrency policies that stop double submits by default.
- **G3 — Strict station teardown:** leaving a station cancels everything it started (timers, requests, streams, watchers, listeners) and destroys its `local` state. No exceptions, no leaks.
- **G4 — Git-native authoring:** text DSL is the **single source of truth**; the visual IDE edits text losslessly (comments and formatting are kept).
- **G5 — Standalone today, CECI/GIGI tomorrow:** three seams (`PackageSource`, `TrustVerifier`, `ApiTransport`) plus a signed, algorithm-agile package envelope (`gembarq-pkg-v1`) from day one, so later adoption needs **no app changes**.
- **G6 — Small and boring to deploy:** around 10–15 MB installer (excluding the WebView2 runtime, see D-12), no Python/Qt/Electron, Windows 10/11 and Linux.

### 1.2 Success Criteria for v1

1. Both reference apps (Appendices A and B) compile, are signed with a dev key, and run on Gembarq Instancer on Windows and Linux against a local mock REST server.
2. The conformance suite shows: double-scan dropped under `drop_if_busy`; all station-local timers, requests and listeners are cancelled on `station.exit`; stale responses after exit are never applied.
3. Round-trip guarantee: for every fixture, `print(parse(text)) == text` byte-for-byte, and a Studio edit changes only the text of the edited node.

---

## 2. Non-Goals & Constraints

| Non-goal (v1) | Rationale / extension path |
|---|---|
| PLC, Modbus, RS-232 serial, ZPL/label printers | Out of scope. The behavior plugin architecture (§10.9) lets someone add them later as separate plugins without changing the core. |
| OS-level keyboard hooks / global hotkeys outside the app window | Not needed for wedge scanners or F-keys while the Instancer has focus (D-10). |
| Remote package hub, CECI mTLS, CA-backed signatures | Deferred to CECI. The seams and envelope are shaped for them now. |
| Arbitrary user JavaScript inside apps | Packages hold **IR, not code**. This keeps the attack surface and the review effort bounded. |
| Multi-window apps, offline data sync, local databases | Not needed by current workflows. Revisit after v1. |
| Running Studio in the browser as the production authoring tool | Studio runs in a browser for dev and CI only. The supported shell is Tauri (D-01). |

**Hard constraints carried from the brief:** Tauri v2 host; Rust compiler crate usable from CLI, Tauri and WASM; Svelte 5 + TS frontends; strict two-tier data isolation; Construct-3-style event sheets with explicit concurrency policies; REST-first behaviors only.

---

## 3. System Architecture & the Three Seams

```mermaid
flowchart LR
  subgraph Authoring["Authoring (developer PC)"]
    Studio["Gembarq Studio (Svelte 5)"]
    Engine["gembarq-wasm (parser, checker, edit engine)"]
    CLI["gembarq-c CLI"]
    Studio <--> Engine
  end

  subgraph Artifacts
    Src[".gembarq source (Git)"]
    Pkg[".gembarq.pkg (signed envelope + IR payload)"]
  end

  subgraph Instancer["Gembarq Instancer (factory PC)"]
    subgraph Rust["Tauri v2 Rust host"]
      PS["PackageSource seam"]
      TV["TrustVerifier seam"]
      AT["ApiTransport seam"]
      Host["gembarq-host: http, files, watch, audio, scope registry"]
    end
    subgraph Web["WebView (WebView2 / WebKitGTK)"]
      RC["runtime-core (event sheet interpreter)"]
      RS["runtime-svelte (widgets, themes)"]
    end
    PS --> TV --> RC
    RC <-->|"IPC commands + Channels"| Host
    Host --> AT
  end

  Studio --> Src
  CLI --> Src
  CLI --> Pkg
  Pkg --> PS
  AT -->|"HTTP/REST today, mTLS/JWT later"| APIs["Internal REST APIs / future GIGI"]
```

### 3.1 Key architectural choices

1. **IR interpretation, not code generation.** `gembarq-c` lowers `.gembarq` to a versioned JSON IR. The TS `runtime-core` interprets that IR. Why: no `eval` (strict CSP), a package carries no executable code, Studio preview and Gembarq Instancer run the exact same interpreter, and the IR is easy to sign and diff.
2. **Rust host owns every side effect.** HTTP, files, dialogs, folder watching and audio all go through IPC to `gembarq-host`. The webview cannot reach the network (CSP `connect-src` is limited to IPC and the app's own files). It also cannot reach any API the package did not declare (§10.4).
3. **Framework-agnostic runtime core.** The scheduler, the concurrency policies and the lifecycle live in `packages/runtime-core` (plain TS). It can be tested in Node with a fake clock and a fake host. Svelte is only the renderer.
4. **One grammar implementation.** Parsing, formatting, highlighting (semantic tokens), diagnostics and visual edits all come from the same Rust crate, compiled to WASM for Studio.

### 3.2 The three zero-rewrite seams

| Seam | Lives in | v1 implementations | Future (CECI/GIGI) | App impact |
|---|---|---|---|---|
| `PackageSource` | `crates/gembarq-host` | `LocalFile`, `LanFolder` (with polling), `StaticHttp`, `StudioLivePreview` | `CeciHub` (`GET /api/v1/stations/{id}/bundle` + SSE push) | none |
| `TrustVerifier` | `crates/gembarq-pkg` | `DevUnsigned` (persistent warning pill), `DevKeyEd25519` (local trust store) | `CaBacked` (chain + revocation + threshold, ML-DSA-65) | none |
| `ApiTransport` | `crates/gembarq-host` | `DirectHttp` (static headers, API key, Bearer from host profile) | `CeciMtls` (client certs, short-lived JWT minting) | none: apps use `auth = profile("name")`, never raw secrets (D-17) |

Trait sketches (normative shape, details may change in PR review):

```rust
#[async_trait]
pub trait PackageSource: Send + Sync {
    fn describe(&self) -> SourceInfo;                                  // shown in Instancer "About" + logs
    async fn fetch(&self, station: &StationId) -> Result<RawPackage, SourceError>;
    /// Optional push/poll channel announcing a newer package (LAN folder polling today, CECI SSE later).
    fn updates(&self, station: &StationId) -> Option<BoxStream<'static, UpdateNotice>>;
}

pub trait TrustVerifier: Send + Sync {
    fn verify(&self, pkg: &RawPackage) -> Result<VerifiedPackage, TrustError>;
    fn level(&self) -> TrustLevel;                                     // DevUnsigned | DevKey | Production
}

#[async_trait]
pub trait ApiTransport: Send + Sync {
    fn describe(&self) -> String;                                      // shown in Instancer "About" + logs
    /// Response head plus a streaming body (`TransportResponse.body: BoxStream<Result<Bytes, _>>`).
    /// Downloads, size caps and SSE all read that body, so there is no separate `open_stream` (A-6).
    async fn send(&self, req: PreparedRequest, cancel: CancellationToken)
        -> Result<TransportResponse, TransportError>;
}
```

---

## 4. Monorepo Layout & Toolchain

### 4.1 Layout

```text
gembarq/
├─ Cargo.toml                      # [workspace] members = crates/*, apps/*/src-tauri
├─ rust-toolchain.toml             # pinned stable (1.97), components: rustfmt, clippy; target wasm32-unknown-unknown
├─ package.json                    # root scripts only; "packageManager": "pnpm@<pinned>"
├─ pnpm-workspace.yaml             # packages/*, apps/*
├─ .nvmrc / .node-version          # Node LTS pin (D-23)
├─ deny.toml                       # cargo-deny: licenses + advisories
├─ .github/workflows/ci.yml        # matrix: ubuntu-22.04, windows-2022
│
├─ crates/
│  ├─ gembarq-syntax/               # lexer, rowan-based lossless CST, resilient parser, typed AST views, formatter
│  ├─ gembarq-sema/                 # name resolution, scopes, isolation, writable_by, types, exhaustiveness, lints → HIR
│  ├─ gembarq-ir/                   # serde IR structs (+ JSON Schema via schemars), HIR → IR lowering, ir_version
│  ├─ gembarq-behaviors/            # behavior & widget descriptors (JSON) embedded for the compiler; single source of truth
│  ├─ gembarq-edit/                 # Studio edit-command engine: semantic commands → minimal text edits on the CST
│  ├─ gembarq-pkg/                  # envelope, JCS canonicalization, blake3, Ed25519 (+alg registry), TrustVerifier impls
│  ├─ gembarq-host/                 # Tauri-agnostic host services: ApiTransport, HttpClient engine, file handles,
│  │                               #   watcher, audio, scope registry, PackageSource impls, instancer.toml config
│  ├─ gembarq-c/                    # CLI binary: check | fmt | build | pack | sign | verify | keygen | inspect
│  └─ gembarq-wasm/                 # wasm-bindgen facade over syntax/sema/ir/edit for Studio (runs in a Web Worker)
│
├─ packages/
│  ├─ ir-types/                    # @gembarq/ir-types — TS types + JSON Schema generated from gembarq-ir (CI drift check)
│  ├─ host-bridge/                 # @gembarq/host-bridge — HostBridge interface + TauriHost, MockHost, FakeHost (tests)
│  ├─ runtime-core/                # @gembarq/runtime-core — stores, expression evaluator, event-sheet interpreter,
│  │                               #   scheduler/policies, scopes & AbortController teardown, TS behavior registry
│  ├─ runtime-svelte/              # @gembarq/runtime-svelte — Svelte 5 widgets, layout grid, themes, bindings
│  ├─ mock-sim/                    # @gembarq/mock-sim — REST Mock Simulator engine (scenarios, latency, faults)
│  └─ studio-ide/                  # @gembarq/studio-ide — the Studio Svelte 5 app (canvas, inspector, sheets, text, preview)
│
├─ apps/
│  ├─ instancer-tauri/               # Gembarq Instancer: src-tauri (Rust, thin commands over gembarq-host) + tiny Svelte entry
│  └─ studio-tauri/                # Gembarq Studio desktop shell: src-tauri + mounts @gembarq/studio-ide
│
├─ examples/
│  ├─ mes_station_rest.gembarq      # Reference App 1 (+ .mocks.json scenarios)
│  ├─ tool_batch_processor.gembarq  # Reference App 2 (+ .mocks.json scenarios)
│  └─ mock-server/                 # tiny Rust (axum) mock REST server used by host + e2e tests
│
├─ tests/
│  ├─ fixtures/{parse,fmt,sema,ir}/  # golden corpus shared by Rust snapshot tests (insta)
│  └─ conformance/                   # runtime trace scenarios (IR + scripted triggers + expected trace), run by TS
│
└─ docs/rfc/{RFC-001-GEMBARQ.md, PROGRESS.md}
```

### 4.2 Dependency rules (enforced in review and by `cargo deny`/lint)

```mermaid
flowchart TD
  syntax["gembarq-syntax"] --> sema["gembarq-sema"]
  behaviors["gembarq-behaviors"] --> sema
  sema --> ir["gembarq-ir"]
  syntax --> edit["gembarq-edit"]
  sema --> edit
  ir --> c["gembarq-c (CLI)"]
  edit --> c
  pkg["gembarq-pkg"] --> c
  edit --> wasm["gembarq-wasm"]
  ir --> wasm
  pkg --> host["gembarq-host"]
  host --> station["apps/instancer-tauri"]
  irt["@gembarq/ir-types"] --> rc["@gembarq/runtime-core"]
  hb["@gembarq/host-bridge"] --> rc
  rc --> rsv["@gembarq/runtime-svelte"]
  rsv --> ide["@gembarq/studio-ide"]
  ms["@gembarq/mock-sim"] --> ide
```

- The compiler crates (`syntax`, `sema`, `ir`, `edit`) have **no** I/O, Tokio or Tauri dependencies, so they compile cleanly to `wasm32-unknown-unknown`.
- `gembarq-host` depends on Tokio/reqwest but **not** on Tauri. `src-tauri` crates are thin `#[tauri::command]` adapters. As a result almost all host logic is tested with plain `cargo test`.
- `runtime-core` has no DOM or Svelte dependency, so it is tested in Node with Vitest.
- The file access of `apps/studio-tauri` (open, conflict-checked save, external-change watcher) is a few hundred lines in `src-tauri/src/files.rs` (A-18). From `gembarq-host` it uses real requests for Live mode (A-52) and `watch_folder` (§10.6).
- `gembarq-c` depends on `gembarq-edit` only to write the edit contract's JSON Schema (`gembarq-c schema --edit-out`), from which `@gembarq/ir-types/edit` is generated (A-16).

### 4.3 Toolchain & libraries (proposed)

| Area | Choice | Notes |
|---|---|---|
| Rust | 1.97 stable, edition 2024, MSRV = pinned toolchain | `rust-toolchain.toml` |
| CST | `rowan` (red/green trees) | Same model as rust-analyzer; lossless, cheap incremental re-parse |
| Snapshots / property tests | `insta`, `proptest` | Golden diagnostics, fmt idempotence, round-trip |
| IR schema | `serde` + `schemars` → JSON Schema → `json-schema-to-typescript` | D-25 |
| Crypto | `ed25519-dalek` (pure Ed25519, RFC 8032), `blake3`; JCS canonicalization (`serde_jcs` or a small in-house implementation) | D-18 |
| HTTP | `reqwest` + `rustls` (aws-lc-rs provider) + `rustls-platform-verifier` (OS trust store) | D-14, D-15; provider per A-8 |
| SSE | small in-house parser over the `reqwest` byte stream (Last-Event-ID, retry) | Avoids an extra dependency |
| Watch | `notify` + polling fallback | D-20 |
| Audio | `rodio` (Rust side) | D-11 |
| Tauri | v2 + `tauri-plugin-dialog` (used from Rust only), `tauri-plugin-single-instance`, `tauri-plugin-log` | No `fs`, `http` or `shell` plugins exposed to the webview |
| Frontend | Svelte 5 (runes), TypeScript strict, Vite, Vitest, `@testing-library/svelte`, Playwright (Studio e2e) | |
| Text editor in Studio | CodeMirror 6, highlighting from WASM semantic tokens (no second grammar) | |
| Package manager | pnpm (pinned via `packageManager`) | D-23 |


---

## 5. The `.gembarq` Language: Lexical Structure & EBNF

### 5.1 Design principles

1. **Explicit data scope in syntax.** State is always written `global.x` or `local.x`, never as a bare name. Isolation is therefore checkable from syntax plus name resolution alone, and a reviewer can spot it in a diff.
2. **One file = one app** in v1 (D-04). It is declarative at the top level (types, config, globals, APIs, stations), with ordered, imperative event sheets inside.
3. **Construct-3 mapping is 1:1.** `on <trigger> [when <conditions>]` is a top-level event row. `when` blocks are sub-events, `else` is an else-row, and statements are actions. The visual Event Sheet is a projection of this text, not a separate model.
4. **Total, side-effect-free expressions.** Expressions never perform I/O. Only actions can `await`. Indexing returns `T?`. No user-defined functions or lambdas in v1.
5. **Diff-friendly by construction.** One statement or widget per line, no column alignment, stable canonical formatting, no generated IDs in the text.

A short example (the full apps are in Appendices A and B):

```gembarq
station ShopFloor {
  local {
    phase: Phase = Phase.Idle
    items: List<WorkItem> = []
  }

  behaviors {
    KeyInput scanner { wedge: { suffix: Key.Enter, min_length: 6, max_gap: 40ms } }
    Timer refresh { every: config.refresh_every, autostart: true, immediate: true }
  }

  events {
    on refresh.tick drop_if_busy {
      match await Mes.items(global.line_id ?? "", 50) {
        Ok(list) => set local.items = list
        Err(_) => set local.phase = Phase.Fail
      }
    }
  }
}
```

### 5.2 Lexical structure

```ebnf
(* Notation: juxtaposition = sequence; "|" alternative; [ x ] optional; { x } zero or more;
   ( ) grouping; "x" terminal; UPPER_CASE = token produced by the lexer. *)

IDENT     = ( LETTER | "_" ) , { LETTER | DIGIT | "_" } ;       (* ASCII; must not be a reserved keyword *)
INT       = DIGIT , { DIGIT | "_" } | "0x" , HEXDIGIT , { HEXDIGIT | "_" } ;
FLOAT     = DIGIT , { DIGIT } , "." , DIGIT , { DIGIT } , [ ( "e" | "E" ) , [ "+" | "-" ] , DIGIT , { DIGIT } ] ;
DURATION  = DUR_PART , { DUR_PART } ;                             (* 250ms, 5s, 1m30s, 2h *)
DUR_PART  = DIGIT , { DIGIT } , ( "ms" | "s" | "m" | "h" ) ;
STRING    = '"' , { STR_CHAR | ESCAPE | "{{" | "}}" | INTERP } , '"' ;   (* UTF-8 content, e.g. Thai text *)
INTERP    = "{" , Expr , "}" ;                                    (* "Hello {global.operator_name}" *)
ESCAPE    = "\" , ( "n" | "t" | "r" | '"' | "\" | "u{" , HEXDIGIT , { HEXDIGIT } , "}" ) ;
COMMENT   = "//" , { ANY - LF } | "/*" , { ANY } , "*/" ;         (* trivia, preserved in the CST *)
DOC       = "///" , { ANY - LF } ;                                (* doc comment, attached to the next item *)
WS        = " " | TAB | CR | LF ;                                 (* trivia, preserved in the CST *)
```

**Reserved keywords:** `app version start type enum config global local api behaviors events station layout title on as when else is set reset let goto wait stop for in match if then and or not await true false none change writable_by drop_if_busy cancel_previous queue`.

**Contextual keywords** (identifiers everywhere except in the listed position): `GET POST PUT PATCH DELETE SSE` (endpoint head), `json multipart form` (body mode), `path query header body part` (param kind), `drop_newest drop_oldest` (queue overflow), `@app` (in `writable_by` only).

**Soft/member positions (Amendment A-1):** In member access after `.` (e.g. `banner_reset.start()`, `banner_reset.stop()`), widget IDs after `#` (e.g. `DataTable#queue`), trigger path heads (`app.*`, `station.*`), and named label positions before `:` or `=` (e.g. `Column(title: ...)`, `Panel(title: ...)`), reserved keywords are also accepted as names.

### 5.3 Statement termination (newline rule)

Newlines are **trivia** in the CST. The parser applies one rule:

- A `Terminator` is satisfied by `;`, by **a line break before the next token**, or by a following `}`.
- A binary or postfix operator (`.`, `(`, `[`, `+`, `??`, `and`, …) must be on the **same line** as its left operand, unless it is inside `(...)`, `[...]` or a record literal `{...}`. Inside those, line breaks are free.

This keeps one-statement-per-line text readable without semicolons. It also removes the `set x = a` / `-b` ambiguity, and keeps the CST lossless because no newline tokens are synthesized.

### 5.4 Grammar (normative)

```ebnf
File            = AppHeader , { Item } , EOF ;

AppHeader       = "app" , STRING , "version" , STRING , "start" , IDENT , [ MetaBlock ] ;
MetaBlock       = "{" , { IDENT , "=" , Literal , Terminator } , "}" ;   (* lang = 1, theme = "industrial-dark", language = "en", color = "#0f4c81", corners = "round" *)

Item            = EnumDecl | TypeDecl | ConfigBlock | GlobalBlock | ApiDecl
                | BehaviorsBlock | EventsBlock | StationDecl              (* top-level behaviors/events = app scope *)
                | LanguageBlock ;

(* ---------- Translations (A-68, §6.10) ---------- *)
LanguageBlock   = "language" , IDENT , "{" , { STRING , "=" , STRING , Terminator } , "}" ;   (* language th { "Save" = "…" } *)

(* ---------- Types ---------- *)
EnumDecl        = "enum" , IDENT , "{" , Variant , { "," , Variant } , [ "," ] , "}" ;
Variant         = IDENT , [ "=" , STRING ] ;                               (* optional JSON wire value: Passed = "PASSED" *)
TypeDecl        = "type" , IDENT , "=" , TypeExpr ;
TypeExpr        = ( TypeRef | RecordType ) , [ "?" ] ;
TypeRef         = Path , [ "<" , TypeExpr , { "," , TypeExpr } , ">" ] ;
RecordType      = "{" , [ FieldType , { "," , FieldType } , [ "," ] ] , "}" ;
FieldType       = IDENT , [ "as" , STRING ] , ":" , TypeExpr ;               (* updated_at as "updatedAt": Timestamp *)

(* ---------- Config & state ---------- *)
ConfigBlock     = "config" , "{" , { IDENT , ":" , TypeExpr , [ "=" , Literal ] , Terminator } , "}" ;
GlobalBlock     = "global" , "{" , { StateField } , "}" ;
LocalBlock      = "local" , "{" , { StateField } , "}" ;
StateField      = IDENT , ":" , TypeExpr , "=" , Expr , [ WritableBy ] , Terminator ;
WritableBy      = "writable_by" , "[" , ScopeRef , { "," , ScopeRef } , [ "," ] , "]" ;
ScopeRef        = IDENT | "@app" ;

(* ---------- APIs (HttpClient) ---------- *)
ApiDecl         = "api" , IDENT , "{" , { ApiSetting } , { Endpoint } , "}" ;
ApiSetting      = IDENT , "=" , Expr , Terminator ;
                  (* base_url | auth | timeout | retry | headers | max_response | json_case | idempotent | omit_none *)
Endpoint        = HttpMethod , IDENT , "(" , [ Param , { "," , Param } , [ "," ] ] , ")" ,
                  STRING , [ BodyMode ] , "->" , TypeExpr , [ "{" , { ApiSetting } , "}" ] , Terminator ;
HttpMethod      = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "SSE" ;
BodyMode        = "json" | "multipart" | "form" ;
Param           = [ ParamKind ] , IDENT , [ "as" , STRING ] , ":" , TypeExpr ;  (* as "…" = the server's name (A-64) *)
ParamKind       = "path" | "query" | "header" | "body" | "part" ;

(* ---------- Behaviors ---------- *)
BehaviorsBlock  = "behaviors" , "{" , { BehaviorInst } , "}" ;
BehaviorInst    = IDENT , IDENT , [ RecordLit ] , Terminator ;           (* <Kind> <name> { props } *)

(* ---------- Stations ---------- *)
StationDecl     = "station" , IDENT , "{" , { StationItem } , "}" ;
StationItem     = "title" , "=" , Expr , Terminator
                | LocalBlock | LayoutBlock | BehaviorsBlock | EventsBlock ;
LayoutBlock     = "layout" , "{" , { Widget } , "}" ;
Widget          = IDENT , [ "#" , IDENT ] , [ "(" , [ Arg , { "," , Arg } , [ "," ] ] , ")" ] ,
                  [ "{" , { Widget } , "}" ] , Terminator ;
Arg             = IDENT , ":" , Expr ;

(* ---------- Event sheets ---------- *)
EventsBlock     = "events" , "{" , { Event } , "}" ;
Event           = "on" , Trigger , [ "as" , IDENT ] , [ Policy ] , [ "when" , CondList ] , Block ;
Trigger         = Path , [ "(" , [ IDENT , { "," , IDENT } ] , ")" ]          (* scanner.scan(code), station.enter *)
                | "change" , Place , [ "(" , IDENT , [ "," , IDENT ] , ")" ] ; (* change local.phase(old, new) *)
Policy          = ( "drop_if_busy" | "cancel_previous" | "queue" ) , [ "(" , PolicyArg , { "," , PolicyArg } , ")" ] ;
PolicyArg       = IDENT , ":" , Expr | INT | "drop_newest" | "drop_oldest" ;
                  (* queue(16, drop_oldest)   drop_if_busy(feedback: Cue.Warn) *)
Block           = "{" , { Stmt } , "}" ;
Stmt            = SubEvent | Action ;
SubEvent        = "when" , CondList , Block , { "else" , "when" , CondList , Block } , [ "else" , Block ] ;
CondList        = Condition , { "," , Condition } ;                         (* "," = AND; use "or" inside Expr *)
Condition       = ExprNoRecord , [ "is" , Pattern ] ;                       (* global.op is Some(op) — binds op *)

Action          = ( SetAction | ResetAction | LetAction | GotoAction | WaitAction | StopAction
                  | ForAction | MatchStmt | Expr ) , Terminator ;           (* Expr = behavior/action call *)
SetAction       = "set" , Place , ( "=" | "+=" | "-=" ) , Expr ;
ResetAction     = "reset" , Place ;                                         (* back to declared initializer *)
LetAction       = "let" , IDENT , [ ":" , TypeExpr ] , "=" , Expr ;
GotoAction      = "goto" , IDENT ;                                          (* terminal; no arguments by design *)
WaitAction      = "wait" , Expr ;                                           (* Duration; cancellable *)
StopAction      = "stop" ;                                                  (* end this run *)
ForAction       = "for" , IDENT , "in" , ExprNoRecord , Block ;
MatchStmt       = "match" , ExprNoRecord , "{" , { Pattern , "=>" , ( Block | Action ) , [ "," ] } , "}" ;
Place           = ( "global" | "local" ) , "." , IDENT , { "." , IDENT } ;

(* ---------- Patterns ---------- *)
Pattern         = PatAtom , { "|" , PatAtom } ;
PatAtom         = "_" | Literal | INT , ".." , [ "=" ] , INT
                | Path , [ "(" , Pattern , { "," , Pattern } , ")" ]        (* Phase.Idle, Ok(x), Err(Status(409, _)) *)
                | IDENT ;                                                   (* binding, unless it names a variant *)

(* ---------- Expressions (lowest → highest precedence) ---------- *)
Expr            = IfExpr | MatchExpr | OrExpr ;
IfExpr          = "if" , Expr , "then" , Expr , "else" , Expr ;
MatchExpr       = "match" , ExprNoRecord , "{" , Pattern , "=>" , Expr , { "," , Pattern , "=>" , Expr } , [ "," ] , "}" ;
OrExpr          = AndExpr , { "or" , AndExpr } ;
AndExpr         = NotExpr , { "and" , NotExpr } ;
NotExpr         = "not" , NotExpr | CmpExpr ;
CmpExpr         = Coalesce , [ ( "==" | "!=" | "<" | "<=" | ">" | ">=" ) , Coalesce ] ;   (* non-associative *)
Coalesce        = AddExpr , { "??" , AddExpr } ;                                         (* right-associative *)
AddExpr         = MulExpr , { ( "+" | "-" ) , MulExpr } ;
MulExpr         = Unary , { ( "*" | "/" | "%" ) , Unary } ;
Unary           = ( "-" | "await" ) , Unary | Postfix ;
Postfix         = Primary , { "." , IDENT | "(" , [ Expr , { "," , Expr } , [ "," ] ] , ")" | "[" , Expr , "]" } ;
Primary         = Literal | IDENT | "global" | "local" | "config" | "(" , Expr , ")" | ListLit | RecordLit ;
ListLit         = "[" , [ Expr , { "," , Expr } , [ "," ] ] , "]" ;
RecordLit       = "{" , [ RecordEntry , { "," , RecordEntry } , [ "," ] ] , "}" ;
RecordEntry     = ( IDENT | STRING ) , ":" , Expr ;                          (* STRING keys → Map<T> literal *)
Literal         = INT | FLOAT | DURATION | STRING | "true" | "false" | "none" ;
Path            = IDENT , { "." , IDENT } ;
ExprNoRecord    = Expr ;  (* same as Expr, but a RecordLit is not allowed at top level (as in Rust),
                             so that "when x {" and "match x {" are unambiguous *)
Terminator      = ";" | (* line break before next token *) | (* lookahead "}" *) ;
```

> [!NOTE]
> The EBNF is the **specification**. The implementation is a hand-written, error-resilient recursive-descent parser that produces a `rowan` CST. Typed AST accessors are generated from an `ungrammar` file kept in sync with this EBNF (see §7). Grammar conformance is enforced by the `tests/fixtures/parse` corpus.

### 5.5 Built-in vocabulary (v1)

**Triggers** (all scopes): `app.start`, `app.error(err)`, `station.enter`, `station.exit`, `change <place>(old, new)`, plus behavior triggers (below) and widget triggers (`<widget>.click`, `.submit(value)`, `.changed(value)`, `.row_selected(row)`, `.dropped(files)`).

**Widgets:** `Grid`, `Flex`, `Panel`, `Tabs/Tab`, `Heading`, `Text`, `StatusBanner`, `Badge`, `Button`, `TextInput`, `NumberInput`, `Select`, `Toggle`, `DataTable` (+ `Column`, with an implicit typed `row` binding), `LogView`, `FileDropZone`, `ProgressBar`, `KeyValue`, `Image`, `PdfView` (A-56, §10.5b), `Popup` (A-81, §9.12), `LockPanel` (A-82, §9.13), `Spacer`. Every widget has the common props `span` (number or `{ sm, md, lg }`), `visible`, `enabled` and `tone`.

**Behaviors:**

| Behavior | Scope | Props (excerpt) | Triggers | Actions (sync / *async*) | Expressions |
|---|---|---|---|---|---|
| `HttpClient` (via `api` blocks) | app (definitions) | `base_url`, `auth`, `timeout`, `retry`, `headers` | — | *`Api.endpoint(args)` → `Result<T, HttpError>`* | — |
| `HttpStream` (SSE) | app / station | `source: Api.sse_endpoint`, `reconnect` | `message(v)`, `error(e)`, `closed` | `open(args)`, `close()` | `open: Bool` |
| `Timer` | app / station | `every` or `once`, `autostart`, `immediate` | `tick` | `start()`, `stop()`, `restart()` | `running` |
| `FilePicker` | station | `filters`, `multiple` | — | *`open()` → `List<File>?`*, *`save_as(file, name)` → `Result<SaveOutcome, FileError>`*, *`read_text(file)`* | — |
| `FileWatcher` | app / station | `dir: config.x`, `pattern`, `stable_ms`, `mode: native or poll` | `file_ready(file)`, `error(e)` | `start()`, `stop()` | `watching` |
| `KeyInput` | app / station | `hotkeys: [Key…]`, `wedge: { prefix?, suffix, min_length, max_gap }` | `hotkey(key)`, `scan(code)` | `clear()` | — |
| `audio` (singleton `AudioCue`) | app | `volume` | — | `play(Cue)` | — |
| `toast` (singleton `Toast`) | app | `position`, `duration` | — | `info/success/warn/error(msg)` | — |
| `alert` (singleton `Alert`, A-54) | app | — | — | *`show(title, message, tone?)`*, *`ask(title, message, [buttons], tone?)` → `String`*, *`hold(title, message, button, tone?)`*, *`unlock(title, message, codes, tone?)` → `String`*, *`choose(title, message, options, current?, tone?)` → `String?`* (A-81) (§9.12) | — |
| `log` (singleton `Log`, A-38) | app | — | — | `info/warn/error/debug(msg)`, written to the instancer log (§10.11) | — |
| `InputFlow` (A-31) | station | `steps: [widget…]`, `auto_advance`, `back_on_empty`, `reopen_done` | `completed`, `step_changed(step)` | `next()`, `back()`, `restart()` | `step: Int`, `done: Bool` |
| `RecordStore` (A-44) | app / station | `file: "plain_name"`, `rows: local.records` (a `List` of a record type), `show` | — | *`add(row)` → `Result<Unit, FileError>`*, *`export(name)` → `Result<SaveOutcome, FileError>`*, *`find("field", value)` → `Row?`* (A-82) | `count: Int` |

**Guided-input widget props (A-31):** `TextInput` adds `pattern` (a regex the whole value must match), `max_length`, `hint` (help text under the field), `auto_advance` and `keep_value`; `NumberInput` adds `hint` and `keep_value`; `Select` and `Toggle` add `auto_advance` and `keep_value`. `pattern` and `max_length` also apply outside a flow (the browser limits the length and the field is marked invalid). `auto_advance` and `keep_value` only matter on a widget listed in an `InputFlow`'s `steps` (§9.11).

Behavior signatures live in **descriptor JSON** files (`crates/gembarq-behaviors/descriptors/*.json`, §10.9). The compiler type-checks against these descriptors, and the TS runtime registry is generated from the same files.

---

## 6. Type System, Static Semantics & Isolation Checks

### 6.1 Types

| Category | Types | Notes |
|---|---|---|
| Primitive | `Bool`, `Int`, `Float`, `String`, `Duration`, `Timestamp`, `Bytes`, `Unit` | `Int` is limited to ±(2^53 − 1) so it survives JSON/JS exactly (D-24). `Timestamp` is a UTC instant, displayed in station local time (`format_time`). The JS runtime holds it as a canonical UTC RFC 3339 string with millisecond precision (A-2). Arithmetic carries its checked `Int`/`Float` kind in the IR (`bin_op.numeric`), because JS numbers cannot tell `2.0` from `2` (A-3). |
| Opaque | `File`, `Json` | `File` is a host handle owned by a scope (§10.5). `Json` is an escape hatch (D-22). |
| Constructed | `T?`, `List<T>`, `Map<T>` (string keys), records `{ a: T, … }`, user `enum` | Records are **structural**. Enums are **nominal** and have no payload in v1. |
| Built-in sum types | `Result<T, E>`, `HttpError`, `FileError`, `SaveOutcome`, `Key`, `Cue`, `Tone`, `Variant`, `Size` | `HttpError = Status(code, body) \| Timeout \| Network(msg) \| Decode(msg) \| Denied(msg)`. Every error value has `.message: String`: one short sentence for the operator (A-48). For `Status` it is the server's own text when that is short and plain (a line of text, or the `message` / `detail` / `title` of a JSON error), else what the code means ("The server answered 503 (server busy)"); the details stay in the value's arguments. |

**Rules:**
- Checking is bidirectional. A record literal takes its type from the expected type (state field, endpoint parameter, widget prop).
- `T` lifts implicitly to `T?`. There is **no implicit unwrap**. Narrowing uses `cond is Some(x)`, `??` or `match`.
- `Int` widens to `Float` implicitly. `Float → Int` needs `round()` or `trunc()`.
- `list[i]` has type `T?`. `+=` on a `List<T>` appends a `List<T>`.
- `Result` values cannot be stored in state (E2011). They must be handled where they are produced.
- `File` values cannot be stored in `global` (E2012), because file handles are station-scoped and deleted on teardown (D-26).
- JSON wire mapping: record fields map by name, transformed by the api's `json_case` (`snake` default, `camel`, `pascal`, `kebab`) unless overridden with `field as "wireName"`. Enum variants map to their name or their explicit wire string. `Timestamp` decodes from RFC 3339 strings or integer epoch ms.
- Assignment is **by value**. `set global.items = local.items` copies (immutable values with structural sharing at runtime), so no mutable aliasing ever crosses a station boundary.
- `now()` and the other impure built-ins are allowed only in actions, not in reactive widget props (use a `Timer` instead).

### 6.2 Scopes & name resolution

```mermaid
flowchart TD
  App["App scope: types, enums, config.*, global.*, apis, app behaviors, app event labels"]
  St["Station scope: local.*, widgets (#id), station behaviors, station event labels"]
  H["Handler scope: trigger binders, let, pattern bindings, for-vars"]
  Row["Row scope: row (inside DataTable/Column, LogView)"]
  App --> St --> H
  St --> Row
```

Lookup order for a bare identifier: handler scope, then row scope, then **own** station scope, then app scope. `global.` / `local.` / `config.` prefixes resolve directly. Enum variants are written qualified (`Phase.Idle`) in expressions. In patterns, unqualified variants are allowed when the scrutinee type is known (`Err(Timeout)`).

### 6.3 Isolation rules (normative)

| Rule | Statement | Diagnostic |
|---|---|---|
| **R1** | `local.*` resolves against the enclosing station only. Any `local.*` in app scope (global initializers, `api` settings, app behaviors, app events) is an error. | **E1101** `local` is not available in app scope |
| **R2** | Widget, behavior and event-label names resolve only in the own station namespace, then in the app namespace. A name that exists only in another station is an error. | **E1102** `badge` belongs to station `Login`; share data through a `global` field |
| **R3** | There is no syntax for naming another station's members. `Login.badge` or `Login.local.x` is diagnosed when the first path segment is a station name. | **E1103** cross-station reference |
| **R4** | `goto` takes no arguments. Handoff values go only through `global`. | (grammar) |
| **R5** | Global initializers may reference only literals and `config.*`. Local initializers may reference literals, `config.*`, `global.*` (snapshot at enter) and **earlier** locals. | **E1104** / **E1105** |
| **R6** | App-scope handlers may subscribe only to app-scope behaviors. Station handlers may subscribe to their own and app behaviors; the listener lifetime is the station's. | **E1106** |
| **R7** | `writable_by [S…]` limits which owners may write a global. Write sites are `set`, `reset`, `+=`/`-=`, two-way `bind:` widget props, and behavior props declared as `writes` in descriptors. The owner is the enclosing station name or `@app`. Writing `global.ctx.line` counts as writing `global.ctx`. With no `writable_by`, any owner may write. | **E1201** `global.line_id` is writable only by `[Login]`; this write is in `ShopFloor`. **E1202** two-way bind to a restricted global |
| **R8** | `File` never crosses into `global` (see 6.1). | **E2012** |

> [!IMPORTANT]
> Isolation is enforced **at compile time** (above) **and** structurally at runtime (§9): each station instance gets a fresh `local` store object that is dropped on exit, and the runtime has no API that can reach another station's store. Studio dev builds additionally assert `writable_by` at runtime as a defence in depth.

### 6.4 Exhaustiveness

- `match` (statement and expression) over `enum`, `Bool`, `T?` and `Result<T, E>` (including the nested built-in error enums) must cover every case. The algorithm is the standard pattern-usefulness matrix (Maranget), which is small here because v1 patterns are only variants, literals, int ranges, bindings, `|` and `_`.
- `Int` and `String` scrutinees require a `_` arm. One exception (A-54): `match await alert.ask(…, ["A", "B"])` knows its buttons, so it needs one arm per button and no `_`, and an arm that names no button is **E2051**.
- **E3001** non-exhaustive match. The message lists the missing patterns, e.g. `missing Err(Network(_)), Err(Decode(_))`, and offers a machine-applicable fix-it ("add missing arms") that Studio shows as a quick fix.
- **W3002** unreachable arm. **W3003** (opt-in `strict_enums`) warns on `_` over user enums, so that adding a variant breaks the build everywhere it matters (e.g. the giant `StatusBanner` tone mapping).

### 6.5 API declaration checks

| Code | Check |
|---|---|
| E2020 | Every `{name}` placeholder in an endpoint path has a parameter, and no `path` parameter is missing from the template. |
| E2021 | Parameter kind inference: path placeholder → `path`; `GET`/`DELETE` → `query`; `multipart`/`form` → `part`/field (records are sent as JSON parts, `File`/`List<File>` as file parts); `json` (default for `POST`/`PUT`/`PATCH`) → exactly one unannotated parameter becomes the body. Anything else needs an explicit kind. Ambiguity is an error. |
| E2022 | `multipart` needs at least one `part`; `json` forbids `File` parameters; `GET` may not have a body. |
| E2023 | `json_case` must be `"snake"`, `"camel"`, `"pascal"` or `"kebab"`. |
| E2024 | `base_url` must be a string literal or `config.*`, so the host can resolve and allowlist it statically (§10.4). |
| E2025 | `auth` must be `none`, `profile("name")` or `bearer(expr)`. **W2026** prefers `profile(...)` over `bearer(...)` (D-17). |
| E2027 | `SSE` endpoints can be used only through `HttpStream.source`, never `await`ed directly. |
| E2028 | Response type `File` = streamed download to a scope-owned temp file. `Bytes` = in-memory, capped by `max_response`. `Unit` = empty body. |
| E2029 | The server name of a parameter (`as "…"`, A-64) cannot be used: on a `path` or JSON `body` parameter, which has no name on the wire; empty; not a header name. Headers that belong to the host are refused under any name: `Authorization`, `Cookie`, `Content-Type`, `Host`, …. |
| E2061 | `ok_when = { field: "return_message", text: "save success" }` (A-82) names a `String` or `String?` field of the answer, which is a record, and both values are written in quotes. |
| W2057 | A record, map, `File`, `Bytes` or a list of lists is sent in the path, the query or a header, where a server expects plain values (A-64). |

**Values on the wire (A-64).** An enum is sent as its server word (`OnHold = "on-hold"`). After `?` and in a form a list repeats its name (`status=open&status=hold`) and an empty list or `none` sends nothing; in the path and in headers a list is joined with commas. The one record of a `form` body gives its fields. In `multipart`, plain values are text parts, records are JSON parts. In a JSON body `none` is `null`, unless `omit_none = true` on the endpoint or the `api` leaves the field out. An app that uses `as "…"` on a parameter, a list after `?` or `omit_none` requires the host capability `rest`; the IR of other apps is unchanged.

**A server that says no with a 200 (A-82).** Some servers answer 200 to everything and put the refusal into a text. With `ok_when` on an endpoint, an answer whose field has another text arrives as `Err(Status(200, that text))`, so `Ok` means that it went well and `e.message` is what the server said. Where another text is expected and the field is empty or missing, it arrives as `Err(Decode(…))`: the server did not say either way. It is a setting of the request and not a check in each event, because a forgotten check looks like a success.

### 6.6 Lifecycle & concurrency checks

| Code | Check |
|---|---|
| E4001 | `station.exit` handlers must be **synchronous**: no `await`, no `wait` (D-05). |
| E4002 | No `goto` in `station.exit`. |
| E4003 | `goto` target must be a declared station. **W4004** statements after `goto`/`stop` are unreachable. |
| W4005 | A `cancel_previous` handler contains a non-idempotent request (`POST`/`PATCH`, or an endpoint not marked `idempotent = true`). Cancelling the client does not undo the server side effect (D-08). |
| W4006 | A `Result` is discarded (bare `await Api.x(...)` statement). |
| E4007 | `await` outside an action (widget props, guards, initializers, conditions). |
| E4008 | Trigger binder count/type does not match the descriptor. |
| W4009 | `queue` on a `Timer.tick` trigger (backlog risk). Suggests `drop_if_busy`. |
| E4010 | Duplicate event label. Labels expose `label.busy: Bool` for UI (`Button(busy: process.busy)`). |
| W4011 | More than one wedge-enabled `KeyInput` can be active at the same time (app + station). |

### 6.7 Guided input checks (`InputFlow`, A-31)

`steps` takes widget names of the same station; inside it a widget name has type `Widget`, which exists only for this prop and cannot be stored or compared. Widgets not listed in any flow stay free fields. A station may declare several flows.

| Code | Check |
|---|---|
| E2040 | `steps` is missing, empty, or not a list of widget names (a typo, a non-widget, another station's widget). |
| E2041 | A step is not one of `TextInput`, `NumberInput`, `Select`, `Toggle`, `Button`, or a `Button` is not the last step. |
| E2042 | A widget is listed twice in one flow, or in two flows. |
| E2043 | `pattern` is not a string literal, uses `{…}` interpolation, or is not in the portable regex subset: literals, `.`, `\d \D \w \W \s \S \n \r \t`, the edge of a word `\b` (A-62), escaped syntax characters, `[…]` classes and ranges, `(…)` and `(?:…)`, `\|`, and the quantifiers `* + ? {n} {n,} {n,m}` (lazy forms allowed). Inline flags, named groups, look-around, back-references, `\p{…}` and `\A`-style escapes are refused, so the pattern means the same in Rust and JavaScript. The pattern of a widget always matches the whole value (`^` and `$` are accepted but not needed). The text functions of §6.9 have more rules. Literal braces in a DSL string are written doubled: `"[0-9]{{8}}"`. |
| E2044 | A `TextInput` that auto-advances has neither `pattern` nor `max_length`, so it would never be known to be complete. |
| W2045 | An auto-advancing `pattern` can match values of different lengths (e.g. `[A-Z]+`): the step moves on as soon as the shortest match is typed. Use a fixed length, add `max_length`, or confirm with Enter. |
| E2050 | A `RecordStore` is set up wrong: `file` is not a plain name of letters, digits, `-` and `_`, or uses `{…}`; `rows` is not a `local`/`global` field holding a `List` of a record type; or two record stores keep the same file with different fields (A-44). |

Every diagnostic carries a code, severity, primary span, secondary labels, notes, an optional help line and optional fix-its. Diagnostics are snapshot-tested (`tests/fixtures/sema/*.gembarq` + `.snap`).

### 6.8 Readable errors and strict checks (A-36)

- **Report format.** `gembarq-c` prints each problem as `error[E2001]: message`, then `--> file:line:col`, the source line with a `^^^` caret under the span, and `= help:` / `= note:` / `= see line:col: …` lines; the run ends with `file: N errors, M warnings`. Types are named with a gloss (`'Int' (a whole number)`, `'String' (text)`).
- **One problem, one message.** The parser names a keyword used as a name (`expected an identifier, found the keyword 'start'`). Follow-on parse errors on the same or next line as an earlier one, and a stray `}` after it, are dropped (`gembarq_syntax::primary_errors`); a semantic error that starts where an earlier error starts is dropped (`gembarq_sema::dedupe`). Diagnostics are sorted by position.
- **Help lines.** Unknown names (E1001, E4003, E2002 on enum variants and record fields) get "Did you mean `X`?" from the names in scope (edit distance with transpositions, at most a third of the name) and, when the span is exactly the name, a fix-it **Change to 'X'**. Type mismatches say what to do (wrap in `Some`, use `??`, quote or interpolate, `round`/`trunc`, compare to get a `Bool`, use the enum value). Parse errors get a plain hint where one is known.
- **Precise codes.** What was one type-error code is split: E2001 type mismatch, E2002 no such field / method / property / action / variant, E2003 wrong arguments, E2004 operator or indexing does not fit the types, E2005 `await` missing or not allowed, E2006 `Int` literal outside ±2^53.
- **Explain pages.** Every code has a page (`crates/gembarq-sema/explain/<CODE>.md`: what it means, an example that shows it, the fix). `gembarq-c explain E2001` prints it; Studio shows it from the Problems panel and problem dots. A test checks that each example reports its code and each fix compiles cleanly and is formatted.
- **Strict checks** are warnings by default; `gembarq-c check --strict`, `build --strict` and Studio's **Strict checks** toggle make them errors:

| Code | Check |
|---|---|
| W5001 | A `local` or `global` field is never read (only written, or not used at all). `change` triggers count as reads. |
| W5002 | `set x = a` is followed directly by another `set x = …` with no read of `x` in between. |
| W5003 | An event handler has an empty body. |
| W5004 | A `let` or `for` name hides a trigger binder or an earlier `let` / `for` name. |
| W5005 | A condition is always true or always false (a literal `true`/`false`, or `==` / `!=` between two literals). |
| W5006 | A statement works something out and then throws it away (`qty + 1` on its own line). |

- **Settings that do nothing** (A-61) are warnings in every check, not only the strict ones. W2054: the value is not one the setting takes (`align: "middle"`), is outside its limits, or `row_key` names no field of the row. W2055: a setting the piece needs is missing (a `PdfView` with neither `src` nor `file`), or a `Timer` has neither `every` nor `once` and no event starts it. What a setting takes is written once, in the descriptors (`values`, `min`, `max`); the checks, the suggestions in the Code editor and the buttons in the Inspector all read it there.
- **A setting written twice** in one widget or behavior is an error (E1002): before, the last one won without a word.

### 6.9 Text functions (A-62)

Testers and older machines write text. These functions check it and pull values out of it. Their names, types, help and plain words stand once, in `gembarq-behaviors/descriptors/functions.json`; the type checker, the Event Sheet, the suggestions and the generated docs read them there.

| Function | Gives |
|---|---|
| `contains_any(text, words)`, `find_words(text, words)` | `Bool`; the words of the list that are in the text, in the order of the list |
| `like(text, "SN-*")` | `Bool` for the whole text; `*` is any text, `?` is one letter |
| `matches(text, "pattern")` | `Bool`; the whole text fits, as with `TextInput.pattern` |
| `find`, `find_all` `(text, "pattern")` | `String?`, `List<String>`; what fits, or what the only `( )` holds |
| `find_parts(text, "pattern")` | `List<String>`; what each `( )` holds at the first place that fits, empty when there is none |
| `find_between(text, before, after)` | `String?`; an empty `after` is the end of the line |
| `replace(text, old, new)`, `replace_pattern(text, "pattern", new)` | `String`; `new` is used as written, `$1` means nothing |
| `split(text, separator)`, `lines(text)`, `join(list, separator)` | `List<String>`, `List<String>`, `String` |
| `to_int`, `to_float`, `to_time` `(text)` | `Int?`, `Float?`, `Timestamp?`; numbers and times are read as `CsvReader` reads them |

- **Patterns** are string literals in the subset of E2043, so the compiler can check them. E2043 also refuses: a pattern for searching that fits an empty text (`[0-9]*`), more than one `( )` in `find` or `find_all`, none in `find_parts`, a repeat of something that can be empty (`(a*)*`), and a pattern of more than 2,000 steps. When searching, `^` and `$` are the start and end of a line.
- **W2056:** a pattern that reads like a file-name wildcard (`"SN-*"`). The help names `like`.
- **Time.** An operator's screen must not stand still because of an unlucky text. The runtime has its own matcher (`runtime-core/src/pattern.ts`) that follows all ways through a pattern at the same time, so its time grows with the length of the text only, never with 2ⁿ as a backtracking `RegExp` can. It gives the same answers as `RegExp` with the flags `um`; a test compares them on 24,000 random cases. Lists of words use Aho-Corasick (`word-finder.ts`): one pass over the text, whatever the number of words.
- **Capability.** An app that uses a function of this table requires the host capability `text`, so an older Instancer refuses it with a reason instead of failing later. The functions from before A-62 ask for nothing, and the IR of existing apps is unchanged.

### 6.10 Languages (A-68)

An app is written in one language, its **main language**, and can hold translations of its texts:

```gembarq
app "Count Boxes" version "0.1.0" start Counting {
  language = "en"
}

language th {
  "Hold this box" = "กักกล่องนี้"
  "{1} of {2} boxes" = "{1} จาก {2} กล่อง"
}
```

- **The text itself is the name of a translation.** There are no keys to invent, and the app stays readable. `{1}`, `{2}` stand for the values in the text, in their order; a translation may put them in another order. The code is written as `en`, `th` or `pt_BR` (`_` in the file, `pt-BR` everywhere else).
- **What is translated:** every text an operator sees, which is the text of widgets, titles, choices, tables, popups and messages. A setting that shows text carries `shown` in the descriptors, and only those are looked at. Text that a value holds is looked up when it is drawn, so `local.last` in a banner is shown in Thai while the app goes on comparing and sending the main text. A value that comes from a server or a file is looked up too when the whole of it is the name of a translation, so `"RELEASED" = "…"` works; anything else is shown as it is.
- **What is not:** `log.*` lines, requests, saved records, comparisons, the text of `LogView` and files. They are the same in every language. `alert.ask` gives the main text of the button that was pressed, so `match` keeps working.
- **E2058** (error): a language that is written twice or is the main one, a code that is not a language, a text translated twice, a translation with a value the text does not have. **W2059**: texts that have no translation or an empty one; they are shown in the main language. **W2060**: a translation that no text of the app uses.
- **IR.** `languages` and `app.language` are there only when the app has them, and so is the `key` of a text with values. The digests of apps without translations do not change. An app with translations requires the host capability `languages`, so an older Instancer refuses it with a reason.

**Which language an operator sees**, first match wins: the one picked with a `LanguagePicker` widget (kept until the app is started again, also when a new package arrives), `language` in `instancer.toml` (§10.11), the main language of the app. `pt-PT` falls back to another `pt`. Gembarq's own texts ("Browse…", "Yesterday", the words of popups) come in English and Thai (`runtime-core/src/builtin-texts.ts`) and follow the language of the app; in an app without translations they follow the PC. In a language that Gembarq does not know they are English. The boot error screen is for administrators and stays English.

---

## 7. Compiler Pipeline: CST → AST → HIR → IR

```mermaid
flowchart LR
  T["Text"] --> L["Lexer (tokens + trivia)"]
  L --> P["Resilient parser"]
  P --> CST["rowan CST (lossless)"]
  CST --> AST["Typed AST views (generated from ungrammar)"]
  CST --> FMT["Formatter"]
  AST --> HIR["HIR: arenas, IDs, resolved names"]
  HIR --> TC["Type check, isolation, exhaustiveness, lints"]
  TC --> D["Diagnostics + fix-its"]
  TC --> IR["IR (serde JSON, ir_version)"]
  IR --> PKG["gembarq-pkg: payload + envelope"]
  CST --> EDIT["gembarq-edit: Studio commands to text edits"]
```

| Layer | Representation | Purpose |
|---|---|---|
| **CST** | `rowan` green/red tree. Every byte belongs to a token (incl. whitespace, comments, error tokens). `print(cst) == source` always. | Formatting, Studio edits, highlighting, error recovery |
| **AST** | Zero-cost typed wrappers (`StationDecl`, `Event`, `Widget`, …) over CST nodes, generated from `gembarq.ungram` | Ergonomic, typed traversal without copying |
| **HIR** | Arena-allocated, index-based (`StationId`, `GlobalSlot`, `LocalSlot`, `WidgetId`, `BehaviorId`, `HandlerId`, `ExprId`), names resolved, each node keeps a `SyntaxNodePtr` | Semantic analysis, diagnostics, Studio "go to definition", rename |
| **IR** | Flat, serializable, slot-indexed JSON. No names needed at runtime (names kept for traces). Versioned by `ir_version`. | Payload interpreted by `runtime-core`. TS types generated. |

**Determinism:** `gembarq-c build` emits IR as JCS-canonical bytes. The same source and the same compiler version give identical bytes, and therefore an identical `blake3` digest. CI checks this (reproducible builds).

**Incrementality:** v1 re-runs sema on every edit (apps are small; target under 10 ms for 5k lines in WASM). The HIR/sema layers are written so that migrating to `salsa` later is mechanical if needed.

### 7.1 IR sketch (non-normative)

```jsonc
{
  "ir_version": 1,
  "app": { "name": "MES Station (REST)", "version": "0.1.0", "start_station": 1 },
  "config": [ { "key": "mes_base_url", "ty": { "k": "string" }, "default": null } ],
  "types":  [ { "id": 0, "name": "WorkItem", "ty": { "k": "record", "fields": [ ["serial", { "k": "string" }] ] } } ],
  "enums":  [ { "id": 0, "name": "Phase", "variants": ["Idle", "Submitting", "Pass", "Fail"] } ],
  "globals": [ { "slot": 0, "name": "operator_id", "ty": { "k": "opt", "of": { "k": "string" } },
                 "init": { "op": "lit", "v": null }, "writable_by": [0, "@app"] } ],
  "apis": [ { "id": 0, "name": "Mes", "base_url": { "config": "mes_base_url" }, "auth": { "profile": "mes" },
              "timeout_ms": 5000, "retry": { "max": 2, "backoff_ms": 250 },
              "endpoints": [ { "id": 2, "name": "scan", "method": "POST", "body": "json", "idempotent": false,
                               "path": [ { "lit": "/scans" } ], "params": [ { "name": "body", "kind": "body", "ty": { "ref": 3 } } ],
                               "response": { "ref": 4 } } ] } ],
  "app_scope": { "behaviors": [ /* … */ ], "handlers": [ /* … */ ] },
  "stations": [ {
    "id": 1, "name": "ShopFloor",
    "locals": [ { "slot": 0, "name": "phase", "ty": { "enum": 0 }, "init": { "op": "variant", "enum": 0, "v": 0 } } ],
    "widgets": { "kind": "Grid", "props": { "cols": { "op": "lit", "v": 12 } }, "children": [ /* … */ ] },
    "behaviors": [ { "id": 0, "kind": "KeyInput", "name": "scanner", "props": { /* exprs */ } } ],
    "handlers": [ {
      "id": 3, "label": null, "trigger": { "behavior": 0, "event": "scan", "binders": ["code"] },
      "policy": { "kind": "drop_if_busy" }, "guard": [],
      "body": [
        { "act": "set", "place": { "local": 0 }, "value": { "op": "variant", "enum": 0, "v": 1 } },
        { "act": "match", "scrutinee": { "op": "await_call", "api": 0, "endpoint": 2, "args": [ /* … */ ] },
          "arms": [ { "pat": { "ok": { "bind": 0 } }, "body": [ /* … */ ] } ] }
      ],
      "src": [1834, 2410]
    } ]
  } ],
  "source_map": { "file": "mes_station_rest.gembarq" }
}
```

Action ops: `set`, `reset`, `let`, `call` (behavior action, sync), `await_call` (endpoint or async behavior action), `when` (cond chain), `match`, `for`, `wait`, `goto`, `stop`.
Expression ops: `lit`, `global`, `local`, `binder`, `field`, `index`, `call_builtin`, `variant`, `record`, `list`, `map`, `unop`, `binop`, `coalesce`, `if`, `match`, `interp`, `behavior_expr` (e.g. `refresh.running`), `label_busy`.

### 7.2 Formatter

- It is a CST-driven pretty-printer, in the same family as rustfmt and Biome. It **preserves all comments**, normalizes whitespace, uses a line width of 100 and an indent of 2, puts one statement or widget per line, keeps at most one consecutive blank line, and does **no column alignment** (alignment makes diffs noisy).
- Properties tested in CI: idempotence `fmt(fmt(x)) == fmt(x)`; semantic preservation `ast(fmt(x)) ≡ ast(x)`; comment preservation (same comment multiset in the same relative order).
- `gembarq-c fmt --check` is available for CI. Whether repos must be fully formatted is D-02.
- `gembarq-c doc --check` fails CI when the generated `docs/` no longer match the source (A-35, §8.1). `--style official` draws the event flowcharts as yes/no flowcharts (A-37).
- `gembarq-c check [--strict] [--format text|json]` (A-36): `json` prints one array of problems (file, code or `syntax`, severity, message, line, col, end, byte range, help, notes, related, fix-its with their replacement) for editors and scripts. `gembarq-c explain <code>` prints a code's page (§6.8).
- `gembarq-c corpus [--out file.jsonl] [--eval-every n] <files…>` (A-36) writes checked training records for a small local model, in the chat format Studio's helper uses (§8.1): `write_event` (an event's trigger with an empty body and its steps in words → the event), `repair_event` (the event with one field or station name misspelt and the compiler's problems → the event) and `fix` (each explain page's example and its problems → the fix). Files with errors are skipped; the right code in every record compiles without errors; a stable hash puts about one record in `n` (default 10) in the `eval` split.
- `format_node_at(node, indent, start_col)` formats one subtree as if it started at a given column, so `gembarq-edit` can splice formatted subtrees into a file without changing line-width decisions (A-15).

---

## 8. Gembarq Studio & Visual ↔ Text Bi-Directional Sync

### 8.1 Studio architecture

```mermaid
flowchart LR
  subgraph UI["Studio UI thread (Svelte 5)"]
    Tree["Project tree"]
    Canvas["Layout Canvas"]
    Insp["Behaviors & Data Inspector"]
    Sheet["Event Sheet editor"]
    Text["Text view (CodeMirror 6)"]
    Doc["DocumentStore: text, version, snapshot, undo"]
  end
  subgraph Worker["Web Worker"]
    W["gembarq-wasm: parse, check, format, edit, build"]
  end
  subgraph Preview["Preview iframe (sandboxed)"]
    RT["runtime-core + runtime-svelte"]
    MH["MockHost (mock-sim)"]
  end
  Canvas -- "EditCommand" --> Doc
  Insp -- "EditCommand" --> Doc
  Sheet -- "EditCommand" --> Doc
  Text -- "TextEdit[]" --> Doc
  Doc <--> W
  Doc -- "IR on successful build" --> RT
  RT <--> MH
```

- **Layout Canvas** renders the station through the real `runtime-svelte` renderer in *design mode*: handlers are not bound, and state comes from the **state-preview** panel. The state-preview toggle lets an author set `local.phase = Phase.Fail` and see the giant red banner. Breakpoint switcher: 1024×768 / 1366×768 / 1920×1080, and a menu with more screens (800×600 to 2560×1440, one standing upright) and a size of one's own; the Preview has the same menu and shows the app in a window of that size, scaled to fit (A-57). Grid and Flex drag-and-drop produce `insert_widget` / `move_node` / `set_prop span` commands. There are no absolute coordinates, so diffs stay clean. The canvas renders the IR of the worker's last successful `build` with every handler body and guard emptied and every behavior dropped, so nothing runs; IR widgets map to view widgets by tree position, so the canvas edits only while that IR was built from the current text and otherwise shows the last version that compiled, read-only. Widgets with `visible: false` stay on the canvas, dimmed. The renderer's breakpoints are container queries on `.gembarq-root`, so a scaled frame of the real width shows the real layout. Span edits change the key that applies at the shown width (`sm` at 1024, or `md` if written; `lg` from 1366) and collapse to one number when all widths agree. State-preview values live in Studio memory per station and are never written to the source (A-21, A-22).
- **Inspector** edits widget props (as expressions, validated by WASM), `global`/`local` fields (type, initializer, `writable_by`) and behavior instances (props from descriptors).
- **Event Sheet editor** shows Construct-style rows. The left column holds the trigger and conditions, the right column holds the actions. Sub-events are nested; `else`/`else when` rows; a policy chip per event (`drop_if_busy` default); `match` renders as a "result row" whose arms are sub-rows. **Ordering note:** unlike C3 (where all parent actions run before sub-events), `.gembarq` keeps **textual order**, and the editor renders action groups between sub-event rows exactly where they occur. Rows edit through `insert_event`, `insert_stmt`, `replace_stmt`, `set_trigger`, `set_condition` (each condition is a chip; `,` joins them), `add_branch`, `set_policy`, `move_node` (drag an action or sub-event to another block) and `delete_node` (A-20).
- **Shell layout** (A-27): an activity bar toggles the project tree (outline), Problems and the Inspector. The outline and Inspector collapse and resize; Code, Problems and the preview Trace share one resizable bottom panel. **Design / Split / Code** view modes choose between the visual panes, both, or the text view alone. A status bar shows the file, saved state, error and warning counts, the station and the host. The layout is saved per user in `localStorage`.
- **Look and navigation** (A-29): one set of design tokens drives every pane, in a light and a dark theme (or follow the OS). The top bar holds the file and edit actions as icon buttons, the Layout / Events / Preview navigation in the centre, and the view mode, theme and Publish on the right. The outline has icons and a filter; the widget palette folds away for a wider canvas. Studio's element styles never reach the app on the canvas.
- **Pickers** (A-28): the widget palette, the Event Sheet's **+ Event** / **+ Action** and the Inspector use plain-language names and one-line descriptions from a UI-only catalog, with search and keyboard selection. A pick produces source text for the existing edit commands, so the file format and the edit contract are unchanged; "Write it as code instead" keeps text entry. The Inspector shows written, required and common props first, folds the rest, and offers dropdowns for `Bool` and built-in enums.
- **Preview** runs in a window of its own or an isolated iframe (A-71), with the same runtime as Gembarq Instancer and a `MockHost` (§8.5). App CSS and state cannot leak into the IDE.
- **Quick fixes** (A-32):
  - **Undo everywhere:** Ctrl+Z, and Ctrl+Y or Ctrl+Shift+Z, undo and redo from the canvas, the Event Sheet and the Inspector, not only in the code editor. A text field being typed in keeps its own undo.
  - **First run:** Studio opens in **Design** view, so the canvas gets the whole middle column. Opening Preview shows its Trace and opens the bottom panel if needed; leaving Preview puts the panel back as it was.
  - **Canvas zoom:** − / + buttons, Ctrl+mouse wheel and Ctrl+= / Ctrl+− step through fixed levels from 25% to 200%. The percentage button and Ctrl+0 switch between fit-to-width and 100%.
  - **Event Sheet:** one tab per sheet (App, then each station) replaces the dropdown. The sheet follows the station picked on the canvas, and the canvas follows the sheet. Common action rows read in plain words (`set local.lot = x` → "Set lot to x"; `goto`, `reset`, `+=`, toasts, sounds, behavior actions); the source shows on hover and when editing. Policies read "If busy: ignore / restart / wait in line", with the policy name in the tooltip.
  - **Field form:** a type dropdown (basic types, then the app's enums and records, or "Other" as text) with a "Can be empty" checkbox for `T?`, and a starting value that follows the type until the author types one. `writable_by` reads "Only some screens can change it", with a checkbox per station.
  - **Unsaved changes:** opening another file or closing the desktop window asks Save / Don't save / Cancel in an in-app dialog. In a browser tab the browser's own leave warning applies.
  - **Names:** the file chip shows the file name with its extension dimmed, and the outline shows the app's name and version without quotes.
- **Project tools** (A-33):
  - **Project folder:** **New project…** asks for an app name and a parent folder, then creates `<app-slug>/` with `<app-slug>.gembarq`, `<app-slug>.mocks.json`, `.gitignore` (packages, `dist/`, signing keys, editor and OS files), `.gitattributes` (LF for sources and mocks, packages as binary) and a `README.md` that explains `git init` and the `gembarq-c` commands. A folder that exists and is not empty is refused. The desktop shell writes it with the `create_project` command; in the browser it needs the File System Access API (Chromium). Studio does not run Git itself.
  - **Guide for AI assistants** (A-43), only when the author ticks **Add files for AI coding assistants** (off each time, A-51; without it no file or README line mentions AI): the project folder also gets `AGENTS.md`, read by Codex, Antigravity, Cursor, Copilot's agent and other coding assistants, plus `CLAUDE.md` and `GEMINI.md`, which import it. It holds the work loop (`gembarq-c fmt`, `check --format json`, `explain`, Preview with mocks, `doc`), the language rules models get wrong (scoped state, sealed stations, keywords as names, `when` instead of an `if` statement, `T?` narrowing, `Result` handled on the spot, `+=` on lists, doubled braces in patterns), events, layout, behaviors, APIs and mocks, and a complete example app. The source is `templates/project/AGENTS.md` with `{{app}}`, `{{main}}` and `{{mocks}}` filled in; `codegen-ir.mjs` copies it into Studio, and a `gembarq-c` test checks that every complete app in it compiles with `--strict` and no warnings and is formatted.
  - **Welcome screen:** New project…, New app (blank and unsaved; the first Save asks where), Open…, **Open an example** (the three reference apps, opened as unsaved copies with their mocks), unsaved drafts, and **Recent files** (the last 8, saved as `gembarq.studio.recent`, each removable).
  - **Problems in place:** each diagnostic is placed on the innermost node whose span holds its start (widget, event, action, branch, field, behavior, station). A red dot (amber for warnings only) sits on that canvas widget and Event Sheet row; clicking it lists the messages, offers each fix-it and "Show in code". Station rows in the outline carry an error and warning count. A file opened with errors has no built IR yet, so its canvas shows no dots until it first compiles.
  - **Crash recovery:** while a document has unsaved changes, Studio keeps a draft in `localStorage` (`gembarq.studio.draft:<path>`, written 600 ms after the last edit and when the tab is hidden, at most 10). Opening a file with a newer draft than its saved text offers **Restore** or **Discard**; drafts for files not open are listed on the welcome screen. Restoring is one undoable edit. Saving or discarding removes the draft.
  - **Pre-publish checklist:** the Publish dialog checks that the app has no errors (fails), that its version is higher than at the last publish from this Studio (warns, with a **Bump to x.y.z** button), and that every API endpoint has a mock scenario (`Api.endpoint`, `Api.*` or `*`). It lists what changed since that publish (stations, widgets, events, APIs, types added or removed). The last publish is remembered per app as `gembarq.studio.published:<name>`.
  - **Screen templates:** **Add a screen…** (next to the canvas station picker and on an empty app) inserts a working station: "Counter", "Sign in" (an `InputFlow`), "Scan and confirm" (scanner `KeyInput` with a guarded confirm) and "List and details" (a record type, a table and a detail panel). Station and type names that already exist get a number. The insertion is one undoable edit and opens the new station on the canvas.
  - **Help:** a "?" next to each Inspector setting shows the descriptor's `doc` text. Ctrl+/ (or the keyboard button) opens a shortcut cheat sheet.
  - **Compact density:** a toggle (in the status bar since A-53) tightens controls, rows and panels for small factory monitors (`gembarq.studio.density`, set on `html[data-density]`).
- **Help and guides** (A-34):
  - **Help menu:** a "?" button in the top bar (or F1) lists the step-by-step guides, **Set up signing…**, keyboard shortcuts, the example apps and **About** (version, where keys and station settings live). The keyboard-shortcuts button moves into this menu.
  - **Step-by-step guides:** a panel beside the work (not a modal) with numbered steps. Each step says what to do and may offer a button that does it (open the new-project dialog, add a screen, switch pane, save, open Publish or the signing setup, open an example). Steps tick themselves off when the app shows them done (an app is open, a second station exists, an event exists, every endpoint has a mock, a key exists, a package was published) or by hand; ticks are kept per guide (`gembarq.studio.guide:<id>`). Guides: *Build your first station*, *Call an API with mock answers*, *Sign and publish a package*, *Lead operators through fields*. The welcome screen lists them under "Learn step by step".
  - **Signing setup:** three steps. (1) Create or pick a key: Studio writes `<name>.ed25519` (owner-only on Unix) and `<name>.trusted_keys.toml` to the user's key folder, as `gembarq-c keygen --name <name>` does, and refuses a name in use. (2) Trust it on PCs: **Save trusted_keys.toml to a folder…** writes the public key to a chosen folder (a USB stick or share), adding it to a `trusted_keys.toml` already there; the dialog also shows that file and the `instancer.toml` `[trust]` table (`mode = "dev_key"`, the key id, `keystore`) with Copy buttons and the Instancer config folders. (3) Publish and check, with the usual refusals and their fixes (key not trusted, lower sequence, unsigned in production, lost or leaked key). Without key management (browser dev mode) it shows the `gembarq-c keygen / pack / verify` commands. Publish links to it when there is no key, when "Unsigned" is chosen, and to set up PCs for the chosen key. Desktop commands: `key_folder`, `create_signing_key`, `key_trust`, `save_trust_file`.
- **Diagrams and generated docs** (A-35):
  - **Model:** `gembarq-edit` builds a `FlowModel` from the CST (stations, widgets, InputFlow fields, events with their trigger, policy and steps, API endpoints, behaviors, `///` descriptions, each with its `NodeRef` and span). Diagrams are computed from it, never stored, so they always match the text. `diagram_index` lists them and `diagram(id)` returns boxes (`screen`, `event`, `action`, `decision`, `call`, `set`, `goto`, `state`, `input`, `end`), arrows, optional lanes and foldable groups; `collapse` folds groups and `mermaid` writes Mermaid flowchart text. Kinds: **app map** (screens, `goto` arrows, the start screen and app-wide events), **event flowchart** (one per event: trigger, policy, steps, branches on `match`/`if`, calls and their results), **swimlane** per screen (lanes Operator, Screen, Devices, one per API; repeated identical steps merge as "×N"), **state diagram** per enum-typed `local`/`global` field (transitions from `set` statements, following each path in order), **field order** per InputFlow (Enter / auto-advance arrows, dashed Backspace arrows back).
  - **Diagrams tab:** the list is grouped Whole app / per screen and starts on the screen shown on the canvas. Layout runs in the browser (ELK layered for flowcharts and maps, a fixed lane grid for swimlanes, a straight chain for field orders). The app map (A-65) has only screens as boxes: Start on the left, each screen in the column of how many steps it is away, and what the operator does as words on the arrow, with the key it takes ("When Escape is pressed"). Arrows back run below the ones that lead on, and the map does not fold. Boxes are keyboard-reachable buttons; clicking selects what they stand for (Inspector and outline follow), double-click or "Show in code" reveals the text. Groups fold and unfold (kept per diagram for the session). Boxes that hold a diagnostic get a red or amber dot. Toolbar: Fold all / Unfold all, zoom, Fit (Ctrl+0), Export as SVG, PNG, Mermaid file or copied Mermaid (desktop: `export_file`). Diagrams are read-only in v1.
  - **Descriptions:** a `///` block right above an item (app header, station, widget, field, type, enum, API, behavior, event) is its description. The Inspector's **Description** box edits it with the `set_doc` command (one undoable edit; empty text removes the block). Screen and event descriptions show in the diagram details bar; all of them show in the generated docs. The Publish checklist warns (never fails) when the app or a station has none.
  - **Generated docs:** `gembarq_edit::docs` writes `README.md` (overview, screens, app map, app-wide events, settings, shared state, APIs with a Mock column, what a station needs from its host, value lists) and one `screen-<name>.md` per station (widgets, field order, swimlane and event flowcharts, state diagrams, screen state, devices and services). Diagrams are Mermaid blocks, so GitHub and GitLab render them. Each page starts with `<!-- Generated by gembarq-c doc from <file> -->`; regenerating replaces only pages with that mark and removes generated pages that are no longer produced, so hand-written files in `docs/` stay. `gembarq-c doc [--out <dir>] [--mocks <file>] [--check] <file>` writes them (default `docs/` next to the source and `<stem>.mocks.json` if present); `--check` exits 1 listing out-of-date pages, for CI. Studio's Help → **Export docs…** saves the file and writes the same pages (desktop: `write_docs`). New projects' README links `docs/README.md` and shows the CI line.
  - **Official style** (A-37): a toolbar switch **Modern / Official** (kept as `gembarq.studio.diagramStyle`; WASM `diagram`, `diagram_mermaid` and `docs` take `style`; `gembarq-c doc --style modern|official`). Official draws each event as a classic flowchart: a **Start** terminator with the trigger in words, one **yes/no question per decision** (`if` guards and `when`/`if` conditions become "Is the badge empty?", "Is the phase Pass or Fail?"; a `match` becomes a chain of questions, one per arm but the last, which takes the final "No"; a call with a result is a predefined-process box followed by "Did Mes.login succeed?" / "Did Mes.login answer with status 401?"), a **loop** box (preparation hexagon) with "Each item", "No more items" and "Next item" lines, square step boxes, an off-page connector for `goto`, and **End** terminators. Every line leaves a box from the middle of its bottom side and enters at the middle of its top side; a decision sends **Yes out of its bottom corner and No out of its right corner** (fixed ELK ports; left-to-right diagrams turn this a quarter), and the way back to a loop enters from its left. "No" branches are placed to the right of their question (column hints with ELK's interactive crossing minimisation and cycle breaking), bends are square, and the drawing is black and white (the theme's text colour in Studio, black on white in exported SVG/PNG; Mermaid gets the `neutral` theme and `step` curves). Other diagram kinds keep their content and take the black-and-white drawing.
- **Readable errors and the helper** (A-36):
  - **Problems:** each problem shows its help line ("Fix: …", backticked names as code), a **What does E2001 mean?** button that opens the explain page (WASM `explain`), and fix-its as before; problem dots show the same. The **Strict checks** toggle in the Problems header turns W50xx warnings into errors in the panel, dots and counts (`gembarq.studio.strict`; the store re-publishes its snapshot).
  - **Helper:** optional and **off by default** (A-51): **AI helper (optional)** in Help → About turns it on (`gembarq.studio.helperOn`), and until then no helper button shows anywhere. It rewrites **one event** from a sentence. Entry points: **Ask the helper…** in the Inspector for a selected event, and **Fix with helper** on a problem dot for an error inside an event that has no fix-it (it starts as "Fix this problem: …"). The prompt is a short language sheet plus the names in scope with their types (screen locals, widgets, behaviors, globals, config, APIs with endpoint signatures, enums, types, screens for `goto`) and the event as written. The answer's first ```gembarq block replaces the event (re-indented), the whole file is compiled under a scratch URI, and syntax errors anywhere or errors inside the event go back to the model as "line N of the event: message (fix: help)"; at most three answers. A compiling answer shows as a line diff; **Apply** is one undoable edit and is refused if the file changed meanwhile. Nothing is sent until the author asks, and nothing is changed until Apply.
  - **Model server:** any OpenAI-compatible `/chat/completions` server **on this computer** (default `http://localhost:11434/v1`, Ollama; llama.cpp's `llama-server` works too), saved as `gembarq.studio.helper`. Other hosts are refused in Studio and in the desktop command `helper_chat`, which posts with redirects and proxies turned off (the Studio page itself cannot reach the network). Browser dev mode posts directly, so Ollama needs `OLLAMA_ORIGINS` set to the page's origin. The memory host answers from a scripted queue for tests.
- **Log tab** (A-38): the bottom panel's **Log** tab shows what the Preview's app would write to the instancer log, with every category at debug: time since start, level, category, the line and its fields. A filter box, **Show** (lowest level shown, default info), **From** (App, Screens, Events, API), Follow, Copy and Clear; the tab's badge counts errors, or else warnings. The Event Sheet reads `log.warn(x)` as "Log a warning x", and **+ Action** offers "Log: write a line / warning / error / detail".
- **Room to work** (A-39): the shell gives the work area the space at a 1366×768 factory monitor.
  - **Inspector on demand:** it starts hidden. Picking a widget, event, field or outline row (or a Trace row) opens it, and it stays open until **Hide inspector** or Ctrl+Alt+B. The text cursor following a node selects it without opening the Inspector. On Diagrams it shows only after a box is picked there; Preview never shows it.
  - **Add from the outline:** the outline's Global state, App behaviors, and each screen's Local state and Behaviors headings carry a **+** button ("Add a global field", "Add a behavior to ShopFloor", …). It opens the matching form in the Inspector with a Cancel button; the Inspector's own panels offer the same as small buttons instead of always-open forms. Empty groups are hidden since A-53, which also renamed the headings; **Add to the app** offers what is missing.
  - **Widgets in the left column:** on Layout, the left column has **Outline | Widgets** tabs; the widget list (search, groups, click to add after the selection, drag onto the screen) lives there instead of a third column beside the canvas. The canvas toolbar's **Widgets** button switches to it.
  - **One navigation:** the top bar's places are **Layout · Events · Diagrams · Preview · Code**. Code shows only the code; leaving it returns to the previous view. A **Code below** toggle replaces the Design / Split / Code control, and the activity bar's code button is gone.
  - **Preview gets the height:** entering Preview no longer opens the bottom panel. A one-line strip shows Problems / Trace / Log tabs with counts and the app's last log line (not debug lines); clicking a tab or the line opens the panel there, and leaving Preview restores the panel as it was. The toolbar's MOCK API pill is gone (the badge inside the frame stays), and the Scenario chip shows only while the simulator is closed.
  - **File menu:** a **File** menu holds New project…, New app, Open…, Recent (the last 5, without the open file), Save, Save As…, Export docs… (moved from Help) and Format the code. Save, Undo and Redo stay as buttons. The status bar names where files live: "Desktop app", "Browser (dev mode)" or "Demo: files stay in this tab".
  - The saved layout moves to `gembarq.studio.layout.v2` (adds `leftTab`; the Inspector starts closed).
- **Plain words and one Timeline** (A-40):
  - **Triggers and conditions in words:** `gembarq-edit` `words.rs` is the one place that words them, for the flow model, diagrams, generated docs and the view model. A name reads as words with its kind (`sign_in` Button → "the sign in button", `refresh` Timer → "the refresh timer", `badge_scanner` → "the badge scanner"; underscores and camelCase become spaces). Triggers read as sentences ("When the badge scanner reads a code", "Every time the refresh timer ticks", "When the line id changes"). A condition reads as a statement ("the badge is empty", "the line id is set", "the verdict is Pass or Rework") or, in official diagrams, a question. A key-press trigger takes its key from a `key == Key.F12` condition: the event's summary reads "When F12 is pressed", and only the other conditions follow (", if …").
  - **Event Sheet:** `EventView` carries `triggerWords` and `guardWords`, and `BranchView` carries `condWords` (one per top-level condition, split as the sheet splits its chips). The trigger chip shows the sentence; event conditions read "if …" / "and …", branch conditions the statement after their "when". The code shows on hover and when editing; a chip whose words do not line up with the chips shows its code. **+ Event** words its triggers the same way (`catalog.ts` `nounWords`).
  - **Timeline:** the preview's Trace and Log tabs become one **Timeline** tab: the log in time order (level, category, line, fields) with Show, From and a filter as before, and **Show engine details** (saved in the layout as `engineDetails`) interleaving the runtime trace and the simulator's activity, one line each. A log line jumps to the event that wrote it (its `event` field, by label or trigger), else its API endpoint, else its screen; a trace row jumps as before (A-32). The tab's badge counts the log's errors and warnings; the Preview strip shows Problems and Timeline. A saved `trace` or `log` tab opens as `timeline`.
- **First-release feedback** (A-45):
  - **Top bar:** the bar is a grid whose outer tracks can shrink (`minmax(0, 1fr)`), so a long file name is cut with an ellipsis (full name on hover) instead of pushing File, Save and Publish under other controls. Container queries hide labels as the bar narrows: first the brand name and "Code below", then the navigation labels (icons stay, with accessible names), then "Publish" and the "not saved" tag.
  - **Pickers:** rows never shrink below their content; a long label wraps, and in a narrow picker the code hint moves under the label.
  - **Conditions:** **+ condition** (event and branch rows) and **+ Sub-event** open a picker titled "Add a condition" / "Add a sub-event" with one line on what a condition does. It offers ready-made tests in words, grouped as *What the trigger gives* (the trigger's values, typed from the descriptors), *This screen's values*, *App values* and *Devices and timers* (behavior expressions such as `refresh.running`, `records.count`). Tests follow the type: empty / not empty / exactly / contains / starts with for text, more / less / equals for numbers, on / off for yes-no, has a value / no value for `T?`, empty / has items for lists, one item per variant for small enums, and the key for `Key`. A test with a blank opens the text field with the cursor on it; **Write it as code instead** shows examples (`local.serial == ""`, `local.count >= 3`, `key == Key.F12`) and how to combine with `and`, `or`, `not`. Studio-only: `catalog.ts::conditionChoices`.
  - **Panning the canvas:** drag the empty stage, drag anywhere with the **Pan** tool (toolbar) or while holding Space, or drag with the middle mouse button; panning scrolls the stage and never selects or moves a widget. Zoomed in, the stage gets 120 px of room around the frame.
  - **Row and Column:** the widget list shows `Flex` as two ready-made entries, **Row** (`direction: "row"`) and **Column** (`direction: "column"`), each with `gap: 12`; searching "horizontal" or "vertical" finds them.
  - **Setting controls:** in the Inspector, settings with a known set of values are buttons that preview their value (`model/style-controls.ts`): `Variant` buttons look like the button they make, `Tone` shows its colour, `Size` its text size; a row or column's `direction` reads "Side by side / Stacked", `align` and `justify` "Start / Center / End / Stretch (Spread)"; `gap` and `padding` get pixel presets (0–32); a heading's `level` H1–H4; a grid's `cols` 1–12; yes-no settings Yes / No. The text field stays above for any other value or expression; ready-made input patterns keep their drop-down.
- **Easy event sheet and suggestions** (A-47, Studio only):
  - **Sentences:** an event is a card: the trigger with an icon on the left ("When the badge scanner reads a code"), its actions as sentences on the right ("Set the badge to `code`"), values as highlighted parts. Clicking any part changes it. Busy behaviour, copy, move and delete are in the card's **⋯** menu. Code is hidden; **Show code** (`< >`) brings it back.
  - **Pick, fill in, done:** **+ Event**, **+ Action**, **+ condition** and **+ Sub-event** open one floating panel: a list with a filter and group chips, then the picked sentence with its blanks as fields that fit the type (words without quotes, numbers, a time with its unit, yes / no, a list of choices, a value from the app). A new event asks for its first action at once. "Used before" lists what the author wrote elsewhere that also makes sense here. **Write it as code** stays available, and anything the form cannot show opens as code. The source text is always the truth; a form only rewrites the part it edits.
  - **Finding and moving:** a find box over words and code, fold one or all events, ↑ ↓ between events, Enter to add an action, ← → to fold, Alt+↑ ↓ to move, Ctrl+D to copy, Delete with an **Undo** toast. A screen without events shows starters to click.
  - **Help that hides:** one short line per panel with **Hide**; the **?** button brings it back. The choice is remembered on this computer.
  - **Suggestions:** the Code view, sheet fields and Inspector settings suggest what fits the place while typing (names in scope with their types, screens, triggers, settings, answers of API calls, enum items, then words already in the file). Tab or Enter takes one, Ctrl+Space asks. State fields a screen may not change are left out after `set`. The Code view also closes and matches brackets, folds, indents, finds and replaces, and goes to a declaration (F12, Ctrl+click).
  - **Motion:** panels, menus and dialogs ease in; CSS only, and off when the system asks for reduced motion.
  - **Not finished or a typo:** an edit whose text does not parse says "`x` is not finished or has a typo (…)".
- **Tests of an app** (A-66): `<app>.tests.json` next to the app holds tests as lists of steps: what an operator does, what happens around the app, and checks. Steps name things as an operator sees them (a button's text, a field's label; `#name` for a widget without one).
  - **One reader.** `gembarq_edit::app_tests` knows how a step is written, checks the file and says each step in words. Studio, the command and the docs use its result (WASM `read_tests`).
  - **Runner** (`studio-ide/src/apptest`): the compiled app runs in the runtime with the Mock Simulator on a virtual clock that starts on Monday 5 January 2026, 08:00. There is no DOM: it uses the same functions as the renderer (`runtime-core/operator.ts`), and reads what the layout would show. Checks wait up to 5 s of virtual time. An error inside the app fails the test.
  - **Preview, Tests tab:** runs all tests or one, and shows each step in words with the reason of the first failure. **Record** restarts the app and writes down what the author does in it and in the simulator (`Runtime.onInput`), adds a check when a screen opens and when a request is sent, and offers the texts and buttons now on the screen as checks. Live mode and live edits are off meanwhile.
  - **Publish** runs the tests for its checklist. A failure is a warning; it does not stop a publish.
  - **`gembarq-test`** (`apps/test-runner`): one Node file with the compiler inside, for build servers: `--filter`, `--junit`, exit code 0, 1 or 2.
- **Manual and test pages** (A-66): the generated docs also have `how-to-use.md`, for operators (per screen: the fields, what each button does, what the messages mean), and `tests.md` when the app has tests.
- **Server connections without code** (A-49, Studio only):
  - **Where it starts** (A-65): **Send a request to a server…**, the first action of every action list, also in an app without a server. The outline's **+** on **Servers** and the Inspector open the server's own page first.
  - **One window for a request** (A-65): the method and the **address** as the server's makers wrote it down. Studio finds the app's server with the longest base address that fits, or makes a new one named after the host (`http://erp.local:8080` → `Erp`), with a tick for "asks for a key or password". `?a=b` becomes a value `a` with `b` to start with, and a part with digits (`/orders/WO-1001`) can be turned into a value the event fills in. Examples of what is sent and answered are optional; an empty one means nothing. **When it worked** picks what the step does first: show a message, or keep the answer or one of its fields in a new value of the screen. Names, headers, kinds and "safe to send twice" are under **More options**.
  - **Several servers** (A-65): the window lists the app's servers and "A new server". Each `api` has its own address, sign-in and waits, and events that ask different servers do not wait for each other. Inside one event, steps run in order.
  - **From the step back to its request** (A-65): the panel of a step that asks a server has **Change the request or its server…**. Values the request gained are blanks of the step afterwards.
  - **The server form** asks for a name, the address (a config value by default, so each PC can set its own, with the typed address as its default), whether the server asks for a key (`auth = profile("…")`; the key itself is never typed into Studio), seconds per try and how often to try again. It shows the **longest wait**: every try timing out, plus the pauses (`timeout × (retries + 1)` + backoff, §10.4). An address with a user name or password in it is refused.
  - **What the request window knows:** the path with `{changing}` parts, values after `?` and in headers, and an **example** of what is sent and answered. Studio reads the types from the pasted JSON: nested records and lists, whole and decimal numbers, RFC 3339 times, fields that are missing or `null` in some items as `T?`, `json_case` from the first request of a server, `as "…"` for names that do not follow it. A type of the app that already fits is used again. What it had to guess is said in words.
  - **The server's names** (A-64): the author types a value's name as the server spells it (`pageSize`, `If-Match`), and Studio makes the app's name from it. A value that exists keeps its name in the app, so its calls go on working. A value can also be one of the app's enums, or several values. **Leave out empty fields** writes `omit_none`; it is ticked for a new `PATCH`, whose fields then can all be left out.
  - **The pasted answer is Preview's answer:** it goes into the first scenario of `<app>.mocks.json`, in place of the plain success answer there; other rules stay.
  - **The Inspector** shows a server (address, sign-in, waits, requests, and what to write in `instancer.toml` on each PC) and a request (what it does, needs, answers with, longest wait), with **Change…** for both. A form changes only what the author changed. What it cannot show (computed settings, web forms, multipart, SSE) stays in the code and is said to be there.
- **A clearer Event Sheet** (A-50, Studio only):
  - **What is sent:** a question to a server lists its values next to it ("Sends badge: **the badge** · line id: **the line**").
  - **Problem rows fold:** two or more `Err(…)` rows of one question read as one line, "If something goes wrong (3 rows)", that names them. It opens with a click, and stays open while one of its rows has a mistake or is selected.
  - **+ Another answer** lists, in words, the answers that have no row yet (it worked, took too long, no connection, server statuses, file problems, any other problem), then asks what to do: nothing yet, or **the same as** a row that is there. The steps are copied, and only rows whose names exist in the new one are offered (`Err(Timeout)` has no `e`). The new row goes before a row that catches everything. The copy button on a problem row does the same for a row that exists. Each is one undo step. Other patterns are still written as code.
  - **Make a new field…** is in the action list, in every list that picks a field and under a blank written as code. It asks who needs it (this screen or the whole app), the name, type and starting value, then puts the new field into the step.
  - **What ran** is marked while Preview runs the text on screen; see §8.5.
- **DocumentStore** (A-17) holds one document. Text-view edits are applied locally at once and sent to the worker in order against the engine's version, so typing never waits for WASM. Command and format edits are computed on the engine's text and rebased over edits typed meanwhile, so both sides always hold the same text. The single undo stack lives in the store (CodeMirror's own history is off); an undo step is one minimal edit back to the earlier text, whatever pane made the change. The snapshot (view, diagnostics, tokens) is published when the worker has caught up.
- **Files** (A-18) go through a `StudioHost`: the desktop shell's `gembarq-studio` plugin (native dialogs, save with a BLAKE3 expected-hash check and atomic rename, a watcher on the open file with a polling fallback), the File System Access API in browser dev mode, or memory in tests. A save over a disk version Studio has not loaded is refused as a conflict. The WASM engine is built for the web by `scripts/build-wasm.mjs` and loaded in the worker; the Studio CSP adds `'wasm-unsafe-eval'` (A-19).
- **Updates** (A-77): the desktop app asks GitHub's REST API for the latest release three seconds after it starts, and once a day while it stays open. The author can turn that off. Pre-releases are never offered. A newer version is told once, in a message, and stays marked on Help. The window shows what is new as plain text, fetches the installer that fits how Studio was installed (`-setup.exe`, `.msi`, `.AppImage`, `.deb`) and compares it with `SHA256SUMS.txt` of that release, again right before it runs. Only then **Restart and update** appears; it asks about unsaved changes, and the new Studio opens the same app. `-setup.exe` and AppImage need no administrator; `.msi` and `.deb` ask for one. All of it is in the Rust shell: the page has no network, and it never passes an address, a file name or a version. Requests carry nothing about the author, the PC or the app. **Only Studio does this.** Gembarq Instancer and the apps on client PCs never ask GitHub: apps are updated through their package source (§11.6), and each site decides about the Instancer.

### 8.2 Sync strategy options

| Option | How it works | Pros | Cons |
|---|---|---|---|
| **A. AST + canonical printer + comment attachment** | Studio edits an AST; the text is regenerated by a printer; comments are attached to the nearest node by heuristics | Simple model; formatting always canonical | Comments drift or get lost under heuristics; any visual edit can reformat the whole file (noisy diffs); hand-formatting is lost |
| **B. Lossless CST + surgical edits** | Text is the truth; each visual edit becomes a minimal text replacement on CST node ranges | Perfect preservation; minimal diffs; one undo stack | Inserted snippets need formatting; more engine work |
| **C. JSON project model as truth, text exported** | Visual model is canonical; `.gembarq` is generated | Easiest IDE work | Two sources of truth; text edits are second-class; breaks "Git-diffable DSL" as the authoring medium. **Rejected.** |
| **D (Recommended). B + subtree formatting** | Lossless CST is the substrate; each semantic edit command rewrites **only the affected node's text range**, and the canonical formatter runs **only on the new or changed subtree** (using the surrounding indentation) | Comments and hand formatting elsewhere are byte-identical; diffs touch only edited lines; full `fmt` remains available | Edit engine needs careful tests (property-based) |

**Recommendation: D** (D-02). This is the approach used by rust-analyzer assists and Biome code actions. It is proven for exactly this "structured edit over lossless text" problem.

### 8.3 Edit engine contract (`gembarq-edit`, exposed via `gembarq-wasm`)

The TypeScript types are generated from `crates/gembarq-edit` (`schemars` → `edit.v1.schema.json` → `@gembarq/ir-types/edit`, D-25), so the shapes below are a summary; the generated file is normative (A-13, A-14).

```ts
interface Engine {                                       // gembarq-wasm `Engine` (JSON in/out)
  open(uri: string, text: string): Snapshot;
  applyText(uri: string, baseVersion: number, edits: TextEdit[]): TextResult;        // from CodeMirror
  applyCommand(uri: string, baseVersion: number, cmd: EditCommand): CommandResult;    // from visual panes
  format(uri: string, range?: Span): { ok: true; edits: TextEdit[] } | Rejected;     // edits only; document unchanged
  build(uri: string, sourceFile: string): BuildPayload;                               // same payload as build_json
  resolve(uri: string, node: NodeRef): Span | undefined;
  nodeAt(uri: string, at: number): NodeRef | undefined;                                // text → visual selection
  symbolAt(uri: string, at: number): SymbolInfo | undefined;
}

type TextEdit = { from: number; to: number; insert: string };                         // = CodeMirror ChangeSpec
type TextResult = { ok: true; snapshot: Snapshot } | Rejected;
type CommandResult =
  | { ok: true; title: string; edits: TextEdit[]; snapshot: Snapshot; select?: NodeRef }
  | Rejected;
type Rejected = {
  ok: false;
  reason: "stale_version" | "invalid_target" | "would_not_parse" | "text_has_errors" | "unknown_document";
  message: string;
};

type EditCommand =
  | { kind: "insert_widget"; parent: NodeRef; index: number; widget: WidgetSpec }
  | { kind: "move_node"; node: NodeRef; newParent: NodeRef; index: number }        // index counts siblings without the node
  | { kind: "delete_node"; node: NodeRef }
  | { kind: "set_prop"; node: NodeRef; prop: string; exprSrc: string | null }       // widget, behavior, station `title`; null = remove
  | { kind: "upsert_state_field"; scope: "global" | { station: string }; field: StateFieldSpec }
  | { kind: "upsert_behavior"; scope: "app" | { station: string }; behavior: BehaviorSpec }
  | { kind: "upsert_api"; api: ApiSpec; config?: StateFieldSpec }                    // settings with exprSrc null are removed, others kept; config = value to declare or replace (A-49)
  | { kind: "upsert_endpoint"; api: NodeRef; endpoint: EndpointSpec; decls: string[]; apiSettings: SettingSpec[] } // decls = new `type`/`enum` declarations (A-49)
  | { kind: "insert_event"; scope: "app" | { station: string }; index: number; event: EventSpec }
  | { kind: "insert_stmt"; block: NodeRef; index: number; stmtSrc: string }          // action / sub-event
  | { kind: "replace_stmt"; node: NodeRef; stmtSrc: string }                          // edit an action in place (A-20)
  | { kind: "set_trigger"; event: NodeRef; triggerSrc: string }
  | { kind: "set_condition"; node: NodeRef; condSrc: string | null }                 // event guard, `when`/`else when` branch, match-arm pattern
  | { kind: "add_branch"; node: NodeRef; condSrc: string | null }                    // `else when`/`else` on a sub-event, an arm on a `match`
  | { kind: "set_policy"; event: NodeRef; policy: PolicySpec }
  | { kind: "rename_symbol"; symbol: { at: number } | { node: NodeRef }; newName: string } // scope-aware, file-wide
  | { kind: "apply_fixit"; diagnostic: string; fixIndex: number };                   // diagnostic = DiagnosticView.id

type Snapshot = {
  version: number;
  parseOk: boolean;
  view: ViewModel;           // JSON projection: stations → widgets/events/state with NodeRef + spans
  viewVersion: number;       // version the view was built from (older than `version` while parseOk is false)
  diagnostics: DiagnosticView[]; // syntax (code "syntax") + semantic; each has an `id` and fix-it titles
  semanticTokens: number[];  // flat [from, length, type, modifiers] quadruples; legend from Engine.legend()
};
```

- **Offsets.** The Rust engine takes an `OffsetEncoding`. `gembarq-wasm` uses **UTF-16 code units** for every edit, span and token, so JavaScript string APIs and CodeMirror use them directly (Thai text is common in apps). `gembarq-c` and Rust tests use UTF-8 bytes (A-13).
- **NodeRef = semantic path + version**, e.g. `station:ShopFloor/layout/#banner` or `station:ShopFloor/events/2/body/0`. Path segments: `app`, `config/<f>`, `global/<f>`, `enum:<E>[/<Variant>]`, `type:<T>`, `api:<A>[/<endpoint>]`, `[station:<S>/](behaviors|events)[/<name or index>]`, `station:<S>/(title|local[/<f>]|layout[/#<id> | /<i>]*)`, and statement bodies `/body/<i>`, `/branch/<k>` (`0` = the `when` block, `k ≥ 1` = the k-th `else`), `/arm/<k>`. Widgets with `#id` and labeled events have stable paths. Paths with an index segment are valid only for their `version`: commands against them at another version are rejected with `stale_version`, and the UI re-resolves (A-14).
- **Every command is validated:** each source fragment (`exprSrc`, `stmtSrc`, trigger, guard, type) must parse on its own as exactly one node of the expected kind, so a fragment cannot close a block or add items. The engine then re-parses the result and refuses commands that would create a syntax error (`would_not_parse`). Semantic errors are allowed but reported, the same as when typing. While the text itself has syntax errors, every command is refused with `text_has_errors` (§8.4).
- **Minimal edits.** Only the affected node's range is rewritten, and the formatter runs only on the new or changed subtree at its real indentation and column (`format_node_at`). A new prop that pushes an argument list past 100 columns re-flows that list only. Deleting a node removes its line(s) and the comments directly above it; a block left empty becomes `{}`. A moved node keeps its exact text at the same depth and is formatted when its depth changes. `replace_stmt` formats the new statement at the old one's indentation. Trigger, condition and branch edits re-format the enclosing event, sub-event or match arm, so a header that grows past 100 columns wraps exactly as `fmt` would (A-20). Returned edits have common prefixes and suffixes trimmed.
- **Single undo stack at the text level:** visual undo equals text undo. CodeMirror receives the `TextEdit[]` as one transaction tagged with the command `title` ("Insert Button #run"); undo replays the inverse edits.
- **Rename** works across the file through HIR resolution (widgets, labels, state fields, types, enums and variants, apis and endpoints, behaviors, stations). It is refused if the new name is already declared in that scope, or if, after renaming, the symbol's references are not exactly the renamed tokens (capture by a shadowing name) or the file gains semantic errors. Rename changes only the name tokens and does not re-flow lines.

### 8.4 Text with syntax errors

While the text has parse errors, the visual panes show the **last good snapshot as read-only**, with a message "Text has errors — fix to resume visual editing" (a floating card since A-63) that links to the first error (D-03). The resilient parser still gives partial trees for highlighting and diagnostics. External edits (VS Code, `git pull`) are picked up by a file watcher in the Studio shell, then go through `applyText` as one undoable "Reload from disk" step, and the cursor is restored by semantic path where possible (`nodeAt` before, `resolve` after). If the document has unsaved changes, Studio asks first (Reload / Keep mine) (A-18).

### 8.5 Live Preview & REST Mock Simulator

- 1-click **Preview** builds IR in the worker and boots the runtime in the iframe with `MockHost`. No network: `MockHost` implements `HostBridge` entirely in TS. The iframe (`preview.html`) talks to Studio only through `postMessage`; an edit reaches the running app by itself (A-41; before, it marked the preview stale until **Restart**, A-24).
- Scenarios live in `<app>.mocks.json` next to the source. They are **never** included in packages. Studio's scenario editor checks the file as you type, applies it to the running preview, and saves it next to the source (desktop).

```jsonc
{
  "scenarios": {
    "happy_path": {
      "Mes.login":  [{ "status": 200, "latency_ms": 120, "body": { "operator_id": "OP-17", "display_name": "Somchai" } }],
      "Mes.items":  [{ "status": 200, "body": [] }],
      "Mes.scan":   [{ "match": { "body.serial": "SN-FAIL*" }, "status": 200, "body": { "verdict": "Failed", "serial": "SN-FAIL1", "message": "Leak test failed" } },
                     { "status": 200, "latency_ms": 400, "body": { "verdict": "Passed", "serial": "SN-1", "message": "OK" } }]
    },
    "mes_down": { "Mes.*": [{ "fault": "timeout" }] }
  },
  "files": { "batch_ok.csv": "name,value,unit\nV_rail_3v3,3.31,V\n" },
  "config": { "refresh_every": 5000 }
}
```

- An SSE endpoint's rule may script the stream: `"Tools.log": [{ "events": [{ "delay_ms": 150, "data": { … } }, { "error": "…" }], "keep_open": false }]`. Without a rule the stream opens and waits for injected events. `files` values are the file text; `config` gives preview values for the `config` block (required keys without one get placeholders) (A-23).

- **A made-up REST resource** (A-64): a rule `{ "collection": "orders" }` lets the collection of that name answer, whatever the method. `"collections": { "orders": { "path": "/orders", "key": "id", "rows": […], "new": {…}, "answer": { "items": "$rows", "total": "$total" } } }` lists (fields as filters, `q`, `sort`, pages), reads, creates, changes and deletes, with 404, 405, 409, and 412 when `If-Match` is not the row's `version`. Changes are kept until Preview closes or that part of the file is edited.
- **Preview answers like a client PC** (A-48):
  - An endpoint without cases in the current scenario gets a made-up answer that fits its declared type (`runtime-core` `sampleWireValue`), and the starting scenario file is filled the same way, so a new app's calls work before anyone writes a mock. Once the scenario has a case for the endpoint, a call that fits none of them gets no answer, and the Timeline says so (A-73).
  - The endpoint's `timeout` counts: a slower answer is `Err(Timeout)` when the timeout is up. `retry` works as in §10.4 (safe methods or `idempotent`, after a timeout, network fault or 502–504, waiting `backoff`, then twice as long); one rule answers every try. A `timeout` *fault* still comes at once, or after its `latency_ms`, to keep testing quick. Any status outside 200–299 is `Err(Status)`.
- **Preview shows what happened** (A-50):
  - **In the Event Sheet**, the steps, branches and answers of each event's last run have a check mark, and the event says how often it ran. A folded line names the problem that happened. The marks belong to the text the app was built from: an edit hides them until Preview runs it. The runtime reports steps with `onStep` (event and action spans, and the branch or answer taken); nothing is computed when no one listens, as in the Instancer.
  - **In the Timeline**, a line about a call opens to show what was sent (method, path, headers, body) and what came back (status in words, body, number of tries, whether Preview made the answer up). Values of headers that look like keys are hidden, and tokens are never shown. This lives in Studio's memory only (the last 200 calls, 20,000 characters per body): it is not in the log, the host's log or **Copy** (§10.11).
- The simulator panel can switch scenarios live, force the next response (200/4xx/5xx/timeout/network error), and set latency. It can inject `scan("SN-123")`, hotkeys (`F1`–`F12`, `Escape`), file picks, drops and watcher events, and SSE messages. It shows the **runtime trace** (triggers, policy decisions such as *dropped* or *queued*, actions, requests, teardown).
- Injections act on the runtime: a scan goes to the first `KeyInput` with a `wedge` (station, then app), a hotkey to every `KeyInput` that lists it, a drop to the station's first `FileDropZone`. The trace shows simulator activity (`mock:response`, `mock:aborted`, `mock:sse`, `mock:dialog`, `inject`) next to the runtime's own events (A-24). Trigger rows name what fired as the source does (`badge.changed`, `change local.lot`, `Button#3.click` for a widget without an `#id`), and a click on one selects the handler that ran, or else the widget, behavior, field or station it names; the trace stays open (A-32).
- **A smoother authoring loop** (A-41):
  - **Edits apply live:** a moment after typing stops, the preview builds the new text and the running app takes it over on the **same screen**: start and screen `enter` events do not fire again, and global and local fields keep their values where the field still exists with the same shape (same primitive type, enum, record keys; `none` fits anything). Running events stop; the mock host keeps its files, scenario and latency, and the Timeline reads on with an "Edits applied" line. Text that does not compile leaves the last good version running ("Has errors · running the last good version"). **Apply edits live** (saved in the layout as `liveApply`) turns this off; then "Text changed" offers **Apply edits**. **Restart** still starts over from the first screen. Scenario changes apply the same way. Runtime: `RuntimeOptions.resume` (`RuntimeResume`: station, globals, locals by name) and `snapshotState()`; channel message `apply`.
  - **▶ runs one event:** each Event Sheet row has a ▶ button. It opens Preview (starting it, or applying the newest text), and runs that handler as if its trigger had fired: its conditions and policy apply, and no other handler hears it (`GembarqRuntime.runHandler`). A trigger that hands values to the event (`scan(code)`, `hotkey(key)`, `dropped(files)`) first asks for them in a small form, prefilled from conditions such as `key == Key.F12`; a `change` event gets the field's current value. A screen event runs only while the preview shows that screen; otherwise, and when the conditions are not met, Studio says why. Sheet row *i* is handler *i* of its scope in the IR.
  - **Diagrams fit the window** when they open, down to a size whose text can still be read (a very wide swimlane scrolls instead), and fit again when the window or panel resizes until the user zooms. **Double-click** (or Enter on a selected box) opens a step's event in the **Event Sheet**, scrolled to and selected; boxes outside events open their code. The details bar offers **Open in Event Sheet** and **Show in code**.
- **Real test servers** (A-52, the "Live API (dev)" mode of D-01; desktop only). The author can send real requests to a **non-production** server while making the app.
  - **Test server…** (Inspector, on a server) keeps, per app file and `api`, an address, how to sign in (nothing, a key in a header, a bearer key, or a user name with a password) and the author's confirmation that no real work runs there. Studio can't check that claim; the form warns when the address is the app's own. This is saved in `test-servers.json` in the user's Gembarq folder (owner-only on Unix), never in the project. The page never gets the key back, and the key is dropped when the scheme, host or port changes. `env:` and `file:` keys are refused.
  - **Try it on a test server…** (on a request) asks for the values, sends the request once and shows the answer, and says which field the app could not read. The answer can become the example that describes the request (§8.1, A-49), or a mock answer.
  - **Live mode…** in Preview sends the running app's calls to the test servers the author picks. Only `GET` and `HEAD` are sent until **Also send requests that change data** is ticked; the rest are answered by the simulator, and the Timeline says so. Uploads, streams and answers that are files stay simulated. While it is on, Preview has an orange frame and a "LIVE" pill, and the badge over the app says TEST SERVER. Live mode is never saved: it starts off, and Stop or opening another file turns it off (Restart keeps it).
  - **Keep as mock answer…** puts a real answer into a scenario of `<app>.mocks.json`, matched by the values that were sent, after the author has read it and replaced private data.
  - **From an OpenAPI file…** adds the picked requests and their types from an OpenAPI 3 or Swagger 2 file in JSON, with the server's names, headers, lists after `?`, web forms and uploads (A-64). Studio reads the file only: it follows no links and does not use the server address in it.
  - **How requests are sent:** the frame has no network and only asks Studio (`live`, `live_cancel`, `live_answer` messages); Studio asks the Rust command `live_request`, which uses the Instancer's own HTTP engine (§10.4) with an allowlist of that one address. TLS is checked, redirects are not followed, proxies are not used, and an answer is at most 4 MiB. Rust checks the test server, the confirmation and the change rule again on every request. A key that an answer repeats is replaced by "(hidden)" (keys of 6 characters or more). Studio's log gets the request's name and status only.
- **Easy on the first try** (A-53, Studio only): someone who has never seen Studio gets a working app in a few clicks.
  - **Welcome screen:** one large button, **Make your first app**, then **Start from a screen** (picture cards: Counter, Sign in, Scan and confirm, List and details, New app) with **New project…** and **Open…**. Recent files and unsaved work show only when there are some.
  - **Make your first app:** a five-step guide (put a button on the screen, give it words, say what happens, try it, keep it). A ring marks the next thing to click and follows the author through panels and lists; a step can be skipped. The guide sits over the outline so the screen stays free.
  - **Blank screen:** "What goes on this screen?" offers five pieces and the finished screens. Choosing a finished one fills the screen and keeps its name.
  - **Ready pieces:** a new piece gets a name events can use (`button`, `text_box`), a width when it goes in a grid, and an input also gets a label and a value that keeps what is typed. Adding it is one undo step. The first piece of a blank screen is put in a `Grid`.
  - **Quick bar:** a picked widget shows a small bar with its words, its main event (**When pressed…** opens the sheet and asks what should happen), its width in a grid, and **Remove it**. The bar never covers another widget. Words worked out from values are edited in the Inspector only.
  - **Less on the screen:** the outline starts with Screens, uses plain headings (App values, Servers, On the screen, What happens) and leaves out empty groups; **Add to the app** offers what is missing. The simulator shows the controls the app uses and keeps the rest under **More to try**. **Compact** and **Shortcuts** are in the status bar. The Event Sheet opens on the screen when the app has no events of its own.
- **Popups** (A-54): the action list offers **Show a popup with an OK button**, **Ask with a popup and buttons**, **Show an alert that is hard to close** and **Show an alert that needs a code** (§9.12). Each is a fill-in form: how it closes, its colour, title, message and buttons. An ask has one row per button in the sheet ("If “Scrap it” is pressed"); renaming a button renames its row, and adding or dropping a button adds or drops one. In Preview popups work as on a client PC, simulated scans included.
- **Looks and colours** (A-55): **Look** in the Layout toolbar (and in the Inspector of the app) shows every theme (§10.8) as a small picture, grouped by colour and then by style (A-59); one press changes the app's `theme`, and the standard look removes the line. The quick bar of a widget that has a `tone` offers its colours as dots.
- **Pictures, icons and own colours** (A-70): the widget list has a **Picture button**; its quick bar opens the choice of a picture. The quick bar of a piece that takes an icon shows all icons with a search by meaning, also in the author's language. The colour panel offers ready colours of one's own, those the app uses already, and any other. **Look** starts with the app's main colour and corners. The Inspector keeps what only changes the look under **Style**.
- **Studio's own look** (A-55): **Appearance** in the top bar has Light, Dark and Automatic, and seven colours. They are kept on this computer and never touch the app being made.
- **Languages** (A-68): **File → Languages…** shows every text of the app next to its translation, grouped by screen, and says how many are missing. Enter keeps a translation and goes to the next text. A translation that drops or invents a value is refused there. **Add a language** offers the usual ones and takes any other code. Words that only a server or a file knows are added at the bottom. **Translate…** in the right-click menu of a piece shows its texts only. The Preview has a choice of language in the Simulator, and Publish says when texts are missing.
- **Studio's own language** (A-69): the palette menu in the top bar and the welcome screen offer English and Thai. The choice is kept per user and changes everything at once, also the sentences of the Event Sheet, the diagrams, the names of settings and the compiler's messages in Problems; the open file, its undo steps and the preview stay as they are. It has nothing to do with the languages of the app (A-68): code, names, the texts of the app, generated docs, logs on the client PC and `gembarq-c` do not change with it. A text without a translation shows in English.
- **Right-click menus** (A-67): a right-click on something, or Shift+F10 or the menu key when it has the focus, shows what can be done with it. The menu names the thing in its first line, marks it, and stays inside the window. Its rows do what buttons and keys already do.
  - **A piece on the canvas:** what happens when it is used, **Make a copy** (also Ctrl+D), move it (left, right, up or down, as it looks there), pick the box around it, show it in the code, remove it. The empty canvas offers a widget, a screen, the zoom and all screen sizes. The Inspector does not open, so the screen does not move under the menu.
  - **A copy of a piece** stands right after it, with everything in it, under names of its own (`qty` → `qty2`). A box to fill in gets a value of its own, and the rest of the copy uses that value. Events stay with the original. It is one step to undo.
  - **A row of the outline:** open it, add to it, rename it, move it, show it in the code, delete it. After a delete, a message offers **Undo**. The only screen of an app cannot be deleted.
  - **An event or a step in the Event Sheet:** try it, change it, copy it, move it, fold it, show it in the code, delete it. An answer or an "Or if" can be shown in the code or deleted.
  - **Text** being typed, the code editor and marked text keep the browser's own menu (Copy, Paste). Anywhere else the desktop app shows none: the browser's has Reload, which would lose unsaved work.
- **Calm and in order** (A-63, Studio only): nothing in Studio blinks, jumps or lies on something else, in a window from 1024 × 640 up.
  - **Movement:** what opens, closes or changes its size or place glides there in 0.2 s: the columns and the bottom panel, rows of the outline and the Event Sheet, the marks on the canvas. Dragging an edge follows the pointer at once. With **reduce motion** set on the computer nothing glides.
  - **While an edit is applied** the canvas keeps showing the last picture with its marks and quick bar until the new one is ready. Settings stay usable, and what is typed meanwhile is kept.
  - **Settings keep their places** while one piece is picked. A value that is set or removed no longer sends its row to another part of the Inspector; the usual order (settings in use first) is made when a piece is picked.
  - **Messages** are cards that float over the work instead of bars that push it down, above the bottom panel when that is open. Good news leaves by itself (3.5 s, more for a longer text); errors and questions stay. "Text has errors" waits 0.7 s, because half-typed code is wrong at every word.
  - **Small windows:** every toolbar is one row. With less room it first drops words, then puts the screen sizes into one menu, then leaves out zoom (Ctrl + scroll still works). Columns give way to the middle, which keeps at least 380 × 220, and get their saved size back with the room. An outline row shows its name before its type.
  - **Menus and dialogs** behave alike: one marked row, moved by the arrow keys and by the pointer; Escape closes the one on top from anywhere; the focus goes back to where it was. A dialog taller than the window scrolls under its buttons.
  - **Tips** have Studio's own style, show the keys apart from the words, and never lie over a panel that the button opened.
  - **Suggestions** keep one width and place while the choice moves.
- **Play** (A-71): the top bar has **Play** (F5, also starts again), **Pause** (F7), **Stop** (F8) and a menu with **Play this screen** (F6), whatever part of Studio is open.
  - **A window of its own:** the app opens in a window whose inside is exactly the chosen size (1280 × 800 at first), so the author sees what an operator sees and can drag it smaller. The title says the size. The window opens where the author last left it, can stay in front, and says **Paused** when it is. Closing it stops the app, **Stop** closes it, and closing Studio closes both. The menu can put the app back **inside Studio**, as before A-71.
  - **Preview is then the control room:** simulator at the left, **Servers** and **Tests** at the right. The Event Sheet, the Timeline and applied edits (A-41) follow the app in the window as they did the one inside Studio.
  - **Play this screen** starts at the screen on the canvas. The app start does not go to another screen then.
  - **Pause** stops timers, delays, answers on their way and taps. Going on continues where the app was.
  - **How:** one page (`preview.html?play=<id>`) and one message format for both places. The window talks to Studio over a `BroadcastChannel` that has a random name for each run. A browser opens it with `window.open`; the desktop shell with `play_open`, `play_focus`, `play_resize` and `play_close`, which only Studio's own window may call. The played window may call no command of the shell.
- **Made-up servers without JSON** (A-72): the **Servers** tab lists every request of the app with its cases, top to bottom. The first case that fits answers.
  - **A case** has a condition in words ("When serial starts with “SN-FAIL”"), what the server does (answers with a status and a body, is too slow, cannot be reached, is not allowed), how long it takes, how many calls it answers, and a name. It can be switched off, moved, copied, or **used for the next call** only. A case that can never have a turn says which one is in its way.
  - **Ready-made cases:** not found, not signed in, not allowed, already there, wrong data, too many requests, a server problem, no answer in time, no connection, an empty list, a long list, and one that fails twice and then works. A new scenario can start as "Server is off", "Server is slow", "Not signed in" or "Fails at first".
  - **Rows** of a made-up REST resource (A-64) are a table to fill in (**Data** tab, A-73), and a resource can be made from the requests an app has.
  - **From a call to its case:** a call in the Timeline names the case that answered, and **Change this answer** opens it.
  - **The file stays the same kind of file:** a rule may have `"name": "…"`, `"off": true` and `"times": 2` (answers two calls, then the next case that fits does). **As text** shows the file. A change reaches the running app at once.
  - **Network** in the simulator: at once, factory network (the standard), weak Wi-Fi, slow, losing every fourth try, and cable out. Its delay is added to that of the case. Delays vary, but the same way in every run, so a problem can be seen again. Tests of an app (A-66) always run at once.
- **Made-up servers without surprises** (A-73):
  - **Data tab:** the rows, the app's records (§9), the files of its folders and dialogs, and its settings, each as a table or form made from what the app declares. Rows show as they are **at the start** and, while the app plays, as they are **now**; those can become the start, or the start can be brought back. A cell knows its type: words from a list to pick, a tick for yes or no, `1,250` as a number. Rows copied from a spreadsheet can be pasted, with or without their titles. A table may be empty.
  - **Checks:** Studio compares every case, row, record and setting with the app and names what does not fit, with its place and, where one is certain, a button that mends it: a wrong or missing value, a case that never has a turn or waits for something the request does not send, an answer slower than the app waits, two rows with one key, a request or setting the app no longer has, a test with a scenario that is gone. The checks agree with how the runtime reads an answer. What would break the app is a fault (a dot on the tab); the rest are hints.
  - **Text:** a mistake in the JSON is told in plain words with its line, also a name that is there twice, and a press goes there.
  - **No lost work:** the servers have their own undo. Changes that are not saved count as changes of the app: the title, the question before leaving, Save and crash recovery (A-33) include them. **Save as…** takes the servers and tests along. A file that somebody else changed is not written over; the author loads it or keeps theirs. A renamed scenario is renamed in the tests with the next Save.
  - **Like a real server:** a key is never given twice, also after a delete. An edit leaves the rows, counts and files alone that it does not touch, and a call that waits for its answer still gets it.
- **Pictures and fields in place of JSON** (A-74):
  - **One press per request:** each request says in words and a picture what it does for now: **Works**, **Nothing there** (an empty list), **Says no** (with a reason such as *Not found*), **Too slow** or **Off**. A server has the same switch for all its requests. A switch counts until it is put back. It is not written to the file, so playing with it cannot break a prepared answer, and **Put all back** ends all of them.
  - **Who answers first:** the answer picked for the next call, then the switch, then the cases of the scenario, then the made-up answer. A switched request is not sent to a test server either (A-52). Recording a test (A-66) ends the switches, because the test could not know them.
  - **Answers are forms:** an answer, a condition and what to send show the fields the app declares, with a list to choose from, a tick, a number or a table. A field the app does not use says so. **Show as text** has the JSON.
  - **Try it** sends one request to the made-up server without playing the app. The fields start filled in, also with the key of a row that is there. The app and its rows do not notice. It leaves out the app's own headers and sign-in.
  - **Sent and Came back** read the same in the Timeline, under a request (**Last call**), after **Try it** and on a test server: the result in words first, then fields and tables.
- **Window frame** (A-55): the desktop shell has no system title bar. The top bar moves the window, a double press on it maximizes, and minimize, maximize and close stand at its right end, above any dialog. The panels are cards on one tinted frame. In a browser tab there are no window buttons.
- **PDFs and pictures** (A-56): a `PdfView` or `Image` has a **Choose a PDF…** (or picture) button in the quick bar and the Inspector. It lists the files of the app's `assets` folder and adds one from this computer: Studio copies it there, never over another file, and writes its name. Files added to an app that was not saved yet are written with its first Save. The Preview shows the real file; a PDF that a server would send is a made-up sample. A missing file is named next to the setting and before publishing. **Size and view** in the quick bar and the Inspector holds the height (Fill, Third, Half, Most, Whole, or pixels), how a document opens and the bar with buttons; the lower edge can also be dragged. Each choice is one step to undo (A-57). Other pieces have the same panel under **Size**: a width for small, medium and large screens, and a height for tables, logs and pictures. **All screens** shows the layout on all eight sizes at once and names what does not fit, with a button that fixes it where one change can (A-58).
- **Files and folders** (A-60): a file list, viewer or folder field works as soon as it is added: Studio adds the `Folder` and the value for the picked file, and pieces on one screen share them. The Inspector of a folder shows the lines each client PC needs in `instancer.toml`, ready to copy. For a folder that can be away (A-76) it shows an example of the file names, and the Simulator has a switch that takes the folder off the network. **Log files** is a finished screen to start from. The canvas shows a screen that is taller than the display as a whole, with a line where the display ends, and scrolls to a piece that is added or picked.
- **Publish** (desktop) = build + pack + sign → a folder or the LAN share (`LanFolder`). It signs with a dev key from the user's key folder (or leaves the package unsigned for dev stations), picks the next sequence for the package name in the target, refuses a rollback on the share, and writes `<name>-<sequence>.gembarq.pkg` atomically. Keys never reach the webview (A-25).

---

## 9. Event Sheet Runtime Semantics

These semantics are normative. They are implemented in `@gembarq/runtime-core` and pinned by `tests/conformance`.

### 9.1 Execution model

- **Single-threaded, run-to-completion segments.** A *run* is one execution of one handler for one trigger instance. It executes synchronously until its first suspension point (`await`, `wait`, or an async behavior action). The code between two suspension points is a **segment**, and segments are atomic: no other handler interleaves inside one.
- **Cooperative cancellation.** Each run has an `AbortController` linked to its scope. After **every** resumption and **before every** action, the interpreter checks `signal.aborted`. A cancelled run **never executes another action**, and its pending continuation result is discarded. Cancellation is **not observable** in DSL code: there is no `Err(Cancelled)` arm to write.
- **UI flush.** State writes in a segment become visible to Svelte as one batch at the end of the segment.

### 9.2 Scopes, tokens and epochs

```mermaid
flowchart TD
  Session["AppScope (session) — AbortController A, epoch 0"]
  S1["StationScope Login#1 — controller S1, epoch 1"]
  S2["StationScope ShopFloor#2 — controller S2, epoch 2"]
  R1["Run h3#17 — controller linked to S2"]
  R2["Run h5#18 — controller linked to S2"]
  RA["Run app h1#4 — controller linked to A"]
  Session --> S1
  Session --> S2
  S2 --> R1
  S2 --> R2
  Session --> RA
```

- Every station **entry** creates a new `StationScope` with a new controller and a monotonically increasing `epoch`. Re-entering the same station later is a new scope with fresh `local` state; nothing is reused.
- Linking does **not** rely on `AbortSignal.any()`, because availability differs between WebView2 and older WebKitGTK builds. `runtime-core` implements its own `linkSignal(parent, child)`.
- Every host operation carries `{ scope_id, epoch, run_id }`. The bridge drops any response or Channel message whose epoch is not live. This is a **second guard**, independent of the `signal` check.
- The Rust host mirrors the scopes (§10.3, `ScopeRegistry`). `gembarq_scope_close(scope_id)` cancels every host resource in that scope even if individual cancels were missed.

### 9.3 Trigger dispatch

1. Sources (behavior instances, widgets, lifecycle, `change` watchers) emit trigger instances into the **dispatcher FIFO**.
2. For each trigger, the dispatcher selects the subscribed handlers **in deterministic order**: station-scope handlers in source order, then app-scope handlers in source order (D-07).
3. Before each invocation it re-checks that the handler's scope is still **live**. For example, if a station handler ran `goto`, the remaining handlers of that old station are skipped, while app handlers still run.
4. The guard (`when` conditions on the `on` row) is evaluated **at dispatch time**. A false guard means the trigger is ignored for that handler, and that does **not** count against busy/queue.
5. The handler's concurrency policy decides what happens (9.4).

### 9.4 Concurrency policies

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Running: trigger (guard true)
  Running --> Idle: run completes / stops / faults
  Running --> Running: trigger + drop_if_busy (trigger dropped, trace "dropped")
  Running --> Running: trigger + queue (enqueue; overflow per policy)
  Running --> Running: trigger + cancel_previous (abort current run, start new)
  Running --> Idle: scope aborted (station.exit / app shutdown)
```

| Policy | Busy behavior | Typical use |
|---|---|---|
| `drop_if_busy` **(default)** | The new trigger is discarded and recorded in the trace as `dropped`. Optional operator feedback: `drop_if_busy(feedback: Cue.Warn)` (D-07). | Submit buttons, scans, polling ticks (no overlapping polls) |
| `queue(N, drop_newest\|drop_oldest)` (default `N = 16`, `drop_newest`) | FIFO. Each queued trigger runs after the previous run ends, with binders captured at enqueue time. Its `when` conditions are tested again at that moment, with the values of now; one that no longer fits is skipped and logged (A-48). The queue is cleared on scope abort. | Ordered processing of discrete inputs (e.g. log lines, batch files) |
| `cancel_previous` | Abort the current run (no further actions; in-flight host request cancelled), then start the new run immediately in the same dispatch step | Search-as-you-type, "latest selection wins" lookups. **W4005** if a non-idempotent request is involved |

- `busy` is true from the start of a run until it completes, stops, faults or is aborted. `label.busy` exposes it to widgets (e.g. `Button(busy: process.busy)` shows a spinner and blocks the click visually; the policy still protects against a click storm before re-render).
- Handlers with no suspension point finish within their first segment, so the policy is irrelevant for them.

**Values on the screen (A-61).** A value shown by a widget that cannot be worked out (a division by zero, an index past the end) shows as "–", only that part of the text, and the rest of the screen keeps working. The reason is logged once per visit of the screen as an `error` of the kind `screen`. In an event the same fault still stops the event.

### 9.5 Action semantics

| Action | Semantics |
|---|---|
| `set` / `reset` / `+=` / `-=` | Synchronous write; value semantics. Writing a different value enqueues `change` triggers (9.6). |
| `let` | Binds an immutable local name for the rest of the block. |
| `await <call>` | Suspension point. Starts a host operation tied to the run's signal. On resume: abort check, then epoch check, then continue. |
| `wait d` | Cancellable delay through the scope's timer service. |
| `when … else when … else` | First matching branch runs. Pattern bindings (`is Some(x)`) are scoped to the branch. |
| `match` | Exhaustive (§6.4). Arms are tried in order. |
| `for x in list` | Iterates over a **snapshot** of the list. Abort check before each iteration. |
| `goto S` | **Terminal.** Commits the run, then performs the transition (9.7). In a station run this also aborts the run itself (it is in the exiting scope). In an app run (e.g. F12 logout), the app run ends normally. |
| `stop` | Ends the run normally. |
| Runtime faults (integer divide by zero, Int out of safe range) | Abort the run, emit `app.error(err)`, show a dev toast. **No partial rollback**: writes already committed stay (D-06). |

### 9.6 `change` triggers

- `on change local.phase(old, new)` fires **after** the segment that changed the value ends (it is enqueued, not run inline). Multiple writes in one segment are coalesced: `old` is the value at segment start, `new` the final value, and nothing fires if they are structurally equal.
- Cascades (a change handler causing another change) are allowed up to depth 32 per external trigger. Beyond that, a runtime fault `change cascade limit` is raised. The compiler also warns about direct self-cycles.

### 9.7 Station transition algorithm (`goto B` from station A)

```mermaid
sequenceDiagram
  participant Run as Run in A
  participant RT as runtime-core
  participant Host as Rust host
  participant UI as runtime-svelte
  Run->>RT: goto B (terminal)
  RT->>RT: 1. A.state = exiting, stop routing triggers to A
  RT->>RT: 2. run A's station.exit handlers (synchronous only)
  RT->>RT: 3. A.controller.abort("station.exit")
  Note over RT: runs stop, queues cleared, timers cleared, listeners unbound (registered with signal)
  RT->>Host: 4. gembarq_scope_close(A.scope_id)
  Note over Host: cancel requests and SSE, stop watchers, delete scope temp files
  RT->>UI: 5. unmount A layout, dispose A behaviors
  RT->>RT: 6. drop A.local store (no reference retained)
  RT->>RT: 7. create scope B (new epoch), init B.local in declaration order
  RT->>UI: 8. instantiate B behaviors, mount B layout, bind handlers
  RT->>RT: 9. dispatch station.enter for B (may be async, under B's token)
```

- Steps 1–8 happen synchronously in one dispatcher step, so no trigger can observe a half-switched state. Triggers that arrive during the transition are routed to the new station only after step 8.
- `goto` to the **current** station is a full exit and re-enter (fresh `local`). This gives a clean "reset station" idiom.
- A `goto` issued by an app-scope handler while a station's `station.enter` run is still in flight cancels that run, as normal.

### 9.8 Behavior lifecycles

| Declared in | Created | Destroyed | Handlers bound to it |
|---|---|---|---|
| App `behaviors {}` | `app.start` (before the start station enters) | App shutdown or package reload | App handlers: session lifetime. Station handlers subscribing to app behaviors: bound at station enter, **unbound at station exit**. |
| Station `behaviors {}` | Step 8 of each entry | Step 5 of exit | Own station handlers only |
| Singletons (`audio`, `toast`, `alert`, `log`) | App start | App shutdown | — (actions only) |

A station-local `Timer` can never fire after exit: it is cleared in step 3, and any tick already queued is dropped by the liveness check.

### 9.9 Package reload

When a `PackageSource` announces a new verified package, Instancer applies it at the next **safe point** (D-21): the current station is idle (no busy handlers and no HTTP request in flight) and no key or pointer input has arrived for 30 seconds, or the station switches. The host verifies the new package without accepting it (no anti-rollback write) before it announces `update_available`; `pkg_apply` then shuts the running package down and the next `boot` fetches, verifies and accepts it (A-11). A reload is a full app-scope teardown, and globals are reset. Persisting selected globals across reloads is a post-v1 option.

### 9.10 Determinism & testing hooks

`runtime-core` accepts an injected `Clock` and `HostBridge`. Conformance tests run IR plus a scripted timeline (`t=0 scan("A")`, `t=5 scan("A")`, `t=300 http_resolve(1, 200, …)`, `t=310 goto`) and compare the **trace** exactly (`trigger`, `policy:dropped`, `action:set local.phase`, `host:request#1`, `scope:abort epoch=2`, `host:result_ignored#1`).


### 9.11 Guided input (`InputFlow`, A-31)

An `InputFlow` walks the operator through its `steps` in order. Exactly one step is **active** (unlocked and focused); earlier steps are **done** (read-only, marked ✓) and later steps are **locked** (disabled and dimmed). The rules, implemented by `InputFlowController` in `runtime-core`:

- **Confirm.** Enter on the active step (or a click on a `Button` step, or `next()`) checks the value: a `TextInput` must be non-empty, no longer than `max_length` and match `pattern`; a `NumberInput` must be a number within `min`/`max`; a `Select` must have a choice; `Toggle` and `Button` are always complete. A refused value keeps the step active, marks it invalid and shakes it (no sound). An accepted value moves to the next step. Confirming the last step emits `completed` and leaves the flow done until `restart()`.
- **Auto-advance.** With `auto_advance` (on the widget, else the flow's default), a step moves on by itself once its value is complete; for a `TextInput` with `max_length` that means exactly that length. The move waits 60 ms after the last change and re-checks the value, so a barcode scan is never split across two fields; a new keystroke cancels it.
- **Back.** Backspace in an empty active field (and on a `Select`, `Toggle` or `Button` step) reopens the previous step, one step at a time (`back_on_empty: false` turns this off; `back()` always works). Escape and Shift+Tab never move the flow.
- **Kept values.** Going back remembers the reopened step's value. If it is confirmed unchanged, the later steps keep their values and Enter walks through them. If it changed, every later step is emptied (reset to its declared initial value) except steps marked `keep_value: true`.
- **Reopen by click.** Off by default. With `reopen_done: true`, focusing a done step reopens it with the same kept-value rule.
- **Skipped steps.** A step that is hidden (`visible: false` on it or a container) or disabled (`enabled: false`) is skipped in both directions.
- **Restart.** `restart()` empties every step except `keep_value` ones, makes the first available step active and emits `step_changed(1)`.
- **Events and focus.** `step_changed(step)` carries the 1-based number of the new active step. On station enter, focus goes to the first `autofocus: true` widget, else to the active step of the station's first flow; afterwards each step change focuses the new active step. The confirming Enter is consumed, so it never clicks the `Button` that receives focus.
- **Scanners.** A `KeyInput` wedge scan can fill a step (`set local.badge = code`) and call `flow.next()`; with `auto_advance` a scan typed into the field moves on by itself.

The renderer shows the step number in a chip before the label (a lock when locked, ✓ when done), the `hint` or a default hint under the active field, `enterkeyhint="next"` / `"done"` and a numeric keyboard for digit-only patterns. Studio shows numbered step badges on the canvas and a "Try a value" tester for `pattern`.

### 9.12 Popups (`alert`, A-54)

An `alert` call stops its event until the operator has closed the popup. There are five, by what closes them:

| Call | Closes with | Gives back |
|---|---|---|
| `await alert.show("Title", "Message")` | one press on **OK** (or Escape) | — |
| `await alert.ask("Title", "Message", ["Scrap it", "Keep it"])` | a press on one of its buttons | the text of that button |
| `await alert.choose("Title", "Message", options, current)` (A-81) | a press on one of the options, or the cross or Escape | `Some(text)`, or `None` when nothing was chosen |
| `await alert.hold("Title", "Message", "Button")` | holding the button for 3 seconds without a break | — |
| `await alert.unlock("Title", "Message", [config.leader_code])` | a code from the list, scanned or typed | the code |

`hold` and `unlock` are the **hard** ones: no single press, key, scan or press beside the popup closes them. A last argument `Tone.…` sets the colour (`Info` for `show` and `ask`, `Danger` for the hard ones). The rules, implemented by `AlertQueue` in `runtime-core`:

- **Buttons.** `ask` has one to three buttons with different, fixed texts, because the event's rows name them (E2051).
- **A list to choose from (A-81).** `options` is any `List<String>`, written in place or from a value, so its length is not limited; a long one scrolls. `current` marks what is set now and is where the arrow keys start. A list written in place must not be empty (E2051); one from a value that is empty shows that there is nothing to choose. The answer is an `Option`, so the compiler asks for the row for "closed without a choice".
- **The app waits, the machine does not.** While a popup is open, widget events, hotkeys and scans do not reach the app. Timers, answers from servers, file events and `change` triggers still run.
- **Scans.** A scan goes to `unlock` as a code. On any other popup it is not used, and the popup says so and shakes. A focused popup has no button selected, so the Enter a scanner types presses nothing; its buttons rest for 350 ms, so a double tap on the button that opened it presses nothing either.
- **One at a time.** Popups from several events queue; a hard one stands in front of the others.
- **The event decides.** When its event stops (the screen is left, `cancel_previous`, the app closes), the popup goes away and the event does not go on. While a popup is open its event is running, so a new package waits (§9.9).
- **No code set up.** `unlock` with an empty list, or only empty codes, would lock the PC for good. It then closes like `hold` and writes an error to the log.
- **Log.** Opening and closing are logged with the kind and the time it took. Titles and codes are not: a title can hold a value from the app.

**A popup with the app's own fields (A-81)** is a widget, `Popup#note(title: "Note") { … }`, because its content belongs in the layout, where Studio draws it. Events call `note.open()` and `note.close()`, and `on note.shown` / `on note.closed` tell when that happened. It does not hold up an event: it is a part of the screen that lies above the rest. While it is open the pieces below it cannot be reached with the mouse or the keyboard; scans of a `KeyInput`, hotkeys, timers and answers go on. The cross and Escape close it unless `closable: false`. Leaving the screen closes it. In Studio's Layout it is drawn below the line where the screen ends.

`unlock` keeps people from closing an alert out of habit. It is not a login: the codes are in the app's config on the PC, and anyone who has a code can use it. An Instancer from before A-54 refuses a package that uses `alert` (`Alert@1` in `requires`), so update the client PCs first.

### 9.13 Parts of a record station (A-82)

Most station apps do the same thing: lock the lot, scan a unit, ask the server, save, next unit. These parts take over what every one of them had to write by hand, so that such a station is a few events that read like the work instruction.

- **`LockPanel#lot { … }`** holds fields that stay for many units. Its button locks them (**Lock values**) and opens them again (**Change**). Locked fields are grey and cannot be changed, also not by a scan; events may still set their values. It does not lock while a field of it is empty or not right: the field is marked and named. `lot.lock()`, `lot.unlock()`, `lot.locked` and `lot.missing` (the label of the first empty field, or `none`) are for events. The values are ordinary `local` fields. Those of a locked panel are kept while the app runs and are there, locked, when the screen opens again; a restart forgets them.
- **Messages in a `StatusBanner`.** `info.info("…")`, `ok`, `warn` and `fail` show a message with its colour, icon and sound (`sound: false` for none), in the language of the screen; `clear()` and leaving the screen bring back the banner's own `text`.
- **`field.focus()`** puts the cursor in an input or on a button. The text of the field is selected, so the next scan replaces it. After Enter in a field that is not part of an `InputFlow` its text is selected too.
- **`capitals: true`** on a `TextInput` turns what is typed into capital letters and leaves out spaces at the ends. The app has the clean text at once; the field shows the space that is being typed.
- **An answer for another text.** A `submit` event of a field with `cancel_previous` stops as soon as the operator changes that field, so an answer that arrives late never counts for the unit that was scanned next.
- **`await store.add(…)`, `export`, `save` … as a line of its own.** Before A-82 a `Result` had to be matched (E2005). Now one of a file or a record may stand alone: on `Err` the operator sees the reason and the event stops there; a Save dialog that was closed stops it without a message. A server's answer must still be matched, because what to do then is the app's to say.
- **`has(list, item)`** tells whether a list has an item.
- **Compatibility.** An app that uses one of these asks for the host capability `blocks`, or `popup` for `Popup` and `alert.choose`; older Instancers refuse it. Other apps keep their digest.

---

## 10. Instancer Host: Tauri v2 IPC, Behaviors & Plugins

### 10.1 Structure

> **Naming (A-46).** The program on the client PC is **Gembarq Instancer**; a **station** is a screen of an app (`station Name { … }`). Its machine config is `instancer.toml` with `instancer_id`, its log `instancer.log`, its folder `apps/instancer-tauri`, its crate `gembarq-instancer` and its host types `Instancer`, `InstancerHost` and `InstancerConfig`. A PC set up before A-46 keeps working: `station.toml` is read when there is no `instancer.toml` beside it, `GEMBARQ_STATION_TOML` still points to the file, and `station_id` is read as `instancer_id`. The bundle identifier is now `com.gembarq.instancer`, so the new installer installs beside the old Gembarq Station rather than over it (uninstall the old one), and the log folder moves with it. The signed package format keeps its reserved `targets.station_selector` key unchanged.

- `apps/instancer-tauri/src-tauri` is a **thin adapter**. It builds the Tauri app, registers a single internal Tauri plugin `gembarq-host`, and maps each command onto `gembarq-host` services. The target is under 500 lines of Rust in this crate.
- `crates/gembarq-host` holds all logic (Tokio, reqwest, notify, rodio) behind traits. It is fully testable with `cargo test` against `examples/mock-server`. The boot sequence, `BootInfo`, OS-drop registration, Save As copies and package update checks live in `gembarq-host::instancer` (`InstancerHost`), so the adapter only adds windows, native dialogs, `Channel`s and the asset scheme (A-12).
- The webview gets only `@gembarq/host-bridge`'s `TauriHost`, which wraps `invoke('plugin:gembarq-host|…')` and `Channel`s. `runtime-core` sees only the `HostBridge` interface.

### 10.2 Boot sequence

1. Load `instancer.toml` (machine-wide; §10.11). Initialize logging from its `[log]` table (rotating files, levels per category, A-38). The folder is `[log] folder` if it can be written, else the OS log folder with a warning that says why, else no files: a log folder never stops the boot (A-75). A `[log]` table that does not parse stops the boot like any other config error; a `instancer.toml` that cannot be read at all leaves logging on its defaults and logs why.
2. Build the seams from config: `PackageSource`, `TrustVerifier`, `ApiTransport` (+ credential profiles).
3. `PackageSource.fetch` → `TrustVerifier.verify` (§11.4) → check `requires` (runtime range, behaviors, host capabilities) → resolve `config` keys (missing required key = boot error screen, not a crash).
4. Build the **network allowlist** from the manifest's declared APIs plus the resolved `base_url`s.
5. Show the window. The webview loads the bundled runtime (`tauri://` assets). It calls `boot` → `BootInfo { ir, trust: { level, keyIds }, configView, assetsBase, package, stationId, kiosk, transport, language? }`, or a `BootError { stage, message, stationId?, configPath }` that the Instancer shows on an error screen with a Retry button. Package assets (audio, images) are served through a custom URI scheme at `gembarq-asset://localhost/<digest hex>/<path>` (`http://gembarq-asset.localhost/<digest hex>/<path>` on Windows, where WebView2 maps custom schemes to `http://<scheme>.localhost`); a request for another package's digest gets 404 (A-10).
6. `runtime-core` starts the app scope (`app.start`), then enters the `start` station.
7. If `trust.level == DevUnsigned`, a persistent **"UNSIGNED DEV PACKAGE"** pill is shown in Instancer chrome. The runtime enforces it and app code cannot hide it.

### 10.3 IPC catalogue (`plugin:gembarq-host|…`)

| Command | Args → Result | Streaming (`tauri::ipc::Channel`) |
|---|---|---|
| `boot` | `()` → `BootInfo` | — |
| `scope_open` / `scope_close` | `{ scope_id, parent }` / `{ scope_id }` → `()` | — |
| `http_request` | `HttpRequestSpec` → `HttpResult` | optional `Channel<HttpProgress>` (upload/download bytes) |
| `http_cancel` | `{ req_id }` → `()` | — |
| `sse_open` / `sse_close` | `SseSpec` / `{ stream_id }` | `Channel<SseEvent>` (`message`, `error`, `closed`) |
| `dialog_open` | `{ scope_id, filters, multiple }` → `Option<Vec<FileHandle>>` | — |
| `dialog_save_as` | `{ scope_id, file: HandleId, suggested_name, filters }` → `SaveOutcome` | — |
| `file_read_text` | `{ file: HandleId, max_bytes, old_page? }` → `String`; `old_page` names the code page for text that is not Unicode (A-60) | — |
| `watch_start` / `watch_stop` | `{ scope_id, watch_key, pattern, stable_ms, mode }` | `Channel<WatchEvent>` (`file_ready(FileHandle)`, `error`) |
| `audio_play` | `{ cue }` → `()` | — |
| `log` | `{ level, fields }` → `()`; `fields.category` is `app`, `screen`, `event` or `api` (anything else is `app`), `fields.msg` is the line; the rest are written as key=value pairs, secrets redacted (A-38) | — |
| `pkg_status` | `()` → `PackageInfo` | `Channel<PkgUpdate>` (`update_available` / `rejected`) |
| `pkg_apply` | `()` → `()` (shuts the package down; the webview then calls `boot` again) | — |
| `drop_subscribe` | `()` → `()` | `Channel<DropEvent>` (`{ x, y, files }`, physical pixels) |
| `records_load` | `{ scope_id, file, limit }` → `{ rows, count }` (newest rows first; A-44) | — |
| `records_append` | `{ file, row }` → row count (A-44) | — |
| `records_read_all` | `{ file }` → rows, oldest first (A-44) | — |
| `file_create_text` | `{ scope_id, name, text }` → `FileHandle` in the scope temp dir, for `dialog_save_as` (A-44) | — |
| `folder_list` | `{ scope_id, folder, pattern?, subfolders, limit }` → `{ path, chosen, can_choose, total, files, problem? }`, newest files first (A-60) | — |
| `folder_choose` / `folder_default` | `{ folder }` → `true` when the operator chose a folder in the native dialog / `()` (A-60) | — |
| `folder_save` | `{ folder, file_id? or line?, name, into, keep }` → `{ name, waiting }`: the name inside the folder, and how many files wait on the PC (A-60, A-76) | — |
| `folder_make` | `{ folder, name }` → the name of the new folder (A-76) | — |
| `folder_check` | `{ folder }` → `{ reachable, waiting, problem? }`, after at most 5 seconds (A-76) | — |
| `document_open` | `{ scope_id, source }`, a file handle or a name in the package's `assets/` → `{ id, name, size }` (A-56) | — |
| `document_read` | `{ id, offset, length }` → raw bytes, at most 4 MB at a time (A-56) | — |

**ScopeRegistry (Rust):** `HashMap<ScopeId, ScopeEntry { cancel: CancellationToken, children: Vec<ScopeId>, resources: Vec<ResourceId>, temp_dir: PathBuf }>`. Every request, stream, watcher and file handle is registered under the scope id that created it. `scope_close` cancels the token (all in-flight futures `select!` on it), closes streams, stops watchers and deletes the scope temp dir. Closing the app scope closes everything.

### 10.4 HttpClient pipeline (Rust)

```text
HttpRequestSpec { req_id, scope_id, api: "Mes", endpoint: "scan", method, path: "/scans",
                  query, headers, body: Json | Form | Multipart{parts: [Json | Text | FileHandle]} | None,
                  response: Json | Bytes | File | Unit, timeout_ms?, retry? }
  → resolve api profile (base_url from instancer.toml/config — NOT from the webview)
  → join URL: base_url + relative path; reject absolute URLs, "..", "//", scheme/host changes  (E: Denied)
  → allowlist check (scheme + host + port + path prefix)                                        (E: Denied)
  → ApiTransport.send(PreparedRequest + auth from credential profile, cancel token)
  → retry policy: only idempotent methods (GET/PUT/DELETE, or endpoint `idempotent = true`),
    on Timeout/Network/502/503/504, exponential backoff with jitter; optional Idempotency-Key header
  → decode by response kind: JSON (size cap) | Bytes (cap) | File (stream to scope temp dir) | Unit
  → map to HttpResult = Ok{status, headers, body} | Err(HttpError)
```

- **Wire shapes** of every command follow `@gembarq/host-bridge` (camelCase fields, e.g. `reqId`, `scopeId`, `responseKind`). `Bytes` responses are base64 strings, `File` responses are a `FileHandle`. The host also has an `HttpError::Cancelled` for requests ended by `http_cancel` or `scope_close`; the runtime has already dropped the run, so app code never sees it (A-7).
- **Typed decoding happens in TS** (`runtime-core`) against the IR type. A mismatch gives `Err(Decode(msg))` with a JSON-path message. Rust returns `serde_json::Value`.
- **Multipart upload streams from disk.** The webview sends a `FileHandle` id, and Rust streams the file body. File bytes never cross IPC. Downloads also stream to disk.
- **Large IDs:** JSON numbers beyond 2^53 are a decode error for `Int` fields. APIs with 64-bit IDs must be typed `String` (D-24).
- **Auth:** `profile("mes")` resolves to a host-side credential profile (static header, API key, Bearer from file/env, user name and password as `basic = { user, password }` (A-64), later CECI JWT). Secrets never enter the webview. `bearer(expr)` exists for APIs whose token comes from a login response stored in `global`. Studio flags it (W2026).
- **TLS:** rustls with `rustls-platform-verifier`, so internal CAs installed in the Windows certificate store or `/etc/ssl` are trusted. Optional per-profile `ca_file`. No "insecure skip verify" in release builds (D-14).
- **Proxy:** direct connections by default (factory LAN). Proxy is configured per profile only (D-15).

### 10.5 Files, dialogs, drag-drop

- **Handles, not paths.** Dialogs run in Rust (`tauri-plugin-dialog` is used from Rust and **not exposed** to the webview). Selected files become `FileHandle { id, name, size, mime? }` registered under the calling scope. The webview never gets raw path access, and there is no `fs` plugin.
- `save_as(file, name)` opens the native Save dialog and copies or moves the scope temp file to the chosen path. It returns `Saved(name)` or `Cancelled`.
- **OS drag-and-drop:** Tauri v2 intercepts file drops at the window level and delivers paths plus a position. The host registers handles under the most recently opened scope that is still open (the current station scope) and sends `{ x, y, files }` on the channel registered with `drop_subscribe` (A-9). `runtime-svelte` hit-tests the position against `FileDropZone` bounds (DPI-scaled) to fire `<zone>.dropped(files)`. In Studio preview, HTML5 drop is used instead, through `MockHost`.

### 10.5a RecordStore: records on the client PC (A-44)

- `RecordStore` (app or station scope) keeps records in a JSON Lines file, `<[records] dir>/<app folder>/<file>.jsonl`. The app folder is the app's name in lower case with other characters turned into `_`. `file` is a plain name (1–64 letters, digits, `-`, `_`), checked by the compiler (E2050) and again by the host, so the webview never names a path.
- `rows: local.records` binds a `local` or `global` `List` of a record type. That type sets the saved fields (by wire name, so `as "Column"` names a field) and the CSV columns. When the scope opens, the newest `show` rows (default 100) fill the list, newest first; `count` is how many the file holds.
- `add(row)` appends one line and syncs it to disk before it returns `Ok(())`, then puts the row at the top of the list. A half-written last line (power loss) is skipped and closed off by the next append. `export(name)` reads every row, builds a CSV in the runtime (UTF-8 with BOM, CRLF, timestamps as local `YYYY-MM-DD HH:mm:ss`, values that start with `=`, `+`, `-` or `@` prefixed with `'`), keeps it as a scope file (`file_create_text`) and opens the Save dialog.
- Rows saved before a field was added decode with that field's starting value (`""`, `0`, `false`, first enum variant). In Studio's Preview, `MockHost` keeps record files in memory for the session; `"records"` in the mocks file starts them.

- `await store.find("serial", value)` (A-82) reads the file and gives the newest record whose field has that value, or `none`. It looks in all records, also the ones that `show` leaves out. The field is written in quotes and must exist (E2050).

### 10.5b PdfView: documents on the screen (A-56)

`PdfView` shows a PDF, such as a work instruction. It is drawn by Mozilla's pdf.js, the viewer of Firefox, which is part of the Instancer and needs no network.

```text
PdfView#instruction(src: "wi/{local.part}.pdf", page: local.page)
```

| Setting | Meaning |
|---|---|
| `src: String` | Name of a PDF in the app's `assets` folder. It can be made from values. Paths outside the folder and web addresses are refused. |
| `file: File?` | A PDF from a server (`-> File`), a watched folder or a file dialog. While it has one, it is shown instead of `src`. |
| `page: Int` | The page shown, from 1. A binding works both ways: events can turn pages, and the app knows the page the operator is on. Another document starts on page 1. |
| `fit: String` | How a document opens. `"auto"` (standard) shows a whole page where it stays readable and fills the width on smaller screens; `"width"` and `"page"` always do the one (A-57). |
| `size: Size` | Height as a share of the window: `Size.Small` a third, `Size.Medium` half, `Size.Large` three quarters, `Size.Giant` all of it. Without `size` and `height` the viewer fills what is left of the window (A-57). |
| `height: Int` | A fixed height in pixels, drawn to the scale of the screen (§10.5c). It wins over `size`. |
| `toolbar: Bool` | Shows the bar with page, zoom, search, turn and larger view. `true` unless set. |

Triggers: `opened(pages)`, `page_changed(page)` and `failed(message)`.

- **Moving around.** Ctrl + wheel, a pinch, the buttons, `Ctrl` with `+`, `-` or `0`, and a double press zoom, up to 800 %, and keep the spot under the pointer in place. Dragging with the mouse, a pen or a finger moves the page; the wheel scrolls. `Ctrl+F` searches the whole document while the viewer has the focus. The larger view fills the app's area, below the trust bar and below popups.
- **One layout for every screen (A-57).** Without a height the viewer takes the rest of the window, below or beside the other widgets, and follows when the window or anything on the screen changes size. Where less than half of the window is left, as when a small screen stacks everything, it gets half and the app scrolls. A fit follows too, until the operator zooms; a double press or `Ctrl+0` goes back to how the document opened.
- **Sharp at every zoom.** Pages are drawn at the screen's own resolution. When a zoomed page would need too large a picture, pdf.js keeps a coarse one of the page and draws the part in view again at full resolution. Only pages near the view are kept.
- **Reading in pieces.** The host opens the document and hands out the bytes pdf.js asks for (§10.3), so a large file does not cross over as a whole. The document belongs to the scope of the screen and closes with it.
- **Nothing in a document runs.** Scripts, forms (XFA) and links to other sites are off. pdf.js runs in a worker from the Instancer's own files, without `eval` and without WebAssembly, so the CSP gains only `worker-src 'self'` and `connect-src 'self'` (§10.10).
- **Compatibility.** The widget asks for the host capability `pdf`; an Instancer from before A-56 refuses the package, so update the client PCs first.

`gembarq-c pack` and Studio's Publish pack the `assets` folder next to the app (250 MB at most, without hidden files and links); `--assets` names another folder. `Image(src: …)` reads the same folder.

### 10.5c One layout on every computer (A-58)

An app is written once and runs on an 800 × 600 panel PC as well as on a 2560 × 1440 screen. `runtime-svelte` does most of it; nothing in the IR changes.

- **Scale.** Text, buttons, gaps, padding and heights in pixels are meant for a 1366 × 768 screen and drawn with one factor from the size of the window: 0.9 at 800 × 600, 1 at 1366 × 768, 1.15 at 1920 × 1080, 1.29 at 2560 × 1440 (`(room) ^ 0.4`, from 0.9 to 1.6, where room is the smaller of width / 1366 and height / 768). It grows slower than the screen, so a large screen also shows more. Buttons and fields stay at least 40 pixels tall. `[window] zoom` in `instancer.toml` comes on top, for a PC that is read from further away.
- **Columns.** `span: { sm, md, lg }` uses `md` from 1024-wide screens and `lg` from 1280-wide ones. The columns change 16 pixels earlier (1008 and 1264), so a scroll bar does not turn a 1024 or 1280 screen into a smaller one. Before A-58 `lg` started at 1366, and a 1366 screen with a scroll bar lost it.
- **Narrow windows** (less than 768 wide). A piece with one number for `span` takes half of the row if that number is a quarter of the columns or less, and the whole row otherwise. Rows (`Flex`) wrap, unless they say `wrap: false`. A `span` with `sm` is taken as written.
- **Heights.** `DataTable`, `LogView` and `Image` have what `PdfView` has: `fill: true` takes what is left of the window, `size: Size.…` a share of it, `height` pixels. Pieces that fill below each other share what is left. Without any of them they are as tall as before. A table, a log or a list of files scrolls inside itself, so with `fill` it makes do with what is really left, down to 200 pixels (its titles and four lines); a `PdfView` or an `Image` that small is of no use and gets half of the window, as in §10.5b (A-78).
- **In the middle of the screen (A-78).** A screen that is one `Flex(direction: "column")` with `justify` is at least as tall as the window, so `justify: "center"` is the middle on every screen, and `"space-between"` puts the last piece at the bottom. Other screens are as tall as what is on them.
- **Locked fields (A-78).** A field with `enabled: false` or `readonly: true` has a grey background and quieter words, in every theme. The steps of an `InputFlow` keep their own marks.
- **Full screen (A-80).** `window = "window" | "maximized" | "fullscreen"` in the app header says how the app opens on a PC. `"fullscreen"` has no border, no title bar and no taskbar. F11 leaves it and comes back, unless the app uses F11 as a hotkey; the pointer at the top edge brings the bar with the window's buttons. `[window]` of the PC counts more (§10.11). Play in Studio opens the app the same way.
- **Words** break onto another line instead of running out of their button, badge or box, tabs wrap, and popups and messages stay inside the window.
- **Studio's check** (`checkFit`) looks at the real layout for pieces that run off the window, stick out over their neighbour, have words cut off, are too narrow to type in, or are tables that must be moved sideways. It sees the texts on the canvas, not the ones a server will send.

### 10.5d Folder, CsvReader and the file widgets (A-60)

For apps that find a tester's log, look inside it and keep a copy, with no server.

- **`Folder`** names a folder (`folder: "tester_logs"`; letters, digits, `-` and `_`, E2053). Where it is stands under `[folders]` in `instancer.toml` of each client PC (§10.11), so one package works on every PC. A PC without the entry shows what is missing instead of an empty list. The newest `show` files (200) are listed when the screen opens, on `refresh()`, and again and again with `every`; `pattern` and `subfolders` choose which.
- **Another folder is optional twice.** The app offers it (`choose: true` on a `FileList`, a `FolderField`, or `logs.choose()`), and the PC allows it unless its entry says `choose = false`. The operator picks it in the native dialog; it is used until **Usual folder** is pressed or the app starts again, so the next shift finds the usual one.
- **The webview never gets access by path.** It names a folder and gets file handles (§10.5); `path` is text to show. Listing never follows links, goes at most 8 folders deep and looks at no more than 200,000 entries, so a wrong folder cannot hang the app.
- **Saving** (`save(file, name)`, `save_text(text, name)`) needs `write = true` on the PC. Nothing is ever replaced: a second `run.csv` becomes `run (2).csv`, and the name used is the answer. Characters that Windows does not allow in names are turned into `_`.
- **A folder that can be away** (A-76). A share goes away when the network does, and an app can deal with that in two ways.
  - *By itself:* `when_away: "keep"` puts what is saved in the PC's outbox (§10.11) and sends it once the folder is back, oldest first, also after a restart. The save answers `Ok` with the name it will have. `"fail"`, the usual way, answers `Err` at once.
  - *By the author's rules:* `reachable` and `waiting` in any condition, `on logs.away` and `on logs.back` when it changes, and `await logs.check()` to look now. The runtime looks every 5 seconds, and only for an app that uses one of these.
- **Names** (A-76): `prefix` goes in front of every file name. `new_folder: "day"` (`"month"`, `"year"`) saves into `2026-12-26`, by the PC's own clock and calendar. The last argument of a save, `into`, names a folder below that. `make_folder(name)` makes one, and `add_line(line, name)` adds to a file, which is the one case where a file changes. A folder that an operator pointed at is saved to directly: nothing waits for it.
- An app that uses none of this asks for nothing new. One that does requires the host capability `away`, so an older Instancer refuses it instead of losing files.
- **`CsvReader`** reads a file into a list of a record type. The fields' names (`time as "Time"`) are looked up in the title line, wherever that line is: testers often write a few lines above it. It finds the separator (`,` `;` tab `|`), and reads decimal commas and the usual ways to write dates. When a column is missing or a value does not fit, the answer is `Err` that names the line and the column, and the rows stay as they were.
- **Text:** UTF-8 and UTF-16 (with its mark) are recognised. Other bytes are read as the code page that Windows used before, by the language of the PC (`windows-874` for Thai).
- **Widgets:** `FileList` (search, today, last 7 days, ticks for several files, arrow keys; `picked(file)` on a press and `file_opened(file)` on a double press or Enter), `FileView` (any text file with line numbers, search, `highlight` words in red, `follow` for a file that grows; of a long file the end), `FileField` (a Browse button) and `FolderField` (which folder is used).
- `File` has `modified: Timestamp?` and `folder: String` (inside the listed folder).
- In Studio's Preview the folders are in memory. `"folders": { "tester_logs": { "SN-1.csv": "…" } }` in the mocks file fills them; a folder without an entry has made-up files, whose columns fit the app's `CsvReader`.

### 10.6 FileWatcher

- The `dir` must reference a `config` key whose value comes from `instancer.toml`'s `[watch]` allowlist. The webview cannot watch arbitrary paths.
- `mode: native` uses `notify`. `mode: poll` scans every N ms. **Network shares (SMB/NFS) do not deliver reliable change events**, so `auto` picks poll for UNC or mounted network paths (D-20).
- **Stability (`stable_ms`):** a file is reported `file_ready` only when size and mtime have been unchanged for `stable_ms`. On Windows the host also checks that it can open the file without a sharing violation (the writer has closed it).
- **Reading is not a change.** Whoever watches a folder also reads it, and Linux reports that a file or folder was opened. `watch_folder` in `gembarq-host` therefore leaves out events of opening and reading; without that a watcher wakes itself up without end. The Instancer and Studio's watcher on the open file both use it.

### 10.7 KeyInput (webview side)

- **Hotkeys are window-scoped** (`keydown` on `document`, capture phase). Covers `F1`–`F12`, `Escape`, `Enter`, and combos. No OS-wide hooks (D-10). Browser defaults that conflict (F5 reload, F12 devtools, Ctrl+P) are suppressed in Station.
- **Wedge scanner capture** uses a small state machine:
  - **Prefix mode (recommended, deterministic):** the scanner is programmed with a prefix character or sequence (e.g. `F9` or `~`). After the prefix, keystrokes are captured into the buffer with `preventDefault`, so they never reach a focused input, until the suffix (`Enter`/`Tab`) arrives.
  - **Timing mode (fallback):** a burst with inter-key gaps ≤ `max_gap` and length ≥ `min_length` ending with the suffix counts as a scan. If an input had focus, the characters the burst typed into it are removed retroactively (input value restored to the pre-burst snapshot).
  - **Layout independence:** decoding uses `KeyboardEvent.code` (physical key), mapped through a US layout table, **not** `KeyboardEvent.key`. A scanner on a PC whose active input language is **Thai** would otherwise produce Thai characters instead of `SN-123` (D-09).
  - The buffer is cleared on station exit, on window blur and on timeout.

### 10.8 AudioCue, Toast & Alert

- **AudioCue plays in Rust (`rodio`)** (D-11). Built-in `pass`, `fail`, `warn` and `info` cues are compiled into Gembarq Instancer; packages can override them with assets. Playback is non-blocking and the latest cue pre-empts the previous one. This avoids webview autoplay policies (WebView2 requires a user gesture; WebKitGTK depends on GStreamer plugins).
- **Toast** is webview-only (`runtime-svelte`): a queue with a maximum of 3 visible, severity colors plus icons (not color alone), and long-lived errors that need a click to dismiss.
- **Alert** (A-54) is webview-only too: `AlertDialog.svelte` draws `runtime.alert` as a modal `alertdialog` over the station, which is `inert` meanwhile. It stands under the trust pill, which app code cannot cover, and under toasts. The rules are in §9.12.
- **Themes** (A-55): `descriptors/themes.json` is the one list: six dark themes (`industrial-dark`, `midnight`, `forest`, `ember`, `plum`, `graphite`), four light ones (`industrial-light`, `sky`, `mint`, `paper`) and two high-contrast ones, plus the tone colours for dark and for light. Eight more have a style of their own (A-59, below). The renderer's CSS (`themes.generated.css`) and the names Studio shows are generated from it. A test checks that text keeps a contrast of at least 4.5:1 on its surface in every theme. `Tone` has nine values: `Neutral`, `Info`, `Success`, `Warn`, `Danger`, and `Teal`, `Violet`, `Pink`, `Orange`, which carry no meaning of their own. `Neutral` wears the theme's own surface. An unknown theme name is **W2052**; at run time it shows the standard look, so a newer app stays readable on an older Instancer.
- **Styles** (A-59): `style` of a theme says how things are drawn, next to its colours. `standard` has outlined boxes and filled buttons. `retro` has raised buttons, sunken fields and title bars (`retro-grey`); `terminal` has typewriter letters and thin lines (`retro-green`, `retro-amber`); `minimal` has no boxes, only thin lines and space (`minimal-light`, `minimal-dark`); `sign` has solid bars, thick lines and bold letters, like the signs in a station (`sign-black`, `sign-blue`, `sign-yellow`). The rules are in `styles.css` of the renderer. A style keeps the sizes that decide the layout, so an app fits the same screens in each of them, and what shows a state (an active step, a hard alert) looks the same. The app file names only the theme; the compiler and the IR do not know styles.
- **Own colours, corners, pictures and icons** (A-70): an app's header takes `color` (its main colour) and `corners` (`square`, `soft`, `round`; the sizes are in `themes.json`), on top of any theme. Widgets that have a `tone` also take `color`, which is used instead. An author gives one `#rrggbb`; the renderer works out the words on it, its edge and its background from the theme (`own-look.ts`), moving a colour towards white or black only as far as 4.5:1 needs. A `Button` takes `picture` (a file in `assets`) or `icon`, with `picture_at`, `picture_size` and `wide`; `icon` is also on `Panel`, `Tab`, `Heading`, `Text`, `Badge` and `StatusBanner`. The 61 icons are line drawings in `descriptors/icons.json`, so an app with icons needs no file and no network. A button always has its `text`: with `"only"` it is read out, and it is shown when the picture is missing. A `format` in the widget descriptors (`color`, `icon`, `picture`, `pdf`) says what a text setting holds; a wrong colour or icon is **W2054**. No host capability is asked for: an older Instancer shows a plain button in the theme's colours.
- **Window frame** (A-55): in a window the Instancer draws a slim title bar in the app's own colours: app name and version, the PC's name, and the window buttons. The app is laid out below it in a box its popups cannot leave, so the bar is always in reach. Kiosk mode has no bar.

### 10.9 Behavior plugin architecture

A behavior is **three coordinated artifacts**, versioned together:

| Part | Location | Content |
|---|---|---|
| **Descriptor** (compiler contract) | `crates/gembarq-behaviors/descriptors/<kind>.json` | kind, version, allowed scopes, props (types, defaults, `writes`, a one-line `doc` shown as Studio help, A-33), triggers (binders), actions (args, result, `async`, `idempotent`), expressions, `host_capabilities` |
| **Runtime module** (TS) | `packages/runtime-core/src/behaviors/<kind>.ts` | `BehaviorDefinition { kind, create(ctx: BehaviorContext): BehaviorInstance }`. `ctx` provides `signal`, `emit(trigger, args)`, `host`, `clock`, `trace` |
| **Host part** (optional) | `gembarq-host` module, or a separate Tauri plugin crate for future hardware | Commands, plus resources registered in the `ScopeRegistry` |

```jsonc
// descriptors/Timer.json (excerpt)
{ "kind": "Timer", "version": 1, "scopes": ["app", "station"],
  "props": { "every": { "ty": "Duration?" }, "once": { "ty": "Duration?" },
             "autostart": { "ty": "Bool", "default": false }, "immediate": { "ty": "Bool", "default": false } },
  "triggers": { "tick": { "binders": [] } },
  "actions": { "start": { "args": [], "async": false }, "stop": { "args": [], "async": false },
               "restart": { "args": [], "async": false } },
  "expressions": { "running": { "ty": "Bool" } },
  "host_capabilities": [] }
```

- **Lifecycle contract:** `create` runs when the scope opens. The instance **must** register all listeners, timers and host resources with `ctx.signal`. `dispose` is called after abort. A shared test-kit (`behaviorConformance(kind)`) checks that nothing fires after abort.
- **Static linking only.** Instancer binaries include plugins at build time through Cargo features. There is no dynamic loading of native code. Manifests list `requires.behaviors: ["Timer@1", …]`, and Instancer refuses packages that need behaviors it lacks.
- **Post-v1 hardware example:** `SerialPort` = descriptor + TS module + `tauri-plugin-gembarq-serial` crate behind a `serial` feature. **No change to the compiler, runtime core or IPC core** is needed.

### 10.10 Tauri security & platform configuration

- **Capabilities:** one capability file granting only `gembarq-host:*` and minimal `core:window` permissions to the main window (its own title bar, A-55: move, minimize, maximize, close and read their state, with `core:event` listening). No `fs`, `shell`, `http` or `dialog` permissions for the webview.
- **CSP:** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' gembarq-asset: http://gembarq-asset.localhost data:; media-src 'self' gembarq-asset: http://gembarq-asset.localhost; font-src 'self' gembarq-asset: http://gembarq-asset.localhost data:; worker-src 'self'; connect-src 'self' ipc: http://ipc.localhost` (`'self'` in the last two is for pdf.js, A-56; the `http://gembarq-asset.localhost` form is the Windows spelling of the asset scheme, A-10). No remote origins. The runtime never uses `eval`.
- **Release hardening:** devtools disabled (`devtools` feature off). `tauri-plugin-single-instance` on. Optional kiosk mode (fullscreen, no decorations, close needs an admin hotkey).
- **Background throttling:** an Instancer window that is occluded or minimized must keep polling. Use the Tauri `backgroundThrottling: disabled` window option where supported, plus the WebView2 flags `--disable-background-timer-throttling --disable-renderer-backgrounding` through `additionalBrowserArgs`. Verify on WebKitGTK (D-19).
- **Linux:** WebKitGTK 4.1 (Ubuntu 22.04+/Debian 12+). Known workaround: `WEBKIT_DISABLE_DMABUF_RENDERER=1` on some GPU/driver combinations, settable from `instancer.toml`. Thai fonts must be installed (`fonts-thai-tlwg` / Noto Sans Thai), or bundled as package assets (D-13).
- **Windows:** WebView2 Evergreen runtime. Its distribution affects installer size (D-12).

### 10.11 `instancer.toml` (machine config; admin-owned)

```toml
# Windows: %ProgramData%\Gembarq\instancer.toml   Linux: /etc/gembarq/instancer.toml
instancer_id = "LINE01-ST07"       # this PC; `station_id` (before A-46) is still read
kiosk      = false
language   = "th"                           # A-68; optional, the language operators see first

[window]                                    # A-57; optional, the size is ignored in kiosk mode
width     = 1280                            # the size the program opens with, at least 480 x 360
height    = 800                             # never larger than the screen; centred
maximized = false                           # true: fills the screen, the taskbar stays
fullscreen = false                          # A-80; true: covers the taskbar too, without a border
                                            # Without these two, the app's own `window` counts.
zoom      = 100                             # percent, 50 to 300; also in kiosk mode (A-58)

[package]
source = "lan_folder"                       # local_file | lan_folder | static_http | (ceci_hub later)
path   = '\\fileserver\gembarq\packages\mes_station_rest'
poll   = "30s"

[trust]
mode     = "dev_key"                        # dev_unsigned | dev_key | (ca later)
keys     = ["dev:3f9a1c0e5b7d2a44"]         # key_ids
keystore = "trusted_keys.toml"

[config]                                    # values for the app's `config { }` block
mes_base_url  = "http://mes.local:8080"
refresh_every = "5s"

[profiles.mes]                              # referenced by auth = profile("mes")
transport = "direct"                        # direct | (ceci_mtls later)
headers   = { "X-Api-Key" = "env:GEMBARQ_MES_KEY" }
ca_file   = ""                              # optional extra CA

[watch]
allowed_dirs = { drop_dir = 'D:\Gembarq\inbox' }

[folders]                                   # A-60; the folders that `Folder` names
tester_logs = 'D:\Tester\Logs'              # the app reads here; operators may point at another one
log_archive = { path = '\\fileserver\logs', write = true, choose = false }

[records]                                   # A-44; optional
dir = 'D:\Gembarq\records'                 # default: %ProgramData%\Gembarq\records, /var/lib/gembarq/records

[log]                                       # A-38; every key is optional
level      = "info"                         # off | error | warn | info | debug | trace
folder     = 'D:\Gembarq\logs'              # `{instancer_id}` is this PC's ID (A-75); default: the OS log folder for com.gembarq.instancer
max_file_mb = 10                            # a file is rotated at this size (1 – 1024)
keep_files = 10                             # rotated files kept (1 – 1000)
format     = "text"                         # text | json (one object per line)

[log.categories]                            # overrides per category
api  = "debug"                              # app | screen | event | api | host
host = "warn"

[log.send]                                  # A-76; also send the lines to a shared folder
to         = '\\nas01\gembarq\logs'
prefix     = "{instancer_id}_"
new_folder = "month"                        # none | day | month | year

[outbox]                                    # A-76; files that wait for their folder
dir    = 'D:\Gembarq\outbox'                # default: %ProgramData%\Gembarq\outbox, /var/lib/gembarq/outbox
max_mb = 1024
```

**Windows and monitors (A-79).** Studio, its Play window and the Instancer place their windows with the same rules (`gembarq-host/src/screen.rs`, no Tauri): a window opens on the monitor it was left on, or on the main one when that monitor is gone; it is never larger than the room of its monitor (without the taskbar), and its title bar is always within reach. When a window is carried to a monitor with another density, its size in points is kept as long as the monitor has the room, made smaller when not, and it comes back on a larger one. What Studio cannot make fit by itself (a very small or very dense monitor) it draws smaller; **Appearance → Studio's size** sets 70 to 175 % by hand. Sizes are compared in the pixels of each monitor and converted with that monitor's own factor, because Windows reports positions of all monitors in one plane.

**Logging (A-38).** The log has five categories: **app** (the app's own `log.info/warn/error/debug("…")` calls), **screen** (app start, screen changes, boot and package problems), **event** (each event's start and end with its outcome and time, failures, events ignored while busy, dropped from a full queue or restarted, and events skipped because a condition was not met, with the event's `row` in the sheet and the number of the `condition` (A-48): info when a press or scan made nothing run or a queued event was skipped, else debug), **api** (each call's API, endpoint, method, status and time, or why it failed, with a warning that names the field when an answer does not fit its type (A-48); request and response bodies are never logged; Studio's Preview shows those of its made-up calls on screen only, A-50) and **host** (the Instancer's own Rust side). `boot` sends `logLevels` (every category but `host`), so the runtime does not even build a line the Instancer would drop. Unknown keys, levels and categories are config errors that list the valid choices. Fields whose names look like secrets (password, secret, token, api key, authorization, cookie, credential, private key; case, `-` and `_` ignored) are written as `[redacted]` at any depth. A text line reads `2026-12-20T08:30:00.042Z INFO  [api] Mes.login answered 200 in 42 ms api=Mes endpoint=login event=login method=POST ms=42 screen=Login status=200`. The app's `log.*` calls also go to the trace as `log` events; the automatic lines do not, so golden traces are unchanged.

**Where the log goes (A-75).** `{instancer_id}` in `folder` becomes this PC's ID, with `_` for characters that a folder name cannot have, so that PCs which share a folder never write the same file; any other `{…}` is a config error. `boot` answers with `logFolder`, and a failed boot also with `logProblem` when the configured folder could not be used; the window's bar and the error screen show them. Studio's window **Log files on the client PC** (Help → **Where logs go…**, and the Timeline) turns three choices, the place, how much to write and the space to use, into the `[log]` lines, shows the path and sample lines, and names mistakes such as a network drive letter. The choices are kept in Studio, not in the project: they belong to the PCs, not to the app.

**Sending the log to a share, and the outbox (A-76).** With `[log.send]` the local log stays as it is, and its lines also go to a shared folder, in one file per day. A shared folder in Studio's window writes `[log.send]` instead of `folder`, with the prefix and the dated folders. What cannot be sent waits in the **outbox**, a folder on the PC: per file its content and a label that says where it belongs. The label is written last and removed first, so a file that was cut off by a power failure is never sent as a whole one. A power failure during sending can make a line or file arrive twice, never lose it. A thread per folder sends, oldest first, and tries again every 10 seconds. The outbox never makes the configured folder: a missing one means that the share is away. When it is full, an app's save fails and the app is told, while old log lines make room for new ones.

---

## 11. `.gembarq.pkg` Envelope, Trust & Package Sources

### 11.1 Requirements

1. Domain separation via `context: "gembarq-pkg-v1"` **inside** the canonical signed bytes. This is the envelope's own string, not CECI's signing scheme (A-5).
2. An algorithm-agile signature array `[{ alg, key_id, sig }]`: Ed25519 now, ML-DSA-65 later, both side by side during transition, with no flag day.
3. An opaque payload digest `blake3:<hex>`. Signatures cover the **exact canonical manifest bytes directly** (pure Ed25519 / ML-DSA, not a pre-hash of the manifest).

### 11.2 File framing

```text
.gembarq.pkg  (all integers little-endian)
┌──────────────────────────────────────────────────────────────┐
│ magic        8 bytes  "GEMBARQ\0"                            │
│ format_ver   u16      1                                      │
│ flags        u16      0 (reserved)                           │
│ manifest_len u32  ─┐                                         │
│ manifest     bytes │  exact signed bytes = JCS(manifest)     │
│ sigs_len     u32  ─┐                                         │
│ signatures   bytes │  JSON array [{alg,key_id,sig}] (not signed) │
│ payload_len  u64  ─┐                                         │
│ payload      bytes │  deterministic tar (see 11.3)           │
└──────────────────────────────────────────────────────────────┘
```

- The manifest is stored as **exact bytes** and verified **as stored**, with no parse-then-reserialize before verification. After a signature succeeds, the verifier parses the bytes and **rejects non-canonical encodings** (re-encoding with JCS must reproduce the identical bytes). This removes JSON-ambiguity attacks such as duplicate keys or number forms.
- Signatures are outside the signed bytes, so a second (PQ) signature can be added later without re-signing or changing the manifest.
- The same envelope can be carried in JSON for HTTP APIs (`{ "manifest_b64": …, "signatures": […], "payload_url" | "payload_b64": … }`). The exact transport form is confirmed with CECI (D-18).

### 11.3 Manifest (signed) and payload

```jsonc
{
  "context": "gembarq-pkg-v1",
  "artifact_type": "gembarq.app-bundle",
  "schema_version": 1,
  "name": "mes_station_rest",
  "version": "0.1.0",
  "sequence": 12,                                   // monotonic per name; anti-rollback (enforced by policy, see 11.6)
  "created_at": "2026-12-16T08:53:05Z",
  "expires_at": null,
  "payload": {
    "digest": "blake3:9f2c…64 lowercase hex…",
    "size": 48213,
    "media_type": "application/vnd.gembarq.bundle.v1+tar"
  },
  "compiler": { "name": "gembarq-c", "version": "0.1.0", "ir_version": 1 },
  "requires": {
    "runtime": ">=1.0.0, <2.0.0",
    "behaviors": ["HttpClient@1", "HttpStream@1", "Timer@1", "KeyInput@1", "AudioCue@1", "Toast@1"],
    "host_capabilities": ["http", "audio"],
    "config_keys": ["mes_base_url", "refresh_every"],
    "profiles": ["mes"]
  },
  "network": { "apis": [ { "name": "Mes", "base_url": { "config": "mes_base_url" } } ] },
  "targets": { "station_selector": null }          // reserved for CECI targeting
}
```

**Canonicalization rules:** RFC 8785 (JCS). **No floating-point numbers** in the manifest (integers and strings only), which avoids JCS number-serialization edge cases. Timestamps are RFC 3339 UTC strings. Unknown fields: the verifier ignores fields it does not understand, but they stay covered by the signature.

**`requires.runtime`** (A-77) is `>=X.Y.0, <(X+1).0.0` for a package made by version X.Y.Z (`<0.(Y+1).0` for 0.x): a small fix of Studio does not ask for new Instancers. Instancer 1.x also runs packages made for 0.1, which 1.0 continues unchanged.

**Payload** is a deterministic tar: entries sorted by path, `mtime = 0`, `uid = gid = 0`, mode `0644`, no extended headers. It contains:

```text
ir.json               # JCS-canonical IR
assets/…              # PDFs, images, audio cues, fonts (optional): the folder next to the app
source/<app>.gembarq   # optional, see D-16
source_map.json       # optional
```

### 11.4 Sign & verify

```text
sign(manifest, keys):
  m = JCS(manifest);  assert manifest.context == "gembarq-pkg-v1"
  for k in keys: sigs.push({ alg: k.alg, key_id: k.id, sig: base64url(k.sign(m)) })   // Ed25519: RFC 8032 pure
  write framing(m, sigs, payload)

verify(pkg, policy):
  1. parse framing; enforce size limits (manifest ≤ 64 KiB, sigs ≤ 64 KiB, payload ≤ configured max)
  2. for each sig with a known alg and a trusted key_id: verify(sig, manifest_bytes)
     (unknown algs or unknown keys are skipped, not fatal)
  3. policy check: e.g. DevKey = ≥1 valid Ed25519 sig from a trusted dev key
     (future: threshold, or "both Ed25519 and ML-DSA-65" during PQ transition)
  4. parse manifest_bytes; assert JCS(parsed) == manifest_bytes (canonical form)
  5. assert context == "gembarq-pkg-v1" and artifact_type == "gembarq.app-bundle"
  6. assert blake3(payload) == payload.digest and len(payload) == payload.size
  7. assert expires_at (if set) > now; sequence ≥ last accepted sequence for name (unless allow_downgrade)
  8. return VerifiedPackage { manifest, payload, trust_level, valid_key_ids }
```

- `key_id` format: `<namespace>:<16 hex chars of blake3(public_key)>`, e.g. `dev:3f9a1c0e5b7d2a44`. CECI keys use their own namespace.
- **ML-DSA-65 readiness:** the `alg` registry in `gembarq-pkg` is a trait-object map (`"Ed25519"`, later `"ML-DSA-65"`). ML-DSA's FIPS 204 context string parameter will also be set to `gembarq-pkg-v1`.
- **Golden test vectors:** fixed seed keys, fixed manifest/payload, and expected bytes and signatures are committed under `crates/gembarq-pkg/tests/vectors/`. CECI verified the earlier `gigiui-pkg-v1` vectors byte for byte (2026-12-17); the vectors were regenerated for the rename to Gembarq (A-30) and need CECI to verify them again.

### 11.5 `TrustVerifier` implementations

| Impl | Behavior | UI |
|---|---|---|
| `DevUnsigned` | Accepts zero signatures. **Still** checks framing, canonical form, context and digest. | Persistent red/amber pill "UNSIGNED DEV PACKAGE". Refused when `GEMBARQ_ENV=production` or when compiled out by build feature (D-27) |
| `DevKeyEd25519` | Policy: ≥1 valid signature from `trusted_keys.toml` | Neutral "DEV-SIGNED · key dev:3f9a…" in About |
| `CaBacked` (CECI, later) | Chain to a CECI root, revocation, threshold or hybrid PQ policy | none |

`gembarq-c keygen` writes dev keys to the user profile (`%APPDATA%\gembarq\keys` / `~/.config/gembarq/keys`), never into the repo. Studio's signing setup (Help → Set up signing…) writes the same files there and can add a key to a PC's `trusted_keys.toml` (A-34). `.gitignore` covers `*.ed25519`.

### 11.6 `PackageSource` implementations & update flow

| Source | Fetch | Updates | Notes |
|---|---|---|---|
| `LocalFile` | read path | none | dev / USB |
| `LanFolder` | newest `*.gembarq.pkg` by `sequence` in the folder | poll interval | SMB: copy to local cache first, verify, then atomic swap; tolerate partial copies (verification fails → retry) |
| `StaticHttp` | `GET <url>` (+ ETag) | poll interval | Any static web server / artifact store |
| `StudioLivePreview` | IR pushed from Studio over a local IPC channel | push | Studio only; trust level `DevUnsigned` |
| `CeciHub` (later) | `GET /api/v1/stations/{id}/bundle` | SSE push | same envelope; no app change |

Instancer keeps a **last-known-good** cache, so it boots offline from the cache if the source is unreachable. The anti-rollback `sequence` high-water mark is stored next to the cache.

### 11.7 `ApiTransport`

`DirectHttp` (reqwest) applies the credential profile and TLS settings. It never follows redirects, because a redirect could leave the network allowlist; a `3xx` is returned as `Status`. Later, `CeciMtls` presents a client certificate from the OS store or TPM, mints and refreshes short-lived JWTs, and adds them. The DSL already expresses auth only as `profile("name")`, so swapping transports is a `instancer.toml` change.


---

## 12. Decisions Needed

> [!NOTE]
> **Signed off (2026-12-16):** All 29 decisions (`D-01`–`D-29`) are **pinned to their Recommended defaults** (recorded in [PROGRESS.md](./PROGRESS.md#1-12-decision-sign-off-log)). External operational confirmations noted in `D-09`, `D-12`, `D-13`, and `D-18` remain tracked as pre-PR checklists before their respective blocking PRs.

Each item below has its pinned decision in the **Recommendation (Pinned)** column. The "Blocks" column shows the first PR that depends on the decision. Items marked ⚑ were the key trade-offs reviewed during sign-off.

### 12.1 Language & tooling

| ID | Decision | Options | Recommendation (Pinned) | Blocks |
|---|---|---|---|---|
| ⚑ **D-01** | Studio shell | (a) Tauri desktop app with a browser dev/CI mode; (b) pure web app | **(a)**. Native file access and an external-change watcher; optional "Live API (dev)" preview through the Rust host to **non-production** profiles only, with an orange LIVE pill. The browser mode is used for Playwright in CI. | PR-14 |
| ⚑ **D-02** | Visual ↔ text sync | A (AST printer), B (CST surgical), C (JSON truth), D (CST + subtree formatting) | **D** (§8.2). Also: `.gitattributes` forces `*.gembarq text eol=lf`; the lexer accepts CRLF, the formatter emits LF. Full-file `fmt --check` in app repos is **optional** per repo (recommended on). | PR-02 |
| D-03 | Visual panes while the text has syntax errors | read-only last-good snapshot / best-effort editing of partial tree | **Read-only last-good snapshot** with a jump-to-error banner. Avoids corrupting text the user is mid-way through typing. | PR-14 |
| D-04 | Multi-file apps | single file / `import` of type and api modules | **Single file per app in v1.** `import` is reserved. Both reference apps are under ~250 lines. Revisit when an app passes ~1.5k lines. | PR-02 |
| D-22 | `Json` escape-hatch type | allow / forbid | **Allow**, read-only, with accessors `get(key) -> Json?`, `as_string() -> String?`, … and lint W2030 so untyped API shapes stay visible in review. | PR-05 |
| ⚑ **D-24** | `Int` range | 53-bit safe int / BigInt / i64 as string | **53-bit safe integer** (exact in JS/JSON). 64-bit IDs must be typed `String`. A literal out of range is a compile error; a decoded value out of range is `Err(Decode)`. | PR-05 |
| D-25 | IR → TS types | `ts-rs` / `schemars` → JSON Schema → TS / hand-written | **`schemars`**: the JSON Schema is also used to validate IR in Studio and tests. Generated TS is committed, and CI fails on drift. | PR-06 |
| D-28 | `change <place>` triggers in v1 | include (coalesced, post-segment) / defer | **Include** with the semantics in §9.6 (coalescing, cascade limit 32). Needed for clean "react to phase" logic without duplicated code. | PR-07 |
| ⚑ **D-29** | User-defined functions / lambdas | none in v1 / `fn` with pure expressions / callable labeled events (`run label`) | **None in v1**, so expressions stay total and the event sheet stays Construct-like. Known cost: small duplication (e.g. badge scan versus button sign-in). Candidate for v1.1: `run <label>(args)` to invoke a labeled event as a sub-routine under the caller's run and token. | PR-05 |
| D-23 | Node / pnpm pinning | — | Pin Node to the current LTS line in `.nvmrc` (local machine: **v26.8.1**) and pnpm through `packageManager`. **Corepack is no longer bundled with Node ≥ 25**, so CI and dev machines install pnpm with `npm i -g pnpm@<pin>` (or `pnpm/action-setup` in CI). Rust pinned to **1.97** via `rust-toolchain.toml`. | PR-01 |

### 12.2 Runtime semantics

| ID | Decision | Options | Recommendation (Pinned) | Blocks |
|---|---|---|---|---|
| ⚑ **D-05** | `station.exit` handlers | sync-only / async with a grace timeout | **Sync-only** (E4001). Exit is instant and deterministic. Best-effort "left station" server notifications belong in the next station's `station.enter` or an app-scope handler. | PR-05 |
| D-06 | Writes made by a run that is later cancelled | keep (no transactions) / transactional segments | **Keep.** Writes are committed per segment. Documented, and traced in dev builds. Transactions would hide real state from the UI mid-run. | PR-07 |
| D-07 | Dispatch order and drop feedback | station-first vs app-first; silent drop vs optional cue | **Station handlers first, then app handlers**, each in source order, with a liveness re-check. Drops are **traced**. An optional per-event `on_drop` cue (e.g. `drop_if_busy(feedback: Cue.Warn)`) gives the operator audible feedback on a rejected double scan. Queue default `N = 16, drop_newest`. | PR-07 |
| D-08 | `cancel_previous` around a non-idempotent request | warning / error | **Warning W4005**, escalatable to an error per project via `[lints]` in a future `gembarq.toml`. | PR-05 |
| D-21 | Applying a new package | immediately / next safe point / on restart | **Next safe point** (idle, or the next station switch). A full app-scope teardown, globals reset. A forced-immediate option is available from the admin hotkey. | PR-12 |
| D-26 | `File` values in `global` | forbid / allow with handle promotion | **Forbid** (E2012). File handles and temp files are owned by station scopes, which keeps teardown leak-free. | PR-05 |
| D-19 | Timer accuracy under window occlusion or minimization | JS timers + disable throttling / Rust-driven tick source | **JS timers in `runtime-core`** (virtual-clock testable) plus throttling disabled (`backgroundThrottling` + WebView2 flags). Fallback: switch the `Timer` behavior to a Rust tick source if the WebKitGTK soak test shows drift. A 30-min occluded soak test is in the PR-12 checklist. | PR-12 |

### 12.3 Host, platform & security

| ID | Decision | Options | Recommendation (Pinned) | Blocks |
|---|---|---|---|---|
| ⚑ **D-09** | USB-wedge scanner capture | prefix mode / timing heuristic / both | **Both, prefix recommended.** Program scanners with a prefix (e.g. `F9`) and an `Enter` suffix for deterministic capture that never leaks into focused inputs. The timing heuristic is the fallback for unprogrammable scanners. Decoding always uses `KeyboardEvent.code` with a US layout map, so a **Thai input language** does not garble scans. *Needs: an inventory of scanner models and whether IT can push a prefix config.* | PR-08 |
| D-10 | Hotkey scope | window-only / OS-global (`tauri-plugin-global-shortcut`) | **Window-only.** OS-global hooks would steal F-keys from other apps and are unnecessary while the Instancer has focus. | PR-08 |
| D-11 | Audio playback | Rust `rodio` / WebAudio | **Rust `rodio`.** No autoplay-gesture policy (WebView2) and no GStreamer dependency (WebKitGTK). Cost: ALSA dev libs on the Linux build. | PR-11 |
| ⚑ **D-12** | WebView2 runtime distribution (Windows) | `downloadBootstrapper` (default, needs internet) / `embedBootstrapper` (+~2 MB) / `offlineInstaller` (+~130 MB) / `fixedVersion` (+~180 MB) / `skip` | **`skip` in the installer + WebView2 Evergreen pre-provisioned by IT** (SCCM/Intune) into the base image. This keeps the ~10–15 MB target. Instancer shows a clear error if the runtime is missing. *Needs IT confirmation, especially for **Windows 10 LTSC** machines, which often lack WebView2, and for air-gapped lines.* Fallback: ship an `offlineInstaller` variant for those lines. | PR-12 |
| D-13 | Linux baseline & packaging | distro baseline; `.deb` / AppImage / rpm | **Ubuntu 22.04+ / Debian 12+ (WebKitGTK 4.1)**, ship `.deb` (managed fleets) + AppImage (ad hoc). X11 and Wayland both supported. Thai fonts as a package dependency (`fonts-thai-tlwg`) or bundled. *Needs: the actual distro mix on Linux stations.* | PR-12 |
| D-14 | TLS stack | rustls + platform verifier / native-tls (SChannel/OpenSSL) | **rustls + `rustls-platform-verifier`**: OS trust store (internal CA), no OpenSSL runtime dependency on Linux. Per-profile `ca_file`. **No insecure-skip-verify in release builds.** *Risk: legacy internal servers that only speak TLS 1.0/1.1 or weak ciphers will fail. They must be HTTP on the LAN or fixed.* | PR-11 |
| D-15 | HTTP proxy | ignore system proxy / honor WinINET/PAC / per-profile only | **Direct by default, per-profile `proxy` only.** Corporate PAC settings on Windows would otherwise send LAN traffic to a proxy unexpectedly. | PR-11 |
| ⚑ **D-17** | Credentials | host profiles (`auth = profile`) only / also in-DSL `bearer(expr)` | **Profiles preferred** (W2026 for `bearer`). v1 secret storage: `instancer.toml` values or `env:`/`file:` references, with the file ACL-restricted to admins/service. OS keyring (Windows Credential Manager / Secret Service) is post-v1, because Secret Service is often missing on kiosk Linux. | PR-11 |
| D-20 | FileWatcher on network shares | native / poll / auto | **`auto`**: poll for UNC/SMB/NFS paths, native for local disks, with `stable_ms` plus a Windows exclusive-open check. | PR-11 |

### 12.4 Packaging & trust

| ID | Decision | Options | Recommendation (Pinned) | Blocks |
|---|---|---|---|---|
| ⚑ **D-18** | Canonicalization and framing, aligned with CECI | JCS (RFC 8785) / canonical CBOR / custom; binary framing vs JSON envelope | **JCS, with no floats in the manifest; binary framing for `.pkg`** with an equivalent JSON form for HTTP (§11.2). Signatures are over the exact stored manifest bytes; the verifier rejects non-canonical bytes. *Needs: the CECI team to confirm canonicalization, `key_id` format, the base64url signature encoding and the ML-DSA context string.* Golden vectors are shared. | PR-10 |
| D-16 | Source in the package payload | include by default / opt-in / never | **Include by default** (`source/*.gembarq` + source map). These are internal apps, so this gives readable traces on Station and "open in Studio" from a deployed package. `--no-source` is available. | PR-10 |
| ⚑ **D-27** | `DevUnsigned` in release builds | allowed with pill / compile-time disabled in release / allowed unless `GEMBARQ_ENV=production` | **Allowed only when `instancer.toml` sets `trust.mode = "dev_unsigned"`**, always with the persistent pill, and **refused when `GEMBARQ_ENV=production`** is set machine-wide. Release CI artifacts also have a Cargo feature switch to compile it out for locked-down lines. | PR-10 |

### 12.5 Risk register (tracked, no decision needed now)

| Risk | Impact | Mitigation |
|---|---|---|
| WebView2 (Chromium) vs WebKitGTK rendering and API differences | UI glitches on Linux only | Use only baseline CSS and DOM APIs (no `AbortSignal.any`, no recent CSS features without fallback); visual smoke tests on both; nightly `tauri-driver` e2e |
| Resilient-parser and edit-engine complexity | Studio edits corrupt text | Property tests: random command sequences must always parse, and untouched ranges must stay byte-identical; fuzzing of the parser |
| `tauri-driver` e2e flakiness (msedgedriver version must match WebView2) | Flaky CI | Instancer e2e is nightly only; PR gating relies on `gembarq-host` integration tests + TS bridge mocks |
| Background throttling in occluded windows | Missed polls | D-19 soak test |
| Large DataTables (10k+ rows) on low-end PCs | Jank | Virtualized rows, cap and paginate via the API; budget: 60 fps scroll with 5k rows on the reference PC |
| SMB package folder partially copied | Boot or update failure | Verify-then-swap, last-known-good cache (§11.6) |
| Line-ending differences (CRLF checkout on Windows) | Different digests across OS | `.gitattributes` eol=lf; formatter emits LF; CI asserts identical IR digests on Linux and Windows |
| Scope creep toward hardware | Delays v1 | Plugin architecture (§10.9) keeps hardware strictly post-v1 |

---

## 13. Incremental PR Breakdown (Milestones U1–U5)

### 13.1 Test & CI strategy (applies to every PR)

**CI matrix:** `ubuntu-22.04` and `windows-2022`, required checks on every PR.

| Job | Commands | Notes |
|---|---|---|
| `rust` | `cargo fmt --check` · `cargo clippy --workspace --all-targets -- -D warnings` · `cargo test --workspace` | Linux installs `libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libasound2-dev` once Tauri crates exist (PR-12) |
| `wasm` | `node scripts/build-wasm.mjs` (cargo build for `wasm32-unknown-unknown` + `wasm-bindgen`, stamped with the hash of its Rust sources) + size budget (≤ 2 MB gz) | From PR-06; one build script since PR-29 (A-42) |
| `web` | `pnpm install --frozen-lockfile` · `pnpm -r typecheck` · `pnpm -r lint` · `pnpm -r test` (Vitest) | From PR-01 |
| `codegen-drift` | regenerate IR TS types + descriptor registry + the helper's language sheet, then `git diff --exit-code` | From PR-06 |
| `examples` | `gembarq-c fmt --check` / `check` / `build` on `examples/*`; compare IR digest across OS | From PR-03 / PR-06 |
| `deny` | `cargo deny check` (Linux only) | From PR-01 |
| `bundle` | `pnpm tauri build` → NSIS/MSI, `.deb`/AppImage artifacts + size report | From PR-12 |
| `studio` | `node scripts/build-wasm.mjs` · Studio Vitest with `REQUIRE_WASM=1` · Playwright in browser dev mode (production build) | From PR-14 (A-19) |
| nightly | parser fuzzing, Instancer `tauri-driver` smoke, full Playwright suite, timer soak | Not PR-gating |

**Running CI locally (A-42):** `pnpm run ci` runs the `run:` steps of `.github/workflows/ci.yml` on the developer's machine, read from the workflow so they cannot drift apart (setup steps, the `cargo-deny` action and the `bundle` job are left out; `--all` adds `bundle`, `-- <job>…` picks jobs). Its drift check compares with the files as they were when the job started, so uncommitted work passes when it is up to date. `pnpm dev`, `pnpm wasm`, `pnpm e2e` and `pnpm goldens` are the other entry points. The Vitest setup in `ir-types` and `studio-ide` stops with *"The WASM build in target/wasm-pkg is older than crates/…/x.rs. Run `pnpm wasm`"* when the engine was built from older Rust sources (`scripts/wasm-stamp.mjs`), instead of failing in confusing ways; with no build at all, the WASM tests are skipped as before unless `REQUIRE_WASM=1`.

**One source per fact (A-42):** the built-in behavior list is the set of files in `crates/gembarq-behaviors/descriptors/behaviors/` (`build.rs` generates `BUILTIN_BEHAVIORS`; tests compare with the descriptors instead of counting); each kind's plain-word noun is a `noun` field in its descriptor (`{ "word": "list", "also": ["select", "choice", "picker"] }`) and trigger wording is `descriptors/trigger-words.json` (`click` → `When {name} is pressed`), both exported in `DescriptorCatalog` (`noun`, `trigger_words`) for Studio; the helper's language sheet is `crates/gembarq-c/src/language-sheet.txt`, embedded by `gembarq-c` and generated into Studio by `scripts/codegen-ir.mjs`.

**Definition of Done (every PR):** CI is green on both OSes; new behavior is covered by tests (snapshot, unit or conformance); every new diagnostic code has a failing and a passing fixture; public APIs have docs; `docs/rfc/PROGRESS.md` is updated; no `TODO` without a linked follow-up issue.

### 13.2 Milestone U1 — Foundations & Syntax

| PR | Title | Scope | Independently testable by |
|---|---|---|---|
| **PR-01** | Monorepo scaffold & CI | Cargo workspace with all crates as stubs, pnpm workspace with all packages as stubs, toolchain pins, `.gitattributes`, `.editorconfig`, lint configs, `cargo-deny`, CI matrix, README/CONTRIBUTING, `examples/` with both reference app sources (not yet parsed) | `cargo test` + `pnpm -r test` smoke tests green on Linux and Windows |
| **PR-02** | Lexer, lossless CST, resilient parser | `gembarq-syntax`: tokens + trivia, string interpolation (nested), newline rule (§5.3), full §5.4 grammar into a `rowan` CST with error recovery; `gembarq-c parse --dump-cst` | Golden CST snapshots (`insta`); **round-trip property**: `print(parse(x)) == x` for every fixture and for random mutations; no panics on fuzzed input; both reference apps parse with 0 errors |
| **PR-03** | Typed AST + formatter | `ungrammar` codegen of typed AST views; CST formatter (§7.2); `gembarq-c fmt [--check]` | Idempotence, AST-equivalence and comment-preservation tests; reference apps are fmt-clean |

### 13.3 Milestone U2 — Semantics & IR

| PR | Title | Scope | Independently testable by |
|---|---|---|---|
| **PR-04** | HIR, name resolution, isolation | `gembarq-behaviors` v1 descriptors (widgets + behaviors); HIR arenas and IDs; scopes (§6.2); rules R1–R7 → E1101–E1106, E1201–E1202 | Diagnostic snapshot fixtures for every rule (pass and fail); reference apps resolve cleanly |
| **PR-05** | Type checker, exhaustiveness, API and lifecycle checks | Bidirectional typing (§6.1), match usefulness (§6.4), endpoint checks (§6.5), lifecycle/concurrency lints (§6.6), fix-its; `gembarq-c check` | Fixture per diagnostic code; exhaustiveness unit tests; reference apps: 0 errors, 0 warnings |
| **PR-06** | IR lowering, schema, TS types, WASM facade | `gembarq-ir` + JSON Schema; `@gembarq/ir-types` generation; `gembarq-c build`; deterministic JCS output; `gembarq-wasm` (parse/check/format/build) | IR golden files for reference apps; Linux and Windows produce identical digests; Vitest calls the WASM build from Node; schema validates golden IR |

### 13.4 Milestone U3 — Runtime

| PR | Title | Scope | Independently testable by |
|---|---|---|---|
| **PR-07** | `runtime-core` engine | Value model, expression evaluator, stores, interpreter, dispatcher, policies (§9.4), scopes/epochs/`linkSignal`, transition algorithm (§9.7), `change` triggers, `HostBridge` interface, `FakeHost`, virtual clock, conformance runner | `tests/conformance`: double-scan dropped; queue order and overflow; `cancel_previous` aborts; **exit cancels timers, requests and listeners; stale responses ignored**; app-scope `goto`; change coalescing; cascade limit |
| **PR-08** | Built-in behaviors (TS side) | `Timer`, `KeyInput` (hotkeys, prefix and timing wedge, `code` mapping), `HttpClient` bridge and typed decode, `HttpStream`, `FilePicker`, `FileWatcher`, `Toast`, `AudioCue` bridge; descriptor ↔ registry parity check; `behaviorConformance` kit | Vitest with fake host and clock; wedge tests including a Thai-layout key sequence; "nothing fires after abort" for every behavior |
| **PR-09** | `runtime-svelte` renderer + mock engine | Widgets (§5.5), grid and breakpoints, industrial themes (dark and light, high contrast), bindings, virtualized `DataTable`, `FileDropZone` hit-testing, toasts; `@gembarq/mock-sim` scenario engine; Vite playground running both reference apps on `MockHost` | `@testing-library/svelte` component tests; playground smoke test in Vitest (happy-dom) driving a scripted scan → PASS banner |

### 13.5 Milestone U4 — Packaging, Trust & Gembarq Instancer (**first pilotable release**)

| PR | Title | Scope | Independently testable by |
|---|---|---|---|
| **PR-10** | `gembarq-pkg` + CLI signing | Framing (§11.2), JCS, `blake3`, Ed25519, algorithm registry, `DevUnsigned`/`DevKeyEd25519`, anti-rollback store; `gembarq-c keygen/pack/sign/verify/inspect` | Golden vectors; tamper tests (manifest byte flip, payload flip, non-canonical manifest, wrong context, unknown alg skipped, downgrade rejected) |
| **PR-11** | `gembarq-host` services | `instancer.toml`, `ScopeRegistry`, `DirectHttp` transport (rustls + platform verifier), HttpClient engine (URL join and allowlist, retry, timeout, multipart streaming, download to file, SSE), file handles, watcher (`auto`/poll/native + stability), `rodio` audio (null sink in tests), `PackageSource` impls + last-known-good cache | `cargo test` integration against `examples/mock-server` (axum) on both OSes: allowlist denial, retries only for idempotent methods, cancellation drops the in-flight future, `scope_close` deletes temp files, SSE reconnect |
| **PR-12** | Gembarq Instancer (Tauri v2) | `apps/instancer-tauri`: `gembarq-host` plugin commands + Channels, capabilities + CSP, boot flow + error screens, `TauriHost` bridge, trust pill, kiosk and single-instance, throttling settings, bundling | Rust command tests (`tauri::test` mock runtime); TS bridge tests with `@tauri-apps/api/mocks`; CI bundle artifacts + size report; manual checklist: both reference apps against the mock server on Windows and Linux, 30-min occluded timer soak |

> After PR-12, apps written in text and built with `gembarq-c` can be piloted on real stations before Studio exists.

### 13.6 Milestone U5 — Gembarq Studio

| PR | Title | Scope | Independently testable by |
|---|---|---|---|
| **PR-13** | Edit engine | `gembarq-edit`: `EditCommand` set (§8.3), NodeRef resolution, subtree formatting, scope-aware rename, fix-it application; exposed via `gembarq-wasm` | Property tests (random command sequences: always parses, untouched ranges byte-identical, undo = inverse edits); command snapshot tests |
| **PR-14** | Studio shell, text view, inspector | `studio-ide` app + worker + `DocumentStore`; CodeMirror 6 with semantic tokens, diagnostics and quick fixes; project tree; Inspector (state fields with `writable_by`, behaviors, widget props); `studio-tauri` shell (open/save, external change detection) | Vitest for `DocumentStore` (text ↔ command interleaving, stale versions); Playwright (web mode): edit a prop in the Inspector → text diff touches one line |
| **PR-15** | Layout Canvas + Event Sheet editor | Drag and drop on Grid/Flex, breakpoints, state-preview toggle; event rows (trigger, conditions, actions, sub-events, else, policy chip, `match` rows) | Component tests; Playwright: build a minimal scan station visually and assert the generated text equals a golden file |
| **PR-16** | Live Preview, Mock Simulator, Publish | Preview iframe, scenario editor, injection panel (scan, hotkey, file, SSE, faults), trace viewer; optional Live API (dev) mode; Publish = build + pack + sign → folder or LAN (`PackageSource`) | Playwright e2e for **both reference apps**: double-scan dropped, F12 during submit → exit trace shows abort + ignored response, file upload → results table, Save-As mocked |
| **PR-17** | Studio panels and plain-language pickers *(added after the plan; A-27, A-28)* | Activity bar, collapsible and resizable panels, shared bottom panel, Design / Split / Code modes, status bar, saved layout; plain-language palette, trigger and action pickers, Inspector prop ordering and enum dropdowns | Vitest for layout parsing and the catalog; shell tests; Playwright updates |
| **PR-23** | Readable errors and the helper *(added after the plan; A-36)* | Error report format, primary syntax errors, help lines and did-you-mean fix-its, codes E2002 – E2006, explain pages, strict checks W5001 – W5005, `check --format json --strict`, `explain`, `corpus`; Studio help lines, explain dialog, strict toggle and the one-event helper | Sema snapshots and explain-page tests; corpus unit tests; Vitest for the helper loop against the real compiler; Playwright with scripted model answers |
| **PR-24** | Official diagram style *(added after the plan; A-37)* | `DiagramStyle`, official event flowcharts with yes/no questions in plain words, Mermaid neutral/step, `docs --style`; Studio style switch, fixed-port ELK layout, classic symbols, black-and-white drawing and export | Rust tests that every official decision has exactly Yes and No and reads as a question; Vitest for port positions and No branches placed right; Playwright for the switch |
| **PR-25** | App logging *(added after the plan; A-38)* | `Log` singleton (`log.info/warn/error/debug`), runtime logs for start, screens, events and API calls, `instancer.toml` `[log]` (level, folder, size, files kept, format, per-category levels) with redaction, `logLevels` in `BootInfo`; Studio Log tab, catalog and Event Sheet wording | Rust tests for config parsing, redaction and line format; Station command test; Vitest for the runtime's lines on the REST example; Playwright for the Log tab and the Event Sheet row |
| **PR-26** | Room to work *(added after the plan; A-39)* | Inspector on demand, outline **+** buttons, widget list as a left-column tab, Code as a place and a Code below toggle, Preview strip, File menu, status-bar label, layout key v2 | Vitest for the shell (pick opens the Inspector, add from the outline, Code place, widgets tab); Playwright `room-to-work.spec.ts` at 1366×768 and updated specs |
| **PR-28** | A smoother authoring loop *(added after the plan; A-41)* | Runtime `resume` / `snapshotState` / `runHandler` and `sameShape`; preview session `apply` and `run_event`, channel `apply`; PreviewPane live apply (`liveApply`), Apply edits, Edits applied chip; Event Sheet ▶ with a values form (`runInputs`); Diagrams fit on open and on resize, double-click to the Event Sheet row, Open in Event Sheet; the sheet scrolls to a picked row | Vitest for resume, `sameShape` and `runHandler`; session apply and run_event, frame apply; `runInputs` and sheet rows matching IR handlers for every example; Playwright `authoring-loop.spec.ts` and updated preview and diagrams specs |
| **PR-29** | Easier project development *(added after the plan; A-42)* | Root scripts `dev` (WASM rebuilt on Rust changes), `wasm`, `e2e`, `goldens`, `ci` (runs the workflow's steps); WASM source stamp and the stale-build check in Vitest; one golden updater; behavior list from the descriptor folder, kind nouns and trigger wording in the descriptors, the language sheet in one file; `engine.ts` split into `engine-state.ts`, `engine-triggers.ts`, `engine-http.ts`; Studio `TopBar.svelte` and `WelcomeScreen.svelte`; README | Rust tests that every trigger has words and the behavior list matches the descriptor files; TS tests against the descriptor files; the full suite unchanged otherwise |
| **PR-27** | Plain words and one Timeline *(added after the plan; A-40)* | `gembarq-edit` `words.rs` (names, triggers, conditions, key-press fold) used by the flow model, diagrams and docs; `triggerWords` / `guardWords` / `condWords` in the view model; Event Sheet chips in words; Timeline tab replacing Trace and Log with engine details and jump-to-source for log lines | Rust unit tests for the words and example summaries, view snapshot; Vitest for the picker words, `condWords`, the engine's words, timeline merge and log targets, the Timeline component; Playwright `plain-words.spec.ts` and updated specs |

```mermaid
flowchart LR
  P1["PR-01"] --> P2["PR-02"] --> P3["PR-03"] --> P4["PR-04"] --> P5["PR-05"] --> P6["PR-06"]
  P6 --> P7["PR-07"] --> P8["PR-08"] --> P9["PR-09"]
  P6 --> P10["PR-10"]
  P1 --> P11["PR-11"]
  P9 --> P12["PR-12"]
  P10 --> P12
  P11 --> P12
  P3 --> P13["PR-13"]
  P5 --> P13
  P13 --> P14["PR-14"]
  P9 --> P14
  P14 --> P15["PR-15"] --> P16["PR-16"] --> P17["PR-17"]
```

PR-10 and PR-11 can run in parallel with U3, because they depend only on PR-06 and PR-01 respectively.

---

## Appendix A — Reference App 1: `mes_station_rest.gembarq`

```gembarq
/// Reference App 1 — REST-first MES shop-floor station.
/// Validates: REST GET/POST, polling without overlap, double-scan protection,
/// strict local teardown (timers, requests, listeners) on station.exit.
app "MES Station (REST)" version "0.1.0" start Login {
  lang = 1
  theme = "industrial-dark"
}

config {
  mes_base_url: String
  refresh_every: Duration = 5s
}

enum Phase { Idle, Submitting, Pass, Fail }
enum ItemStatus { Queued = "QUEUED", InProgress = "IN_PROGRESS", Passed = "PASSED", Failed = "FAILED" }

type WorkItem = {
  serial: String,
  status: ItemStatus,
  operation: String,
  updated_at: Timestamp,
}
type LoginRequest = { badge: String, line_id: String }
type Session = { operator_id: String, display_name: String }
type ScanRequest = { serial: String, operator_id: String, line_id: String }
type ScanResult = { serial: String, verdict: ItemStatus, message: String }

global {
  operator_id: String? = none writable_by [Login, @app]
  operator_name: String = "" writable_by [Login, @app]
  line_id: String? = none writable_by [Login]
  scans_today: Int = 0 writable_by [ShopFloor]
}

api Mes {
  base_url = config.mes_base_url
  auth = profile("mes")
  timeout = 5s
  retry = { max: 2, backoff: 250ms } // idempotent endpoints only
  headers = { "X-Line-Id": global.line_id ?? "" }
  json_case = "camel"

  POST login(req: LoginRequest) "/auth/operator" -> Session
  GET items(line: String, limit: Int) "/lines/{line}/items" -> List<WorkItem>
  POST scan(req: ScanRequest) "/scans" -> ScanResult { timeout = 8s }
}

// ---- App scope: lives for the whole session ----
behaviors {
  KeyInput app_keys { hotkeys: [Key.F12] }
}

events {
  // F12 anywhere: end the shift. global.line_id is writable only by Login,
  // so resetting it here would be E1201.
  on app_keys.hotkey(key) when key == Key.F12 {
    reset global.operator_id
    reset global.operator_name
    goto Login
  }
}

// ---- Station 1: sign-in / context ----
station Login {
  title = "Sign in"

  local {
    badge: String = ""
    line: String = global.line_id ?? "L01"
    error: String? = none
  }

  behaviors {
    KeyInput badge_scanner { wedge: { prefix: Key.F9, suffix: Key.Enter, min_length: 4 } }
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 32) {
      Heading(text: "Operator sign-in", span: 12)
      TextInput#badge(label: "Badge", bind: local.badge, autofocus: true, span: { sm: 12, lg: 6 })
      Select#line(label: "Line", bind: local.line, options: ["L01", "L02", "L03"], span: { sm: 12, lg: 6 })
      StatusBanner(tone: Tone.Danger, text: local.error ?? "", visible: local.error != none, span: 12)
      Button#sign_in(text: "Start shift", variant: Variant.Primary, busy: login.busy, span: 12)
    }
  }

  events {
    on badge_scanner.scan(code) {
      set local.badge = code
      set local.error = none
    }

    on sign_in.click as login drop_if_busy {
      when local.badge == "" {
        set local.error = "Scan or type your badge"
        audio.play(Cue.Warn)
      } else {
        set local.error = none
        match await Mes.login({ badge: local.badge, line_id: local.line }) {
          Ok(s) => {
            set global.operator_id = s.operator_id
            set global.operator_name = s.display_name
            set global.line_id = local.line
            goto ShopFloor
          }
          Err(Status(401, _)) => {
            set local.error = "Unknown badge"
            audio.play(Cue.Fail)
          }
          Err(e) => {
            set local.error = "Sign-in failed: {e.message}"
            audio.play(Cue.Fail)
          }
        }
      }
    }
  }
}

// ---- Station 2: live shop floor ----
station ShopFloor {
  title = "Shop floor"

  local {
    phase: Phase = Phase.Idle
    active_item: String? = none
    message: String = "Scan a serial number"
    items: List<WorkItem> = []
    online: Bool = true
  }

  behaviors {
    KeyInput scanner {
      hotkeys: [Key.F5, Key.Escape],
      wedge: { prefix: Key.F9, suffix: Key.Enter, min_length: 6 },
    }
    Timer refresh { every: config.refresh_every, autostart: true, immediate: true }
    Timer banner_reset { once: 3s }
  }

  layout {
    Grid(cols: 12, gap: 12, padding: 16) {
      StatusBanner#banner(
        span: 12,
        size: Size.Giant,
        text: local.message,
        tone: match local.phase {
          Phase.Idle => Tone.Neutral,
          Phase.Submitting => Tone.Info,
          Phase.Pass => Tone.Success,
          Phase.Fail => Tone.Danger,
        },
      )
      KeyValue(span: { sm: 12, lg: 9 }, items: [
        { label: "Operator", value: global.operator_name },
        { label: "Line", value: global.line_id ?? "-" },
        { label: "Active item", value: local.active_item ?? "-" },
        { label: "Scans today", value: "{global.scans_today}" },
      ])
      Badge(
        span: { sm: 12, lg: 3 },
        text: if local.online then "MES ONLINE" else "MES OFFLINE",
        tone: if local.online then Tone.Success else Tone.Danger,
      )
      DataTable#queue(span: 12, rows: local.items, row_key: "serial", fill: true) {
        Column(title: "Serial", value: row.serial, width: 200)
        Column(title: "Operation", value: row.operation)
        Column(
          title: "Status",
          value: "{row.status}",
          tone: match row.status {
            ItemStatus.Passed => Tone.Success,
            ItemStatus.Failed => Tone.Danger,
            ItemStatus.Queued | ItemStatus.InProgress => Tone.Neutral,
          },
        )
        Column(title: "Updated", value: format_time(row.updated_at, "HH:mm:ss"), width: 120)
      }
    }
  }

  events {
    // Polling: drop_if_busy means polls never overlap when the MES is slow.
    on refresh.tick drop_if_busy when global.line_id is Some(line) {
      match await Mes.items(line, 50) {
        Ok(list) => {
          set local.items = list
          set local.online = true
        }
        Err(_) => set local.online = false
      }
    }

    // Scan → submit. A second scan while submitting is dropped (with a warn cue).
    on scanner.scan(code) as submit drop_if_busy(feedback: Cue.Warn)
        when global.operator_id is Some(op), global.line_id is Some(line) {
      banner_reset.stop()
      set local.phase = Phase.Submitting
      set local.active_item = code
      set local.message = "Submitting {code}…"
      match await Mes.scan({ serial: code, operator_id: op, line_id: line }) {
        Ok(r) => {
          set global.scans_today += 1
          set local.message = r.message
          when r.verdict == ItemStatus.Passed {
            set local.phase = Phase.Pass
            audio.play(Cue.Pass)
          } else {
            set local.phase = Phase.Fail
            audio.play(Cue.Fail)
          }
        }
        Err(Timeout) => {
          set local.phase = Phase.Fail
          set local.message = "MES timeout — rescan {code}"
          audio.play(Cue.Fail)
        }
        Err(Status(409, _)) => {
          set local.phase = Phase.Fail
          set local.message = "{code} was already submitted"
          audio.play(Cue.Warn)
        }
        Err(e) => {
          set local.phase = Phase.Fail
          set local.message = "Submit failed: {e.message}"
          audio.play(Cue.Fail)
        }
      }
      banner_reset.start()
    }

    on banner_reset.tick {
      set local.phase = Phase.Idle
      set local.message = "Scan a serial number"
      reset local.active_item
    }

    on scanner.hotkey(key) {
      match key {
        Key.F5 => refresh.restart()
        Key.Escape => goto Login
        _ => stop
      }
    }

    // Synchronous only (E4001). Timers, the in-flight scan request and all
    // listeners are cancelled by the runtime right after this handler.
    on station.exit {
      toast.info("Leaving shop floor")
    }
  }
}
```

---

## Appendix B — Reference App 2: `tool_batch_processor.gembarq`

```gembarq
/// Reference App 2 — internal engineering tool (replaces a Tkinter batch uploader).
/// Validates: file pick + drag-drop, multipart upload, SSE log feed, result table, Save-As download.
app "Batch Processor" version "0.1.0" start Setup {
  lang = 1
  theme = "industrial-light"
}

config {
  tools_base_url: String
}

enum JobState { Queued, Running, Done, Failed }
enum LogLevel { Debug, Info, Warn, Error }

type UploadMeta = { operator_id: String, recipe: String }
type BatchJob = { id: String, state: JobState }
type LogLine = { ts: Timestamp, level: LogLevel, text: String }
type ResultRow = { name: String, value: Float, unit: String, pass: Bool }

global {
  operator_id: String? = none writable_by [Setup]
  recipe: String = "default" writable_by [Setup]
}

api Tools {
  base_url = config.tools_base_url
  auth = profile("tools")
  timeout = 30s

  POST upload(files: List<File>, meta: UploadMeta) "/batches" multipart -> BatchJob { timeout = 120s }
  SSE log(id: String) "/batches/{id}/log" -> LogLine
  GET results(id: String) "/batches/{id}/results" -> List<ResultRow>
  GET report(id: String) "/batches/{id}/report.xlsx" -> File
}

station Setup {
  title = "Setup"

  local {
    operator: String = global.operator_id ?? ""
    recipe: String = global.recipe
  }

  layout {
    Panel(title: "Batch processor — setup", padding: 32) {
      TextInput#op(label: "Operator ID", bind: local.operator, autofocus: true)
      Select#recipe(label: "Recipe", bind: local.recipe, options: ["default", "fast", "full-sweep"])
      Button#go(text: "Continue", variant: Variant.Primary, enabled: trim(local.operator) != "")
    }
  }

  events {
    on go.click {
      set global.operator_id = trim(local.operator)
      set global.recipe = local.recipe
      goto Processor
    }
  }
}

station Processor {
  title = "Batch processor"

  local {
    files: List<File> = []
    job: BatchJob? = none
    log: List<LogLine> = []
    results: List<ResultRow> = []
    fail_count: Int = 0
    status: String = "Pick or drop CSV files"
  }

  behaviors {
    FilePicker picker { filters: [{ name: "CSV files", extensions: ["csv"] }], multiple: true }
    HttpStream feed { source: Tools.log }
  }

  layout {
    Grid(cols: 12, gap: 12, padding: 16) {
      FileDropZone#drop(span: { sm: 12, lg: 8 }, accept: [".csv"], hint: "Drop CSV files here")
      Flex(span: { sm: 12, lg: 4 }, direction: "column", gap: 8) {
        Button#browse(text: "Browse…")
        Button#run(
          text: "Upload & process",
          variant: Variant.Primary,
          enabled: len(local.files) > 0,
          busy: process.busy,
        )
        Button#save(text: "Save report as…", enabled: local.job != none)
        Button#back(text: "Change operator", variant: Variant.Ghost)
      }
      Text(span: 12, text: "{len(local.files)} file(s) selected · {local.status}")
      LogView#log(
        span: { sm: 12, lg: 6 },
        rows: local.log,
        time: row.ts,
        level: "{row.level}",
        text: row.text,
        follow: true,
        fill: true,
      )
      DataTable#results(span: { sm: 12, lg: 6 }, rows: local.results, row_key: "name", fill: true) {
        Column(title: "Name", value: row.name)
        Column(title: "Value", value: "{row.value} {row.unit}", align: "right")
        Column(
          title: "Result",
          value: if row.pass then "PASS" else "FAIL",
          tone: if row.pass then Tone.Success else Tone.Danger,
        )
      }
    }
  }

  events {
    on browse.click drop_if_busy {
      match await picker.open() {
        Some(files) => set local.files = files
        None => stop
      }
    }

    on drop.dropped(files) {
      set local.files = files
    }

    on run.click as process drop_if_busy when global.operator_id is Some(op) {
      set local.log = []
      set local.results = []
      set local.status = "Uploading {len(local.files)} file(s)…"
      match await Tools.upload(local.files, { operator_id: op, recipe: global.recipe }) {
        Ok(job) => {
          set local.job = job
          set local.status = "Processing job {job.id}"
          feed.open(job.id)
        }
        Err(Status(413, _)) => toast.error("Files are too large for the server")
        Err(e) => {
          set local.status = "Upload failed"
          toast.error("Upload failed: {e.message}")
          audio.play(Cue.Fail)
        }
      }
    }

    on feed.message(line) {
      set local.log += [line]
    }

    on feed.error(e) {
      toast.warn("Log stream interrupted: {e.message}")
    }

    on feed.closed when local.job is Some(job) {
      match await Tools.results(job.id) {
        Ok(rows) => {
          set local.results = rows
          set local.fail_count = 0
          for r in rows {
            when not r.pass {
              set local.fail_count += 1
            }
          }
          set local.status = "Done: {len(rows)} results, {local.fail_count} failed"
          audio.play(if local.fail_count == 0 then Cue.Pass else Cue.Fail)
        }
        Err(e) => toast.error("Could not load results: {e.message}")
      }
    }

    on save.click drop_if_busy when local.job is Some(job) {
      match await Tools.report(job.id) {
        Ok(report) => {
          match await picker.save_as(report, "report-{job.id}.xlsx") {
            Ok(Saved(name)) => toast.success("Saved {name}")
            Ok(Cancelled) => stop
            Err(e) => toast.error("Save failed: {e.message}")
          }
        }
        Err(e) => toast.error("Download failed: {e.message}")
      }
    }

    on back.click {
      goto Setup
    }
  }
}
```

---

## Appendix C — Glossary

| Term | Meaning |
|---|---|
| **Station** | One screen of an app: a self-contained view with its own `local` state, behaviors, layout and event sheet. Entered and exited as a unit. Not the program on the PC, which is Gembarq Instancer (A-46). |
| **Scope** | A lifetime boundary: the app scope (session) or a station scope (one entry). Owns an `AbortController` and host resources. |
| **Run** | One execution of one handler for one trigger instance. |
| **Segment** | The code of a run between two suspension points. Atomic with respect to other runs. |
| **Policy** | A handler's concurrency rule when triggered while busy: `drop_if_busy`, `queue`, `cancel_previous`. |
| **Behavior** | A reusable capability (Timer, KeyInput, HttpStream, …), defined by a descriptor + TS module + optional host part. |
| **CST / AST / HIR / IR** | Lossless syntax tree / typed views / resolved semantic model / serialized runtime program. |
| **Envelope** | `.gembarq.pkg` container: canonical signed manifest + signatures + payload. |
| **Seam** | A trait boundary where a CECI/GIGI implementation replaces a v1 one without app changes. |
