import { render, screen, within } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { resetCursorState, setCursor } from "~/state/cursor";
import { registerEditorApi, resetEditorApiState } from "~/state/editor-api";
import { resetLayoutState, setLayoutMode, type LayoutMode } from "~/state/layout";
import { resetStatsState, setOutline } from "~/state/stats";
import { resetViewportState, setViewportLine } from "~/state/viewport";
import Outline from "./Outline";

const ONE_TWO = [
  { level: 1, text: "One", line: 1 },
  { level: 2, text: "Two", line: 5 },
];

afterEach(() => {
  resetStatsState();
  resetCursorState();
  resetEditorApiState();
  resetLayoutState();
  resetViewportState();
});

function registerApis() {
  const editor = {
    scrollToLine: vi.fn(),
    focus: vi.fn(),
    getText: () => "",
    flush: vi.fn(),
    runCommand: vi.fn(),
    applyEdits: vi.fn(),
  };
  flush(() => registerEditorApi(editor));
  return { editor };
}

describe("Outline", () => {
  it("shows a hint when there are no headings", () => {
    render(() => <Outline />);
    expect(screen.getByRole("navigation", { name: "Outline" })).toBeInTheDocument();
    expect(screen.getByText(/Headings will appear here/)).toBeInTheDocument();
  });

  it("holds only the heading list; the document status lives elsewhere", () => {
    flush(() => setOutline([{ level: 1, text: "One", line: 1 }]));
    render(() => <Outline />);
    const rail = screen.getByRole("complementary", { name: "Contents" });
    const list = screen.getByRole("navigation", { name: "Outline" });
    expect(rail).toContainElement(list);
    expect(screen.queryByTestId("document-status")).toBeNull();
    expect(screen.queryByText(/min read/)).toBeNull();
  });

  it("edges the rail with a scroll divider", () => {
    flush(() => setOutline(ONE_TWO));
    render(() => <Outline />);
    const rail = screen.getByRole("complementary", { name: "Contents" });
    expect(rail).toContainElement(screen.getByTestId("scroll-rail"));
  });

  it("hangs a leading section number in its own column and keeps the full name", () => {
    flush(() =>
      setOutline([
        { level: 2, text: "9. Disposals: some lines repeat", line: 1 },
        { level: 2, text: "10. Units", line: 3 },
        { level: 2, text: "Notes", line: 5 },
      ]),
    );
    render(() => <Outline />);
    const nine = screen.getByRole("button", { name: "9. Disposals: some lines repeat" });
    expect(nine.querySelector(".outline-entry-number")).toHaveTextContent("9.");
    expect(nine.querySelector(".outline-entry-text")?.textContent).toBe(
      "Disposals: some lines repeat",
    );
    expect(nine).toHaveAttribute("title", "9. Disposals: some lines repeat");
    const notes = screen.getByRole("button", { name: "Notes" });
    expect(notes.querySelector(".outline-entry-number")).toBeNull();
    expect(screen.getByRole("list").style.getPropertyValue("--outline-number-width")).toBe("3ch");
  });

  it("opens a gap where the outline returns to a shallower section", () => {
    flush(() =>
      setOutline([
        { level: 2, text: "A", line: 1 },
        { level: 3, text: "A.1", line: 3 },
        { level: 2, text: "B", line: 5 },
      ]),
    );
    render(() => <Outline />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.hasAttribute("data-section-start"))).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("lists headings with indentation by level", () => {
    flush(() =>
      setOutline([
        { level: 1, text: "One", line: 1 },
        { level: 2, text: "Two", line: 3 },
        { level: 3, text: "Three", line: 5 },
      ]),
    );
    render(() => <Outline />);
    const buttons = within(screen.getByRole("navigation", { name: "Outline" })).getAllByRole(
      "button",
    );
    expect(buttons.map((b) => b.textContent)).toEqual(["One", "Two", "Three"]);
    expect(buttons[0].style.getPropertyValue("--outline-depth")).toBe("0");
    expect(buttons[1].style.getPropertyValue("--outline-depth")).toBe("1");
    expect(buttons[2].style.getPropertyValue("--outline-depth")).toBe("2");
  });

  it("highlights the heading at or before the cursor", () => {
    flush(() => setOutline(ONE_TWO));
    render(() => <Outline />);
    flush(() => setCursor({ line: 3, column: 1 }));
    expect(screen.getByRole("button", { name: "One" })).toHaveAttribute("aria-current", "location");
    flush(() => setCursor({ line: 6, column: 1 }));
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("button", { name: "One" })).not.toHaveAttribute("aria-current");
  });

  it("follows the scroll position when the viewport reports a line", () => {
    flush(() => setOutline(ONE_TWO));
    render(() => <Outline />);
    flush(() => setCursor({ line: 1, column: 1 }));
    flush(() => setViewportLine(5));
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("button", { name: "One" })).not.toHaveAttribute("aria-current");
    flush(() => setViewportLine(2));
    expect(screen.getByRole("button", { name: "One" })).toHaveAttribute("aria-current", "location");
  });

  it("returns the list to its very top when the first heading becomes active", () => {
    flush(() => setOutline(ONE_TWO));
    render(() => <Outline />);
    flush(() => setCursor({ line: 6, column: 1 }));
    const list = screen.getByRole("navigation", { name: "Outline" });
    list.scrollTop = 200;
    flush(() => setCursor({ line: 1, column: 1 }));
    expect(list.scrollTop).toBe(0);
  });

  it("falls back to the cursor while the viewport is unknown", () => {
    flush(() => setOutline(ONE_TWO));
    render(() => <Outline />);
    flush(() => setCursor({ line: 6, column: 1 }));
    flush(() => setViewportLine(0));
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute("aria-current", "location");
  });

  it.each<LayoutMode>(["editor", "preview"])(
    "scrolls and focuses the editor in the %s view",
    async (mode) => {
      const user = userEvent.setup();
      flush(() => {
        setOutline(ONE_TWO);
        setLayoutMode(mode);
      });
      const { editor } = registerApis();
      render(() => <Outline />);
      await user.click(screen.getByRole("button", { name: "Two" }));
      expect(editor.scrollToLine).toHaveBeenCalledWith(5);
      expect(editor.focus).toHaveBeenCalled();
    },
  );

  it("scrolls the read-only preview without focusing it", async () => {
    const user = userEvent.setup();
    flush(() => {
      setOutline(ONE_TWO);
      setLayoutMode("reader");
    });
    const { editor } = registerApis();
    render(() => <Outline />);
    await user.click(screen.getByRole("button", { name: "Two" }));
    expect(editor.scrollToLine).toHaveBeenCalledWith(5);
    expect(editor.focus).not.toHaveBeenCalled();
  });

  it("marks the clicked heading as current before the view reports its position", async () => {
    const user = userEvent.setup();
    flush(() => setOutline(ONE_TWO));
    registerApis();
    render(() => <Outline />);
    flush(() => setViewportLine(1));
    await user.click(screen.getByRole("button", { name: "Two" }));
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute("aria-current", "location");
    flush(() => setViewportLine(4));
    expect(screen.getByRole("button", { name: "Two" })).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("button", { name: "One" })).not.toHaveAttribute("aria-current");
  });

  it("follows the view again once the reader scrolls away from the clicked heading", async () => {
    const user = userEvent.setup();
    flush(() => setOutline(ONE_TWO));
    registerApis();
    render(() => <Outline />);
    await user.click(screen.getByRole("button", { name: "Two" }));
    flush(() => setViewportLine(4));
    flush(() => setViewportLine(2));
    expect(screen.getByRole("button", { name: "One" })).toHaveAttribute("aria-current", "location");
  });

  it("labels empty headings", () => {
    flush(() => setOutline([{ level: 1, text: "", line: 1 }]));
    render(() => <Outline />);
    expect(screen.getByRole("button", { name: "Untitled heading" })).toBeInTheDocument();
  });

  it("shows the Linked from section beneath the outline", () => {
    render(() => <Outline />);
    const aside = screen.getByRole("complementary", { name: "Contents" });
    expect(within(aside).getByRole("button", { name: "Linked from" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
