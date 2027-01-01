export interface SearchExcerpt {
  before: string;
  match: string;
  after: string;
}

export interface ContentMatch<T> {
  item: T;
  excerpt: SearchExcerpt;
  count: number;
}

export interface MatchRange {
  from: number;
  to: number;
}

export interface EditorQuery {
  search: string;
  regexp: boolean;
}

export interface SearchResults<T> {
  titles: T[];
  contents: ContentMatch<T>[];
}

export interface Searchable {
  title: string;
  text: string;
}

const CONTEXT_BEFORE = 24;
const CONTEXT_AFTER = 80;
export const MATCH_COUNT_CAP = 999;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ");
}

export function normalizeQuery(query: string): string {
  return collapse(query).trim();
}

export function matcher(query: string): RegExp | null {
  const normalized = normalizeQuery(query);
  if (!normalized) return null;
  return new RegExp(escapeRegExp(normalized).replace(/ /g, "\\s+"), "iu");
}

export function editorQuery(query: string): EditorQuery | null {
  const normalized = normalizeQuery(query);
  if (!normalized) return null;
  if (!normalized.includes(" ")) return { search: normalized, regexp: false };
  return { search: escapeRegExp(normalized).replace(/ /g, "\\s+"), regexp: true };
}

export function matchRanges(text: string, query: string, limit = Infinity): MatchRange[] {
  const pattern = matcher(query);
  if (!pattern || limit <= 0) return [];
  const global = new RegExp(pattern.source, "giu");
  const ranges: MatchRange[] = [];
  for (const found of text.matchAll(global)) {
    ranges.push({ from: found.index, to: found.index + found[0].length });
    if (ranges.length >= limit) break;
  }
  return ranges;
}

export function matchCountLabel(count: number): string {
  return count > MATCH_COUNT_CAP ? `${MATCH_COUNT_CAP}+` : String(count);
}

export function excerptAround(text: string, index: number, length: number): SearchExcerpt {
  const start = Math.max(0, index - CONTEXT_BEFORE);
  const end = Math.min(text.length, index + length + CONTEXT_AFTER);
  const before = collapse(text.slice(start, index)).trimStart();
  const after = collapse(text.slice(index + length, end)).trimEnd();
  return {
    before: start > 0 ? `…${before}` : before,
    match: collapse(text.slice(index, index + length)),
    after: end < text.length ? `${after}…` : after,
  };
}

export function searchDocuments<T extends Searchable>(
  items: Iterable<T>,
  query: string,
): SearchResults<T> {
  const results: SearchResults<T> = { titles: [], contents: [] };
  const pattern = matcher(query);
  if (!pattern) return results;
  for (const item of items) {
    if (pattern.test(item.title)) {
      results.titles.push(item);
      continue;
    }
    const found = pattern.exec(item.text);
    if (found) {
      results.contents.push({
        item,
        excerpt: excerptAround(item.text, found.index, found[0].length),
        count: matchRanges(item.text, query, MATCH_COUNT_CAP + 1).length,
      });
    }
  }
  return results;
}
