import { markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import { readOutline } from "./editor/outline";
import { headingSlugs } from "./route";

export interface IndexedHeading {
  text: string;
  level: number;
  line: number;
  slug: string;
}

export interface HeadingSource {
  id: string;
  text: string;
}

export interface HeadingIndex {
  headings(source: HeadingSource): readonly IndexedHeading[];
  prune(ids: ReadonlySet<string>): void;
  parses(): number;
  clear(): void;
}

export const HEADING_PARSE_BUDGET_MS = 200;

const NO_HEADINGS: readonly IndexedHeading[] = [];

export function mightHaveHeadings(text: string): boolean {
  return /^ {0,3}#{1,6}(?:[ \t]|$)|\n[ \t]*(?:=+|-+)[ \t]*(?:\n|$)/m.test(text);
}

export function extractHeadings(
  text: string,
  budgetMs = HEADING_PARSE_BUDGET_MS,
): IndexedHeading[] {
  const state = EditorState.create({ doc: text, extensions: markdownLanguage.extension });
  const { entries } = readOutline(state, budgetMs);
  const slugs = headingSlugs(entries);
  return entries.map((entry, index) => ({ ...entry, slug: slugs[index] }));
}

export function createHeadingIndex(
  extract: (text: string) => readonly IndexedHeading[] = extractHeadings,
): HeadingIndex {
  const cache = new Map<string, { text: string; headings: readonly IndexedHeading[] }>();
  let count = 0;
  return {
    headings(source) {
      const cached = cache.get(source.id);
      if (cached && cached.text === source.text) return cached.headings;
      let headings = NO_HEADINGS;
      if (mightHaveHeadings(source.text)) {
        count += 1;
        headings = extract(source.text);
      }
      cache.set(source.id, { text: source.text, headings });
      return headings;
    },
    prune(ids) {
      for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    },
    parses: () => count,
    clear() {
      cache.clear();
      count = 0;
    },
  };
}
