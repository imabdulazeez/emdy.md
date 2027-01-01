import { untrack } from "solid-js";
import { runWhenIdle } from "~/lib/debounce";
import { createHeadingIndex, type HeadingSource, type IndexedHeading } from "~/lib/heading-index";
import { matchesMediaQuery, MOBILE_MEDIA_QUERY } from "~/lib/media";
import { documents, openDocument, openInSplit } from "./document";
import {
  closeSettings,
  currentDocumentPath,
  syncLocation,
  type NavigationWindow,
} from "./navigation";
import { requestPaneFocus } from "./ui";

export const HEADING_WARM_SLICE_MS = 8;

const headingIndex = createHeadingIndex();

export function documentHeadings(source: HeadingSource): readonly IndexedHeading[] {
  return headingIndex.headings(source);
}

export function headingParseCount(): number {
  return headingIndex.parses();
}

export interface WarmScheduler {
  idle(fn: () => void): () => void;
  now(): number;
}

const defaultScheduler: WarmScheduler = {
  idle: (fn) => runWhenIdle(fn),
  now: () => performance.now(),
};

export function warmHeadingIndex(scheduler: WarmScheduler = defaultScheduler): () => void {
  const sources = untrack(documents);
  headingIndex.prune(new Set(sources.map((doc) => doc.id)));
  let index = 0;
  let cancel = () => {};
  const step = () => {
    const started = scheduler.now();
    while (index < sources.length) {
      headingIndex.headings(sources[index]);
      index += 1;
      if (index < sources.length && scheduler.now() - started > HEADING_WARM_SLICE_MS) {
        cancel = scheduler.idle(step);
        return;
      }
    }
  };
  cancel = scheduler.idle(step);
  return () => cancel();
}

function canSplit(split: boolean): boolean {
  return split && !matchesMediaQuery(MOBILE_MEDIA_QUERY);
}

export function openPaletteDocument(id: string, split = false): boolean {
  closeSettings();
  if (canSplit(split) && openInSplit(id)) {
    requestPaneFocus();
    return true;
  }
  if (!openDocument(id)) return false;
  requestPaneFocus();
  return true;
}

export function openPaletteHeading(
  id: string,
  slug: string,
  split = false,
  win: NavigationWindow = window,
): boolean {
  if (!untrack(documents).some((doc) => doc.id === id)) return false;
  closeSettings(win);
  if (canSplit(split)) openInSplit(id);
  const hash = `#${currentDocumentPath(id, slug)}`;
  if (win.location.hash === hash) syncLocation(win);
  else win.location.hash = hash;
  requestPaneFocus();
  return true;
}

export function resetHeadingIndexState(): void {
  headingIndex.clear();
}
