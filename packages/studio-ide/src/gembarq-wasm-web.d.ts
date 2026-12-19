/** `wasm-bindgen --target web` build of `crates/gembarq-wasm` (aliased by the Studio's Vite config). */
declare module "gembarq-wasm-web" {
  import type { WasmEditEngine } from "@gembarq/ir-types/edit";
  export default function init(input?: unknown): Promise<unknown>;
  export const Engine: { new (): WasmEditEngine; legend(): string };
}
