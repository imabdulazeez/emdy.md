import { definePreference } from "./preferences";

export const DOCUMENT_FONTS = ["sans", "serif", "mono", "handwriting"] as const;
export type DocumentFont = (typeof DOCUMENT_FONTS)[number];

export const DOCUMENT_FONT_LABELS: Record<DocumentFont, string> = {
  sans: "Sans",
  serif: "Serif",
  mono: "Mono",
  handwriting: "Handwriting",
};

export const WORD_FONTS: Record<DocumentFont, string> = {
  sans: "Arial",
  serif: "Georgia",
  mono: "Consolas",
  handwriting: "Segoe Print",
};

export function isDocumentFont(value: unknown): value is DocumentFont {
  return typeof value === "string" && (DOCUMENT_FONTS as readonly string[]).includes(value);
}

export const documentFontPreference = definePreference<DocumentFont>({
  name: "font",
  label: "Document font",
  fallback: "sans",
  parse: isDocumentFont,
  control: { kind: "choice", options: DOCUMENT_FONTS, labels: DOCUMENT_FONT_LABELS },
});

const documentFont = documentFontPreference.value;

export { documentFont };

export function setDocumentFont(font: DocumentFont): void {
  documentFontPreference.set(font);
}

export function applyFontAttribute(
  font: DocumentFont,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.font = font;
}

export const READING_WIDTHS = ["narrow", "medium", "wide", "full"] as const;
export type ReadingWidth = (typeof READING_WIDTHS)[number];

export const READING_WIDTH_LABELS: Record<ReadingWidth, string> = {
  narrow: "Narrow",
  medium: "Medium",
  wide: "Wide",
  full: "Full",
};

export function isReadingWidth(value: unknown): value is ReadingWidth {
  return typeof value === "string" && (READING_WIDTHS as readonly string[]).includes(value);
}

export const readingWidthPreference = definePreference<ReadingWidth>({
  name: "reading-width",
  label: "Reading width",
  fallback: "wide",
  parse: isReadingWidth,
  control: { kind: "choice", options: READING_WIDTHS, labels: READING_WIDTH_LABELS },
});

export const readingWidth = readingWidthPreference.value;

export function setReadingWidth(width: ReadingWidth): void {
  readingWidthPreference.set(width);
}

export const TEXT_SIZES = ["small", "default", "large", "extra-large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  small: "Small",
  default: "Default",
  large: "Large",
  "extra-large": "Extra large",
};

export function isTextSize(value: unknown): value is TextSize {
  return typeof value === "string" && (TEXT_SIZES as readonly string[]).includes(value);
}

export const textSizePreference = definePreference<TextSize>({
  name: "text-size",
  label: "Text size",
  fallback: "default",
  parse: isTextSize,
  control: { kind: "choice", options: TEXT_SIZES, labels: TEXT_SIZE_LABELS },
});

export const textSize = textSizePreference.value;

export function setTextSize(size: TextSize): void {
  textSizePreference.set(size);
}

export function applyReadingAttributes(
  width: ReadingWidth,
  size: TextSize,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.readingWidth = width;
  root.dataset.textSize = size;
}
