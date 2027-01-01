import { BUILT_IN_THEMES, DEFAULT_THEME, type ThemeAppearance } from "./palettes";

export const FIRST_PAINT_PLACEHOLDER = '"__EMDY_THEMES__"';

export const THEME_COLOR_PLACEHOLDERS: Readonly<Record<ThemeAppearance, string>> = {
  light: "__EMDY_THEME_COLOR_LIGHT__",
  dark: "__EMDY_THEME_COLOR_DARK__",
};

export function browserChromeColors(): Record<ThemeAppearance, string> {
  return { light: DEFAULT_THEME.light.canvas, dark: DEFAULT_THEME.dark.canvas };
}

export function firstPaintThemes(): string {
  const entries = BUILT_IN_THEMES.map((theme) => [
    theme.id,
    { light: theme.light, dark: theme.dark },
  ]);
  return JSON.stringify(Object.fromEntries(entries));
}

export function injectFirstPaintThemes(html: string): string {
  const colors = browserChromeColors();
  return html
    .replace(FIRST_PAINT_PLACEHOLDER, firstPaintThemes())
    .replaceAll(THEME_COLOR_PLACEHOLDERS.light, colors.light)
    .replaceAll(THEME_COLOR_PLACEHOLDERS.dark, colors.dark);
}

export function firstPaintThemesPlugin() {
  return {
    name: "emdy-first-paint-themes",
    transformIndexHtml: (html: string) => injectFirstPaintThemes(html),
  };
}
