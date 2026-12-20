/**
 * New project scaffold (A-33): one folder per app, ready for version control. The folder holds
 * the source, its mock scenarios and the Git files that keep build output and keys out of the
 * repository and line endings stable across Windows and Linux (D-02).
 */
import { emptyScenarioFile, mocksFileName } from "@gembarq/mock-sim";

/** A file written into a new project folder. */
export interface ProjectFile {
  /** File name inside the folder (no folders). */
  readonly name: string;
  readonly text: string;
}

/** What {@link scaffoldProject} produces. */
export interface ProjectScaffold {
  /** Folder name (`line-7-packing`). */
  readonly folder: string;
  /** Name of the source file inside it (`line-7-packing.gembarq`). */
  readonly main: string;
  readonly files: readonly ProjectFile[];
}

/** `Line 7 Packing` → `line-7-packing`; `""` when nothing usable is left. */
export function projectSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** App name as written in the source: quotes, braces and backslashes left out. */
export function cleanAppName(name: string): string {
  return name.replace(/["{}\\]/g, "").replace(/\s+/g, " ").trim();
}

/** Source of a one-station app named `name` (the New app template). */
export function newAppSource(name = "New App"): string {
  const app = cleanAppName(name) || "New App";
  return `app "${app}" version "0.1.0" start Main\n\nstation Main {\n  title = "Main"\n}\n`;
}

/** Problem with a proposed app name, or `null` when it can be used. */
export function projectNameProblem(name: string): string | null {
  if (cleanAppName(name) === "") return "Give the app a name.";
  if (projectSlug(name) === "") return "Use at least one letter or digit.";
  return null;
}

export const GITIGNORE = `# Packages are built from the source by Publish or CI; keep them out of the repository.
*.gembarq.pkg
dist/

# Signing keys belong in the key folder, never in the repository.
*.ed25519
keys/

# Editors and operating systems
.DS_Store
Thumbs.db
*.swp
`;

export const GITATTRIBUTES = `# Same bytes on Windows and Linux, so hashes and diffs match (RFC-001 D-02).
* text=auto eol=lf
*.gembarq text eol=lf
*.mocks.json text eol=lf
*.gembarq.pkg binary
`;

function readme(app: string, main: string, mocks: string): string {
  return `# ${app}

A Gembarq station app.

| File | What it is |
| --- | --- |
| \`${main}\` | The app: screens, state and events. Open it in Gembarq Studio. |
| \`${mocks}\` | Mock API answers for Live Preview. |
| \`.gitignore\` | Keeps built packages and signing keys out of the repository. |
| \`.gitattributes\` | Keeps line endings the same on every computer. |
| \`docs/\` | Generated documentation with diagrams ([start here](docs/README.md)). |

## Put it under version control

\`\`\`bash
git init
git add .
git commit -m "Start ${app}"
\`\`\`

## Check and build from the command line

\`\`\`bash
gembarq-c check ${main}
gembarq-c build ${main}
\`\`\`

Every problem has a code; \`gembarq-c explain E2001\` shows what it means, an example and the fix.
\`gembarq-c check --strict ${main}\` also fails on unused fields, empty handlers and other
strict checks (warnings otherwise).

## Documentation

The pages in \`docs/\` are generated from the code: screens, diagrams, APIs and what each
station needs. Write descriptions as \`///\` lines above items (or in Studio's Inspector), then
regenerate with Help → Export docs… or:

\`\`\`bash
gembarq-c doc ${main}
\`\`\`

Add \`gembarq-c doc --check ${main}\` to CI to fail when the docs are out of date.

Publish signed packages from Studio (Publish…) or from CI. Packages (\`*.gembarq.pkg\`) are
build output and are not committed.
`;
}

/** Files of a new project for an app called `appName`. */
export function scaffoldProject(appName: string): ProjectScaffold {
  const app = cleanAppName(appName) || "New App";
  const folder = projectSlug(app) || "app";
  const main = `${folder}.gembarq`;
  const mocks = mocksFileName(main);
  return {
    folder,
    main,
    files: [
      { name: main, text: newAppSource(app) },
      { name: mocks, text: `${JSON.stringify(emptyScenarioFile(), null, 2)}\n` },
      { name: ".gitignore", text: GITIGNORE },
      { name: ".gitattributes", text: GITATTRIBUTES },
      { name: "README.md", text: readme(app, main, mocks) },
    ],
  };
}
