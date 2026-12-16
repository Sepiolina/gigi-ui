# Reference Applications

These two `.gigiui` applications validate every v1 milestone from parsing (PR-02) through Studio e2e (PR-16):

- `mes_station_rest.gigiui` — REST-first shop-floor MES station (login/context handoff via `global`, polling without overlap, double-scan drop with audio feedback, strict `local` teardown on `station.exit`).
- `tool_batch_processor.gigiui` — Internal engineering tool replacing Tkinter/PySide6 utilities (file picker + drag-drop, multipart upload, SSE live log feed, results table, native Save-As download).
