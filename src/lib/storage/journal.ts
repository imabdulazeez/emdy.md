import type { LoadedDocument } from "./catalog";
import { isDocumentIcon, sameDocumentIcon, type DocumentIcon } from "~/lib/document-icon";
import { hashText } from "./hash";
import { isDocumentId, makeDocumentId } from "~/lib/route";
import { storage, storageKey } from "./key-value";
import { BROWSER_LIBRARY, claimsUnownedJournals, isLibraryIdentity } from "./library-identity";

const JOURNAL_AREA = storageKey("workspace", "pending");
export const JOURNAL_PREFIX = `${JOURNAL_AREA}:`;
export const JOURNAL_KEY = `${JOURNAL_PREFIX}${crypto.randomUUID()}`;

export interface JournalSnapshot {
  key: string;
  value: string;
}

export interface JournalEntry {
  id: string;
  title: string;
  text: string;
  bases: string[];
  icon?: DocumentIcon | null;
}

export function isJournalEntry(value: unknown): value is JournalEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (
    !(
      typeof entry.id === "string" &&
      isDocumentId(entry.id) &&
      typeof entry.title === "string" &&
      typeof entry.text === "string" &&
      Array.isArray(entry.bases) &&
      entry.bases.every((hash) => typeof hash === "string")
    )
  )
    return false;
  if (entry.icon !== undefined && entry.icon !== null && !isDocumentIcon(entry.icon))
    delete entry.icon;
  return true;
}

export interface StoredJournal {
  library: string | null;
  documents: JournalEntry[];
}

export function parseJournal(raw: string | null): StoredJournal | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (Array.isArray(value))
    return value.every(isJournalEntry) ? { library: null, documents: value } : null;
  if (typeof value !== "object" || value === null) return null;
  const stored = value as Record<string, unknown>;
  if (!isLibraryIdentity(stored.library) || !Array.isArray(stored.documents)) return null;
  const documents: unknown[] = stored.documents;
  return documents.every(isJournalEntry) ? { library: stored.library, documents } : null;
}

export function journalBelongsTo(journal: StoredJournal, library: string): boolean {
  return journal.library === null ? claimsUnownedJournals(library) : journal.library === library;
}

export function readJournal(key = JOURNAL_KEY): JournalEntry[] {
  return parseJournal(storage().get(key))?.documents ?? [];
}

export function writeJournal(
  entries: readonly JournalEntry[],
  library: string = BROWSER_LIBRARY,
  key = JOURNAL_KEY,
): void {
  if (entries.length === 0) {
    storage().remove(key);
    return;
  }
  storage().set(key, JSON.stringify({ library, documents: entries }));
}

export function clearJournal(key = JOURNAL_KEY): void {
  storage().remove(key);
}

export function isJournalSnapshot(value: unknown): value is JournalSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const snapshot = value as Record<string, unknown>;
  return (
    typeof snapshot.key === "string" &&
    (snapshot.key === JOURNAL_AREA || snapshot.key.startsWith(JOURNAL_PREFIX)) &&
    typeof snapshot.value === "string" &&
    parseJournal(snapshot.value) !== null
  );
}

export function readJournals(library?: string): JournalSnapshot[] {
  return storage()
    .keys()
    .filter((key) => key === JOURNAL_AREA || key.startsWith(JOURNAL_PREFIX))
    .map((key) => ({ key, value: storage().get(key) }))
    .filter(isJournalSnapshot)
    .filter((snapshot) => {
      if (library === undefined) return true;
      const journal = parseJournal(snapshot.value);
      return journal !== null && journalBelongsTo(journal, library);
    });
}

export function acknowledgeJournal(snapshot: JournalSnapshot): void {
  if (storage().get(snapshot.key) === snapshot.value) storage().remove(snapshot.key);
}

export interface JournalDocument {
  id: string;
  title: string;
  text: string;
  icon?: DocumentIcon | null;
}

export interface JournalReplay {
  documents: JournalDocument[];
  resave: JournalDocument[];
}

/**
 * Merges edits journaled during an interrupted flush into the freshly loaded
 * documents. A journaled edit whose known bases no longer match the file on
 * disk yields a conflict copy instead of overwriting outside changes.
 */
export function replayJournal(
  loaded: readonly LoadedDocument[],
  pending: readonly JournalEntry[],
): JournalReplay {
  const byId = new Map(loaded.map((doc) => [doc.id, doc]));
  const taken = new Set(loaded.map((doc) => doc.id));
  const merged: JournalDocument[] = loaded.map(({ id, title, text }) => ({ id, title, text }));
  const extras: JournalDocument[] = [];
  const resave: JournalDocument[] = [];
  const replace = (doc: JournalDocument) => {
    const index = merged.findIndex((item) => item.id === doc.id);
    merged[index] = doc;
  };
  for (const entry of pending) {
    const icon = entry.icon === undefined ? {} : { icon: entry.icon };
    const doc = { id: entry.id, title: entry.title, text: entry.text, ...icon };
    const current = byId.get(entry.id);
    if (!current) {
      taken.add(doc.id);
      extras.push(doc);
      resave.push(doc);
      continue;
    }
    const sameIcon = entry.icon === undefined || sameDocumentIcon(current.icon, entry.icon);
    if (hashText(entry.text) === current.hash && current.title === entry.title && sameIcon)
      continue;
    if (entry.bases.length > 0 && !entry.bases.includes(current.hash)) {
      const copy = {
        id: makeDocumentId(taken),
        title: `${entry.title} (conflict)`,
        text: entry.text,
        ...icon,
      };
      taken.add(copy.id);
      extras.push(copy);
      resave.push(copy);
      continue;
    }
    if (current.text === entry.text && current.title === entry.title && sameIcon) continue;
    replace(doc);
    resave.push(doc);
  }
  return { documents: [...merged, ...extras], resave };
}
