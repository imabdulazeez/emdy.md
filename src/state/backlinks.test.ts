import type { StateCommand } from "@codemirror/state";
import { EditorState } from "@codemirror/state";
import { createRoot, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { TextEdit } from "~/lib/markdown/document-links";
import {
  BACKLINK_SLICE_MS,
  backlinkScanCount,
  computeBacklinks,
  documentMentions,
  documentScan,
  firstLinkTo,
  linkMention,
  openBacklink,
  resetBacklinkState,
  revealRange,
  trackBacklinks,
  type BacklinkScheduler,
} from "./backlinks";
import {
  activeDocumentId,
  findDocument,
  openDocument,
  resetDocumentState,
  updateDocumentText,
} from "./document";
import {
  registerEditorApi,
  registerLiveEditor,
  resetEditorApiState,
  type EditorApi,
} from "./editor-api";
import { resetLayoutState, setLayoutMode } from "./layout";
import { followRenamedFiles, resetLinkState, useLinkCatalog, type LinkCatalogEntry } from "./links";
import { applyOpenedFiles, resetOpenedFileState } from "./opened-files";
import { anchoredLine, resetViewportState } from "./viewport";
import { peekSplitLayout, resetWorkspaceState } from "./workspace";

const DOCUMENTS = [
  { id: "target", title: "Project C", text: "# Project C\n\nThe hub." },
  { id: "alpha1", title: "Alpha", text: "# Alpha\n\nSee [Project C](Project%20C.md#the-hub)." },
  {
    id: "beta01",
    title: "Beta",
    text: "# Beta\n\nRead [the plan][c].\n\nProject C is next.\n\n[c]: <Project C.md>",
  },
  { id: "gamma1", title: "Gamma", text: "# Gamma\n\nNothing about it, `Project C` aside." },
];

let entries: Map<string, LinkCatalogEntry>;

function useCatalog(files: Record<string, string>) {
  entries = new Map(
    Object.entries(files).map(([id, file]) => [
      id,
      { id, file, title: file.replace(/\.md$/, ""), created: 1 },
    ]),
  );
  useLinkCatalog({ entry: (id) => entries.get(id), entries: () => entries.values() });
}

function fakeEditor(text: () => string, overrides: Partial<EditorApi> = {}): EditorApi {
  return {
    scrollToLine: vi.fn(),
    focus: vi.fn(),
    getText: text,
    flush: vi.fn(),
    runCommand: vi.fn(() => true),
    applyEdits: vi.fn(),
    ...overrides,
  };
}

function manualScheduler(clock = { value: 0 }) {
  const queue: (() => void)[] = [];
  const scheduler: BacklinkScheduler = {
    idle: (fn) => {
      queue.push(fn);
      return () => {
        const index = queue.indexOf(fn);
        if (index !== -1) queue.splice(index, 1);
      };
    },
    now: () => clock.value,
  };
  const drain = () => {
    flush();
    while (queue.length > 0) queue.shift()!();
    flush();
  };
  return { scheduler, queue, drain, clock };
}

beforeEach(() => {
  flush(() => resetDocumentState(DOCUMENTS));
  useCatalog({
    target: "Project C.md",
    alpha1: "Alpha.md",
    beta01: "Beta.md",
    gamma1: "Gamma.md",
  });
});

afterEach(() => {
  resetBacklinkState();
  resetOpenedFileState();
  resetLinkState();
  resetEditorApiState();
  resetLayoutState();
  resetViewportState();
  resetWorkspaceState();
  resetDocumentState();
});

describe("computeBacklinks", () => {
  it("lists linking documents and unlinked mentions through the library's resolver", () => {
    const report = computeBacklinks({
      target: "target",
      title: "Project C",
      sources: DOCUMENTS.slice(1),
    });
    expect(report.links.map((group) => group.id)).toEqual(["alpha1", "beta01"]);
    expect(report.mentions.map((group) => group.id)).toEqual(["beta01"]);
  });

  it("follows a rename once links.ts rewrites the linking documents", () => {
    entries.set("target", { id: "target", file: "Hub.md", title: "Hub", created: 1 });
    flush(() => followRenamedFiles());
    expect(findDocument("alpha1")?.text).toContain("](Hub.md#the-hub)");
    const report = computeBacklinks({
      target: "target",
      title: "Project C",
      sources: [findDocument("alpha1")!, findDocument("beta01")!],
    });
    expect(report.links.map((group) => group.id)).toEqual(["alpha1", "beta01"]);
  });
});

describe("memoization", () => {
  it("parses a document once per text and again only after it changes", () => {
    const source = { id: "alpha1", text: DOCUMENTS[1].text };
    const first = documentScan(source);
    expect(documentScan({ ...source })).toBe(first);
    expect(backlinkScanCount()).toBe(1);
    expect(documentScan({ id: "alpha1", text: `${source.text}\n` })).not.toBe(first);
    expect(backlinkScanCount()).toBe(2);
  });

  it("skips parsing text that holds no link and no mention", () => {
    documentScan({ id: "gamma1", text: "plain words" });
    documentMentions({ id: "gamma1", text: "plain words" }, /Project C/giu);
    expect(backlinkScanCount()).toBe(0);
  });

  it("reuses mention results for the same title", () => {
    const source = { id: "beta01", text: DOCUMENTS[2].text };
    const pattern = /(?<![\p{L}\p{N}\p{M}_])Project C(?![\p{L}\p{N}\p{M}_])/giu;
    const found = documentMentions(source, pattern);
    expect(documentMentions(source, new RegExp(pattern.source, pattern.flags))).toBe(found);
  });
});

describe("trackBacklinks", () => {
  it("computes in idle slices and republishes only after a relevant change", () => {
    const { scheduler, queue, drain, clock } = manualScheduler();
    let now = 0;
    scheduler.now = () => {
      now += BACKLINK_SLICE_MS;
      return clock.value + now;
    };
    let read: () => ReturnType<ReturnType<typeof trackBacklinks>> = () => null;
    const dispose = createRoot((dispose) => {
      read = trackBacklinks(scheduler);
      return dispose;
    });
    flush();
    expect(read()).toBeNull();
    expect(queue).toHaveLength(1);
    queue.shift()!();
    expect(queue).toHaveLength(1);
    drain();
    const report = read();
    expect(report?.target).toBe("target");
    expect(report?.links.map((group) => group.id)).toEqual(["alpha1", "beta01"]);

    const scans = backlinkScanCount();
    flush(() => updateDocumentText("target", "# Project C\n\nThe hub, edited."));
    drain();
    expect(read()).toBe(report);
    expect(backlinkScanCount()).toBe(scans);

    flush(() => updateDocumentText("gamma1", "Now [linked](Project%20C.md)."));
    drain();
    expect(read()?.links.map((group) => group.id)).toEqual(["alpha1", "beta01", "gamma1"]);
    expect(backlinkScanCount()).toBe(scans + 1);
    dispose();
  });

  it("follows the active document and leaves out files from other folders", () => {
    const { scheduler, drain } = manualScheduler();
    flush(() =>
      applyOpenedFiles({
        added: [
          {
            id: "readme",
            title: "README",
            text: "[Project C](Project%20C.md)",
            modified: 1,
            icon: null,
            fixedTitle: true,
          },
        ],
        updated: [],
        removed: [],
      }),
    );
    let read: () => ReturnType<ReturnType<typeof trackBacklinks>> = () => null;
    const dispose = createRoot((dispose) => {
      read = trackBacklinks(scheduler);
      return dispose;
    });
    drain();
    expect(read()?.links.map((group) => group.id)).toEqual(["alpha1", "beta01"]);
    flush(() => openDocument("alpha1"));
    drain();
    expect(read()?.target).toBe("alpha1");
    expect(read()?.links).toEqual([]);
    dispose();
  });
});

describe("linkMention", () => {
  it("links the first unlinked mention through the library's write path", () => {
    expect(flush(() => linkMention("beta01", "target"))).toBe(true);
    expect(findDocument("beta01")?.text).toBe(
      "# Beta\n\nRead [the plan][c].\n\n[Project C](Project%20C.md) is next.\n\n[c]: <Project C.md>",
    );
    expect(flush(() => linkMention("beta01", "target"))).toBe(false);
  });

  it("edits a document open in the other pane through its own editor", () => {
    const applyEdits = vi.fn<(edits: readonly TextEdit[]) => void>();
    registerLiveEditor(
      fakeEditor(() => "Typed first. project c rocks.", { applyEdits }),
      () => "gamma1",
    );
    expect(linkMention("gamma1", "target")).toBe(true);
    expect(applyEdits).toHaveBeenCalledWith([
      { from: 13, to: 22, insert: "[project c](Project%20C.md)" },
    ]);
    expect(findDocument("gamma1")?.text).toBe(DOCUMENTS[3].text);
  });

  it("refuses self links, missing documents, and files from other folders", () => {
    expect(linkMention("target", "target")).toBe(false);
    expect(linkMention("nope00", "target")).toBe(false);
    flush(() =>
      applyOpenedFiles({
        added: [
          {
            id: "readme",
            title: "README",
            text: "Project C",
            modified: 1,
            icon: null,
            fixedTitle: true,
          },
        ],
        updated: [],
        removed: [],
      }),
    );
    expect(linkMention("readme", "target")).toBe(false);
  });
});

describe("openBacklink and revealRange", () => {
  function frames() {
    const queue: (() => void)[] = [];
    return { frame: (fn: () => void) => queue.push(fn), queue };
  }

  it("opens the source and selects its link once its editor shows it", () => {
    flush(() => setLayoutMode("editor"));
    const { frame, queue } = frames();
    const text = DOCUMENTS[1].text;
    let shown = "target";
    let command: StateCommand | null = null;
    const scrollToLine = vi.fn();
    const api = fakeEditor(() => text, {
      scrollToLine,
      runCommand: vi.fn((next: StateCommand) => {
        command = next;
        return true;
      }),
    });
    registerLiveEditor(api, () => shown);
    flush(() => registerEditorApi(api));
    expect(flush(() => openBacklink("alpha1", "target", "link", false, frame))).toBe(true);
    expect(activeDocumentId()).toBe("alpha1");
    queue.shift()!();
    expect(scrollToLine).not.toHaveBeenCalled();
    shown = "alpha1";
    flush(() => queue.shift()!());
    expect(scrollToLine).toHaveBeenCalledWith(3);
    expect(anchoredLine()).toBe(3);
    let state = EditorState.create({ doc: text });
    command!({ state, dispatch: (tr) => (state = tr.state) });
    expect(text.slice(state.selection.main.from, state.selection.main.to)).toBe(
      "[Project C](Project%20C.md#the-hub)",
    );
  });

  it("opens beside the active document on a split click", () => {
    const { frame } = frames();
    expect(flush(() => openBacklink("beta01", "target", "mention", true, frame))).toBe(true);
    expect(activeDocumentId()).toBe("beta01");
    expect(peekSplitLayout()?.other).toBe("target");
  });

  it("only scrolls in the read-only preview and gives up after its attempts", () => {
    flush(() => setLayoutMode("reader"));
    const text = "Intro\n\nProject C here";
    const scrollToLine = vi.fn();
    const runCommand = vi.fn(() => true);
    const api = fakeEditor(() => text, { scrollToLine, runCommand });
    registerLiveEditor(api, () => "gamma1");
    flush(() => registerEditorApi(api));
    revealRange(
      "gamma1",
      () => ({ from: 7, to: 16 }),
      (fn) => fn(),
    );
    expect(scrollToLine).toHaveBeenCalledWith(3);
    expect(runCommand).not.toHaveBeenCalled();
    const locate = vi.fn(() => null);
    let calls = 0;
    revealRange(
      "nobody",
      locate,
      (fn) => {
        calls += 1;
        fn();
      },
      3,
    );
    expect(calls).toBe(3);
    expect(locate).not.toHaveBeenCalled();
  });

  it("finds the first link in the live text", () => {
    expect(firstLinkTo({ id: "x", text: "a [b](Project%20C.md)" }, "target")).toEqual({
      from: 2,
      to: 21,
      file: "Project C.md",
      heading: null,
    });
    expect(openBacklink("alpha1", "missing", "link")).toBe(false);
  });
});
