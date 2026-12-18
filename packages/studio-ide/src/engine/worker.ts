/**
 * Studio engine worker entry (RFC-001 §8.1). Loads the `gigiui-wasm` web build and serves it
 * with {@link serveEngine}. The app's bundler maps `gigiui-wasm-web` to the `wasm-bindgen
 * --target web` output (`target/wasm-web`, built by `node scripts/build-wasm.mjs`).
 */
import init, { Engine } from "gigiui-wasm-web";
import { LocalEngineClient } from "./client.js";
import { serveEngine, type Endpoint } from "./rpc.js";

serveEngine(
  self as unknown as Endpoint,
  init().then(() => new LocalEngineClient({ Engine })),
);
