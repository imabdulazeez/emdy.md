import type { StateCommand } from "@codemirror/state";
import { createEffect, createSignal, untrack, type Accessor } from "solid-js";
import {
  collectBacklinks,
  findMentions,
  linksTo,
  memoizeResolver,
  mentionPattern,
  mightLink,
  scanDocument,
  type BacklinkReport,
  type BacklinkSource,
  type DocumentScan,
  type TextRange,
  sameReport,
} from "~/lib/backlinks";
import { runWhenIdle } from "~/lib/debounce";
import { applyTextEdits, documentLink } from "~/lib/markdown/document-links";
import {
  activeDocumentId,
  documents,
  findDocument,
  openDocument,
  openInSplit,
  title,
  updateDocumentText,
} from "./document";
import { editorApi, liveEditor, type EditorApi } from "./editor-api";
import { isEditable, layoutMode } from "./layout";
import { documentFile, linkResolutionKey, resolveDocumentFile } from "./links";
import { openedFileIds, ownsDocument } from "./opened-files";
import { anchorViewportLine } from "./viewport";

export const BACKLINK_SLICE_MS = 8;
export const REVEAL_ATTEMPTS = 30;

const EMPTY_SCAN: DocumentScan = { links: [], excluded: [] };

interface CacheEntry {
  text: string;
  linkable?: boolean;
  scan?: DocumentScan;
  mentions?: { pattern: string; found: readonly TextRange[] };
}

const cache = new Map<string, CacheEntry>();
let resolution: { key: string; resolve: (file: string) => string | null } | null = null;
let scans = 0;

function entryFor(source: BacklinkSource): CacheEntry {
  let entry = cache.get(source.id);
  if (!entry || entry.text !== source.text) {
    entry = { text: source.text };
    cache.set(source.id, entry);
  }
  return entry;
}

function parsedScan(source: BacklinkSource, entry: CacheEntry): DocumentScan {
  if (!entry.scan) {
    scans += 1;
    entry.scan = scanDocument(source.text);
  }
  return entry.scan;
}

export function documentScan(source: BacklinkSource): DocumentScan {
  const entry = entryFor(source);
  if (entry.scan) return entry.scan;
  entry.linkable ??= mightLink(source.text);
  if (!entry.linkable) return EMPTY_SCAN;
  return parsedScan(source, entry);
}

export function documentMentions(source: BacklinkSource, pattern: RegExp): readonly TextRange[] {
  const entry = entryFor(source);
  if (entry.mentions?.pattern === pattern.source) return entry.mentions.found;
  const found =
    source.text.search(pattern) === -1
      ? []
      : findMentions(source.text, pattern, parsedScan(source, entry).excluded);
  entry.mentions = { pattern: pattern.source, found };
  return found;
}

export function backlinkResolver(): (file: string) => string | null {
  const key = linkResolutionKey();
  if (resolution?.key !== key)
    resolution = { key, resolve: memoizeResolver((file) => resolveDocumentFile(file)) };
  return resolution.resolve;
}

export function backlinkScanCount(): number {
  return scans;
}

function prune(ids: ReadonlySet<string>): void {
  for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
}

export interface BacklinkInput {
  target: string;
  title: string;
  sources: readonly BacklinkSource[];
}

export function backlinkSources(): BacklinkInput {
  const target = activeDocumentId();
  const opened = openedFileIds();
  const sources = documents().filter((doc) => doc.id !== target && !opened.has(doc.id));
  return { target, title: title(), sources };
}

function warm(source: BacklinkSource, pattern: RegExp | null): void {
  documentScan(source);
  if (pattern) documentMentions(source, pattern);
}

export function computeBacklinks(input: BacklinkInput): BacklinkReport {
  return collectBacklinks({
    target: input.target,
    title: input.title,
    sources: input.sources,
    scan: documentScan,
    mentions: documentMentions,
    resolve: backlinkResolver(),
  });
}

export interface BacklinkScheduler {
  idle(fn: () => void): () => void;
  now(): number;
}

const defaultScheduler: BacklinkScheduler = {
  idle: (fn) => runWhenIdle(fn),
  now: () => performance.now(),
};

export function trackBacklinks(
  scheduler: BacklinkScheduler = defaultScheduler,
): Accessor<BacklinkReport | null> {
  const [report, setReport] = createSignal<BacklinkReport | null>(null, { equals: sameReport });
  createEffect(backlinkSources, (input) => {
    if (!input.target) {
      setReport(null);
      return;
    }
    const pattern = mentionPattern(input.title);
    let index = 0;
    let cancel = () => {};
    const step = () => {
      const started = scheduler.now();
      while (index < input.sources.length) {
        warm(input.sources[index], pattern);
        index += 1;
        if (index < input.sources.length && scheduler.now() - started > BACKLINK_SLICE_MS) {
          cancel = scheduler.idle(step);
          return;
        }
      }
      prune(new Set(untrack(documents).map((doc) => doc.id)));
      setReport(computeBacklinks(input));
    };
    cancel = scheduler.idle(step);
    return () => cancel();
  });
  return report;
}

function liveText(id: string): { text: string; live: EditorApi | null } | null {
  const live = liveEditor(id);
  if (live) return { text: live.getText(), live };
  const doc = findDocument(id);
  return doc ? { text: doc.text, live: null } : null;
}

export function firstLinkTo(source: BacklinkSource, target: string): TextRange | null {
  return linksTo(documentScan(source), target, backlinkResolver())[0] ?? null;
}

export function firstMentionOf(source: BacklinkSource, targetTitle: string): TextRange | null {
  const pattern = mentionPattern(targetTitle);
  return pattern ? (documentMentions(source, pattern)[0] ?? null) : null;
}

export function linkMention(sourceId: string, targetId: string): boolean {
  if (ownsDocument(sourceId) || sourceId === targetId) return false;
  const target = findDocument(targetId);
  const current = liveText(sourceId);
  if (!target || !current) return false;
  const mention = firstMentionOf({ id: sourceId, text: current.text }, target.title);
  if (!mention) return false;
  const label = current.text.slice(mention.from, mention.to).replace(/\s+/g, " ");
  const edit = {
    from: mention.from,
    to: mention.to,
    insert: documentLink(label, documentFile(targetId)),
  };
  if (current.live) current.live.applyEdits([edit]);
  else updateDocumentText(sourceId, applyTextEdits(current.text, [edit]));
  return true;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (
    let index = text.indexOf("\n");
    index !== -1 && index < offset;
    index = text.indexOf("\n", index + 1)
  )
    line += 1;
  return line;
}

function selectRange(range: TextRange): StateCommand {
  return ({ state, dispatch }) => {
    const length = state.doc.length;
    dispatch(
      state.update({
        selection: { anchor: Math.min(range.from, length), head: Math.min(range.to, length) },
      }),
    );
    return true;
  };
}

export type FrameScheduler = (fn: () => void) => void;

const nextFrame: FrameScheduler = (fn) => {
  requestAnimationFrame(() => fn());
};

export function revealRange(
  id: string,
  locate: (text: string) => TextRange | null,
  frame: FrameScheduler = nextFrame,
  attempts = REVEAL_ATTEMPTS,
): void {
  frame(() => {
    const api = liveEditor(id);
    if (!api || untrack(editorApi) !== api) {
      if (attempts > 1) revealRange(id, locate, frame, attempts - 1);
      return;
    }
    const text = api.getText();
    const range = locate(text);
    if (!range) return;
    const line = lineOf(text, range.from);
    anchorViewportLine(line);
    api.scrollToLine(line);
    if (isEditable(untrack(layoutMode))) api.runCommand(selectRange(range));
  });
}

export type BacklinkKind = "link" | "mention";

export function openBacklink(
  sourceId: string,
  targetId: string,
  kind: BacklinkKind,
  split = false,
  frame: FrameScheduler = nextFrame,
): boolean {
  const target = findDocument(targetId);
  if (!target) return false;
  const opened = (split && openInSplit(sourceId)) || openDocument(sourceId);
  if (!opened) return false;
  const targetTitle = target.title;
  revealRange(
    sourceId,
    (text) =>
      kind === "link"
        ? firstLinkTo({ id: sourceId, text }, targetId)
        : firstMentionOf({ id: sourceId, text }, targetTitle),
    frame,
  );
  return true;
}

export function resetBacklinkState(): void {
  cache.clear();
  resolution = null;
  scans = 0;
}
