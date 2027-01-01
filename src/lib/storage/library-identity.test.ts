import { describe, expect, it } from "vite-plus/test";
import { createMemoryDirectory } from "./directory";
import {
  BROWSER_LIBRARY,
  claimsUnownedJournals,
  desktopLibraryIdentity,
  folderLibraryIdentity,
  isLibraryIdentity,
  isLibrarySource,
  librarySource,
} from "./library-identity";

describe("library identity", () => {
  it("names browser, folder, and desktop libraries distinctly", () => {
    expect(BROWSER_LIBRARY).toBe("opfs");
    expect(folderLibraryIdentity("f1")).toBe("folder:f1");
    expect(desktopLibraryIdentity("d1")).toBe("desktop:d1");
    expect(folderLibraryIdentity("d1")).not.toBe(desktopLibraryIdentity("d1"));
  });

  it("accepts only non-empty strings", () => {
    expect(isLibraryIdentity("opfs")).toBe(true);
    expect(isLibraryIdentity("")).toBe(false);
    expect(isLibraryIdentity(7)).toBe(false);
    expect(isLibraryIdentity(undefined)).toBe(false);
  });

  it("lets only the default library claim journals that name no library", () => {
    expect(claimsUnownedJournals(BROWSER_LIBRARY)).toBe(true);
    expect(claimsUnownedJournals(desktopLibraryIdentity("d1"))).toBe(true);
    expect(claimsUnownedJournals(folderLibraryIdentity("f1"))).toBe(false);
    expect(claimsUnownedJournals("memory")).toBe(false);
  });

  it("treats a bare directory as the browser library", () => {
    const directory = createMemoryDirectory();
    expect(isLibrarySource(directory)).toBe(false);
    expect(librarySource(directory)).toEqual({ directory, identity: BROWSER_LIBRARY });
    const source = { directory, identity: "folder:f1" };
    expect(isLibrarySource(source)).toBe(true);
    expect(librarySource(source)).toBe(source);
  });
});
