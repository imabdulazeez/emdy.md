import type { Directory } from "./directory";

export const BROWSER_LIBRARY = "opfs";

const FOLDER_PREFIX = "folder:";
const DESKTOP_PREFIX = "desktop:";

export interface LibrarySource {
  directory: Directory;
  identity: string;
}

export function isLibraryIdentity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function folderLibraryIdentity(id: string): string {
  return `${FOLDER_PREFIX}${id}`;
}

export function desktopLibraryIdentity(id: string): string {
  return `${DESKTOP_PREFIX}${id}`;
}

export function claimsUnownedJournals(identity: string): boolean {
  return identity === BROWSER_LIBRARY || identity.startsWith(DESKTOP_PREFIX);
}

export function isLibrarySource(value: Directory | LibrarySource): value is LibrarySource {
  return "directory" in value && isLibraryIdentity((value as LibrarySource).identity);
}

export function librarySource(value: Directory | LibrarySource): LibrarySource {
  return isLibrarySource(value) ? value : { directory: value, identity: BROWSER_LIBRARY };
}
