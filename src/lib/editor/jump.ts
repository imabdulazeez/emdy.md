import { SearchQuery, setSearchQuery } from "@codemirror/search";
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { editorQuery, matchRanges, type MatchRange } from "~/lib/search";

export const JUMP_FLASH_MS = 1_600;

const setJumpFlash = StateEffect.define<MatchRange | null>();
const flashMark = Decoration.mark({
  class: "cm-jump-flash",
  attributes: { "data-jump-flash": "" },
});

export const jumpFlashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setJumpFlash)) continue;
      next =
        effect.value && effect.value.to > effect.value.from
          ? Decoration.set([flashMark.range(effect.value.from, effect.value.to)])
          : Decoration.none;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export const jumpHighlight: Extension = jumpFlashField;

export function jumpFlash(state: EditorState): MatchRange | null {
  const decorations = state.field(jumpFlashField, false);
  if (!decorations || decorations.size === 0) return null;
  const cursor = decorations.iter();
  return { from: cursor.from, to: cursor.to };
}

export function locateOccurrence(
  text: string,
  query: string,
  occurrence: number,
): MatchRange | null {
  const ranges = matchRanges(text, query, Math.max(0, occurrence) + 1);
  if (ranges.length === 0) return null;
  return ranges[Math.min(Math.max(0, occurrence), ranges.length - 1)];
}

export interface RevealOptions {
  query: string;
  occurrence: number;
  select: boolean;
}

export function revealMatch(view: EditorView, options: RevealOptions): MatchRange | null {
  const range = locateOccurrence(view.state.doc.toString(), options.query, options.occurrence);
  const spec = editorQuery(options.query);
  const effects: StateEffect<unknown>[] = [];
  if (spec)
    effects.push(
      setSearchQuery.of(
        new SearchQuery({
          search: spec.search,
          regexp: spec.regexp,
          caseSensitive: false,
          literal: true,
        }),
      ),
    );
  if (!range) {
    view.dispatch({ effects });
    return null;
  }
  effects.push(EditorView.scrollIntoView(range.from, { y: "center" }));
  if (!options.select) effects.push(setJumpFlash.of(range));
  view.dispatch({
    effects,
    ...(options.select ? { selection: { anchor: range.from, head: range.to } } : {}),
  });
  if (!options.select)
    setTimeout(() => {
      if (view.dom.isConnected && jumpFlash(view.state))
        view.dispatch({ effects: setJumpFlash.of(null) });
    }, JUMP_FLASH_MS);
  return range;
}

export function isRangeVisible(view: EditorView, range: MatchRange): boolean {
  const coords = view.coordsAtPos(range.from);
  if (!coords) return false;
  const box = view.scrollDOM.getBoundingClientRect();
  return coords.top >= box.top && coords.bottom <= box.bottom;
}

export function keepRangeInView(view: EditorView, range: MatchRange): void {
  if (range.from > view.state.doc.length || isRangeVisible(view, range)) return;
  view.dispatch({ effects: EditorView.scrollIntoView(range.from, { y: "center" }) });
}
