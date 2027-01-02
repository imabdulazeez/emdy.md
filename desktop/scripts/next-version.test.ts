import { describe, expect, it } from "vite-plus/test";
import { isBump, nextVersion, parseReleaseTag } from "./next-version";

describe("isBump", () => {
  it("accepts only the three release sizes", () => {
    expect(["patch", "minor", "major"].every(isBump)).toBe(true);
    expect(isBump("test build")).toBe(false);
    expect(isBump(undefined)).toBe(false);
  });
});

describe("parseReleaseTag", () => {
  it("reads a release tag, with or without its ref prefix", () => {
    expect(parseReleaseTag("v1.20.3")).toEqual([1, 20, 3]);
    expect(parseReleaseTag("refs/tags/v0.1.0\r")).toEqual([0, 1, 0]);
  });

  it("ignores anything that is not a full release", () => {
    for (const tag of ["", "v1", "v1.2", "1.2.3", "v1.2.3-beta.1", "vnext"])
      expect(parseReleaseTag(tag)).toBeNull();
  });
});

describe("nextVersion", () => {
  it("bumps the requested part and resets the smaller ones", () => {
    expect(nextVersion(["v1.2.3"], "patch")).toBe("1.2.4");
    expect(nextVersion(["v1.2.3"], "minor")).toBe("1.3.0");
    expect(nextVersion(["v1.2.3"], "major")).toBe("2.0.0");
  });

  it("starts from the highest version, compared as numbers, in any order", () => {
    expect(nextVersion(["v0.10.0", "v0.9.9", "v0.2.11", "v0.11.0-beta.1"], "patch")).toBe("0.10.1");
  });

  it("starts from zero before the first release", () => {
    expect(nextVersion([""], "patch")).toBe("0.0.1");
    expect(nextVersion([], "minor")).toBe("0.1.0");
    expect(nextVersion([], "major")).toBe("1.0.0");
  });
});
