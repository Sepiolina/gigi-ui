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
}

export interface ParamDescriptor {
  readonly name: string;
  readonly ty: string;
}

export interface TriggerDescriptor {
  readonly binders: readonly ParamDescriptor[];
}

export interface ActionDescriptor {
  readonly args: readonly ParamDescriptor[];
  readonly variadic: boolean;
  readonly return_ty: string;
  readonly async: boolean;
  readonly idempotent: boolean;
}

export interface ExprDescriptor {
  readonly ty: string;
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
}

export interface WidgetDescriptor {
  readonly kind: string;
  readonly container: boolean;
  readonly provides_row: boolean;
  readonly props: Readonly<Record<string, PropDescriptor>>;
  readonly triggers: Readonly<Record<string, TriggerDescriptor>>;
}

export interface DescriptorCatalog {
  readonly behaviors: Readonly<Record<string, BehaviorDescriptor>>;
  readonly singletons: Readonly<Record<string, string>>;
  readonly common_widget_props: Readonly<Record<string, PropDescriptor>>;
  readonly widgets: Readonly<Record<string, WidgetDescriptor>>;
}

export const BUILTIN_DESCRIPTORS: DescriptorCatalog = {
  "behaviors": {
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
          "writes": false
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
          "writes": false
        },
        "multiple": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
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
          "writes": false
        },
        "mode": {
          "ty": "String",
          "required": false,
          "default": "auto",
          "writes": false
        },
        "pattern": {
          "ty": "String?",
          "required": false,
          "default": null,
          "writes": false
        },
        "stable_ms": {
          "ty": "Int",
          "required": false,
          "default": 250,
          "writes": false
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
          "writes": false
        },
        "base_url": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        },
        "headers": {
          "ty": "Map<String>",
          "required": false,
          "default": null,
          "writes": false
        },
        "json_case": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "max_response": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        },
        "retry": {
          "ty": "{ max: Int, backoff: Duration }",
          "required": false,
          "default": null,
          "writes": false
        },
        "timeout": {
          "ty": "Duration",
          "required": false,
          "default": null,
          "writes": false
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
          "writes": false
        },
        "source": {
          "ty": "SseEndpoint",
          "required": true,
          "default": null,
          "writes": false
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
          "writes": false
        },
        "back_on_empty": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false
        },
        "reopen_done": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
        },
        "steps": {
          "ty": "List<Widget>",
          "required": true,
          "default": null,
          "writes": false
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
      "host_capabilities": []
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
          "writes": false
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
          "writes": false
        },
        "every": {
          "ty": "Duration?",
          "required": false,
          "default": null,
          "writes": false
        },
        "immediate": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
        },
        "once": {
          "ty": "Duration?",
          "required": false,
          "default": null,
          "writes": false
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
      "host_capabilities": []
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
          "writes": false
        },
        "position": {
          "ty": "String",
          "required": false,
          "default": "top-right",
          "writes": false
        }
      },
      "triggers": {},
      "actions": {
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
        "success": {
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
    }
  },
  "singletons": {
    "audio": "AudioCue",
    "toast": "Toast"
  },
  "common_widget_props": {
    "enabled": {
      "ty": "Bool",
      "required": false,
      "default": true,
      "writes": false
    },
    "span": {
      "ty": "Span",
      "required": false,
      "default": null,
      "writes": false
    },
    "tone": {
      "ty": "Tone",
      "required": false,
      "default": null,
      "writes": false
    },
    "visible": {
      "ty": "Bool",
      "required": false,
      "default": true,
      "writes": false
    }
  },
  "widgets": {
    "Badge": {
      "kind": "Badge",
      "container": false,
      "provides_row": false,
      "props": {
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": false
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        },
        "variant": {
          "ty": "Variant",
          "required": false,
          "default": null,
          "writes": false
        }
      },
      "triggers": {
        "click": {
          "binders": []
        }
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
          "writes": false
        },
        "title": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        },
        "value": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        },
        "width": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
    },
    "DataTable": {
      "kind": "DataTable",
      "container": true,
      "provides_row": true,
      "props": {
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        },
        "row_key": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": false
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
          "writes": false
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "multiple": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false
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
      }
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
          "writes": false
        },
        "direction": {
          "ty": "String",
          "required": false,
          "default": "row",
          "writes": false
        },
        "gap": {
          "ty": "Int",
          "required": false,
          "default": 8,
          "writes": false
        },
        "justify": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 0,
          "writes": false
        },
        "wrap": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": false
        },
        "gap": {
          "ty": "Int",
          "required": false,
          "default": 12,
          "writes": false
        },
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 0,
          "writes": false
        }
      },
      "triggers": {}
    },
    "Heading": {
      "kind": "Heading",
      "container": false,
      "provides_row": false,
      "props": {
        "level": {
          "ty": "Int",
          "required": false,
          "default": 1,
          "writes": false
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": false
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        },
        "src": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
    },
    "KeyValue": {
      "kind": "KeyValue",
      "container": false,
      "provides_row": false,
      "props": {
        "items": {
          "ty": "List<{ label: String, value: String }>",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
    },
    "LogView": {
      "kind": "LogView",
      "container": false,
      "provides_row": true,
      "props": {
        "follow": {
          "ty": "Bool",
          "required": false,
          "default": true,
          "writes": false
        },
        "height": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        },
        "level": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "rows": {
          "ty": "List<Row>",
          "required": true,
          "default": null,
          "writes": false
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        },
        "time": {
          "ty": "Timestamp",
          "required": false,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": true
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "max": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false
        },
        "min": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false
        },
        "step": {
          "ty": "Float",
          "required": false,
          "default": null,
          "writes": false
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
      }
    },
    "Panel": {
      "kind": "Panel",
      "container": true,
      "provides_row": false,
      "props": {
        "padding": {
          "ty": "Int",
          "required": false,
          "default": 16,
          "writes": false
        },
        "title": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
    },
    "ProgressBar": {
      "kind": "ProgressBar",
      "container": false,
      "provides_row": false,
      "props": {
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "max": {
          "ty": "Float",
          "required": false,
          "default": 100.0,
          "writes": false
        },
        "value": {
          "ty": "Float",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": false
        },
        "bind": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": true
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "options": {
          "ty": "List<String>",
          "required": true,
          "default": null,
          "writes": false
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
          "writes": false
        }
      },
      "triggers": {}
    },
    "StatusBanner": {
      "kind": "StatusBanner",
      "container": false,
      "provides_row": false,
      "props": {
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
    },
    "Tab": {
      "kind": "Tab",
      "container": true,
      "provides_row": false,
      "props": {
        "key": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "title": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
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
          "writes": true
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
      }
    },
    "Text": {
      "kind": "Text",
      "container": false,
      "provides_row": false,
      "props": {
        "muted": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
        },
        "size": {
          "ty": "Size",
          "required": false,
          "default": null,
          "writes": false
        },
        "text": {
          "ty": "String",
          "required": true,
          "default": null,
          "writes": false
        }
      },
      "triggers": {}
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
          "writes": false
        },
        "autofocus": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
        },
        "bind": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": true
        },
        "hint": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "max_length": {
          "ty": "Int",
          "required": false,
          "default": null,
          "writes": false
        },
        "pattern": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "placeholder": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
        },
        "readonly": {
          "ty": "Bool",
          "required": false,
          "default": false,
          "writes": false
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
          "writes": false
        },
        "bind": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": true
        },
        "keep_value": {
          "ty": "Bool",
          "required": false,
          "default": null,
          "writes": false
        },
        "label": {
          "ty": "String",
          "required": false,
          "default": null,
          "writes": false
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
      }
    }
  }
};
