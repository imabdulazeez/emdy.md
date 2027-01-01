import { createMemo, createSignal, untrack } from "solid-js";
import {
  buildTagTree,
  extractTags,
  flattenTagTree,
  hasTag,
  tagKey,
  type TagNode,
} from "~/lib/tags";
import { setFocusMode, setSidebarOpen } from "./ui";

export interface TaggedDocument {
  id: string;
  text: string;
}

export interface TagSuggestion {
  name: string;
  count: number;
}

export type TagIndex = ReadonlyMap<string, readonly string[]>;

interface IndexEntry {
  text: string;
  tags: readonly string[];
}

const EMPTY_INDEX: TagIndex = new Map();

let cache = new Map<string, IndexEntry>();
const [index, setIndex] = createSignal<TagIndex>(EMPTY_INDEX);
const [filter, setFilter] = createSignal<string | null>(null);

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, position) => name === b[position]);
}

export function indexTags(
  docs: readonly TaggedDocument[],
  extract: (text: string) => string[] = extractTags,
): void {
  const next = new Map<string, IndexEntry>();
  let changed = docs.length !== cache.size;
  for (const doc of docs) {
    const cached = cache.get(doc.id);
    if (cached && cached.text === doc.text) {
      next.set(doc.id, cached);
      continue;
    }
    const tags = extract(doc.text);
    const same = cached !== undefined && sameTags(cached.tags, tags);
    if (!same) changed = true;
    next.set(doc.id, { text: doc.text, tags: same ? cached.tags : tags });
  }
  cache = next;
  if (changed) setIndex(new Map([...next].map(([id, entry]) => [id, entry.tags])));
}

export const tagIndex = index;

export const tagTree = createMemo<TagNode[]>(() => buildTagTree(index().values()));

const tagNodes = createMemo(
  () => new Map(flattenTagTree(tagTree()).map((node) => [node.key, node])),
);

export const tagFilter = filter;

export const tagFilterLabel = createMemo(() => {
  const key = filter();
  if (key === null) return null;
  return tagNodes().get(key)?.label ?? key;
});

export const taggedDocumentIds = createMemo<ReadonlySet<string> | null>(() => {
  const key = filter();
  if (key === null) return null;
  const ids = new Set<string>();
  for (const [id, tags] of index()) if (hasTag(tags, key)) ids.add(id);
  return ids;
});

export function setTagFilter(name: string | null): void {
  setFilter(name === null ? null : tagKey(name));
}

export function toggleTagFilter(name: string): void {
  const key = tagKey(name);
  setFilter((current) => (current === key ? null : key));
}

export function clearTagFilter(): void {
  setFilter(null);
}

export function showTag(name: string): void {
  setTagFilter(name);
  setFocusMode(false);
  setSidebarOpen(true);
}

export function tagSuggestions(): TagSuggestion[] {
  return flattenTagTree(untrack(tagTree)).map((node) => ({ name: node.label, count: node.count }));
}

export function resetTagState(): void {
  cache = new Map();
  setIndex(EMPTY_INDEX);
  setFilter(null);
}
