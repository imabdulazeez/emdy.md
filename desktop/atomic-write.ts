import { randomUUID } from "node:crypto";
import { realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const TRANSIENT_RENAME_ERRORS = new Set(["EPERM", "EACCES", "EBUSY"]);

export const RENAME_RETRY_DELAYS_MS: readonly number[] = [10, 30, 100, 300];

export interface StagedWriteFs {
  writeFile: typeof writeFile;
  rename: typeof rename;
  rm: typeof rm;
}

export interface StagedWriteOptions {
  platform?: NodeJS.Platform;
  mode?: number;
  retryDelays?: readonly number[];
  inPlaceFallback?: boolean;
  wait?: (ms: number) => Promise<void>;
  fs?: StagedWriteFs;
}

export type AtomicWriteOptions = Omit<StagedWriteOptions, "mode" | "inPlaceFallback">;

const nodeFs: StagedWriteFs = { writeFile, rename, rm };

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function isTransientRenameError(error: unknown, platform: NodeJS.Platform): boolean {
  return platform === "win32" && TRANSIENT_RENAME_ERRORS.has(errorCode(error) ?? "");
}

export function stagingName(): string {
  return `.emdy-write-${randomUUID()}.tmp`;
}

export async function writeTarget(path: string): Promise<{ path: string; mode?: number }> {
  try {
    const real = await realpath(path);
    return { path: real, mode: (await stat(real)).mode & 0o777 };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { path };
    throw error;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(
  staged: string,
  target: string,
  platform: NodeJS.Platform,
  delays: readonly number[],
  wait: (ms: number) => Promise<void>,
  fs: StagedWriteFs,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(staged, target);
      return;
    } catch (error) {
      if (attempt >= delays.length || !isTransientRenameError(error, platform)) throw error;
      await wait(delays[attempt]);
    }
  }
}

export async function writeStaged(
  target: string,
  staged: string,
  text: string,
  options: StagedWriteOptions = {},
): Promise<void> {
  const platform = options.platform ?? process.platform;
  const fs = options.fs ?? nodeFs;
  const mode = options.mode;
  try {
    await fs.writeFile(staged, text, mode === undefined ? "utf8" : { encoding: "utf8", mode });
  } catch (error) {
    await fs.rm(staged, { force: true });
    throw error;
  }
  try {
    await renameWithRetry(
      staged,
      target,
      platform,
      options.retryDelays ?? [],
      options.wait ?? delay,
      fs,
    );
  } catch (error) {
    if (!options.inPlaceFallback || !isTransientRenameError(error, platform)) {
      await fs.rm(staged, { force: true });
      throw error;
    }
    try {
      await fs.writeFile(target, text, "utf8");
    } finally {
      await fs.rm(staged, { force: true });
    }
  }
}

export async function writeAtomically(
  file: string,
  text: string,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const real = await writeTarget(file);
  await writeStaged(real.path, join(dirname(real.path), stagingName()), text, {
    retryDelays: RENAME_RETRY_DELAYS_MS,
    ...options,
    mode: real.mode,
    inPlaceFallback: false,
  });
}
