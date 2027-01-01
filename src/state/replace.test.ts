import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { applyTextEdits, type TextEdit } from "~/lib/markdown/document-links";
import { compileFind, findAll, planReplacement } from "~/lib/replace";
import { findDocument, deleteDocument, resetDocumentState } from "./document";
import {
  registerLiveEditor,
  resetEditorApiState,
  type ApplyEditsOptions,
  type EditorApi,
} from "./editor-api";
import {
  documentSource,
  lastReplacement,
  plural,
  replaceInDocuments,
  replacementSummary,
  resetReplaceState,
  undoLastReplacement,
  undoReplacement,
} from "./replace";
import { resetUndoNoticeState, runUndoNotice, undoNotice } from "./undo-notice";

const DOCS = [
  { id: "alpha1", title: "Alpha", text: "the cat sat\non the cat mat" },
  { id: "beta22", title: "Beta", text: "---\ntags: [cat]\n---\nA cat." },
  { id: "gamma3", title: "Gamma", text: "no felines here" },
];

interface LiveFake {
  api: EditorApi;
  text(): string;
  calls: ApplyEditsOptions[];
}

function liveFake(id: string, initial: string): LiveFake {
  let text = initial;
  const calls: ApplyEditsOptions[] = [];
  const api: EditorApi = {
    scrollToLine: vi.fn(),
    focus: vi.fn(),
    getText: () => text,
    flush: vi.fn(),
    runCommand: vi.fn(() => false),
    applyEdits(edits: readonly TextEdit[], options: ApplyEditsOptions = {}) {
      calls.push(options);
      text = applyTextEdits(text, edits);
    },
  };
  registerLiveEditor(api, () => id);
  return { api, text: () => text, calls };
}

function plan(id: string, text: string, find: string, replacement: string, skip = -1) {
  const pattern = compileFind({ find, matchCase: false, wholeWord: true, regex: false });
  if (!pattern?.ok) throw new Error("bad pattern");
  const matches = findAll(text, pattern.regexp);
  return {
    id,
    expected: text,
    edits: planReplacement(text, matches, replacement, false, (index) => index !== skip).edits,
  };
}

beforeEach(() => {
  flush(() => resetDocumentState(DOCS));
});

afterEach(() => {
  resetReplaceState();
  resetUndoNoticeState();
  resetEditorApiState();
  flush(() => resetDocumentState([]));
});

describe("summaries", () => {
  it("pluralises counts", () => {
    expect(plural(1, "match", "matches")).toBe("1 match");
    expect(plural(2, "document")).toBe("2 documents");
    expect(replacementSummary(3, 1)).toBe("3 matches in 1 document");
  });
});

describe("documentSource", () => {
  it("prefers the live editor's text over the stored text", () => {
    expect(documentSource("alpha1")).toBe(DOCS[0].text);
    liveFake("alpha1", "unsaved text");
    expect(documentSource("alpha1")).toBe("unsaved text");
    expect(documentSource("nope")).toBeNull();
  });
});

describe("replaceInDocuments", () => {
  it("edits open documents through their editor as an undoable step and others in the library", () => {
    const live = liveFake("alpha1", DOCS[0].text);
    const outcome = flush(() =>
      replaceInDocuments([
        plan("alpha1", DOCS[0].text, "cat", "dog", 1),
        plan("beta22", DOCS[1].text, "cat", "dog"),
        plan("gamma3", DOCS[2].text, "cat", "dog"),
      ]),
    );
    expect(outcome.ok).toBe(true);
    expect(live.text()).toBe("the dog sat\non the cat mat");
    expect(live.calls).toEqual([{ undoable: true }]);
    expect(findDocument("alpha1")?.text).toBe(DOCS[0].text);
    expect(findDocument("beta22")?.text).toBe("---\ntags: [dog]\n---\nA dog.");
    expect(findDocument("gamma3")?.text).toBe(DOCS[2].text);
    expect(lastReplacement()?.matches).toBe(3);
    expect(lastReplacement()?.documents.map((doc) => doc.id)).toEqual(["alpha1", "beta22"]);
    expect(undoNotice()?.message).toBe("Replaced 3 matches in 2 documents");
  });

  it("changes nothing when a document no longer has the text the plan was made from", () => {
    liveFake("alpha1", "typed since");
    const outcome = flush(() =>
      replaceInDocuments([
        plan("alpha1", DOCS[0].text, "cat", "dog"),
        plan("beta22", DOCS[1].text, "cat", "dog"),
      ]),
    );
    expect(outcome).toEqual({ ok: false, changed: ["alpha1"] });
    expect(findDocument("beta22")?.text).toBe(DOCS[1].text);
    expect(lastReplacement()).toBeNull();
    expect(undoNotice()).toBeNull();
  });

  it("records nothing when every match was excluded", () => {
    const outcome = flush(() => replaceInDocuments([plan("gamma3", DOCS[2].text, "cat", "dog")]));
    expect(outcome).toEqual({ ok: true, replacement: { documents: [], matches: 0 } });
    expect(lastReplacement()).toBeNull();
  });
});

describe("undo", () => {
  it("restores every affected document through the same paths", () => {
    const live = liveFake("alpha1", DOCS[0].text);
    flush(() =>
      replaceInDocuments([
        plan("alpha1", DOCS[0].text, "cat", "kitten"),
        plan("beta22", DOCS[1].text, "cat", "kitten"),
      ]),
    );
    const outcome = flush(() => undoLastReplacement());
    expect(outcome).toEqual({ restored: 4, kept: 0, missing: 0 });
    expect(live.text()).toBe(DOCS[0].text);
    expect(live.calls).toEqual([{ undoable: true }, { undoable: true }]);
    expect(findDocument("beta22")?.text).toBe(DOCS[1].text);
    expect(lastReplacement()).toBeNull();
    expect(undoNotice()).toBeNull();
    expect(undoLastReplacement()).toBeNull();
  });

  it("runs from the notice's Undo", async () => {
    flush(() => replaceInDocuments([plan("beta22", DOCS[1].text, "cat", "dog")]));
    const run = runUndoNotice();
    flush();
    expect(await run).toBe(true);
    flush();
    expect(findDocument("beta22")?.text).toBe(DOCS[1].text);
  });

  it("keeps later edits to replaced text and says so", () => {
    const live = liveFake("alpha1", DOCS[0].text);
    flush(() => replaceInDocuments([plan("alpha1", DOCS[0].text, "cat", "dog")]));
    expect(live.text()).toBe("the dog sat\non the dog mat");
    live.api.applyEdits([{ from: 4, to: 7, insert: "wolf" }]);
    const outcome = flush(() => undoLastReplacement());
    expect(outcome).toEqual({ restored: 1, kept: 1, missing: 0 });
    expect(live.text()).toBe("the wolf sat\non the cat mat");
    expect(undoNotice()?.message).toBe("Restored 1 match; left 1 change edited or deleted since");
    expect(undoNotice()?.undo).toBeUndefined();
  });

  it("counts documents deleted since as missing", () => {
    flush(() => replaceInDocuments([plan("beta22", DOCS[1].text, "cat", "dog")]));
    const replacement = lastReplacement()!;
    flush(() => deleteDocument("beta22"));
    expect(undoReplacement(replacement)).toEqual({ restored: 0, kept: 0, missing: 2 });
  });
});
