import { ensureSyntaxTree, language, syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { runWhenIdle } from "~/lib/debounce";
import { URL_SCHEME } from "~/lib/markdown/href";

type Tree = ReturnType<typeof syntaxTree>;
type SyntaxNode = Tree["topNode"];

export const REFERENCE_PARSE_BUDGET_MS = 50;
const BACKGROUND_PARSE_SLICE_MS = 20;

export function cleanUrl(raw: string): string {
  return raw.trim().replace(/^<([\s\S]*)>$/, "$1");
}

function normalizeLabel(label: string): string {
  return label
    .replace(/[ \t\r\n]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase();
}

function collectReferences(state: EditorState, tree: Tree): Map<string, string> {
  const references = new Map<string, string>();
  tree.iterate({
    enter: (node) => {
      if (node.name !== "LinkReference") return;
      const labelNode = node.node.getChild("LinkLabel");
      const url = node.node.getChild("URL");
      if (!labelNode || !url) return false;
      const key = normalizeLabel(state.sliceDoc(labelNode.from + 1, labelNode.to - 1));
      if (!references.has(key)) {
        references.set(key, cleanUrl(state.sliceDoc(url.from, url.to)));
      }
      return false;
    },
  });
  return references;
}

const completeReferences = new WeakMap<Tree, Map<string, string>>();
const partialReferences = new WeakMap<EditorState, Map<string, string>>();

/** `[label]: url` definitions keyed by normalized label; the first definition wins, as in CommonMark. */
export function linkReferences(state: EditorState): Map<string, string> {
  const own = completeReferences.get(syntaxTree(state));
  if (own) return own;
  const partial = partialReferences.get(state);
  if (partial && !syntaxTreeAvailable(state)) return partial;
  const tree = ensureSyntaxTree(state, state.doc.length, REFERENCE_PARSE_BUDGET_MS);
  if (tree) {
    let references = completeReferences.get(tree);
    if (!references) {
      references = collectReferences(state, tree);
      completeReferences.set(tree, references);
    }
    return references;
  }
  const references = collectReferences(state, syntaxTree(state));
  partialReferences.set(state, references);
  return references;
}

function needsParse(state: EditorState): boolean {
  if (!state.facet(language)) return false;
  return !syntaxTreeAvailable(state) || syntaxTree(state).length < state.doc.length;
}

export const referenceParsing = ViewPlugin.fromClass(
  class {
    private cancel: (() => void) | null = null;

    constructor(readonly view: EditorView) {
      this.schedule();
    }

    update(): void {
      this.schedule();
    }

    private schedule(): void {
      if (this.cancel || !needsParse(this.view.state)) return;
      this.cancel = runWhenIdle(() => {
        this.cancel = null;
        const { state } = this.view;
        const tree = ensureSyntaxTree(state, state.doc.length, BACKGROUND_PARSE_SLICE_MS);
        if (!tree) this.schedule();
        else if (tree !== syntaxTree(state)) this.view.dispatch({});
      });
    }

    destroy(): void {
      this.cancel?.();
      this.cancel = null;
    }
  },
);

/** Destination of an inline, full, collapsed, or shortcut reference link. */
export function linkDestination(state: EditorState, link: SyntaxNode): string {
  const url = link.getChild("URL");
  if (url) return cleanUrl(state.sliceDoc(url.from, url.to));
  const label = link.getChild("LinkLabel");
  let key = label ? state.sliceDoc(label.from + 1, label.to - 1) : "";
  if (!key.trim()) {
    const [open, close] = link.getChildren("LinkMark");
    if (open && close) key = state.sliceDoc(open.to, close.from);
  }
  return linkReferences(state).get(normalizeLabel(key)) ?? "";
}

const URL_OWNERS = new Set(["Link", "Image", "Autolink", "LinkReference"]);

export function isBareUrl(node: SyntaxNode): boolean {
  if (node.name !== "URL") return false;
  for (let parent = node.parent; parent; parent = parent.parent)
    if (URL_OWNERS.has(parent.name)) return false;
  return true;
}

/** The target a Link, Autolink, or bare URL node points at, with `mailto:` added to a bare email and `https://` to a `www.` address. */
export function linkHref(state: EditorState, node: SyntaxNode): string {
  if (node.name !== "Autolink" && !isBareUrl(node)) return linkDestination(state, node);
  const raw = cleanUrl(state.sliceDoc(node.from, node.to));
  if (/^www\./i.test(raw)) return `https://${raw}`;
  return !URL_SCHEME.test(raw) && raw.includes("@") ? `mailto:${raw}` : raw;
}
