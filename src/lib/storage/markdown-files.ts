import { MARKDOWN_MIME_TYPE } from "~/lib/export/filename";
import { makeDocumentId } from "~/lib/route";
import { ARCHIVE_EXTENSION, ARCHIVE_MIME_TYPE, type ArchiveDocument } from "./archive";
import { markdownExtension, MARKDOWN_EXTENSIONS, titleFromFilename } from "./filenames";

export const IMPORT_ACCEPT = [
  ARCHIVE_EXTENSION,
  ARCHIVE_MIME_TYPE,
  ...MARKDOWN_EXTENSIONS,
  MARKDOWN_MIME_TYPE,
].join(",");

export type ImportKind = "archive" | "markdown";

export interface MarkdownFile {
  name: string;
  text: string;
  modified?: number;
}

const BYTE_ORDER_MARK = "\uFEFF";

export function importKind(name: string, type = ""): ImportKind | null {
  if (markdownExtension(name) !== null) return "markdown";
  if (name.toLowerCase().endsWith(ARCHIVE_EXTENSION) || type === ARCHIVE_MIME_TYPE)
    return "archive";
  if (name === "") return "archive";
  return null;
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

const isStamp = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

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
    return {
      id,
      title: titleFromFilename(baseName(file.name)),
      text: stripByteOrderMark(file.text),
      created: stamp,
      modified: stamp,
    };
  });
}
