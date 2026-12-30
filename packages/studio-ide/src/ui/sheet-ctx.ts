import type { EditCommand, NodeRef, Span, StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import type { RanSteps } from "../model/ran.js";
import type { SendStep } from "../model/send.js";
import type { StmtSlot } from "../model/sheet.js";
import { texts } from "../i18n/index.js";
import type { MenuEntry } from "./context-menu.js";

/** What every Event Sheet row needs (one object per sheet, shared down the row tree). */
export interface SheetCtx {
  /** Visual editing is off while the text has syntax errors (D-03). */
  readonly readOnly: boolean;
  /** Path of the selected node (tree, Inspector and text view follow it). */
  readonly selected: string | null;
  readonly view: ViewModel;
  /** The text `view` was read from: its spans point into it. */
  readonly text: string;
  /** The screen of this sheet, or `null` on the app's sheet. */
  readonly station: StationView | null;
  /** Resolves when `view` shows every edit made so far (edits run one after another). */
  settled(): Promise<void>;
  /** Sends a command; resolves to an error message or `null`. */
  run(cmd: EditCommand): Promise<string | null>;
  /** Deletes a node and offers to bring it back (`what` names it: "the action"). */
  remove(node: NodeRef, what: string): Promise<void>;
  select(path: string): void;
  /** Shows a right-click menu for the row the event came to (A-67). */
  menu(e: MouseEvent, title: string, entries: readonly MenuEntry[]): void;
  /** Shows a place in the code; missing where there is no code view. */
  readonly reveal: ((span: Span) => void) | undefined;
  /** Auto-names an unnamed widget so an event action can target it; resolves to its new id. */
  readonly nameWidget?: ((w: WidgetView) => Promise<string | null>) | undefined;
  /**
   * Opens the window that describes a request (A-49, A-65), and resolves to the request to ask, or
   * `null`. `change`: the request of a step that is there already. Missing where no window can be shown.
   */
  readonly connect: ((change?: { readonly api: string; readonly endpoint: string }) => Promise<{ readonly api: string; readonly endpoint: string; readonly step?: SendStep } | null>) | undefined;
  /** What the last run of each event did in Preview, or `null` when nothing ran since the last edit (A-50). */
  readonly ran: RanSteps | null;
  /** Block whose "+ Action" list opens by itself: a new event or sub-event (A-47). */
  openIn: string | null;
  /** A step's panel is open: rows can't be dragged, so text in it can be selected. */
  editing: boolean;
  /** Statement being dragged, and where it would land. */
  drag: { readonly node: NodeRef; readonly from: StmtSlot } | null;
  dropAt: StmtSlot | null;
  /** Drops the dragged statement at `dropAt`. */
  drop(): Promise<void>;
}

/** What a step is called, for a screen reader. */
export const STEP_NAMES = texts("all", { trigger: "Trigger", condition: "Condition", action: "Action" });

/** The one line of help in each step panel (A-47). */
export const STEP_HELP = texts("all", {
  trigger: "An event waits for something to happen, then does its actions.",
  condition: "The actions run only when this is true.",
  action: "What should happen? Actions run one after another, top to bottom.",
  sub: "A smaller event inside this one: its actions run only when this is true.",
});
