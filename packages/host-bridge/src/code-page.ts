/** Text of files that older Windows programs wrote (A-60). */

/** The code page Windows used before UTF-8, by the language of the PC. */
const PAGES: Readonly<Record<string, string>> = {
  th: "windows-874",
  ja: "shift_jis",
  ko: "euc-kr",
  zh: "gbk",
  ru: "windows-1251",
  uk: "windows-1251",
  bg: "windows-1251",
  pl: "windows-1250",
  cs: "windows-1250",
  sk: "windows-1250",
  hu: "windows-1250",
  ro: "windows-1250",
  el: "windows-1253",
  tr: "windows-1254",
  he: "windows-1255",
  ar: "windows-1256",
  vi: "windows-1258",
};

/** For text that is not Unicode: nothing in such a file says how it was written. */
export function oldCodePage(language: string = globalThis.navigator?.language ?? ""): string {
  const tag = language.toLowerCase();
  if (/^zh-(tw|hk|mo|hant)/.test(tag)) return "big5";
  return PAGES[tag.split("-")[0]!] ?? "windows-1252";
}
