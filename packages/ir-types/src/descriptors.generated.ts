/*
 * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
 * Generated from crates/gembarq-ir via `node scripts/codegen-ir.mjs` (RFC-001 D-25).
 */

export type BehaviorScope = "app" | "station";

export interface PropDescriptor {
  readonly ty: string;
  readonly required: boolean;
  readonly default: unknown;
  readonly writes: boolean;
  /** The texts this setting takes, when it is not free text. */
  readonly values?: readonly string[];
  /** What the text must look like, when it is not free text (A-70). */
  readonly format?: "color" | "icon" | "picture" | "pdf";
  /** Smallest and largest number that make sense; milliseconds for a Duration. */
  readonly min?: number;
  readonly max?: number;
  /** Operators read it, so it can be translated (A-68). */
  readonly shown?: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
  /** One-line help Studio shows next to the setting (A-33). */
  readonly doc?: string;
}

export interface ParamDescriptor {
  readonly name: string;
  readonly ty: string;
  /** May be left out of a call (A-54). */
  readonly optional?: boolean;
  /** Operators read it, so it can be translated (A-68). */
  readonly shown?: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface TriggerDescriptor {
  readonly binders: readonly ParamDescriptor[];
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface ActionDescriptor {
  readonly args: readonly ParamDescriptor[];
  readonly variadic: boolean;
  readonly return_ty: string;
  readonly async: boolean;
  readonly idempotent: boolean;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

export interface ExprDescriptor {
  readonly ty: string;
  /** Host capability that only an app which uses this asks for (A-76). */
  readonly needs?: string;
}

/** How authors name things of a kind in plain words: `Select` → "list" (A-42). */
export interface NounDescriptor {
  readonly word: string;
  /** Last words of a name that already say it, so none is added. */
  readonly also?: readonly string[];
}

export interface BehaviorDescriptor {
  readonly kind: string;
  readonly version: number;
  readonly singleton: string | null;
  readonly scopes: readonly BehaviorScope[];
  readonly props: Readonly<Record<string, PropDescriptor>>;
  readonly triggers: Readonly<Record<string, TriggerDescriptor>>;
  readonly actions: Readonly<Record<string, ActionDescriptor>>;
  readonly expressions: Readonly<Record<string, ExprDescriptor>>;
  readonly host_capabilities: readonly string[];
  readonly noun?: NounDescriptor;
}

export interface WidgetDescriptor {
  readonly kind: string;
  readonly container: boolean;
  readonly provides_row: boolean;
  readonly props: Readonly<Record<string, PropDescriptor>>;
  readonly triggers: Readonly<Record<string, TriggerDescriptor>>;
  readonly noun?: NounDescriptor;
  /** What the Instancer must be able to do for this widget (A-56). */
  readonly host_capabilities?: readonly string[];
  /** What events can do with it (`info.fail("…")`, A-82). */
  readonly actions?: Readonly<Record<string, ActionDescriptor>>;
  /** What events and settings can read of it (`lot.locked`, A-82). */
  readonly expressions?: Readonly<Record<string, ExprDescriptor>>;
}

export type ThemeScheme = "dark" | "light";

/** How a theme draws things; `styles.css` of the renderer has one part for each (A-59). */
export type ThemeStyle = "standard" | "retro" | "terminal" | "minimal" | "sign";

/** The four colours of one `Tone` (A-55), as `#rrggbb`. */
export interface ToneColors {
  readonly bg: string;
  readonly border: string;
  readonly text: string;
  /** Strong fill under white text. */
  readonly solid: string;
}

/** A look an app can choose with `theme = "…"` (A-55). */
export interface ThemeDescriptor {
  /** Name written in the app file. */
  readonly id: string;
  readonly label: string;
  readonly doc: string;
  readonly scheme: ThemeScheme;
  /** Shapes, lines and lettering (A-59). */
  readonly style: ThemeStyle;
  /** Corner radius in pixels. */
  readonly radius: number;
  /** Colours by part (`bg`, `surface`, `primary`, …). */
  readonly colors: Readonly<Record<string, string>>;
}

/** How round corners can be (A-70). */
export interface CornerDescriptor {
  readonly id: string;
  /** Corner radius in pixels. */
  readonly radius: number;
}

/** A drawing that comes with Gembarq (A-70): lines on a 24 by 24 grid. */
export interface IconDescriptor {
  readonly name: string;
  /** The `d` of an SVG path, drawn with a line and not filled. */
  readonly path: string;
  /** More words that find it in Studio. */
  readonly words: string;
}

/** One answer for `window = "…"` in the app header (A-80). */
export interface WindowDescriptor {
  readonly id: string;
  /** Name Studio shows. */
  readonly label: string;
  /** One line on what it does. */
  readonly doc: string;
}

/** One argument of a function (A-62). */
export interface FunctionParam {
  readonly name: string;
  /** `Pattern` is a text pattern written in place, `Any` a text, list or map, `Number` an Int or Float. */
  readonly ty: string;
  /** What Studio writes when the function is picked, as source. */
  readonly sample?: string;
}

/** A function that expressions can call (A-62). */
export interface FunctionDescriptor {
  readonly name: string;
  readonly args: readonly FunctionParam[];
  readonly return_ty: string;
  /** One line of help. */
  readonly doc: string;
  /** The call in plain words; `{0}` is the first argument. */
  readonly words?: { readonly says?: string; readonly asks?: string; readonly names?: string };
  readonly host_capabilities?: readonly string[];
}

export interface DescriptorCatalog {
  readonly behaviors: Readonly<Record<string, BehaviorDescriptor>>;
  readonly singletons: Readonly<Record<string, string>>;
  readonly common_widget_props: Readonly<Record<string, PropDescriptor>>;
  readonly widgets: Readonly<Record<string, WidgetDescriptor>>;
  /** A trigger in plain words, `{name}` standing for the thing's noun (A-42). */
  readonly trigger_words: Readonly<Record<string, string>>;
  /** Functions that expressions can call, in the order Studio lists them (A-62). */
  readonly functions: readonly FunctionDescriptor[];
  /** Looks an app can choose, in the order Studio shows them (A-55). */
  readonly themes: readonly ThemeDescriptor[];
  /** Tone colours for dark and for light themes, keyed by lower-case tone name (A-55). */
  readonly tones: Readonly<Record<ThemeScheme, Readonly<Record<string, ToneColors>>>>;
  /** How round corners can be (A-70). */
  readonly corners: readonly CornerDescriptor[];
  /** How the window of an app can open (A-80). */
  readonly windows: readonly WindowDescriptor[];
  /** Built-in drawings, in the order Studio shows them (A-70). */
  readonly icons: readonly IconDescriptor[];
}

export const BUILTIN_DESCRIPTORS: DescriptorCatalog = {
  "behaviors": {
    "Alert": {
      "kind": "Alert",
      "version": 1,
      "singleton": "alert",
      "scopes": [
        "app"
      ],
      "props": {},
      "triggers": {},
      "actions": {
        "ask": {
          "args": [
            {
              "name": "title",
              "ty": "String",
              "shown": true
            },
            {
              "name": "message",
              "ty": "String",
              "shown": true
            },
            {
              "name": "buttons",
              "ty": "List<String>",
              "shown": true
            },
            {
              "name": "tone",
              "ty": "Tone",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "String",
          "async": true,
          "idempotent": true
        },
        "choose": {
          "args": [
            {
              "name": "title",
              "ty": "String",
              "shown": true
            },
            {
              "name": "message",
              "ty": "String",
              "shown": true
            },
            {
              "name": "options",
              "ty": "List<String>",
              "shown": true
            },
            {
              "name": "current",
              "ty": "String?",
              "optional": true
            },
            {
              "name": "tone",
              "ty": "Tone",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "String?",
          "async": true,
          "idempotent": true,
          "needs": "popup"
        },
        "hold": {
          "args": [
            {
              "name": "title",
              "ty": "String",
              "shown": true
            },
            {
              "name": "message",
              "ty": "String",
              "shown": true
            },
            {
              "name": "button",
              "ty": "String",
              "shown": true
            },
            {
              "name": "tone",
              "ty": "Tone",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": true,
          "idempotent": true
        },
        "show": {
          "args": [
            {
              "name": "title",
              "ty": "String",
              "shown": true
            },
            {
              "name": "message",
              "ty": "String",
              "shown": true
            },
            {
              "name": "tone",
              "ty": "Tone",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": true,
          "idempotent": true
        },
        "unlock": {
          "args": [
            {
              "name": "title",
              "ty": "String",
              "shown": true
            },
            {
              "name": "message",
              "ty": "String",
              "shown": true
            },
            {
              "name": "codes",
              "ty": "List<String>"
            },
            {
              "name": "tone",
              "ty": "Tone",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "String",
          "async": true,
          "idempotent": true
        }
      },
      "expressions": {},
      "host_capabilities": []
    },
    "AudioCue": {
      "kind": "AudioCue",
      "version": 1,
      "singleton": "audio",
      "scopes": [
        "app"
      ],
      "props": {
        "volume": {
          "ty": "Float",
          "required": false,
          "default": 1.0,
          "writes": false,
          "doc": "Loudness from 0.0 (silent) to 1.0."
        }
      },
      "triggers": {},
      "actions": {
        "play": {
          "args": [
            {
              "name": "cue",
              "ty": "Cue"
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {},
      "host_capabilities": [
        "audio"
      ]
    },
    "CsvReader": {
      "kind": "CsvReader",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": true,
          "doc": "The list the lines go into, such as local.results. The fields of its type name the columns to read."
        },
        "separator": {
          "ty": "String",
          "required": false,
          "default": "auto",
          "writes": false,
          "values": [
            "auto",
            ",",
            ";",
            "tab",
            "|"
          ],
          "doc": "What stands between the columns: \"auto\" finds out, or \",\", \";\", \"tab\" or \"|\"."
        },
        "show": {
          "ty": "Int",
          "required": false,
          "default": 5000,
          "writes": false,
          "min": 1,
          "doc": "Most lines to read."
        }
      },
      "triggers": {},
      "actions": {
        "clear": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "read": {
          "args": [
            {
              "name": "file",
              "ty": "File"
            }
          ],
          "variadic": false,
          "return_ty": "Result<Int, FileError>",
          "async": true,
          "idempotent": true
        }
      },
      "expressions": {
        "count": {
          "ty": "Int"
        }
      },
      "host_capabilities": [],
      "noun": {
        "word": "CSV reader",
        "also": [
          "csv",
          "reader"
        ]
      }
    },
    "FilePicker": {
      "kind": "FilePicker",
      "version": 1,
      "singleton": null,
      "scopes": [
        "station"
      ],
      "props": {
        "filters": {
          "ty": "List<{ name: String, extensions: List<String> }>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "File types the dialog offers, such as [{ name: \"CSV\", extensions: [\"csv\"] }]."
        },
        "multiple": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Lets the operator pick several files."
        }
      },
      "triggers": {},
      "actions": {
        "open": {
          "args": [],
          "variadic": false,
          "return_ty": "List<File>?",
          "async": true,
          "idempotent": true
        },
        "read_text": {
          "args": [
            {
              "name": "file",
              "ty": "File"
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": true
        },
        "save_as": {
          "args": [
            {
              "name": "file",
              "ty": "File"
            },
            {
              "name": "suggested_name",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Result<SaveOutcome, FileError>",
          "async": true,
          "idempotent": false
        }
      },
      "expressions": {},
      "host_capabilities": [
        "dialog"
      ]
    },
    "FileWatcher": {
      "kind": "FileWatcher",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "dir": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Folder to watch."
        },
        "mode": {
          "ty": "String",
          "required": false,
          "default": "auto",
          "writes": false,
          "values": [
            "auto",
            "native",
            "poll"
          ],
          "doc": "\"auto\" (polls network shares, else operating system events), \"native\" or \"poll\"."
        },
        "pattern": {
          "ty": "String?",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Only files whose names match, such as \"*.csv\"."
        },
        "stable_ms": {
          "ty": "Int",
          "required": false,
          "default": 250,
          "writes": false,
          "doc": "Waits until a file has not changed for this long before reporting it."
        }
      },
      "triggers": {
        "error": {
          "binders": [
            {
              "name": "err",
              "ty": "FileError"
            }
          ]
        },
        "file_ready": {
          "binders": [
            {
              "name": "file",
              "ty": "File"
            }
          ]
        }
      },
      "actions": {
        "start": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "stop": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {
        "watching": {
          "ty": "Bool"
        }
      },
      "host_capabilities": [
        "watch"
      ]
    },
    "Folder": {
      "kind": "Folder",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "every": {
          "ty": "Duration",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1000,
          "doc": "Looks for new files again and again, such as 10s. Without it the list is read when the screen opens and when you refresh it."
        },
        "folder": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Name of the folder, such as \"tester_logs\". Each client PC says where it is, under [folders] in instancer.toml. Letters, digits, - and _ only."
        },
        "new_folder": {
          "ty": "String",
          "required": false,
          "default": "none",
          "writes": false,
          "values": [
            "none",
            "day",
            "month",
            "year"
          ],
          "needs": "away",
          "doc": "Saves into a folder for each day, month or year, such as 2026-12-26. It is made when it is needed."
        },
        "pattern": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Only files whose names match, such as \"*.csv\". Put ; between several: \"*.csv;*.txt\"."
        },
        "prefix": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "needs": "away",
          "doc": "Goes in front of the name of every file saved here, such as \"LINE1_\"."
        },
        "show": {
          "ty": "Int",
          "required": false,
          "default": 200,
          "writes": false,
          "min": 1,
          "max": 5000,
          "doc": "How many of the newest files to list."
        },
        "subfolders": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Looks in the folders inside it too."
        },
        "when_away": {
          "ty": "String",
          "required": false,
          "default": "fail",
          "writes": false,
          "values": [
            "fail",
            "keep"
          ],
          "needs": "away",
          "doc": "What a save does while the folder cannot be reached, such as when the network is down. \"fail\" tells the app at once. \"keep\" keeps the file on this PC and sends it as soon as the folder is back."
        }
      },
      "triggers": {
        "away": {
          "binders": [],
          "needs": "away"
        },
        "back": {
          "binders": [],
          "needs": "away"
        },
        "error": {
          "binders": [
            {
              "name": "err",
              "ty": "FileError"
            }
          ]
        }
      },
      "actions": {
        "add_line": {
          "args": [
            {
              "name": "line",
              "ty": "String"
            },
            {
              "name": "name",
              "ty": "String"
            },
            {
              "name": "into",
              "ty": "String",
              "optional": true
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": false,
          "needs": "away"
        },
        "check": {
          "args": [],
          "variadic": false,
          "return_ty": "Bool",
          "async": true,
          "idempotent": true,
          "needs": "away"
        },
        "choose": {
          "args": [],
          "variadic": false,
          "return_ty": "Bool",
          "async": true,
          "idempotent": true
        },
        "make_folder": {
          "args": [
            {
              "name": "name",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": true,
          "needs": "away"
        },
        "read_text": {
          "args": [
            {
              "name": "file",
              "ty": "File"
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": true
        },
        "refresh": {
          "args": [],
          "variadic": false,
          "return_ty": "Result<Unit, FileError>",
          "async": true,
          "idempotent": true
        },
        "save": {
          "args": [
            {
              "name": "file",
              "ty": "File"
            },
            {
              "name": "name",
              "ty": "String"
            },
            {
              "name": "into",
              "ty": "String",
              "optional": true,
              "needs": "away"
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": false
        },
        "save_text": {
          "args": [
            {
              "name": "text",
              "ty": "String"
            },
            {
              "name": "name",
              "ty": "String"
            },
            {
              "name": "into",
              "ty": "String",
              "optional": true,
              "needs": "away"
            }
          ],
          "variadic": false,
          "return_ty": "Result<String, FileError>",
          "async": true,
          "idempotent": false
        },
        "use_default": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": true,
          "idempotent": true
        }
      },
      "expressions": {
        "busy": {
          "ty": "Bool"
        },
        "chosen": {
          "ty": "Bool"
        },
        "count": {
          "ty": "Int"
        },
        "files": {
          "ty": "List<File>"
        },
        "path": {
          "ty": "String"
        },
        "problem": {
          "ty": "String"
        },
        "reachable": {
          "ty": "Bool",
          "needs": "away"
        },
        "waiting": {
          "ty": "Int",
          "needs": "away"
        }
      },
      "host_capabilities": [
        "files",
        "dialog"
      ],
      "noun": {
        "word": "folder",
        "also": [
          "files",
          "logs",
          "dir"
        ]
      }
    },
    "HttpClient": {
      "kind": "HttpClient",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app"
      ],
      "props": {
        "auth": {
          "ty": "Auth",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "How requests sign in, such as profile(\"mes\") for credentials kept on the PC."
        },
        "base_url": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Start of every request URL."
        },
        "headers": {
          "ty": "Map<String>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Headers sent with every request."
        },
        "json_case": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Field naming of the server's JSON: \"snake\", \"camel\", \"pascal\" or \"kebab\"."
        },
        "max_response": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Largest response accepted, in bytes."
        },
        "retry": {
          "ty": "{ max: Int, backoff: Duration }",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "How many times to retry a failed request, and the wait between tries."
        },
        "timeout": {
          "ty": "Duration",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Gives up on a request after this long."
        }
      },
      "triggers": {},
      "actions": {},
      "expressions": {},
      "host_capabilities": [
        "http"
      ]
    },
    "HttpStream": {
      "kind": "HttpStream",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "reconnect": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Reconnects by itself when the stream drops."
        },
        "source": {
          "ty": "SseEndpoint",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The SSE endpoint to listen to."
        }
      },
      "triggers": {
        "closed": {
          "binders": []
        },
        "error": {
          "binders": [
            {
              "name": "err",
              "ty": "HttpError"
            }
          ]
        },
        "message": {
          "binders": [
            {
              "name": "value",
              "ty": "StreamItem"
            }
          ]
        }
      },
      "actions": {
        "close": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "open": {
          "args": [],
          "variadic": true,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {
        "open": {
          "ty": "Bool"
        }
      },
      "host_capabilities": [
        "http"
      ]
    },
    "InputFlow": {
      "kind": "InputFlow",
      "version": 1,
      "singleton": null,
      "scopes": [
        "station"
      ],
      "props": {
        "auto_advance": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Moves on as soon as a field's value matches its pattern, without Enter."
        },
        "back_on_empty": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Backspace in an empty field reopens the previous one."
        },
        "reopen_done": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Lets the operator click a finished field to change it."
        },
        "steps": {
          "ty": "List<Widget>",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Widgets the operator fills in order; each unlocks when the one before is done."
        }
      },
      "triggers": {
        "completed": {
          "binders": []
        },
        "step_changed": {
          "binders": [
            {
              "name": "step",
              "ty": "Int"
            }
          ]
        }
      },
      "actions": {
        "back": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "next": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "restart": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {
        "done": {
          "ty": "Bool"
        },
        "step": {
          "ty": "Int"
        }
      },
      "host_capabilities": [],
      "noun": {
        "word": "flow"
      }
    },
    "KeyInput": {
      "kind": "KeyInput",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "hotkeys": {
          "ty": "List<Key>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Keys that fire the hotkey trigger, such as [Key.F12]."
        },
        "wedge": {
          "ty": "{ prefix: Key?, suffix: Key, min_length: Int?, max_gap: Duration? }",
          "required": false,
          "default": null,
          "writes": false
        }
      },
      "triggers": {
        "hotkey": {
          "binders": [
            {
              "name": "key",
              "ty": "Key"
            }
          ]
        },
        "scan": {
          "binders": [
            {
              "name": "code",
              "ty": "String"
            }
          ]
        }
      },
      "actions": {
        "clear": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {},
      "host_capabilities": []
    },
    "Log": {
      "kind": "Log",
      "version": 1,
      "singleton": "log",
      "scopes": [
        "app"
      ],
      "props": {},
      "triggers": {},
      "actions": {
        "debug": {
          "args": [
            {
              "name": "msg",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "error": {
          "args": [
            {
              "name": "msg",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "info": {
          "args": [
            {
              "name": "msg",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "warn": {
          "args": [
            {
              "name": "msg",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {},
      "host_capabilities": []
    },
    "RecordStore": {
      "kind": "RecordStore",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "file": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Name of the file on the PC that keeps the records, such as \"torque_checks\". Letters, digits, - and _ only."
        },
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": true,
          "doc": "The list that shows the newest records, such as local.records. Its type sets the record's fields."
        },
        "show": {
          "ty": "Int",
          "required": false,
          "default": 100,
          "writes": false,
          "min": 1,
          "doc": "How many of the newest records the list holds (the file keeps all of them)."
        }
      },
      "triggers": {},
      "actions": {
        "add": {
          "args": [
            {
              "name": "row",
              "ty": "Row"
            }
          ],
          "variadic": false,
          "return_ty": "Result<Unit, FileError>",
          "async": true,
          "idempotent": false
        },
        "export": {
          "args": [
            {
              "name": "suggested_name",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Result<SaveOutcome, FileError>",
          "async": true,
          "idempotent": true
        },
        "find": {
          "args": [
            {
              "name": "field",
              "ty": "String"
            },
            {
              "name": "value",
              "ty": "String"
            }
          ],
          "variadic": false,
          "return_ty": "Row?",
          "async": true,
          "idempotent": true,
          "needs": "blocks"
        }
      },
      "expressions": {
        "count": {
          "ty": "Int"
        }
      },
      "host_capabilities": [
        "records",
        "dialog"
      ],
      "noun": {
        "word": "records",
        "also": [
          "log",
          "store",
          "history"
        ]
      }
    },
    "Timer": {
      "kind": "Timer",
      "version": 1,
      "singleton": null,
      "scopes": [
        "app",
        "station"
      ],
      "props": {
        "autostart": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Starts when the screen opens."
        },
        "every": {
          "ty": "Duration?",
          "required": false,
          "default": null,
          "writes": false,
          "min": 50,
          "doc": "Fires again and again at this interval."
        },
        "immediate": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Also fires right away when started."
        },
        "once": {
          "ty": "Duration?",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Fires one time after this delay."
        }
      },
      "triggers": {
        "tick": {
          "binders": []
        }
      },
      "actions": {
        "restart": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "start": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "stop": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {
        "running": {
          "ty": "Bool"
        }
      },
      "host_capabilities": [],
      "noun": {
        "word": "timer"
      }
    },
    "Toast": {
      "kind": "Toast",
      "version": 1,
      "singleton": "toast",
      "scopes": [
        "app"
      ],
      "props": {
        "duration": {
          "ty": "Duration",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "How long a message stays on screen."
        },
        "position": {
          "ty": "String",
          "required": false,
          "default": "top-right",
          "writes": false,
          "doc": "Where messages appear on the screen."
        }
      },
      "triggers": {},
      "actions": {
        "error": {
          "args": [
            {
              "name": "msg",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "info": {
          "args": [
            {
              "name": "msg",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "success": {
          "args": [
            {
              "name": "msg",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "warn": {
          "args": [
            {
              "name": "msg",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {},
      "host_capabilities": []
    }
  },
  "singletons": {
    "alert": "Alert",
    "audio": "AudioCue",
    "log": "Log",
    "toast": "Toast"
  },
  "common_widget_props": {
    "enabled": {
      "ty": "Bool",
      "required": false,
      "default": true,
      "writes": false,
      "doc": "When false the widget is greyed out and ignores input."
    },
    "span": {
      "ty": "Span",
      "required": false,
      "default": null,
      "writes": false,
      "min": 1,
      "max": 24,
      "doc": "Columns this widget takes in a Grid (1–12), or per screen size: { sm: 12, lg: 6 }."
    },
    "tone": {
      "ty": "Tone",
      "required": false,
      "default": null,
      "writes": false,
      "doc": "Colour. Info, Success, Warn and Danger say what it means; Teal, Violet, Pink and Orange are free to use. Shows on buttons, panels, text, headings, banners, badges, lists of values and progress bars."
    },
    "visible": {
      "ty": "Bool",
      "required": false,
      "default": true,
      "writes": false,
      "doc": "Shows or hides the widget. Hidden widgets take no space."
    }
  },
  "widgets": {
    "Badge": {
      "kind": "Badge",
      "container": false,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Short label, such as a status."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "Button": {
      "kind": "Button",
      "container": false,
      "provides_row": false,
      "props": {
        "busy": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Shows a spinner and blocks clicks while true."
        },
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A drawing on the button that comes with Gembarq, such as \"print\". A picture is used instead when there is one."
        },
        "picture": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "picture",
          "doc": "A picture on the button: its file name in the app's assets folder, such as \"parts/a100.png\". Use {braces} to pick it by a value."
        },
        "picture_at": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "top",
            "left",
            "right",
            "only",
            "fill"
          ],
          "doc": "Where the picture or icon goes. \"only\" leaves out the words, which are then read out. \"fill\" covers the button with the picture. Without it a picture is on top and an icon on the left."
        },
        "picture_size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "How large the picture or icon is."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "How big the button is. Size.Large and Size.Giant are easy to hit with gloves."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Label on the button."
        },
        "variant": {
          "ty": "Variant",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Look: Variant.Primary for the main action, Variant.Danger for risky ones, or Secondary and Ghost."
        },
        "wide": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Takes the whole width of its place, so buttons in a grid are equally wide."
        }
      },
      "triggers": {
        "click": {
          "binders": []
        }
      },
      "actions": {
        "focus": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "button"
      }
    },
    "Column": {
      "kind": "Column",
      "container": false,
      "provides_row": false,
      "props": {
        "align": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "left",
            "center",
            "right"
          ],
          "doc": "\"left\", \"center\" or \"right\" (numbers read best right-aligned)."
        },
        "title": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Column heading."
        },
        "value": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "What the cell shows, using row: row.serial or \"{row.qty} pcs\"."
        },
        "width": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "Width in pixels; leave it out to share the rest."
        }
      },
      "triggers": {}
    },
    "DataTable": {
      "kind": "DataTable",
      "container": true,
      "provides_row": true,
      "props": {
        "fill": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Takes what is left of the window, on every screen. Pieces that fill below each other share it."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels; longer lists scroll. It is used instead of fill and size."
        },
        "row_key": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Field that identifies a row, so selection survives updates."
        },
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The list to show, one row per item. Columns read each item as row."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it."
        }
      },
      "triggers": {
        "row_selected": {
          "binders": [
            {
              "name": "row",
              "ty": "Row"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "table"
      }
    },
    "FileDropZone": {
      "kind": "FileDropZone",
      "container": false,
      "provides_row": false,
      "props": {
        "accept": {
          "ty": "List<String>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "File types it takes, such as [\".csv\", \".xlsx\"]."
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown inside the drop area."
        },
        "multiple": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Takes several files at once."
        }
      },
      "triggers": {
        "dropped": {
          "binders": [
            {
              "name": "files",
              "ty": "List<File>"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "drop zone"
      }
    },
    "FileField": {
      "kind": "FileField",
      "container": false,
      "provides_row": false,
      "props": {
        "accept": {
          "ty": "List<String>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "File types it takes, such as [\".csv\", \".xlsx\"]."
        },
        "bind": {
          "ty": "File?",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "Where the picked file goes, such as local.report. Its type is File?."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown with the field."
        },
        "placeholder": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown while no file is picked."
        }
      },
      "triggers": {
        "picked": {
          "binders": [
            {
              "name": "file",
              "ty": "File"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "file field",
        "also": [
          "file"
        ]
      },
      "host_capabilities": [
        "files",
        "dialog"
      ]
    },
    "FileList": {
      "kind": "FileList",
      "container": false,
      "provides_row": false,
      "props": {
        "bind": {
          "ty": "File?",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "Where the picked file goes, such as local.file. Its type is File?. A FileView can show it."
        },
        "checked": {
          "ty": "List<File>",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "Adds boxes to tick several files, such as local.files. Its type is List<File>."
        },
        "choose": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Lets the operator point at another folder. A button brings the usual one back."
        },
        "empty": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown when there are no files."
        },
        "fill": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Takes what is left of the window, on every screen. Pieces that fill below each other share it."
        },
        "folder": {
          "ty": "Behavior<Folder>",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The Folder whose files it lists, by its name in behaviors."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels. It is used instead of fill and size."
        },
        "search": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Shows a box to search by name, and buttons for today and the last 7 days."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it."
        }
      },
      "triggers": {
        "file_opened": {
          "binders": [
            {
              "name": "file",
              "ty": "File"
            }
          ]
        },
        "picked": {
          "binders": [
            {
              "name": "file",
              "ty": "File"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "file list",
        "also": [
          "files",
          "list"
        ]
      }
    },
    "FileView": {
      "kind": "FileView",
      "container": false,
      "provides_row": false,
      "props": {
        "file": {
          "ty": "File?",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The text file to show, such as local.file. Works for .log, .txt, .csv and other text."
        },
        "fill": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Takes what is left of the window, on every screen. Pieces that fill below each other share it."
        },
        "follow": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Stays at the end and shows new lines while the file grows."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels. It is used instead of fill and size."
        },
        "highlight": {
          "ty": "List<String>",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Lines with one of these words stand out in red, such as [\"FAIL\", \"ERROR\"]."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "file viewer",
        "also": [
          "text",
          "viewer"
        ]
      },
      "host_capabilities": [
        "files"
      ]
    },
    "Flex": {
      "kind": "Flex",
      "container": true,
      "provides_row": false,
      "props": {
        "align": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "flex-start",
            "center",
            "flex-end",
            "stretch",
            "baseline",
            "start",
            "end"
          ],
          "doc": "Cross-axis alignment, as in CSS: \"center\", \"flex-start\", \"flex-end\" or \"stretch\"."
        },
        "direction": {
          "ty": "String",
          "required": false,
          "default": "row",
          "writes": false,
          "values": [
            "row",
            "column"
          ],
          "doc": "\"row\" puts children side by side, \"column\" stacks them."
        },
        "gap": {
          "ty": "Int",
          "required": false,
          "default": 8,
          "writes": false,
          "min": 0,
          "doc": "Space between children, in pixels."
        },
        "justify": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "flex-start",
            "center",
            "flex-end",
            "space-between",
            "space-around",
            "space-evenly",
            "start",
            "end"
          ],
          "doc": "Main-axis alignment, as in CSS: \"center\", \"flex-end\" or \"space-between\"."
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 0,
          "writes": false,
          "min": 0,
          "doc": "Space inside the edge, in pixels."
        },
        "wrap": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "true lets children go on the next line when the row is full, false never does. Without it they do so only in a narrow window, less than 768 pixels wide."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "FolderField": {
      "kind": "FolderField",
      "container": false,
      "provides_row": false,
      "props": {
        "folder": {
          "ty": "Behavior<Folder>",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The Folder it is for, by its name in behaviors."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown with the field."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "folder field",
        "also": [
          "folder"
        ]
      }
    },
    "Grid": {
      "kind": "Grid",
      "container": true,
      "provides_row": false,
      "props": {
        "cols": {
          "ty": "Int",
          "required": false,
          "default": 12,
          "writes": false,
          "min": 1,
          "max": 24,
          "doc": "Number of columns children are laid out in."
        },
        "gap": {
          "ty": "Int",
          "required": false,
          "default": 12,
          "writes": false,
          "min": 0,
          "doc": "Space between children, in pixels."
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 0,
          "writes": false,
          "min": 0,
          "doc": "Space inside the edge, in pixels."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "Heading": {
      "kind": "Heading",
      "container": false,
      "provides_row": false,
      "props": {
        "align": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "left",
            "center",
            "right"
          ],
          "doc": "Where the text sits: \"left\", \"center\" or \"right\"."
        },
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "level": {
          "ty": "Int",
          "required": false,
          "default": 1,
          "writes": false,
          "min": 1,
          "doc": "Size: 1 is the largest."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "The heading text. Use {braces} to show values."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "Image": {
      "kind": "Image",
      "container": false,
      "provides_row": false,
      "props": {
        "alt": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text read out when the picture cannot be seen."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "fill": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Takes what is left of the window, on every screen. Pieces that fill below each other share it."
        },
        "fit": {
          "ty": "String",
          "required": false,
          "default": "whole",
          "writes": false,
          "values": [
            "whole",
            "fill"
          ],
          "doc": "\"whole\" shows all of the picture. \"fill\" covers the space it has and cuts off what is too much."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels. It is used instead of fill and size. Without any of them the picture has its own height."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it."
        },
        "src": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "format": "picture",
          "doc": "File name of the picture in the app's assets folder, such as \"parts/a100.png\"."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "KeyValue": {
      "kind": "KeyValue",
      "container": false,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "items": {
          "ty": "List<{ label: String, value: String }>",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Rows of { label, value } shown as a two-column list."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "LanguagePicker": {
      "kind": "LanguagePicker",
      "container": false,
      "provides_row": false,
      "props": {
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown with the buttons."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "language picker"
      }
    },
    "LockPanel": {
      "kind": "LockPanel",
      "container": true,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "frame": {
          "ty": "String",
          "required": false,
          "default": "line",
          "writes": false,
          "values": [
            "line",
            "raised",
            "none"
          ],
          "doc": "\"line\" draws an edge, \"raised\" a soft shadow, and \"none\" leaves only the content."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 16,
          "writes": false,
          "min": 0,
          "doc": "Space inside the edge, in pixels."
        },
        "title": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Heading shown at the top of the panel."
        }
      },
      "triggers": {
        "locked": {
          "binders": []
        },
        "unlocked": {
          "binders": []
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "lock": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "unlock": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "expressions": {
        "locked": {
          "ty": "Bool"
        },
        "missing": {
          "ty": "String?"
        },
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "panel",
        "also": [
          "panel"
        ]
      },
      "host_capabilities": [
        "blocks"
      ]
    },
    "LogView": {
      "kind": "LogView",
      "container": false,
      "provides_row": true,
      "props": {
        "fill": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Takes what is left of the window, on every screen. Pieces that fill below each other share it."
        },
        "follow": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Keeps scrolled to the newest line."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels. It is used instead of fill and size."
        },
        "level": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Level shown on each line, using row: \"{row.level}\"."
        },
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "The list of log lines."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "Message shown on each line, using row: row.text."
        },
        "time": {
          "ty": "Timestamp",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Time shown on each line, using row: row.ts."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "NumberInput": {
      "kind": "NumberInput",
      "container": false,
      "provides_row": false,
      "props": {
        "bind": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "The state field the input reads and writes."
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Help text under the field."
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, keeps the value when an earlier step changes."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Label above the field."
        },
        "max": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Largest value allowed."
        },
        "min": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Smallest value allowed."
        },
        "step": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Amount the arrows add or take away."
        }
      },
      "triggers": {
        "changed": {
          "binders": [
            {
              "name": "value",
              "ty": "Float"
            }
          ]
        },
        "submit": {
          "binders": [
            {
              "name": "value",
              "ty": "Float"
            }
          ]
        }
      },
      "actions": {
        "focus": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "field",
        "also": [
          "input",
          "box"
        ]
      }
    },
    "Panel": {
      "kind": "Panel",
      "container": true,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "frame": {
          "ty": "String",
          "required": false,
          "default": "line",
          "writes": false,
          "values": [
            "line",
            "raised",
            "none"
          ],
          "doc": "\"line\" draws an edge, \"raised\" a soft shadow, and \"none\" leaves only the content."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 16,
          "writes": false,
          "min": 0,
          "doc": "Space inside the edge, in pixels."
        },
        "title": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Heading shown at the top of the panel."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "PdfView": {
      "kind": "PdfView",
      "container": false,
      "provides_row": false,
      "props": {
        "file": {
          "ty": "File?",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "A PDF from a server, a watched folder or a file dialog. While it has one, it is shown instead of src."
        },
        "fit": {
          "ty": "String",
          "required": false,
          "default": "auto",
          "writes": false,
          "values": [
            "auto",
            "width",
            "page"
          ],
          "doc": "How a document opens: \"auto\" shows a whole page where it stays readable and fills the width on smaller screens, \"width\" always fills the width, \"page\" always shows a whole page."
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "A fixed height in pixels, the same on every screen. It is used instead of size."
        },
        "page": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "Page shown, from 1. Bind it to turn pages from events and to know the page the operator is on."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Height as a share of the window: Size.Small is a third, Size.Medium half, Size.Large three quarters, Size.Giant all of it. Without it the viewer fills what is left of the window."
        },
        "src": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "pdf",
          "doc": "File name of the PDF in the app's assets folder, such as \"wi/a100.pdf\". Use {braces} to pick it by a value."
        },
        "toolbar": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Shows the bar with page, zoom and search buttons."
        }
      },
      "triggers": {
        "failed": {
          "binders": [
            {
              "name": "message",
              "ty": "String"
            }
          ]
        },
        "opened": {
          "binders": [
            {
              "name": "pages",
              "ty": "Int"
            }
          ]
        },
        "page_changed": {
          "binders": [
            {
              "name": "page",
              "ty": "Int"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "PDF viewer",
        "also": [
          "pdf",
          "document",
          "viewer"
        ]
      },
      "host_capabilities": [
        "pdf"
      ]
    },
    "Popup": {
      "kind": "Popup",
      "container": true,
      "provides_row": false,
      "props": {
        "closable": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Whether the operator can close it with the cross or Esc. Without it, only close() in an event does."
        },
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": "Medium",
          "writes": false,
          "doc": "How wide it is: Size.Small, Size.Medium, Size.Large or Size.Giant (nearly the whole window)."
        },
        "title": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Heading at the top of the popup."
        }
      },
      "triggers": {
        "closed": {
          "binders": []
        },
        "shown": {
          "binders": []
        }
      },
      "actions": {
        "close": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        },
        "open": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true
        }
      },
      "noun": {
        "word": "popup",
        "also": [
          "window",
          "dialog"
        ]
      },
      "host_capabilities": [
        "popup"
      ]
    },
    "ProgressBar": {
      "kind": "ProgressBar",
      "container": false,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text shown with the bar."
        },
        "max": {
          "ty": "Float",
          "required": false,
          "default": 100.0,
          "writes": false,
          "doc": "The value that means done."
        },
        "value": {
          "ty": "Float",
          "required": true,
          "default": null,
          "writes": false,
          "doc": "How far along it is."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "Select": {
      "kind": "Select",
      "container": false,
      "provides_row": false,
      "props": {
        "auto_advance": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, moves on as soon as an option is picked."
        },
        "bind": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "The state field that holds the chosen option."
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, keeps the choice when an earlier step changes."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Label above the list."
        },
        "motion": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "none",
            "fast",
            "normal",
            "slow"
          ],
          "doc": "How smoothly the list opens and closes: \"none\", \"fast\", \"normal\" or \"slow\"."
        },
        "options": {
          "ty": "List<String>",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "The choices, such as [\"L01\", \"L02\"]."
        }
      },
      "triggers": {
        "changed": {
          "binders": [
            {
              "name": "value",
              "ty": "String"
            }
          ]
        }
      },
      "actions": {
        "focus": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "list",
        "also": [
          "select",
          "choice",
          "picker"
        ]
      }
    },
    "Spacer": {
      "kind": "Spacer",
      "container": false,
      "provides_row": false,
      "props": {
        "size": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Empty space, in pixels."
        }
      },
      "triggers": {}
    },
    "StatusBanner": {
      "kind": "StatusBanner",
      "container": false,
      "provides_row": false,
      "props": {
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "corners": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "square",
            "soft",
            "round"
          ],
          "doc": "How round the corners are. Without it they follow the look of the app."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Size.Small, Size.Medium, Size.Large or Size.Giant (readable from a distance)."
        },
        "sound": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false,
          "doc": "Whether ok(), warn() and fail() also play their sound."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "The message at the start. In events, info(), ok(), warn() and fail() show another one with its colour and sound."
        }
      },
      "triggers": {},
      "actions": {
        "clear": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "fail": {
          "args": [
            {
              "name": "text",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "info": {
          "args": [
            {
              "name": "text",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "ok": {
          "args": [
            {
              "name": "text",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "warn": {
          "args": [
            {
              "name": "text",
              "ty": "String",
              "shown": true
            }
          ],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "banner",
        "also": [
          "banner",
          "message",
          "status"
        ]
      }
    },
    "Tab": {
      "kind": "Tab",
      "container": true,
      "provides_row": false,
      "props": {
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "key": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Name the Tabs active value uses for this tab."
        },
        "title": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Text on the tab."
        }
      },
      "triggers": {}
    },
    "Tabs": {
      "kind": "Tabs",
      "container": true,
      "provides_row": false,
      "props": {
        "active": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "Key of the tab that is open; bind it to switch tabs from events."
        }
      },
      "triggers": {
        "changed": {
          "binders": [
            {
              "name": "value",
              "ty": "String"
            }
          ]
        }
      },
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "Text": {
      "kind": "Text",
      "container": false,
      "provides_row": false,
      "props": {
        "align": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "values": [
            "left",
            "center",
            "right"
          ],
          "doc": "Where the text sits: \"left\", \"center\" or \"right\"."
        },
        "bold": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Makes the letters thicker."
        },
        "color": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "color",
          "doc": "A colour of your own, such as \"#e4002b\". It is used instead of tone, and words stay readable."
        },
        "icon": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "format": "icon",
          "doc": "A small drawing before the words, such as \"check\"."
        },
        "muted": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Shows the text in a softer colour."
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Size.Small, Size.Medium, Size.Large or Size.Giant (readable from a distance)."
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "The text. Use {braces} to show values."
        }
      },
      "triggers": {},
      "actions": {
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      }
    },
    "TextInput": {
      "kind": "TextInput",
      "container": false,
      "provides_row": false,
      "props": {
        "auto_advance": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, moves on as soon as the value matches the pattern."
        },
        "autofocus": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Puts the cursor here when the screen opens."
        },
        "bind": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "The state field the input reads and writes, such as local.badge."
        },
        "capitals": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "needs": "blocks",
          "doc": "Turns what is typed into capital letters and leaves out spaces at the ends, as serial numbers need it."
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Help text under the field."
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, keeps the value when an earlier step changes."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Label above the field."
        },
        "max_length": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false,
          "min": 1,
          "doc": "Most characters the operator can type."
        },
        "pattern": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "Format the value must match (a regular expression). Write literal braces as {{ }}."
        },
        "placeholder": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Grey hint inside the empty field."
        },
        "readonly": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false,
          "doc": "Shows the value without letting the operator change it."
        }
      },
      "triggers": {
        "changed": {
          "binders": [
            {
              "name": "value",
              "ty": "String"
            }
          ]
        },
        "submit": {
          "binders": [
            {
              "name": "value",
              "ty": "String"
            }
          ]
        }
      },
      "actions": {
        "focus": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "field",
        "also": [
          "input",
          "box"
        ]
      }
    },
    "Toggle": {
      "kind": "Toggle",
      "container": false,
      "provides_row": false,
      "props": {
        "auto_advance": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, moves on when switched."
        },
        "bind": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": true,
          "doc": "The Bool state field the switch reads and writes."
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false,
          "doc": "In an InputFlow, keeps the value when an earlier step changes."
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false,
          "shown": true,
          "doc": "Label beside the switch."
        }
      },
      "triggers": {
        "changed": {
          "binders": [
            {
              "name": "value",
              "ty": "Bool"
            }
          ]
        }
      },
      "actions": {
        "focus": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "blocks"
        },
        "hide": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "show": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        },
        "toggle": {
          "args": [],
          "variadic": false,
          "return_ty": "Unit",
          "async": false,
          "idempotent": true,
          "needs": "visibility"
        }
      },
      "expressions": {
        "shown": {
          "ty": "Bool",
          "needs": "visibility"
        }
      },
      "noun": {
        "word": "switch"
      }
    }
  },
  "trigger_words": {
    "away": "When {name} cannot be reached",
    "back": "When {name} can be reached again",
    "changed": "When {name} changes",
    "click": "When {name} is pressed",
    "closed": "When {name} closes",
    "completed": "When {name} is finished",
    "dropped": "When files are dropped on {name}",
    "error": "When {name} fails",
    "failed": "When {name} cannot open the document",
    "file_opened": "When a file in {name} is double-clicked",
    "file_ready": "When {name} sees a new file",
    "hotkey": "When a key is pressed",
    "locked": "When {name} is locked",
    "message": "When {name} gets a message",
    "opened": "When {name} has opened a document",
    "page_changed": "When {name} shows another page",
    "picked": "When a file is picked in {name}",
    "row_selected": "When a row of {name} is picked",
    "scan": "When {name} reads a code",
    "shown": "When {name} is shown",
    "step_changed": "When {name} moves to another step",
    "submit": "When Enter is pressed in {name}",
    "tick": "Every time {name} ticks",
    "unlocked": "When {name} is unlocked"
  },
  "functions": [
    {
      "name": "len",
      "args": [
        {
          "name": "of",
          "ty": "Any"
        }
      ],
      "return_ty": "Int",
      "doc": "How many letters or items there are."
    },
    {
      "name": "trim",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "String",
      "doc": "The text without spaces at the ends.",
      "words": {
        "names": "{0}"
      }
    },
    {
      "name": "lower",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "String",
      "doc": "The text in small letters.",
      "words": {
        "names": "{0} in small letters"
      }
    },
    {
      "name": "upper",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "String",
      "doc": "The text in capital letters.",
      "words": {
        "names": "{0} in capital letters"
      }
    },
    {
      "name": "contains",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "part",
          "ty": "String"
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether a text has another text in it.",
      "words": {
        "says": "{0} contains {1}",
        "asks": "does {0} contain {1}"
      }
    },
    {
      "name": "starts_with",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "start",
          "ty": "String"
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether a text starts with another text.",
      "words": {
        "says": "{0} starts with {1}",
        "asks": "does {0} start with {1}"
      }
    },
    {
      "name": "ends_with",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "end",
          "ty": "String"
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether a text ends with another text.",
      "words": {
        "says": "{0} ends with {1}",
        "asks": "does {0} end with {1}"
      }
    },
    {
      "name": "has",
      "args": [
        {
          "name": "list",
          "ty": "List"
        },
        {
          "name": "item",
          "ty": "Item"
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether a list has this item in it.",
      "words": {
        "says": "{0} has {1} in it",
        "asks": "does {0} have {1} in it"
      },
      "host_capabilities": [
        "blocks"
      ]
    },
    {
      "name": "contains_any",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "words",
          "ty": "List<String>",
          "sample": "[\"FAIL\", \"ERROR\"]"
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether a text has at least one of these words in it. Capital letters count.",
      "words": {
        "says": "{0} contains one of {1}",
        "asks": "does {0} contain one of {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "like",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "mask",
          "ty": "String",
          "sample": "\"SN-*\""
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether the whole text looks like this, where * is any text and ? is one letter.",
      "words": {
        "says": "{0} looks like {1}",
        "asks": "does {0} look like {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "matches",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "pattern",
          "ty": "Pattern",
          "sample": "\"SN-[0-9]{{6}}\""
        }
      ],
      "return_ty": "Bool",
      "doc": "Whether the whole text fits a pattern.",
      "words": {
        "says": "{0} fits the pattern {1}",
        "asks": "does {0} fit the pattern {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "find",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "pattern",
          "ty": "Pattern",
          "sample": "\"SN-[0-9]+\""
        }
      ],
      "return_ty": "String?",
      "doc": "The first part that fits a pattern, or none. With ( ) in the pattern, only what is inside them.",
      "words": {
        "names": "the part of {0} that fits {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "find_all",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "pattern",
          "ty": "Pattern",
          "sample": "\"SN-[0-9]+\""
        }
      ],
      "return_ty": "List<String>",
      "doc": "Every part that fits a pattern.",
      "words": {
        "names": "the parts of {0} that fit {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "find_parts",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "pattern",
          "ty": "Pattern",
          "sample": "\"(.+) = (.+)\""
        }
      ],
      "return_ty": "List<String>",
      "doc": "What each ( ) of a pattern holds at the first place that fits; an empty list when nothing fits.",
      "words": {
        "names": "the parts of {0} that fit {1}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "find_between",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "before",
          "ty": "String",
          "sample": "\"Serial: \""
        },
        {
          "name": "after",
          "ty": "String",
          "sample": "\";\""
        }
      ],
      "return_ty": "String?",
      "doc": "The text between two others, or none. An empty last text means up to the end of the line.",
      "words": {
        "names": "the part of {0} between {1} and {2}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "find_words",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "words",
          "ty": "List<String>",
          "sample": "[\"FAIL\", \"ERROR\"]"
        }
      ],
      "return_ty": "List<String>",
      "doc": "Which of these words a text has in it, in the order of your list. Fast with hundreds of words.",
      "words": {
        "names": "the words of {1} in {0}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "replace",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "old",
          "ty": "String"
        },
        {
          "name": "new",
          "ty": "String"
        }
      ],
      "return_ty": "String",
      "doc": "The text with one text replaced by another, everywhere.",
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "replace_pattern",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "pattern",
          "ty": "Pattern",
          "sample": "\"[ -]+\""
        },
        {
          "name": "new",
          "ty": "String",
          "sample": "\"\""
        }
      ],
      "return_ty": "String",
      "doc": "The text with every part that fits a pattern replaced.",
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "split",
      "args": [
        {
          "name": "text",
          "ty": "String"
        },
        {
          "name": "separator",
          "ty": "String",
          "sample": "\",\""
        }
      ],
      "return_ty": "List<String>",
      "doc": "The pieces of a text between a separator, such as a comma.",
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "lines",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "List<String>",
      "doc": "The lines of a text.",
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "join",
      "args": [
        {
          "name": "list",
          "ty": "List<String>"
        },
        {
          "name": "separator",
          "ty": "String",
          "sample": "\", \""
        }
      ],
      "return_ty": "String",
      "doc": "The texts of a list as one text, with a separator between them.",
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "to_int",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "Int?",
      "doc": "The whole number a text holds, or none.",
      "words": {
        "names": "the number in {0}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "to_float",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "Float?",
      "doc": "The number a text holds, such as 12.5, or none.",
      "words": {
        "names": "the number in {0}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "to_time",
      "args": [
        {
          "name": "text",
          "ty": "String"
        }
      ],
      "return_ty": "Timestamp?",
      "doc": "The date and time a text holds, such as 2026-12-01 08:15:00, or none.",
      "words": {
        "names": "the time in {0}"
      },
      "host_capabilities": [
        "text"
      ]
    },
    {
      "name": "format_time",
      "args": [
        {
          "name": "time",
          "ty": "Timestamp"
        },
        {
          "name": "format",
          "ty": "String",
          "sample": "\"HH:mm\""
        }
      ],
      "return_ty": "String",
      "doc": "A time as text, such as 14:05."
    },
    {
      "name": "round",
      "args": [
        {
          "name": "number",
          "ty": "Float"
        }
      ],
      "return_ty": "Int",
      "doc": "The nearest whole number."
    },
    {
      "name": "trunc",
      "args": [
        {
          "name": "number",
          "ty": "Float"
        }
      ],
      "return_ty": "Int",
      "doc": "The number without its decimals."
    },
    {
      "name": "abs",
      "args": [
        {
          "name": "number",
          "ty": "Number"
        }
      ],
      "return_ty": "Number",
      "doc": "The number without its minus sign."
    },
    {
      "name": "min",
      "args": [
        {
          "name": "a",
          "ty": "Number"
        },
        {
          "name": "b",
          "ty": "Number"
        }
      ],
      "return_ty": "Number",
      "doc": "The smaller of two numbers."
    },
    {
      "name": "max",
      "args": [
        {
          "name": "a",
          "ty": "Number"
        },
        {
          "name": "b",
          "ty": "Number"
        }
      ],
      "return_ty": "Number",
      "doc": "The larger of two numbers."
    },
    {
      "name": "now",
      "args": [],
      "return_ty": "Timestamp",
      "doc": "The time right now. Only inside events."
    }
  ],
  "themes": [
    {
      "id": "industrial-dark",
      "label": "Steel dark",
      "doc": "The standard look. Calm in dim halls.",
      "scheme": "dark",
      "style": "standard",
      "radius": 6,
      "colors": {
        "bg": "#0f1419",
        "border": "#334354",
        "primary": "#2563eb",
        "primary-text": "#ffffff",
        "secondary": "#2c3a47",
        "secondary-text": "#f3f7fa",
        "surface": "#182028",
        "surface-alt": "#212c37",
        "text": "#f3f7fa",
        "text-muted": "#9eb0c2"
      }
    },
    {
      "id": "midnight",
      "label": "Midnight",
      "doc": "Deep navy with an indigo main button.",
      "scheme": "dark",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#0b1026",
        "border": "#35406e",
        "primary": "#5b4be0",
        "primary-text": "#ffffff",
        "secondary": "#27325c",
        "secondary-text": "#eef1ff",
        "surface": "#141b38",
        "surface-alt": "#1d264a",
        "text": "#eef1ff",
        "text-muted": "#a3acd4"
      }
    },
    {
      "id": "forest",
      "label": "Forest",
      "doc": "Dark green, easy on the eyes on night shift.",
      "scheme": "dark",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#0c1512",
        "border": "#335046",
        "primary": "#0d7d56",
        "primary-text": "#ffffff",
        "secondary": "#243b32",
        "secondary-text": "#eef8f3",
        "surface": "#14211c",
        "surface-alt": "#1c2e27",
        "text": "#eef8f3",
        "text-muted": "#9dbcae"
      }
    },
    {
      "id": "ember",
      "label": "Ember",
      "doc": "Warm brown with an orange main button.",
      "scheme": "dark",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#17110e",
        "border": "#574036",
        "primary": "#c2410c",
        "primary-text": "#ffffff",
        "secondary": "#3d2d25",
        "secondary-text": "#fbf3ee",
        "surface": "#221915",
        "surface-alt": "#30231d",
        "text": "#fbf3ee",
        "text-muted": "#c9afa2"
      }
    },
    {
      "id": "plum",
      "label": "Plum",
      "doc": "Dark purple with a magenta main button.",
      "scheme": "dark",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#17101c",
        "border": "#553f63",
        "primary": "#a21caf",
        "primary-text": "#ffffff",
        "secondary": "#3c2b47",
        "secondary-text": "#f9f1fd",
        "surface": "#221829",
        "surface-alt": "#302239",
        "text": "#f9f1fd",
        "text-muted": "#c3abd0"
      }
    },
    {
      "id": "graphite",
      "label": "Graphite",
      "doc": "Black, white and grey: only your own colours stand out.",
      "scheme": "dark",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#121212",
        "border": "#47474c",
        "primary": "#e5e5ea",
        "primary-text": "#121212",
        "secondary": "#333337",
        "secondary-text": "#f5f5f7",
        "surface": "#1c1c1e",
        "surface-alt": "#29292c",
        "text": "#f5f5f7",
        "text-muted": "#ababb3"
      }
    },
    {
      "id": "industrial-light",
      "label": "Steel light",
      "doc": "The standard light look, for bright halls.",
      "scheme": "light",
      "style": "standard",
      "radius": 6,
      "colors": {
        "bg": "#f1f5f9",
        "border": "#94a3b8",
        "primary": "#1d4ed8",
        "primary-text": "#ffffff",
        "secondary": "#e2e8f0",
        "secondary-text": "#0f172a",
        "surface": "#ffffff",
        "surface-alt": "#e2e8f0",
        "text": "#0f172a",
        "text-muted": "#475569"
      }
    },
    {
      "id": "sky",
      "label": "Sky",
      "doc": "Light blue and airy.",
      "scheme": "light",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#eaf4fc",
        "border": "#86aac8",
        "primary": "#0369a1",
        "primary-text": "#ffffff",
        "secondary": "#d6e8f7",
        "secondary-text": "#0b2239",
        "surface": "#ffffff",
        "surface-alt": "#d6e8f7",
        "text": "#0b2239",
        "text-muted": "#3f5c77"
      }
    },
    {
      "id": "mint",
      "label": "Mint",
      "doc": "Light green, clean like a lab.",
      "scheme": "light",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#ebf7f1",
        "border": "#80b09a",
        "primary": "#0f766e",
        "primary-text": "#ffffff",
        "secondary": "#d3ebdf",
        "secondary-text": "#0b2a1d",
        "surface": "#ffffff",
        "surface-alt": "#d3ebdf",
        "text": "#0b2a1d",
        "text-muted": "#3d6351"
      }
    },
    {
      "id": "paper",
      "label": "Paper",
      "doc": "Warm white, softer than plain white on big screens.",
      "scheme": "light",
      "style": "standard",
      "radius": 10,
      "colors": {
        "bg": "#f7f3ea",
        "border": "#b3a489",
        "primary": "#9a4a12",
        "primary-text": "#ffffff",
        "secondary": "#ece4d4",
        "secondary-text": "#2a2318",
        "surface": "#fffdf8",
        "surface-alt": "#ece4d4",
        "text": "#2a2318",
        "text-muted": "#665a45"
      }
    },
    {
      "id": "retro-grey",
      "label": "Retro desktop",
      "doc": "Raised buttons and title bars, like the computers of the nineties.",
      "scheme": "light",
      "style": "retro",
      "radius": 0,
      "colors": {
        "bg": "#dcd9ce",
        "border": "#8c887a",
        "primary": "#0a2a6b",
        "primary-text": "#ffffff",
        "secondary": "#e4e1d5",
        "secondary-text": "#14140f",
        "surface": "#ece9de",
        "surface-alt": "#dedacd",
        "text": "#14140f",
        "text-muted": "#4b4a42"
      }
    },
    {
      "id": "retro-green",
      "label": "Green terminal",
      "doc": "Glowing green letters on black, like an old control terminal.",
      "scheme": "dark",
      "style": "terminal",
      "radius": 0,
      "colors": {
        "bg": "#050b07",
        "border": "#2f8f4f",
        "primary": "#39d56b",
        "primary-text": "#04140a",
        "secondary": "#0f2216",
        "secondary-text": "#b8ffcb",
        "surface": "#08130c",
        "surface-alt": "#0f2216",
        "text": "#b8ffcb",
        "text-muted": "#71c78b"
      }
    },
    {
      "id": "retro-amber",
      "label": "Amber terminal",
      "doc": "Warm amber letters on black, like an old control terminal.",
      "scheme": "dark",
      "style": "terminal",
      "radius": 0,
      "colors": {
        "bg": "#0c0702",
        "border": "#a36a12",
        "primary": "#ffb224",
        "primary-text": "#1a0f00",
        "secondary": "#261808",
        "secondary-text": "#ffdf9e",
        "surface": "#150d04",
        "surface-alt": "#261808",
        "text": "#ffdf9e",
        "text-muted": "#d3a255"
      }
    },
    {
      "id": "minimal-light",
      "label": "Minimal light",
      "doc": "No boxes, only what matters, on a white page.",
      "scheme": "light",
      "style": "minimal",
      "radius": 6,
      "colors": {
        "bg": "#ffffff",
        "border": "#c4c4be",
        "primary": "#1b1b19",
        "primary-text": "#ffffff",
        "secondary": "#f2f2f0",
        "secondary-text": "#1b1b19",
        "surface": "#ffffff",
        "surface-alt": "#f2f2f0",
        "text": "#1b1b19",
        "text-muted": "#5c5c57"
      }
    },
    {
      "id": "minimal-dark",
      "label": "Minimal dark",
      "doc": "No boxes, only what matters, on a dark page.",
      "scheme": "dark",
      "style": "minimal",
      "radius": 6,
      "colors": {
        "bg": "#141416",
        "border": "#4a4a50",
        "primary": "#f1f1f3",
        "primary-text": "#141416",
        "secondary": "#232326",
        "secondary-text": "#f1f1f3",
        "surface": "#141416",
        "surface-alt": "#232326",
        "text": "#f1f1f3",
        "text-muted": "#a5a5ad"
      }
    },
    {
      "id": "sign-black",
      "label": "Signs black",
      "doc": "Solid black bars and bold letters, like the signs in a station.",
      "scheme": "light",
      "style": "sign",
      "radius": 0,
      "colors": {
        "bg": "#f4f4f2",
        "border": "#111111",
        "primary": "#111111",
        "primary-text": "#ffffff",
        "secondary": "#ffffff",
        "secondary-text": "#111111",
        "surface": "#ffffff",
        "surface-alt": "#e6e6e2",
        "text": "#111111",
        "text-muted": "#3d3d3a"
      }
    },
    {
      "id": "sign-blue",
      "label": "Signs blue",
      "doc": "Solid blue bars and bold letters, like motorway signs.",
      "scheme": "light",
      "style": "sign",
      "radius": 8,
      "colors": {
        "bg": "#eef3f8",
        "border": "#0b3d75",
        "primary": "#0a4c96",
        "primary-text": "#ffffff",
        "secondary": "#ffffff",
        "secondary-text": "#0a1f38",
        "surface": "#ffffff",
        "surface-alt": "#dce7f2",
        "text": "#0a1f38",
        "text-muted": "#38506b"
      }
    },
    {
      "id": "sign-yellow",
      "label": "Signs yellow",
      "doc": "Solid yellow bars on black, like the signs in an airport.",
      "scheme": "dark",
      "style": "sign",
      "radius": 4,
      "colors": {
        "bg": "#121212",
        "border": "#ffcc00",
        "primary": "#ffcc00",
        "primary-text": "#121212",
        "secondary": "#1b1b1b",
        "secondary-text": "#ffffff",
        "surface": "#1b1b1b",
        "surface-alt": "#2a2a2a",
        "text": "#ffffff",
        "text-muted": "#cfcfcf"
      }
    },
    {
      "id": "contrast-dark",
      "label": "Contrast dark",
      "doc": "White on black with a yellow main button. Reads from far away.",
      "scheme": "dark",
      "style": "standard",
      "radius": 4,
      "colors": {
        "bg": "#000000",
        "border": "#ffffff",
        "primary": "#ffd400",
        "primary-text": "#000000",
        "secondary": "#1f1f1f",
        "secondary-text": "#ffffff",
        "surface": "#000000",
        "surface-alt": "#1f1f1f",
        "text": "#ffffff",
        "text-muted": "#e4e4e4"
      }
    },
    {
      "id": "contrast-light",
      "label": "Contrast light",
      "doc": "Black on white, for screens in direct sunlight.",
      "scheme": "light",
      "style": "standard",
      "radius": 4,
      "colors": {
        "bg": "#ffffff",
        "border": "#000000",
        "primary": "#0000c4",
        "primary-text": "#ffffff",
        "secondary": "#e8e8e8",
        "secondary-text": "#000000",
        "surface": "#ffffff",
        "surface-alt": "#e8e8e8",
        "text": "#000000",
        "text-muted": "#2b2b2b"
      }
    }
  ],
  "tones": {
    "dark": {
      "danger": {
        "bg": "#6b141a",
        "border": "#ef4444",
        "text": "#fee2e2",
        "solid": "#dc2626"
      },
      "info": {
        "bg": "#12365c",
        "border": "#3b82f6",
        "text": "#dbeafe",
        "solid": "#2563eb"
      },
      "neutral": {
        "bg": "#25313d",
        "border": "#485e74",
        "text": "#f3f7fa",
        "solid": "#475569"
      },
      "orange": {
        "bg": "#6b2a0a",
        "border": "#fb923c",
        "text": "#ffedd5",
        "solid": "#c2410c"
      },
      "pink": {
        "bg": "#6a1642",
        "border": "#f472b6",
        "text": "#fce7f3",
        "solid": "#be185d"
      },
      "success": {
        "bg": "#0d4a26",
        "border": "#22c55e",
        "text": "#ecfdf5",
        "solid": "#15803d"
      },
      "teal": {
        "bg": "#0b4a4a",
        "border": "#2dd4bf",
        "text": "#dffcf7",
        "solid": "#0f766e"
      },
      "violet": {
        "bg": "#3b2272",
        "border": "#a78bfa",
        "text": "#ede9fe",
        "solid": "#6d28d9"
      },
      "warn": {
        "bg": "#5c3a06",
        "border": "#f59e0b",
        "text": "#fef3c7",
        "solid": "#b45309"
      }
    },
    "light": {
      "danger": {
        "bg": "#fee2e2",
        "border": "#b91c1c",
        "text": "#7f1d1d",
        "solid": "#b91c1c"
      },
      "info": {
        "bg": "#dbeafe",
        "border": "#2563eb",
        "text": "#1e3a8a",
        "solid": "#2563eb"
      },
      "neutral": {
        "bg": "#e2e8f0",
        "border": "#64748b",
        "text": "#0f172a",
        "solid": "#475569"
      },
      "orange": {
        "bg": "#ffedd5",
        "border": "#c2410c",
        "text": "#7c2d12",
        "solid": "#c2410c"
      },
      "pink": {
        "bg": "#fce7f3",
        "border": "#be185d",
        "text": "#831843",
        "solid": "#be185d"
      },
      "success": {
        "bg": "#dcfce7",
        "border": "#15803d",
        "text": "#14532d",
        "solid": "#15803d"
      },
      "teal": {
        "bg": "#ccfbf1",
        "border": "#0f766e",
        "text": "#134e4a",
        "solid": "#0f766e"
      },
      "violet": {
        "bg": "#ede9fe",
        "border": "#6d28d9",
        "text": "#4c1d95",
        "solid": "#6d28d9"
      },
      "warn": {
        "bg": "#fef3c7",
        "border": "#b45309",
        "text": "#78350f",
        "solid": "#b45309"
      }
    }
  },
  "corners": [
    {
      "id": "square",
      "radius": 0
    },
    {
      "id": "soft",
      "radius": 8
    },
    {
      "id": "round",
      "radius": 18
    }
  ],
  "windows": [
    {
      "id": "window",
      "label": "A window",
      "doc": "Opens in a window with a title bar, at the size of the PC's settings."
    },
    {
      "id": "maximized",
      "label": "Fills the screen",
      "doc": "The title bar and the taskbar stay in reach."
    },
    {
      "id": "fullscreen",
      "label": "Full screen",
      "doc": "The whole screen, without a title bar, borders or the taskbar. F11 leaves it."
    }
  ],
  "icons": [
    {
      "name": "play",
      "path": "M7 4.5v15l12-7.5-12-7.5Z",
      "words": "start run go"
    },
    {
      "name": "stop",
      "path": "M6 6h12v12H6z",
      "words": "end halt"
    },
    {
      "name": "pause",
      "path": "M8 5v14M16 5v14",
      "words": "wait hold"
    },
    {
      "name": "check",
      "path": "M5 12.5 10 17l9-10",
      "words": "ok pass yes done good"
    },
    {
      "name": "cross",
      "path": "M6 6l12 12M18 6 6 18",
      "words": "no fail close cancel"
    },
    {
      "name": "plus",
      "path": "M12 5v14M5 12h14",
      "words": "add new more"
    },
    {
      "name": "minus",
      "path": "M5 12h14",
      "words": "less take away"
    },
    {
      "name": "refresh",
      "path": "M20 12a8 8 0 1 1-2.6-5.9M20 3v5h-5",
      "words": "again reload repeat"
    },
    {
      "name": "search",
      "path": "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM21 21l-4.3-4.3",
      "words": "find look"
    },
    {
      "name": "scan",
      "path": "M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M8 8v8M11 8v8M13.5 8v8M16 8v8",
      "words": "barcode code reader"
    },
    {
      "name": "camera",
      "path": "M4 7h3.5L9 5h6l1.5 2H20a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM12 9.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z",
      "words": "photo picture"
    },
    {
      "name": "picture",
      "path": "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01",
      "words": "photo image drawing"
    },
    {
      "name": "save",
      "path": "M5 3h11l5 5v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h1ZM7 3v5h8V3M7 21v-7h10v7",
      "words": "keep store disk"
    },
    {
      "name": "print",
      "path": "M7 8V3h10v5M7 17H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-3M7 14h10v7H7z",
      "words": "label paper"
    },
    {
      "name": "file",
      "path": "M6 3h9l4 4v14H6V3ZM14 3v5h5M9 12h7M9 16h7",
      "words": "document paper report log"
    },
    {
      "name": "folder",
      "path": "M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6Z",
      "words": "files"
    },
    {
      "name": "send",
      "path": "M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z",
      "words": "submit deliver"
    },
    {
      "name": "download",
      "path": "M12 3v12M7 10l5 5 5-5M4 20h16",
      "words": "get receive"
    },
    {
      "name": "upload",
      "path": "M12 15V3M7 8l5-5 5 5M4 20h16",
      "words": "send put"
    },
    {
      "name": "copy",
      "path": "M9 9h11v11H9zM5 15H4V4h11v1",
      "words": "again same"
    },
    {
      "name": "edit",
      "path": "M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19l-4 1ZM14.5 6.5l3 3",
      "words": "change pencil write"
    },
    {
      "name": "trash",
      "path": "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
      "words": "delete remove scrap bin"
    },
    {
      "name": "home",
      "path": "M3 11.5 12 4l9 7.5M6 9.5V20h4v-6h4v6h4V9.5",
      "words": "start main house"
    },
    {
      "name": "left",
      "path": "M20 12H5M11 6l-6 6 6 6",
      "words": "back previous arrow"
    },
    {
      "name": "right",
      "path": "M4 12h15M13 6l6 6-6 6",
      "words": "next forward arrow"
    },
    {
      "name": "up",
      "path": "M12 20V5M6 11l6-6 6 6",
      "words": "raise arrow"
    },
    {
      "name": "down",
      "path": "M12 4v15M6 13l6 6 6-6",
      "words": "lower arrow"
    },
    {
      "name": "list",
      "path": "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
      "words": "items lines"
    },
    {
      "name": "table",
      "path": "M3 5h18v14H3zM3 10h18M9 10v9M15 10v9",
      "words": "rows data"
    },
    {
      "name": "chart",
      "path": "M4 4v16h16M8 16v-4M12.5 16V8M17 16v-6",
      "words": "graph numbers result"
    },
    {
      "name": "clock",
      "path": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3.5 2",
      "words": "time wait shift"
    },
    {
      "name": "calendar",
      "path": "M4 6h16v15H4zM4 10.5h16M8 3v5M16 3v5",
      "words": "date day plan"
    },
    {
      "name": "person",
      "path": "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6",
      "words": "operator user worker badge"
    },
    {
      "name": "people",
      "path": "M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM2.5 19.5c.6-3.5 3-5 6.5-5s5.9 1.5 6.5 5M16 5.3a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .6 3.2 2.2 3.5 4.7",
      "words": "team group users"
    },
    {
      "name": "key",
      "path": "M8 11a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM11.2 12.3 20 3.5M16.5 7l3 3M14 9.5l2 2",
      "words": "sign in access password"
    },
    {
      "name": "lock",
      "path": "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2",
      "words": "closed safe"
    },
    {
      "name": "unlock",
      "path": "M6 11h12v9H6zM8.5 11V7a3.5 3.5 0 0 1 6.8-1.2M12 14.5v2",
      "words": "open"
    },
    {
      "name": "door",
      "path": "M5 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17M3 21h18M12.5 12v.01",
      "words": "exit leave sign out"
    },
    {
      "name": "settings",
      "path": "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5",
      "words": "options setup adjust"
    },
    {
      "name": "tool",
      "path": "M14.7 6.3a4.5 4.5 0 0 0-5.9 5.9L3.5 17.5a2.1 2.1 0 0 0 3 3l5.3-5.3a4.5 4.5 0 0 0 5.9-5.9L14.8 12 12 9.2l2.7-2.9Z",
      "words": "wrench repair maintenance"
    },
    {
      "name": "machine",
      "path": "M3 20h18M5 20V10h6v10M11 14h8v6M8 10V4M5.5 4h5M15 17h.01",
      "words": "press robot line equipment"
    },
    {
      "name": "box",
      "path": "M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10",
      "words": "part product package carton"
    },
    {
      "name": "truck",
      "path": "M2 6h12v11H2zM14 10h4l4 4v3h-8M6.5 15.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM17.5 15.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
      "words": "deliver ship transport"
    },
    {
      "name": "tag",
      "path": "M3 4h8l10 10-7 7L3 11V4ZM7.5 8.5h.01",
      "words": "label price lot"
    },
    {
      "name": "alert",
      "path": "M12 3 2.5 20h19L12 3ZM12 10v4.5M12 17.5v.01",
      "words": "warning danger careful"
    },
    {
      "name": "info",
      "path": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v6M12 7.5v.01",
      "words": "about details"
    },
    {
      "name": "help",
      "path": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.5v.01",
      "words": "question ask support"
    },
    {
      "name": "bell",
      "path": "M6 17V11a6 6 0 0 1 12 0v6l2 1.5H4L6 17ZM10 21.5h4",
      "words": "call andon alarm"
    },
    {
      "name": "phone",
      "path": "M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2Z",
      "words": "call"
    },
    {
      "name": "message",
      "path": "M4 5h16v11H10l-4 4v-4H4V5ZM8 9h8M8 12h5",
      "words": "chat note say"
    },
    {
      "name": "star",
      "path": "m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.5l6.3-.8L12 3Z",
      "words": "favourite best"
    },
    {
      "name": "flag",
      "path": "M5 21V4h13l-2.5 4.5L18 13H5",
      "words": "mark finish"
    },
    {
      "name": "eye",
      "path": "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
      "words": "see look show inspect"
    },
    {
      "name": "hand",
      "path": "M9 11.5V5a1.5 1.5 0 0 1 3 0v5.5M12 10V8.8a1.5 1.5 0 0 1 3 0V11M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.6-2.2L4 15.5a1.6 1.6 0 0 1 2.4-2.1L9 15.5",
      "words": "press touch stop"
    },
    {
      "name": "power",
      "path": "M12 3v9M6.5 6.5a8 8 0 1 0 11 0",
      "words": "on off switch"
    },
    {
      "name": "bolt",
      "path": "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
      "words": "electric fast voltage"
    },
    {
      "name": "drop",
      "path": "M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3Z",
      "words": "water oil liquid"
    },
    {
      "name": "heat",
      "path": "M10 14.5V5a2 2 0 1 1 4 0v9.5a4 4 0 1 1-4 0ZM12 9v8",
      "words": "temperature thermometer"
    },
    {
      "name": "fire",
      "path": "M12 3c1 4 6 6 6 11.5a6 6 0 0 1-12 0c0-2.5 1.5-4 2.5-5 .3 1.5 1 2.5 2 3C10 9 11 6 12 3Z",
      "words": "hot flame burn"
    },
    {
      "name": "sun",
      "path": "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM12 1.5v2M12 20.5v2M4.6 4.6 6 6M18 18l1.4 1.4M1.5 12h2M20.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4",
      "words": "light day"
    },
    {
      "name": "moon",
      "path": "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z",
      "words": "night"
    }
  ]
};
