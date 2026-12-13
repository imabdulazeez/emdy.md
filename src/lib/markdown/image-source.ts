export type ImageResolver = (src: string) => string | null;

const REMOTE = /^https?:\/\/[^/\\]/i;
const IN_MEMORY = /^(?:data:image\/|blob:)/i;

let resolver: ImageResolver | null = null;

export function setImageResolver(next: ImageResolver | null): void {
  resolver = next;
}

export function isRemoteImageSource(src: string): boolean {
  return REMOTE.test(src);
}

export function isInMemoryImageSource(src: string): boolean {
  return IN_MEMORY.test(src);
}

export function resolveImageSource(src: string): string | null {
  const source = src.trim();
  if (!source) return null;
  if (isRemoteImageSource(source) || isInMemoryImageSource(source)) return source;
  const resolved = resolver?.(source) ?? null;
  return resolved !== null && isInMemoryImageSource(resolved) ? resolved : null;
}
