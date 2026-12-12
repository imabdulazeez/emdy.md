import { desktopBridge, type DesktopBridge } from "~/lib/desktop/bridge";

export interface FileDropWindow {
  addEventListener: Window["addEventListener"];
  removeEventListener: Window["removeEventListener"];
}

export interface FileDropHandlers {
  onActive: (active: boolean) => void;
  onFiles: (files: File[]) => void;
}

export function carriesFiles(transfer: DataTransfer | null | undefined): boolean {
  return !!transfer && Array.from(transfer.types ?? []).includes("Files");
}

export function startFileDrop(
  handlers: FileDropHandlers,
  win: FileDropWindow = window,
  bridge: DesktopBridge | null = desktopBridge(),
): () => void {
  if (bridge) return () => {};
  let depth = 0;
  let active = false;

  const setActive = (next: boolean) => {
    if (active === next) return;
    active = next;
    handlers.onActive(next);
  };

  const reset = () => {
    depth = 0;
    setActive(false);
  };

  const onDragEnter = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    depth++;
    setActive(true);
  };

  const onDragOver = (event: DragEvent) => {
    const transfer = event.dataTransfer;
    if (!transfer || !carriesFiles(transfer)) return;
    event.preventDefault();
    event.stopPropagation();
    transfer.dropEffect = "copy";
    setActive(true);
  };

  const onDragLeave = (event: DragEvent) => {
    if (!carriesFiles(event.dataTransfer)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) setActive(false);
  };

  const onDrop = (event: DragEvent) => {
    const transfer = event.dataTransfer;
    if (!transfer || !carriesFiles(transfer)) return;
    event.preventDefault();
    event.stopPropagation();
    reset();
    const files = Array.from(transfer.files ?? []);
    if (files.length > 0) handlers.onFiles(files);
  };

  win.addEventListener("dragenter", onDragEnter, true);
  win.addEventListener("dragover", onDragOver, true);
  win.addEventListener("dragleave", onDragLeave, true);
  win.addEventListener("drop", onDrop, true);
  return () => {
    win.removeEventListener("dragenter", onDragEnter, true);
    win.removeEventListener("dragover", onDragOver, true);
    win.removeEventListener("dragleave", onDragLeave, true);
    win.removeEventListener("drop", onDrop, true);
    reset();
  };
}
