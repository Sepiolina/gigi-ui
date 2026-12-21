import { describe, expect, it } from "vitest";
import { cliSigningSteps, keyNameProblem, instancerTrustToml, suggestKeyName } from "./signing.js";

describe("signing helpers (A-34)", () => {
  it("checks key names like gembarq-c keygen", () => {
    expect(keyNameProblem("", [])).toMatch(/name/);
    expect(keyNameProblem("Line7", [])).toMatch(/lower-case/);
    expect(keyNameProblem("-x", [])).toMatch(/lower-case/);
    expect(keyNameProblem("dev", ["dev"])).toMatch(/already/);
    expect(keyNameProblem("line-7.a_b", ["dev"])).toBeNull();
  });

  it("suggests a free name", () => {
    expect(suggestKeyName([])).toBe("dev");
    expect(suggestKeyName(["dev", "dev-2"])).toBe("dev-3");
  });

  it("writes the station [trust] table", () => {
    const toml = instancerTrustToml(["dev:0011223344556677", "dev:8899aabbccddeeff"]);
    expect(toml).toContain('mode     = "dev_key"');
    expect(toml).toContain('keys     = ["dev:0011223344556677", "dev:8899aabbccddeeff"]');
    expect(toml).toContain('keystore = "trusted_keys.toml"');
  });

  it("gives the command-line version", () => {
    const [keygen, pack, verify] = cliSigningSteps("line7", "packing.gembarq");
    expect(keygen).toBe("gembarq-c keygen --name line7");
    expect(pack).toContain("--key <key folder>/line7.ed25519 --out packing.gembarq.pkg packing.gembarq");
    expect(verify).toContain("line7.trusted_keys.toml packing.gembarq.pkg");
  });
});
