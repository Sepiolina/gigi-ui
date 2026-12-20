# Reference Applications

These two `.gembarq` applications validate every v1 milestone from parsing (PR-02) through Studio e2e (PR-16):

- `mes_station_rest.gembarq` — REST-first shop-floor MES station (login/context handoff via `global`, polling without overlap, double-scan drop with audio feedback, strict `local` teardown on `station.exit`).
- `tool_batch_processor.gembarq` — Internal engineering tool replacing Tkinter/PySide6 utilities (file picker + drag-drop, multipart upload, SSE live log feed, results table, native Save-As download).

## `guided_entry.gembarq`

A smaller example of **InputFlow** (Amendment A-31). It is not one of the two reference apps above.

- **Sign in:** Badge → Line → PIN → Start shift. The badge and PIN move on by themselves once complete. A badge scanned with the F9-prefixed wedge fills the field and confirms the step with `sign_in.next()`.
- **Goods receiving:** PO → Part → Quantity → Lot → Save. The note field is outside the flow, so it can be edited at any time. The lot is marked `keep_value: true`, so it stays filled for the next receipt after `receive.restart()`.

Backspace in an empty field reopens the previous step.

## `mock-server/`

`gembarq-mock-server` is a small axum server used by the `gembarq-host` integration tests (PR-11). It serves JSON echo, multipart, flaky/slow/status routes, downloads, an SSE stream that honors `Last-Event-ID`, and a package route with `ETag`. Run it by hand with `cargo run -p gembarq-mock-server -- 8080`.
