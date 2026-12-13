import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  errorCode,
  isTransientRenameError,
  RENAME_RETRY_DELAYS_MS,
  stagingName,
  writeAtomically,
  writeStaged,
  writeTarget,
  type StagedWriteFs,
} from "./atomic-write";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "emdy-atomic-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function failure(code: string): Error {
  return Object.assign(new Error(code), { code });
}

function failingRename(
  codes: readonly string[],
): StagedWriteFs & { rename: ReturnType<typeof vi.fn> } {
  const queue = [...codes];
  return {
    writeFile,
    rm,
    rename: vi.fn(async (from: string, to: string) => {
      const code = queue.shift();
      if (code) throw failure(code);
      await rename(from, to);
    }),
  } as StagedWriteFs & { rename: ReturnType<typeof vi.fn> };
}

const noWait = () => Promise.resolve();

describe("errorCode", () => {
  it("reads string codes and ignores anything else", () => {
    expect(errorCode(failure("ENOENT"))).toBe("ENOENT");
    expect(errorCode({ code: 1 })).toBeUndefined();
    expect(errorCode(null)).toBeUndefined();
    expect(errorCode("ENOENT")).toBeUndefined();
  });
});

describe("isTransientRenameError", () => {
  it("treats only Windows sharing and permission errors as transient", () => {
    expect(isTransientRenameError(failure("EPERM"), "win32")).toBe(true);
    expect(isTransientRenameError(failure("EBUSY"), "win32")).toBe(true);
    expect(isTransientRenameError(failure("EACCES"), "win32")).toBe(true);
    expect(isTransientRenameError(failure("ENOSPC"), "win32")).toBe(false);
    expect(isTransientRenameError(failure("EPERM"), "linux")).toBe(false);
    expect(isTransientRenameError(failure("EBUSY"), "darwin")).toBe(false);
  });
});

describe("stagingName", () => {
  it("gives every write its own hidden staging file", () => {
    const first = stagingName();
    expect(first).toMatch(/^\.emdy-write-[0-9a-f-]+\.tmp$/);
    expect(stagingName()).not.toBe(first);
  });
});

describe("writeTarget", () => {
  it("returns the path itself for a file that does not exist yet", async () => {
    expect(await writeTarget(join(root, "new.json"))).toEqual({ path: join(root, "new.json") });
  });

  it.skipIf(process.platform === "win32")(
    "follows a symlink to its target and reports its permissions",
    async () => {
      const real = join(root, "real.json");
      await writeFile(real, "{}");
      await chmod(real, 0o640);
      await symlink(real, join(root, "link.json"));
      const target = await writeTarget(join(root, "link.json"));
      expect(target).toEqual({ path: await realpath(real), mode: 0o640 });
    },
  );
});

describe("writeStaged", () => {
  it("renames the staging file over the target", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    const staged = join(root, stagingName());
    await writeStaged(target, staged, "new", { platform: "linux" });
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it("retries a transient Windows rename failure and then succeeds", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    const fs = failingRename(["EBUSY", "EPERM"]);
    const wait = vi.fn(noWait);
    await writeStaged(target, join(root, stagingName()), "new", {
      platform: "win32",
      retryDelays: [5, 10, 20],
      wait,
      fs,
    });
    expect(fs.rename).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[5], [10]]);
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it("does not retry outside Windows or for errors that are not transient", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    for (const [platform, code] of [
      ["linux", "EBUSY"],
      ["win32", "ENOSPC"],
    ] as const) {
      const fs = failingRename([code]);
      await expect(
        writeStaged(target, join(root, stagingName()), "new", {
          platform,
          retryDelays: [5],
          wait: noWait,
          fs,
        }),
      ).rejects.toMatchObject({ code });
      expect(fs.rename).toHaveBeenCalledTimes(1);
    }
    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it("leaves the original untouched and removes the staging file when retries run out", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    const fs = failingRename(["EBUSY", "EBUSY", "EBUSY"]);
    await expect(
      writeStaged(target, join(root, stagingName()), "new", {
        platform: "win32",
        retryDelays: [1, 1],
        wait: noWait,
        fs,
      }),
    ).rejects.toMatchObject({ code: "EBUSY" });
    expect(fs.rename).toHaveBeenCalledTimes(3);
    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it("writes in place on Windows when asked to and the rename stays locked", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    const fs = failingRename(["EPERM"]);
    await writeStaged(target, join(root, stagingName()), "new", {
      platform: "win32",
      inPlaceFallback: true,
      fs,
    });
    expect(await readFile(target, "utf8")).toBe("new");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it("removes a partly written staging file when writing it fails", async () => {
    const target = join(root, "Notes.md");
    await writeFile(target, "old");
    const staged = join(root, stagingName());
    const fs: StagedWriteFs = {
      rename,
      rm,
      writeFile: (async (path: string) => {
        await writeFile(path, "parti");
        throw failure("ENOSPC");
      }) as unknown as StagedWriteFs["writeFile"],
    };
    await expect(
      writeStaged(target, staged, "new", { platform: "linux", fs }),
    ).rejects.toMatchObject({ code: "ENOSPC" });
    expect(await readFile(target, "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["Notes.md"]);
  });

  it.skipIf(process.platform === "win32")(
    "removes the staging file when the in-place fallback fails too",
    async () => {
      const locked = join(root, "locked");
      await mkdir(locked);
      await chmod(locked, 0o500);
      try {
        await expect(
          writeStaged(join(locked, "Notes.md"), join(root, stagingName()), "text", {
            platform: "win32",
            inPlaceFallback: true,
          }),
        ).rejects.toMatchObject({ code: "EACCES" });
        expect(await readdir(root)).toEqual(["locked"]);
      } finally {
        await chmod(locked, 0o700);
      }
    },
  );
});

describe("writeAtomically", () => {
  it("replaces the file and leaves no staging files behind", async () => {
    const file = join(root, "desktop.json");
    await writeAtomically(file, "one");
    await writeAtomically(file, "two");
    expect(await readFile(file, "utf8")).toBe("two");
    expect(await readdir(root)).toEqual(["desktop.json"]);
  });

  it("stages every write under its own name so concurrent writes never share a file", async () => {
    const file = join(root, "opened-files.json");
    const staged: string[] = [];
    const fs: StagedWriteFs = {
      rename,
      rm,
      writeFile: (async (path: string, ...rest: unknown[]) => {
        staged.push(path);
        return (writeFile as (...args: unknown[]) => Promise<void>)(path, ...rest);
      }) as unknown as StagedWriteFs["writeFile"],
    };
    const texts = Array.from({ length: 8 }, (_, index) => JSON.stringify({ index }));
    await Promise.all(texts.map((text) => writeAtomically(file, text, { platform: "linux", fs })));
    expect(new Set(staged).size).toBe(texts.length);
    expect(texts).toContain(await readFile(file, "utf8"));
    expect(await readdir(root)).toEqual(["opened-files.json"]);
  });

  it("retries transient Windows rename failures with the default delays", async () => {
    const file = join(root, "desktop.json");
    await writeFile(file, "old");
    const fs = failingRename(["EBUSY"]);
    const wait = vi.fn(noWait);
    await writeAtomically(file, "new", { platform: "win32", wait, fs });
    expect(wait).toHaveBeenCalledWith(RENAME_RETRY_DELAYS_MS[0]);
    expect(await readFile(file, "utf8")).toBe("new");
  });

  it("never writes in place, so a locked file keeps its old contents", async () => {
    const file = join(root, "desktop.json");
    await writeFile(file, "old");
    const fs = failingRename(Array(RENAME_RETRY_DELAYS_MS.length + 1).fill("EPERM"));
    await expect(
      writeAtomically(file, "new", { platform: "win32", wait: noWait, fs }),
    ).rejects.toMatchObject({
      code: "EPERM",
    });
    expect(fs.rename).toHaveBeenCalledTimes(RENAME_RETRY_DELAYS_MS.length + 1);
    expect(await readFile(file, "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["desktop.json"]);
  });

  it.skipIf(process.platform === "win32")(
    "writes through a symlink, keeps the link, and keeps the file's permissions",
    async () => {
      const elsewhere = join(root, "elsewhere");
      await mkdir(elsewhere);
      const real = join(elsewhere, "desktop.json");
      await writeFile(real, "old");
      await chmod(real, 0o600);
      const link = join(root, "desktop.json");
      await symlink(real, link);
      await writeAtomically(link, "new");
      expect(await readFile(real, "utf8")).toBe("new");
      expect((await stat(real)).mode & 0o777).toBe(0o600);
      expect(await readdir(elsewhere)).toEqual(["desktop.json"]);
      expect(await readFile(link, "utf8")).toBe("new");
    },
  );
});
