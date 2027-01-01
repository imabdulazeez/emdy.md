import { isDocumentIcon, type DocumentIcon } from "~/lib/document-icon";
import { isDocumentId } from "~/lib/route";
import { deriveTitle } from "~/lib/title";
import { CATALOG_DIRECTORY } from "./catalog";
import type { Directory, FileInfo } from "./directory";
import { filenameFor, isMarkdownFile, MARKDOWN_EXTENSION } from "./filenames";
import { byteLength, hashText } from "./hash";

export const TRASH_DIRECTORY = "trash";
export const TRASH_FILE = "index.json";
export const TRASH_VERSION = 1;
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface TrashItem {
  id: string;
  title: string;
  file: string;
  trashFile: string;
  hash: string;
  size: number;
  created: number;
  modified: number;
  deletedAt: number;
  pinned?: boolean;
  icon?: DocumentIcon;
}

export interface TrashChange {
  items: TrashItem[];
  writes: { file: string; text: string }[];
  removes: string[];
}

export interface TrashedDocument {
  id: string;
  title: string;
  file: string;
  text: string;
  created: number;
  modified: number;
  deletedAt: number;
  pinned?: boolean;
  icon?: DocumentIcon | null;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

export function trashFilename(id: string): string {
  return `${id}${MARKDOWN_EXTENSION}`;
}

export function isTrashFilename(value: unknown): value is string {
  if (typeof value !== "string" || !value.endsWith(MARKDOWN_EXTENSION)) return false;
  return isDocumentId(value.slice(0, -MARKDOWN_EXTENSION.length));
}

export function isTrashItem(value: unknown): value is TrashItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    isDocumentId(item.id) &&
    typeof item.title === "string" &&
    typeof item.file === "string" &&
    isMarkdownFile(item.file) &&
    !/[/\\\p{Cc}]/u.test(item.file) &&
    item.trashFile === trashFilename(item.id) &&
    typeof item.hash === "string" &&
    isCount(item.size) &&
    isCount(item.created) &&
    isCount(item.modified) &&
    isCount(item.deletedAt) &&
    (item.pinned === undefined || typeof item.pinned === "boolean")
  );
}

export function isTrashManifest(value: unknown): value is { version: 1; items: TrashItem[] } {
  if (typeof value !== "object" || value === null) return false;
  const manifest = value as Record<string, unknown>;
  if (manifest.version !== TRASH_VERSION || !Array.isArray(manifest.items)) return false;
  if (!manifest.items.every(isTrashItem)) return false;
  return new Set(manifest.items.map((item: TrashItem) => item.id)).size === manifest.items.length;
}

export function isTrashItems(value: unknown): value is TrashItem[] {
  return isTrashManifest({ version: TRASH_VERSION, items: value });
}

function cleanItem(item: TrashItem): TrashItem {
  const { icon, pinned, ...rest } = item;
  return {
    ...rest,
    ...(pinned ? { pinned: true } : {}),
    ...(isDocumentIcon(icon) ? { icon } : {}),
  };
}

export function parseTrash(raw: string | null): TrashItem[] | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isTrashManifest(value) ? value.items.map(cleanItem) : null;
  } catch {
    return null;
  }
}

export function sortTrash(items: readonly TrashItem[]): TrashItem[] {
  return [...items].sort((a, b) => b.deletedAt - a.deletedAt || a.id.localeCompare(b.id));
}

export function serializeTrash(items: readonly TrashItem[]): string {
  return `${JSON.stringify({ version: TRASH_VERSION, items: sortTrash(items).map(cleanItem) }, null, 2)}\n`;
}

export function trashItemFor(doc: TrashedDocument): TrashItem {
  return cleanItem({
    id: doc.id,
    title: doc.title,
    file: doc.file,
    trashFile: trashFilename(doc.id),
    hash: hashText(doc.text),
    size: byteLength(doc.text),
    created: doc.created,
    modified: doc.modified,
    deletedAt: doc.deletedAt,
    pinned: doc.pinned,
    icon: doc.icon ?? undefined,
  });
}

export function isExpired(item: TrashItem, now: number, retentionMs = TRASH_RETENTION_MS): boolean {
  return now - item.deletedAt >= retentionMs;
}

export async function openTrash(directory: Directory): Promise<Directory> {
  return (await directory.child(CATALOG_DIRECTORY)).child(TRASH_DIRECTORY);
}

export interface TrashRecovery {
  items: TrashItem[];
  changed: boolean;
}

export async function recoverTrash(
  stored: readonly TrashItem[] | null,
  files: readonly FileInfo[],
  read: (name: string) => Promise<string>,
  now: number,
): Promise<TrashRecovery> {
  const present = new Map(
    files.filter((file) => isTrashFilename(file.name)).map((file) => [file.name, file]),
  );
  const items = (stored ?? []).filter((item) => present.has(item.trashFile));
  let changed = stored !== null && items.length !== stored.length;
  const known = new Set(items.map((item) => item.trashFile));
  for (const [name, info] of present) {
    if (known.has(name)) continue;
    const text = await read(name);
    const title = deriveTitle(text);
    items.push(
      trashItemFor({
        id: name.slice(0, -MARKDOWN_EXTENSION.length),
        title,
        file: filenameFor(title, []),
        text,
        created: info.lastModified || now,
        modified: info.lastModified || now,
        deletedAt: info.lastModified || now,
      }),
    );
    changed = true;
  }
  return { items: sortTrash(items), changed };
}
