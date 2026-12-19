# Reference Applications

These two `.gembarq` applications validate every v1 milestone from parsing (PR-02) through Studio e2e (PR-16):

- `mes_station_rest.gembarq` — REST-first shop-floor MES station (login/context handoff via `global`, polling without overlap, double-scan drop with audio feedback, strict `local` teardown on `station.exit`).
- `tool_batch_processor.gembarq` — Internal engineering tool replacing Tkinter/PySide6 utilities (file picker + drag-drop, multipart upload, SSE live log feed, results table, native Save-As download).

## `mock-server/`

`gembarq-mock-server` is a small axum server used by the `gembarq-host` integration tests (PR-11). It serves JSON echo, multipart, flaky/slow/status routes, downloads, an SSE stream that honors `Last-Event-ID`, and a package route with `ETag`. Run it by hand with `cargo run -p gembarq-mock-server -- 8080`.
