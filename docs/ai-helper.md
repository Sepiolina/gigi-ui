# The AI helper in Gembarq Studio

Studio has a small helper that rewrites **one event** from a sentence: "go to Done after ten
presses", "show an error toast when the API fails". It runs a language model **on your own
computer**. It is **off by default**: turn it on in **Help → About Gembarq Studio** with **AI helper
(optional)**. Until then Studio shows no helper buttons. Nothing leaves the machine, and nothing changes in your app until you accept the diff.

This page covers using it, choosing a model, and training a smaller one. For working on the
Gembarq code base with an AI coding assistant, see [AGENTS.md](../AGENTS.md).

## How it works

1. You pick an event and ask for a change.
2. Studio sends the model three things:
   - the event's code;
   - the names in scope with their types: fields, widgets, behaviors and APIs;
   - a short language sheet, [`language-sheet.txt`](../crates/gembarq-c/src/language-sheet.txt).
3. The compiler checks the answer. If it has errors, Studio sends the readable error messages back
   and asks again, up to **three answers** in all.
4. You see the change as a line diff and choose **Apply**, **Ask again** or **Discard**. An applied
   change can be undone like any other edit (Ctrl+Z).

The helper only ever sees and changes the one event, so a small model (1–4 B parameters) is
enough. The compiler, not the model, has the last word.

## Set it up

You need an OpenAI-compatible chat server (`/v1/chat/completions`) on this computer. Studio
refuses any address that is not `localhost`, `127.x.x.x` or `[::1]`.

**Ollama** (the default setting):

```bash
ollama pull qwen2.5-coder:3b
```

```bash
ollama serve
```

**llama.cpp:**

```bash
llama-server -m qwen2.5-coder-3b-instruct-q4_k_m.gguf --port 8080
```

In Studio, use the address `http://127.0.0.1:8080/v1`. LM Studio and other local servers work the
same way: give their `/v1` address.

In Studio: turn the helper on (Help → About Gembarq Studio), select an event (Events, or a box in Diagrams), open the Inspector and click
**Ask the helper…**. The dialog shows which model it uses ("Model: … at …"); click that line to
change **Address** (default `http://localhost:11434/v1`) and **Model** (default
`qwen2.5-coder:3b`). The settings are saved per user.

In browser dev mode (`pnpm dev`) the page calls the server directly, so the server must accept
requests from `http://localhost:1430`. Ollama allows `localhost` pages by default; for another
origin, set `OLLAMA_ORIGINS`. The desktop app sends the request from its Rust side and has no such
limit.

## Getting good answers

- **Say what should happen, in the event's terms:** "when the badge is empty, show a warning and
  stop", not "fix it".
- **Name things as they are named in the app** (`local.count`, `submit`, `Done`). The helper sees
  only the names in scope for that event.
- **Keep each request to one change.** Ask again for the next one; each answer is checked.
- If no answer compiles after three tries, the dialog says so. Try a clearer request or a bigger
  model, or make the change by hand.

Models to try, from small to large: `qwen2.5-coder:1.5b`, `qwen2.5-coder:3b`,
`qwen2.5-coder:7b`, `llama3.2:3b`. Larger models need fewer retries but answer more slowly on a
factory PC.

## Train or tune a model for Gembarq

`gembarq-c corpus` turns `.gembarq` apps into chat training records in the same format the helper
sends. Every expected answer compiles without errors.

```bash
cargo run -p gembarq-c -- corpus --out corpus.jsonl examples/ path/to/your/apps/
```

Each line is one record:

```json
{"kind": "write_event", "split": "train", "source": "examples/mes_station_rest.gembarq",
 "code": "…", "messages": [{"role": "system", …}, {"role": "user", …}, {"role": "assistant", …}]}
```

| `kind` | The model is given | It should answer |
| --- | --- | --- |
| `write_event` | an event's trigger with an empty body and its steps in plain words | the whole event |
| `repair_event` | the event with one name misspelt, plus the compiler's problems | the fixed event |
| `fix` | an explain page's example and its problems | the fix |

- About one record in ten goes to `split: "eval"` (set this with `--eval-every <n>`). The split is
  a stable hash, so records stay in the same split between runs. Train on `train` only.
- `messages` is ready for chat fine-tuning tools that read OpenAI-style records (for example LoRA
  with Unsloth, Axolotl or MLX). Export the tuned model to GGUF and load it in Ollama or llama.cpp.
- **Measure with the compiler:** for each `eval` record, send the model the `system` and `user`
  messages, take the ```` ```gembarq ```` block from its reply, put it in place of the event and run
  `gembarq-c check`. The share that compiles, and how many retries it took, is a better score than
  text similarity.
- More apps make a better corpus. Files with errors are skipped, so run `gembarq-c check` on your
  apps first.

## For developers changing the helper

| What | Where |
| --- | --- |
| Prompt building, the retry loop, extracting and patching the event | `packages/studio-ide/src/model/helper.ts` |
| The dialog | `packages/studio-ide/src/ui/HelperDialog.svelte` |
| The localhost-only check (browser) | `packages/studio-ide/src/host.ts` (`isLoopbackUrl`, `assertLoopback`) |
| The desktop request | `apps/studio-tauri/src-tauri/src/helper.rs` |
| The language sheet (one file for training and use) | `crates/gembarq-c/src/language-sheet.txt`, then `pnpm codegen:ir` |
| The corpus | `crates/gembarq-c/src/corpus_cmd.rs` |

- **Keep the prompt and the corpus in step.** If you change what the helper sends, change
  `corpus_cmd.rs` the same way, so a tuned model sees prompts like the ones it was trained on.
- **Keep it on this computer.** Don't widen the loopback check. A remote model would send the
  app's code off the machine.
- **Tests:** `helper.test.ts` runs the loop against the real compiler with scripted model answers.
  `apps/studio-tauri/e2e/errors-helper.spec.ts` does the same in the browser. Neither needs
  a model server.
