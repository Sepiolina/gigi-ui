#!/usr/bin/env node
/**
 * Deterministic IR JSON Schema, Descriptor Catalog, and TypeScript codegen (RFC-001 D-25).
 *
 * Usage:
 *   node scripts/codegen-ir.mjs              # runs `gembarq-c schema` then generates TS
 *   node scripts/codegen-ir.mjs --skip-rust  # regenerates TS from existing schema JSON files
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const irTypesDir = path.join(repoRoot, "packages", "ir-types");
const schemaDir = path.join(irTypesDir, "schema");
const srcDir = path.join(irTypesDir, "src");

const irSchemaPath = path.join(schemaDir, "ir.v1.schema.json");
const descriptorsJsonPath = path.join(schemaDir, "descriptors.v1.json");
const generatedTsPath = path.join(srcDir, "generated.ts");
const descriptorsTsPath = path.join(srcDir, "descriptors.generated.ts");
const editSchemaPath = path.join(schemaDir, "edit.v1.schema.json");
const editTsPath = path.join(srcDir, "edit.generated.ts");

const languageSheetPath = path.join(repoRoot, "crates", "gembarq-c", "src", "language-sheet.txt");
const languageSheetTsPath = path.join(
  repoRoot,
  "packages",
  "studio-ide",
  "src",
  "model",
  "language-sheet.generated.ts",
);

const projectGuidePath = path.join(repoRoot, "templates", "project", "AGENTS.md");
const projectGuideTsPath = path.join(
  repoRoot,
  "packages",
  "studio-ide",
  "src",
  "model",
  "project-guide.generated.ts",
);

const skipRust = process.argv.includes("--skip-rust");

if (!skipRust) {
  execFileSync(
    "cargo",
    [
      "run",
      "-p",
      "gembarq-c",
      "--",
      "schema",
      "--out",
      irSchemaPath,
      "--descriptors-out",
      descriptorsJsonPath,
      "--edit-out",
      editSchemaPath,
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

// Load json-schema-to-typescript from packages/ir-types/node_modules
const requireFromPkg = createRequire(path.join(irTypesDir, "package.json"));
const { compile } = requireFromPkg("json-schema-to-typescript");

const irSchema = JSON.parse(fs.readFileSync(irSchemaPath, "utf8"));

const bannerComment = [
  "/*",
  " * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.",
  " * Generated from crates/gembarq-ir via `node scripts/codegen-ir.mjs` (RFC-001 D-25).",
  " */",
].join("\n");

const rawTs = await compile(irSchema, "IrApp", {
  bannerComment,
  unreachableDefinitions: true,
  additionalProperties: false,
  format: true,
  style: {
    semi: true,
    singleQuote: false,
    trailingComma: "all",
    printWidth: 100,
    endOfLine: "lf",
  },
});

// Normalize line endings to LF for cross-OS bit-exact parity.
const normalizedTs = rawTs.replace(/\r\n/g, "\n");
fs.writeFileSync(generatedTsPath, normalizedTs, "utf8");

// Generate typed descriptor catalog module from descriptors.v1.json
const descriptorsRaw = fs.readFileSync(descriptorsJsonPath, "utf8").replace(/\r\n/g, "\n").trim();
const descriptorsTs = `${bannerComment}

export type BehaviorScope = "app" | "station";

export interface PropDescriptor {
  readonly ty: string;
  readonly required: boolean;
  readonly default: unknown;
  readonly writes: boolean;
  /** The texts this setting takes, when it is not free text. */
  readonly values?: readonly string[];
  /** What the text must look like, when it is not free text (A-70). */
  readonly format?: "color" | "icon" | "picture" | "pdf";
  /** Smallest and largest number that make sense; milliseconds for a Duration. */
  readonly min?: number;
  readonly max?: number;
  /** Operators read it, so it can be translated (A-68). */
  readonly shown?: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
  /** One-line help Studio shows next to the setting (A-33). */
  readonly doc?: string;
}

export interface ParamDescriptor {
  readonly name: string;
  readonly ty: string;
  /** May be left out of a call (A-54). */
  readonly optional?: boolean;
  /** Operators read it, so it can be translated (A-68). */
  readonly shown?: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface TriggerDescriptor {
  readonly binders: readonly ParamDescriptor[];
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface ActionDescriptor {
  readonly args: readonly ParamDescriptor[];
  readonly variadic: boolean;
  readonly return_ty: string;
  readonly async: boolean;
  readonly idempotent: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface ExprDescriptor {
  readonly ty: string;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

/** How authors name things of a kind in plain words: \`Select\` → "list" (A-42). */
export interface NounDescriptor {
  readonly word: string;
  /** Last words of a name that already say it, so none is added. */
  readonly also?: readonly string[];
}

export interface BehaviorDescriptor {
  readonly kind: string;
  readonly version: number;
  readonly singleton: string | null;
  readonly scopes: readonly BehaviorScope[];
  readonly props: Readonly<Record<string, PropDescriptor>>;
  readonly triggers: Readonly<Record<string, TriggerDescriptor>>;
  readonly actions: Readonly<Record<string, ActionDescriptor>>;
  readonly expressions: Readonly<Record<string, ExprDescriptor>>;
  readonly host_capabilities: readonly string[];
  readonly noun?: NounDescriptor;
}

export interface WidgetDescriptor {
  readonly kind: string;
  readonly container: boolean;
  readonly provides_row: boolean;
  readonly props: Readonly<Record<string, PropDescriptor>>;
  readonly triggers: Readonly<Record<string, TriggerDescriptor>>;
  readonly noun?: NounDescriptor;
  /** What the Instancer must be able to do for this widget (A-56). */
  readonly host_capabilities?: readonly string[];
  /** What events can do with it (\`info.fail("…")\`, A-82). */
  readonly actions?: Readonly<Record<string, ActionDescriptor>>;
  /** What events and settings can read of it (\`lot.locked\`, A-82). */
  readonly expressions?: Readonly<Record<string, ExprDescriptor>>;
}

export type ThemeScheme = "dark" | "light";

/** How a theme draws things; \`styles.css\` of the renderer has one part for each (A-59). */
export type ThemeStyle = "standard" | "retro" | "terminal" | "minimal" | "sign";

/** The four colours of one \`Tone\` (A-55), as \`#rrggbb\`. */
export interface ToneColors {
  readonly bg: string;
  readonly border: string;
  readonly text: string;
  /** Strong fill under white text. */
  readonly solid: string;
}

/** A look an app can choose with \`theme = "…"\` (A-55). */
export interface ThemeDescriptor {
  /** Name written in the app file. */
  readonly id: string;
  readonly label: string;
  readonly doc: string;
  readonly scheme: ThemeScheme;
  /** Shapes, lines and lettering (A-59). */
  readonly style: ThemeStyle;
  /** Corner radius in pixels. */
  readonly radius: number;
  /** Colours by part (\`bg\`, \`surface\`, \`primary\`, …). */
  readonly colors: Readonly<Record<string, string>>;
}

/** How round corners can be (A-70). */
export interface CornerDescriptor {
  readonly id: string;
  /** Corner radius in pixels. */
  readonly radius: number;
}

/** A drawing that comes with Gembarq (A-70): lines on a 24 by 24 grid. */
export interface IconDescriptor {
  readonly name: string;
  /** The \`d\` of an SVG path, drawn with a line and not filled. */
  readonly path: string;
  /** More words that find it in Studio. */
  readonly words: string;
}

/** One answer for \`window = "…"\` in the app header (A-80). */
export interface WindowDescriptor {
  readonly id: string;
  /** Name Studio shows. */
  readonly label: string;
  /** One line on what it does. */
  readonly doc: string;
}

/** One argument of a function (A-62). */
export interface FunctionParam {
  readonly name: string;
  /** \`Pattern\` is a text pattern written in place, \`Any\` a text, list or map, \`Number\` an Int or Float. */
  readonly ty: string;
  /** What Studio writes when the function is picked, as source. */
  readonly sample?: string;
}

/** A function that expressions can call (A-62). */
export interface FunctionDescriptor {
  readonly name: string;
  readonly args: readonly FunctionParam[];
  readonly return_ty: string;
  /** One line of help. */
  readonly doc: string;
  /** The call in plain words; \`{0}\` is the first argument. */
  readonly words?: { readonly says?: string; readonly asks?: string; readonly names?: string };
  readonly host_capabilities?: readonly string[];
}

export interface DescriptorCatalog {
  readonly behaviors: Readonly<Record<string, BehaviorDescriptor>>;
  readonly singletons: Readonly<Record<string, string>>;
  readonly common_widget_props: Readonly<Record<string, PropDescriptor>>;
  readonly widgets: Readonly<Record<string, WidgetDescriptor>>;
  /** A trigger in plain words, \`{name}\` standing for the thing's noun (A-42). */
  readonly trigger_words: Readonly<Record<string, string>>;
  /** Functions that expressions can call, in the order Studio lists them (A-62). */
  readonly functions: readonly FunctionDescriptor[];
  /** Looks an app can choose, in the order Studio shows them (A-55). */
  readonly themes: readonly ThemeDescriptor[];
  /** Tone colours for dark and for light themes, keyed by lower-case tone name (A-55). */
  readonly tones: Readonly<Record<ThemeScheme, Readonly<Record<string, ToneColors>>>>;
  /** How round corners can be (A-70). */
  readonly corners: readonly CornerDescriptor[];
  /** How the window of an app can open (A-80). */
  readonly windows: readonly WindowDescriptor[];
  /** Built-in drawings, in the order Studio shows them (A-70). */
  readonly icons: readonly IconDescriptor[];
}

export const BUILTIN_DESCRIPTORS: DescriptorCatalog = ${descriptorsRaw};
`;

fs.writeFileSync(descriptorsTsPath, descriptorsTs.replace(/\r\n/g, "\n"), "utf8");

// The themes and tone colours (A-55) as custom properties for the renderer.
{
  const { themes, tones } = JSON.parse(descriptorsRaw);
  const vars = (t) => [
    `  color-scheme: ${t.scheme};`,
    ...Object.entries(t.colors).map(([part, c]) => `  --gembarq-${part}: ${c};`),
    `  --gembarq-radius: ${t.radius}px;`,
    // Words on the solid lines of the signs style. The main colour may be the author's own (A-70).
    `  --gembarq-line-text: ${t.colors["primary-text"]};`,
    ...Object.entries(tones[t.scheme]).flatMap(([name, c]) =>
      Object.entries(c).map(([part, v]) => `  --gembarq-tone-${name}-${part}: ${v};`),
    ),
  ];
  const block = (selector, lines) => `${selector} {\n${lines.join("\n")}\n}\n`;
  const standard = themes.find((t) => t.id === "industrial-dark");
  const css = [
    "/*\n * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.\n * Generated from crates/gembarq-behaviors/descriptors/themes.json via `node scripts/codegen-ir.mjs`.\n */\n",
    "/* The standard look, also for a theme name this version does not know. */",
    block(".gembarq-root", vars(standard)),
    ...themes.filter((t) => t !== standard).map((t) => block(`.gembarq-root[data-gembarq-theme="${t.id}"]`, vars(t))),
    "/* A widget with a tone reads its colours from these. */",
    ...Object.keys(tones.dark).map((name) =>
      block(
        `.gembarq-root [data-tone="${name}"]`,
        [...["bg", "border", "text", "solid"].map((part) => {
          // Neutral has no colour of its own: it wears the theme's, so it never clashes with it.
          const own = name === "neutral" ? { bg: "surface-alt", border: "border", text: "text" }[part] : undefined;
          return `  --tone-${part}: var(--gembarq-${own ?? `tone-${name}-${part}`});`;
        }), "  --tone-on: #ffffff;"],
      ),
    ),
  ].join("\n");
  fs.writeFileSync(path.join(repoRoot, "packages", "runtime-svelte", "src", "themes.generated.css"), css, "utf8");
}

// The AI-assistant guide Studio writes into new project folders as AGENTS.md (A-43).
const projectGuide = fs.readFileSync(projectGuidePath, "utf8").replace(/\r\n/g, "\n");
fs.writeFileSync(
  projectGuideTsPath,
  [
    "/*",
    " * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.",
    " * Generated from templates/project/AGENTS.md via `node scripts/codegen-ir.mjs`.",
    " */",
    "",
    "/** The AGENTS.md of a new project; `{{app}}`, `{{main}}`, `{{mocks}}` and `{{tests}}` are filled in. */",
    `export const PROJECT_GUIDE_TEMPLATE = ${JSON.stringify(projectGuide)};`,
    "",
  ].join("\n"),
  "utf8",
);

// The helper's language sheet (A-36): one text file, read by `gembarq-c corpus` and by Studio.
const languageSheet = fs.readFileSync(languageSheetPath, "utf8").replace(/\r\n/g, "\n").trimEnd();
fs.writeFileSync(
  languageSheetTsPath,
  [
    "/*",
    " * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.",
    " * Generated from crates/gembarq-c/src/language-sheet.txt via `node scripts/codegen-ir.mjs`.",
    " */",
    "",
    "/** What a small model needs to write one event; `gembarq-c corpus` uses the same text. */",
    `export const LANGUAGE_SHEET = ${JSON.stringify(languageSheet)};`,
    "",
  ].join("\n"),
  "utf8",
);

// Edit-engine contract (RFC-001 §8.3): EditCommand, Snapshot, results, view model.
const editSchema = JSON.parse(fs.readFileSync(editSchemaPath, "utf8"));
const editBanner = bannerComment.replace("crates/gembarq-ir", "crates/gembarq-edit");
const rawEditTs = await compile(editSchema, "EditContract", {
  bannerComment: editBanner,
  unreachableDefinitions: true,
  additionalProperties: false,
  format: true,
  style: {
    semi: true,
    singleQuote: false,
    trailingComma: "all",
    printWidth: 100,
    endOfLine: "lf",
  },
});
fs.writeFileSync(editTsPath, rawEditTs.replace(/\r\n/g, "\n"), "utf8");
console.log("Generated:", path.relative(repoRoot, irSchemaPath));
console.log("Generated:", path.relative(repoRoot, descriptorsJsonPath));
console.log("Generated:", path.relative(repoRoot, generatedTsPath));
console.log("Generated:", path.relative(repoRoot, descriptorsTsPath));
console.log("Generated:", path.relative(repoRoot, editSchemaPath));
console.log("Generated:", path.relative(repoRoot, editTsPath));
