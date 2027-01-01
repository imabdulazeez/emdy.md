import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { decodeMarkdown, isMarkdownEntry, type MarkdownFile } from "./markdown-files";

const EARLIEST_ZIP_YEAR = 1980;
const LATEST_ZIP_YEAR = 2099;

export interface ZipEntry {
  name: string;
  text: string;
  modified?: number;
}

function zipTime(modified: number | undefined): number | undefined {
  if (modified === undefined || !Number.isFinite(modified)) return undefined;
  const year = new Date(modified).getFullYear();
  return year >= EARLIEST_ZIP_YEAR && year <= LATEST_ZIP_YEAR ? modified : undefined;
}

export function zipMarkdownFiles(entries: readonly ZipEntry[]): Uint8Array {
  const files: Zippable = {};
  for (const entry of entries) {
    const mtime = zipTime(entry.modified);
    files[entry.name] = [strToU8(entry.text), mtime === undefined ? {} : { mtime }];
  }
  return zipSync(files, { level: 6 });
}

export function unzipMarkdownFiles(bytes: Uint8Array): MarkdownFile[] {
  const files = unzipSync(bytes, { filter: (file) => isMarkdownEntry(file.name) });
  return Object.entries(files).map(([name, content]) => ({ name, text: decodeMarkdown(content) }));
}
