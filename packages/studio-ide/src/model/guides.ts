/**
 * Step-by-step guides (A-34). Each step says what to do, may offer a button that does it or
 * takes the author there, and may tick itself off when the app shows the step is done. Authors
 * can also tick a step by hand. Pure data and checks; `ui/GuidePanel.svelte` shows them.
 */
import { texts } from "../i18n/index.js";
import type { ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { eachWidget } from "./catalog.js";
import { openTexts } from "./languages.js";
import { endpointsOf, unmockedEndpoints } from "./publish-check.js";

/** Things a step's button can do; Studio carries them out. */
export type GuideAction =
  | "new-project"
  | "add-screen"
  | "show-layout"
  | "show-events"
  | "show-preview"
  | "show-code"
  | "save"
  | "publish"
  | "signing"
  | "shortcuts"
  | "pattern"
  | "log-files"
  | "languages"
  | `example:${string}`;

/** What the checks can see. */
export interface GuideContext {
  readonly view: ViewModel | null;
  /** A document is open. */
  readonly hasDoc: boolean;
  /** The document has a file on disk and no unsaved changes. */
  readonly saved: boolean;
  readonly errors: number;
  /** Panes opened since the guide started. */
  readonly visited: ReadonlySet<string>;
  /** Text of the app's mocks file, or `null`. */
  readonly mocks: string | null;
  /** Number of signing keys in the key folder. */
  readonly keys: number;
  /** A trust file was written in this session. */
  readonly trustSaved: boolean;
  /** A package was published in this session. */
  readonly published: boolean;
  /** An event of the app ran in Preview since the last edit (A-53). */
  readonly ran?: boolean;
}

export interface GuideStep {
  readonly id: string;
  readonly title: string;
  /** Paragraphs of plain text. */
  readonly body: readonly string[];
  readonly action?: { readonly label: string; readonly run: GuideAction };
  /** Ticks the step off by itself. Steps without one are ticked by hand. */
  readonly done?: (ctx: GuideContext) => boolean;
  /**
   * Where to click, as CSS selectors: Studio puts a ring around the first one on screen (A-53).
   * List what comes last in the step first, so the ring moves on as the author does.
   */
  readonly point?: readonly string[];
}

export interface Guide {
  readonly id: string;
  readonly title: string;
  readonly blurb: string;
  /** For a first try (A-53): only the step's text and its ring, no ticking by hand. */
  readonly easy?: boolean;
  /** Shown when every step is done, with the guide to go on with. */
  readonly after?: { readonly text: string; readonly next: string };
  readonly steps: readonly GuideStep[];
}

function countWidgets(ws: readonly WidgetView[]): number {
  return ws.reduce((n, w) => n + 1 + countWidgets(w.children), 0);
}

const widgets = (v: ViewModel | null): number => (v ? v.stations.reduce((n, s) => n + countWidgets(s.widgets), 0) : 0);
const events = (v: ViewModel | null): number => (v ? v.events.length + v.stations.reduce((n, s) => n + s.events.length, 0) : 0);
const hasBehavior = (v: ViewModel | null, kind: string): boolean =>
  !!v && (v.behaviors.some((b) => b.kind === kind) || v.stations.some((s) => s.behaviors.some((b) => b.kind === kind)));

const LAYOUT_TAB = '[data-tour="tab-layout"]';
const buttons = (v: ViewModel | null): WidgetView[] => (v ? v.stations.flatMap((s) => eachWidget(s.widgets).filter((w) => w.kind === "Button")) : []);

export const GUIDES: readonly Guide[] = texts(["title", "blurb", "body", "label", "text"], [
  {
    id: "first_app",
    title: "Make your first app",
    blurb: "A button that says hello, in five small steps",
    easy: true,
    after: { text: "You made an app! It has a screen, a button and something that happens.", next: "first_station" },
    steps: [
      {
        id: "button",
        title: "Put a button on the screen",
        body: ["Click Button, where the blue ring is."],
        point: ['[data-tour="piece-Button"]', LAYOUT_TAB],
        done: (c) => buttons(c.view).length > 0,
      },
      {
        id: "words",
        title: "Give it your own words",
        body: ["Click the word Button in the small bar. Type something else, such as Say hello, and press Enter."],
        point: ['[data-tour="quick-words"]', '.frame [data-widget-kind="Button"] button', LAYOUT_TAB],
        done: (c) => buttons(c.view).some((w) => w.props.some((p) => p.name === "text" && p.exprSrc !== '"Button"')),
      },
      {
        id: "happens",
        title: "Say what happens",
        body: ["Click When pressed…, then pick Show a message. Type your message and press Enter."],
        point: [
          ".step-panel .fill-form input",
          '.step-panel [role="option"][title^="toast.info"]',
          ".event.selected .add",
          '[data-tour="quick-event"]',
          '.frame [data-widget-kind="Button"] button',
          LAYOUT_TAB,
        ],
        done: (c) => !!c.view && [...c.view.events, ...c.view.stations.flatMap((s) => s.events)].some((e) => e.body.length > 0),
      },
      {
        id: "try",
        title: "Try it",
        body: ["Press Play ▶ at the top right, or F5. Your app opens in its own window, just like on the factory floor. Now press your button there."],
        point: ['[data-tour="play"]'],
        done: (c) => c.ran === true,
      },
      {
        id: "keep",
        title: "Keep it",
        body: ["Click Save and choose where to put your app."],
        point: ['[data-tour="save"]'],
        done: (c) => c.saved,
      },
    ],
  },
  {
    id: "first_station",
    title: "Build your first station",
    blurb: "From an empty project to a screen that reacts, in six steps",
    steps: [
      {
        id: "project",
        title: "Start a project",
        body: [
          "A project is a folder with your app's source, its mock data and the files Git needs. Pick a name and where to put it.",
          "Already have an app open? This step is done.",
        ],
        action: { label: "New project…", run: "new-project" },
        done: (c) => c.hasDoc,
      },
      {
        id: "screen",
        title: "Add a working screen",
        body: [
          "A station is one screen the operator sees. Templates give you a complete one: sign-in, scan and confirm, or a list with details.",
        ],
        action: { label: "Add a screen…", run: "add-screen" },
        done: (c) => (c.view?.stations.length ?? 0) >= 2,
      },
      {
        id: "widgets",
        title: "Arrange the widgets",
        body: [
          "In Layout, open the Widgets tab at the top of the left column, then click a widget to add it after the selection or drag it onto the screen. Pick a widget to change its settings in the Inspector, which opens on the right; the “?” next to each setting explains it.",
        ],
        action: { label: "Open Layout", run: "show-layout" },
        done: (c) => widgets(c.view) >= 4,
      },
      {
        id: "events",
        title: "Make something happen",
        body: [
          "In Events, each card reads like a sentence: when this happens (left), do these things (right). Click + Event and pick what starts it, such as a button press. Then pick what to do: set a value, show a message, or go to another screen. Fill in the blanks; Studio suggests the names your app has.",
        ],
        action: { label: "Open Events", run: "show-events" },
        done: (c) => events(c.view) >= 1,
      },
      {
        id: "preview",
        title: "Try it",
        body: [
          "Press Play ▶ at the top right, or F5. The app opens in its own window and runs the way a station does, against made-up servers instead of real ones. Preview has the scanner, the keys and the servers to play with. The strip below them shows the latest log line; open the Timeline there to read every line, turn on Show engine details to see each trigger and action as it runs, and click a row to jump to it.",
        ],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => c.visited.has("preview"),
      },
      {
        id: "save",
        title: "Save and commit",
        body: [
          "Save writes the source to the project folder. Commit it with Git so every change has a history (the project's README shows the commands).",
        ],
        action: { label: "Save", run: "save" },
        done: (c) => c.saved,
      },
    ],
  },
  {
    id: "mock_api",
    title: "Get data from a server",
    blurb: "Connect a server, ask it something, and try it without the real one",
    steps: [
      {
        id: "example",
        title: "Look at a working example",
        body: [
          "The MES station example declares an API, calls it when a badge is scanned, and comes with mock answers. Open it to follow along, or keep working on your own app.",
        ],
        action: { label: "Open the MES example", run: "example:mes_station_rest" },
      },
      {
        id: "declare",
        title: "Send a request from an event",
        body: [
          "In Events, press + Action and pick “Send a request to a server…”. Paste the address. If you have a real answer, paste it too: Studio reads its fields, so you can keep one of them on the screen.",
          "Another address simply becomes another server. An app can use as many as it needs.",
        ],
        action: { label: "Open Events", run: "show-events" },
        done: (c) => !!c.view && endpointsOf(c.view).length > 0,
      },
      {
        id: "call",
        title: "Say what happens next",
        body: [
          "The step has one row for when it worked and one for when it did not. Add actions to both. To change the address, the server or its sign-in, click “Ask … for …” and pick “Change the request or its server…”.",
        ],
        action: { label: "Open Events", run: "show-events" },
      },
      {
        id: "mocks",
        title: "Give every endpoint a mock answer",
        body: [
          "The answer you pasted is already what the made-up server says. In Preview, open Servers. Press the green Works next to a request to see what your app does when the server says no, is too slow or is off. Open the request to change its answer, or to add one for certain calls. Answers are saved next to the app as <app>.mocks.json, so they go into Git with the source.",
        ],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => {
          if (!c.view) return false;
          const eps = endpointsOf(c.view);
          return eps.length > 0 && unmockedEndpoints(eps, c.mocks)?.length === 0;
        },
      },
      {
        id: "run",
        title: "Run it and read the Timeline",
        body: [
          "Press Play, trigger the call (for example, scan a badge from the simulator) and watch the call's answer appear in the Timeline (Show engine details adds the request and the mock answer).",
        ],
        done: (c) => c.visited.has("preview"),
      },
    ],
  },
  {
    id: "real_server",
    title: "Try your app on a test server",
    blurb: "Send real requests to a server that is not used for work, and keep the answers",
    steps: [
      {
        id: "server",
        title: "Name the test server",
        body: [
          "Pick your server under Servers in the outline, then Test server… in the Inspector. Type the test server's address and key. They stay in your own folder on this computer and never go into the app.",
          "Use a server where no real work runs. This needs the desktop app, and the app saved in a file.",
        ],
        action: { label: "Open Layout", run: "show-layout" },
      },
      {
        id: "try",
        title: "Try one request",
        body: [
          "Pick a request in the outline and choose Try it on a test server…. Studio sends it once and shows what came back, and tells you if the app could not read the answer.",
        ],
      },
      {
        id: "live",
        title: "Run the whole app on it",
        body: [
          "In Preview, choose Live mode…. An orange LIVE mark shows while it is on. Only reads are sent at first; requests that change data stay simulated until you tick the box for them.",
        ],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => c.visited.has("preview"),
      },
      {
        id: "keep",
        title: "Keep a real answer",
        body: [
          "Open an answer in the Timeline and choose Keep as mock answer…. Replace private data first: it is saved next to the app and goes wherever the project goes.",
        ],
      },
    ],
  },
  {
    id: "app_tests",
    title: "Check that your app still works",
    blurb: "Record what an operator does once, and repeat it with one press after every change",
    steps: [
      {
        id: "example",
        title: "See the tests of an example",
        body: ["The work orders example has seven tests. In Preview, open Tests beside the app and press Run all tests. Press a test to see its steps."],
        action: { label: "Open the example", run: "example:rest_orders" },
        point: ['[data-guide="tests-tab"]'],
      },
      {
        id: "record",
        title: "Record your own",
        body: [
          "Open your app, go to Preview, then Tests, and press Record. The app starts from the beginning.",
          "Use it as an operator would. Each thing you do shows up in words. Scan a code or press a key in the Simulator below the steps.",
        ],
        action: { label: "Open Preview", run: "show-preview" },
        point: ['[data-guide="record-test"]', '[data-guide="tests-tab"]'],
        done: (c) => c.visited.has("preview"),
      },
      {
        id: "check",
        title: "Say what must be on the screen",
        body: ["Press Check something… and pick a text, such as the message after saving. Without a check, a test only fails when a step cannot be done."],
      },
      {
        id: "keep",
        title: "Name it and keep it",
        body: [
          "Press Done and say what the test shows, such as “An order can be saved”. It is kept in a file next to your app.",
          "From now on, press Run all tests after each change. Publish runs them too and tells you when one fails.",
        ],
      },
      {
        id: "docs",
        title: "Make the manual",
        body: ["File → Export docs… writes a manual for your operators, a list of what is tested, and diagrams. The words come from your labels and the Description boxes in the Inspector."],
      },
    ],
  },
  {
    id: "sign_publish",
    title: "Put your app on the PCs",
    blurb: "Put your finished app safely on the factory PCs",
    steps: [
      {
        id: "key",
        title: "Create a signing key",
        body: [
          "PCs only run packages signed by a key they trust. Studio creates the key in your user folder, never in the project, so it cannot end up in Git.",
        ],
        action: { label: "Set up signing…", run: "signing" },
        done: (c) => c.keys > 0,
      },
      {
        id: "trust",
        title: "Make the PCs trust it",
        body: [
          "Each PC that runs Gembarq Instancer needs the key's public half in its trusted_keys.toml and the key id in instancer.toml. The signing setup writes the file for you (to a USB stick or a shared folder) and gives you the lines to paste.",
        ],
        action: { label: "Set up signing…", run: "signing" },
        done: (c) => c.trustSaved,
      },
      {
        id: "check",
        title: "Clear the checklist",
        body: [
          "Publish checks the app first: no errors, a higher version than last time, tests that pass, and a mock for every endpoint. Fix what it lists; “Bump to …” raises the version for you.",
        ],
        action: { label: "Publish…", run: "publish" },
        done: (c) => c.hasDoc && c.errors === 0,
      },
      {
        id: "publish",
        title: "Publish signed",
        body: [
          "Choose the LAN share your PCs poll (or a folder), pick your key under “Sign with”, and publish. Leave the sequence number automatic: PCs refuse a package older than the one they run.",
        ],
        action: { label: "Publish…", run: "publish" },
        done: (c) => c.published,
      },
      {
        id: "station",
        title: "Check it on a PC",
        body: [
          "Gembarq Instancer picks up the package at its next poll. A signed package runs without the “UNSIGNED DEV PACKAGE” pill, and its log records its version, sequence and trust level. To check a package by hand, run gembarq-c verify with your trusted_keys.toml: it prints “DEV-SIGNED · key dev:…”.",
          "If a PC refuses the package, the signing setup lists the usual reasons and fixes.",
        ],
      },
      {
        id: "logs",
        title: "Know where the log is",
        body: ["When something goes wrong on a PC, its log says what. It is in the Windows user's own folder unless you choose another, such as D:\\Gembarq\\logs or a shared folder with the logs of every PC."],
        action: { label: "Where logs go…", run: "log-files" },
      },
      {
        id: "window",
        title: "Choose the window size",
        body: [
          "All screens above the layout shows your app on every size at once and says what does not fit. To try it out as that PC will show it, pick its size in the menu next to Play: the app opens in a window of that size.",
          "Each PC can open Gembarq Instancer at its own size. In its instancer.toml, add a line [window] with width = 1024 and height = 768 below it, or maximized = true to fill the screen. With kiosk = true at the top of the file it covers the whole screen. If operators read it from further away, zoom = 125 below [window] draws everything a quarter larger.",
        ],
      },
    ],
  },
  {
    id: "input_flow",
    title: "Lead operators through fields",
    blurb: "The next box opens when the one before is filled in",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: [
          "The guided entry example has a flow of fields: each one unlocks when the one before is done, and Backspace in an empty field goes back.",
        ],
        action: { label: "Open the example", run: "example:guided_entry" },
      },
      {
        id: "template",
        title: "Start from a template",
        body: ["“Sign in” adds a screen with a badge field, a PIN field and a button already in a flow."],
        action: { label: "Add a screen…", run: "add-screen" },
        done: (c) => hasBehavior(c.view, "InputFlow"),
      },
      {
        id: "steps",
        title: "Choose the fields and their order",
        body: [
          "Select the flow in the outline. Its steps setting lists the fields in order; fields left out stay free to edit. Give a text field a pattern (Inspector → pattern presets) and turn on auto-advance to move on as soon as it matches.",
        ],
        action: { label: "Open Layout", run: "show-layout" },
      },
      {
        id: "try",
        title: "Try it with the keyboard",
        body: ["In Preview, type into the first field and press Enter. Clear a field and press Backspace again to step back."],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => c.visited.has("preview"),
      },
    ],
  },
  {
    id: "save_units",
    title: "Save one unit after the other",
    blurb: "Lock the batch, scan serial numbers, ask with popups and export a report",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: ["The batch record example asks a server about each unit, saves it there and on the PC, and exports a report. Open Preview and scan a few serial numbers."],
        action: { label: "Open the example", run: "example:batch_record" },
      },
      {
        id: "template",
        title: "Start from a template",
        body: ["“Save units” adds a whole screen that works at once, without a server: the batch, the serial number, a list and an export."],
        action: { label: "Add a screen…", run: "add-screen" },
        done: (c) => hasBehavior(c.view, "RecordStore"),
      },
      {
        id: "lock",
        title: "Values that stay the same",
        body: [
          "Put them in “Locked values” from the Widgets. It has its own button, Lock values, which greys the fields and then says Change. If a field is still empty, the operator sees which one.",
          "In an event, “Lock the … panel” does the same, so nobody has to remember the button.",
        ],
        action: { label: "Open Layout", run: "show-layout" },
      },
      {
        id: "say",
        title: "Say what happened",
        body: ["Give the status banner a name. Events can then show a message, good news, a warning or a problem in it, with the right colour and sound."],
        action: { label: "Open Events", run: "show-events" },
      },
      {
        id: "popup",
        title: "Ask in a popup",
        body: [
          "“Let the operator choose from a list” opens a popup with one button for each choice, such as the station of this PC.",
          "For your own fields in a popup, add “Popup” from the Widgets and open it in an event. It closes with the cross, with Esc or in an event.",
        ],
      },
      {
        id: "full",
        title: "Fill the whole screen",
        body: ["Press Look in Layout and pick how the app opens on the PC: in a window, large, or in full screen without a border. F11 changes it at any time."],
        action: { label: "Open Layout", run: "show-layout" },
      },
    ],
  },
  {
    id: "log_files",
    title: "Read logs from a folder",
    blurb: "List a tester's files, look inside them and keep copies",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: ["The log files example lists a tester's logs, reads a CSV log into a table and copies ticked logs to an archive."],
        action: { label: "Open the example", run: "example:log_files" },
      },
      {
        id: "template",
        title: "Start from a template",
        body: ["“Log files” adds a screen with a file list and a viewer. You can also add a File list from the Widgets to your own screen: it brings its folder with it."],
        action: { label: "Add a screen…", run: "add-screen" },
        done: (c) => hasBehavior(c.view, "Folder"),
      },
      {
        id: "folder",
        title: "Name the folder",
        body: [
          "Your app only knows a name, such as tester_logs, because the folder can be somewhere else on each PC. Select the Folder in the outline: below its settings are the lines to put in each PC's instancer.toml.",
          "A pattern such as *.csv;*.log lists only those files, and every: 10s looks for new ones by itself.",
        ],
        action: { label: "Open Layout", run: "show-layout" },
      },
      {
        id: "other",
        title: "Fixed folder, or the operator's choice",
        body: [
          "With choose turned on, the file list gets an “Other folder…” button, for a USB stick or a colleague's share. It lasts until the app closes, and “Usual folder” goes back at once. Leave it off where the folder must stay the same. A PC can forbid it too, with choose = false.",
        ],
      },
      {
        id: "read",
        title: "Use what is in the file",
        body: [
          "A File viewer shows any text file and marks lines with the words you name. To work with the numbers, add a CSV reader: it fills a table from a CSV log and says which line does not fit.",
          "To keep a copy, save the file into a second Folder. A copy never replaces a file, and the PC must allow it with write = true.",
        ],
      },
      {
        id: "try",
        title: "Try it in Preview",
        body: ["Preview has made-up files. For your own, open Servers, then As text, and write them under \"folders\": a folder name, then file names with their text."],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => c.visited.has("preview"),
      },
    ],
  },
  {
    id: "rest",
    title: "Use a REST server",
    blurb: "List, search, add, change and delete what a server keeps",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: ["The work orders example lists, searches, adds, changes and deletes orders on a normal REST server. When you play it, the server is made up, and it keeps what you change until you stop."],
        action: { label: "Open the example", run: "example:rest_orders" },
      },
      {
        id: "server",
        title: "Connect your server",
        body: [
          "The quick way: add the action “Send a request to a server…” to an event and paste the address. Studio adds the server for you, and one more for each other address.",
          "Say whether the server asks for a key. The key itself is never in the app: each PC has its own. A key in a header, a token, and a user name with a password all work.",
        ],
        action: { label: "Open Events", run: "show-events" },
        done: (c) => (c.view?.apis.length ?? 0) > 0,
      },
      {
        id: "requests",
        title: "Add the requests",
        body: [
          "If the server has an OpenAPI file, pick the requests from it: select the server in the outline, then “From an OpenAPI file…”.",
          "Otherwise paste the address of each one, with the values after ?, and one real answer. Headers such as If-Match are under More options. Use the names the server uses.",
        ],
        done: (c) => !!c.view && endpointsOf(c.view).length > 0,
      },
      {
        id: "change",
        title: "Send only what changed",
        body: ["For a request that changes part of something, keep “Leave out empty fields” ticked under More options. The server then keeps the fields you did not send. Without it the app sends null, which many servers read as “clear it”."],
      },
      {
        id: "problems",
        title: "Say what went wrong",
        body: ["Every answer has a branch for problems. {e.message} is the server's own text, when it gives one. Status 412 means that somebody else was faster, 401 that the key is wrong. The example's scenarios show each of them."],
        action: { label: "Open Preview", run: "show-preview" },
        done: (c) => c.visited.has("preview"),
      },
    ],
  },
  {
    id: "languages",
    title: "Show the app in several languages",
    blurb: "One app, and every operator reads it in their own language",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: ["The box counting example is written in English and translated into Thai. Press the language buttons in Preview: the screen, the popup and the messages change."],
        action: { label: "Open the example", run: "example:count_boxes" },
      },
      {
        id: "add",
        title: "Add a language",
        body: ["Studio lists every text that operators can read. Write the translation next to it. {1} and {2} are the values in a text, and you can put them in another order."],
        action: { label: "Languages…", run: "languages" },
        done: (c) => (c.view?.languages?.length ?? 0) > 0,
      },
      {
        id: "finish",
        title: "Translate what is missing",
        body: ["A text without a translation is shown as it is written in the app, and Problems says how many there are. After changing a text, translate it again."],
        action: { label: "Languages…", run: "languages" },
        done: (c) => !!c.view?.languages?.length && c.view.languages.every((l) => openTexts(c.view!, l.code) === 0),
      },
      {
        id: "switch",
        title: "Let operators choose",
        body: ["Put Language buttons on the first screen. If everybody at a PC reads the same language, write language = \"th\" in its instancer.toml instead, and the app starts in it."],
        action: { label: "Open Layout", run: "show-layout" },
        done: (c) => !!c.view && c.view.stations.some((s) => eachWidget(s.widgets).some((w) => w.kind === "LanguagePicker")),
      },
      {
        id: "same",
        title: "The app itself stays the same",
        body: ["Conditions, requests, logs and tests use the texts as they are written in the app. A list keeps “Box damaged” for everybody, even when an operator picked it in Thai."],
      },
    ],
  },
  {
    id: "text_patterns",
    title: "Pull values out of a text",
    blurb: "Serial numbers, measurements and error codes from logs and reports",
    steps: [
      {
        id: "example",
        title: "See it working",
        body: ["The report reader example reads a tester's text report: it finds the serial number, the date, every measured step and the error codes."],
        action: { label: "Open the example", run: "example:report_reader" },
      },
      {
        id: "simple",
        title: "Start with the simple ones",
        body: [
          "find_between(text, \"Serial: \", \";\") gives what stands between two texts. like(local.serial, \"SN-*\") checks a value, where * is any text and ? is one letter.",
          "find_words(text, local.codes) says which words of a list are in a text. Hundreds of error codes are as quick as one.",
        ],
      },
      {
        id: "pattern",
        title: "Build a pattern",
        body: ["A pattern describes text that changes, such as SN- and six digits. Paste a line of your own log, mark a serial number and make the pattern from it. What it finds lights up at once."],
        action: { label: "Try a text pattern…", run: "pattern" },
      },
      {
        id: "use",
        title: "Use it in an event",
        body: [
          "find gives the first part that fits, find_all gives every one, and find_parts gives what each ( ) holds. When nothing fits, find gives none: add ?? \"\" for an empty text.",
          "In a condition, choose “fits the pattern” or “looks like” next to the value.",
        ],
        action: { label: "Open the Event Sheet", run: "show-events" },
      },
      {
        id: "numbers",
        title: "Turn text into numbers and times",
        body: ["to_int, to_float and to_time read a text and give none when there is no number or time in it. 12.5 and 12,5 are both fine."],
      },
    ],
  },
]);

export function guideById(id: string): Guide | undefined {
  return GUIDES.find((g) => g.id === id);
}

/** Which steps are done: ticked by hand, or shown done by the app. */
export function stepsDone(guide: Guide, ctx: GuideContext, ticked: ReadonlySet<string>): boolean[] {
  return guide.steps.map((s) => ticked.has(s.id) || (s.done?.(ctx) ?? false));
}

/** The first step not done, or the last step when all are. */
export function currentStep(done: readonly boolean[]): number {
  const i = done.indexOf(false);
  return i === -1 ? done.length - 1 : i;
}

// --- Progress (ticked steps), per guide in localStorage ---

const PROGRESS_KEY = "gembarq.studio.guide:";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadTicked(guideId: string): Set<string> {
  try {
    const raw = storage()?.getItem(PROGRESS_KEY + guideId);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveTicked(guideId: string, ticked: ReadonlySet<string>): void {
  try {
    const s = storage();
    if (!s) return;
    if (ticked.size === 0) s.removeItem(PROGRESS_KEY + guideId);
    else s.setItem(PROGRESS_KEY + guideId, JSON.stringify([...ticked]));
  } catch {
    /* storage full or blocked: progress is a convenience */
  }
}
