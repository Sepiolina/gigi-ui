/**
 * Screen templates (A-33): whole working stations a new author inserts in one click. Each is
 * plain source appended to the file (one undoable step), renamed so it never clashes with a
 * station or type already in the app. Templates use only station-scoped behaviors, so they
 * work in any app without changes to its header.
 */
import { texts } from "../i18n/index.js";
import type { ViewModel } from "@gembarq/ir-types/edit";

export interface ScreenTemplate {
  readonly id: "counter" | "save_units" | "sign_in" | "scan_confirm" | "list_detail" | "log_files";
  readonly title: string;
  readonly blurb: string;
  /** What a new app that starts with this screen is called, the same in every language of Studio. */
  readonly app: string;
  /** Station name to start from (`SignIn`, then `SignIn2`, …). */
  readonly station: string;
  /** Record type the template declares, if any. */
  readonly type?: string;
  /** Source; `$S` is the station name, `$T` the type name. */
  readonly source: string;
}

export const SCREEN_TEMPLATES: readonly ScreenTemplate[] = texts(["title", "blurb"], [
  {
    id: "counter",
    title: "Counter",
    blurb: "Press a button, a number goes up",
    app: "Counter",
    station: "Counter",
    source: `station $S {
  title = "Counter"

  local {
    count: Int = 0
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 32) {
      Heading(text: "Count the parts", span: 12)
      StatusBanner(text: "{local.count}", size: Size.Giant, span: 12)
      Button#add_one(text: "Add one", variant: Variant.Primary, span: 8)
      Button#start_over(text: "Start over", span: 4)
    }
  }

  events {
    on add_one.click {
      set local.count = local.count + 1
    }

    on start_over.click {
      reset local.count
    }
  }
}
`,
  },
  {
    id: "save_units",
    title: "Save units",
    blurb: "Fill in the batch once, then scan one serial number after the other",
    app: "Save units",
    station: "SaveUnits",
    type: "SavedUnit",
    source: `type $T = {
  serial as "Serial No.": String,
  batch as "Batch": String,
  operator as "Operator": String,
  at as "Saved at": Timestamp,
}

station $S {
  title = "Save units"

  local {
    operator: String = ""
    batch: String = ""
    serial: String = ""
    units: List<$T> = []
  }

  behaviors {
    // Kept in a file on the PC, with or without a server.
    RecordStore store { file: "$S", rows: local.units, show: 100 }
  }

  layout {
    Grid(cols: 12, gap: 12, padding: 24) {
      StatusBanner#info(text: "Scan a serial number", size: Size.Large, span: 12)
      LockPanel#batch_box(title: "The same for every unit", icon: "box", span: { sm: 12, lg: 5 }) {
        TextInput(label: "Operator", bind: local.operator, autofocus: true)
        TextInput(label: "Batch", bind: local.batch, capitals: true)
      }
      Panel(title: "Unit", icon: "scan", span: { sm: 12, lg: 7 }) {
        TextInput#serial_in(
          label: "Serial No.",
          bind: local.serial,
          capitals: true,
          autofocus: true,
          hint: "Scan, or type and press Enter",
        )
      }
      DataTable#report(rows: local.units, row_key: "serial", fill: true, span: 12) {
        Column(title: "Serial No.", value: row.serial)
        Column(title: "Batch", value: row.batch)
        Column(title: "Operator", value: row.operator)
        Column(title: "Saved at", value: format_time(row.at, "HH:mm"))
      }
      Button#export(text: "Export report…", icon: "download", enabled: store.count > 0, span: 12)
    }
  }

  events {
    on serial_in.submit(serial) drop_if_busy when serial != "" {
      batch_box.lock()
      when batch_box.missing is Some(name) {
        info.warn("Fill in {name} first")
        stop
      }
      let before = await store.find("serial", serial)
      when before != none {
        info.fail("{serial} is saved already")
        stop
      }
      await store.add(
        { serial: serial, batch: local.batch, operator: local.operator, at: now() }
      )
      info.ok("{serial} is saved. Scan the next one")
      reset local.serial
    }

    on export.click drop_if_busy {
      await store.export("Units.csv")
    }
  }
}
`,
  },
  {
    id: "sign_in",
    title: "Sign in",
    blurb: "Badge number, then PIN, one after the other",
    app: "Sign in",
    station: "SignIn",
    source: `station $S {
  title = "Sign in"

  local {
    badge: String = ""
    pin: String = ""
    message: String = "Scan or type your badge"
  }

  behaviors {
    // Badge → PIN → Sign in. Each field unlocks when the one before it is done.
    InputFlow sign_in { steps: [badge, pin, sign_in_button] }
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 32) {
      Heading(text: "Operator sign-in", span: 12)
      TextInput#badge(label: "Badge", bind: local.badge, pattern: "[0-9]{{8}}", auto_advance: true, hint: "8 digits", span: 6)
      TextInput#pin(label: "PIN", bind: local.pin, pattern: "[0-9]{{4}}", max_length: 4, auto_advance: true, span: 6)
      Button#sign_in_button(text: "Sign in", variant: Variant.Primary, span: 12)
      Text(text: local.message, muted: true, span: 12)
    }
  }

  events {
    on sign_in.completed {
      set local.message = "Signed in: {local.badge}"
    }
  }
}
`,
  },
  {
    id: "scan_confirm",
    title: "Scan and confirm",
    blurb: "Scan a barcode, then press Confirm",
    app: "Scan and confirm",
    station: "Scan",
    source: `station $S {
  title = "Scan and confirm"

  local {
    code: String = ""
    last: String = "Nothing confirmed yet"
  }

  behaviors {
    // A scanner that types like a keyboard: F9 starts a scan, Enter ends it.
    KeyInput scanner { wedge: { prefix: Key.F9, suffix: Key.Enter, min_length: 4 } }
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 32) {
      Heading(text: "Scan a part", span: 12)
      TextInput#code(label: "Barcode", bind: local.code, hint: "Scan, or type and press Enter", span: 8)
      Button#confirm(text: "Confirm", variant: Variant.Primary, span: 4)
      StatusBanner(text: local.last, span: 12)
    }
  }

  events {
    on scanner.scan(code) {
      set local.code = code
    }

    on confirm.click when local.code != "" {
      set local.last = "Confirmed {local.code}"
      reset local.code
    }
  }
}
`,
  },
  {
    id: "list_detail",
    title: "List and details",
    blurb: "Pick a row to see more about it",
    app: "List and details",
    station: "Items",
    type: "Item",
    source: `type $T = { id: String, name: String, qty: Int }

station $S {
  title = "List and detail"

  local {
    items: List<$T> = [
      { id: "A-100", name: "Bracket", qty: 12 },
      { id: "A-200", name: "Hinge", qty: 4 },
      { id: "A-300", name: "Gasket", qty: 30 },
    ]
    picked_id: String = "-"
    picked_name: String = "-"
    picked_qty: String = "-"
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 24) {
      Heading(text: "Items", span: 12)
      DataTable#list(rows: local.items, row_key: "id", fill: true, span: { sm: 12, lg: 7 }) {
        Column(title: "ID", value: row.id, width: 120)
        Column(title: "Name", value: row.name)
        Column(title: "Qty", value: "{row.qty}", width: 80, align: "right")
      }
      Panel(title: "Detail", span: { sm: 12, lg: 5 }) {
        KeyValue(items: [
          { label: "ID", value: local.picked_id },
          { label: "Name", value: local.picked_name },
          { label: "Quantity", value: local.picked_qty },
        ])
      }
    }
  }

  events {
    on list.row_selected(row) {
      set local.picked_id = row.id
      set local.picked_name = row.name
      set local.picked_qty = "{row.qty}"
    }
  }
}
`,
  },
  {
    id: "log_files",
    title: "Log files",
    blurb: "Find a log in a folder on the PC and look inside it",
    app: "Log files",
    station: "LogFiles",
    source: `station $S {
  title = "Log files"

  local {
    file: File? = none
  }

  behaviors {
    Folder logs {
      folder: "logs",
      pattern: "*.log;*.txt;*.csv",
      every: 10s,
    }
  }

  layout {
    Grid(cols: 12, gap: 16, padding: 24) {
      Heading(text: "Log files", span: 12)
      FileList#files(
        folder: logs,
        bind: local.file,
        choose: true,
        fill: true,
        span: { sm: 12, lg: 5 },
      )
      FileView#text(
        file: local.file,
        highlight: ["ERROR", "FAIL"],
        fill: true,
        span: { sm: 12, lg: 7 },
      )
    }
  }

  events {
    on logs.error(err) {
      toast.error("The logs cannot be read: {err.message}")
    }
  }
}
`,
  },
]);

/** `base`, or `base2`, `base3`, … whichever is not in `taken`. */
export function freeName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

/**
 * The template's source with names that are free in `view`, and the station it adds. `as` is the
 * name to use instead, when the template takes the place of a blank screen (A-53).
 */
export function instantiate(t: ScreenTemplate, view: Pick<ViewModel, "stations" | "types" | "enums">, as?: string): { source: string; station: string } {
  const station = as ?? freeName(t.station, new Set(view.stations.map((s) => s.name)));
  const typeNames = new Set([...view.types.map((x) => x.name), ...view.enums.map((x) => x.name)]);
  const type = t.type ? freeName(t.type, typeNames) : "";
  return { source: t.source.replaceAll("$S", station).replaceAll("$T", type), station };
}

/** `text` with the template appended after one blank line. */
export function appendTemplate(text: string, source: string): string {
  const body = text.replace(/\s*$/, "");
  return `${body}\n\n${source}`;
}
