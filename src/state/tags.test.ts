import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { flush } from "solid-js";
import { extractTags } from "~/lib/tags";
import {
  clearTagFilter,
  indexTags,
  resetTagState,
  setTagFilter,
  showTag,
  tagFilter,
  tagFilterLabel,
  taggedDocumentIds,
  tagIndex,
  tagSuggestions,
  tagTree,
  toggleTagFilter,
} from "./tags";
import { focusMode, resetUiState, setFocusMode, sidebarOpen } from "./ui";

afterEach(() => {
  flush(resetTagState);
  flush(resetUiState);
});

const docs = [
  { id: "a", text: "#Project/alpha and #home" },
  { id: "b", text: "---\ntags: [project]\n---\nBody" },
  { id: "c", text: "No tags" },
];

describe("tag index", () => {
  it("starts empty", () => {
    expect(tagIndex().size).toBe(0);
    expect(tagTree()).toEqual([]);
    expect(tagFilter()).toBeNull();
    expect(taggedDocumentIds()).toBeNull();
  });

  it("indexes every document and builds the tree", () => {
    flush(() => indexTags(docs));
    expect(tagIndex().get("a")).toEqual(["Project/alpha", "home"]);
    expect(tagIndex().get("c")).toEqual([]);
    expect(tagTree().map((node) => [node.key, node.count])).toEqual([
      ["home", 1],
      ["project", 2],
    ]);
  });

  it("re-extracts only documents whose text changed", () => {
    const extract = vi.fn(extractTags);
    flush(() => indexTags(docs, extract));
    expect(extract).toHaveBeenCalledTimes(3);
    const first = tagIndex();
    flush(() =>
      indexTags(
        docs.map((doc) => ({ ...doc })),
        extract,
      ),
    );
    expect(extract).toHaveBeenCalledTimes(3);
    expect(tagIndex()).toBe(first);

    flush(() =>
      indexTags([{ id: "a", text: "#home and #Project/alpha!" }, ...docs.slice(1)], extract),
    );
    expect(extract).toHaveBeenCalledTimes(4);
    expect(tagIndex()).not.toBe(first);
  });

  it("keeps the index when an edit leaves the tags unchanged", () => {
    flush(() => indexTags(docs));
    const first = tagIndex();
    flush(() => indexTags([{ id: "a", text: "#Project/alpha and #home, more" }, ...docs.slice(1)]));
    expect(tagIndex()).toBe(first);
  });

  it("drops deleted documents", () => {
    flush(() => indexTags(docs));
    flush(() => indexTags(docs.slice(1)));
    expect(tagIndex().has("a")).toBe(false);
    expect(tagTree().map((node) => node.key)).toEqual(["project"]);
  });

  it("offers every tag with its count as a suggestion", () => {
    flush(() => indexTags(docs));
    expect(tagSuggestions()).toEqual([
      { name: "home", count: 1 },
      { name: "project", count: 2 },
      { name: "Project/alpha", count: 1 },
    ]);
  });
});

describe("tag filter", () => {
  it("filters to documents with the tag or its children", () => {
    flush(() => indexTags(docs));
    flush(() => setTagFilter("PROJECT"));
    expect(tagFilter()).toBe("project");
    expect(tagFilterLabel()).toBe("project");
    expect([...taggedDocumentIds()!].sort()).toEqual(["a", "b"]);
    flush(() => setTagFilter("project/alpha"));
    expect([...taggedDocumentIds()!]).toEqual(["a"]);
    expect(tagFilterLabel()).toBe("Project/alpha");
  });

  it("follows edits to the index", () => {
    flush(() => indexTags(docs));
    flush(() => setTagFilter("home"));
    expect([...taggedDocumentIds()!]).toEqual(["a"]);
    flush(() => indexTags([...docs.slice(0, 2), { id: "c", text: "#home too" }]));
    expect([...taggedDocumentIds()!]).toEqual(["a", "c"]);
  });

  it("labels a filter whose tag is gone by its key", () => {
    flush(() => setTagFilter("Gone"));
    expect(tagFilterLabel()).toBe("gone");
    expect(taggedDocumentIds()!.size).toBe(0);
  });

  it("toggles and clears", () => {
    flush(() => toggleTagFilter("home"));
    expect(tagFilter()).toBe("home");
    flush(() => toggleTagFilter("Home"));
    expect(tagFilter()).toBeNull();
    flush(() => setTagFilter("home"));
    flush(clearTagFilter);
    expect(tagFilter()).toBeNull();
    flush(() => setTagFilter(null));
    expect(tagFilter()).toBeNull();
  });

  it("shows a tag by filtering and opening the sidebar", () => {
    flush(() => showTag("Home"));
    expect(tagFilter()).toBe("home");
    expect(sidebarOpen()).toBe(true);
  });

  it("leaves focus mode when showing a tag", () => {
    flush(() => setFocusMode(true));
    flush(() => showTag("Home"));
    expect(focusMode()).toBe(false);
    expect(tagFilter()).toBe("home");
    expect(sidebarOpen()).toBe(true);
  });
});
