import { createSignal, untrack } from "solid-js";
import { openDocument } from "./document";
import { restoreDocument, trashDocument } from "./library";
import { closeSettings } from "./navigation";
import { requestPaneFocus } from "./ui";

export const UNDO_DELETE_MS = 8_000;

export interface DeletedNotice {
  id: string;
  title: string;
}

const [notice, setNotice] = createSignal<DeletedNotice | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

export const deletedNotice = notice;

function stopTimer(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function startTimer(): void {
  stopTimer();
  timer = setTimeout(dismissDeletedNotice, UNDO_DELETE_MS);
}

export function holdDeletedNotice(): void {
  stopTimer();
}

export function releaseDeletedNotice(): void {
  if (untrack(notice)) startTimer();
}

export function dismissDeletedNotice(): void {
  stopTimer();
  setNotice(null);
}

export function moveToTrash(id: string): boolean {
  const removed = trashDocument(id);
  if (!removed) return false;
  setNotice({ id: removed.id, title: removed.title });
  startTimer();
  return true;
}

export async function undoDelete(): Promise<boolean> {
  const current = untrack(notice);
  if (!current) return false;
  dismissDeletedNotice();
  const restored = await restoreDocument(current.id);
  if (!restored || !openDocument(restored)) return false;
  closeSettings();
  requestPaneFocus();
  return true;
}

export function resetTrashState(): void {
  dismissDeletedNotice();
}
