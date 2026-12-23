import { describe, expect, it } from "vitest";
import { ACCENT_KEY, THEME_KEY, loadAccent, loadTheme, parseAccent, parseTheme, resolveTheme, saveAccent, saveTheme } from "./theme.js";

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

  it("remembers Studio's colour, blue when unknown or not storable", () => {
    const saved = new Map<string, string>();
    saveAccent("teal", { setItem: (k, v) => void saved.set(k, v) });
    expect(saved.get(ACCENT_KEY)).toBe("teal");
    expect(loadAccent({ getItem: (k) => saved.get(k) ?? null })).toBe("teal");
    expect(parseAccent("mauve")).toBe("blue");
    expect(parseAccent(null)).toBe("blue");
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
