import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { parseFrontmatter } from "~/lib/markdown/frontmatter";
import { isMacPlatform } from "~/lib/shortcuts";
import { scanTags, type TagMatch } from "~/lib/tags";
import { isProse } from "./composer";

export const TAG_CLASS = "cm-tag";
const FRONTMATTER_SCAN_LIMIT = 16384;

function frontmatterEnd(state: EditorState): number {
  if (!/^\uFEFF?---/.test(state.doc.sliceString(0, 4))) return 0;
  const head = state.doc.sliceString(0, Math.min(state.doc.length, FRONTMATTER_SCAN_LIMIT));
  return parseFrontmatter(head)?.end ?? 0;
}

function lineTags(state: EditorState, lineNumber: number, skipBefore: number): TagMatch[] {
  const line = state.doc.line(lineNumber);
  if (line.to <= skipBefore) return [];
  return scanTags(line.text).flatMap((match) => {
    const from = line.from + match.from;
    if (from < skipBefore || !isProse(state, from + 1)) return [];
    return [{ from, to: line.from + match.to, name: match.name }];
  });
}

export function tagsInRange(state: EditorState, from: number, to: number): TagMatch[] {
  const skip = frontmatterEnd(state);
  const first = state.doc.lineAt(from).number;
  const last = state.doc.lineAt(to).number;
  const tags: TagMatch[] = [];
  for (let number = first; number <= last; number++) tags.push(...lineTags(state, number, skip));
  return tags;
}

export function tagAt(state: EditorState, pos: number): string | null {
  const line = state.doc.lineAt(pos);
  const match = lineTags(state, line.number, frontmatterEnd(state)).find(
    (tag) => tag.from <= pos && pos <= tag.to,
  );
  return match?.name ?? null;
}

function tagMark(name: string, readOnly: boolean): Decoration {
  const attributes: Record<string, string> = { "data-tag": name };
  if (readOnly) {
    attributes.role = "button";
    attributes.tabindex = "0";
    attributes.title = `Show documents tagged #${name}`;
  }
  return Decoration.mark({ class: TAG_CLASS, attributes });
}

function buildTagDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const { state } = view;
  for (const visible of view.visibleRanges) {
    for (const tag of tagsInRange(state, visible.from, visible.to)) {
      ranges.push(tagMark(tag.name, state.readOnly).range(tag.from, tag.to));
    }
  }
  return Decoration.set(ranges, true);
}

const tagDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildTagDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.readOnly !== update.state.readOnly ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = buildTagDecorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function tagElement(view: EditorView, target: EventTarget | null): HTMLElement | null {
  const element =
    target instanceof Element ? target.closest<HTMLElement>(`.${TAG_CLASS}[data-tag]`) : null;
  return element && view.contentDOM.contains(element) ? element : null;
}

function tagClicks(onTag: (name: string) => void): Extension {
  return ViewPlugin.define((view) => {
    const modClick = (event: MouseEvent) => {
      if (event.button !== 0 || view.state.readOnly) return;
      if (!(isMacPlatform() ? event.metaKey : event.ctrlKey)) return;
      const element = tagElement(view, event.target);
      if (!element) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onTag(element.dataset.tag!);
    };
    const click = (event: MouseEvent) => {
      if (!view.state.readOnly || event.button !== 0) return;
      const element = tagElement(view, event.target);
      if (!element) return;
      event.preventDefault();
      onTag(element.dataset.tag!);
    };
    const activate = (event: KeyboardEvent) => {
      if ((event.key !== "Enter" && event.key !== " ") || !view.state.readOnly) return;
      const element = tagElement(view, event.target);
      if (!element) return;
      event.preventDefault();
      onTag(element.dataset.tag!);
    };
    view.contentDOM.addEventListener("mousedown", modClick, true);
    view.contentDOM.addEventListener("click", click);
    view.contentDOM.addEventListener("keydown", activate);
    return {
      destroy() {
        view.contentDOM.removeEventListener("mousedown", modClick, true);
        view.contentDOM.removeEventListener("click", click);
        view.contentDOM.removeEventListener("keydown", activate);
      },
    };
  });
}

export function documentTags(onTag: (name: string) => void): Extension {
  return [tagDecorations, tagClicks(onTag)];
}
