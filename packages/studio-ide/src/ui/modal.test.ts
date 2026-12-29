import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import Modal from "./Modal.svelte";
import UnsavedDialog from "./UnsavedDialog.svelte";

afterEach(cleanup);

describe("Modal and UnsavedDialog UX semantics", () => {
  it("renders a header dismiss button, closes on click/backdrop/Escape, and skips it for initial focus", async () => {
    const onClose = vi.fn();
    const children = createRawSnippet(() => ({
      render: () => `<div class="actions"><button type="button" id="body-action">Continue</button></div>`,
    }));

    const { container } = render(Modal, { title: "Edit settings", onClose, children });
    const dialog = screen.getByRole("dialog", { name: "Edit settings" });
    const dismiss = screen.getByRole("button", { name: "Dismiss dialog" });
    const bodyAction = container.querySelector<HTMLButtonElement>("#body-action")!;

    expect(dialog.contains(dismiss)).toBe(true);
    expect(document.activeElement).toBe(bodyAction);

    await fireEvent.click(dismiss);
    expect(onClose).toHaveBeenCalledTimes(1);

    await fireEvent.click(container.querySelector(".modal-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);

    await fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("styles the destructive choice in UnsavedDialog as danger-subtle and focuses Save", () => {
    const onChoose = vi.fn();
    render(UnsavedDialog, { fileName: "station.gembarq", action: "close Studio", onChoose });

    const dialog = screen.getByRole("alertdialog", { name: "Save changes to station.gembarq?" });
    expect(dialog.getAttribute("aria-describedby")).toBe("unsaved-text");
    expect(screen.getByRole("button", { name: "Dismiss dialog" })).toBeTruthy();

    const discard = screen.getByRole("button", { name: "Discard changes" });
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(discard.classList.contains("danger-subtle")).toBe(true);
    expect(document.activeElement).toBe(save);
  });
});
