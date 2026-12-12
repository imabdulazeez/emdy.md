import { createSignal, untrack } from "solid-js";
import { applyTextEdits, type TextEdit } from "~/lib/markdown/document-links";
import { invertEdits, rebaseEdits } from "~/lib/replace";
import { findDocument, updateDocumentText } from "./document";
import { liveEditor } from "./editor-api";
import { dismissUndoNotice, showUndoNotice, undoNotice, type UndoNotice } from "./undo-notice";

export interface DocumentReplacement {
  id: string;
  expected: string;
  edits: readonly TextEdit[];
}

export interface ReplacedDocument {
  id: string;
  before: string;
  after: string;
  edits: readonly TextEdit[];
}

export interface Replacement {
  documents: readonly ReplacedDocument[];
  matches: number;
}

export type ReplaceOutcome =
  | { ok: true; replacement: Replacement }
  | { ok: false; changed: string[] };

export interface UndoOutcome {
  restored: number;
  kept: number;
  missing: number;
}

const [lastReplacement, setLastReplacement] = createSignal<Replacement | null>(null);
let replaceNotice: UndoNotice | null = null;

export { lastReplacement };

export function documentSource(id: string): string | null {
  const live = liveEditor(id);
  if (live) return live.getText();
  return findDocument(id)?.text ?? null;
}

function writeEdits(id: string, edits: readonly TextEdit[]): boolean {
  if (edits.length === 0) return true;
  const live = liveEditor(id);
  if (live) {
    live.applyEdits(edits, { undoable: true });
    return true;
  }
  const doc = findDocument(id);
  if (!doc) return false;
  updateDocumentText(id, applyTextEdits(doc.text, edits));
  return true;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function replacementSummary(matches: number, documents: number): string {
  return `${plural(matches, "match", "matches")} in ${plural(documents, "document")}`;
}

export function replaceInDocuments(replacements: readonly DocumentReplacement[]): ReplaceOutcome {
  const pending = replacements.filter((item) => item.edits.length > 0);
  const changed = pending
    .filter((item) => documentSource(item.id) !== item.expected)
    .map((item) => item.id);
  if (changed.length > 0) return { ok: false, changed };
  const documents: ReplacedDocument[] = [];
  let matches = 0;
  for (const item of pending) {
    if (!writeEdits(item.id, item.edits)) continue;
    documents.push({
      id: item.id,
      before: item.expected,
      after: applyTextEdits(item.expected, item.edits),
      edits: item.edits,
    });
    matches += item.edits.length;
  }
  const replacement: Replacement = { documents, matches };
  if (documents.length === 0) return { ok: true, replacement };
  setLastReplacement(() => replacement);
  replaceNotice = showUndoNotice({
    message: `Replaced ${replacementSummary(matches, documents.length)}`,
    undo: () => {
      undoLastReplacement();
      return true;
    },
  });
  return { ok: true, replacement };
}

export function undoReplacement(replacement: Replacement): UndoOutcome {
  const outcome: UndoOutcome = { restored: 0, kept: 0, missing: 0 };
  for (const doc of replacement.documents) {
    const current = documentSource(doc.id);
    if (current === null) {
      outcome.missing += doc.edits.length;
      continue;
    }
    const inverse = invertEdits(doc.before, doc.edits);
    const { edits, skipped } = rebaseEdits(inverse, doc.after, current);
    if (writeEdits(doc.id, edits)) outcome.restored += edits.length;
    else outcome.missing += edits.length;
    outcome.kept += skipped;
  }
  return outcome;
}

export function undoLastReplacement(): UndoOutcome | null {
  const replacement = untrack(lastReplacement);
  if (!replacement) return null;
  setLastReplacement(null);
  if (replaceNotice && untrack(undoNotice) === replaceNotice) dismissUndoNotice();
  replaceNotice = null;
  const outcome = undoReplacement(replacement);
  const left = outcome.kept + outcome.missing;
  if (left > 0)
    showUndoNotice({
      message: `Restored ${plural(outcome.restored, "match", "matches")}; left ${plural(left, "change")} edited or deleted since`,
    });
  return outcome;
}

export function resetReplaceState(): void {
  setLastReplacement(null);
  replaceNotice = null;
}
