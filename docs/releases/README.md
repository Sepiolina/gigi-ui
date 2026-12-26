# What is new, per release

`<tag>.md` goes on top of the GitHub release, and Studio shows it in **Help → Look for updates…**
(A-77). Write it for the people who make apps: short sentences, one `-` line per change, no
pictures. Links, bold and code become plain text in Studio. Leave out a `## Files` heading: the
release workflow adds it, and Studio stops reading there.

To make a release:

1. `node scripts/version.mjs 1.1.0` writes the version into every file that has it.
2. Write `docs/releases/v1.1.0.md`, run `pnpm run ci`, and merge.
3. Run **Actions → Release** on `main` with the tag `v1.1.0`.

Every Studio from 1.0.0 on offers that release within a day. A tag such as `v1.1.0-preview.1` makes
a pre-release: it needs no file here, and no Studio offers it.
