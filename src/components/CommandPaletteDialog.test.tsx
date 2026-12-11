import { render, screen, waitFor, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { TEST_DOCUMENTS } from "~/test-documents";
import { registerCommands, resetCommandState } from "~/state/commands";
import { activeDocumentId, resetDocumentState } from "~/state/document";
import { resetNavigationState } from "~/state/navigation";
import { openPalette, paletteOpen, resetPaletteState } from "~/state/palette";
import { resetHeadingIndexState } from "~/state/palette-actions";
import { resetUiState } from "~/state/ui";
import { resetWorkspaceState, splitLayout } from "~/state/workspace";
import CommandPaletteDialog from "./CommandPaletteDialog";

function Palette() {
  return (
    <Show when={paletteOpen()}>
      <CommandPaletteDialog />
    </Show>
  );
}

beforeEach(() => {
  resetDocumentState(TEST_DOCUMENTS);
  flush();
});

afterEach(() => {
  resetPaletteState();
  resetHeadingIndexState();
  resetCommandState();
  resetNavigationState();
  resetUiState();
  resetWorkspaceState();
  resetDocumentState();
  window.history.replaceState(null, "", "/");
});

async function openWith(seed = "") {
  const user = userEvent.setup();
  const result = render(() => (
    <>
      <button type="button">Before</button>
      <Palette />
    </>
  ));
  screen.getByRole("button", { name: "Before" }).focus();
  flush(() => openPalette(seed));
  const dialog = await screen.findByRole("dialog", { name: "Command palette" });
  const input = within(dialog).getByRole("combobox");
  await waitFor(() => expect(input).toHaveFocus());
  return { user, dialog, input, result };
}

const optionNames = () =>
  screen.queryAllByRole("option").map((option) => option.textContent?.replace(/\s+/g, " ").trim());

describe("CommandPaletteDialog", () => {
  it("opens as a modal combobox over a listbox of recent documents", async () => {
    const { dialog, input } = await openWith();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const listbox = screen.getByRole("listbox");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(within(listbox).getByRole("group", { name: "Documents" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(TEST_DOCUMENTS.length);
    const first = screen.getAllByRole("option")[0];
    expect(input).toHaveAttribute("aria-activedescendant", first.id);
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("filters fuzzily and highlights matched characters", async () => {
    const { user, input } = await openWith();
    await user.type(input, "rdlst");
    const option = screen.getAllByRole("option")[0];
    expect(option).toHaveTextContent("Reading list");
    expect(Array.from(option.querySelectorAll("mark"), (mark) => mark.textContent).join("")).toBe(
      "Rdlst",
    );
  });

  it("moves through results with the arrow keys and wraps", async () => {
    const { user, input } = await openWith();
    const options = screen.getAllByRole("option");
    await user.keyboard("{ArrowDown}");
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(input).toHaveAttribute("aria-activedescendant", options[options.length - 1].id);
  });

  it("opens the chosen document with Enter and closes", async () => {
    const { user, input } = await openWith();
    await user.type(input, "project ideas");
    await user.keyboard("{Enter}");
    expect(activeDocumentId()).toBe("ideas0");
    expect(paletteOpen()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a document in split view with Mod-Enter", async () => {
    const { user, input } = await openWith();
    await user.type(input, "reading");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(activeDocumentId()).toBe("readng");
    expect(splitLayout()).toEqual({ other: "welcom", side: "right" });
  });

  it("opens a result on click", async () => {
    const { user } = await openWith();
    await user.click(screen.getByRole("option", { name: /Weekly sync/ }));
    expect(activeDocumentId()).toBe("weekly");
  });

  it("closes on Escape and hands focus back", async () => {
    const { user } = await openWith();
    await user.keyboard("{Escape}");
    expect(paletteOpen()).toBe(false);
    expect(screen.getByRole("button", { name: "Before" })).toHaveFocus();
  });

  it("closes when the scrim is clicked", async () => {
    const { user, dialog } = await openWith();
    await user.click(dialog.parentElement!);
    expect(paletteOpen()).toBe(false);
  });

  it("keeps Tab inside the dialog", async () => {
    const { user, input } = await openWith();
    await user.tab();
    expect(input).toHaveFocus();
    await user.tab({ shift: true });
    expect(input).toHaveFocus();
  });

  it("lists only commands after >, with their shortcuts, and runs one with Enter", async () => {
    const run = vi.fn();
    registerCommands(() => [
      { id: "toggle-focus", label: "Toggle focus mode", group: "View", keys: "Mod-Shift-f", run },
      { id: "other", label: "Other thing", group: "View", run: vi.fn() },
    ]);
    const { user } = await openWith(">");
    expect(screen.queryByRole("group", { name: "Documents" })).toBeNull();
    expect(screen.getByRole("group", { name: "Commands" })).toBeInTheDocument();
    await user.keyboard("focus");
    const option = screen.getAllByRole("option")[0];
    expect(option).toHaveTextContent("Toggle focus mode");
    expect(within(option).getByText("Ctrl+Shift+F")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(run).toHaveBeenCalledTimes(1);
    expect(paletteOpen()).toBe(false);
    expect(screen.getByRole("button", { name: "Before" })).toHaveFocus();
  });

  it("lists headings across documents after # and jumps through the URL fragment", async () => {
    const { user, input } = await openWith("#");
    expect(screen.getByRole("group", { name: "Headings" })).toBeInTheDocument();
    await user.type(input, "action");
    expect(optionNames()[0]).toContain("Action items");
    expect(optionNames()[0]).toContain("Weekly sync — product");
    await user.keyboard("{Enter}");
    expect(window.location.hash).toBe("#/d/weekly-sync-product-weekly/action-items");
  });

  it("mixes documents, headings, and commands for a plain query", async () => {
    registerCommands(() => [{ id: "later", label: "Read later", group: "Test", run: vi.fn() }]);
    const { user, input } = await openWith();
    await user.type(input, "read");
    expect(screen.getByRole("group", { name: "Documents" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Headings" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Commands" })).toBeInTheDocument();
  });

  it("says when nothing matches", async () => {
    const { user, input } = await openWith();
    await user.type(input, "zzzzqqq");
    expect(screen.getByText("No results")).toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-activedescendant");
    await user.keyboard("{Enter}");
    expect(paletteOpen()).toBe(true);
  });

  it("closes without stealing focus back when focus moves elsewhere", async () => {
    const { user } = await openWith();
    const before = screen.getByRole("button", { name: "Before" });
    await user.click(before);
    expect(paletteOpen()).toBe(false);
    expect(before).toHaveFocus();
  });
});
