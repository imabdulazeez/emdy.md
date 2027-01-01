import { markdownLanguage } from "@codemirror/lang-markdown";
import { parseLinkHref } from "./markdown/document-links";

type SyntaxNode = ReturnType<typeof markdownLanguage.parser.parse>["topNode"];

export interface TextRange {
  from: number;
  to: number;
}

export interface DocumentLinkOccurrence extends TextRange {
  file: string;
  heading: string | null;
}

export interface DocumentScan {
  links: readonly DocumentLinkOccurrence[];
  excluded: readonly TextRange[];
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

export interface BacklinkSource {
  id: string;
  text: string;
}

export interface BacklinkHit extends TextRange {
  snippet: Snippet;
}

export interface BacklinkGroup {
  id: string;
  count: number;
  first: BacklinkHit;
}

export interface BacklinkReport {
  target: string;
  links: BacklinkGroup[];
  mentions: BacklinkGroup[];
}

export interface CollectOptions {
  target: string;
  title: string;
  sources: readonly BacklinkSource[];
  scan: (source: BacklinkSource) => DocumentScan;
  mentions: (source: BacklinkSource, pattern: RegExp) => readonly TextRange[];
  resolve: (file: string) => string | null;
}

export const SNIPPET_LENGTH = 120;
const SNIPPET_CONTEXT = 1000;

const EXCLUDED_NODES = new Set([
  "Link",
  "Image",
  "Autolink",
  "URL",
  "LinkReference",
  "InlineCode",
  "FencedCode",
  "CodeBlock",
  "HTMLBlock",
  "HTMLTag",
  "CommentBlock",
  "Comment",
  "ProcessingInstruction",
  "ProcessingInstructionBlock",
]);

const WORD = String.raw`[\p{L}\p{N}\p{M}_]`;

export function mightLink(text: string): boolean {
  return text.includes("](") || text.includes("]:");
}

export function referenceLabel(raw: string): string {
  const inner = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  return inner.trim().replace(/\s+/g, " ").toLowerCase();
}

function unwrapDestination(raw: string): string {
  const value = raw.trim();
  return value.startsWith("<") && value.endsWith(">") ? value.slice(1, -1) : value;
}

function linkMarks(node: SyntaxNode): SyntaxNode[] {
  const marks: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling)
    if (child.name === "LinkMark") marks.push(child);
  return marks;
}

function linkDestination(
  text: string,
  node: SyntaxNode,
  definitions: ReadonlyMap<string, string>,
): string | null {
  const url = node.getChild("URL");
  if (url) return unwrapDestination(text.slice(url.from, url.to));
  const marks = linkMarks(node);
  const label = node.getChild("LinkLabel");
  const explicit = label ? text.slice(label.from, label.to) : "";
  const key =
    explicit.length > 2
      ? referenceLabel(explicit)
      : marks.length >= 2
        ? referenceLabel(text.slice(marks[0].to, marks[1].from))
        : "";
  return key ? (definitions.get(key) ?? null) : null;
}

export function scanDocument(text: string): DocumentScan {
  const tree = markdownLanguage.parser.parse(text);
  const definitions = new Map<string, string>();
  const links: SyntaxNode[] = [];
  const excluded: TextRange[] = [];
  tree.iterate({
    enter(ref) {
      if (ref.name === "LinkReference") {
        const node = ref.node;
        const label = node.getChild("LinkLabel");
        const url = node.getChild("URL");
        if (label && url) {
          const key = referenceLabel(text.slice(label.from, label.to));
          if (key && !definitions.has(key))
            definitions.set(key, unwrapDestination(text.slice(url.from, url.to)));
        }
      } else if (ref.name === "Link") links.push(ref.node);
      if (EXCLUDED_NODES.has(ref.name)) {
        const last = excluded[excluded.length - 1];
        if (last && ref.from <= last.to) last.to = Math.max(last.to, ref.to);
        else excluded.push({ from: ref.from, to: ref.to });
        return ref.name === "Link";
      }
      return undefined;
    },
  });
  const occurrences: DocumentLinkOccurrence[] = [];
  for (const node of links) {
    const href = linkDestination(text, node, definitions);
    if (href === null) continue;
    const target = parseLinkHref(href);
    if (target.kind !== "document") continue;
    occurrences.push({ from: node.from, to: node.to, file: target.file, heading: target.heading });
  }
  return { links: occurrences, excluded };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function wordPattern(word: string): string {
  const forms = new Set([word, word.normalize("NFC"), word.normalize("NFD")]);
  const sources = [...forms].map(escapeRegExp);
  return sources.length === 1 ? sources[0] : `(?:${sources.join("|")})`;
}

export function mentionPattern(title: string): RegExp | null {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const body = words.map(wordPattern).join(String.raw`(?:[^\S\n]+|[^\S\n]*\n[^\S\n]*)`);
  return new RegExp(`(?<!${WORD})${body}(?!${WORD})`, "giu");
}

function insideExcluded(excluded: readonly TextRange[], from: number, to: number): boolean {
  let low = 0;
  let high = excluded.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const range = excluded[middle];
    if (range.to <= from) low = middle + 1;
    else if (range.from >= to) high = middle - 1;
    else return true;
  }
  return false;
}

export function findMentions(
  text: string,
  pattern: RegExp,
  excluded: readonly TextRange[],
): TextRange[] {
  const found: TextRange[] = [];
  const search = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : "g");
  for (const match of text.matchAll(search)) {
    const from = match.index;
    const to = from + match[0].length;
    if (to > from && !insideExcluded(excluded, from, to)) found.push({ from, to });
  }
  return found;
}

export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/<[^>\n]+>/g, "")
    .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}*_])[*_](?=\S)([^*_\n]*?\S)[*_](?![\p{L}\p{N}])/gu, "$1$2")
    .replace(/`+/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, "$1")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ");
}

function blockPrefix(line: string): number {
  const match =
    /^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+(?:\[[ xX]\]\s+)?)?/.exec(line);
  return match ? match[0].length : 0;
}

function trimStartAtWord(value: string): string {
  const space = value.indexOf(" ");
  return space > 0 && space < 16 ? value.slice(space + 1) : value;
}

function trimEndAtWord(value: string): string {
  const space = value.lastIndexOf(" ");
  return space > value.length - 16 && space > 0 ? value.slice(0, space) : value;
}

export function snippetAt(text: string, from: number, to: number, limit = SNIPPET_LENGTH): Snippet {
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const newline = text.indexOf("\n", to);
  const lineEnd = newline === -1 ? text.length : newline;
  const start = Math.min(from, lineStart + blockPrefix(text.slice(lineStart, from)));
  const contextStart = Math.max(start, from - SNIPPET_CONTEXT);
  const contextEnd = Math.min(lineEnd, to + SNIPPET_CONTEXT);
  let before = plainText(text.slice(contextStart, from)).trimStart();
  const match = plainText(text.slice(from, to)).trim();
  let after = plainText(text.slice(to, contextEnd)).trimEnd();
  const room = Math.max(0, limit - match.length);
  if (before.length + after.length <= room)
    return {
      before: contextStart > start ? `…${before}` : before,
      match,
      after: contextEnd < lineEnd ? `${after}…` : after,
    };
  const keepBefore = Math.min(before.length, Math.max(Math.floor(room * 0.4), room - after.length));
  const keepAfter = Math.min(after.length, room - keepBefore);
  if (keepBefore < before.length || contextStart > start)
    before = `…${trimStartAtWord(before.slice(before.length - keepBefore))}`;
  if (keepAfter < after.length || contextEnd < lineEnd)
    after = `${trimEndAtWord(after.slice(0, keepAfter))}…`;
  return { before, match, after };
}

function groupOf(source: BacklinkSource, hits: readonly TextRange[]): BacklinkGroup | null {
  const first = hits[0];
  if (!first) return null;
  return {
    id: source.id,
    count: hits.length,
    first: {
      from: first.from,
      to: first.to,
      snippet: snippetAt(source.text, first.from, first.to),
    },
  };
}

export function linksTo(
  scan: DocumentScan,
  target: string,
  resolve: (file: string) => string | null,
): DocumentLinkOccurrence[] {
  return scan.links.filter((link) => resolve(link.file) === target);
}

export function memoizeResolver(
  resolve: (file: string) => string | null,
): (file: string) => string | null {
  const resolved = new Map<string, string | null>();
  return (file) => {
    let id = resolved.get(file);
    if (id === undefined) {
      id = resolve(file);
      resolved.set(file, id);
    }
    return id;
  };
}

export function collectBacklinks(options: CollectOptions): BacklinkReport {
  const pattern = mentionPattern(options.title);
  const resolve = memoizeResolver(options.resolve);
  const links: BacklinkGroup[] = [];
  const mentions: BacklinkGroup[] = [];
  for (const source of options.sources) {
    if (source.id === options.target) continue;
    const linked = groupOf(source, linksTo(options.scan(source), options.target, resolve));
    if (linked) links.push(linked);
    if (!pattern) continue;
    const mentioned = groupOf(source, options.mentions(source, pattern));
    if (mentioned) mentions.push(mentioned);
  }
  return { target: options.target, links, mentions };
}

function sameGroups(a: readonly BacklinkGroup[], b: readonly BacklinkGroup[]): boolean {
  return (
    a.length === b.length &&
    a.every((group, index) => {
      const other = b[index];
      return (
        group.id === other.id &&
        group.count === other.count &&
        group.first.from === other.first.from &&
        group.first.to === other.first.to &&
        group.first.snippet.before === other.first.snippet.before &&
        group.first.snippet.match === other.first.snippet.match &&
        group.first.snippet.after === other.first.snippet.after
      );
    })
  );
}

export function sameReport(a: BacklinkReport | null, b: BacklinkReport | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.target === b.target && sameGroups(a.links, b.links) && sameGroups(a.mentions, b.mentions)
  );
}
