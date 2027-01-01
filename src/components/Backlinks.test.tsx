import { render, screen, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { BacklinkReport } from "~/lib/backlinks";
import { isMacPlatform } from "~/lib/shortcuts";
import { resetBacklinkState } from "~/state/backlinks";
import { activeDocumentId, findDocument, openDocument, resetDocumentState } from "~/state/document";
import { resetEditorApiState } from "~/state/editor-api";
import { resetLinkState, useLinkCatalog, type LinkCatalogEntry } from "~/state/links";
import { peekSplitLayout, resetWorkspaceState } from "~/state/workspace";
import Backlinks from "./Backlinks";

const DOCUMENTS = [
  { id: "target", title: "Project C", text: "# Project C\n\nThe hub." },
  { id: "alpha1", title: "Alpha", text: "# Alpha\n\nSee [Project C](Project%20C.md) first." },
  {
    id: "beta01",
    title: "Beta",
    text: "# Beta\n\nRead [it](Project%20C.md) and [again](Project%20C.md).\n\nProject C is next.",
  },
  { id: "gamma1", title: "Gamma", text: "# Gamma\n\nNothing here." },
];

const FILES: Record<string, string> = {
  target: "Project C.md",
  alpha1: "Alpha.md",
  beta01: "Beta.md",
  gamma1: "Gamma.md",
};

const noFrame = () => {};

beforeEach(() => {
  flush(() => resetDocumentState(DOCUMENTS));
  const entries = new Map<string, LinkCatalogEntry>(
    Object.entries(FILES).map(([id, file]) => [id, { id, file, title: id, created: 1 }]),
  );
  useLinkCatalog({ entry: (id) => entries.get(id), entries: () => entries.values() });
});

afterEach(() => {
  resetBacklinkState();
  resetLinkState();
  resetEditorApiState();
  resetWorkspaceState();
  resetDocumentState();
});

async function linkedFrom() {
  return screen.findByRole("list", { name: "Linked from" });
}

describe("Backlinks", () => {
  it("lists the documents that link here with a count and snippet", async () => {
    render(() => <Backlinks frame={noFrame} />);
    const list = await linkedFrom();
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    const alpha = within(list).getByRole("button", { name: "Alpha" });
    expect(alpha).toHaveAccessibleDescription("See Project C first.");
    const beta = within(list).getByRole("button", { name: "Beta" });
    expect(beta).toHaveAccessibleDescription("Read it and again.");
    expect(within(beta).getByLabelText("2 links")).toHaveTextContent("2");
    const toggle = screen.getByRole("button", { name: "Linked from" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Linked from(2)");
  });

  it("shows an empty state when nothing links here", async () => {
    flush(() => openDocument("gamma1"));
    render(() => <Backlinks frame={noFrame} />);
    expect(await screen.findByText("No other documents link here yet.")).toBeInTheDocument();
  });

  it("collapses the section", async () => {
    const user = userEvent.setup();
    render(() => <Backlinks frame={noFrame} />);
    await linkedFrom();
    const toggle = screen.getByRole("button", { name: "Linked from" });
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Linked from" })).toBeNull();
  });

  it("opens the linking document on click", async () => {
    const user = userEvent.setup();
    render(() => <Backlinks frame={noFrame} />);
    const list = await linkedFrom();
    await user.click(within(list).getByRole("button", { name: "Alpha" }));
    flush();
    expect(activeDocumentId()).toBe("alpha1");
    expect(peekSplitLayout()).toBeNull();
  });

  it("opens the linking document beside this one on a split click", async () => {
    const user = userEvent.setup();
    render(() => <Backlinks frame={noFrame} />);
    const list = await linkedFrom();
    const modifier = isMacPlatform() ? "Meta" : "Control";
    await user.keyboard(`{${modifier}>}`);
    await user.click(within(list).getByRole("button", { name: "Beta" }));
    await user.keyboard(`{/${modifier}}`);
    flush();
    expect(activeDocumentId()).toBe("beta01");
    expect(peekSplitLayout()?.other).toBe("target");
  });

  it("keeps unlinked mentions collapsed until asked and links one on request", async () => {
    const user = userEvent.setup();
    render(() => <Backlinks frame={noFrame} />);
    await linkedFrom();
    const toggle = screen.getByRole("button", { name: "Unlinked mentions" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveTextContent("Unlinked mentions(1)");
    expect(screen.queryByRole("list", { name: "Unlinked mentions" })).toBeNull();
    await user.click(toggle);
    const mentions = screen.getByRole("list", { name: "Unlinked mentions" });
    expect(within(mentions).getByRole("button", { name: "Beta" })).toHaveAccessibleDescription(
      "Project C is next.",
    );
    await user.click(within(mentions).getByRole("button", { name: "Link mention in Beta" }));
    flush();
    expect(findDocument("beta01")?.text).toContain("[Project C](Project%20C.md) is next.");
    expect(await screen.findByText("No unlinked mentions.")).toBeInTheDocument();
  });

  it("renders a supplied report only for the active document", () => {
    const report: BacklinkReport = { target: "alpha1", links: [], mentions: [] };
    render(() => <Backlinks report={() => report} frame={noFrame} />);
    expect(screen.queryByText("No other documents link here yet.")).toBeNull();
    flush(() => openDocument("alpha1"));
    expect(screen.getByText("No other documents link here yet.")).toBeInTheDocument();
  });
});
