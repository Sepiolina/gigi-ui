# Claude Code notes

The project guide for AI assistants is in AGENTS.md. Claude Code loads it through this import:

@AGENTS.md

Claude-specific additions:

- Read `docs/rfc/PROGRESS.md` §7 (Handoff Notes) at the start of a session that changes code.
- Prefer `pnpm run ci -- <job>` for a focused check and `pnpm run ci` before pushing.
- In a cloud session, Playwright needs `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium` and
  `--trace off`. Node may be older than the repo asks for; pnpm's engine warning is harmless.
