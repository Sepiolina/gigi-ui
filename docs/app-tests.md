# Tests and documentation of an app

How to check with one press that a Gembarq app still works after a change, and how to keep a manual
for its operators that is never out of date. Both belong to the project folder:

| File | What it is |
| --- | --- |
| `orders.gembarq` | The app |
| `orders.mocks.json` | Made-up answers of the servers, for Preview and the tests |
| `orders.tests.json` | The tests |
| `docs/` | Pages made from the three files above |

## Record a test

1. In Studio, open **Preview** and its **Tests** tab. Press **Record** (or **Record a test**). The app
   starts from the beginning.
2. Use it as an operator would: press, type, pick a row. Scans, keys and files come from the
   **Simulator** tab below. Each step appears in words, such as *Type "PCB-900" into "Part number"*.
   Studio adds two kinds of checks by itself: which screen opened, and what was sent to a server.
3. Press **Check something…** to say what must be on the screen now, which button can or cannot be
   pressed, or that a text is *not* there. Point at a step and press **×** to leave it out.
4. Press **Done**, say what the test shows ("An order can be added") and save. It runs at once.

A test finds things as an operator does: a button by its text, a field by its label. Change the text
of a button and the tests that press it fail and say which buttons there are. For something without a
text of its own, use its name with a `#`: `"#save"`.

An app with translations is tested in the language it is written in, so one set of tests is enough.
Look at the other languages in Preview: the **Simulator** tab has a choice of language.

**Run all tests** runs them on the app as it is now, saved or not. Open a test to see its steps; the
one that failed says why. **Publish…** runs them too and shows the result in its checklist. A failed
test is a warning there, not a lock.

What the tests do not cover: real servers, scanners, printers and how the app looks. They use the
made-up answers, so keep those like the real ones (**Keep as mock answer…** in the Timeline helps).
When you rename a scenario in the **Servers** tab, the tests follow with the next Save.

## Run them on a build server

`gembarq-test.mjs` is one file; it needs Node 20 or newer and nothing else. It comes with each Studio
release.

```bash
node gembarq-test.mjs my-project
```

```text
my-project/orders.gembarq
  ✓ An order can be added
  ✗ A wrong part number is refused
      Step 3: Press "Create order"
      There is no button “Create order” on the screen AddOrder. Buttons here: “Add”, “Cancel”.
      Screen AddOrder showed: New order · Part number · Quantity · Note · Add · Cancel

2 tests: 1 passed, 1 failed
```

`--filter "part number"` runs only the tests with that text in their name. `--junit report.xml` also
writes a report that GitHub, GitLab, Jenkins and Azure DevOps can show. The exit code is 0 when all
passed, 1 when one failed, and 2 when nothing could be run.

## The file

```json
{
  "tests": [
    {
      "name": "An order can be added",
      "about": "The most used screen of the line",
      "scenario": "normal",
      "steps": [
        { "press": "New order" },
        { "screen": "AddOrder" },
        { "type": "PCB-900", "into": "Part number" },
        { "press": "Create order" },
        { "sent": "OrderServer.create", "with": { "body.partNo": "PCB-900" } },
        { "see": "PCB-900" }
      ]
    }
  ]
}
```

`about` and `scenario` (one of `<app>.mocks.json`; the first one otherwise) are optional.

**What an operator does**

| Step | Meaning |
| --- | --- |
| `{ "press": "Save" }` | A button, also on a popup. One that must be held is held long enough. Also **Lock values** and **Change** of locked values, a choice of a list in a popup, and **Close**. |
| `{ "type": "12", "into": "Quantity" }` | Fills a field in, in place of what is there |
| `{ "enter": "Search" }` | The Enter key in a field |
| `{ "choose": "Line 2", "in": "Line" }` | A choice of a list |
| `{ "turn_on": "Urgent" }`, `{ "turn_off": "Urgent" }` | A checkbox or switch |
| `{ "open_tab": "Details" }` | A tab |
| `{ "pick_row": "WO-1001" }` | The first table row that shows this text; `"in": "#list"` names the table |
| `{ "pick_file": "log.csv" }`, `{ "open_file": "log.csv" }` | A file of a list, picked or opened |
| `{ "drop_files": ["log.csv"] }` | Files dragged onto the app |
| `{ "unlock": "1234" }` | A code typed into a popup |

**What happens around the app**

| Step | Meaning |
| --- | --- |
| `{ "scan": "SN-1" }`, `{ "key": "F12" }` | A scan, a key |
| `{ "wait": "5s" }` | Time passes. The test itself does not wait: hours take a moment. |
| `{ "scenario": "server_down" }` | From now on the servers answer as in this scenario |
| `{ "answer": "Erp.save", "status": 500 }` | Only the next answer of one request; also `"body"`, or `"fault": "timeout"` |
| `{ "message": { "text": "Hello" } }` | A live message on the open stream |
| `{ "new_file": "log.csv" }` | A file appears in a watched folder |
| `{ "folder_away": "line_results" }`, `{ "folder_back": "line_results" }` | The network goes down and comes back for one folder. An app looks every 5 seconds, so add `{ "wait": "5s" }` before checking `away` and `back` |
| `{ "next_file": "log.csv" }`, `{ "next_save": "cancelled" }` | What the next file dialog answers; `null` in `next_file` means Cancel |

**Checks**

| Step | Meaning |
| --- | --- |
| `{ "screen": "Orders" }` | This screen is open |
| `{ "see": "Order saved" }`, `{ "not_see": "Error" }` | A text is on the screen (or was, as a short message since the last step), or is not |
| `{ "can_press": "Save" }`, `{ "cannot_press": "Save" }` | A button is on, or off |
| `{ "value": "global.order_id", "is": "WO-1" }` | A value of the app |
| `{ "sent": "Erp.save", "with": { "body.status": "done" }, "times": 1 }` | A request was sent, with at least these values. `path`, `query.…`, `headers.…` and `body.…` can be checked. |
| `{ "not_sent": "Erp.save" }` | It was not sent |

When two things have the same text, `"nth": 2` means the second. A check waits up to five seconds of
the app's time for an answer that is still on its way, so `wait` is needed only for timers.

A test starts with a fresh app on Monday 5 January 2026 at 08:00, so dates are always the same.
Tests do not depend on each other. The file is plain text next to the app: commit it, but don't put
real passwords or names of people in it.

## Documentation of the project

**File → Export docs…** in Studio, or

```bash
gembarq-c doc orders.gembarq
```

writes these pages into `docs/`:

- **`README.md`**: the screens, a map of the app, its servers, settings and what a client PC needs.
- **`how-to-use.md`**: a manual for operators, screen by screen: what to fill in, what each button
  does, and what the messages mean. Print it or link to it.
- **`tests.md`**: what is tested, in words. It is there when the app has tests.
- **`screen-….md`**: one page for each screen, with diagrams for the people who maintain the app.

The words come from the app: its labels, its messages and the **Description** of each screen and
button in the Inspector (`///` lines in the code). If the manual is not clear, improve those and
export again. Don't edit the pages.

On a build server, `gembarq-c doc --check orders.gembarq` fails when the pages are out of date.
