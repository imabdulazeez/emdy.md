import { entryFor } from "./catalog";
import { hashText } from "./hash";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  JOURNAL_PREFIX,
  acknowledgeJournal,
  readJournals,
  replayJournal,
  JOURNAL_KEY,
  clearJournal,
  isJournalEntry,
  isJournalSnapshot,
  parseJournal,
  readJournal,
  writeJournal,
} from "./journal";

afterEach(() => {
  for (const snapshot of readJournals()) clearJournal(snapshot.key);
  clearJournal();
});

describe("pending-write journal", () => {
  it("round-trips entries through the key-value store", () => {
    expect(readJournal()).toEqual([]);
    writeJournal([{ id: "abc123", title: "A", text: "body", bases: ["ff"] }]);
    expect(window.localStorage.getItem(JOURNAL_KEY)).toContain("abc123");
    expect(readJournal()).toEqual([{ id: "abc123", title: "A", text: "body", bases: ["ff"] }]);
    clearJournal();
    expect(readJournal()).toEqual([]);
    expect(window.localStorage.getItem(JOURNAL_KEY)).toBeNull();
  });

  it("removes the key when given no entries", () => {
    writeJournal([{ id: "abc123", title: "A", text: "body", bases: [] }]);
    writeJournal([]);
    expect(window.localStorage.getItem(JOURNAL_KEY)).toBeNull();
  });

  it("ignores malformed or invalid stored values", () => {
    window.localStorage.setItem(JOURNAL_KEY, "{not json");
    expect(readJournal()).toEqual([]);
    window.localStorage.setItem(JOURNAL_KEY, JSON.stringify([{ id: "bad id", title: "x" }]));
    expect(readJournal()).toEqual([]);
    window.localStorage.setItem(JOURNAL_KEY, JSON.stringify({ id: "abc123" }));
    expect(readJournal()).toEqual([]);
    expect(isJournalEntry({ id: "abc123", title: "t", text: "x", bases: [] })).toBe(true);
    expect(isJournalEntry({ id: "abc123", title: "t", text: "x", bases: [4] })).toBe(false);
    expect(isJournalEntry({ id: "abc123", title: "t", text: "x", bases: "ff" })).toBe(false);
    expect(isJournalEntry(null)).toBe(false);
  });

  it("keeps a valid or cleared icon and drops an invalid one without rejecting the entry", () => {
    const icon = { kind: "emoji", emoji: "📚" };
    const base = { id: "abc123", title: "t", text: "x", bases: [] };
    expect(isJournalEntry({ ...base, icon })).toBe(true);
    const cleared = { ...base, icon: null };
    expect(isJournalEntry(cleared)).toBe(true);
    expect(cleared.icon).toBeNull();
    const invalid: Record<string, unknown> = { ...base, icon: { kind: "sticker" } };
    expect(isJournalEntry(invalid)).toBe(true);
    expect(invalid).not.toHaveProperty("icon");
    window.localStorage.setItem(JOURNAL_KEY, JSON.stringify([{ ...base, icon }]));
    expect(readJournal()).toEqual([{ ...base, icon }]);
  });
});

describe("journal library identity", () => {
  const doc = { id: "abc123", title: "A", text: "body", bases: [] };

  it("records which library wrote the journal", () => {
    writeJournal([doc], "folder:f1");
    expect(JSON.parse(window.localStorage.getItem(JOURNAL_KEY)!)).toEqual({
      library: "folder:f1",
      documents: [doc],
    });
    expect(parseJournal(window.localStorage.getItem(JOURNAL_KEY))).toEqual({
      library: "folder:f1",
      documents: [doc],
    });
    expect(readJournal()).toEqual([doc]);
  });

  it("hands each library only the journals it wrote", () => {
    const folder = `${JOURNAL_PREFIX}folder`;
    const browser = `${JOURNAL_PREFIX}browser`;
    writeJournal([doc], "folder:f1", folder);
    writeJournal([{ ...doc, text: "browser" }], "opfs", browser);
    expect(readJournals("folder:f1").map((item) => item.key)).toEqual([folder]);
    expect(readJournals("opfs").map((item) => item.key)).toEqual([browser]);
    expect(readJournals("folder:f2")).toEqual([]);
    expect(readJournals("desktop:d1")).toEqual([]);
    expect(
      readJournals()
        .map((item) => item.key)
        .sort(),
    ).toEqual([browser, folder].sort());
  });

  it("treats a journal written before libraries had identities as the default library's", () => {
    const legacy = `${JOURNAL_PREFIX}legacy`;
    window.localStorage.setItem(legacy, JSON.stringify([doc]));
    expect(parseJournal(window.localStorage.getItem(legacy))).toEqual({
      library: null,
      documents: [doc],
    });
    expect(readJournal(legacy)).toEqual([doc]);
    expect(readJournals("opfs").map((item) => item.key)).toEqual([legacy]);
    expect(readJournals("desktop:d1").map((item) => item.key)).toEqual([legacy]);
    expect(readJournals("folder:f1")).toEqual([]);
  });

  it("rejects a journal with a missing or malformed library", () => {
    expect(parseJournal(JSON.stringify({ documents: [doc] }))).toBeNull();
    expect(parseJournal(JSON.stringify({ library: "", documents: [doc] }))).toBeNull();
    expect(parseJournal(JSON.stringify({ library: 3, documents: [doc] }))).toBeNull();
    expect(parseJournal(JSON.stringify({ library: "opfs", documents: "x" }))).toBeNull();
    expect(parseJournal(JSON.stringify({ library: "opfs", documents: [{ id: 1 }] }))).toBeNull();
    expect(parseJournal("{not json")).toBeNull();
    expect(parseJournal(null)).toBeNull();
    const key = `${JOURNAL_PREFIX}x`;
    expect(isJournalSnapshot({ key, value: JSON.stringify([doc]) })).toBe(true);
    expect(
      isJournalSnapshot({ key, value: JSON.stringify({ library: "opfs", documents: [doc] }) }),
    ).toBe(true);
    expect(isJournalSnapshot({ key, value: JSON.stringify({ documents: [doc] }) })).toBe(false);
    expect(isJournalSnapshot({ key: "other", value: JSON.stringify([doc]) })).toBe(false);
  });
});

describe("journal ownership and replay", () => {
  it("keeps independent journals and acknowledges only an unchanged snapshot", () => {
    const first = `${JOURNAL_PREFIX}first`;
    const second = `${JOURNAL_PREFIX}second`;
    const doc = { id: "abc123", title: "A", text: "first", bases: [] };
    writeJournal([doc], "opfs", first);
    writeJournal([{ ...doc, text: "second" }], "opfs", second);
    const snapshot = readJournals().find((item) => item.key === first)!;
    clearJournal(second);
    expect(readJournal(first)).toEqual([doc]);
    writeJournal([{ ...doc, text: "newer" }], "opfs", first);
    acknowledgeJournal(snapshot);
    expect(readJournal(first)[0].text).toBe("newer");
    acknowledgeJournal(readJournals().find((item) => item.key === first)!);
    expect(readJournal(first)).toEqual([]);
  });

  it("restores edits and new documents while copying stale edits", () => {
    const loaded = [entryFor("abc123", "A.md", "A", "disk", 4, 1, 1)];
    const edit = { id: "abc123", title: "A", text: "recovered", bases: [hashText("disk")] };
    expect(replayJournal(loaded, [edit]).resave).toEqual([
      { id: "abc123", title: "A", text: "recovered" },
    ]);
    const stale = replayJournal(loaded, [{ ...edit, bases: ["stale"] }]);
    expect(stale.documents[0].text).toBe("disk");
    expect(stale.resave[0]).toMatchObject({ title: "A (conflict)", text: "recovered" });
    expect(stale.resave[0].id).not.toBe("abc123");
    expect(replayJournal(loaded, [{ ...edit, text: "disk" }]).resave).toEqual([]);
    expect(replayJournal([], [edit]).resave).toEqual([
      { id: "abc123", title: "A", text: "recovered" },
    ]);
  });

  it("carries a journaled icon onto restored documents and conflict copies", () => {
    const loaded = [entryFor("abc123", "A.md", "A", "disk", 4, 1, 1)];
    const icon = { kind: "lucide", name: "map", color: "red" } as const;
    const edit = { id: "abc123", title: "A", text: "recovered", bases: [hashText("disk")], icon };
    const replay = replayJournal(loaded, [edit]);
    expect(replay.resave).toEqual([{ id: "abc123", title: "A", text: "recovered", icon }]);
    expect(replay.documents[0]).toEqual({ id: "abc123", title: "A", text: "recovered", icon });
    expect(replayJournal(loaded, [{ ...edit, bases: ["stale"] }]).resave[0]).toMatchObject({
      title: "A (conflict)",
      text: "recovered",
      icon,
    });
    expect(replayJournal([], [edit]).resave).toEqual([
      { id: "abc123", title: "A", text: "recovered", icon },
    ]);
  });

  it("resaves an entry whose only change is its icon", () => {
    const icon = { kind: "emoji", emoji: "📚" } as const;
    const loaded = [entryFor("abc123", "A.md", "A", "disk", 4, 1, 1)];
    const entry = { id: "abc123", title: "A", text: "disk", bases: [hashText("disk")] };
    expect(replayJournal(loaded, [{ ...entry, icon }]).resave).toEqual([
      { id: "abc123", title: "A", text: "disk", icon },
    ]);
    expect(replayJournal(loaded, [{ ...entry, icon: null }]).resave).toEqual([]);
    const withIcon = [{ ...loaded[0], icon }];
    expect(replayJournal(withIcon, [{ ...entry, icon }]).resave).toEqual([]);
    expect(replayJournal(withIcon, [entry]).resave).toEqual([]);
    expect(replayJournal(withIcon, [{ ...entry, icon: null }]).resave).toEqual([
      { id: "abc123", title: "A", text: "disk", icon: null },
    ]);
  });
});

it("includes existing recovery entries at the shared journal key", () => {
  const key = "emdy:workspace:pending";
  const entries = [{ id: "abc123", title: "A", text: "existing recovery", bases: [] }];
  writeJournal(entries, "opfs", key);
  const snapshot = readJournals().find((item) => item.key === key)!;
  expect(JSON.parse(snapshot.value)).toEqual({ library: "opfs", documents: entries });
  clearJournal();
  expect(readJournal(key)).toEqual(entries);
  acknowledgeJournal(snapshot);
  expect(readJournal(key)).toEqual([]);
});
