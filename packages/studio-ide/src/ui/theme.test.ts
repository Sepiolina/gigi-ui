import { describe, expect, it } from "vitest";
import { THEME_KEY, loadTheme, nextTheme, parseTheme, resolveTheme, saveTheme } from "./theme.js";

describe("Studio theme", () => {
  it("falls back to following the system for missing or unknown values", () => {
    expect(parseTheme(null)).toBe("system");
    expect(parseTheme("sepia")).toBe("system");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("dark")).toBe("dark");
  });

  it("resolves 'system' to the OS preference", () => {
    expect(resolveTheme("system", "light")).toBe("light");
    expect(resolveTheme("system", "dark")).toBe("dark");
    expect(resolveTheme("dark", "light")).toBe("dark");
  });

  it("cycles light → dark → system", () => {
    expect(nextTheme("light")).toBe("dark");
    expect(nextTheme("dark")).toBe("system");
    expect(nextTheme("system")).toBe("light");
  });

  it("round-trips through storage and survives a broken one", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    saveTheme("light", storage);
    expect(mem.get(THEME_KEY)).toBe("light");
    expect(loadTheme(storage)).toBe("light");
    const broken = {
      getItem: (): string => {
        throw new Error("denied");
      },
      setItem: (): void => {
        throw new Error("denied");
      },
    };
    expect(loadTheme(broken)).toBe("system");
    expect(() => saveTheme("dark", broken)).not.toThrow();
  });
});
