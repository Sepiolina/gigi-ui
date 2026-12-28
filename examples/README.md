# Reference Applications

These two `.gembarq` applications validate every v1 milestone from parsing (PR-02) through Studio e2e (PR-16):

- `mes_station_rest.gembarq` — REST-first shop-floor MES station (login/context handoff via `global`, polling without overlap, double-scan drop with audio feedback, strict `local` teardown on `station.exit`).
- `tool_batch_processor.gembarq` — Internal engineering tool replacing Tkinter/PySide6 utilities (file picker + drag-drop, multipart upload, SSE live log feed, results table, native Save-As download).

## Tests

Ten of the apps have tests next to them (`<app>.tests.json`, Amendment A-66). Open an example in Studio, then **Preview**, **Tests** and **Run all tests**, or run them all with `gembarq-test` ([docs/app-tests.md](../docs/app-tests.md)). CI does the latter.

## `count_boxes.gembarq`

**One app in two languages** (Amendment A-68). It is written in English, and `language th` at its end holds the Thai texts. Operators change the language with the buttons at the top, also in Studio's Preview. What the app keeps and logs stays English. In Studio, **File → Languages…** shows the texts next to each other. To start a client PC in Thai, put this at the top of its `instancer.toml`:

```toml
language = "th"
```

## `rest_orders.gembarq`

A **normal REST server** from the list to the delete button (Amendment A-64). Copy the requests you need; [docs/rest-apis.md](../docs/rest-apis.md) has more of them.

- **List:** `GET /orders?status=open&status=hold&q=…&page=1&pageSize=8`, with a search that waits until you stop typing, a filter and pages.
- **Open, change, delete:** `GET`, `PATCH` with only the changed fields and `If-Match`, and `DELETE` after a question. When somebody else changed the order in the meantime, the server answers 412 and the app says so.
- **Add:** `POST`, with the server's own words when it refuses (`BAD-1` as the part number).

`rest_orders.mocks.json` is a made-up server that keeps the changes while Preview is open. Its scenarios `changed_by_somebody_else`, `not_signed_in` and `server_down` show the problems. For a real one, run `cargo run -p gembarq-mock-server` and use `http://localhost:8080/api` as the address, in Studio's **Test server…** or in `instancer.toml`:

```toml
[config]
orders_url = "http://localhost:8080/api"

[profiles.orders]
headers = { "X-Api-Key" = "env:ORDERS_KEY" }
# or: basic = { user = "station-7", password = "env:ORDERS_PASSWORD" }
```

## `guided_entry.gembarq`

A smaller example of **InputFlow** (Amendment A-31). It is not one of the two reference apps above.

- **Sign in:** Badge → Line → PIN → Start shift. The badge and PIN move on by themselves once complete. A badge scanned with the F9-prefixed wedge fills the field and confirms the step with `sign_in.next()`.
- **Goods receiving:** PO → Part → Quantity → Lot → Save. The note field is outside the flow, so it can be edited at any time. The lot is marked `keep_value: true`, so it stays filled for the next receipt after `receive.restart()`.

Backspace in an empty field reopens the previous step.

## `torque_log.gembarq`

A small example of **RecordStore** (Amendment A-44): records kept on the client PC, with no server.

- **Setup:** operator ID and torque tool are entered once and stay until **Change** is pressed.
- **Check:** each saved check (serial, torque, Pass/Fail against the limits, time) goes into the `torque_checks` file and to the top of the table, which shows the newest 50.
- **Export to CSV…** writes every saved check through the Save dialog; the `as "…"` names of the record type are the column titles.

`torque_log.mocks.json` starts the record file with two checks in Preview.

## `batch_record.gembarq`

A **record station** (Amendments A-80 to A-82) with few steps: one unit after the other is checked by a server, saved there and on the PC, and exported as a report. It opens in **full screen**.

- **Batch** is a `LockPanel`: the operator fills in the fields once and presses **Lock values**, which greys them. `batch.lock()` in the save event does it too, and `batch.missing` names a field that is still empty.
- **The banner** is told what to say: `info.ok("…")`, `info.warn("…")` and `info.fail("…")` give the colour and the sound.
- **`ok_when`** in the API is for a server that answers 200 even when it refuses. `Err(e)` then has its reason.
- **Line** opens a list to choose from (`alert.choose`), and **Note** a `Popup` with a field of its own.
- `store.find("serial", …)` finds a unit that is in the report already, and `await store.add(…)` says by itself when it cannot save.

## `packing_alerts.gembarq`

A small example of **popups** (Amendment A-54): the event waits until the operator has closed one.

- **How to pack** shows a popup with an OK button, and **Clear the box…** asks with two buttons.
- **A wrong part** (scan anything but `A-100`) opens an alert that is hard to close: its button must be held for three seconds.
- **Every third wrong part** needs the line leader's code (`leader_code` in the config, `LEAD-7` here), scanned or typed.

## `log_files.gembarq`

A small example of the **folder and file tools** (Amendment A-60): finding a tester's log, with no server.

- **Files** lists the newest logs of the folder that the client PC calls `tester_logs`, with search and a "changed today" filter. **Other folder…** lets the operator point at a USB stick or another share until the app closes; leave `choose: true` out and the path is fixed.
- **Pick a CSV log** to read it into the table: `CsvReader` finds the column titles below the lines about the tester. A log that does not fit says which line and column. The viewer shows every kind of text file and marks lines with `FAIL` or `ERROR`.
- **Tick logs and press Copy** to keep copies in `log_archive`. A copy never replaces a file.

Each client PC sets the folders in `instancer.toml`:

```toml
[folders]
tester_logs = 'D:\Tester\Logs'
log_archive = { path = '\\server\archive\logs', write = true }
```

`log_files.mocks.json` fills `tester_logs` in Preview.

## `shared_results.gembarq`

A small example of a **folder on the network that can be away** (Amendment A-76): a scale that writes its results to a share.

- **Save result** adds a line to `2026-12-26\scale1_results.csv`: `new_folder: "day"` makes the folder and `prefix: "scale1_"` starts the name. With `when_away: "keep"` the line waits on the PC while the network is down, also after a restart, and is sent once the folder is back.
- **The banner** reads `results.reachable` and `results.waiting`. The events `on results.away` and `on results.back` do something at the moment it changes.
- **Send the shift report** first asks `await results.check()` and does something else when the folder is away.

Each client PC sets the folder in `instancer.toml` (`line_results = { path = '\\nas01\line\results', write = true }`). In Preview, untick **“line_results” can be reached** in the Simulator to try it.

## `report_reader.gembarq`

A small example of the **text tools** (Amendment A-62): pulling values out of a tester's text reports.

- **Pick a report** to read it. The serial number comes from a pattern (`find(text, "\\bSN-[0-9]{{6}}\\b")`), the date from the text after `Date: `, and each `Step … PASS` line becomes a row of the table (`find_parts`). Commas in numbers (`11,98`) are fine.
- **Error codes** are looked for all at once (`find_words(text, local.codes)`), and the viewer marks the lines that hold one.
- `SN-9…` numbers are sample parts: `like(local.serial, "SN-9*")` uses `*` for any text.

Each client PC sets the folder in `instancer.toml` (`tester_reports = 'D:\Tester\Reports'`); `report_reader.mocks.json` fills it in Preview.

## `part_picker/`

**Picture buttons and a look of your own** (Amendment A-70), with the pictures in `part_picker/assets/`.

- **Press a picture** to take a part: `picture: "parts/bolt.svg"`, `picture_at: "fill"`. The picture next to the list follows the last part: `Image(src: "parts/{local.last}.svg")`.
- **Icons** on titles and buttons need no file (`icon: "check"`). **Start again** shows only its icon; its words are read out and are what a test presses.
- **One colour, one shape:** `color = "#0f4c81"` and `corners = "round"` in the header change the whole app; `color` on a widget changes that one.

The four pictures were drawn for this example.

## `work_instructions/`

A small example of the **PDF viewer** (Amendment A-56), with its PDFs in `work_instructions/assets/`.

- **Scan a part** (`A-100` or `B-200`), or press its button, to see its PDF: `src: "wi/{local.part}.pdf"`. A part without one says so.
- Operators zoom (Ctrl + wheel, pinch, buttons), drag the page, turn pages, search, and open a larger view. **F7** and **F8** turn pages too, through the `page` binding.
- **Start the job** stays off until the last page was shown (`on instruction.page_changed(page) when page == local.pages`).

`gembarq-c pack` and Studio's Publish pack the `assets` folder next to the app. The two PDFs were made for this example.

## `mock-server/`

`gembarq-mock-server` is a small axum server used by the `gembarq-host` integration tests (PR-11). It serves a REST resource (`/api/orders`, used by `rest_orders.gembarq`), JSON echo, multipart, flaky/slow/status routes, downloads, an SSE stream that honors `Last-Event-ID`, and a package route with `ETag`. Run it by hand with `cargo run -p gembarq-mock-server -- 8080`.
