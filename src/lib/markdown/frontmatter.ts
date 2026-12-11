export type FrontmatterScalar = string | number | boolean | null;
export type FrontmatterValue = FrontmatterScalar | FrontmatterScalar[];

export interface Frontmatter {
  data: Record<string, unknown>;
  end: number;
}

const OPENING = /^\uFEFF?---[ \t]*(?:\r?\n|$)/;
const CLOSING = /^(?:---|\.\.\.)[ \t]*$/;
const KEY = /^([A-Za-z_][\w.-]*)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/;
const ITEM = /^[ \t]+-(?:[ \t]+(.*)|[ \t]*)$|^-(?:[ \t]+(.*)|[ \t]*)$/;

function stripComment(value: string): string {
  const index = value.search(/(?:^|[ \t])#/);
  return index === -1 ? value : value.slice(0, index);
}

function unquote(value: string): string | null {
  const quote = value[0];
  if ((quote !== '"' && quote !== "'") || value.length < 2 || !value.endsWith(quote)) return null;
  const inner = value.slice(1, -1);
  return quote === "'" ? inner.replace(/''/g, "'") : inner.replace(/\\(["\\])/g, "$1");
}

export function parseScalar(raw: string): FrontmatterScalar {
  const trimmed = raw.trim();
  const quoted = unquote(trimmed);
  if (quoted !== null) return quoted;
  const value = stripComment(trimmed).trim();
  if (value === "" || value === "~" || value === "null") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(?:\d+|\d*\.\d+)$/.test(value)) return Number(value);
  return value;
}

function splitFlow(inner: string): string[] {
  const items: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of inner) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ",") {
      items.push(current);
      current = "";
    } else current += char;
  }
  items.push(current);
  return items.map((item) => item.trim()).filter((item) => item !== "");
}

function parseValue(raw: string): FrontmatterValue {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const close = trimmed.lastIndexOf("]");
    if (close > 0) return splitFlow(trimmed.slice(1, close)).map(parseScalar);
  }
  return parseScalar(trimmed);
}

export function parseFrontmatter(text: string): Frontmatter | null {
  const opening = OPENING.exec(text);
  if (!opening) return null;
  const data: Record<string, unknown> = {};
  let position = opening[0].length;
  let listKey: string | null = null;
  while (position <= text.length) {
    const newline = text.indexOf("\n", position);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(position, lineEnd).replace(/\r$/, "");
    const next = newline === -1 ? text.length : newline + 1;
    if (CLOSING.test(line)) return { data, end: next };
    if (newline === -1) return null;
    position = next;
    if (line.trim() === "" || /^[ \t]*#/.test(line)) continue;
    const item = ITEM.exec(line);
    if (item && listKey) {
      const list = Array.isArray(data[listKey]) ? (data[listKey] as FrontmatterScalar[]) : [];
      list.push(parseScalar(item[1] ?? item[2] ?? ""));
      data[listKey] = list;
      continue;
    }
    const entry = /^[ \t]/.test(line) ? null : KEY.exec(line);
    if (!entry) {
      if (!/^[ \t]/.test(line)) listKey = null;
      continue;
    }
    const [, key, value] = entry;
    if (value === undefined || stripComment(value).trim() === "") {
      data[key] = null;
      listKey = key;
    } else {
      data[key] = parseValue(value);
      listKey = null;
    }
  }
  return null;
}
