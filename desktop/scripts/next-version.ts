import { readFileSync } from "node:fs";

export const BUMPS = ["patch", "minor", "major"] as const;
export type Bump = (typeof BUMPS)[number];

type Version = [major: number, minor: number, patch: number];

const RELEASE_TAG = /^(?:refs\/tags\/)?v(\d+)\.(\d+)\.(\d+)$/;

export function isBump(value: unknown): value is Bump {
  return BUMPS.some((bump) => bump === value);
}

export function parseReleaseTag(tag: string): Version | null {
  const match = RELEASE_TAG.exec(tag.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function nextVersion(tags: readonly string[], bump: Bump): string {
  const [major, minor, patch] = tags
    .map(parseReleaseTag)
    .filter((version) => version !== null)
    .reduce((latest, version) => (compare(version, latest) > 0 ? version : latest), [0, 0, 0]);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function main(): void {
  const bump = process.argv[2];
  if (!isBump(bump)) throw new Error(`Choose a version bump: ${BUMPS.join(", ")}.`);
  process.stdout.write(`${nextVersion(readFileSync(0, "utf8").split("\n"), bump)}\n`);
}

if (import.meta.main) main();
