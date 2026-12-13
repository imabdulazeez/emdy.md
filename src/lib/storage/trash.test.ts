import { describe, expect, it } from "vite-plus/test";
import { CATALOG_DIRECTORY } from "./catalog";
import { createMemoryDirectory } from "./directory";
import { hashText } from "./hash";
import {
  isExpired,
  isTrashFilename,
  isTrashItem,
  openTrash,
  parseTrash,
  recoverTrash,
  serializeTrash,
  sortTrash,
  TRASH_DIRECTORY,
  TRASH_RETENTION_MS,
  trashFilename,
  trashItemFor,
  type TrashItem,
} from "./trash";

const item = (overrides: Partial<TrashItem> = {}): TrashItem => ({
  ...trashItemFor({
    id: "notes1",
    title: "Notes",
    file: "Notes.md",
    text: "# Notes",
    created: 1,
    modified: 2,
    deletedAt: 3,
  }),
  ...overrides,
});

describe("trash items", () => {
  it("names trash files after the document id", () => {
    expect(trashFilename("notes1")).toBe("notes1.md");
    expect(isTrashFilename("notes1.md")).toBe(true);
    expect(isTrashFilename("Notes.md")).toBe(false);
    expect(isTrashFilename("index.json")).toBe(false);
    expect(isTrashFilename(7)).toBe(false);
  });

  it("records the original file, title, stamps, hash, pin, and icon", () => {
    expect(
      trashItemFor({
        id: "notes1",
        title: "Notes",
        file: "Notes.md",
        text: "# Notes",
        created: 1,
        modified: 2,
        deletedAt: 3,
        pinned: true,
        icon: { kind: "emoji", emoji: "📝" },
      }),
    ).toEqual({
      id: "notes1",
      title: "Notes",
      file: "Notes.md",
      trashFile: "notes1.md",
      hash: hashText("# Notes"),
      size: 7,
      created: 1,
      modified: 2,
      deletedAt: 3,
      pinned: true,
      icon: { kind: "emoji", emoji: "📝" },
    });
    expect(item()).not.toHaveProperty("pinned");
    expect(item()).not.toHaveProperty("icon");
  });

  it("validates items and rejects a trash file that does not match the id", () => {
    expect(isTrashItem(item())).toBe(true);
    expect(isTrashItem(item({ trashFile: "other1.md" }))).toBe(false);
    expect(isTrashItem(item({ file: "../escape.md" }))).toBe(false);
    expect(isTrashItem(item({ deletedAt: -1 }))).toBe(false);
    expect(isTrashItem(null)).toBe(false);
  });

  it("parses a manifest, rejects duplicates, and drops an invalid icon", () => {
    const raw = serializeTrash([item()]);
    expect(parseTrash(raw)).toEqual([item()]);
    expect(parseTrash(null)).toBeNull();
    expect(parseTrash("{oops")).toBeNull();
    expect(parseTrash(JSON.stringify({ version: 1, items: [item(), item()] }))).toBeNull();
    expect(
      parseTrash(JSON.stringify({ version: 1, items: [{ ...item(), icon: { kind: "nope" } }] })),
    ).toEqual([item()]);
  });

  it("sorts the most recently deleted first", () => {
    const older = item({ id: "older1", trashFile: "older1.md", deletedAt: 1 });
    const newer = item({ id: "newer1", trashFile: "newer1.md", deletedAt: 9 });
    expect(sortTrash([older, newer]).map((entry) => entry.id)).toEqual(["newer1", "older1"]);
  });

  it("expires items after the retention period", () => {
    const deleted = item({ deletedAt: 1_000 });
    expect(isExpired(deleted, 1_000 + TRASH_RETENTION_MS - 1)).toBe(false);
    expect(isExpired(deleted, 1_000 + TRASH_RETENTION_MS)).toBe(true);
    expect(isExpired(deleted, 1_500, 500)).toBe(true);
  });
});

describe("trash folder", () => {
  it("lives in the trash folder inside the catalog folder", async () => {
    const dir = createMemoryDirectory();
    const bin = await openTrash(dir);
    await bin.write("notes1.md", "# Notes");
    expect(dir.childDirectory(CATALOG_DIRECTORY)?.childDirectory(TRASH_DIRECTORY)?.files()).toEqual(
      { "notes1.md": "# Notes" },
    );
    expect(dir.files()).toEqual({});
  });

  it("drops items whose files are gone and adopts trash files the manifest lost", async () => {
    const kept = item();
    const lost = item({ id: "lost01", trashFile: "lost01.md" });
    const files = [
      { name: "notes1.md", size: 7, lastModified: 5 },
      { name: "orphan.md", size: 9, lastModified: 6 },
      { name: "README.md", size: 1, lastModified: 6 },
    ];
    const reads: string[] = [];
    const recovered = await recoverTrash(
      [kept, lost],
      files,
      async (name) => {
        reads.push(name);
        return "# Found it";
      },
      100,
    );
    expect(recovered.changed).toBe(true);
    expect(reads).toEqual(["orphan.md"]);
    expect(recovered.items).toEqual([
      trashItemFor({
        id: "orphan",
        title: "Found it",
        file: "Found it.md",
        text: "# Found it",
        created: 6,
        modified: 6,
        deletedAt: 6,
      }),
      kept,
    ]);
  });

  it("reports no change when the manifest matches the files", async () => {
    const recovered = await recoverTrash(
      [item()],
      [{ name: "notes1.md", size: 7, lastModified: 5 }],
      async () => "",
      1,
    );
    expect(recovered).toEqual({ items: [item()], changed: false });
    expect((await recoverTrash(null, [], async () => "", 1)).changed).toBe(false);
  });
});
