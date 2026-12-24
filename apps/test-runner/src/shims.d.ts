/** The web build of the compiler (`node scripts/build-wasm.mjs`), see vite.config.ts. */
declare module "gembarq-wasm-web" {
  import type { WasmEngineModule } from "@gembarq/studio-ide/apptest";
  export const Engine: WasmEngineModule["Engine"];
  export function initSync(input: { module: Uint8Array }): unknown;
}

/** The compiler itself, packed into the command by vite.config.ts (gzip, base64). */
declare module "virtual:compiler" {
  const packed: string;
  export default packed;
}
