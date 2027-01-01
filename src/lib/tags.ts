import { parseFrontmatter } from "./markdown/frontmatter";

export interface TagMatch {
  from: number;
  to: number;
  name: string;
}

export interface TagNode {
  key: string;
  label: string;
  name: string;
  count: number;
  children: TagNode[];
}

const SEGMENT = "[\\p{L}\\p{M}\\p{N}_-]";
const TAG_BODY = `\\p{L}${SEGMENT}*(?:\\/${SEGMENT}+)*`;
const TAG_NAME = new RegExp(`^${TAG_BODY}$`, "u");
const INLINE_TAG = new RegExp(
  `(?<=^|[\\s(\\["'“‘*_~,;>])#(${TAG_BODY})(?![\\p{L}\\p{M}\\p{N}_\\-/#@])`,
  "gu",
);
const MASKED_SPANS = [
  /<(?:[A-Za-z][A-Za-z0-9+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/g,
  /<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>|<![^<>]*>|<\?[^<>]*\?>/g,
  /!?\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])?/g,
  /\b[A-Za-z][A-Za-z0-9+.-]*:\/\/\S*|\bwww\.\S+|\bmailto:\S+/g,
];
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const CONTAINER = /^(?:[ \t]*>)*[ \t]*/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:/;
const HTML_BLOCK =
  /^ {0,3}<\/?(?:address|article|aside|blockquote|details|dialog|div|dl|dt|dd|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|iframe|li|main|nav|ol|p|pre|script|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|tr|ul)(?:[\s/>]|$)/i;
const HTML_LINE = /^ {0,3}<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>[ \t]*$/;
const INDENTED = /^(?: {4}|\t)/;

export function tagKey(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

export function isTagName(name: string): boolean {
  return TAG_NAME.test(name);
}

function blank(value: string): string {
  return value.replace(/[^\n]/g, " ");
}

function codeSpanEnd(line: string, open: number): { end: number; matched: boolean } {
  let length = 1;
  while (line[open + length] === "`") length++;
  const fence = "`".repeat(length);
  let search = open + length;
  while (search < line.length) {
    const found = line.indexOf(fence, search);
    if (found === -1) break;
    let end = found + length;
    while (line[end] === "`") end++;
    if (end - found === length) return { end, matched: true };
    search = end;
  }
  return { end: open + length, matched: false };
}

function maskCodeSpans(line: string): string {
  let out = "";
  let index = 0;
  while (index < line.length) {
    const open = line.indexOf("`", index);
    if (open === -1) break;
    const span = codeSpanEnd(line, open);
    out += span.matched
      ? line.slice(index, open) + blank(line.slice(open, span.end))
      : line.slice(index, span.end);
    index = span.end;
  }
  return out + line.slice(index);
}

export function maskInline(line: string): string {
  let masked = maskCodeSpans(line);
  for (const pattern of MASKED_SPANS) masked = masked.replace(pattern, blank);
  return masked;
}

export function scanTags(line: string): TagMatch[] {
  const matches: TagMatch[] = [];
  for (const match of maskInline(line).matchAll(INLINE_TAG)) {
    matches.push({ from: match.index, to: match.index + match[0].length, name: match[1] });
  }
  return matches;
}

function frontmatterTags(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  const names: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    for (const part of item.split(/[\s,]+/)) {
      const name = part.replace(/^#/, "");
      if (isTagName(name)) names.push(name.normalize("NFC"));
    }
  }
  return names;
}

function maskComments(line: string, open: boolean): { text: string; open: boolean } {
  let out = "";
  let index = 0;
  while (index < line.length) {
    if (open) {
      const close = line.indexOf("-->", index);
      const end = close === -1 ? line.length : close + 3;
      out += blank(line.slice(index, end));
      index = end;
      open = close === -1;
      continue;
    }
    const comment = line.indexOf("<!--", index);
    if (comment === -1) break;
    const code = line.indexOf("`", index);
    if (code !== -1 && code < comment) {
      const span = codeSpanEnd(line, code);
      out += line.slice(index, span.end);
      index = span.end;
      continue;
    }
    out += line.slice(index, comment) + blank("<!--");
    index = comment + 4;
    open = true;
  }
  return { text: out + line.slice(index), open };
}

export function extractTags(text: string): string[] {
  const found = new Map<string, string>();
  const add = (name: string) => {
    const key = tagKey(name);
    if (!found.has(key)) found.set(key, name.normalize("NFC"));
  };
  const frontmatter = parseFrontmatter(text);
  if (frontmatter) for (const name of frontmatterTags(frontmatter.data.tags)) add(name);
  const body = frontmatter ? text.slice(frontmatter.end) : text;

  let fence: { char: string; length: number } | null = null;
  let html = false;
  let previousBlank = true;
  let previousCode = false;
  let inList = false;
  let comment = false;
  for (const line of body.split(/\r?\n/)) {
    if (comment) {
      const masked = maskComments(line, true);
      comment = masked.open;
      previousBlank = false;
      for (const match of scanTags(masked.text)) add(match.name);
      continue;
    }
    const isBlank = line.trim() === "";
    const content = line.replace(CONTAINER, "");
    if (fence) {
      const close = FENCE.exec(content);
      if (
        close &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length &&
        !close[2].trim()
      )
        fence = null;
      previousBlank = false;
      continue;
    }
    if (html) {
      if (isBlank) html = false;
      previousBlank = isBlank;
      continue;
    }
    if (isBlank) {
      previousBlank = true;
      continue;
    }
    const afterBlank = previousBlank;
    const indented = INDENTED.test(line);
    if (indented && !inList && (afterBlank || previousCode)) {
      previousCode = true;
      previousBlank = false;
      continue;
    }
    previousCode = false;
    if (LIST_ITEM.test(line)) inList = true;
    else if (!indented && afterBlank) inList = false;
    previousBlank = false;
    const open = FENCE.exec(content);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fence = { char: open[1][0], length: open[1].length };
      continue;
    }
    if (HTML_BLOCK.test(content) || (afterBlank && HTML_LINE.test(content))) {
      html = true;
      continue;
    }
    if (REFERENCE_DEFINITION.test(content)) continue;
    const masked = maskComments(line, false);
    comment = masked.open;
    for (const match of scanTags(masked.text)) add(match.name);
  }
  return [...found.values()];
}

export function hasTag(names: readonly string[], key: string): boolean {
  const prefix = `${key}/`;
  return names.some((name) => {
    const own = tagKey(name);
    return own === key || own.startsWith(prefix);
  });
}

function ancestors(name: string): string[] {
  const segments = name.split("/");
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function preferredCasing(votes: Map<string, number>): string {
  let best = "";
  let bestCount = -1;
  for (const [casing, count] of votes) {
    if (count > bestCount || (count === bestCount && casing > best)) {
      best = casing;
      bestCount = count;
    }
  }
  return best;
}

export function buildTagTree(documents: Iterable<readonly string[]>): TagNode[] {
  const counts = new Map<string, number>();
  const casings = new Map<string, Map<string, number>>();
  for (const names of documents) {
    const keys = new Set<string>();
    for (const name of names) {
      for (const path of ancestors(name.normalize("NFC"))) {
        const key = tagKey(path);
        const votes = casings.get(key) ?? new Map<string, number>();
        votes.set(path, (votes.get(path) ?? 0) + 1);
        casings.set(key, votes);
        keys.add(key);
      }
    }
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const nodes = new Map<string, TagNode>();
  const roots: TagNode[] = [];
  const keys = [...counts.keys()].sort((a, b) => a.split("/").length - b.split("/").length);
  for (const key of keys) {
    const label = preferredCasing(casings.get(key)!);
    const slash = key.lastIndexOf("/");
    const node: TagNode = {
      key,
      label,
      name: label.slice(label.lastIndexOf("/") + 1),
      count: counts.get(key)!,
      children: [],
    };
    nodes.set(key, node);
    if (slash === -1) roots.push(node);
    else nodes.get(key.slice(0, slash))!.children.push(node);
  }
  const sort = (list: TagNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    for (const node of list) sort(node.children);
    return list;
  };
  return sort(roots);
}

export function flattenTagTree(nodes: readonly TagNode[]): TagNode[] {
  return nodes.flatMap((node) => [node, ...flattenTagTree(node.children)]);
}
