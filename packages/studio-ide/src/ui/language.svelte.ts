/** Which language Studio speaks (A-69): kept per user, English until somebody picks another. */
import { onTextRead, setStudioLanguage, STUDIO_LANGUAGES, type Catalog, type StudioLanguage } from "../i18n/index.js";

export const LANGUAGE_KEY = "gembarq.studio.language";

let changes = $state(0);
onTextRead(() => void changes);

let shown = $state.raw<Catalog>({});
/** The translations on screen now, empty for English. The engine gets them too, for its words. */
export function shownTexts(): Catalog {
  return shown;
}

/** Read when it is needed: most people use one language. */
const CATALOGS: Readonly<Record<Exclude<StudioLanguage, "en">, () => Promise<{ default: Catalog }>>> = {
  th: () => import("../i18n/th.json"),
};

export function parseLanguage(raw: string | null | undefined): StudioLanguage {
  return STUDIO_LANGUAGES.find((l) => l.code === raw)?.code ?? "en";
}

export function loadLanguage(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): StudioLanguage {
  try {
    return parseLanguage(storage?.getItem(LANGUAGE_KEY));
  } catch {
    return "en";
  }
}

export function saveLanguage(code: StudioLanguage, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(LANGUAGE_KEY, code);
  } catch {
    // Not remembered in private mode; the choice still applies to this window.
  }
}

/** Shows Studio in `code` from now on, also the next time it starts. */
export async function chooseLanguage(code: StudioLanguage): Promise<void> {
  await showLanguage(code);
  saveLanguage(code);
}

/** Shows Studio in `code`. Await it before the first screen, so that nothing changes its words. */
export async function showLanguage(code: StudioLanguage): Promise<void> {
  const texts = code === "en" ? {} : (await CATALOGS[code]()).default;
  setStudioLanguage(code, texts);
  shown = texts;
  changes += 1;
  if (typeof document !== "undefined") document.documentElement.lang = code;
}
