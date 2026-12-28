# {{app}}: guide for AI coding assistants

This folder holds a **Gembarq** app: a screen app for the factory floor, written in the
`.gembarq` language and run by Gembarq Instancer. AI assistants (Codex, Antigravity, Claude Code,
Cursor, Copilot, Gemini CLI and others) read this file to learn how to work on it. People can read
it too.

| File | What it is |
| --- | --- |
| `{{main}}` | The whole app: types, state, APIs, screens ("stations"), layouts and events. |
| `{{mocks}}` | Mock API answers for Studio's Live Preview. Never shipped in packages. |
| `{{tests}}` | Tests: steps an operator takes and what must be on the screen. Missing until the first test is written. |
| `docs/` | Documentation generated from the code (`gembarq-c doc`), with a manual for operators. Don't edit generated pages by hand. |

## Work in this loop

1. Change `{{main}}`.
2. Format it: `gembarq-c fmt {{main}}`.
3. Check it: `gembarq-c check {{main}}`. Use `--format json` for machine-readable problems, and
   `--strict` to also fail on unused fields, empty events and similar.
4. For each problem code, run `gembarq-c explain <CODE>` (for example `gembarq-c explain E2001`).
   It says what the problem means, shows an example and gives the fix. Fix the cause; don't work
   around the check.
5. Repeat until it reports **0 errors and 0 warnings**. Never call a change done while the check
   fails.
6. Try it in Gembarq Studio's **Preview** with the scenarios in `{{mocks}}`, and add a mock answer
   for every endpoint you add.
7. Add or change a test in `{{tests}}` for what you changed (see [Tests](#tests)) and run them all:
   `node gembarq-test.mjs .`, or **Run all tests** in Preview. Don't change a test only to make it
   pass: first find out whether the app or the test is right.
8. If you changed what the app does, regenerate the docs: `gembarq-c doc {{main}}`.

If `gembarq-c` is not on the PATH, or you cannot find `gembarq-test.mjs`, ask the user where it is.
Both come with a Gembarq Studio release.
Don't guess whether code compiles: run the check.

## Shape of an app

One file is one app. The top level is declarative; events inside stations run in order.

```text
app "Name" version "0.1.0" start FirstStation   // header: name, version, first screen
config { … }        // settings each client PC provides (URLs, timings)
enum / type …       // your own types
global { … }        // state shared by all stations
api Name { … }      // REST endpoints
behaviors { … }     // app-wide devices and timers
events { … }        // app-wide events
station Name {      // one screen
  title = "…"
  local { … }       // this screen's state, fresh each time it opens
  behaviors { … }   // this screen's devices and timers
  layout { … }      // widgets
  events { … }      // what happens when
}
language th { … }   // translations of the texts operators see
```

## Rules that trip models up

- **State always has its scope:** `global.x`, `local.x` or `config.x`, never a bare `x`. `local`
  exists only inside a station (E1101).
- **Stations are sealed.** A station can't see another station's widgets, behaviors or locals
  (E1102, E1103). Pass data through a `global` field, then `goto Other`. `goto` takes no
  arguments.
- **`writable_by [Station, @app]`** on a global limits who may change it (E1201). Respect it, or
  change the declaration on purpose.
- **Keywords can't be names.** For example, `start`, `title`, `type`, `station`, `app`, `config`,
  `version`, `match`, `in`, `queue`, `change`, `stop`, `wait`, `set` and `reset` can't name a
  widget, field or behavior: use `start_btn` or `shift_start`. All reserved words: `app version
  start type enum config global local api behaviors events station layout title on as when else
  is set reset let goto wait stop for in match if then and or not await true false none change
  writable_by drop_if_busy cancel_previous queue`.
- **No user functions, no lambdas, no loops except `for item in list { … }`.** Expressions have
  no side effects. Built-in functions: `len format_time round trunc abs min max now`
  (`now()` only inside events), `profile(…)` and `bearer(…)` for API sign-in, and the text
  functions under [Working with text](#working-with-text).
- **Branching inside an event is `when … { } else when … { } else { }`.** There is no `if`
  statement; `if a then b else c` is an expression for values. A comma in a condition means
  "and" (`when a, b`); `or` works inside an expression.
- **Optional values (`T?`) are never unwrapped silently.** Use `x ?? fallback`,
  `when global.op is Some(op) { … }`, or `match x { Some(v) => …, None => … }`.
- **API calls return `Result`.** Handle them where you call them, with
  `match await Api.endpoint(args) { Ok(v) => …  Err(e) => … }`. A `Result` can't be stored in
  state (E2011). Use `Err(Status(409, _))`, `Err(Timeout)`, `Err(Network(msg))`, or `Err(e)` with
  `e.message`, a short sentence that is fit to show the operator.
- **`await` only inside events** (E4007), and only on API calls and async behavior actions
  (`FilePicker.open()`, …).
- **`match` must cover every case** (E3001). Add `_ => …` when in doubt.
- **`station.exit` must finish at once:** no `await`, `wait` or `goto` there (E4001, E4002).
- **Enum values are written qualified:** `Phase.Idle`, `Tone.Success`, `Key.F12`, `Cue.Pass`.
- **Lists grow with `+=`** (`set local.items += [item]`). There is no `list + list`.
  `list[i]` gives `T?`.
- **One statement per line.** An operator must stay on the line of its left operand, except
  inside `( )`, `[ ]` or `{ }`.
- **Strings** interpolate with `{…}` (`"Hello {global.name}"`). Write a literal brace as `{{` or
  `}}`, so regex patterns double them: `pattern: "[0-9]{{8}}"`, and a backslash is `\\`.
- **Durations** are literals: `250ms`, `5s`, `1m30s`.
- `Int` widens to `Float` by itself; `Float` to `Int` needs `round()` or `trunc()`.

## Events

```text
on <trigger> [as label] [drop_if_busy | cancel_previous | queue] [when <conditions>] { … }
```

- **Triggers:**
  - `app.start`, `app.error(err)` (app scope only);
  - `station.enter`, `station.exit`;
  - `change local.x(old, new)`, or the same for a global;
  - widget events: `<id>.click`, `.submit(value)`, `.changed(value)`, `.row_selected(row)`,
    `.dropped(files)`;
  - behavior events: `scanner.scan(code)`, `keys.hotkey(key)`, `timer.tick`, `stream.message(v)`,
    `watcher.file_ready(file)`, `flow.completed`.
- **Policies** decide what happens when the event fires again while still running:
  - `drop_if_busy` ignores the new trigger. Use it for buttons and polling, and add
    `drop_if_busy(feedback: Cue.Warn)` to beep.
  - `cancel_previous` restarts the event. Use it on a field's `submit`: when the operator types or scans
    something else, the event stops, so an old answer never counts for the new text.
  - `queue` runs the triggers one after another.
- **`as label`** names the event so a widget can show it is running: `busy: submit.busy` on a
  Button.
- **Actions:**
  - state: `set place = value`, `set place += n`, `reset place` (back to its initial value),
    `let name = value`;
  - flow: `goto Station`, `stop`, `wait 2s`;
  - calls: `toast.info("…")` (also `success`, `warn`, `error`), `audio.play(Cue.Pass)`,
    `log.info("…")` (also `warn`, `error`, `debug`; it writes to the log on the PC), and behavior
    actions like `refresh.restart()`;
  - on the screen: `info.ok("Saved")` shows a message in `StatusBanner#info` (also `info`, `warn`,
    `fail`, `clear()`), `serial_in.focus()` puts the cursor in a field or on a button, `lot.lock()`,
    `note.open()`;
  - popups that wait for the operator: `await alert.show("Title", "Message")` and the others
    under [Popups](#popups).
- **Saving that says itself what went wrong:** `await store.add({ … })` or `await store.export("a.csv")`
  as a line of its own shows the operator why it failed and stops the event there. Put it last. Write
  `match await …` only when something else should happen. Answers of a server always need the `match`.

## Layout

Widgets nest inside `layout { … }`. Give a widget an id with `#id` when events or other widgets
refer to it. Arguments are `name: value`.

- **Containers:** `Grid(cols: 12, gap, padding)`, `Flex(direction: "row" | "column", gap, wrap)`,
  `Panel(title)`, `Tabs { Tab(title, key) }`.
- **Show:** `Heading`, `Text`, `StatusBanner(text, tone, size)`, `Badge`, `KeyValue(items: [{ label,
  value }])`, `ProgressBar`, `Image`, `Spacer`, `LogView`.
- **Messages for the operator:** give the banner a name, `StatusBanner#info(text: "Scan a unit")`, and
  say what happened in events: `info.info("…")`, `info.ok("…")`, `info.warn("…")`, `info.fail("…")`.
  Colour and sound come with it, so there is no need for fields such as `message` and `failed`.
- **Values that stay for many units** (batch, date, line): put the fields in
  `LockPanel#lot(title: "Batch") { … }`. It has its own button, **Lock values** and then **Change**; locked
  fields are grey, and it does not lock while a field is empty. In events: `lot.lock()`,
  `lot.locked`, and `lot.missing`, the label of the first empty field
  (`when lot.missing is Some(name) { info.warn("Fill in {name} first") stop }`, on separate lines). Keep the
  values in `local`: locked ones are there again when the screen opens again.
- **A popup with your own fields:** `Popup#note(title: "Note") { … }` in the layout, `note.open()` and
  `note.close()` in events, `on note.closed`. For a question or a choice use [Popups](#popups).
- **PDFs:** `PdfView#wi(src: "wi/{local.part}.pdf", page: local.page, size: Size.Medium)`
  shows a PDF that operators zoom, drag and search. Leave `size` out and it fills the rest of the
  window on every screen; `height` sets pixels. `fit: "width" | "page"` overrides how it opens. `src` names a file in the `assets` folder next
  to the app, which is packed with it (`Image(src)` reads it too); `file: local.doc` shows a `File?`
  from a server or a file dialog instead. `page` is a two-way binding. Triggers:
  `on wi.opened(pages)`, `on wi.page_changed(page)`, `on wi.failed(message)`.
- **Files:** `FileList#files(folder: logs, bind: local.file, fill: true)` lists the files of a `Folder`
  behavior and `FileView(file: local.file, highlight: ["FAIL"], fill: true)` shows the picked one as
  text. See *Files in a folder* below. `FileField(label, bind: local.file, accept: [".csv"])` is a
  Browse button for one file (`File?`).
- **Input:** `TextInput`, `NumberInput`, `Select(options: [...])` and `Toggle`, each with
  `bind: local.x` for two-way binding. `Button(text, variant: Variant.Primary, busy)`,
  `FileDropZone`.
  `capitals: true` on a `TextInput` makes `sn-1 ` into `SN-1`, for serial and batch numbers.
- **Pictures and icons on buttons:** `Button#bolt(text: "Bolt M8", picture: "parts/bolt.png",
  picture_at: "fill", picture_size: Size.Large, wide: true)`. The picture is a file in the `assets`
  folder and `{braces}` pick it by a value. `picture_at` is `"top"`, `"left"`, `"right"`, `"fill"` (covers
  the button) or `"only"` (no words; `text` is then read out, so always write it). `icon: "print"` is a
  drawing that needs no file, used when there is no picture. `Panel`, `Tab`, `Heading`, `Text`,
  `Badge` and `StatusBanner` take an `icon` too. Names include `play`, `stop`, `check`, `cross`, `plus`,
  `refresh`, `search`, `scan`, `camera`, `save`, `print`, `send`, `trash`, `box`, `truck`, `tool`, `alert`,
  `info`, `person`; `gembarq-c check` says when one does not exist.
- **Tables:** `DataTable(rows: local.items, row_key: "id") { Column(title, value: row.field) }`.
  `row` is the current item inside the table.
- **Heights:** `DataTable`, `LogView` and `Image` take `fill: true` (the rest of the window, on every
  screen), `size: Size.Medium` (a share of it) or `height` (pixels). Prefer `fill: true` for the main
  table or log of a screen. Operators should not have to scroll: put the table beside a long form
  (`span: { sm: 12, md: 4 }`), not below it.
- **Middle of the screen:** make the screen one `Flex(direction: "column", justify: "center", align: "center")`.
- **Fields that cannot be changed:** `enabled: false` turns a field grey.
- **Every widget** has `span` (1–12, or `{ sm: 12, lg: 6 }`), `visible`, `enabled` and `tone`.
- **Screen sizes:** `sm` is used on narrow screens, `md` from 1024 and `lg` from 1280 pixels wide.
  Give input fields and panels `sm: 12` so they stack. Text, buttons, gaps and heights in pixels are
  scaled to the screen by themselves; write them for 1366 × 768.
- **Colours:** `Tone.Neutral`, `Info`, `Success`, `Warn` and `Danger` say what something means;
  `Teal`, `Violet`, `Pink` and `Orange` are free to use. `tone` colours buttons, panels, text,
  headings, banners, badges, `KeyValue` and `ProgressBar`. `Button`, `Text` and `StatusBanner` have
  `size: Size.Small | Medium | Large | Giant`; `Text` and `Heading` have `align: "center"`.
- **The look of the whole app** is `theme` in the app header: `app "Name" version "0.1.0" start Main
  { theme = "midnight" }`. Themes: `industrial-dark` (standard), `midnight`, `forest`, `ember`,
  `plum`, `graphite`, `industrial-light`, `sky`, `mint`, `paper`, `contrast-dark`,
  `contrast-light`; minimalist `minimal-light`, `minimal-dark`; like the signs in a station
  `sign-black`, `sign-blue`, `sign-yellow`; retro `retro-grey`, `retro-green`, `retro-amber`.
  Add `color = "#0f4c81"` for your own main colour (buttons, bars) and
  `corners = "square" | "soft" | "round"`.
- **How the app opens** is `window` in the app header: `window = "window"` (standard), `"maximized"` or
  `"fullscreen"`, which covers the whole screen without a border. F11 changes it. `[window]` in
  `instancer.toml` of a PC counts more.
- **Your own colour on one widget:** `color: "#e4002b"` on what takes a `tone`, instead of the tone.
  Give one colour; Gembarq works out the words, edge and background so that they stay readable. Keep
  `tone` for what means good or bad. `corners` works on `Panel`, `Button`, `Image`, `Badge` and
  `StatusBanner`; `Panel(frame: "raised" | "none")` changes its edge; `Text(bold: true)`.

### Several languages

Write the app in one language and say which in the header. A `language` block translates its texts.
The text itself is the name; `{1}`, `{2}` stand for the values in it, in their order.

```text
app "Counter" version "0.1.0" start Main { language = "en" }

language th {
  "Save" = "บันทึก"
  "{1} of {2} boxes" = "{1} จาก {2} กล่อง"     // for the text "{local.done} of {local.goal} boxes"
}
```

- Operators pick their language with `LanguagePicker()` on a screen. `language = "th"` in
  `instancer.toml` sets the first one of a client PC.
- Only what is shown changes. State, logs, requests and `match await alert.ask(…)` keep the texts of
  the app, so never compare with a translation or write `if` for a language.
- Put a whole sentence in one text. Words glued together with `+` cannot be translated well.
- `check` lists texts without a translation (W2059) and translations that nothing uses (W2060).
  After changing a text, change its name in every `language` block too.

Run `gembarq-c schema --descriptors-out catalog.json` to get every widget and behavior with each
setting's type and a one-line description. It is the exact list the compiler checks against.

## Behaviors (devices and timers)

Declare behaviors in `behaviors { Kind name { settings } }`, at app level or in a station.

| Kind | Use it for | Events | Actions |
| --- | --- | --- | --- |
| `KeyInput` | barcode scanners (`wedge: { prefix, suffix: Key.Enter, min_length }`) and hotkeys (`hotkeys: [Key.F5]`) | `scan(code)`, `hotkey(key)` | `clear()` |
| `Timer` | polling and delays (`every: 5s` or `once: 3s`, `autostart`, `immediate`) | `tick` | `start()`, `stop()`, `restart()` |
| `InputFlow` | guided entry: inputs one after another (`steps: [badge, line, pin, start_btn]`) | `completed`, `step_changed(step)` | `next()`, `back()`, `restart()` |
| `HttpStream` | server-sent events from an `SSE` endpoint (`source: Api.endpoint`) | `message(v)`, `error(e)`, `closed` | `open(args)`, `close()` |
| `FilePicker` | open and save files (station only) | | `open()`, `save_as(file, name)`, `read_text(file)` |
| `FileWatcher` | new files in a folder (`dir: config.x`, `pattern`) | `file_ready(file)`, `error(e)` | `start()`, `stop()` |
| `Folder` | the files of a folder on the client PC (`folder: "tester_logs"`, `pattern: "*.csv;*.txt"`, `subfolders`, `every: 10s`); on a network also `when_away: "keep"`, `new_folder: "day"`, `prefix: "L1_"` | `error(e)`, `away`, `back` | `refresh()`, `choose()`, `use_default()`, `read_text(file)`, `save(file, name)`, `save_text(text, name)`, `add_line(line, name)`, `make_folder(name)`, `check()`; `files`, `count`, `path`, `reachable`, `waiting` |
| `CsvReader` | a CSV or text table into a list (`rows: local.readings`) | | `read(file)`, `clear()`; `count` |
| `RecordStore` | records kept on the client PC, no server needed (`file: "checks"`, `rows: local.records`, `show: 100`) | | `add(row)`, `find("field", value)`, `export(name)`; `count` |

`toast`, `audio`, `alert` and `log` are always available; don't declare them.

### Popups

A popup stops its event until the operator closes it. Pick the call by what should close it:

| Call | Closes with | Gives |
| --- | --- | --- |
| `await alert.show("Title", "Message")` | OK | |
| `await alert.ask("Title", "Message", ["A", "B"])` | one of 1–3 buttons | the button's text |
| `await alert.choose("Title", "Message", options, current)` | one of a list of any length, or the cross | `Some(text)` or `None` |
| `await alert.hold("Title", "Message", "Button")` | holding the button for 3 seconds | |
| `await alert.unlock("Title", "Message", [config.leader_code])` | a code, scanned or typed | the code |

```gembarq
on scrap.click drop_if_busy {
  match await alert.ask("Scrap this part?", "It goes in the red bin.", ["Scrap it", "Keep it"], Tone.Warn) {
    "Scrap it" => set local.scrapped += 1
    "Keep it" => stop
  }
}
```

- `match` on an `ask` has one row per button and needs no `_`. The buttons are fixed, different
  texts (E2051); put changing values in the title or the message.
- `choose` is for picking a station, a line or a product: `options` is a list of texts, also
  `local.names`, and `current` (may be left out) marks the one that is set now. Handle it with
  `match await alert.choose(…) { Some(line) => set global.line = line  None => stop }`, one row a line.
- A last argument `Tone.…` sets the colour. `hold` and `unlock` are red unless you say otherwise.
- Use `hold` for what must be seen (a wrong part, a stopped machine) and `unlock` when somebody
  else has to come. Use `toast` when nobody has to react.
- While a popup is open, presses, hotkeys and scans don't reach the app; timers and server answers
  do. Leaving the screen closes it.
- Keep unlock codes in `config`, not in the app's text. They stop habits, not attackers.

### Saving records on the client PC

`RecordStore` keeps every record in a file on the client PC, so an app works without a
server. `rows` names a `local` (or `global`) list of a record type: the list shows the newest
`show` records, and the record type sets the fields that are saved and the columns of the CSV
export. `file` is a plain name (letters, digits, `-`, `_`); two stores with the same `file` must
use the same record type (E2050).

```gembarq
type Check = {
  serial as "Serial": String,
  torque as "Torque (Nm)": Float,
  checked_at as "Checked at": Timestamp,
}

station Check {
  local {
    records: List<Check> = []
  }
  behaviors {
    RecordStore checks { file: "torque_checks", rows: local.records, show: 50 }
  }
  layout {
    DataTable(rows: local.records, row_key: "serial") {
      Column(title: "Serial", value: row.serial)
    }
  }
  events {
    on save.click as record drop_if_busy {
      match await checks.add({ serial: local.serial, torque: local.torque, checked_at: now() }) {
        Ok(_) => toast.success("Saved")
        Err(e) => toast.error("Not saved: {e.message}")
      }
    }
    on export.click drop_if_busy {
      match await checks.export("torque_checks.csv") {
        Ok(Saved(name)) => toast.success("Exported to {name}")
        Ok(Cancelled) => stop
        Err(e) => toast.error(e.message)
      }
    }
  }
}
```

- `add` saves first, then puts the record at the top of `rows`. Don't also `set local.records`.
- `await checks.find("serial", local.serial)` gives the newest record with that value (`Check?`), out of
  all records and not only the shown ones. Use it to ask before a unit is saved twice.
- `checks.count` is how many records the file holds (all of them, not only the shown ones).
- The text in `as "…"` becomes the CSV column title. Timestamps are written as local time
  (`2026-12-01 15:15:00`), and the CSV opens in Excel with Thai and other scripts intact.
- On the client PC the files are in `[records] dir` of `instancer.toml` (default
  `%ProgramData%\Gembarq\records\<app>\`). In Preview they live in memory; start them with a
  `"records": { "torque_checks": [ … ] }` entry in the mocks file.
- Adding a field later is safe: older records show the field as empty (`""`, `0`, `false`).

### Files in a folder

For logs that a tester or another program writes. `folder` is a name; each client PC says where it
is under `[folders]` in `instancer.toml` (`tester_logs = 'D:\Tester\Logs'`), so never write a path in
the app.

```gembarq
type Reading = {
  step as "Step": String,
  value as "Value": Float,
}

station Logs {
  local {
    file: File? = none
    readings: List<Reading> = []
  }
  behaviors {
    Folder logs { folder: "tester_logs", pattern: "*.csv", every: 10s }
    CsvReader csv { rows: local.readings }
  }
  layout {
    FileList#files(folder: logs, bind: local.file, choose: true)
    DataTable(rows: local.readings, row_key: "step") {
      Column(title: "Step", value: row.step)
    }
  }
  events {
    on files.picked(file) cancel_previous {
      match await csv.read(file) {
        Ok(count) => toast.success("{count} lines")
        Err(e) => toast.error(e.message)
      }
    }
  }
}
```

- `choose: true` lets the operator point at another folder. Leave it out when the folder is fixed. A
  PC can forbid it with `choose = false`.
- The text in `as "…"` is the column title in the file. Lines above the titles, `;` between columns
  and decimal commas are fine.
- `checked: local.files` (a `List<File>`) adds boxes to tick several files.
- `await archive.save(file, file.name)` copies a file into a folder whose entry has `write = true`
  and returns `Ok(name)`. It never replaces a file: the copy may be called `run (2).csv`.
- A `File` has `name`, `size`, `modified` (`Timestamp?`) and `folder`.
- In Preview, fill folders in the mocks file: `"folders": { "tester_logs": { "a.csv": "Step,Value\n…" } }`.

### Working with text

For serial numbers, log lines and reports. `Folder` and `FilePicker` give the text of a file with
`read_text(file)`.

| Function | Gives |
| --- | --- |
| `trim(t)`, `lower(t)`, `upper(t)` | the text changed |
| `contains(t, part)`, `starts_with(t, x)`, `ends_with(t, x)` | `Bool`; capital letters count |
| `contains_any(t, words)`, `find_words(t, words)` | `Bool`, or the words of the list that are in the text; quick with hundreds of words |
| `like(t, "SN-*")` | `Bool` for the whole text; `*` is any text, `?` is one letter |
| `matches(t, "pattern")` | `Bool`; the whole text has to fit |
| `find(t, "pattern")` | `String?`, the first part that fits; with one `( )`, only what is inside |
| `find_all(t, "pattern")` | `List<String>`, every part that fits |
| `find_parts(t, "(a) = (b)")` | `List<String>`, one text for each `( )`; empty when nothing fits |
| `find_between(t, "Serial: ", ";")` | `String?`; an empty last text means up to the end of the line |
| `replace(t, old, new)`, `replace_pattern(t, "pattern", new)` | the text changed everywhere |
| `split(t, ",")`, `lines(t)`, `join(list, ", ")` | a list from a text, or a text from a list |
| `to_int(t)`, `to_float(t)`, `to_time(t)` | `Int?`, `Float?`, `Timestamp?`; `none` when it does not hold one |

```gembarq
match await reports.read_text(file) {
  Ok(text) => {
    set local.serial = find(text, "\\bSN-[0-9]{{6}}\\b") ?? ""
    set local.torque = to_float(find(text, "Torque = ([0-9.,]+)") ?? "") ?? 0.0
    for line in lines(text) {
      let part = find_parts(line, "^Step ([0-9]+): (.+) = (PASS|FAIL)")
      when len(part) == 3 {
        set local.steps += [{ no: to_int(part[0] ?? "") ?? 0, name: part[1] ?? "", passed: part[2] == "PASS" }]
      }
    }
  }
  Err(e) => toast.error(e.message)
}
```

- A pattern is written in place, in quotes: not a field, no `{value}` in it (E2043). Double the
  braces and backslashes: `"\\d{{6}}"`.
- Patterns know `.` `[a-z]` `[^a-z]` `\d` `\w` `\s` `\b` `^` `$` `*` `+` `?` `{2,5}` `|` `( )` `(?: )`
  and lazy `+?`. No lookahead, back references or named groups. When searching, `^` and `$` are the
  start and end of a line.
- In a pattern `SN-*` means dashes, not "any text" (W2056): use `like`, or `.*`.
- To ignore capital letters, search in `lower(text)`.

## APIs and mock answers

```text
api Mes {
  base_url = config.mes_url          // from config, never hard-coded per site
  auth = profile("mes")              // credentials stay on the client PC
  timeout = 5s
  json_case = "camel"                // server field names: camel, snake (default), pascal, kebab

  GET items(line: String, limit: Int) "/lines/{line}/items" -> List<WorkItem>
  POST scan(req: ScanRequest) "/scans" -> ScanResult { timeout = 8s }
}
```

A `{name}` in the path takes that parameter. On `GET` and `DELETE` the other parameters go in the
query string. On `POST`, `PUT` and `PATCH` the one other parameter is the JSON body. Anything else
needs its kind written before the name: `query limit: Int`, `header`, `body`, or `part` (with
`multipart`). Never put tokens or passwords in the app (W2026): use `auth = profile("name")`.

Follow the server's documentation with these:

```text
api Orders {
  base_url = config.orders_url
  json_case = "camel"

  // GET /orders?status=open&status=hold&pageSize=8 : a list repeats its name, `none` sends nothing.
  GET list(status: List<Status>, q: String?, page_size as "pageSize": Int) "/orders" -> List<Order>
  // A header, and a body whose empty fields are left out instead of sent as null.
  PATCH update(id: String, header version as "If-Match": Int, changes: OrderChange) "/orders/{id}" -> Order {
    omit_none = true
  }
  DELETE remove(id: String) "/orders/{id}" -> Unit
  POST login(user as "username": String, pin: String) "/login" form -> Session
  POST attach(id: String, photo: File, note: String?) "/orders/{id}/files" multipart -> Unit
}
```

- `as "…"` gives the server's name for a value after `?`, a header, a form field or a part. It is an
  error on a path or JSON body parameter (E2029), and so are the headers `Authorization` and `Cookie`.
- For fixed words, use an enum with the server's spelling: `enum Status { Open = "open" }`.
- A record or map cannot go in the path, the query or a header (W2057): send its fields one by one.
- **A server that answers 200 and says no in a text:** `ok_when = { field: "message", text: "saved" }` in the
  braces after the request. Any other text arrives as `Err(e)` with the server's text in `e.message`
  (`Err(Status(200, reason))`), so `Ok` really means that it went well (E2061).
- An app cannot read the headers of an answer.

For each endpoint, add answers to `{{mocks}}`. The first rule whose `match` fits is used:

```json
{
  "scenarios": {
    "happy_path": {
      "Mes.scan": [
        { "match": { "body.serial": "SN-FAIL*" }, "status": 200, "body": { "verdict": "FAILED" } },
        { "status": 200, "latency_ms": 300, "body": { "verdict": "PASSED" } }
      ]
    },
    "mes_down": { "Mes.*": [{ "fault": "timeout" }] }
  },
  "config": { "mes_url": "http://mes.local" }
}
```

When the app adds, changes or deletes rows, let a **collection** answer: a small made-up REST server
that keeps the changes while Preview is open. It lists (filters by field, `q`, `sort`, `page` with
`pageSize`), reads, creates, changes and deletes, with 404, 409 and 412 where they belong. `"answer"`
is the shape around the rows; without it the list itself is the answer.

```json
{
  "scenarios": { "normal": { "Orders.*": [{ "collection": "orders" }] } },
  "collections": {
    "orders": {
      "path": "/orders",
      "key": "id",
      "answer": { "items": "$rows", "total": "$total" },
      "new": { "status": "open", "version": 1, "updatedAt": "$now" },
      "rows": [{ "id": "WO-1", "partNo": "PCB-100", "status": "open", "version": 1 }]
    }
  }
}
```

A rule may also have `"name"` (shown in Studio), `"off": true` (left out for now), `"latency_ms"`, and
`"times": 2`: it answers two calls, then the next rule that fits does. Two `503` and then a good answer:

```json
"Mes.scan": [{ "status": 503, "times": 2 }, { "status": 200, "body": { "verdict": "PASSED" } }]
```

A call that fits none of the rules for its endpoint gets no answer, so end the list with one without
`match`. An endpoint without rules in the scenario gets a made-up answer.

In Studio the **Servers** and **Data** tabs of Preview edit the same file with forms and say what does
not fit the app, and **Play** (F5) opens the app in a window of its real size.

## Tests

Tests are in `{{tests}}`, next to the app. They use the app as an operator does, on made-up time and
with the answers of `{{mocks}}`. Name a button by its text and a field by its label; use `"#name"`
only for a widget without a text. These two are for the [complete example](#a-complete-example)
below:

```json
{
  "tests": [
    {
      "name": "Rework is recorded with the operator's name",
      "steps": [
        { "type": "OP-17", "into": "Badge" },
        { "press": "Start" },
        { "screen": "Rework" },
        { "scan": "SN-1001" },
        { "choose": "Damaged", "in": "Reason" },
        { "answer": "Mes.record", "status": 201, "body": { "serial": "SN-1001", "reason": "Damaged", "operator": "OP-17", "at": "2026-01-05T08:00:00Z" } },
        { "press": "Record rework" },
        { "sent": "Mes.record", "with": { "body": { "serial": "SN-1001", "reason": "Damaged", "operator": "OP-17" } }, "times": 1 },
        { "see": "Recorded SN-1001" }
      ]
    },
    {
      "name": "It says when the server does not answer",
      "steps": [
        { "type": "OP-17", "into": "Badge" },
        { "press": "Start" },
        { "scan": "SN-1001" },
        { "answer": "Mes.record", "fault": "timeout" },
        { "press": "Record rework" },
        { "see": "Not recorded" },
        { "value": "local.serial", "is": "SN-1001" }
      ]
    }
  ]
}
```

- **Does:** `press`, `type` + `into`, `enter`, `choose` + `in`, `turn_on`, `turn_off`, `open_tab`,
  `pick_row`, `pick_file`, `open_file`, `drop_files`, `unlock`.
- **Happens:** `scan`, `key`, `wait` (`"5s"`), `scenario`, `answer` + `status`, `body` or `fault` (the
  next answer of one request), `message`, `new_file`, `folder_away`, `folder_back` (+ `wait` `"5s"`),
  `next_file`, `next_save`.
- **Checks:** `screen`, `see`, `not_see`, `can_press`, `cannot_press`, `value` + `is`, `sent` + `with`,
  `times`, `not_sent`.
- `press` also works on **Lock values**, **Change**, the buttons and choices of a popup and its **Close**.
- One thing per step. `"nth": 2` means the second one with the same text.
- Checks wait for answers by themselves. Use `wait` only for timers.
- Cover the normal way, what the server refuses, and the server not answering.

## A complete example

This app compiles with `gembarq-c check --strict` and no warnings. Copy its patterns: a sign-in
station that sets a global, polling with `drop_if_busy`, a scan that fills a field, a button event
with a label for `busy`, and an API result handled on the spot.

```gembarq
/// Rework log: an operator signs in, then records rework on serial numbers.
app "Rework Log" version "0.1.0" start SignIn

config {
  mes_url: String
  refresh_every: Duration = 10s
}

enum Reason { Solder, Missing, Damaged }

type ReworkEntry = { serial: String, reason: Reason, operator: String, at: Timestamp }
type NewRework = { serial: String, reason: Reason, operator: String }

global {
  operator: String? = none writable_by [SignIn, @app]
}

api Mes {
  base_url = config.mes_url
  timeout = 5s

  GET recent(limit: Int) "/rework" -> List<ReworkEntry>
  POST record(req: NewRework) "/rework" -> ReworkEntry
}

behaviors {
  KeyInput app_keys { hotkeys: [Key.F12] }
}

events {
  // F12 anywhere signs the operator out.
  on app_keys.hotkey(key) when key == Key.F12 {
    reset global.operator
    goto SignIn
  }
}

station SignIn {
  title = "Sign in"

  local {
    badge: String = ""
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 32) {
      Heading(text: "Sign in", span: 12)
      TextInput#badge(label: "Badge", bind: local.badge, autofocus: true, span: 12)
      Button#start_shift(text: "Start", variant: Variant.Primary, span: 12)
    }
  }

  events {
    on start_shift.click {
      when trim(local.badge) == "" {
        toast.warn("Scan or type your badge")
        stop
      }
      set global.operator = trim(local.badge)
      goto Rework
    }
  }
}

station Rework {
  title = "Rework"

  local {
    serial: String = ""
    reason: String = "Solder"
    entries: List<ReworkEntry> = []
    message: String = "Scan a serial number"
    failed: Bool = false
  }

  behaviors {
    KeyInput scanner { wedge: { suffix: Key.Enter, min_length: 6 } }
    Timer refresh { every: config.refresh_every, autostart: true, immediate: true }
  }

  layout {
    Grid(cols: 12, gap: 12, padding: 16) {
      StatusBanner(
        text: local.message,
        tone: if local.failed then Tone.Danger else Tone.Neutral,
        span: 12,
      )
      TextInput#serial_box(label: "Serial", bind: local.serial, span: { sm: 12, lg: 6 })
      Select#reason_list(
        label: "Reason",
        bind: local.reason,
        options: ["Solder", "Missing", "Damaged"],
        span: { sm: 12, lg: 6 },
      )
      Button#save(text: "Record rework", variant: Variant.Primary, busy: record.busy, span: 12)
      DataTable#history(rows: local.entries, row_key: "serial", span: 12) {
        Column(title: "Serial", value: row.serial)
        Column(title: "Reason", value: "{row.reason}")
        Column(title: "By", value: row.operator)
        Column(title: "When", value: format_time(row.at, "HH:mm"))
      }
    }
  }

  events {
    on scanner.scan(code) {
      set local.serial = code
    }

    on refresh.tick drop_if_busy {
      match await Mes.recent(20) {
        Ok(list) => set local.entries = list
        Err(e) => log.warn("Could not load rework list: {e.message}")
      }
    }

    on save.click as record drop_if_busy when global.operator is Some(op) {
      when local.serial == "" {
        set local.failed = true
        set local.message = "Scan a serial number first"
        stop
      }
      let reason = match local.reason {
        "Missing" => Reason.Missing,
        "Damaged" => Reason.Damaged,
        _ => Reason.Solder,
      }
      match await Mes.record({ serial: local.serial, reason: reason, operator: op }) {
        Ok(entry) => {
          set local.entries += [entry]
          set local.failed = false
          set local.message = "Recorded {entry.serial}"
          reset local.serial
          audio.play(Cue.Pass)
        }
        Err(e) => {
          set local.failed = true
          set local.message = "Not recorded: {e.message}"
          audio.play(Cue.Fail)
        }
      }
    }
  }
}
```

## A record station

The most common app on a line: lock the batch, scan a unit, ask the server, save. This one compiles with
`--strict` too. Start from it for such a station, and keep the order of `save.click`: check, ask, send,
clear the field, then `store.add` last.

```gembarq
/// Batch record: the operator locks the batch once, then scans and saves one unit after the other.
app "Batch Record" version "0.1.0" start Record {
  window = "fullscreen"
}

config {
  mes_url: String
}

/// `error_message` is empty when the unit may be saved.
type UnitInfo = { job: String, error_message: String }
type Entry = { serial: String, job: String, batch: String }
type Answer = { message: String? }

/// One line of the report on this PC.
type Line = {
  serial as "Serial No.": String,
  job as "Job": String,
  batch as "Batch": String,
  at as "Saved at": Timestamp,
}

api Mes {
  base_url = config.mes_url
  timeout = 5s

  GET unit(serial: String) "/units/{serial}" -> UnitInfo {
    ok_when = { field: "error_message", text: "" }
  }
  POST save(entry: Entry) "/records" -> Answer { ok_when = { field: "message", text: "saved" } }
}

station Record {
  title = "Batch record"

  local {
    batch: String = ""
    serial: String = ""
    unit: UnitInfo? = none
    lines: List<Line> = []
  }

  behaviors {
    RecordStore store { file: "batch_record", rows: local.lines }
  }

  layout {
    Grid(cols: 12, gap: 12, padding: 16) {
      StatusBanner#info(text: "Scan a serial number", size: Size.Large, span: 12)
      LockPanel#lot(title: "Batch", span: { sm: 12, md: 4 }) {
        TextInput#batch_in(label: "Batch", bind: local.batch, capitals: true)
      }
      Panel(title: "Unit", span: { sm: 12, md: 8 }) {
        TextInput#serial_in(
          label: "Serial No.",
          bind: local.serial,
          capitals: true,
          autofocus: true,
        )
        Button#save(
          text: "SAVE",
          variant: Variant.Primary,
          enabled: local.unit != none,
          busy: saving.busy,
          wide: true,
        )
      }
      DataTable(rows: local.lines, row_key: "serial", fill: true, span: 12) {
        Column(title: "Serial No.", value: row.serial)
        Column(title: "Job", value: row.job)
        Column(title: "Saved at", value: format_time(row.at, "HH:mm"))
      }
      Button#export(text: "Export report…", icon: "download", span: 12)
    }
  }

  events {
    // What the server said about the last serial does not count for another one.
    on change local.serial {
      reset local.unit
    }

    on serial_in.submit(serial) cancel_previous when serial != "" {
      info.info("Checking {serial}…")
      match await Mes.unit(serial) {
        Ok(unit) => {
          set local.unit = unit
          info.info("{serial} is good. Press SAVE")
          save.focus()
        }
        Err(e) => info.fail("{serial} cannot be saved: {e.message}")
      }
    }

    on save.click as saving drop_if_busy when local.unit is Some(unit) {
      lot.lock()
      when lot.missing is Some(name) {
        info.warn("Fill in {name} first")
        stop
      }
      let serial = local.serial
      let old_record = await store.find("serial", serial)
      when old_record != none {
        match await alert.ask(
          "Save {serial} again?",
          "It is saved already.",
          ["Save again", "Cancel"]
        ) {
          "Save again" => log.info("{serial} is saved again")
          "Cancel" => stop
        }
      }
      match await Mes.save({ serial: serial, job: unit.job, batch: local.batch }) {
        Ok(_) => info.ok("{serial} is saved. Scan the next one")
        Err(e) => {
          info.fail("{serial} is not saved: {e.message}")
          stop
        }
      }
      reset local.serial
      serial_in.focus()
      await store.add({ serial: serial, job: unit.job, batch: local.batch, at: now() })
    }

    on export.click drop_if_busy {
      await store.export("Batch record.csv")
    }
  }
}
```

## Style

- Stations, types and enums in `PascalCase`; fields, widgets, behaviors and labels in `snake_case`.
- Text on screen is for operators: short and concrete ("Scan a serial number", "Not recorded:
  MES timeout"), never code or internal names.
- Put a `///` line above stations, events and fields to describe them. Studio shows it, and
  `gembarq-c doc` uses it in the manual for operators, so write it for them.
- Keep `gembarq-c fmt` formatting. Diffs stay small and reviews easy.
- Don't commit `*.gembarq.pkg` or signing keys (`.gitignore` already leaves them out).
