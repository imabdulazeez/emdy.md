import { fuzzyMatch } from "./fuzzy";
import type { IndexedHeading } from "./heading-index";

export type PaletteMode = "all" | "headings" | "commands";

export interface PaletteQuery {
  mode: PaletteMode;
  text: string;
}

export const HEADING_PREFIX = "#";
export const COMMAND_PREFIX = ">";
export const MIXED_LIMIT = 6;
export const FOCUSED_LIMIT = 50;
export const RECENT_LIMIT = 8;

export function parsePaletteQuery(raw: string): PaletteQuery {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith(COMMAND_PREFIX))
    return { mode: "commands", text: trimmed.slice(COMMAND_PREFIX.length).trim() };
  if (trimmed.startsWith(HEADING_PREFIX))
    return { mode: "headings", text: trimmed.slice(HEADING_PREFIX.length).trim() };
  return { mode: "all", text: trimmed.trim() };
}

export interface PaletteDocument {
  id: string;
  title: string;
  modified: number;
}

export interface PaletteCommandLike {
  id: string;
  label: string;
}

export interface DocumentResult<D> {
  kind: "document";
  key: string;
  doc: D;
  positions: number[];
}

export interface HeadingResult<D> {
  kind: "heading";
  key: string;
  doc: D;
  heading: IndexedHeading;
  positions: number[];
}

export interface CommandResult<C> {
  kind: "command";
  key: string;
  command: C;
  positions: number[];
}

export type PaletteResult<D, C> = DocumentResult<D> | HeadingResult<D> | CommandResult<C>;

export type PaletteSectionId = "documents" | "headings" | "commands";

export const SECTION_LABELS: Record<PaletteSectionId, string> = {
  documents: "Documents",
  headings: "Headings",
  commands: "Commands",
};

export interface PaletteSection<D, C> {
  id: PaletteSectionId;
  label: string;
  results: PaletteResult<D, C>[];
}

export interface PaletteInput<D extends PaletteDocument, C extends PaletteCommandLike> {
  documents: readonly D[];
  activeId: string;
  headings: (doc: D) => readonly IndexedHeading[];
  commands: readonly C[];
}

interface Scored<T> {
  item: T;
  score: number;
  order: number;
  positions: number[];
}

function rank<T>(
  items: Iterable<T>,
  text: (item: T) => string,
  query: string,
  limit: number,
  order: (item: T, index: number) => number = (_item, index) => index,
): Scored<T>[] {
  const found: Scored<T>[] = [];
  let index = 0;
  for (const item of items) {
    const match = fuzzyMatch(query, text(item));
    if (match)
      found.push({
        item,
        score: match.score,
        order: order(item, index),
        positions: match.positions,
      });
    index += 1;
  }
  found.sort((a, b) => b.score - a.score || a.order - b.order);
  return found.slice(0, limit);
}

function* headingsOf<D extends PaletteDocument>(
  documents: readonly D[],
  activeId: string,
  headings: (doc: D) => readonly IndexedHeading[],
): Generator<{ doc: D; heading: IndexedHeading }> {
  const active = documents.find((doc) => doc.id === activeId);
  const ordered = active ? [active, ...documents.filter((doc) => doc !== active)] : documents;
  for (const doc of ordered) for (const heading of headings(doc)) yield { doc, heading };
}

export function paletteSections<D extends PaletteDocument, C extends PaletteCommandLike>(
  raw: string,
  input: PaletteInput<D, C>,
): PaletteSection<D, C>[] {
  const { mode, text } = parsePaletteQuery(raw);
  const limit = mode === "all" ? MIXED_LIMIT : FOCUSED_LIMIT;
  const sections: PaletteSection<D, C>[] = [];
  const add = (id: PaletteSectionId, results: PaletteResult<D, C>[]) => {
    if (results.length > 0) sections.push({ id, label: SECTION_LABELS[id], results });
  };

  if (mode === "all") {
    const byRecency = (doc: D) => -doc.modified;
    const documents = rank(
      input.documents,
      (doc) => doc.title,
      text,
      text === "" ? RECENT_LIMIT : limit,
      byRecency,
    );
    add(
      "documents",
      documents.map(({ item, positions }) => ({
        kind: "document",
        key: `document:${item.id}`,
        doc: item,
        positions,
      })),
    );
    if (text === "") return sections;
  }

  if (mode !== "commands") {
    const headings = rank(
      headingsOf(input.documents, input.activeId, input.headings),
      (entry) => entry.heading.text,
      text,
      limit,
    );
    add(
      "headings",
      headings.map(({ item, positions }) => ({
        kind: "heading",
        key: `heading:${item.doc.id}:${item.heading.slug}`,
        doc: item.doc,
        heading: item.heading,
        positions,
      })),
    );
  }

  if (mode !== "headings") {
    const commands = rank(
      input.commands,
      (command) => command.label,
      text,
      mode === "commands" ? Number.POSITIVE_INFINITY : limit,
    );
    add(
      "commands",
      commands.map(({ item, positions }) => ({
        kind: "command",
        key: `command:${item.id}`,
        command: item,
        positions,
      })),
    );
  }

  return sections;
}
