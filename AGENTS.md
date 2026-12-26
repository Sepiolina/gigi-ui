# Working on Gembarq with an AI coding assistant

This file is for AI coding assistants (Codex, Antigravity, Claude Code, Cursor, Copilot, Windsurf,
Gemini CLI and the like) and for the developers who use them. It says how the repository is laid
out, which commands prove a change works, and the rules a change must keep. People should read it
too: it is the shortest route into the project.

| You want to | Read |
| --- | --- |
| Change Gembarq itself (compiler, runtime, Studio, Instancer) | this file |
| Write a Gembarq **app** (a `.gembarq` file) with an AI assistant | [templates/project/AGENTS.md](templates/project/AGENTS.md). Studio's New project adds it when the author ticks **Add files for AI coding assistants**; copy it into an existing app folder yourself. |
| Describe the requests of a REST server | [docs/rest-apis.md](docs/rest-apis.md) |
| Test an app, and make its manual | [docs/app-tests.md](docs/app-tests.md) |
| Use the optional **AI helper inside Studio** (off by default; a small local model that rewrites one event) | [docs/ai-helper.md](docs/ai-helper.md) |

Which file each tool reads: Codex, Cursor, Windsurf, Copilot's coding agent and Antigravity read
`AGENTS.md`. Claude Code reads `CLAUDE.md`, Gemini CLI (and older Antigravity) reads `GEMINI.md`,
and Copilot Chat reads `.github/copilot-instructions.md`. Those three files point back here, so
keep the content in this file.

## What this project is

Gembarq is three tools for factory-floor apps (MES stations and internal tools):

- **`.gembarq`**, a small typed language for station apps, and **`gembarq-c`**, its compiler
  (Rust, `crates/`).
- **Gembarq Studio**, a visual IDE: Svelte 5 in `packages/studio-ide`, with the compiler running
  as WASM. The desktop shell is `apps/studio-tauri`.
- **Gembarq Instancer**, the Tauri runtime on the client PC (`apps/instancer-tauri`), which runs
  signed `.gembarq.pkg` packages.

The design is [RFC-001](docs/rfc/RFC-001-GEMBARQ.md). Status and handoff notes are in
[PROGRESS.md](docs/rfc/PROGRESS.md). **Read PROGRESS §7 "Handoff Notes" before a non-trivial
change.** It says where each feature lives and what trips people up.

## Map

| Path | What is there |
| --- | --- |
| `crates/gembarq-syntax` | Lexer, lossless `rowan` CST, resilient parser, formatter |
| `crates/gembarq-behaviors` | Built-in behavior and widget descriptors (JSON), the single source for compiler and runtime |
| `crates/gembarq-sema` | Name resolution, type checks, diagnostics (`E…`/`W…` codes), explain pages in `explain/*.md` |
| `crates/gembarq-ir` | Versioned IR schema, lowering, JCS + BLAKE3 digests |
| `crates/gembarq-edit` | Studio's edit engine: commands on the CST, view model, plain words (`words.rs`), diagrams, docs |
| `crates/gembarq-wasm` | WASM facade Studio loads |
| `crates/gembarq-c` | The CLI (`check`, `fmt`, `build`, `explain`, `doc`, `corpus`, `schema`, `pack`, `sign`, `verify`, …) |
| `crates/gembarq-pkg`, `gembarq-host` | Package envelope and signing; Tauri-agnostic host services |
| `packages/ir-types` | TypeScript types **generated** from the Rust schema (do not edit `*.generated.ts`) |
| `packages/runtime-core` | The event-sheet runtime (`engine.ts` + `engine-*.ts`), behaviors, no DOM |
| `packages/runtime-svelte` | Renders a running app |
| `packages/mock-sim` | Mock APIs for Studio's preview |
| `packages/studio-ide` | Studio: `ui/` (Svelte components), `model/` (pure logic), `preview/`, `apptest/` (tests of an app: runner and recorder), `engine/` (WASM worker client) |
| `apps/test-runner` | `gembarq-test`, the command that runs the tests of apps; one file with the compiler inside |
| `apps/studio-tauri`, `apps/instancer-tauri` | Desktop shells; Playwright suite in `apps/studio-tauri/e2e` |
| `examples/` | Reference apps. Their IR digests are pinned in `tests/fixtures/ir/digests.json` |
| `tests/fixtures` | Golden files: parse, fmt, sema, IR, edit |

## Commands

Run from the repository root. Toolchains: Rust 1.97 (from `rust-toolchain.toml`), Node 26, pnpm 10.
After cloning, run `pnpm install`.

| Goal | Command |
| --- | --- |
| Run Studio in a browser | `pnpm dev` (http://localhost:1430; rebuilds the WASM when Rust changes) |
| Build the WASM engine | `pnpm wasm` |
| Everything CI checks | `pnpm run ci` (pick jobs: `pnpm run ci -- rust web`; list: `pnpm run ci -- --list`) |
| TypeScript and Svelte checks | `pnpm typecheck` (`tsc` and `svelte-check`), `pnpm lint`, `pnpm test` |
| One package's tests | `pnpm --filter @gembarq/studio-ide test` (or `cd packages/<pkg> && npx vitest run <file>`) |
| Rust | `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test -p <crate>` |
| Playwright | `pnpm e2e` (stop any `vite preview` on port 1430 first) |
| Regenerate TS from Rust | `pnpm codegen:ir` |
| Rewrite golden files | `pnpm goldens` (`--pkg`, `--e2e`), then review the list of changed files it prints |
| Run the tests of the example apps | `pnpm --filter @gembarq/test-runner build`, then `node apps/test-runner/dist/gembarq-test.mjs examples` |
| Try the compiler | `cargo run -p gembarq-c -- check examples/guided_entry.gembarq` |

Plain `pnpm ci` is pnpm's own install command. Always use `pnpm run ci`.

## How to work here

1. **Find the plan first.** Big features have an RFC amendment (A-nn in PROGRESS §4) and a PR row.
   A new feature gets its own amendment, a short entry in the RFC section it changes, and a
   PROGRESS update (status board, session log, handoff notes).
2. **Change the source, then regenerate.** Edit Rust or the descriptor JSON, never the generated
   TypeScript. After changing anything Studio sees through WASM (`gembarq-edit`, `-sema`, `-ir`,
   `-syntax`, `-behaviors`, `-wasm`), run `pnpm wasm` before Vitest or Playwright. Tests stop
   with *"The WASM build … is older than …"* until you do.
3. **Golden files change on purpose only.** If a snapshot or digest moves, explain why in the commit.
   Use `pnpm goldens` and read the diff.
4. **Prove it.** Run the narrow test while iterating, then `pnpm run ci` before pushing. Say which
   checks you ran and what failed. Don't call something done while a check is red.

## Rules a change must keep

- **Compiler crates are pure:** no file system, Tokio or Tauri in `gembarq-syntax`, `-behaviors`,
  `-sema`, `-ir`, `-edit`. They must build for `wasm32-unknown-unknown`.
- **`runtime-core` has no DOM or Svelte imports.** It runs under Vitest with a virtual clock and
  `FakeHost`.
- **IR digests are cross-OS:** LF line endings everywhere (`.gitattributes`). A change that alters
  lowering changes the digests in `tests/fixtures/ir/digests.json`. That is a visible, deliberate
  change.
- **Each fact lives in one place:**
  - Behaviors are the files in `crates/gembarq-behaviors/descriptors/behaviors/`.
  - Widgets are in `widgets.json`, and the icons they can show in `icons.json`.
  - Kind nouns are the `noun` field in those descriptors.
  - Trigger wording is in `trigger-words.json`.
  - Functions that expressions call are in `functions.json`: types, help and wording.
  - The helper's language sheet is `crates/gembarq-c/src/language-sheet.txt`.

  Don't copy any of these into another language. Read them through the generated catalog.
- **Studio speaks plain words.** UI text is short, concrete and for factory engineers, not
  programmers ("When the scan button is pressed", not "on scan.click"). Errors say what is wrong
  and how to fix it.
- **Studio speaks the author's language** (A-69). Every text in Studio goes through `tr("…")` or
  `<Words>`, and the engine's words through `say!("…")`, as whole sentences with `{1}` for a value.
  Add the Thai text to `packages/studio-ide/src/i18n/th.json`; a test names each one that is missing.
  Compiler messages, command titles and generated docs stay English in Rust. Studio translates the
  first two from the same list, so a new diagnostic needs its Thai text too.
- **Studio stays calm** (A-63). What changes size or place glides (`ui/motion.ts`, `--st-move`), and
  nothing blinks while an edit is applied. Right-click menus go through `openMenu`
  (`ui/context-menu.ts`). Menus use `use:menu`, dialogs `use:dialog`
  (`ui/overlays.ts`). Every bar fits in one row in a 1024 × 640 window; `e2e/polish.spec.ts` checks.
- **Svelte 5 runes** (`$state`, `$derived`, `$props`). In happy-dom tests, `<select bind:value>`
  doesn't follow `fireEvent.change`, so use `value=` plus `onchange`.
- **The repository uses SHA-256 object IDs.** CI clones by hand, so don't add `actions/checkout`.
- **AI is opt-in in Studio** (A-51). Nothing about it shows until the author turns the helper on in
  Help → About, and a new project gets AI files only when asked. Keep new AI features behind that
  switch, and use the `sparkle` icon for them only.
- **The Studio helper only talks to a model server on this computer** (`localhost`, `127.0.0.1`).
  Keep it that way.
- Public Rust and TS APIs get doc comments. New diagnostics get a failing and a passing fixture.

## Recipes

**Add a built-in behavior.**
1. Add `crates/gembarq-behaviors/descriptors/behaviors/<Kind>.json`. Give it a `noun` if it should
   read as one ("the refresh *timer*"), and add wording for any new trigger to `trigger-words.json`.
2. Implement it in `packages/runtime-core/src/behaviors/<kind>.ts` and register it in
   `behaviors/index.ts`. The parity test fails until triggers, actions and expressions match.
3. Run `pnpm codegen:ir`, then `pnpm wasm`, then the tests.

**Add a widget prop.** Add it to the widget in `widgets.json` with a `doc` line (Studio shows it as
help), then do step 3 above.

A prop whose text operators read also needs `"shown": true`, or it cannot be translated (A-68).

**Add an icon.** Add it to `crates/gembarq-behaviors/descriptors/icons.json`: a name, one `path` for a
24 × 24 drawing in lines, and the words people look for. Do step 3 above, then add its name to
`packages/studio-ide/src/i18n/th.json`. Never rename or remove one: apps use the names.

**Add a language to Gembarq's own texts** ("Browse…", "Hold for 3 seconds"). Add one catalog to
`CATALOGS` in `packages/runtime-core/src/builtin-texts.ts`; `tsc` names the texts that are missing.
A new text of Gembarq's own on an operator's screen goes through `say("…")` and into every catalog.

**Add or change a text in Studio.** Write it with `tr("Saved in {1}.", name)`, then run
`npx vitest run src/i18n` in `packages/studio-ide`. It lists the texts that `th.json` lacks and those
that nothing uses any more. The English text is the name of the translation, so changing the English
means renaming the entry. If you cannot write the Thai well, say so in the pull request.

**Add a language to Studio.** Copy `packages/studio-ide/src/i18n/th.json` to `<code>.json` and
translate the values. Add the language to `STUDIO_LANGUAGES` (`i18n/index.ts`) and to `CATALOGS`
(`ui/language.svelte.ts`). The tests in `i18n/` then check it like Thai.

**Add a function** (such as `find`).
1. Add it to `crates/gembarq-behaviors/descriptors/functions.json` with a `doc` line, `words`, and
   `host_capabilities` so that older Instancers refuse apps that use it.
2. Implement it in `packages/runtime-core/src/text-tools.ts`. A test fails until it is there.
3. Run `pnpm codegen:ir`, then `pnpm wasm`, then the tests. Add it to the app-writing guide.

**Add a diagnostic code.**
1. Add the enum entry and its `ALL` entry in `gembarq-sema`.
2. Add an explain page `crates/gembarq-sema/explain/<CODE>.md`. A test checks that every code has
   one and that its example shows the code.
3. Add the failing and passing fixtures, and update the snapshots (`pnpm goldens`).
4. Add the message and its help to `packages/studio-ide/src/i18n/th.json`, with `{1}` for each value.

**Change what Studio's view model returns** (`gembarq-edit/src/view.rs`).
1. Update the view snapshot and run `pnpm codegen:ir`.
2. Run `pnpm wasm`.
3. Update `studio-ide` where it reads the field.

**Make a release.** `node scripts/version.mjs 1.1.0`, write `docs/releases/v1.1.0.md`, merge, then run
**Actions → Release** with the tag ([docs/releases](docs/releases/README.md)). Studio updates itself from
it (A-77), so keep the names of its files and the format of `SHA256SUMS.txt`.

**Add a Studio guide.** Add an entry to `packages/studio-ide/src/model/guides.ts`. It shows up in
the Help menu and on the welcome screen.

**Change the app-writing guide** (`templates/project/AGENTS.md`). Run `pnpm codegen:ir` so Studio's
New project writes the new text. `{{app}}`, `{{main}}`, `{{mocks}}` and `{{tests}}` are filled in per project.
`cargo test -p gembarq-c --test cli_check` compiles every complete example app in it with
`--strict`. Update the guide when a language rule, widget or command that app authors use changes.

**Add a kind of test step** (`<app>.tests.json`).
1. Add it to `TestStepKind` and `RULES` in `crates/gembarq-edit/src/app_tests.rs`, with its words.
2. Do it or check it in `packages/studio-ide/src/apptest/run.ts`, and add it to the big test there:
   one test fails until every kind has run. If operators can do it, let `recorder.ts` write it.
3. Run `pnpm codegen:ir`, then `pnpm wasm`. Add it to `docs/app-tests.md` and the app-writing guide.

**Change the helper's prompt.** Edit `crates/gembarq-c/src/language-sheet.txt` and run
`pnpm codegen:ir`. Training data (`gembarq-c corpus`) and Studio then use the same words.

## Before you finish

- `pnpm run ci` passes, or you have said which step fails and why.
- Generated files are regenerated and committed; `codegen-drift` checks this in CI.
- PROGRESS.md is updated when you finish a feature or change a design detail.
- Commits explain *why*. Screenshots for UI changes go in `docs/screenshots/<topic>/`.
