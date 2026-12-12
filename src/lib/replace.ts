import type { TextEdit } from "~/lib/markdown/document-links";

export interface FindOptions {
  find: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export type FindPattern =
  | { ok: true; regexp: RegExp; regex: boolean }
  | { ok: false; error: string };

export interface FindMatch {
  from: number;
  to: number;
  groups: readonly (string | undefined)[];
  named: Readonly<Record<string, string | undefined>> | null;
}

export interface ReplacementPlan {
  text: string;
  edits: TextEdit[];
  count: number;
}

export interface RebasedEdits {
  edits: TextEdit[];
  skipped: number;
}

const WORD = "[\\p{L}\\p{N}\\p{M}_]";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function compileFind(options: FindOptions): FindPattern | null {
  if (options.find === "") return null;
  const body = options.regex ? options.find : escapeRegExp(options.find);
  const source = options.wholeWord ? `(?<!${WORD})(?:${body})(?!${WORD})` : body;
  const flags = `gmu${options.matchCase ? "" : "i"}`;
  try {
    return { ok: true, regexp: new RegExp(source, flags), regex: options.regex };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message.replace(/^Invalid regular expression: /, "") };
  }
}

export function findAll(text: string, pattern: RegExp, limit = Infinity): FindMatch[] {
  const regexp = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  const matches: FindMatch[] = [];
  regexp.lastIndex = 0;
  while (matches.length < limit && regexp.lastIndex <= text.length) {
    const found = regexp.exec(text);
    if (!found) break;
    if (found[0].length === 0) {
      const code = text.codePointAt(found.index);
      regexp.lastIndex = found.index + (code !== undefined && code > 0xffff ? 2 : 1);
      continue;
    }
    matches.push({
      from: found.index,
      to: found.index + found[0].length,
      groups: found.slice(1),
      named: found.groups ? { ...found.groups } : null,
    });
  }
  return matches;
}

export function expandReplacement(
  template: string,
  match: FindMatch,
  text: string,
  regex: boolean,
): string {
  if (!regex) return template;
  let result = "";
  for (let index = 0; index < template.length; index++) {
    const char = template[index];
    if (char !== "$" || index === template.length - 1) {
      result += char;
      continue;
    }
    const next = template[index + 1];
    if (next === "$") {
      result += "$";
      index++;
    } else if (next === "&") {
      result += text.slice(match.from, match.to);
      index++;
    } else if (next === "`") {
      result += text.slice(0, match.from);
      index++;
    } else if (next === "'") {
      result += text.slice(match.to);
      index++;
    } else if (next === "<" && match.named) {
      const close = template.indexOf(">", index + 2);
      if (close === -1) {
        result += char;
        continue;
      }
      result += match.named[template.slice(index + 2, close)] ?? "";
      index = close;
    } else if (/\d/.test(next)) {
      const two = template.slice(index + 1, index + 3);
      const twoDigits = /^\d\d$/.test(two) ? Number(two) : 0;
      if (twoDigits >= 1 && twoDigits <= match.groups.length) {
        result += match.groups[twoDigits - 1] ?? "";
        index += 2;
        continue;
      }
      const one = Number(next);
      if (one >= 1 && one <= match.groups.length) {
        result += match.groups[one - 1] ?? "";
        index++;
        continue;
      }
      result += char;
    } else result += char;
  }
  return result;
}

export function planReplacement(
  text: string,
  matches: readonly FindMatch[],
  replacement: string,
  regex: boolean,
  include: (index: number) => boolean = () => true,
): ReplacementPlan {
  const edits: TextEdit[] = [];
  let position = 0;
  let result = "";
  matches.forEach((match, index) => {
    if (!include(index) || match.from < position) return;
    const insert = expandReplacement(replacement, match, text, regex);
    edits.push({ from: match.from, to: match.to, insert });
    result += text.slice(position, match.from) + insert;
    position = match.to;
  });
  return { text: result + text.slice(position), edits, count: edits.length };
}

export function invertEdits(original: string, edits: readonly TextEdit[]): TextEdit[] {
  let shift = 0;
  return edits.map((edit) => {
    const from = edit.from + shift;
    shift += edit.insert.length - (edit.to - edit.from);
    return { from, to: from + edit.insert.length, insert: original.slice(edit.from, edit.to) };
  });
}

export function rebaseEdits(
  edits: readonly TextEdit[],
  expected: string,
  current: string,
): RebasedEdits {
  if (expected === current) return { edits: [...edits], skipped: 0 };
  let start = 0;
  const shortest = Math.min(expected.length, current.length);
  while (start < shortest && expected.charCodeAt(start) === current.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shortest - start &&
    expected.charCodeAt(expected.length - 1 - end) === current.charCodeAt(current.length - 1 - end)
  )
    end++;
  const changedTo = expected.length - end;
  const delta = current.length - expected.length;
  const rebased: TextEdit[] = [];
  let skipped = 0;
  for (const edit of edits) {
    if (edit.to <= start) rebased.push({ ...edit });
    else if (edit.from >= changedTo)
      rebased.push({ ...edit, from: edit.from + delta, to: edit.to + delta });
    else skipped++;
  }
  return { edits: rebased, skipped };
}

export interface ScanItem {
  id: string;
  title: string;
  text: string;
}

export interface DocumentMatches extends ScanItem {
  matches: FindMatch[];
}

export interface ScanOptions {
  schedule?: (run: () => void) => () => void;
  sliceMs?: number;
  now?: () => number;
}

const defaultSchedule = (run: () => void) => {
  const id = setTimeout(run, 0);
  return () => clearTimeout(id);
};

export function scanDocuments(
  items: readonly ScanItem[],
  pattern: RegExp,
  onChunk: (found: DocumentMatches[], done: boolean) => void,
  options: ScanOptions = {},
): () => void {
  const schedule = options.schedule ?? defaultSchedule;
  const sliceMs = options.sliceMs ?? 8;
  const now = options.now ?? (() => performance.now());
  let index = 0;
  let cancelled = false;
  let cancelNext = () => {};
  const step = () => {
    if (cancelled) return;
    const started = now();
    const found: DocumentMatches[] = [];
    while (index < items.length) {
      const item = items[index++];
      const matches = findAll(item.text, pattern);
      if (matches.length > 0) found.push({ ...item, matches });
      if (now() - started >= sliceMs) break;
    }
    const done = index >= items.length;
    onChunk(found, done);
    if (!done && !cancelled) cancelNext = schedule(step);
  };
  cancelNext = schedule(step);
  return () => {
    cancelled = true;
    cancelNext();
  };
}

export function shiftRange(from: number, to: number, edits: readonly TextEdit[]): [number, number] {
  let delta = 0;
  for (const edit of edits) {
    if (edit.to > from) break;
    delta += edit.insert.length - (edit.to - edit.from);
  }
  return [from + delta, to + delta];
}
