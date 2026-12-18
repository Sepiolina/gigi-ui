/** `wasm-bindgen --target web` build of `crates/gigiui-wasm` (aliased by the Studio's Vite config). */
declare module "gigiui-wasm-web" {
  import type { WasmEditEngine } from "@gigiui/ir-types/edit";
  export default function init(input?: unknown): Promise<unknown>;
  export const Engine: { new (): WasmEditEngine; legend(): string };
}
