/**
 * Signing setup helpers (RFC-001 §11.4 – §11.5, A-34): pure text for the signing guide, so the
 * dialog and its tests agree on what a PC needs.
 */
import { texts, tr } from "../i18n/index.js";

/** Where a PC keeps `instancer.toml` and, next to it, `trusted_keys.toml`. */
export const INSTANCER_CONFIG_DIRS = {
  windows: "%ProgramData%\\Gembarq\\",
  linux: "/etc/gembarq/",
} as const;

/** Key names `gembarq-c keygen` accepts. */
export const KEY_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Problem with a proposed key name, or `null` when it can be used. */
export function keyNameProblem(name: string, existing: readonly string[]): string | null {
  if (name === "") return tr("Give the key a name, such as the line or team it signs for.");
  if (!KEY_NAME.test(name)) return tr("Use lower-case letters, digits, “.”, “_” and “-”, starting with a letter or digit.");
  if (existing.includes(name)) return tr("You already have a key named “{1}”.", name);
  return null;
}

/** A free key name: `dev` first, then `dev-2`, `dev-3`, … */
export function suggestKeyName(existing: readonly string[]): string {
  if (!existing.includes("dev")) return "dev";
  for (let i = 2; ; i++) if (!existing.includes(`dev-${i}`)) return `dev-${i}`;
}

/** The `[trust]` table of `instancer.toml` that accepts packages signed by `keyIds`. */
export function instancerTrustToml(keyIds: readonly string[]): string {
  const keys = keyIds.map((k) => `"${k}"`).join(", ");
  return `[trust]\nmode     = "dev_key"\nkeys     = [${keys}]\nkeystore = "trusted_keys.toml"\n`;
}

/** The same setup with the command-line compiler, for browser dev mode and CI. */
export function cliSigningSteps(name: string, file = "app.gembarq"): string[] {
  const pkg = file.replace(/\.gembarq$/, "");
  return [
    `gembarq-c keygen --name ${name}`,
    `gembarq-c pack --sequence 1 --key <key folder>/${name}.ed25519 --out ${pkg}.gembarq.pkg ${file}`,
    `gembarq-c verify --trusted-keys <key folder>/${name}.trusted_keys.toml ${pkg}.gembarq.pkg`,
  ];
}

/** What a PC says when it refuses a package, and what to do about it. */
export const SIGNING_TROUBLE: ReadonlyArray<{ readonly symptom: string; readonly fix: string }> = texts(["symptom", "fix"], [
  {
    symptom: "The PC says the key is not trusted",
    fix: "Its trusted_keys.toml does not list the key, or instancer.toml's [trust] keys leaves it out. Repeat step 2 on that PC.",
  },
  {
    symptom: "The PC keeps the old version",
    fix: "PCs only accept a higher sequence number than the package they run. Leave “Next sequence number automatically” on.",
  },
  {
    symptom: "The PC refuses an unsigned package",
    fix: "Unsigned packages work only where trust.mode is \"dev_unsigned\", and never when GEMBARQ_ENV=production. Sign it.",
  },
  {
    symptom: "You lost the key or it may have leaked",
    fix: "Create a new key, add it to every PC's trusted_keys.toml, publish with it, then remove the old key id from the PCs.",
  },
]);
