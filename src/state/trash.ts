import { createSignal, untrack } from "solid-js";
import { openDocument } from "./document";
import type { Library } from "~/lib/storage/library";
import { currentLibrary, onLibraryReady, restoreFromTrash, trashDocument } from "./library";
import { closeSettings, documentHeading, revealHeading } from "./navigation";
import { requestPaneFocus } from "./ui";

export const UNDO_DELETE_MS = 8_000;

export interface DeletedNotice {
  id: string;
  title: string;
}

export type NoticeHold = "pointer" | "focus";

const [notice, setNotice] = createSignal<DeletedNotice | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
const holds = new Set<NoticeHold>();
let restoring: DeletedNotice | null = null;
let noticeLibrary: Library | null = null;
let noticeHeading: string | null = null;

export const deletedNotice = notice;

function stopTimer(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function startTimer(): void {
  stopTimer();
  if (holds.size > 0) return;
  timer = setTimeout(dismissDeletedNotice, UNDO_DELETE_MS);
}

export function holdDeletedNotice(reason: NoticeHold = "pointer"): void {
  holds.add(reason);
  stopTimer();
}

export function releaseDeletedNotice(reason: NoticeHold = "pointer"): void {
  holds.delete(reason);
  if (untrack(notice)) startTimer();
}

export function dismissDeletedNotice(): void {
  stopTimer();
  holds.clear();
  setNotice(null);
}

export function moveToTrash(id: string): boolean {
  const heading = documentHeading(id);
  const removed = trashDocument(id);
  if (!removed) return false;
  noticeLibrary = currentLibrary();
  noticeHeading = heading;
  setNotice({ id: removed.id, title: removed.title });
  startTimer();
  return true;
}

export async function undoDelete(): Promise<boolean> {
  const current = untrack(notice);
  if (!current || restoring === current) return false;
  if (currentLibrary() !== noticeLibrary) {
    dismissDeletedNotice();
    return false;
  }
  restoring = current;
  const heading = noticeHeading;
  stopTimer();
  try {
    const outcome = await restoreFromTrash(current.id);
    const latest = untrack(notice) === current;
    if (outcome.kind === "failed") {
      if (latest) startTimer();
      return false;
    }
    if (latest) dismissDeletedNotice();
    if (outcome.kind !== "restored" || !openDocument(outcome.id)) return false;
    revealHeading(outcome.id, heading);
  } finally {
    restoring = null;
  }
  closeSettings();
  requestPaneFocus();
  return true;
}

onLibraryReady(() => {
  if (untrack(notice) && currentLibrary() !== noticeLibrary) dismissDeletedNotice();
});

export function resetTrashState(): void {
  restoring = null;
  dismissDeletedNotice();
}
