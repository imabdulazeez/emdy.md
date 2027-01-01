import { formatDate } from "~/lib/dates";
import { MARKDOWN_MIME_TYPE } from "~/lib/export/filename";
import { makeDocumentId } from "~/lib/route";
import { deriveTitle } from "~/lib/title";
import { ARCHIVE_EXTENSION, ARCHIVE_MIME_TYPE, type ArchiveDocument } from "./archive";
import {
  filenameFor,
  markdownExtension,
  MARKDOWN_EXTENSIONS,
  normalizeFilename,
  sanitizeStem,
  titleFromFilename,
} from "./filenames";

export const ZIP_EXTENSION = ".zip";
export const ZIP_MIME_TYPE = "application/zip";

export const IMPORT_ACCEPT = [
  ARCHIVE_EXTENSION,
  ARCHIVE_MIME_TYPE,
  ...MARKDOWN_EXTENSIONS,
  MARKDOWN_MIME_TYPE,
  ZIP_EXTENSION,
  ZIP_MIME_TYPE,
].join(",");

export type ImportKind = "archive" | "markdown" | "zip";

export interface MarkdownFile {
  name: string;
  text: string;
  modified?: number;
}

const BYTE_ORDER_MARK = "\uFEFF";

export function importKind(name: string, type = ""): ImportKind | null {
  if (markdownExtension(name) !== null) return "markdown";
  if (name.toLowerCase().endsWith(ZIP_EXTENSION) && name.length > ZIP_EXTENSION.length)
    return "zip";
  if (name.toLowerCase().endsWith(ARCHIVE_EXTENSION) || type === ARCHIVE_MIME_TYPE)
    return "archive";
  if (name === "") return "archive";
  return null;
}

export function mayHoldArchive(type: string): boolean {
  return type === "" || type === "application/octet-stream" || type.startsWith("text/");
}

export function stripByteOrderMark(text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text;
}

export function decodeMarkdown(bytes: Uint8Array): string {
  return stripByteOrderMark(new TextDecoder("utf-8").decode(bytes));
}

export function baseName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] ?? path;
}

export function isMarkdownEntry(path: string): boolean {
  if (path.endsWith("/") || path.endsWith("\\")) return false;
  const parts = path.split(/[/\\]/).filter((part) => part.length > 0);
  if (parts.length === 0) return false;
  if (parts.some((part) => part.startsWith(".") || part === "__MACOSX")) return false;
  return markdownExtension(parts[parts.length - 1]) !== null;
}

const isStamp = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

const COUNTER_SUFFIX = / \d+$/;

export function markdownTitle(name: string, text: string): string {
  const file = baseName(name).normalize("NFC");
  const extension = markdownExtension(file);
  const stem = extension === null ? file : file.slice(0, -extension.length);
  const heading = deriveTitle(text);
  const exported = sanitizeStem(heading);
  return exported === stem || exported === stem.replace(COUNTER_SUFFIX, "")
    ? heading
    : titleFromFilename(file);
}

export function markdownDocuments(
  files: readonly MarkdownFile[],
  now: number,
  taken: Iterable<string> = [],
): ArchiveDocument[] {
  const ids = new Set(taken);
  return files.map((file) => {
    const id = makeDocumentId(ids);
    ids.add(id);
    const stamp = isStamp(file.modified) ? file.modified : now;
    const text = stripByteOrderMark(file.text);
    return {
      id,
      title: markdownTitle(file.name, text),
      text,
      created: stamp,
      modified: stamp,
    };
  });
}

export interface LibraryFileSource {
  title: string;
  file?: string;
}

export function libraryFilenames(sources: readonly LibraryFileSource[]): string[] {
  const taken: string[] = [];
  const used = new Set<string>();
  return sources.map((source) => {
    const own = source.file;
    const name =
      own !== undefined && markdownExtension(own) !== null && !used.has(normalizeFilename(own))
        ? own
        : filenameFor(source.title, taken);
    taken.push(name);
    used.add(normalizeFilename(name));
    return name;
  });
}

export function zipFilename(exportedAt: number): string {
  return `emdy-${formatDate(new Date(exportedAt))}${ZIP_EXTENSION}`;
}
