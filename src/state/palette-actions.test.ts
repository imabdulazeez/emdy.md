import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { MOBILE_MEDIA_QUERY } from "~/lib/media";
import { activeDocumentId, resetDocumentState } from "./document";
import { openSettings, resetNavigationState, view } from "./navigation";
import {
  documentHeadings,
  headingParseCount,
  openPaletteDocument,
  openPaletteHeading,
  resetHeadingIndexState,
  warmHeadingIndex,
} from "./palette-actions";
import { editorFocusRequested, resetUiState } from "./ui";
import { resetWorkspaceState, splitLayout } from "./workspace";

function stubMobile() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: query === MOBILE_MEDIA_QUERY })),
  );
}

beforeEach(() => {
  resetDocumentState([
    { id: "aaaaaa", title: "Alpha", text: "# Alpha\n\n## First steps\n" },
    { id: "bbbbbb", title: "Beta", text: "# Beta\n\n## Later\n" },
    { id: "cccccc", title: "Gamma", text: "no headings here" },
  ]);
  flush();
});

afterEach(() => {
  resetHeadingIndexState();
  resetNavigationState();
  resetUiState();
  resetWorkspaceState();
  resetDocumentState();
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("heading index", () => {
  it("memoizes headings per document text", () => {
    const first = documentHeadings({ id: "aaaaaa", text: "# Alpha\n\n## First steps\n" });
    expect(first.map((heading) => heading.slug)).toEqual(["alpha", "first-steps"]);
    const parses = headingParseCount();
    expect(documentHeadings({ id: "aaaaaa", text: "# Alpha\n\n## First steps\n" })).toBe(first);
    expect(headingParseCount()).toBe(parses);
    documentHeadings({ id: "aaaaaa", text: "# Alpha 2" });
    expect(headingParseCount()).toBe(parses + 1);
  });

  it("warms the index in idle slices and can be cancelled", () => {
    let clock = 0;
    const queue: (() => void)[] = [];
    const scheduler = {
      idle: (fn: () => void) => {
        queue.push(fn);
        return () => {
          queue.length = 0;
        };
      },
      now: () => (clock += 10),
    };
    warmHeadingIndex(scheduler);
    expect(headingParseCount()).toBe(0);
    queue.shift()!();
    expect(headingParseCount()).toBe(1);
    expect(queue).toHaveLength(1);
    queue.shift()!();
    expect(headingParseCount()).toBe(2);
    queue.shift()?.();
    expect(headingParseCount()).toBe(2);

    resetHeadingIndexState();
    const cancel = warmHeadingIndex(scheduler);
    cancel();
    expect(queue).toHaveLength(0);
    expect(headingParseCount()).toBe(0);
  });
});

describe("openPaletteDocument", () => {
  it("opens a document, leaves settings, and asks the pane for focus", () => {
    openSettings();
    flush();
    expect(openPaletteDocument("bbbbbb")).toBe(true);
    flush();
    expect(activeDocumentId()).toBe("bbbbbb");
    expect(view()).toBe("document");
    expect(editorFocusRequested()).toBe(true);
    expect(openPaletteDocument("nope")).toBe(false);
  });

  it("opens a document beside the active one in split view", () => {
    expect(openPaletteDocument("bbbbbb", true)).toBe(true);
    flush();
    expect(activeDocumentId()).toBe("bbbbbb");
    expect(splitLayout()).toEqual({ other: "aaaaaa", side: "right" });
  });

  it("opens a document without a split on narrow screens", () => {
    stubMobile();
    expect(openPaletteDocument("bbbbbb", true)).toBe(true);
    flush();
    expect(activeDocumentId()).toBe("bbbbbb");
    expect(splitLayout()).toBeNull();
  });
});

describe("openPaletteHeading", () => {
  const fakeWindow = (hash = "") => {
    const win = {
      location: { pathname: "/", search: "", hash },
      history: { pushState: vi.fn(), replaceState: vi.fn() },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    return win as unknown as Window & { location: { hash: string } };
  };

  it("navigates through the URL fragment to the heading", () => {
    const win = fakeWindow();
    expect(openPaletteHeading("bbbbbb", "later", false, win)).toBe(true);
    expect(win.location.hash).toBe("#/d/beta-bbbbbb/later");
    expect(openPaletteHeading("nope", "later", false, win)).toBe(false);
  });

  it("resyncs when the fragment already names the heading", () => {
    const win = fakeWindow("#/d/beta-bbbbbb/later");
    expect(openPaletteHeading("bbbbbb", "later", false, win)).toBe(true);
    flush();
    expect(activeDocumentId()).toBe("bbbbbb");
  });

  it("opens the heading's document in split view first", () => {
    const win = fakeWindow();
    openPaletteHeading("bbbbbb", "later", true, win);
    flush();
    expect(splitLayout()).toEqual({ other: "aaaaaa", side: "right" });
    expect(activeDocumentId()).toBe("bbbbbb");
  });

  it("navigates to the heading without a split on narrow screens", () => {
    stubMobile();
    const win = fakeWindow();
    expect(openPaletteHeading("bbbbbb", "later", true, win)).toBe(true);
    flush();
    expect(win.location.hash).toBe("#/d/beta-bbbbbb/later");
    expect(splitLayout()).toBeNull();
  });
});
