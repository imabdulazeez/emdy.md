import { createSignal, untrack } from "solid-js";

export interface RevealRequest {
  documentId: string;
  query: string;
  occurrence: number;
}

const [pendingReveal, setPendingReveal] = createSignal<RevealRequest | null>(null);

export { pendingReveal };

export function requestReveal(request: RevealRequest): void {
  setPendingReveal({ ...request });
}

export function takeReveal(documentId: string): RevealRequest | null {
  const request = untrack(pendingReveal);
  if (!request || request.documentId !== documentId) return null;
  setPendingReveal(null);
  return request;
}

export function cancelReveal(documentId?: string): void {
  const request = untrack(pendingReveal);
  if (!request || (documentId !== undefined && request.documentId !== documentId)) return;
  setPendingReveal(null);
}

export function resetJumpState(): void {
  setPendingReveal(null);
}
