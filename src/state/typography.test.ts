import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { findPreference, preferenceKey, resetPreferences } from "./preferences";
import {
  applyFontAttribute,
  applyReadingAttributes,
  DOCUMENT_FONTS,
  documentFont,
  documentFontPreference,
  isDocumentFont,
  isReadingWidth,
  isTextSize,
  READING_WIDTHS,
  readingWidth,
  readingWidthPreference,
  setDocumentFont,
  setReadingWidth,
  setTextSize,
  TEXT_SIZES,
  textSize,
  textSizePreference,
  WORD_FONTS,
} from "./typography";

afterEach(() => {
  flush(() => resetPreferences());
  delete document.documentElement.dataset.font;
  delete document.documentElement.dataset.readingWidth;
  delete document.documentElement.dataset.textSize;
});

describe("document font preference", () => {
  it("defaults to the system sans stack and is listed on the settings page", () => {
    expect(documentFont()).toBe("sans");
    expect(findPreference("font")).toBe(documentFontPreference);
    expect(documentFontPreference.label).toBe("Document font");
    expect(documentFontPreference.control).toEqual({
      kind: "choice",
      options: ["sans", "serif", "mono", "handwriting"],
      labels: { sans: "Sans", serif: "Serif", mono: "Mono", handwriting: "Handwriting" },
    });
  });

  it("accepts only the known fonts", () => {
    for (const font of DOCUMENT_FONTS) expect(isDocumentFont(font)).toBe(true);
    for (const value of ["Serif", "comic", "", null, 1, undefined])
      expect(isDocumentFont(value)).toBe(false);
  });

  it("stores the chosen font under its preference key", () => {
    flush(() => setDocumentFont("serif"));
    expect(documentFont()).toBe("serif");
    expect(window.localStorage.getItem(preferenceKey("font"))).toBe('"serif"');
    flush(() => resetPreferences());
    expect(window.localStorage.getItem(preferenceKey("font"))).toBeNull();
    expect(documentFont()).toBe("sans");
  });

  it("names a Word font for every choice", () => {
    expect(Object.keys(WORD_FONTS).sort()).toEqual([...DOCUMENT_FONTS].sort());
  });
});

describe("applyFontAttribute", () => {
  it("sets the data-font attribute on the root element", () => {
    const root = document.createElement("html");
    applyFontAttribute("handwriting", root);
    expect(root.dataset.font).toBe("handwriting");
    applyFontAttribute("mono");
    expect(document.documentElement.dataset.font).toBe("mono");
  });
});

describe("reading width preference", () => {
  it("defaults to the wide measure and is listed on the settings page", () => {
    expect(readingWidth()).toBe("wide");
    expect(findPreference("reading-width")).toBe(readingWidthPreference);
    expect(readingWidthPreference.label).toBe("Reading width");
    expect(readingWidthPreference.control).toEqual({
      kind: "choice",
      options: ["narrow", "medium", "wide", "full"],
      labels: { narrow: "Narrow", medium: "Medium", wide: "Wide", full: "Full" },
    });
  });

  it("accepts only the known widths", () => {
    for (const width of READING_WIDTHS) expect(isReadingWidth(width)).toBe(true);
    for (const value of ["Wide", "huge", "", null, 720, undefined])
      expect(isReadingWidth(value)).toBe(false);
  });

  it("stores the chosen width under its preference key", () => {
    flush(() => setReadingWidth("narrow"));
    expect(readingWidth()).toBe("narrow");
    expect(window.localStorage.getItem(preferenceKey("reading-width"))).toBe('"narrow"');
    flush(() => resetPreferences());
    expect(window.localStorage.getItem(preferenceKey("reading-width"))).toBeNull();
    expect(readingWidth()).toBe("wide");
  });
});

describe("text size preference", () => {
  it("defaults to the default size and is listed on the settings page", () => {
    expect(textSize()).toBe("default");
    expect(findPreference("text-size")).toBe(textSizePreference);
    expect(textSizePreference.label).toBe("Text size");
    expect(textSizePreference.control).toEqual({
      kind: "choice",
      options: ["small", "default", "large", "extra-large"],
      labels: {
        small: "Small",
        default: "Default",
        large: "Large",
        "extra-large": "Extra large",
      },
    });
  });

  it("accepts only the known sizes", () => {
    for (const size of TEXT_SIZES) expect(isTextSize(size)).toBe(true);
    for (const value of ["Large", "huge", "", null, 17, undefined])
      expect(isTextSize(value)).toBe(false);
  });

  it("stores the chosen size under its preference key", () => {
    flush(() => setTextSize("extra-large"));
    expect(textSize()).toBe("extra-large");
    expect(window.localStorage.getItem(preferenceKey("text-size"))).toBe('"extra-large"');
    flush(() => resetPreferences());
    expect(window.localStorage.getItem(preferenceKey("text-size"))).toBeNull();
    expect(textSize()).toBe("default");
  });
});

describe("applyReadingAttributes", () => {
  it("sets the reading width and text size attributes on the root element", () => {
    const root = document.createElement("html");
    applyReadingAttributes("narrow", "large", root);
    expect(root.dataset.readingWidth).toBe("narrow");
    expect(root.dataset.textSize).toBe("large");
    applyReadingAttributes("full", "small");
    expect(document.documentElement).toHaveAttribute("data-reading-width", "full");
    expect(document.documentElement).toHaveAttribute("data-text-size", "small");
  });
});
