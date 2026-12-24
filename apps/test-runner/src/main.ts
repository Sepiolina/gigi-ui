/** `gembarq-test`: runs the tests of apps from a terminal or on a build server (A-66). */
import { gunzipSync } from "node:zlib";
import { LocalEngineClient } from "@gembarq/studio-ide/apptest";
import { Engine, initSync } from "gembarq-wasm-web";
import packed from "virtual:compiler";
import { runCommand } from "./command.js";

process.exitCode = await runCommand(process.argv.slice(2), {
  engine: () => {
    initSync({ module: gunzipSync(Buffer.from(packed, "base64")) });
    return new LocalEngineClient({ Engine });
  },
  print: (line) => process.stdout.write(`${line}\n`),
  color: process.stdout.isTTY === true && process.env["NO_COLOR"] === undefined,
});
