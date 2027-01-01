import { createMemo, createSignal, untrack } from "solid-js";
import { sameDocumentIcon, type DocumentIcon } from "~/lib/document-icon";
import { makeDocumentId } from "~/lib/route";
import { deriveTitle, isAutomaticTitle, UNTITLED } from "~/lib/title";
import {
  forgetPosition,
  lastDocumentId,
  peekSplitLayout,
  rememberDocument,
  retainPins,
  retainPositions,
  setSplitLayout,
  unpinDocument,
  type SplitSide,
} from "./workspace";

export const DEFAULT_TITLE = UNTITLED;

export interface DocumentRecord {
  id: string;
  title: string;
  text: string;
  revision: number;
  /** When the document was last written, in epoch milliseconds. */
  modified: number;
  icon: DocumentIcon | null;
  fixedTitle?: boolean;
}

export type DocumentListing = Pick<DocumentRecord, "id" | "title" | "icon">;

export function toListing(doc: DocumentRecord): DocumentListing {
  return { id: doc.id, title: doc.title, icon: doc.icon };
}

export function sameListing(a: DocumentListing, b: DocumentListing): boolean {
  return a.id === b.id && a.title === b.title && sameDocumentIcon(a.icon, b.icon);
}

export interface DocumentInput {
  id: string;
  title: string;
  text: string;
  modified?: number;
  icon?: DocumentIcon | null;
  fixedTitle?: boolean;
}

export const EMPTY_DOCUMENT: DocumentRecord = {
  id: "",
  title: "",
  text: "",
  revision: 0,
  modified: 0,
  icon: null,
};

const now = () => Date.now();

function startingDocumentId(list: readonly DocumentRecord[]): string {
  const remembered = lastDocumentId();
  return list.find((doc) => doc.id === remembered)?.id ?? list[0]?.id ?? "";
}

const [documents, setDocumentsSignal] = createSignal<DocumentRecord[]>([]);
const [activeDocumentId, setActiveDocumentIdSignal] = createSignal("");

let latestActiveId = "";

function setActive(id: string): void {
  latestActiveId = id;
  setActiveDocumentIdSignal(id);
}

export function oppositeSide(side: SplitSide): SplitSide {
  return side === "left" ? "right" : "left";
}

function activate(id: string): void {
  const previous = latestActiveId;
  const split = peekSplitLayout();
  if (split && split.other === id && previous && previous !== id)
    setSplitLayout({ other: previous, side: oppositeSide(split.side) });
  setActive(id);
  if (id) rememberDocument(id);
}

function pruneSplit(ids: readonly string[]): void {
  const split = peekSplitLayout();
  if (split && (split.other === latestActiveId || !ids.includes(split.other))) setSplitLayout(null);
}

/** The active document id, including a change made earlier in the same batch. */
export function currentDocumentId(): string {
  return latestActiveId;
}

const activeDocument = createMemo(
  () =>
    documents().find((doc) => doc.id === activeDocumentId()) ?? documents()[0] ?? EMPTY_DOCUMENT,
);
const docText = createMemo(() => activeDocument().text);
const title = createMemo(() => activeDocument().title);
const activeRevision = createMemo(() => activeDocument().revision);
const titleIsAutomatic = createMemo(() => {
  const doc = activeDocument();
  return doc.id !== "" && !doc.fixedTitle && isAutomaticTitle(doc.title, doc.text);
});
const hasDocuments = createMemo(() => documents().length > 0);

let reservedIds: () => readonly string[] = () => [];

export function reserveDocumentIds(source: () => readonly string[]): void {
  reservedIds = source;
}

const makeId = () => makeDocumentId([...untrack(documents).map((doc) => doc.id), ...reservedIds()]);

export {
  documents,
  activeDocumentId,
  activeDocument,
  activeRevision,
  docText,
  hasDocuments,
  title,
  titleIsAutomatic,
};

export function normalizeTitle(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length > 0 ? trimmed : DEFAULT_TITLE;
}

function followText(doc: DocumentRecord, text: string): string {
  return !doc.fixedTitle && isAutomaticTitle(doc.title, doc.text) ? deriveTitle(text) : doc.title;
}

function updateRecord(id: string, patch: (doc: DocumentRecord) => DocumentRecord): void {
  setDocumentsSignal((list) => list.map((doc) => (doc.id === id ? patch(doc) : doc)));
}

export function findDocument(id: string): DocumentRecord | undefined {
  return untrack(documents).find((doc) => doc.id === id);
}

function toRecords(records: readonly DocumentInput[]): DocumentRecord[] {
  return records.map((record) => ({
    id: record.id,
    title: record.title,
    text: record.text,
    revision: 0,
    modified: record.modified ?? now(),
    icon: record.icon ?? null,
    ...(record.fixedTitle ? { fixedTitle: true } : {}),
  }));
}

/**
 * Replaces the whole document list, typically after the storage library has
 * loaded a folder. An empty list leaves the library empty with nothing open.
 */
export function loadDocuments(
  records: readonly DocumentInput[],
  retained: readonly string[] = [],
): DocumentRecord[] {
  const list = toRecords(records);
  const kept = [...list.map((doc) => doc.id), ...retained];
  retainPositions(kept);
  retainPins(kept);
  setDocumentsSignal(list);
  activate(startingDocumentId(list));
  pruneSplit(list.map((doc) => doc.id));
  return list;
}

/**
 * Appends documents discovered outside the app without changing the active
 * one. When nothing is open yet, the first arrival opens.
 */
export function addDocuments(
  records: readonly DocumentInput[],
  order: readonly string[] = [],
): void {
  if (records.length === 0) return;
  const existing = new Set(untrack(documents).map((doc) => doc.id));
  const fresh = toRecords(records.filter((record) => !existing.has(record.id)));
  if (fresh.length === 0) return;
  const rank = new Map(order.map((id, index) => [id, index]));
  setDocumentsSignal((list) => {
    const next = [...list];
    for (const doc of fresh) {
      const position = rank.get(doc.id);
      const before =
        position === undefined
          ? -1
          : next.findIndex((other) => (rank.get(other.id) ?? -1) > position);
      if (before === -1) next.push(doc);
      else next.splice(before, 0, doc);
    }
    return next;
  });
  if (!untrack(activeDocumentId)) activate(fresh[0].id);
}

/** Replaces the text of the active document. */
export function setDocText(text: string): void {
  updateDocumentText(untrack(activeDocumentId), text);
}

export function saveDocumentText(id: string, text: string): void {
  if (!findDocument(id)) return;
  updateRecord(id, (doc) =>
    doc.text === text ? doc : { ...doc, title: followText(doc, text), text, modified: now() },
  );
}

/** Replaces the text of a specific document, active or not. */
export function updateDocumentText(id: string, text: string): void {
  if (!findDocument(id)) return;
  updateRecord(id, (doc) =>
    doc.text === text
      ? doc
      : {
          ...doc,
          title: followText(doc, text),
          text,
          revision: doc.revision + 1,
          modified: now(),
        },
  );
}

/** Replaces text and title together, for changes that arrived from disk. */
export function replaceDocument(
  id: string,
  title: string,
  text: string,
  modified?: number,
  icon?: DocumentIcon | null,
): void {
  if (!findDocument(id)) return;
  updateRecord(id, (doc) => {
    const normalized = normalizeTitle(title);
    const nextIcon = icon === undefined ? doc.icon : icon;
    const sameIcon = sameDocumentIcon(doc.icon, nextIcon);
    if (doc.text === text && doc.title === normalized && sameIcon) return doc;
    if (doc.text === text && doc.title === normalized) return { ...doc, icon: nextIcon };
    return {
      ...doc,
      title: normalized,
      text,
      icon: nextIcon,
      revision: doc.text === text ? doc.revision : doc.revision + 1,
      modified: modified ?? now(),
    };
  });
}

export function setDocumentIcon(id: string, icon: DocumentIcon | null): void {
  if (!findDocument(id)) return;
  updateRecord(id, (doc) => (sameDocumentIcon(doc.icon, icon) ? doc : { ...doc, icon }));
}

export function setTitle(value: string): void {
  updateRecord(untrack(activeDocumentId), (doc) => {
    const normalized = value.trim() === "" ? deriveTitle(doc.text) : normalizeTitle(value);
    return doc.title === normalized ? doc : { ...doc, title: normalized, modified: now() };
  });
}

export function openDocument(id: string): boolean {
  if (!findDocument(id)) return false;
  activate(id);
  return true;
}

export function createDocument(titleValue = DEFAULT_TITLE, text = ""): DocumentRecord {
  const doc: DocumentRecord = {
    id: makeId(),
    title: normalizeTitle(titleValue),
    text,
    revision: 0,
    modified: now(),
    icon: null,
  };
  setDocumentsSignal((list) => [...list, doc]);
  activate(doc.id);
  return doc;
}

/**
 * Shows a document beside the active one and focuses it. With a split already open,
 * it replaces the pane that is not focused. Returns false when there is nothing to split.
 */
export function openInSplit(id: string): boolean {
  const current = latestActiveId;
  if (!findDocument(id) || !current || id === current) return false;
  const split = peekSplitLayout();
  if (split?.other === id) {
    activate(id);
    return true;
  }
  setSplitLayout({ other: current, side: split ? oppositeSide(split.side) : "right" });
  activate(id);
  return true;
}

/** Closes the pane showing a document, leaving the other pane open on its own. */
export function closePane(id: string): boolean {
  const split = peekSplitLayout();
  if (!split) return false;
  if (id === split.other) {
    setSplitLayout(null);
    return true;
  }
  if (id !== latestActiveId) return false;
  setSplitLayout(null);
  activate(split.other);
  return true;
}

/**
 * Removes a document. Deleting the active document opens its nearest neighbour;
 * deleting the last remaining document leaves the library empty.
 */
export function deleteDocument(id: string, options: RemoveOptions = {}): boolean {
  return removeDocument(id, options) !== null;
}

export interface RemoveOptions {
  keepWorkspace?: boolean;
}

export function removeDocument(id: string, options: RemoveOptions = {}): DocumentRecord | null {
  let index = -1;
  let removed: DocumentRecord | null = null;
  let remaining: DocumentRecord[] = [];
  setDocumentsSignal((list) => {
    index = list.findIndex((doc) => doc.id === id);
    if (index === -1) return list;
    removed = list[index];
    remaining = list.filter((doc) => doc.id !== id);
    return remaining;
  });
  if (index === -1) return null;
  if (!options.keepWorkspace) {
    forgetPosition(id);
    unpinDocument(id);
  }
  const split = peekSplitLayout();
  if (split && (split.other === id || latestActiveId === id)) setSplitLayout(null);
  if (latestActiveId !== id) return removed;
  const next =
    split && split.other !== id
      ? split.other
      : (remaining[Math.min(index, remaining.length - 1)]?.id ?? "");
  setActive(next);
  if (next) rememberDocument(next);
  return removed;
}

/** Test helper: replaces the whole library with the given documents. */
export function resetDocumentState(records: readonly DocumentInput[] = []): void {
  const list = toRecords(records);
  setDocumentsSignal(list);
  setActive(list[0]?.id ?? "");
}

export function clearDocumentState(): void {
  setDocumentsSignal([]);
  setActive("");
}
