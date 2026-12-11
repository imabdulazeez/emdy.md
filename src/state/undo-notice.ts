import { createSignal, untrack } from "solid-js";

export const UNDO_NOTICE_MS = 8_000;

export interface UndoNotice {
  message: string;
  undo?: () => Promise<boolean> | boolean;
}

const [notice, setNotice] = createSignal<UndoNotice | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

export const undoNotice = notice;

function stopTimer(): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function startTimer(): void {
  stopTimer();
  timer = setTimeout(dismissUndoNotice, UNDO_NOTICE_MS);
}

export function showUndoNotice(next: UndoNotice): UndoNotice {
  const shown = { ...next };
  setNotice(() => shown);
  startTimer();
  return shown;
}

export function holdUndoNotice(): void {
  stopTimer();
}

export function releaseUndoNotice(): void {
  if (untrack(notice)) startTimer();
}

export function dismissUndoNotice(): void {
  stopTimer();
  setNotice(null);
}

export async function runUndoNotice(): Promise<boolean> {
  const current = untrack(notice);
  if (!current?.undo) return false;
  dismissUndoNotice();
  return current.undo();
}

export function resetUndoNoticeState(): void {
  dismissUndoNotice();
}
