/** `mes_station_rest.gembarq` → stem and extension, so the stem keeps the room (A-32). */
export function splitFileName(name: string): { stem: string; ext: string } {
  const i = name.lastIndexOf(".");
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: "" };
}
