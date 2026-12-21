# Copilot instructions

Follow `AGENTS.md` at the repository root: it is the guide for AI assistants (project map,
commands, the rules a change must keep, and recipes). In short:

- Check changes with `pnpm run ci` (or one job: `pnpm run ci -- web`). Plain `pnpm ci` is pnpm's
  install command.
- Edit Rust and the descriptor JSON, never `*.generated.ts`; then run `pnpm codegen:ir`, and
  `pnpm wasm` before Studio tests.
- Compiler crates stay pure (no file system, Tokio or Tauri); `runtime-core` has no DOM.
- Studio text is plain words for factory engineers.

To write a Gembarq app (`.gembarq`), follow `templates/project/AGENTS.md`.
